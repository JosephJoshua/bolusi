// Which card payments a card machine's settlement covers ("Settlement EDC"): those taken since the
// settlement before it. Worked out from the times, never stored, so a payment taken offline and
// synced later joins the settlement it belongs to, and the difference follows it. Shared by the
// rules, the queries and the server's conflict check.
import { sql, type Kysely } from 'kysely';

import type { MoneyDatabase } from './schema.js';

type Db = Pick<Kysely<MoneyDatabase>, 'selectFrom'>;

/** The card payments one settlement covers: after `after`, up to and including `upTo`. */
export interface CardWindow {
  readonly account: string;
  /** The settlement before; null where there is none. */
  readonly after: number | null;
  /** This settlement; null for what is not settled yet. */
  readonly upTo: number | null;
}

/** Each settlement with the one before it on its machine. `rows` hold no cancelled ones. */
export function settlementWindows<
  T extends { readonly id: string; readonly account: string | null; readonly createdAt: number },
>(rows: readonly T[]): { readonly row: T; readonly window: CardWindow }[] {
  const last = new Map<string, number>();
  return [...rows]
    .sort((a, b) => a.createdAt - b.createdAt || (a.id < b.id ? -1 : 1))
    .map((row) => {
      const account = row.account ?? '';
      const window = { account, after: last.get(account) ?? null, upTo: row.createdAt };
      last.set(account, row.createdAt);
      return { row, window };
    });
}

/** The live card payments and refunds of a window. One a provider confirmed is not on a slip. */
export function windowEntries(db: Db, storeId: string, window: CardWindow) {
  let query = db
    .selectFrom('moneyEntries')
    .where('storeId', '=', storeId)
    .where('kind', 'in', ['payment_received', 'refund_paid'])
    .where('account', '=', window.account)
    .where('voidedBy', 'is', null)
    .where('provider', 'is', null);
  if (window.after !== null) query = query.where('createdAt', '>', window.after);
  if (window.upTo !== null) query = query.where('createdAt', '<=', window.upTo);
  return query;
}

export interface CardTotals {
  /** What the slip should print: payments less refunds, without those an owner found missing. */
  readonly expected: number;
  readonly payments: number;
  /** When the first of them was taken; null with none. */
  readonly since: number | null;
}

export async function windowTotals(
  db: Db,
  storeId: string,
  window: CardWindow,
): Promise<CardTotals> {
  const row = await windowEntries(db, storeId, window)
    .where((eb) => eb.or([eb('checkedOutcome', 'is', null), eb('checkedOutcome', '!=', 'missing')]))
    .select([
      sql<
        string | number | null
      >`SUM(CASE WHEN kind = 'refund_paid' THEN -amount ELSE amount END)`.as('expected'),
      sql<string | number>`COUNT(CASE WHEN kind = 'payment_received' THEN 1 END)`.as('payments'),
      sql<string | number | null>`MIN(created_at)`.as('since'),
    ])
    .executeTakeFirst();
  return {
    expected: Number(row?.expected ?? 0),
    payments: Number(row?.payments ?? 0),
    since: row?.since == null ? null : Number(row.since),
  };
}

/** The store's settlements that stand, for their windows. */
export async function standingSettlements(db: Db, storeId: string) {
  const rows = await db
    .selectFrom('moneyEntries')
    .select([
      'id',
      'account',
      'amount',
      'createdAt',
      'checkedOutcome',
      'checkedAt',
      'createdBy',
      'receiptJson',
    ])
    .where('storeId', '=', storeId)
    .where('kind', '=', 'card_settled')
    .where('voidedBy', 'is', null)
    .execute();
  return rows.map((row) => ({
    ...row,
    amount: Number(row.amount),
    createdAt: Number(row.createdAt),
  }));
}

export type StandingSettlement = Awaited<ReturnType<typeof standingSettlements>>[number];

/** What each machine took since its last settlement. */
export function openWindow(
  settlements: readonly StandingSettlement[],
  account: string,
): CardWindow {
  const times = settlements.filter((row) => row.account === account).map((row) => row.createdAt);
  return { account, after: times.length === 0 ? null : Math.max(...times), upTo: null };
}

/**
 * Whether an owner had already matched the settlement that covers this card payment or refund: the
 * total they agreed to did not have it. Asked on the server, once the op is in the records.
 */
export async function landedInMatchedSettlement(
  db: Db,
  op: { readonly storeId: string | null; readonly entityId: string },
): Promise<boolean> {
  if (op.storeId === null) return false;
  const entry = await db
    .selectFrom('moneyEntries')
    .select(['account', 'createdAt'])
    .where('id', '=', op.entityId)
    .where('storeId', '=', op.storeId)
    .where('kind', 'in', ['payment_received', 'refund_paid'])
    .where('voidedBy', 'is', null)
    .where('provider', 'is', null)
    .executeTakeFirst();
  if (entry === undefined) return false;
  return (await coveringSettlement(db, op.storeId, entry))?.checkedOutcome === 'matched';
}

/** The settlement that covers a card payment or refund made then. */
async function coveringSettlement(
  db: Db,
  storeId: string,
  entry: { readonly account: string | null; readonly createdAt: number },
): Promise<{ readonly id: string; readonly checkedOutcome: string | null } | undefined> {
  if (entry.account === null) return undefined;
  return db
    .selectFrom('moneyEntries')
    .select(['id', 'checkedOutcome'])
    .where('storeId', '=', storeId)
    .where('kind', '=', 'card_settled')
    .where('account', '=', entry.account)
    .where('voidedBy', 'is', null)
    .where('createdAt', '>=', entry.createdAt)
    .orderBy('createdAt')
    .orderBy('id')
    .executeTakeFirst();
}

/** The records whose "Cocok" says a payment's money came in: itself, and the settlement over it. */
export async function matchedOn(db: Db, storeId: string, entryId: string): Promise<string[]> {
  const entry = await db
    .selectFrom('moneyEntries')
    .select(['account', 'createdAt'])
    .where('id', '=', entryId)
    .where('storeId', '=', storeId)
    .where('kind', '=', 'payment_received')
    .where('provider', 'is', null)
    .executeTakeFirst();
  if (entry === undefined) return [];
  const settlement = await coveringSettlement(db, storeId, entry);
  return [entryId, ...(settlement === undefined ? [] : [settlement.id])];
}

/** What found a payment's money in the bank: its card settlement, or the statement itself. */
export type MatchedAs = 'settlement' | 'statement';

/**
 * What a payment was matched as, cancelled or not; null when its money was not found, or a provider
 * confirms it. Cancelling a matched one takes money off the books that did come in, and a card
 * payment changes the difference of a settlement already agreed to.
 */
export async function matchedAs(
  db: Db,
  storeId: string,
  entryId: string,
): Promise<MatchedAs | null> {
  const entry = await db
    .selectFrom('moneyEntries')
    .select(['account', 'createdAt', 'checkedOutcome', 'provider'])
    .where('id', '=', entryId)
    .where('storeId', '=', storeId)
    .where('kind', '=', 'payment_received')
    .executeTakeFirst();
  // One found missing is in no settlement's total either (`windowTotals`).
  if (entry === undefined || entry.provider !== null || entry.checkedOutcome === 'missing') {
    return null;
  }
  const settlement = await coveringSettlement(db, storeId, entry);
  if (settlement?.checkedOutcome === 'matched') return 'settlement';
  return entry.checkedOutcome === 'matched' ? 'statement' : null;
}

/** Whether this person took one of the card payments, or gave back one of the refunds, it covers. */
export async function tookInWindow(
  db: Db,
  storeId: string,
  settlementId: string,
  userId: string,
): Promise<boolean> {
  const covered = settlementWindows(await standingSettlements(db, storeId)).find(
    ({ row }) => row.id === settlementId,
  );
  if (covered === undefined) return false;
  const own = await windowEntries(db, storeId, covered.window)
    .select('id')
    .where('createdBy', '=', userId)
    .executeTakeFirst();
  return own !== undefined;
}

/**
 * The settlements that cannot be cancelled: the next one on their machine is matched, and would take
 * over their payments as answered for.
 */
export function lockedSettlements(
  rows: readonly {
    readonly id: string;
    readonly account: string | null;
    readonly createdAt: number;
    readonly checkedOutcome: string | null;
  }[],
): ReadonlySet<string> {
  const locked = new Set<string>();
  const before = new Map<string, string>();
  for (const { row, window } of settlementWindows(rows)) {
    const previous = before.get(window.account);
    if (previous !== undefined && row.checkedOutcome === 'matched') locked.add(previous);
    before.set(window.account, row.id);
  }
  return locked;
}

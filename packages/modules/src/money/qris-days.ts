// The store's own QRIS in Cek catatan bank (product-scope.md, "QRIS a day at a time"): the bank pays
// QRIS out in batches, so an owner holds a day's total against the statement, not each payment. A
// day's line holds the payments nobody has answered for; "Cocok" answers for those it was shown
// with, so one that syncs later comes back as a line of its own. One found missing leaves the line
// and is listed alone. A payment a provider confirmed is never here.
import { sql } from 'kysely';
import { z } from 'zod';

import type { QueryContext, QueryPage } from '@bolusi/core';
import { STORE_UTC_OFFSET_MS, storeDayBounds } from '@bolusi/schemas';

import { feeKept, ratesByAccount, type Rate } from './bank-fees.js';
import { MONEY_PERMISSION, paymentAccountIdOf, paymentAccountRef } from './constants.js';
import { entryRows, type MoneyEntryRow } from './queries.js';
import type { MoneyDatabase } from './schema.js';

type Qctx = QueryContext<MoneyDatabase>;

const DAY_MS = 86_400_000;

export interface QrisDayRow {
  readonly account: string;
  readonly name: string;
  /** The store day's first millisecond. */
  readonly day: number;
  /** When the first of them was taken. */
  readonly since: number;
  /** Null for the payments still to check, else those found on the statement. */
  readonly outcome: 'matched' | null;
  readonly total: number;
  /** What the bank should have paid out of it; null where it keeps nothing, or no fee is known. */
  readonly arrives: number | null;
  /** The payments the line stands for, oldest first. */
  readonly entryIds: readonly string[];
}

/** One payment, as far as its day's line needs it. */
export interface QrisPayment {
  readonly id: string;
  readonly account: string;
  readonly amount: number;
  readonly createdAt: number;
}

/** The lines of these payments: one for each method and store day, oldest first. */
export function qrisDayRows(
  payments: readonly QrisPayment[],
  outcome: QrisDayRow['outcome'],
  nameOf: (account: string) => string,
  ratesOf: (account: string) => readonly Rate[],
): QrisDayRow[] {
  const groups = new Map<string, QrisPayment[]>();
  for (const payment of [...payments].sort(
    (a, b) => a.createdAt - b.createdAt || (a.id < b.id ? -1 : 1),
  )) {
    const key = `${String(storeDayBounds(payment.createdAt).start)}@${payment.account}`;
    const group = groups.get(key);
    if (group === undefined) groups.set(key, [payment]);
    else group.push(payment);
  }
  return [...groups.values()].map((group) => {
    const { account, createdAt } = group[0]!;
    const total = group.reduce((sum, { amount }) => sum + amount, 0);
    const rates = ratesOf(account);
    const kept = group.reduce((sum, one) => sum + feeKept(rates, one.createdAt, one.amount), 0);
    return {
      account,
      name: nameOf(account),
      day: storeDayBounds(createdAt).start,
      since: createdAt,
      outcome,
      total,
      arrives: kept === 0 ? null : total - kept,
      entryIds: group.map(({ id }) => id),
    };
  });
}

/** The payments the counter took by hand through a QRIS of the store, still standing. */
function ownQris(qctx: Qctx, accounts: readonly string[]) {
  return qctx.db
    .selectFrom('moneyEntries')
    .where('storeId', '=', qctx.storeId ?? '')
    .where('kind', '=', 'payment_received')
    .where('account', 'in', [...accounts])
    .where('voidedAt', 'is', null)
    .where('provider', 'is', null);
}

async function qrisAccounts(qctx: Qctx): Promise<ReadonlyMap<string, string>> {
  const rows = await qctx.db
    .selectFrom('moneyAccounts')
    .select(['id', 'name'])
    .where('tenantId', '=', qctx.tenantId)
    .where('kind', '=', 'qris')
    .execute();
  return new Map(rows.map(({ id, name }) => [paymentAccountRef(id), name]));
}

// ── qrisDays ───────────────────────────────────────────────────────────────────────────────────

/** How many lines a page holds: a month of one method. */
export const QRIS_DAYS_PAGE = 31;

export const qrisDaysInput = z
  .object({
    /** Instead of those still to check: the ones found on the statement since then (ms). */
    matchedSince: z.number().int().nonnegative().optional(),
    /** The oldest lines, this many. */
    limit: z.number().int().min(1).max(3_100).default(QRIS_DAYS_PAGE),
  })
  .strict();

async function qrisDaysHandler(
  { matchedSince, limit }: z.output<typeof qrisDaysInput>,
  qctx: Qctx,
): Promise<QueryPage<QrisDayRow>> {
  const names = await qrisAccounts(qctx);
  if (names.size === 0) return { rows: [], nextCursor: null };
  let payments = ownQris(qctx, [...names.keys()]);
  payments =
    matchedSince === undefined
      ? payments.where('checkedOutcome', 'is', null)
      : payments.where('checkedOutcome', '=', 'matched').where('checkedAt', '>=', matchedSince);
  const day = sql<
    string | number
  >`(created_at + ${sql.lit(STORE_UTC_OFFSET_MS)}) / ${sql.lit(DAY_MS)}`;
  // The oldest lines' last day, so a long list left unchecked is not read whole.
  const days = await payments
    .select(day.as('day'))
    .groupBy(['account', day])
    .orderBy(day)
    .limit(limit + 1)
    .execute();
  const last = days.at(limit - 1) ?? days.at(-1);
  if (last === undefined) return { rows: [], nextCursor: null };
  const taken = await payments
    .select(['id', 'account', 'amount', 'createdAt'])
    .where('createdAt', '<', (Number(last.day) + 1) * DAY_MS - STORE_UTC_OFFSET_MS)
    .execute();
  // What the bank keeps is the owners' to read (`methodFees`).
  const rates = qctx.hasPermission(MONEY_PERMISSION.recordAccountMoney)
    ? await ratesByAccount(qctx.db, { tenantId: qctx.tenantId, storeId: qctx.storeId ?? '' })
    : new Map<string, readonly Rate[]>();
  const rows = qrisDayRows(
    taken.map((row) => ({
      id: row.id,
      account: row.account ?? '',
      amount: Number(row.amount),
      createdAt: Number(row.createdAt),
    })),
    matchedSince === undefined ? null : 'matched',
    (account) => names.get(account) ?? '',
    (account) => rates.get(paymentAccountIdOf(account) ?? '') ?? [],
  );
  return { rows, nextCursor: days.length > limit ? String(limit) : null };
}

export const qrisDaysQuery = {
  name: 'qrisDays',
  permission: MONEY_PERMISSION.checkPayments,
  input: qrisDaysInput,
  handler: qrisDaysHandler,
} as const;

// ── qrisDayPayments (the payments behind one line) ─────────────────────────────────────────────

export const qrisDayPaymentsInput = z
  .object({
    account: z.string(),
    day: z.number().int(),
    /** Those found since then, for a line that is matched; else those not found yet. */
    matchedSince: z.number().int().nonnegative().optional(),
  })
  .strict();

async function qrisDayPaymentsHandler(
  { account, day, matchedSince }: z.output<typeof qrisDayPaymentsInput>,
  qctx: Qctx,
): Promise<QueryPage<MoneyEntryRow>> {
  if (!(await qrisAccounts(qctx)).has(account)) return { rows: [], nextCursor: null };
  const { start, end } = storeDayBounds(day);
  const payments = ownQris(qctx, [account])
    .where('createdAt', '>=', start)
    .where('createdAt', '<', end);
  const rows = await (
    matchedSince === undefined
      ? payments.where((eb) =>
          eb.or([eb('checkedOutcome', 'is', null), eb('checkedOutcome', '=', 'missing')]),
        )
      : payments.where('checkedOutcome', '=', 'matched').where('checkedAt', '>=', matchedSince)
  )
    .selectAll()
    .orderBy('createdAt')
    .orderBy('id')
    .execute();
  return { rows: await entryRows(qctx, rows), nextCursor: null };
}

export const qrisDayPaymentsQuery = {
  name: 'qrisDayPayments',
  permission: MONEY_PERMISSION.checkPayments,
  input: qrisDayPaymentsInput,
  handler: qrisDayPaymentsHandler,
} as const;

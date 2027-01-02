// The `money` op rules: what must hold in the current records for each money op to be recorded.
// Run on the device before saving and on the server before accepting a push (core module/op-rules.ts).
//
// The server judges every pushed op on its own, so each rule is safe alone: no op the counter may
// record lets money leave the store without an owner, whatever happens to the ops around it.
//   - A charge must be exactly what the document's module says it costs (documents.ts).
//   - A refund without an owner gives back no more than the customer paid beyond their charges,
//     and only through the account that overpaid (`overpaidByAccount`: the bill is covered by the
//     payments in the order they came in), so a made-up transfer cannot come back as cash. What was
//     paid with a sale itself counts as one payment, so its cash may go back first, up to that cash.
//   - Lowering a charge, voiding a payment and settling a cash difference are owners' permissions.
//   - Nobody refunds more on a document than its customer paid in payments that still count.
//
// Every read is constrained to the op's own store. Postgres hands `bigint` sums back as strings,
// hence the `Number(...)`.
import { sql, type Kysely } from 'kysely';

import {
  defineRefusals,
  OWNER_POWER_PERMISSIONS,
  refuseUnlessHappened,
  isUnheard,
  refuseUnlessUnheard,
  type OpRule,
  type RuleRefusal,
} from '@bolusi/core';
import { storeDayBounds, storeDayOf, type SignedOperation } from '@bolusi/schemas';

import { approvedPermitInputs } from '../approvals/permits.js';
import { isBankMove, OWNER_MONEY_KIND } from './bank-moves.js';
import { bookAccountOf, isBookKind, LOAN_DOCUMENT, type BookRecorded } from './books.js';
import { startsInTime, type CostMonths } from './cost-months.js';
import { lateDayProblem, recordTimes } from './late.js';
import { lockedSettlements, standingSettlements, tookInWindow } from './card-windows.js';
import {
  CASH_ACCOUNT,
  FROM_BANK,
  DEFAULT_COST_LIMIT,
  DEPOSIT_SETTLING_KINDS,
  DEPOSIT_DOCUMENT_KIND,
  DRAWER_KIND,
  MONEY_APPROVAL_KIND,
  MONEY_CONFLICT_KEY,
  MONEY_ENTRY_ENTITY,
  MONEY_OP,
  MONEY_OWNER_ENTRY_ENTITY,
  MONEY_PERMISSION,
  NO_MONEY_ACCOUNTS,
  SYSTEM_ACCOUNT,
  drawerAccountId,
  goesThroughAccount,
  handedToOwner,
  hasCategory,
  settledFrom,
  type CashMoveKind,
  type CategoryKind,
  CASH_OUT_KINDS,
  isCashOut,
  PAYOUT_DIRECTION,
  paymentAccountIdOf,
  referenceRequired,
  type MoneyAccountKind,
  type PaymentAccountKind,
  type CountShift,
} from './constants.js';
import { depositRecordsKnown, depositTakenUnseen, depositThatPaid } from './deposits.js';
import {
  categoryList,
  categoryListProblems,
  STAFF_DUES_CATEGORY,
  takesForRepairs,
  type MoneyCategory,
} from './categories.js';
import type {
  DocumentLookup,
  MoneyDocument,
  MoneyDocumentSource,
  MoneyDocumentSources,
} from './documents.js';
import { reaches } from './paid-into.js';
import type { MoneyPayoutSource, MoneyPayoutSources, PayoutKind } from './payouts.js';
import { isOpenCheck, openingOfCounts, sameCount, type OpenCheckFacts } from './count-checks.js';
import type { OutsideJobSource } from './outside-job.js';
import type { PayDatabase } from '../pay/schema.js';
import type { MoneyDatabase } from './schema.js';
import { voidedOff, type VoidsJudged } from './voided-off.js';
import { SALES_DOCUMENT_KIND, SALES_OP } from '../sales/constants.js';
import { customerRecords } from '../shared/same-customer.js';

type Rule = OpRule<MoneyDatabase>;
type Db = Pick<Kysely<MoneyDatabase>, 'selectFrom'>;

/** Every reason a money change is refused, each with its own copy at `money.refusal.<reason>`. */
export const MONEY_REFUSALS = defineRefusals(
  'money',
  [
    'alreadyRecorded',
    'drawerStoreClosed',
    'depositStoreClosed',
    'documentNotFound',
    'notChargeable',
    'chargeMismatch',
    'aboveCharged',
    'notReducible',
    'goodsNotBack',
    'aboveOwed',
    'accountNotUsable',
    'referenceRequired',
    'tenderedTooLow',
    'paymentNotFound',
    'alreadyVoided',
    'replacementNotFound',
    'refundAboveCredit',
    'refundAwaitsOwner',
    'notCharged',
    'refundAbovePaid',
    'paymentRefunded',
    'notThisStore',
    'accountKindChanged',
    'countRequired',
    'countNotFound',
    'countSettled',
    'countSuperseded',
    'differenceChanged',
    'openingNotFirst',
    'overLimit',
    'cashMoveNotFound',
    'laterCountSettled',
    'providerConfirmed',
    'notCheckable',
    'alreadyChecked',
    'ownEntry',
    'payoutNotFound',
    'payoutNotAllowed',
    'wrongBook',
    'notADrawer',
    'drawerNotYours',
    'sameDrawer',
    'sameAccount',
    'mainDrawerStays',
    'categoryNotUsable',
    'categoryListInvalid',
    'incomeNotAllowed',
    'cashOutNeedsApproval',
    'receiptRequired',
    'accountMoneyNotAllowed',
    'checkedByOwner',
    'receiptUsed',
    'checkSkipped',
    'checkNotFollowed',
    // A card machine's settlement slip.
    'notCardMachine',
    'settlementNotFound',
    'settlementChecked',
    'settlementOthers',
    'slipUsed',
    'nextSettlementChecked',
    // A deposit found missing, settled as a kasbon or a loss.
    'depositNotMissing',
    'depositSettled',
    'depositMismatch',
    'depositOwnersOnly',
    'feeStart',
    'onlyByServer',
    'notDepositor',
    // The owners' guided entries (books.ts).
    'bookEntryNotFound',
    'loanNotFound',
    'aboveLoan',
    'openingRecorded',
    'taxPaid',
    'taxMonthAhead',
    // A record entered late (late.ts).
    'lateDay',
    'costMonths',
    'lateDrawer',
    'monthClosed',
    'beforeLoan',
    'loanHasPayments',
    // A customer's deposit ("Titipan").
    'notDepositCustomer',
    'aboveDeposit',
    'depositSpent',
    'depositOpenedTwice',
    // Goods swapped ("Tukar barang").
    'notExchanged',
    'paidByExchange',
    // A store's monthly costs ("Biaya rutin", recurring.ts).
    'recurringNotFound',
    'recurringEntryMismatch',
    'recurringSkipOwners',
    'recurringSettled',
    'recurringNotDue',
    // A cost paying an outside technician (outside-job.ts).
    'outsideJobNotFound',
    'takerNeeded',
  ] as const,
  // The server records cash as it really moved, so only a device that sees the drawer stops a
  // move above it.
  ['moveAboveDrawer'] as const,
);
const { refuse } = MONEY_REFUSALS;

/**
 * A limited role (a manager) uses an owner's decision only as far as its store's limit goes
 * (core authz/limits.ts), on the record and in the day; owners have no limit.
 */
async function requireWithinLimit(
  op: SignedOperation,
  ctx: Pick<Parameters<Rule>[1], 'withinLimit'>,
  permissionId: string,
  amount: number,
  on: { readonly record: string | null; readonly takenOff?: number },
): Promise<void> {
  if (await ctx.withinLimit(op.userId, permissionId, amount, on)) return;
  throw refuse('overLimit', {
    code: 'PERMISSION_DENIED',
    details: { permissionId, issue: `above the limit for ${amount}` },
  });
}

/** Whether `userId` holds an owner's power in the op's store (core auth/staff.ts). */
async function isOwner(
  ctx: Pick<Parameters<Rule>[1], 'holdsPermission'>,
  userId: string,
): Promise<boolean> {
  for (const permissionId of OWNER_POWER_PERMISSIONS) {
    if (await ctx.holdsPermission(userId, permissionId, { uses: false })) return true;
  }
  return false;
}

function payloadOf<T>(op: SignedOperation): T {
  return op.payload as unknown as T;
}

/** Money ops are store-scoped (accounts aside), so a null store never matches a row. */
function storeOf(op: SignedOperation): string {
  return op.storeId ?? '';
}

// ── reads shared with the queries ──────────────────────────────────────────────────────────────

/** The stores a central account names; empty for every store. */
export function centralStoreIds(storeIdsJson: string | null): string[] {
  return JSON.parse(storeIdsJson ?? '[]') as string[];
}

/** Whether this store sees an account: its own, or a central one shared with every store or it. */
export function accountVisibleTo(
  account: { storeId: string | null; storeIds: readonly string[] },
  storeId: string,
): boolean {
  if (account.storeId !== null) return account.storeId === storeId;
  return account.storeIds.length === 0 || account.storeIds.includes(storeId);
}

/**
 * The configured account with this id, if this store may take money through it: an active account
 * it sees. Refunds may also go back through a since deactivated one the customer paid with.
 */
export async function usableAccount(
  db: Db,
  tenantId: string,
  storeId: string,
  accountId: string,
  options: { includeInactive?: boolean; unsharedToo?: boolean } = {},
): Promise<{ kind: MoneyAccountKind } | null> {
  // The main drawer's settings, under the store's id: its money is always `cash`, or part of it
  // would sit in a drawer nobody counts.
  if (accountId === storeId) return null;
  let query = db
    .selectFrom('moneyAccounts')
    .select(['kind', 'storeId', 'storeIdsJson'])
    .where('id', '=', accountId)
    .where('tenantId', '=', tenantId);
  if (options.includeInactive !== true) query = query.where('active', '=', 1);
  const row = await query.executeTakeFirst();
  if (row === undefined) return null;
  // A central account no longer shared with this store still holds what it took here.
  const sharedOnce = options.unsharedToo === true && row.storeId === null;
  if (
    !sharedOnce &&
    !accountVisibleTo({ ...row, storeIds: centralStoreIds(row.storeIdsJson) }, storeId)
  ) {
    return null;
  }
  return { kind: row.kind as MoneyAccountKind };
}

/**
 * The configured account money went through: one this store may use (`usableAccount`), or one of its
 * own that another device turned off without this device having heard. The money has moved, so its
 * record stands and is flagged (core `refuseUnlessUnheard`); otherwise it is refused with `refusal`.
 */
export async function accountUsed(
  ctx: Pick<DrawerCtx, 'db' | 'unheard' | 'stands'>,
  op: SignedOperation,
  accountId: string,
  refusal: RuleRefusal,
): Promise<{ kind: MoneyAccountKind }> {
  const storeId = op.storeId ?? '';
  const open = await usableAccount(ctx.db, op.tenantId, storeId, accountId);
  if (open !== null) return open;
  const closed = await usableAccount(ctx.db, op.tenantId, storeId, accountId, {
    includeInactive: true,
  });
  if (closed === null) throw refusal;
  await refuseUnlessUnheard(ctx, refusal, [accountId]);
  return closed;
}

/** The roles a drawer is limited to; empty when every role uses it (or it has no settings). */
export async function drawerRoles(db: Db, storeId: string, drawer: string): Promise<string[]> {
  const id = drawerAccountId(drawer, storeId);
  if (id === null) return [];
  const row = await db
    .selectFrom('moneyAccounts')
    .select('roleIdsJson')
    .where('id', '=', id)
    .where('storeId', '=', storeId)
    .where('kind', '=', DRAWER_KIND)
    .executeTakeFirst();
  return JSON.parse(row?.roleIdsJson ?? '[]') as string[];
}

/** What one person spends on a store's costs in a day without asking: the owner's amount, or the default. */
export async function costLimit(db: Db, storeId: string): Promise<number> {
  const row = await db
    .selectFrom('moneyCostLimits')
    .select('amount')
    .where('storeId', '=', storeId)
    .executeTakeFirst();
  return row === undefined ? DEFAULT_COST_LIMIT : Number(row.amount);
}

/**
 * Whether someone may use a drawer: it is open to every role, they hold one of its roles, or they
 * manage the store's accounts (an owner, who could give themselves the role anyway).
 */
export function drawerOpenTo(
  roleIds: readonly string[],
  held: readonly string[],
  managesAccounts: boolean,
): boolean {
  return roleIds.length === 0 || managesAccounts || held.some((role) => roleIds.includes(role));
}

/** What the customer owes on a document now: positive owed, negative paid ahead. */
export async function documentBalance(
  db: Db,
  storeId: string,
  document: { kind: string; id: string },
): Promise<number> {
  const row = await db
    .selectFrom('moneyLines')
    .select(sql<string | number>`COALESCE(SUM(debit - credit), 0)`.as('balance'))
    .where('storeId', '=', storeId)
    .where('account', '=', SYSTEM_ACCOUNT.receivable)
    .where('documentKind', '=', document.kind)
    .where('documentId', '=', document.id)
    .executeTakeFirst();
  return Number(row?.balance ?? 0);
}

/** The flags a rule reads: the platform's conflicts table, as far as this needs it. */
interface FlagsDatabase {
  conflicts: { conflictKey: string; entityId: string; status: string };
}

/**
 * The other payments that may be the same money as payment `entryId`, latest first; none once
 * either was cancelled or the document is no longer paid above its charge. Those of the same amount
 * where there are any, else all the document still has. Before the bill, when nothing is above it
 * yet, only a DP of the very same amount counts. A deposit ("Titipan") is topped up at will.
 */
export async function otherPaymentsOf(
  db: Db,
  storeId: string,
  entryId: string,
): Promise<readonly string[]> {
  const payment = await db
    .selectFrom('moneyEntries')
    .select(['amount', 'documentKind', 'documentId'])
    .where('id', '=', entryId)
    .where('storeId', '=', storeId)
    .where('kind', '=', 'payment_received')
    .where('voidedBy', 'is', null)
    .executeTakeFirst();
  if (payment === undefined || payment.documentKind === null || payment.documentId === null) {
    return [];
  }
  const document = { kind: payment.documentKind, id: payment.documentId };
  if (document.kind === DEPOSIT_DOCUMENT_KIND) return [];
  if ((await documentBalance(db, storeId, document)) >= 0) return [];
  const others = await db
    .selectFrom('moneyEntries')
    .select(['id', 'amount'])
    .where('storeId', '=', storeId)
    .where('kind', '=', 'payment_received')
    .where('documentKind', '=', document.kind)
    .where('documentId', '=', document.id)
    .where('id', '!=', entryId)
    .where('account', '!=', SYSTEM_ACCOUNT.exchangedSale)
    .where('voidedBy', 'is', null)
    .orderBy('createdAt', 'desc')
    .orderBy('id', 'desc')
    .execute();
  const same = others.filter((row) => Number(row.amount) === Number(payment.amount));
  if (same.length > 0) return same.map((row) => row.id);
  const charged = await documentTotal(db, storeId, document, 'charge_recorded');
  return charged > 0 ? others.map((row) => row.id) : [];
}

/** Why a payment on a document waits for an owner: how its flag reads (`MONEY_CONFLICT_KEY`). */
export type PaymentAwaiting = 'paidAfterCancel' | 'paidTwice';

/**
 * Why nothing goes back on this document yet, or null: a payment on it is flagged and no owner has
 * looked at it. Until then the counter gives none of it back and Kas does not ask it to. One that
 * may be recorded twice waits no longer once either was cancelled.
 */
export async function paymentAwaitsOwner(
  db: Db,
  storeId: string,
  document: { readonly kind: string; readonly id: string },
): Promise<PaymentAwaiting | null> {
  const flags = await flaggedPayments(db, storeId, document);
  if (flags.some((row) => row.conflictKey === MONEY_CONFLICT_KEY.paidAfterCancel)) {
    return 'paidAfterCancel';
  }
  for (const { entityId } of flags) {
    if ((await otherPaymentsOf(db, storeId, entityId)).length > 0) return 'paidTwice';
  }
  return null;
}

/** The payments on this document flagged as `PaymentAwaiting` that no owner has looked at. */
async function flaggedPayments(
  db: Db,
  storeId: string,
  document: { readonly kind: string; readonly id: string },
) {
  const flagged = await (db as unknown as Kysely<FlagsDatabase>)
    .selectFrom('conflicts')
    .select(['entityId', 'conflictKey'])
    .where('conflictKey', 'in', [MONEY_CONFLICT_KEY.paidAfterCancel, MONEY_CONFLICT_KEY.paidTwice])
    .where('status', 'in', ['detected', 'surfaced'])
    .execute();
  if (flagged.length === 0) return [];
  const payments = await db
    .selectFrom('moneyEntries')
    .select('id')
    .where('storeId', '=', storeId)
    .where('documentKind', '=', document.kind)
    .where('documentId', '=', document.id)
    .execute();
  const here = new Set(payments.map((row) => row.id));
  return flagged.filter((row) => here.has(row.entityId));
}

/**
 * The other refunds that may be the same money given back as refund `entryId`, latest first. Those of
 * the same amount where there are any; else all the document has, once more went back on it than it
 * was overpaid or than was paid. An exchange's value moving on is no money, so one of the same
 * amount repeats nothing; but it takes from what was paid, so past that it is named too.
 */
export async function otherRefundsOf(
  db: Db,
  storeId: string,
  entryId: string,
): Promise<readonly string[]> {
  const refund = await db
    .selectFrom('moneyEntries')
    .select(['amount', 'documentKind', 'documentId'])
    .where('id', '=', entryId)
    .where('storeId', '=', storeId)
    .where('kind', '=', 'refund_paid')
    .where('account', '!=', SYSTEM_ACCOUNT.exchangedSale)
    .executeTakeFirst();
  if (refund === undefined || refund.documentKind === null || refund.documentId === null) return [];
  const document = { kind: refund.documentKind, id: refund.documentId };
  const others = await db
    .selectFrom('moneyEntries')
    .select(['id', 'amount', 'account'])
    .where('storeId', '=', storeId)
    .where('kind', '=', 'refund_paid')
    .where('documentKind', '=', document.kind)
    .where('documentId', '=', document.id)
    .where('id', '!=', entryId)
    .orderBy('createdAt', 'desc')
    .orderBy('id', 'desc')
    .execute();
  const same = others.filter(
    (row) =>
      row.account !== SYSTEM_ACCOUNT.exchangedSale && Number(row.amount) === Number(refund.amount),
  );
  if (same.length > 0) return same.map((row) => row.id);
  const above =
    (await documentBalance(db, storeId, document)) > 0 ||
    (document.kind !== DEPOSIT_DOCUMENT_KIND &&
      (await documentTotal(db, storeId, document, 'refund_paid')) >
        (await documentPaidIn(db, storeId, document)));
  return above ? others.map((row) => row.id) : [];
}

/** What these customer records hold as a deposit ("Titipan"), summed; below zero when overspent. */
export async function depositHeld(
  db: Db,
  storeId: string,
  customerIds: readonly string[],
): Promise<number> {
  let held = 0;
  for (const id of customerIds) {
    held -= await documentBalance(db, storeId, { kind: DEPOSIT_DOCUMENT_KIND, id });
  }
  return held;
}

/**
 * What a customer still has with a store as a deposit ("Titipan"): paid in, less what paid their
 * sales and what was given back, as the lines of their deposit documents say. A customer recorded
 * twice and joined has one Titipan.
 */
export async function depositLeft(db: Db, storeId: string, customerId: string): Promise<number> {
  return depositHeld(db, storeId, (await customerRecords(db, storeId)).all(customerId));
}

/** The total of one kind of record on a document. */
export async function documentTotal(
  db: Db,
  storeId: string,
  document: { kind: string; id: string },
  kind: 'charge_recorded' | 'charge_reduced' | 'refund_paid',
): Promise<number> {
  const row = await db
    .selectFrom('moneyEntries')
    .select(sql<string | number>`COALESCE(SUM(amount), 0)`.as('total'))
    .where('storeId', '=', storeId)
    .where('kind', '=', kind)
    .where('documentKind', '=', document.kind)
    .where('documentId', '=', document.id)
    .executeTakeFirst();
  return Number(row?.total ?? 0);
}

/**
 * What the book said was in the drawer when a count was made: the cash recorded before it, where a
 * correction that settled an earlier count stands at that count's moment rather than its own. A
 * count made before the owner settled the previous one, and synced after, so already includes it,
 * whatever order the devices synced in. Counts order by time, then id, as the drawer lists them.
 */
export async function countExpected(
  db: Db,
  storeId: string,
  drawer: string,
  count: CountMoment,
): Promise<number> {
  return (await countsExpected(db, storeId, drawer, [count]))[0]!;
}

/** When a count was made, and its id to order counts made in the same millisecond. */
export interface CountMoment {
  readonly id: string;
  readonly createdAt: number;
}

/**
 * {@link countExpected} for several counts of one drawer, in their order, reading the drawer's
 * whole book once. Each is the book's total less what came after the count: the lines recorded
 * since the earliest count (recent ones, for the counts a screen shows), and the corrections, which
 * stand at the moment of the count they settle.
 */
export async function countsExpected(
  db: Db,
  storeId: string,
  drawer: string,
  counts: readonly CountMoment[],
): Promise<number[]> {
  if (counts.length === 0) return [];
  const since = Math.min(...counts.map((count) => count.createdAt));
  const [total, later, corrections] = await Promise.all([
    drawerTotal(db, storeId, drawer),
    db
      .selectFrom('moneyLines')
      .select(['at', sql<string | number>`debit - credit`.as('net')])
      .where('storeId', '=', storeId)
      .where('account', '=', drawer)
      .where('at', '>=', since)
      .execute(),
    db
      .selectFrom('moneyEntries as e')
      .innerJoin('moneyEntries as c', 'c.id', 'e.relatedEntryId')
      .innerJoin('moneyLines as l', 'l.entryId', 'e.id')
      .select([
        'l.at',
        'c.id as countId',
        'c.createdAt as countAt',
        sql<string | number>`l.debit - l.credit`.as('net'),
      ])
      .where('e.storeId', '=', storeId)
      .where('e.kind', '=', 'cash_adjusted')
      .where('c.kind', '=', 'cash_counted')
      .where('l.account', '=', drawer)
      .execute(),
  ]);
  return counts.map((count) => {
    const before = (at: number, id: string) =>
      at < count.createdAt || (at === count.createdAt && id < count.id);
    let after = 0;
    for (const line of later) if (Number(line.at) >= count.createdAt) after += Number(line.net);
    for (const line of corrections) {
      const net = Number(line.net);
      // Taken out where it was recorded, put back where its count stands.
      if (Number(line.at) >= count.createdAt) after -= net;
      if (!before(Number(line.countAt), line.countId)) after += net;
    }
    return total - after;
  });
}

/**
 * What {@link countsExpected} finds for `count`, in the parts it is made of since `from`: what the
 * drawer held then, and what came in and went out until the count.
 */
export async function drawerSince(
  db: Db,
  storeId: string,
  drawer: string,
  { from, count }: { readonly from: number; readonly count: CountMoment },
): Promise<{ readonly before: number; readonly cashIn: number; readonly cashOut: number }> {
  const [[before = 0, expected = 0], lines] = await Promise.all([
    countsExpected(db, storeId, drawer, [{ id: '', createdAt: from }, count]),
    db
      .selectFrom('moneyLines as l')
      .innerJoin('moneyEntries as e', 'e.id', 'l.entryId')
      // A cancelled cash move is dated with the move, so the two make one line of nothing.
      .select(['e.id', 'l.at', sql<string | number>`SUM(l.debit - l.credit)`.as('net')])
      .where('l.storeId', '=', storeId)
      .where('l.account', '=', drawer)
      .where('l.at', '>=', from)
      .where('l.at', '<', count.createdAt)
      // A correction stands at the count it settles: it is what the parts do not explain.
      .where('e.kind', '!=', 'cash_adjusted')
      .groupBy(['e.id', 'l.at'])
      .execute(),
  ]);
  const cashIn = lines.reduce((sum, line) => sum + Math.max(0, Number(line.net)), 0);
  const out = before + cashIn - expected;
  // A drawer corrected upwards between two counts of the day came in.
  return out < 0 ? { before, cashIn: cashIn - out, cashOut: 0 } : { before, cashIn, cashOut: out };
}

/** The drawer's counts, by time then id. */
async function countsOf(db: Db, storeId: string, drawer: string) {
  const rows = await db
    .selectFrom('moneyEntries')
    .select(['id', 'amount', 'createdAt', 'relatedEntryId'])
    .where('storeId', '=', storeId)
    .where('kind', '=', 'cash_counted')
    .where((eb) =>
      drawer === CASH_ACCOUNT
        ? eb.or([eb('drawer', '=', CASH_ACCOUNT), eb('drawer', 'is', null)])
        : eb('drawer', '=', drawer),
    )
    .orderBy('createdAt')
    .orderBy('id')
    .execute();
  return rows.map((row) => ({
    id: row.id,
    counted: Number(row.amount),
    createdAt: Number(row.createdAt),
    follows: row.relatedEntryId,
  }));
}

/**
 * How much of each count's surplus the drawer already held when the store started on Bolusi, by
 * count: never profit ("Uang awal laci"). Once a count of the drawer was settled, what that
 * settlement booked, and nothing for any other; until then as `openingOfCounts` reads the counts.
 */
export async function openingParts(
  db: Db,
  storeId: string,
  drawer: string,
): Promise<ReadonlyMap<string, number>> {
  const settled = await db
    .selectFrom('moneyEntries')
    .select('id')
    .where('storeId', '=', storeId)
    .where('kind', '=', 'cash_adjusted')
    .where('drawer', '=', drawer)
    .executeTakeFirst();
  if (settled !== undefined) {
    const lines = await db
      .selectFrom('moneyEntries as e')
      .innerJoin('moneyLines as l', 'l.entryId', 'e.id')
      .select(['e.relatedEntryId', 'l.credit'])
      .where('e.storeId', '=', storeId)
      .where('e.kind', '=', 'cash_adjusted')
      .where('e.drawer', '=', drawer)
      .where('l.account', '=', SYSTEM_ACCOUNT.openingBalance)
      .execute();
    return new Map(
      lines.flatMap((line) =>
        line.relatedEntryId === null ? [] : [[line.relatedEntryId, Number(line.credit)]],
      ),
    );
  }
  const counts = await countsOf(db, storeId, drawer);
  const latest = counts.at(-1);
  if (latest === undefined) return new Map();
  // The latest is the one to settle: not over, there is nothing to look for in the others.
  if (latest.counted <= (await countExpected(db, storeId, drawer, latest))) return new Map();
  const expected = await countsExpected(db, storeId, drawer, counts);
  return openingOfCounts(
    counts.map((count, n) => ({ ...count, difference: count.counted - expected[n]! })),
  );
}

/** What of a count's difference still to settle is opening money: none once some was settled. */
export async function openingToSettle(
  db: Db,
  storeId: string,
  drawer: string,
  countId: string,
): Promise<number> {
  if ((await settledOf(db, storeId, countId)) !== null) return 0;
  return (await openingParts(db, storeId, drawer)).get(countId) ?? 0;
}

/** Whether a drawer was never counted and its book never held anything, but for its `first` count. */
export async function drawerUntouched(
  db: Db,
  storeId: string,
  drawer: string,
  first?: { readonly id: string; readonly at: number },
): Promise<boolean> {
  if ((await countsOf(db, storeId, drawer)).some((count) => count.id !== first?.id)) return false;
  let lines = db
    .selectFrom('moneyLines')
    .select('id')
    .where('storeId', '=', storeId)
    .where('account', '=', drawer);
  // What moved after that count, and reached this side first, changes nothing about it.
  if (first !== undefined) lines = lines.where('at', '<', first.at);
  return (await lines.executeTakeFirst()) === undefined;
}

/** Everything a drawer's book holds, from an index alone (client migration 99). */
export async function drawerTotal(db: Db, storeId: string, drawer: string): Promise<number> {
  const row = await db
    .selectFrom('moneyLines')
    .select(sql<string | number>`COALESCE(SUM(debit - credit), 0)`.as('balance'))
    .where('storeId', '=', storeId)
    .where('account', '=', drawer)
    .executeTakeFirst();
  return Number(row?.balance ?? 0);
}

/** A drawer's latest count, as a new count of it is judged against. */
interface LatestCount extends OpenCheckFacts {
  readonly id: string;
  readonly counted: number;
}

/** The latest count of `drawer` made at or before `at`, other than `except`; null for none. */
async function latestCount(
  db: Db,
  storeId: string,
  drawer: string,
  at: number,
  except: readonly string[],
): Promise<LatestCount | null> {
  const row = await db
    .selectFrom('moneyEntries')
    .select([
      'id',
      'amount',
      'reason',
      'createdAt',
      'createdBy',
      'firstCounted',
      'relatedEntryId',
      'expectedSeen',
      'countShift',
    ])
    .where('storeId', '=', storeId)
    .where('kind', '=', 'cash_counted')
    .where((eb) =>
      drawer === CASH_ACCOUNT
        ? eb.or([eb('drawer', '=', CASH_ACCOUNT), eb('drawer', 'is', null)])
        : eb('drawer', '=', drawer),
    )
    .where('createdAt', '<=', at)
    .where('id', 'not in', [...except])
    .orderBy('createdAt', 'desc')
    .orderBy('id', 'desc')
    .executeTakeFirst();
  if (row === undefined) return null;
  const createdAt = Number(row.createdAt);
  const counted = Number(row.amount);
  const settled = await settledOf(db, storeId, row.id);
  return {
    id: row.id,
    counted,
    note: row.reason,
    countedBy: row.createdBy,
    createdAt,
    firstCounted: row.firstCounted === null ? null : Number(row.firstCounted),
    checkedCount: row.relatedEntryId,
    difference:
      counted -
      (await countExpected(db, storeId, drawer, { id: row.id, createdAt })) -
      (settled ?? 0),
    seenDifference: row.expectedSeen === null ? null : counted - Number(row.expectedSeen),
    settled: settled !== null,
    shift: row.countShift,
  };
}

/** What of a count's difference was settled; null when none was. */
async function settledOf(db: Db, storeId: string, countId: string): Promise<number | null> {
  const row = await db
    .selectFrom('moneyEntries')
    .select([
      sql<string | number>`COUNT(*)`.as('times'),
      sql<string | number>`COALESCE(SUM(amount), 0)`.as('settled'),
    ])
    .where('storeId', '=', storeId)
    .where('kind', '=', 'cash_adjusted')
    .where('relatedEntryId', '=', countId)
    .executeTakeFirst();
  return Number(row?.times ?? 0) === 0 ? null : Number(row?.settled ?? 0);
}

/**
 * Whether this accepted count shows less of a difference than the drawer's count before it, which
 * was off and which no owner settled (`MONEY_CONFLICT_KEY.countRedone`). An unsettled difference
 * is still in the book, so an honest count finds it again; one that comes out nearer, or exact,
 * means cash moved without a record or the count is the screen's figure and not the drawer's.
 * That covers a blind check counted again in the form and a fresh count made later. Asked on the
 * server, after the count is in the records.
 */
export async function countShrankUnsettled(
  db: Db,
  storeId: string,
  countId: string,
): Promise<boolean> {
  const count = await db
    .selectFrom('moneyEntries')
    .select(['id', 'amount', 'drawer', 'createdAt'])
    .where('id', '=', countId)
    .where('storeId', '=', storeId)
    .where('kind', '=', 'cash_counted')
    .executeTakeFirst();
  if (count === undefined) return false;
  const drawer = count.drawer ?? CASH_ACCOUNT;
  const createdAt = Number(count.createdAt);
  const before = await latestCount(db, storeId, drawer, createdAt, [count.id]);
  if (before === null || before.difference === 0) return false;
  const difference =
    Number(count.amount) - (await countExpected(db, storeId, drawer, { id: count.id, createdAt }));
  return before.difference < 0 ? difference > before.difference : difference < before.difference;
}

/** The drawer's count right after this one, with who made it; null when it is the latest. */
export async function countAfter(
  db: Db,
  storeId: string,
  countId: string,
): Promise<{ readonly id: string; readonly createdBy: string } | null> {
  const next = await db
    .selectFrom('moneyEntries as n')
    .innerJoin('moneyEntries as c', (join) => join.onRef('c.storeId', '=', 'n.storeId'))
    .select(['n.id', 'n.createdBy'])
    .where('c.id', '=', countId)
    .where('c.storeId', '=', storeId)
    .where('c.kind', '=', 'cash_counted')
    .where('n.kind', '=', 'cash_counted')
    .where(sql<boolean>`COALESCE(n.drawer, 'cash') = COALESCE(c.drawer, 'cash')`)
    .where((eb) =>
      eb.or([
        eb('n.createdAt', '>', eb.ref('c.createdAt')),
        eb.and([eb('n.createdAt', '=', eb.ref('c.createdAt')), eb('n.id', '>', eb.ref('c.id'))]),
      ]),
    )
    .orderBy('n.createdAt')
    .orderBy('n.id')
    .executeTakeFirst();
  return next ?? null;
}

/**
 * A blind count is saved when it is checked, and the count saved after it names it, so leaving the
 * form never hides the figure first checked (a Kasir typing 0 to see the book, then the book's
 * figure). A count while the drawer's check is still open must follow it; one that follows names
 * the drawer's latest count, keeps its figure (as `firstCounted` where it differs), and, still off,
 * says why. A first figure is only ever a check's. All of it as the counting device knew it: a count
 * or a payment another device made meanwhile, unheard of there, makes no honest count wrong.
 */
async function requireCheckFollowed(
  ctx: Parameters<Rule>[1],
  op: SignedOperation,
  drawer: string,
): Promise<void> {
  const { db } = ctx;
  const { counted, note, firstCounted, checkedCount, expectedSeen, shift } = payloadOf<{
    counted: number;
    note: string;
    firstCounted?: number | null;
    checkedCount?: string | null;
    expectedSeen?: number | null;
    shift?: CountShift;
  }>(op);
  const store = storeOf(op);
  const unheard = [op.entityId];
  let latest = await latestCount(db, store, drawer, op.timestamp, unheard);
  while (latest !== null && (await isUnheard(ctx, [latest.id]))) {
    unheard.push(latest.id);
    latest = await latestCount(db, store, drawer, op.timestamp, unheard);
  }
  const notFollowed = () =>
    refuse('checkNotFollowed', {
      code: 'VALIDATION_FAILED',
      details: { field: 'checkedCount', entityId: checkedCount ?? null },
    });
  if ((checkedCount ?? null) === null) {
    if ((firstCounted ?? null) !== null) throw notFollowed();
    // Counting blind is not seeing the drawer's figure (kas.ts `seesExpected`): neither an owner's
    // power over cash nor cancelling payments above Rp 0. Only asked, never used.
    const asked = { uses: false } as const;
    const blind = async () =>
      !(await ctx.holdsPermission(op.userId, MONEY_PERMISSION.adjustCash, asked)) &&
      !(await ctx.withinLimit(op.userId, MONEY_PERMISSION.voidPayment, 1, asked));
    if (
      latest !== null &&
      isOpenCheck(latest, op.timestamp, {
        userId: op.userId,
        blind: await blind(),
        shift: shift ?? null,
      })
    ) {
      throw refuse('checkSkipped', {
        code: 'VALIDATION_FAILED',
        details: { field: 'checkedCount', entityId: latest.id },
      });
    }
    return;
  }
  if (
    latest === null ||
    latest.id !== checkedCount ||
    !sameCount(latest.shift, shift ?? null) ||
    latest.checkedCount !== null ||
    latest.firstCounted !== null ||
    (firstCounted ?? counted) !== latest.counted
  ) {
    throw notFollowed();
  }
  const expected = await countExpected(db, store, drawer, {
    id: op.entityId,
    createdAt: op.timestamp,
  });
  if (counted !== expected && counted !== (expectedSeen ?? null) && note.trim() === '') {
    throw refuse('checkNotFollowed', {
      code: 'VALIDATION_FAILED',
      details: { field: 'note', issue: 'a count still off after its check says why' },
    });
  }
}

/** A document's money record, as `overpaidByAccount` reads it. */
export interface OverpaymentEntry {
  readonly kind: string;
  readonly account: string | null;
  readonly amount: number;
  readonly voidedBy: string | null;
}

/**
 * What a document's customer may get back through each account without an owner. The bill is
 * covered by their payments in the order they came in, and each account gives back only what is
 * left of its own payments once the bill is covered, less what already went back through it. So
 * credit made by a payment through one account (an unchecked transfer) never comes back through
 * another (the drawer). `entries` are in the order they were recorded; a value may be negative.
 *
 * Payments made `together` (`paidAtSale`) cover it as one: any of their accounts gives back up to
 * what was paid through it, so the counter hands back cash first. Their sum can then pass what is
 * owed back, which the caller holds to.
 */
export function overpaidByAccount<E extends OverpaymentEntry>(
  entries: readonly E[],
  bill: number,
  together: (entry: E) => boolean = () => false,
): Map<string, number> {
  const overpaid = new Map<string, number>();
  const add = (account: string, amount: number) =>
    overpaid.set(account, (overpaid.get(account) ?? 0) + amount);
  const atOnce = new Map<string, number>();
  for (const entry of entries) {
    if (entry.kind !== 'payment_received' || entry.voidedBy !== null || !together(entry)) continue;
    if (entry.account === null) continue;
    atOnce.set(entry.account, (atOnce.get(entry.account) ?? 0) + entry.amount);
  }
  const paidAtOnce = [...atOnce.values()].reduce((sum, amount) => sum + amount, 0);
  const over = Math.max(0, paidAtOnce - Math.max(0, bill));
  for (const [account, amount] of atOnce) add(account, Math.min(amount, over));
  let uncovered = Math.max(0, bill - paidAtOnce);
  for (const entry of entries) {
    if (entry.account === null) continue;
    if (entry.kind === 'payment_received' && entry.voidedBy === null) {
      if (together(entry)) continue;
      const covers = Math.min(uncovered, entry.amount);
      uncovered -= covers;
      add(entry.account, entry.amount - covers);
    } else if (entry.kind === 'refund_paid') {
      add(entry.account, -entry.amount);
    }
  }
  return overpaid;
}

/**
 * For a document charged and paid in one go (`MoneyDocumentSource.paidAsCharged`): whether an entry
 * is a payment made by the time it was charged.
 */
export function paidAtSale(
  entries: readonly { readonly kind: string; readonly createdAt: number }[],
): (entry: { readonly createdAt: number }) => boolean {
  const chargedAt = entries.find((entry) => entry.kind === 'charge_recorded')?.createdAt;
  return (entry) => chargedAt !== undefined && entry.createdAt <= chargedAt;
}

/**
 * How `credit` goes back without an owner, through the accounts that overpaid
 * (`overpaidByAccount`): the drawer first, then each account in the order it was paid.
 */
export function refundSplit(
  entries: readonly OverpaymentEntry[],
  credit: number,
  bill: number,
): { account: string; amount: number }[] {
  const overpaid = overpaidByAccount(entries, bill);
  const accounts = [CASH_ACCOUNT, ...[...overpaid.keys()].filter((a) => a !== CASH_ACCOUNT)];
  const refunds: { account: string; amount: number }[] = [];
  let left = credit;
  for (const account of accounts) {
    if (left <= 0) break;
    const amount = Math.min(left, overpaid.get(account) ?? 0);
    if (amount <= 0) continue;
    refunds.push({ account, amount });
    left -= amount;
  }
  return refunds;
}

/**
 * What the counter may give back through one account of a document (`overpaidByAccount`), as its
 * phone knew it: without the `unseen` entries, and with the payments cancelled `unheard` of.
 */
async function overpaidThrough(
  db: Db,
  storeId: string,
  source: MoneyDocumentSource,
  document: { kind: string; id: string },
  account: string,
  unseen: readonly string[],
  unheard: readonly string[],
): Promise<number> {
  const rows = await db
    .selectFrom('moneyEntries')
    .select(['id', 'kind', 'account', 'amount', 'voidedBy', 'createdAt'])
    .where('storeId', '=', storeId)
    .where('documentKind', '=', document.kind)
    .where('documentId', '=', document.id)
    .orderBy('createdAt')
    .orderBy('id')
    .execute();
  const bill =
    (await documentTotal(db, storeId, document, 'charge_recorded')) -
    (await documentTotal(db, storeId, document, 'charge_reduced'));
  const entries = rows
    .filter((row) => !unseen.includes(row.id))
    .map((row) => ({
      ...row,
      amount: Number(row.amount),
      createdAt: Number(row.createdAt),
      voidedBy: unheard.includes(row.id) ? null : row.voidedBy,
    }));
  const together = source.paidAsCharged === true ? paidAtSale(entries) : undefined;
  return Math.max(0, overpaidByAccount(entries, bill, together).get(account) ?? 0);
}

/** What a document's customer paid in payments that still count (a voided one does not). */
export async function documentPaidIn(
  db: Db,
  storeId: string,
  document: { kind: string; id: string },
): Promise<number> {
  const row = await db
    .selectFrom('moneyEntries')
    .select(sql<string | number>`COALESCE(SUM(amount), 0)`.as('total'))
    .where('storeId', '=', storeId)
    .where('kind', '=', 'payment_received')
    .where('voidedBy', 'is', null)
    .where('documentKind', '=', document.kind)
    .where('documentId', '=', document.id)
    .executeTakeFirst();
  return Number(row?.total ?? 0);
}

/** What went back and what still counts as paid on a document, through one account if named. */
async function givenBackAndPaidIn(
  db: Db,
  storeId: string,
  document: { kind: string; id: string },
  account: string | undefined,
): Promise<{ refunded: number; paidIn: number }> {
  const rows = await db
    .selectFrom('moneyEntries')
    .select(['kind', sql<string | number>`COALESCE(SUM(amount), 0)`.as('total')])
    .where('storeId', '=', storeId)
    .where('documentKind', '=', document.kind)
    .where('documentId', '=', document.id)
    .where((eb) =>
      eb.or([
        eb('kind', '=', 'refund_paid'),
        eb.and([eb('kind', '=', 'payment_received'), eb('voidedBy', 'is', null)]),
      ]),
    )
    .$if(account !== undefined, (qb) => qb.where('account', '=', account!))
    .groupBy('kind')
    .execute();
  const total = (kind: string) => Number(rows.find((row) => row.kind === kind)?.total ?? 0);
  return { refunded: total('refund_paid'), paidIn: total('payment_received') };
}

/** Whether this store took a payment that still counts for the document through the account. */
async function paidThroughOnDocument(
  db: Db,
  storeId: string,
  document: { kind: string; id: string },
  account: string,
): Promise<boolean> {
  const row = await db
    .selectFrom('moneyEntries')
    .select('id')
    .where('storeId', '=', storeId)
    .where('kind', '=', 'payment_received')
    .where('account', '=', account)
    .where('voidedBy', 'is', null)
    .where('documentKind', '=', document.kind)
    .where('documentId', '=', document.id)
    .executeTakeFirst();
  return row !== undefined;
}

/**
 * What went back to a document's customer through its payment accounts beyond what was paid
 * through each, `outgoing` (the op being judged) taken off its account first.
 */
async function overdrawnAccounts(
  db: Db,
  storeId: string,
  document: { kind: string; id: string },
  outgoing: readonly { readonly account: string; readonly amount: number }[],
): Promise<number> {
  const rows = await db
    .selectFrom('moneyLines')
    .select(['account', sql<string | number>`COALESCE(SUM(debit - credit), 0)`.as('net')])
    .where('storeId', '=', storeId)
    .where('documentKind', '=', document.kind)
    .where('documentId', '=', document.id)
    .groupBy('account')
    .execute();
  const net = new Map<string, number>();
  for (const row of rows) {
    if (row.account === CASH_ACCOUNT || paymentAccountIdOf(row.account) !== null) {
      net.set(row.account, Number(row.net));
    }
  }
  // Goods brought back that paid for it have no account of their own: their worth goes back as cash,
  // unless a later swap moved it on.
  const swapped = await givenBackAndPaidIn(db, storeId, document, SYSTEM_ACCOUNT.exchangedSale);
  for (const { account, amount } of outgoing) net.set(account, (net.get(account) ?? 0) - amount);
  let overdrawn = 0;
  for (const value of net.values()) overdrawn += Math.max(0, -value);
  return Math.max(0, overdrawn - Math.max(0, swapped.paidIn - swapped.refunded));
}

async function entryExists(db: Db, id: string): Promise<boolean> {
  const shared = await db
    .selectFrom('moneyEntries')
    .select('id')
    .where('id', '=', id)
    .executeTakeFirst();
  if (shared !== undefined) return true;
  const owners = await db
    .selectFrom('moneyOwnerEntries')
    .select('id')
    .where('id', '=', id)
    .executeTakeFirst();
  return owners !== undefined;
}

/** Which book a payout lives in (payouts.ts): Kas, or the owners' own. */
export type PayoutBook = 'shared' | 'owner';

// ── the rules ──────────────────────────────────────────────────────────────────────────────────

function alreadyRecorded(op: SignedOperation) {
  return refuse('alreadyRecorded', {
    code: 'VALIDATION_FAILED',
    details: { field: 'entityId', issue: 'already recorded', entityId: op.entityId },
  });
}

async function requireFreshEntry(db: Db, op: SignedOperation): Promise<void> {
  if (await entryExists(db, op.entityId)) throw alreadyRecorded(op);
}

/** The main drawer, or a configured account (a method or a drawer) this store may use. */
async function requireAccount(
  db: Db,
  op: SignedOperation,
  account: string,
  options: { includeInactive?: boolean } = {},
): Promise<MoneyAccountKind | 'cash'> {
  if (account === CASH_ACCOUNT) return 'cash';
  const id = paymentAccountIdOf(account);
  const usable =
    id === null ? null : await usableAccount(db, op.tenantId, storeOf(op), id, options);
  if (usable === null) throw accountNotUsable(account);
  return usable.kind;
}

function accountNotUsable(account: string): RuleRefusal {
  return refuse('accountNotUsable', {
    code: 'VALIDATION_FAILED',
    details: { field: 'account', issue: 'not an account this store uses', account },
  });
}

/** The account money already went through (`accountUsed`), or the main drawer. */
async function requireAccountUsed(
  ctx: Pick<DrawerCtx, 'db' | 'unheard' | 'stands'>,
  op: SignedOperation,
  account: string,
): Promise<MoneyAccountKind | 'cash'> {
  if (account === CASH_ACCOUNT) return 'cash';
  const id = paymentAccountIdOf(account);
  if (id === null) throw accountNotUsable(account);
  return (await accountUsed(ctx, op, id, accountNotUsable(account))).kind;
}

/**
 * Whether an entry is ticked off against the bank's statement (Cocokkan mutasi): a payment, a card
 * machine's settlement, or cash deposited into a bank.
 */
export function statementChecked(entry: { kind: string; subKind: string | null }): boolean {
  return (
    entry.kind === 'payment_received' ||
    entry.kind === 'card_settled' ||
    (entry.kind === 'cash_moved' && entry.subKind === 'deposit')
  );
}

/** The standing entry that settles a deposit found missing (a kasbon or a loss), if any. */
export async function depositSettlement(
  db: Db,
  op: SignedOperation,
  depositId: string,
): Promise<{ readonly id: string; readonly kind: string } | undefined> {
  return db
    .selectFrom('moneyEntries')
    .select(['id', 'kind'])
    .where('relatedEntryId', '=', depositId)
    .where('storeId', '=', storeOf(op))
    .where('kind', 'in', [...DEPOSIT_SETTLING_KINDS])
    .where('voidedAt', 'is', null)
    .executeTakeFirst();
}

async function requireDepositUnsettled(db: Db, op: SignedOperation, depositId: string) {
  if ((await depositSettlement(db, op, depositId)) === undefined) return;
  throw refuse('depositSettled', {
    code: 'INVALID_TRANSITION',
    details: { entityType: MONEY_ENTRY_ENTITY, entityId: depositId },
  });
}

/** Whether an account kind is cash in a drawer. */
function isDrawerKind(kind: MoneyAccountKind | 'cash'): boolean {
  return kind === 'cash' || kind === DRAWER_KIND;
}

export type DrawerCtx = Pick<
  Parameters<Rule>[1],
  'db' | 'holdsPermission' | 'rolesOf' | 'storeClosed' | 'unheard' | 'stands'
>;

/** A store closes with its drawers empty, and nobody is there to open one again. */
async function requireOpenDrawer(
  ctx: Pick<DrawerCtx, 'storeClosed'>,
  op: SignedOperation,
  drawer: string,
): Promise<void> {
  if (await ctx.storeClosed(storeOf(op), op.timestamp)) {
    throw refuse('drawerStoreClosed', {
      code: 'VALIDATION_FAILED',
      details: { field: 'drawer', issue: 'the store has closed', account: drawer },
    });
  }
}

/** A store closes with every Titipan given back, and could not give back one it held again. */
async function requireDepositsOpen(
  ctx: Pick<DrawerCtx, 'storeClosed'>,
  op: SignedOperation,
): Promise<void> {
  if (await ctx.storeClosed(storeOf(op), op.timestamp)) {
    throw refuse('depositStoreClosed', {
      code: 'VALIDATION_FAILED',
      details: { field: 'document', issue: 'the store has closed' },
    });
  }
}

/** The op's author may use this drawer (`drawerOpenTo`), by the judging side's directory. */
export async function requireDrawerUse(ctx: DrawerCtx, op: SignedOperation, drawer: string) {
  await requireOpenDrawer(ctx, op, drawer);
  const roleIds = await drawerRoles(ctx.db, storeOf(op), drawer);
  if (roleIds.length === 0) return;
  const manages = await ctx.holdsPermission(op.userId, MONEY_PERMISSION.manageAccounts, {
    uses: false,
  });
  if (drawerOpenTo(roleIds, await ctx.rolesOf(op.userId), manages)) return;
  throw refuse('drawerNotYours', {
    code: 'PERMISSION_DENIED',
    details: { field: 'drawer', issue: 'not a drawer this person uses', account: drawer },
  });
}

/**
 * What one person spent on the store's costs between `from` and `before`, out of whichever drawer or
 * bank account, not counting cancelled ones: what the store's limit is held to over a store day.
 * For money leaving a bank account (`throughBank`) the owner's own money they took out of one counts
 * too: no owner confirms that afterwards, and only those who may record it read the owners' book.
 */
export async function costsTaken(
  db: Db,
  storeId: string,
  of: {
    readonly userId: string;
    readonly from: number;
    readonly before: number;
    readonly throughBank: boolean;
  },
): Promise<number> {
  const moves = await db
    .selectFrom('moneyEntries')
    .select(['subKind', 'drawer', 'amount'])
    .where('storeId', '=', storeId)
    .where('kind', '=', 'cash_moved')
    .where('subKind', 'in', of.throughBank ? CASH_OUT_KINDS : ['expense'])
    .where('voidedBy', 'is', null)
    .where('createdBy', '=', of.userId)
    .where('createdAt', '>=', of.from)
    .where('createdAt', '<', of.before)
    .execute();
  let total = 0;
  for (const move of moves) {
    if (
      move.subKind !== 'expense' &&
      (await isStoreDrawer(db, storeId, move.drawer ?? CASH_ACCOUNT))
    )
      continue;
    total += Number(move.amount);
  }
  if (!of.throughBank) return total;
  const owners = await db
    .selectFrom('moneyOwnerEntries')
    .select(sql<string | number>`COALESCE(SUM(amount), 0)`.as('total'))
    .where('storeId', '=', storeId)
    .where('kind', '=', OWNER_MONEY_KIND.withdrawal)
    .where('voidedBy', 'is', null)
    .where('createdBy', '=', of.userId)
    .where('createdAt', '>=', of.from)
    .where('createdAt', '<', of.before)
    .executeTakeFirst();
  return total + Number(owners?.total ?? 0);
}

/** Whether an owner approved this person's request for exactly this cash-out beforehand. */
export async function cashOutApproved(
  db: Db,
  out: {
    readonly id: string;
    readonly tenantId: string;
    readonly storeId: string;
    readonly userId: string;
    readonly kind: string;
    readonly amount: number;
    readonly drawer: string;
    readonly account: string | null;
  },
): Promise<boolean> {
  const permits = await approvedPermitInputs(db as unknown as Kysely<never>, {
    tenantId: out.tenantId,
    storeId: out.storeId,
    kind: MONEY_APPROVAL_KIND.cashOut,
    targetId: out.id,
    requestedBy: out.userId,
  });
  return permits.some((input) => {
    const asked = input as {
      kind?: unknown;
      amount?: unknown;
      drawer?: unknown;
      account?: unknown;
    };
    return (
      asked.kind === out.kind &&
      (asked.drawer ?? CASH_ACCOUNT) === out.drawer &&
      (asked.account ?? null) === out.account &&
      typeof asked.amount === 'number' &&
      out.amount <= asked.amount
    );
  });
}

/**
 * Who may take this money out of the business. A store owner takes any amount themselves, proven by
 * their approval PIN on a shared device, so nobody at the counter takes "Setor ke pemilik" in the
 * owner's name. Anyone else hands the owner any amount of drawer cash: an owner confirms it in Perlu
 * dicek afterwards. Their store costs, and the owner's money they take out of a bank account, are
 * held to the store's limit for a day (`costsTaken`), this one with it, so neither smaller sums nor
 * another drawer get past it. The day is the op's own, stretched to the day the server received it,
 * so a clock set back counts today's too. Above it, an owner approved the request for exactly this
 * record beforehand (`MONEY_APPROVAL_KIND.cashOut`, a permit on the entry id): asked by this same
 * person, the same kind, from the same drawer, and no more than they approved.
 */
async function requireCashOutAllowed(
  ctx: Pick<Parameters<Rule>[1], 'db' | 'holdsPermission' | 'receivedAt'>,
  op: SignedOperation,
  move: {
    readonly kind: string;
    readonly amount: number;
    readonly drawer: string;
    readonly account: string | null;
  },
): Promise<void> {
  if (!isCashOut(move.kind)) return;
  if (await ctx.holdsPermission(op.userId, MONEY_PERMISSION.manageAccounts)) return;
  const throughBank = !(await isStoreDrawer(ctx.db, storeOf(op), move.drawer));
  if (move.kind === 'withdrawal' && !throughBank) return;
  const limit = await costLimit(ctx.db, storeOf(op));
  const received = ctx.receivedAt ?? op.timestamp;
  const earlier = await costsTaken(ctx.db, storeOf(op), {
    userId: op.userId,
    from: storeDayBounds(Math.min(op.timestamp, received)).start,
    before: storeDayBounds(Math.max(op.timestamp, received)).end,
    throughBank,
  });
  if (earlier + move.amount <= limit) return;
  const out = { ...move, id: op.entityId, tenantId: op.tenantId, storeId: storeOf(op) };
  if (await cashOutApproved(ctx.db, { ...out, userId: op.userId })) return;
  throw refuse('cashOutNeedsApproval', {
    code: 'PERMISSION_DENIED',
    details: {
      field: 'amount',
      issue: `above the store's limit of ${limit} for the day`,
      limit,
      today: earlier,
    },
  });
}

/** What a store cost's receipt photo is known by: its media id, and the hash of its bytes. */
interface ReceiptRef {
  readonly mediaId: string;
  readonly sha256: string;
}

/**
 * A nota backs one store cost: the same photo (by its id, or the same bytes under another id) on a
 * cost of this store that still stands is refused, so one nota does not pay for two costs. Matched
 * in the entry's canonical JSON, where both are written as `"key":"value"`; an id and a hex hash
 * hold no LIKE wildcard.
 */
async function requireReceiptUnused(db: Db, op: SignedOperation, receipt: ReceiptRef) {
  const used = await db
    .selectFrom('moneyEntries')
    .select('id')
    .where('storeId', '=', storeOf(op))
    .where('kind', '=', 'cash_moved')
    .where('subKind', '=', 'expense')
    .where('voidedBy', 'is', null)
    .where('id', '!=', op.entityId)
    .where((eb) =>
      eb.or([
        eb('receiptJson', 'like', `%"mediaId":"${receipt.mediaId}"%`),
        eb('receiptJson', 'like', `%"sha256":"${receipt.sha256}"%`),
      ]),
    )
    .executeTakeFirst();
  if (used === undefined) return;
  throw refuse('receiptUsed', {
    code: 'VALIDATION_FAILED',
    details: { field: 'receipt', issue: 'already on another store cost', entityId: used.id },
  });
}

/** A settlement slip counts once: neither its photo nor its picture is on another settlement. */
async function requireSlipUnused(db: Db, op: SignedOperation, slip: ReceiptRef) {
  const used = await db
    .selectFrom('moneyEntries')
    .select('id')
    .where('storeId', '=', storeOf(op))
    .where('kind', '=', 'card_settled')
    .where('voidedBy', 'is', null)
    .where('id', '!=', op.entityId)
    .where((eb) =>
      eb.or([
        eb('receiptJson', 'like', `%"mediaId":"${slip.mediaId}"%`),
        eb('receiptJson', 'like', `%"sha256":"${slip.sha256}"%`),
      ]),
    )
    .executeTakeFirst();
  if (used === undefined) return;
  throw refuse('slipUsed', {
    code: 'VALIDATION_FAILED',
    details: { field: 'receipt', issue: 'already on another settlement', entityId: used.id },
  });
}

/** This store's settlement an op corrects or cancels, not cancelled yet. */
async function requireSettlement(db: Db, op: SignedOperation) {
  const entry = await db
    .selectFrom('moneyEntries')
    .select(['voidedBy', 'checkedOutcome', 'checkedBy', 'createdBy'])
    .where('id', '=', op.entityId)
    .where('storeId', '=', storeOf(op))
    .where('kind', '=', 'card_settled')
    .executeTakeFirst();
  if (entry === undefined) {
    throw refuse('settlementNotFound', {
      code: 'ENTITY_NOT_FOUND',
      details: { entityType: MONEY_ENTRY_ENTITY, entityId: op.entityId },
    });
  }
  if (entry.voidedBy !== null) {
    throw refuse('alreadyVoided', { details: { entityId: op.entityId } });
  }
  return entry;
}

/** An owner's tick stands until an owner changes it. */
async function requireOwnersTickKept(
  ctx: Pick<DrawerCtx, 'holdsPermission'>,
  op: SignedOperation,
  entry: { readonly checkedOutcome: string | null; readonly checkedBy: string | null },
): Promise<void> {
  if (entry.checkedOutcome === null || entry.checkedBy === null) return;
  if (entry.checkedBy === op.userId || (await isOwner(ctx, op.userId))) return;
  if (!(await isOwner(ctx, entry.checkedBy))) return;
  throw refuse('checkedByOwner', {
    code: 'PERMISSION_DENIED',
    details: { permissionId: MONEY_PERMISSION.checkPayments, issue: 'checked by an owner' },
  });
}

/** One of this store's drawers cash moved in or out of, which the author may use. */
async function requireDrawer(ctx: DrawerCtx, op: SignedOperation, drawer: string) {
  await requireDrawerOfKind(ctx, op, drawer, await requireAccountUsed(ctx, op, drawer));
}

async function requireDrawerOfKind(
  ctx: DrawerCtx,
  op: SignedOperation,
  drawer: string,
  kind: MoneyAccountKind | 'cash',
) {
  if (!isDrawerKind(kind)) {
    throw refuse('notADrawer', {
      code: 'VALIDATION_FAILED',
      details: { field: 'drawer', issue: 'not a cash drawer', account: drawer },
    });
  }
  await requireDrawerUse(ctx, op, drawer);
}

/** Whether money through `account` is drawer cash, without asking whether it is usable. */
export function isDrawerAccount(db: Db, op: SignedOperation, account: string): Promise<boolean> {
  return isStoreDrawer(db, storeOf(op), account);
}

/** As `isDrawerAccount`, for a store named by its id. */
export async function isStoreDrawer(db: Db, storeId: string, account: string): Promise<boolean> {
  if (account === CASH_ACCOUNT) return true;
  const id = paymentAccountIdOf(account);
  if (id === null) return false;
  const row = await db
    .selectFrom('moneyAccounts')
    .select('kind')
    .where('id', '=', id)
    .where('storeId', '=', storeId)
    .executeTakeFirst();
  return row?.kind === DRAWER_KIND;
}

/** The change a refund limit judges with what is already taken off a document. */
export interface TakenOffChange {
  readonly reduced?: number;
  readonly refund?: { readonly account: string; readonly amount: number };
  readonly voiding?: { readonly id: string; readonly amount: number; readonly account: string };
}

interface TakenOffScope {
  readonly tenantId: string;
  readonly storeId: string;
  readonly at: number;
  /** Counts every refund of a deposit, not only those of the store day of `at`. */
  readonly everyDay?: boolean;
}

/**
 * Everything taken off a document that its refund limit counts, `change` (the op being judged, at
 * `scope.at`) included: charge reductions, voided payments (`voidedOffDocument`) and refunds beyond what the
 * counter could give back. Once the document is charged in full, refunds count as far as they
 * left the customer owing (the refund command lowers the bill by that first, and the two then
 * count once, as the reduction), plus what went back through an account beyond what the customer
 * paid through it (`overdrawnAccounts`), so credit from a payment through one account does not
 * come back free through another. Before that, every refund counts. Documents linked by swaps
 * ("Tukar barang") count together, less the worth the swaps carried from one to the other.
 */
export async function takenOffDocument(
  db: Db,
  sources: MoneyDocumentSources,
  scope: TakenOffScope,
  document: { readonly kind: string; readonly id: string },
  change: TakenOffChange,
): Promise<number> {
  const own = await takenOffAlone(db, sources, scope, document, change);
  const links = await sources[document.kind]?.exchangeLinks?.(db as unknown as Kysely<never>, {
    tenantId: scope.tenantId,
    storeId: scope.storeId,
    documentId: document.id,
  });
  let linked = 0;
  for (const id of links?.documentIds ?? []) {
    linked += await takenOffAlone(db, sources, scope, { kind: document.kind, id }, {});
  }
  return own + linked - (links?.carried ?? 0);
}

/**
 * Whether a document is charged at least what it costs, so what was paid beyond is credit owed back:
 * charged its full amount, or settled with nothing to charge (a lost phone). A later price drop only
 * shrinks the credit.
 */
async function chargedInFull(
  db: Db,
  source: MoneyDocumentSource,
  document: { readonly kind: string; readonly id: string },
  lookup: { tenantId: string; storeId: string; documentId: string },
): Promise<boolean> {
  const expected = await source.charge(db as unknown as Kysely<never>, lookup);
  if (expected === null) return source.delivered(db as unknown as Kysely<never>, lookup);
  return (await documentTotal(db, lookup.storeId, document, 'charge_recorded')) >= expected.amount;
}

/**
 * What went back out of a customer's deposit in the store day of `at` (its last one with a refund
 * when `at` is no moment, for a request). A customer keeps one deposit for good, so counting every
 * refund it ever had would end a limited role's say on it.
 */
async function depositRefundsToday(
  db: Db,
  storeId: string,
  documentId: string,
  at: number,
): Promise<number> {
  const rows = await db
    .selectFrom('moneyEntries')
    .select(['amount', 'createdAt'])
    .where('storeId', '=', storeId)
    .where('kind', '=', 'refund_paid')
    .where('documentKind', '=', DEPOSIT_DOCUMENT_KIND)
    .where('documentId', '=', documentId)
    .execute();
  const last = Math.max(0, ...rows.map((row) => Number(row.createdAt)));
  const { start } = storeDayBounds(at === Number.MAX_SAFE_INTEGER ? last : at);
  return rows.reduce(
    (sum, row) => (Number(row.createdAt) >= start ? sum + Number(row.amount) : sum),
    0,
  );
}

/** `takenOffDocument` for the one document, whatever it was swapped with. */
async function takenOffAlone(
  db: Db,
  sources: MoneyDocumentSources,
  scope: TakenOffScope,
  document: { readonly kind: string; readonly id: string },
  change: TakenOffChange,
): Promise<number> {
  const store = scope.storeId;
  const reduced = change.reduced ?? 0;
  const refunded = change.refund?.amount ?? 0;
  const voided = change.voiding?.amount ?? 0;
  const source = sources[document.kind];
  const lookup = { tenantId: scope.tenantId, storeId: store, documentId: document.id };
  const refunds =
    (document.kind === DEPOSIT_DOCUMENT_KIND
      ? await depositRefundsToday(db, store, document.id, scope.everyDay === true ? 0 : scope.at)
      : await documentTotal(db, store, document, 'refund_paid')) + refunded;
  const balance = (await documentBalance(db, store, document)) - reduced + refunded + voided;
  const outgoing = [change.refund, change.voiding].filter((move) => move !== undefined);
  const refundsCounted =
    source !== undefined && (await chargedInFull(db, source, document, lookup))
      ? Math.min(
          refunds,
          Math.max(0, balance) + (await overdrawnAccounts(db, store, document, outgoing)),
        )
      : refunds;
  return (
    (await documentTotal(db, store, document, 'charge_reduced')) +
    reduced +
    (await voidedOffDocument(db, store, {
      ...document,
      voiding: change.voiding === undefined ? [] : [{ ...change.voiding, at: scope.at }],
      owed: balance,
    })) +
    refundsCounted
  );
}

/** A payment as a void reads it. */
export interface VoidedPayment {
  readonly id: string;
  readonly amount: string | number;
  readonly account: string | null;
  readonly documentKind: string | null;
  readonly documentId: string | null;
}

/**
 * What voiding this payment at `scope.at` counts against its store's refund limit: everything taken
 * off its document with it (`takenOffDocument`), or the payment alone when it has no document. The
 * rule, an approval request and the Kas screens all read it here, so they never disagree.
 */
export async function voidCounted(
  db: Db,
  sources: MoneyDocumentSources,
  scope: { readonly tenantId: string; readonly storeId: string; readonly at: number },
  entry: VoidedPayment,
): Promise<number> {
  const amount = Number(entry.amount);
  if (entry.documentKind === null || entry.documentId === null) return amount;
  return takenOffDocument(
    db,
    sources,
    scope,
    { kind: entry.documentKind, id: entry.documentId },
    { voiding: { id: entry.id, amount, account: entry.account ?? '' } },
  );
}

/**
 * For each of these drawers, when its latest count an owner settled was made. A drawer record from
 * before it is part of a book that owner put right: cancelling it would open the difference again.
 */
export async function settledCountsThrough(
  db: Db,
  storeId: string,
  drawers: readonly string[],
): Promise<ReadonlyMap<string, number>> {
  if (drawers.length === 0) return new Map();
  const rows = await db
    .selectFrom('moneyEntries as a')
    .innerJoin('moneyEntries as c', 'c.id', 'a.relatedEntryId')
    .select((eb) => ['c.drawer', eb.fn.max<number | string>('c.createdAt').as('at')])
    .where('a.storeId', '=', storeId)
    .where('a.kind', '=', 'cash_adjusted')
    .where('c.kind', '=', 'cash_counted')
    .where('c.drawer', 'in', [...new Set(drawers)])
    .groupBy('c.drawer')
    .execute();
  return new Map(rows.map((row) => [row.drawer ?? CASH_ACCOUNT, Number(row.at)]));
}

/**
 * Whether an owner settled a count of this drawer made after `at`. Exported for the modules whose
 * records take drawer cash (a supplier payment, pay).
 */
export async function settledCountAfter(
  db: Db,
  storeId: string,
  drawer: string,
  at: number,
): Promise<boolean> {
  return countSettledSince(await settledCountsThrough(db, storeId, [drawer]), drawer, at);
}

/**
 * Whether, by `settledCountsThrough`, an owner settled a count of `drawer` made after `at`: what
 * recorded drawer cash at `at` is then final. An account that is not a drawer is never counted.
 */
export function countSettledSince(
  through: ReadonlyMap<string, number>,
  drawer: string,
  at: number,
): boolean {
  return (through.get(drawer) ?? -Infinity) > at;
}

/** The deposits among `ids` an owner settled as a kasbon or a loss, while that settlement stands. */
export async function settledDeposits(
  db: Db,
  storeId: string,
  ids: readonly string[],
): Promise<ReadonlySet<string>> {
  if (ids.length === 0) return new Set();
  const rows = await db
    .selectFrom('moneyEntries')
    .select('relatedEntryId')
    .where('relatedEntryId', 'in', [...ids])
    .where('storeId', '=', storeId)
    .where('kind', 'in', [...DEPOSIT_SETTLING_KINDS])
    .where('voidedAt', 'is', null)
    .execute();
  return new Set(rows.flatMap((row) => (row.relatedEntryId === null ? [] : [row.relatedEntryId])));
}

/** The drawers a cash move moved cash in: a transfer between drawers moved it in both. */
export function cashMoveDrawers(entry: {
  readonly drawer: string | null;
  readonly subKind: string | null;
  readonly account: string | null;
}): readonly string[] {
  return [
    entry.drawer ?? CASH_ACCOUNT,
    ...(entry.subKind === 'transfer' && entry.account !== null ? [entry.account] : []),
  ];
}

/**
 * Why a standing cash move can no longer be cancelled, or null: a deposit settled as a kasbon or a
 * loss, or a later count of one of its drawers settled. The rule and Kas's Batalkan read it alike.
 */
export function cashMoveLock(
  entry: {
    readonly id: string;
    readonly createdAt: number;
    readonly drawer: string | null;
    readonly subKind: string | null;
    readonly account: string | null;
  },
  settledThrough: ReadonlyMap<string, number>,
  deposits: ReadonlySet<string>,
): 'depositSettled' | 'laterCountSettled' | null {
  if (deposits.has(entry.id)) return 'depositSettled';
  const later = cashMoveDrawers(entry).some((drawer) =>
    countSettledSince(settledThrough, drawer, entry.createdAt),
  );
  return later ? 'laterCountSettled' : null;
}

/** What a payment's cancel looks at on its document: money given back, and its deposit. */
export interface PaymentVoidFacts {
  /** Refunds and standing payments on the document, all accounts. */
  readonly refunded: number;
  readonly paidIn: number;
  /** The same through the payment's own account. */
  readonly refundedThrough: number;
  readonly paidInThrough: number;
  /** What is left of the deposit when the payment put money into one; null otherwise. */
  readonly depositLeft: number | null;
  /** Paid with the value of goods brought back ("Tukar barang"). */
  readonly byExchange: boolean;
}

/**
 * Why a standing payment can no longer be cancelled, or null. The book never shows more given back
 * than came in, on the document and through the payment's own account, so a payment whose money
 * was already handed back stays. Money left as a deposit that already paid for something stays too.
 * The rule and Kas's Batalkan read it alike.
 */
export function paymentVoidLock(
  amount: number,
  facts: PaymentVoidFacts,
): 'paymentRefunded' | 'depositSpent' | 'paidByExchange' | null {
  // The goods it stands for came back to the other sale: only the new sale's own cancel or return
  // undoes it.
  if (facts.byExchange) return 'paidByExchange';
  if (
    facts.refunded > facts.paidIn - amount ||
    facts.refundedThrough > facts.paidInThrough - amount
  ) {
    return 'paymentRefunded';
  }
  if (facts.depositLeft !== null && facts.depositLeft < amount) return 'depositSpent';
  return null;
}

function notExchanged(most: number) {
  return refuse('notExchanged', {
    code: 'VALIDATION_FAILED',
    details: { field: 'amount', issue: `at most ${Math.max(0, most)}` },
  });
}

/**
 * What an exchange's records of one kind come to: taken off the sale its pieces came from
 * (`charge_reduced`), or moved from it to the new sale (`refund_paid`).
 */
export async function exchangeEntries(
  db: Db,
  storeId: string,
  kind: 'charge_reduced' | 'refund_paid',
  newSaleId: string,
): Promise<number> {
  const row = await db
    .selectFrom('moneyEntries')
    .select(sql<string | number>`COALESCE(SUM(amount), 0)`.as('total'))
    .where('storeId', '=', storeId)
    .where('kind', '=', kind)
    .where('relatedEntryId', '=', newSaleId)
    .executeTakeFirst();
  return Number(row?.total ?? 0);
}

interface ChargeReduced {
  readonly document: MoneyDocument;
  readonly amount: number;
  readonly forRefund?: true;
  readonly goodsBack?: true;
}

interface UnheardEntry {
  readonly id: string;
  readonly amount: number;
  readonly at: number;
  readonly account: string | null;
}

/** What was taken off a document, or given back on it, that the op's phone had not heard of. */
async function unheardOn(
  db: Db,
  ctx: Pick<DrawerCtx, 'unheard'>,
  storeId: string,
  document: { readonly kind: string; readonly id: string },
  kind: 'charge_reduced' | 'refund_paid',
): Promise<readonly UnheardEntry[]> {
  if (ctx.unheard === undefined) return [];
  const rows = await db
    .selectFrom('moneyEntries')
    .select(['id', 'amount', 'createdAt', 'account'])
    .where('storeId', '=', storeId)
    .where('kind', '=', kind)
    .where('documentKind', '=', document.kind)
    .where('documentId', '=', document.id)
    .execute();
  if (rows.length === 0) return [];
  const unheard = await ctx.unheard(rows.map((row) => row.id));
  return rows
    .filter((row) => unheard.has(row.id))
    .map((row) => ({
      id: row.id,
      amount: Number(row.amount),
      at: Number(row.createdAt),
      account: row.account,
    }));
}

/** A document's payments cancelled on another phone, and what was recorded in their place. */
interface CancelledPayments {
  /** What the document's paid comes to less for it. */
  readonly amount: number;
  readonly ids: readonly string[];
  readonly replacements: readonly string[];
}
const NONE_CANCELLED: CancelledPayments = { amount: 0, ids: [], replacements: [] };

/**
 * Of these records, the ones another phone changed that this one had not heard of, nor pulled since:
 * an old time on the op brings none of them back. For what lets money go out.
 */
async function neverHeard(
  ctx: Pick<Parameters<Rule>[1], 'unheard' | 'pulled'>,
  entityIds: readonly string[],
  types?: readonly string[],
): Promise<ReadonlySet<string>> {
  if (ctx.unheard === undefined || entityIds.length === 0) return new Set();
  const never = new Set<string>();
  for (const id of await ctx.unheard(entityIds)) {
    if ((await ctx.pulled?.([id], types)) !== true) never.add(id);
  }
  return never;
}

/** The cancelled payments of a document that the op's phone had not heard were cancelled. */
export async function cancelledUnheard(
  db: Db,
  ctx: Pick<Parameters<Rule>[1], 'unheard' | 'pulled'>,
  storeId: string,
  document: { readonly kind: string; readonly id: string },
): Promise<CancelledPayments> {
  if (ctx.unheard === undefined) return NONE_CANCELLED;
  const payments = await db
    .selectFrom('moneyEntries')
    .select(['id', 'amount', 'voidedBy', 'relatedEntryId'])
    .where('storeId', '=', storeId)
    .where('kind', '=', 'payment_received')
    .where('documentKind', '=', document.kind)
    .where('documentId', '=', document.id)
    .execute();
  const cancelled = payments.filter((row) => row.voidedBy !== null);
  const unheard = await neverHeard(
    ctx,
    cancelled.map((row) => row.id),
    [MONEY_OP.paymentVoided],
  );
  if (unheard.size === 0) return NONE_CANCELLED;
  const ids = cancelled.filter((row) => unheard.has(row.id));
  const replacements = payments.filter((row) => unheard.has(row.relatedEntryId ?? ''));
  const sum = (rows: typeof payments) => rows.reduce((all, row) => all + Number(row.amount), 0);
  return {
    amount: Math.max(0, sum(ids) - sum(replacements)),
    ids: ids.map((row) => row.id),
    replacements: replacements.map((row) => row.id),
  };
}

/**
 * Whether another phone took something off a sale, or for a cancel counted the drawer it was paid
 * into, without this one having heard: why a return or cancel its counter knew nothing against is
 * refused.
 */
async function changedElsewhere(
  op: SignedOperation,
  ctx: Pick<Parameters<Rule>[1], 'db' | 'unheard' | 'pulled'>,
  document: { readonly kind: string; readonly id: string },
  type: string,
): Promise<boolean> {
  const { db } = ctx;
  const rows = await db
    .selectFrom('moneyEntries')
    .select(['id', 'kind', 'account', 'createdAt'])
    .where('storeId', '=', storeOf(op))
    .where('documentKind', '=', document.kind)
    .where('documentId', '=', document.id)
    .execute();
  const reductions = rows.filter((row) => row.kind === 'charge_reduced').map((row) => row.id);
  if ((await neverHeard(ctx, reductions)).size > 0) return true;
  if (type !== SALES_OP.saleCancelled) return false;
  const drawers: string[] = [];
  for (const { kind, account } of rows) {
    if (kind !== 'payment_received' || account === null) continue;
    if (await isDrawerAccount(db, op, account)) drawers.push(account);
  }
  const charged = rows.filter((row) => row.kind === 'charge_recorded');
  const counts = await db
    .selectFrom('moneyEntries')
    .select(['id', 'drawer'])
    .where('storeId', '=', storeOf(op))
    .where('kind', '=', 'cash_counted')
    .where('createdAt', '>', Math.min(...charged.map((row) => Number(row.createdAt))))
    .execute();
  // A sale paid without cash waits on any drawer's count (sales `saleCancelledRule`).
  const closing = counts.filter(
    (row) => drawers.length === 0 || drawers.includes(row.drawer ?? CASH_ACCOUNT),
  );
  const ids = closing.map((row) => row.id);
  return (await neverHeard(ctx, ids)).size > 0;
}

/**
 * What a sale's cancels and returns refused earlier in this push took off it, each with the
 * reduction its own command made: their goods came over the counter on a phone that had not heard
 * why they no longer could, so money given back for them is gone. 0 unless their authors may still
 * take that much off the sale together.
 */
async function refusedGoodsBack(
  op: SignedOperation,
  ctx: Parameters<Rule>[1],
  document: { readonly kind: string; readonly id: string },
  takenOffWith: (reduced: number) => Promise<number>,
): Promise<number> {
  if (document.kind !== SALES_DOCUMENT_KIND || ctx.refusedBefore === undefined) return 0;
  const reductions = await ctx.refusedBefore(MONEY_OP.chargeReduced);
  if (reductions.length === 0) return 0;
  const steps = [
    ...(await ctx.refusedBefore(SALES_OP.saleCancelled)),
    ...(await ctx.refusedBefore(SALES_OP.saleReturned)),
  ];
  const authors = new Set<string>();
  const counted = new Set<string>();
  let sum = 0;
  for (const step of steps) {
    const { saleId = step.entityId, amount } = payloadOf<{ saleId?: string; amount?: number }>(
      step,
    );
    if (saleId !== document.id || step.storeId !== op.storeId) continue;
    const reduction = reductions.find((one) => {
      const of = payloadOf<ChargeReduced>(one);
      return (
        !counted.has(one.id) &&
        of.goodsBack === true &&
        of.document.kind === document.kind &&
        of.document.id === saleId &&
        one.storeId === step.storeId &&
        one.userId === step.userId &&
        one.timestamp === step.timestamp &&
        (amount === undefined || of.amount === amount)
      );
    });
    if (reduction === undefined) continue;
    if (!(await changedElsewhere(op, ctx, document, step.type))) continue;
    sum += payloadOf<ChargeReduced>(reduction).amount;
    counted.add(reduction.id);
    authors.add(step.userId);
  }
  if (sum === 0) return 0;
  const takenOff = await takenOffWith(sum);
  for (const author of authors) {
    const may = await ctx.withinLimit(author, MONEY_PERMISSION.refund, takenOff, { uses: false });
    if (!may) return 0;
  }
  return sum;
}

/** What was taken off a document that the op's phone had not heard of, with when. */
export const unheardReductions = (
  db: Db,
  ctx: Pick<DrawerCtx, 'unheard'>,
  storeId: string,
  document: { readonly kind: string; readonly id: string },
): Promise<readonly UnheardEntry[]> => unheardOn(db, ctx, storeId, document, 'charge_reduced');

/**
 * Nothing takes more off a document than is still charged on it, but for goods that already came
 * back (`goodsBack`) on a phone that had not heard of what was taken off it: that stands, up to what
 * the phone knew was charged, and is flagged for an owner.
 */
async function requireStillCharged(
  ctx: Pick<DrawerCtx, 'db' | 'unheard' | 'stands'>,
  storeId: string,
  document: { readonly kind: string; readonly id: string },
  amount: number,
  goodsBack: boolean,
): Promise<void> {
  const { db } = ctx;
  const charged = await documentTotal(db, storeId, document, 'charge_recorded');
  const reduced = await documentTotal(db, storeId, document, 'charge_reduced');
  if (reduced + amount <= charged) return;
  const refusal = refuse('aboveCharged', {
    code: 'VALIDATION_FAILED',
    details: { field: 'amount', issue: `at most ${Math.max(0, charged - reduced)}` },
  });
  const unheard = goodsBack ? await unheardReductions(db, ctx, storeId, document) : [];
  const known = charged - reduced + unheard.reduce((sum, row) => sum + row.amount, 0);
  if (amount > known) throw refusal;
  await refuseUnlessUnheard(
    ctx,
    refusal,
    unheard.map((row) => row.id),
  );
}

async function requireNoLaterSettledCount(
  db: Db,
  op: SignedOperation,
  drawer: string,
  at: number,
): Promise<void> {
  if (await settledCountAfter(db, storeOf(op), drawer, at)) {
    throw refuse('laterCountSettled', {
      code: 'INVALID_TRANSITION',
      details: { entityType: MONEY_ENTRY_ENTITY, entityId: op.entityId },
    });
  }
}

/**
 * Whether the ledger's side a record follows is there (payouts.ts): the entry under the record's own
 * id, of the payout's kind, by the record's author, for exactly `amount` through `account`, still
 * standing; or, for a record being cancelled, cancelled first. Pay's and purchasing's rules require
 * it, so no record says money moved that did not.
 */
export async function payoutEntryMatches(
  db: Db,
  op: SignedOperation,
  expected:
    | { readonly kind: PayoutKind; readonly amount: number; readonly account: string }
    | { readonly kind: PayoutKind; readonly voided: true },
): Promise<boolean> {
  const entry =
    (await db
      .selectFrom('moneyEntries')
      .select(['kind', 'amount', 'account', 'createdBy', 'voidedBy'])
      .where('id', '=', op.entityId)
      .where('storeId', '=', storeOf(op))
      .executeTakeFirst()) ??
    (await db
      .selectFrom('moneyOwnerEntries')
      .select(['kind', 'amount', 'account', 'createdBy', 'voidedBy'])
      .where('id', '=', op.entityId)
      .where('storeId', '=', storeOf(op))
      .executeTakeFirst());
  if (entry?.kind !== expected.kind) return false;
  if ('voided' in expected) return entry.voidedBy !== null;
  return (
    entry.voidedBy === null &&
    entry.createdBy === op.userId &&
    entry.account === expected.account &&
    Number(entry.amount) === expected.amount
  );
}

/**
 * Whether a store cost stands in Kas under `op.entityId`: a cash-out of kind `expense` by the op's
 * author, for exactly `amount` out of `drawer`, not cancelled. A record of another module that says
 * a cost was paid (a return's shipping) requires it, as payouts require theirs.
 */
export async function storeCostStands(
  db: Db,
  op: SignedOperation,
  expected: { readonly amount: number; readonly drawer: string },
): Promise<boolean> {
  const entry = await db
    .selectFrom('moneyEntries')
    .select(['kind', 'subKind', 'amount', 'drawer', 'createdBy', 'voidedBy'])
    .where('id', '=', op.entityId)
    .where('storeId', '=', storeOf(op))
    .executeTakeFirst();
  return (
    entry?.kind === 'cash_moved' &&
    entry.subKind === 'expense' &&
    entry.voidedBy === null &&
    entry.createdBy === op.userId &&
    (entry.drawer ?? CASH_ACCOUNT) === expected.drawer &&
    Number(entry.amount) === expected.amount
  );
}

export function createMoneyRules(
  sources: MoneyDocumentSources,
  payouts: MoneyPayoutSources,
  outsideJobs: OutsideJobSource,
) {
  async function requireDocument(db: Db, op: SignedOperation, document: MoneyDocument) {
    const source = sources[document.kind];
    const lookup = { tenantId: op.tenantId, storeId: storeOf(op), documentId: document.id };
    if (source === undefined || !(await source.exists(db as unknown as Kysely<never>, lookup))) {
      throw refuse('documentNotFound', {
        code: 'ENTITY_NOT_FOUND',
        details: { entityType: document.kind, entityId: document.id },
      });
    }
    return { source, lookup };
  }

  const takenOffBy = (
    ctx: Pick<Parameters<Rule>[1], 'db' | 'deviceSyncedAt'>,
    op: SignedOperation,
    document: { readonly kind: string; readonly id: string },
    change: TakenOffChange,
  ) =>
    takenOffDocument(
      ctx.db,
      sources,
      {
        tenantId: op.tenantId,
        storeId: storeOf(op),
        at: op.timestamp,
        // Stamped before the phone's last sync, a clock was turned back: no day of its own then.
        everyDay: op.timestamp < (ctx.deviceSyncedAt ?? 0) - 86_400_000,
      },
      document,
      change,
    );

  /** Exactly what is left to charge for the document, to the revenue account it names. */
  const chargeRecordedRule: Rule = async (op, { db }) => {
    const { document, amount, account } = payloadOf<{
      document: MoneyDocument;
      amount: number;
      account: string;
    }>(op);
    await requireFreshEntry(db, op);
    const { source, lookup } = await requireDocument(db, op, document);
    const expected = await source.charge(db as unknown as Kysely<never>, lookup);
    if (expected === null) {
      throw refuse('notChargeable', {
        details: { entityType: document.kind, entityId: document.id },
      });
    }
    const charged = await documentTotal(db, storeOf(op), document, 'charge_recorded');
    if (charged + amount !== expected.amount || account !== expected.account) {
      throw refuse('chargeMismatch', {
        code: 'VALIDATION_FAILED',
        details: { field: 'amount', issue: `expected ${expected.amount - charged}` },
      });
    }
  };

  /**
   * An owner takes something off a document's charges, never more than was charged; a limited role
   * (a manager) only while everything taken off it stays within its store's limit, less what the
   * phone had not heard of when goods or money already went back.
   */
  const chargeReducedRule: Rule = async (op, ctx) => {
    const { db } = ctx;
    const { document, amount, forRefund, goodsBack: ofGoods } = payloadOf<ChargeReduced>(op);
    await requireFreshEntry(db, op);
    const { source, lookup } = await requireDocument(db, op, document);
    if (
      source.reducible !== undefined &&
      !(await source.reducible(db as unknown as Kysely<never>, lookup))
    ) {
      throw refuse('notReducible', {
        code: 'VALIDATION_FAILED',
        details: { field: 'document', issue: 'its charge is only taken off by its own cancel' },
      });
    }
    const store = storeOf(op);
    const goodsBack =
      (await source.takenBack?.(db as unknown as Kysely<never>, lookup, {
        by: op.userId,
        at: op.timestamp,
        amount,
      })) === true;
    // One made for goods brought back stands only with the cancel or return that says so.
    if (ofGoods === true && !goodsBack) {
      throw refuse('goodsNotBack', {
        code: 'VALIDATION_FAILED',
        details: { entityType: document.kind, entityId: document.id },
      });
    }
    // Taken off for money already handed back, it stands with that refund, which carries the flag.
    const judge = forRefund === true ? { ...ctx, stands: () => undefined } : ctx;
    const happened = goodsBack || forRefund === true;
    await requireStillCharged(judge, store, document, amount, happened);
    // The server's own reduction follows a DP an owner gave back after Lepas HP; it judges nobody's
    // limit.
    if (ctx.bySystem === true) return;
    const unheard = happened ? await unheardReductions(db, ctx, store, document) : [];
    const takenOff = await takenOffBy(ctx, op, document, { reduced: amount });
    const unseen = unheard.reduce((sum, row) => sum + row.amount, 0);
    await requireWithinLimit(op, ctx, MONEY_PERMISSION.refund, takenOff - unseen, {
      record: document.id,
      takenOff,
    });
  };

  /**
   * What an exchange takes off the sale its pieces came from: exactly what the exchange says they
   * were worth, once, and never more than its phone knew was still charged. No money leaves, so no refund limit is
   * weighed.
   */
  const chargeExchangedRule: Rule = async (op, ctx) => {
    const { db } = ctx;
    const { document, amount, exchangeTo } = payloadOf<{
      document: MoneyDocument;
      amount: number;
      exchangeTo: string;
    }>(op);
    await requireFreshEntry(db, op);
    const { source, lookup } = await requireDocument(db, op, document);
    const from = await source.exchangedFrom?.(db as unknown as Kysely<never>, {
      ...lookup,
      documentId: exchangeTo,
    });
    const store = storeOf(op);
    const taken = await exchangeEntries(db, store, 'charge_reduced', exchangeTo);
    if (from?.documentId !== document.id || taken > 0 || amount !== from.amount) {
      throw notExchanged(from?.documentId === document.id ? from.amount - taken : 0);
    }
    await requireStillCharged(ctx, store, document, amount, true);
  };

  /** What a sale's exchanges took off it that has not gone to the new goods. */
  async function exchangeWaiting(
    db: Db,
    op: SignedOperation,
    document: MoneyDocument,
    { source, lookup }: { source: MoneyDocumentSource; lookup: DocumentLookup },
  ): Promise<number> {
    const off = (await source.exchangedOff?.(db as unknown as Kysely<never>, lookup)) ?? 0;
    if (off === 0) return 0;
    const moved = await givenBackAndPaidIn(db, storeOf(op), document, SYSTEM_ACCOUNT.exchangedSale);
    return Math.max(0, off - moved.refunded);
  }

  /**
   * An exchange's value leaving the sale its pieces came from: to the sale that exchange names, up
   * to what the exchange took off and the customer had paid of it (a bon owed is lowered first).
   * What another phone cancelled of those payments or gave back, unheard by this one, counts as
   * paid still: the goods were swapped, so the swap stands and the customer owes for the sale.
   */
  async function requireExchangeRefund(
    ctx: Pick<DrawerCtx, 'db' | 'unheard'>,
    op: SignedOperation,
    document: MoneyDocument,
    found: { source: MoneyDocumentSource; lookup: DocumentLookup },
    refund: { readonly amount: number; readonly exchangeTo: string | undefined },
  ): Promise<void> {
    const { db } = ctx;
    const from =
      refund.exchangeTo === undefined
        ? null
        : await found.source.exchangedFrom?.(db as unknown as Kysely<never>, {
            ...found.lookup,
            documentId: refund.exchangeTo,
          });
    const most =
      from?.documentId !== document.id
        ? 0
        : Math.min(
            from.amount,
            await exchangeWaiting(db, op, document, found),
            (await paidBackUnheard(ctx, op, document)) -
              (await documentBalance(db, storeOf(op), document)),
          );
    if (refund.amount > most) throw notExchanged(most);
  }

  /** What other phones took off a document's payments, by a cancel or a refund this one had not heard of. */
  async function paidBackUnheard(
    ctx: Pick<DrawerCtx, 'db' | 'unheard'>,
    op: SignedOperation,
    document: MoneyDocument,
  ): Promise<number> {
    const entries = await ctx.db
      .selectFrom('moneyEntries')
      .select(['id', 'amount'])
      .where('storeId', '=', storeOf(op))
      .where('documentKind', '=', document.kind)
      .where('documentId', '=', document.id)
      .where((eb) =>
        eb.or([
          eb.and([eb('kind', '=', 'payment_received'), eb('voidedBy', 'is not', null)]),
          eb.and([eb('kind', '=', 'refund_paid'), eb('voidedBy', 'is', null)]),
        ]),
      )
      .execute();
    if (entries.length === 0) return 0;
    const unheard = await ctx.unheard?.(entries.map((entry) => entry.id));
    return entries.reduce(
      (sum, { id, amount }) => sum + (unheard?.has(id) === true ? Number(amount) : 0),
      0,
    );
  }

  /**
   * A payment with goods brought back: only for the sale their exchange names, and never more than
   * the value that left the sale they came from for it.
   */
  async function requireExchangePayment(
    db: Db,
    op: SignedOperation,
    document: MoneyDocument,
    found: { source: MoneyDocumentSource; lookup: DocumentLookup },
    amount: number,
  ): Promise<void> {
    const store = storeOf(op);
    const from = await found.source.exchangedFrom?.(db as unknown as Kysely<never>, found.lookup);
    const moved = from == null ? 0 : await exchangeEntries(db, store, 'refund_paid', document.id);
    const paid = await givenBackAndPaidIn(db, store, document, SYSTEM_ACCOUNT.exchangedSale);
    if (paid.paidIn + amount > moved) throw notExchanged(moved - paid.paidIn);
  }

  /**
   * What a customer had left in their deposit as the sending phone knew it: what is left now, plus
   * what other phones took out of it that this one had not pulled yet, over every record that was
   * theirs then. On the device itself (no sync time) only what is left counts.
   */
  async function depositLeftAsKnown(
    db: Db,
    op: SignedOperation,
    customerId: string,
    deviceSyncedAt: number | null,
  ): Promise<number> {
    if (deviceSyncedAt === null) return depositLeft(db, storeOf(op), customerId);
    const log = db as unknown as Parameters<typeof depositTakenUnseen>[0];
    const records = await depositRecordsKnown(log, op, customerId, deviceSyncedAt);
    return (
      (await depositHeld(db, storeOf(op), records)) +
      (await depositTakenUnseen(log, op, records, deviceSyncedAt))
    );
  }

  /**
   * A payment out of a customer's deposit ("Titipan"): only for a document that customer is the
   * customer of, and never more than they had left as the spending phone knew it: what is left now,
   * plus what other phones took out of it that this one had not pulled yet. Two phones
   * offline that each spend the same money both stand, as their goods have gone; the deposit then
   * reads below zero, which the customer owes (Kas lists it, Perlu dicek counts it over their bon
   * limit). On the device itself (no sync time) only what is left counts.
   */
  async function requireDepositSpend(
    db: Db,
    op: SignedOperation,
    deviceSyncedAt: number | null,
    found: { source: MoneyDocumentSource; lookup: DocumentLookup },
    payment: { depositOf: string | undefined; amount: number; tendered: number | null },
  ) {
    const customer =
      (await found.source.customer?.(db as unknown as Kysely<never>, found.lookup)) ?? null;
    if (payment.depositOf === undefined || customer === null || customer !== payment.depositOf) {
      throw refuse('notDepositCustomer', {
        code: 'VALIDATION_FAILED',
        details: { field: 'depositOf', issue: 'not the customer of this document' },
      });
    }
    if (payment.tendered !== null) {
      throw refuse('tenderedTooLow', {
        code: 'VALIDATION_FAILED',
        details: { field: 'tendered', issue: 'only cash is handed over' },
      });
    }
    const left = await depositLeftAsKnown(db, op, customer, deviceSyncedAt);
    if (payment.amount > left) {
      throw refuse('aboveDeposit', {
        code: 'VALIDATION_FAILED',
        details: { field: 'amount', issue: `at most ${Math.max(0, left)}` },
      });
    }
  }

  const paymentReceivedRule: Rule = async (op, ctx) => {
    const { db } = ctx;
    const { document, account, amount, reference, tendered, replaces, provider, depositOf } =
      payloadOf<{
        document: MoneyDocument;
        account: string;
        amount: number;
        reference: string | null;
        tendered: number | null;
        replaces?: string;
        provider?: string;
        depositOf?: string;
      }>(op);
    if (document.kind === DEPOSIT_DOCUMENT_KIND) await requireDepositsOpen(ctx, op);
    // Only the server records what a provider confirmed (qris/service.ts), signed by the tenant's
    // system device and never through these rules: a device naming a provider claims a check the
    // owner would then skip.
    if (provider !== undefined) {
      throw refuse('providerConfirmed', {
        code: 'VALIDATION_FAILED',
        details: { field: 'provider', issue: 'recorded only by the server' },
      });
    }
    await requireFreshEntry(db, op);
    const { source, lookup } = await requireDocument(db, op, document);
    if (account === SYSTEM_ACCOUNT.customerDeposits) {
      if (replaces !== undefined) {
        throw refuse('replacementNotFound', {
          code: 'VALIDATION_FAILED',
          details: { field: 'replaces', issue: 'a deposit payment replaces none' },
        });
      }
      await requireDepositSpend(
        db,
        op,
        ctx.deviceSyncedAt ?? null,
        { source, lookup },
        { depositOf, amount, tendered },
      );
    } else if (depositOf !== undefined) {
      throw refuse('notDepositCustomer', {
        code: 'VALIDATION_FAILED',
        details: { field: 'depositOf', issue: 'only a deposit payment names one' },
      });
    }
    if (account === SYSTEM_ACCOUNT.exchangedSale) {
      if (replaces !== undefined || tendered !== null) throw notExchanged(0);
      await requireExchangePayment(db, op, document, { source, lookup }, amount);
    }
    const kind = NO_MONEY_ACCOUNTS.includes(account)
      ? null
      : await requireAccountUsed(ctx, op, account);
    const drawer = kind !== null && isDrawerKind(kind);
    if (drawer) await requireDrawerUse(ctx, op, account);
    if (
      kind !== null &&
      !drawer &&
      referenceRequired(kind as PaymentAccountKind) &&
      (reference === null || reference.trim() === '')
    ) {
      throw refuse('referenceRequired', {
        code: 'VALIDATION_FAILED',
        details: { field: 'reference', issue: 'required for this account' },
      });
    }
    if (tendered !== null && (!drawer || tendered < amount)) {
      throw refuse('tenderedTooLow', {
        code: 'VALIDATION_FAILED',
        details: { field: 'tendered', issue: 'cash handed over is less than the payment' },
      });
    }
    if (replaces !== undefined) await requireReplaceable(db, op, document, account, replaces);
    // A DP (a payment before the bill is charged) is no more than is still owed on the price: one
    // above a price lowered since, or taken twice on two phones, is money the store has to hand back.
    // With no price yet, any DP is taken. Once charged, what the customer really paid is recorded
    // even past the bill (a transfer of too much, a handover paid on two phones), as credit owed back.
    const store = storeOf(op);
    if ((await documentTotal(db, store, document, 'charge_recorded')) > 0) return;
    const price = await source.price(db as unknown as Kysely<never>, lookup);
    if (price <= 0) return;
    const { refunded, paidIn } = await givenBackAndPaidIn(db, store, document, undefined);
    const replaced =
      replaces === undefined
        ? 0
        : Number(
            (
              await db
                .selectFrom('moneyEntries')
                .select('amount')
                .where('id', '=', replaces)
                .where('storeId', '=', store)
                .executeTakeFirst()
            )?.amount ?? 0,
          );
    const owed = price - (paidIn - replaced - refunded);
    if (amount > owed) {
      throw refuse('aboveOwed', {
        code: 'VALIDATION_FAILED',
        details: { field: 'amount', issue: `at most ${Math.max(0, owed)}` },
      });
    }
  };

  /**
   * An owner cancels a payment of this store that still counts. A limited role (a manager) may
   * only while everything taken off its document stays within its store's refund limit: a void
   * takes money off the book like a refund does.
   */
  const paymentVoidedRule: Rule = async (op, ctx) => {
    const { db } = ctx;
    const entry = await db
      .selectFrom('moneyEntries')
      .select(['id', 'kind', 'voidedBy', 'amount', 'account', 'documentKind', 'documentId'])
      .where('id', '=', op.entityId)
      .where('storeId', '=', storeOf(op))
      .executeTakeFirst();
    if (entry === undefined || entry.kind !== 'payment_received') {
      throw refuse('paymentNotFound', {
        code: 'ENTITY_NOT_FOUND',
        details: { entityType: MONEY_ENTRY_ENTITY, entityId: op.entityId },
      });
    }
    if (entry.voidedBy !== null) {
      throw refuse('alreadyVoided', { details: { entityId: op.entityId } });
    }
    if (entry.account === SYSTEM_ACCOUNT.customerDeposits) await requireDepositsOpen(ctx, op);
    if (entry.documentKind !== null && entry.documentId !== null) {
      const document = { kind: entry.documentKind, id: entry.documentId };
      const all = await givenBackAndPaidIn(db, storeOf(op), document, undefined);
      const through = await givenBackAndPaidIn(
        db,
        storeOf(op),
        document,
        entry.account ?? CASH_ACCOUNT,
      );
      const lock = paymentVoidLock(Number(entry.amount), {
        refunded: all.refunded,
        paidIn: all.paidIn,
        refundedThrough: through.refunded,
        paidInThrough: through.paidIn,
        depositLeft:
          entry.documentKind === DEPOSIT_DOCUMENT_KIND
            ? await depositLeft(db, storeOf(op), entry.documentId)
            : null,
        byExchange: entry.account === SYSTEM_ACCOUNT.exchangedSale,
      });
      if (lock !== null) {
        throw refuse(lock, {
          details: { entityType: MONEY_ENTRY_ENTITY, entityId: op.entityId },
        });
      }
    }
    const takenOff = await voidCounted(
      db,
      sources,
      { tenantId: op.tenantId, storeId: storeOf(op), at: op.timestamp },
      entry,
    );
    // Cash taken into a drawer is cancelled only by someone who uses that drawer.
    const account = entry.account ?? CASH_ACCOUNT;
    if (await isDrawerAccount(db, op, account)) await requireDrawerUse(ctx, op, account);
    const record = entry.documentId ?? op.entityId;
    await requireWithinLimit(op, ctx, MONEY_PERMISSION.voidPayment, takenOff, { record });
  };

  /**
   * An owner says whether cash handed to them ("Setor ke pemilik") reached them: a live one out of a
   * drawer, recorded by somebody else, and not settled as a kasbon or a loss. Money an owner took
   * out of a bank account themselves has nothing to confirm.
   */
  async function requireHandoverAnswer(
    ctx: Parameters<Rule>[1],
    op: SignedOperation,
    entry: {
      readonly drawer: string | null;
      readonly voidedBy: string | null;
      readonly checkedOutcome: string | null;
      readonly createdBy: string;
    },
    outcome: string | null,
  ): Promise<void> {
    const { db } = ctx;
    if (!(await isOwner(ctx, op.userId))) {
      throw refuse('depositOwnersOnly', {
        code: 'PERMISSION_DENIED',
        details: { permissionId: MONEY_PERMISSION.checkPayments, issue: 'an owner received it' },
      });
    }
    if (entry.voidedBy !== null) {
      throw refuse('alreadyVoided', { details: { entityId: op.entityId } });
    }
    if (!(await isDrawerAccount(db, op, entry.drawer ?? CASH_ACCOUNT))) {
      throw refuse('notCheckable', { details: { entityId: op.entityId } });
    }
    if (entry.createdBy === op.userId) {
      throw refuse('ownEntry', {
        code: 'PERMISSION_DENIED',
        details: { permissionId: MONEY_PERMISSION.checkPayments, issue: 'their own entry' },
      });
    }
    if (entry.checkedOutcome === outcome) {
      throw refuse('alreadyChecked', { details: { entityId: op.entityId, outcome } });
    }
    await requireDepositUnsettled(db, op, op.entityId);
  }

  /**
   * An owner ticks a payment off against the statement: a live payment of this store through one
   * of its non-cash accounts, taken by hand (a provider's confirmation needs no check). Checking it
   * again with the other outcome corrects a mistake; the same outcome again changes nothing.
   */
  const paymentCheckedRule: Rule = async (op, ctx) => {
    const { db } = ctx;
    const { outcome } = payloadOf<{ outcome: string | null }>(op);
    const entry = await db
      .selectFrom('moneyEntries')
      .select([
        'kind',
        'subKind',
        'account',
        'drawer',
        'voidedBy',
        'provider',
        'checkedOutcome',
        'checkedBy',
        'createdBy',
      ])
      .where('id', '=', op.entityId)
      .where('storeId', '=', storeOf(op))
      .executeTakeFirst();
    if (entry !== undefined && handedToOwner(entry)) {
      await requireHandoverAnswer(ctx, op, entry, outcome);
      return;
    }
    if (entry === undefined || !statementChecked(entry)) {
      throw refuse('paymentNotFound', {
        code: 'ENTITY_NOT_FOUND',
        details: { entityType: MONEY_ENTRY_ENTITY, entityId: op.entityId },
      });
    }
    if (entry.voidedBy !== null) {
      throw refuse('alreadyVoided', { details: { entityId: op.entityId } });
    }
    // Cash, in the main drawer or an extra one, is counted; a provider already confirmed its own.
    const accountId = entry.account === null ? null : paymentAccountIdOf(entry.account);
    const account =
      accountId === null
        ? null
        : await usableAccount(db, op.tenantId, storeOf(op), accountId, {
            includeInactive: true,
            unsharedToo: true,
          });
    if (account === null || account.kind === DRAWER_KIND || entry.provider !== null) {
      throw refuse('notCheckable', { details: { entityId: op.entityId } });
    }
    if (entry.checkedOutcome === outcome) {
      throw refuse('alreadyChecked', { details: { entityId: op.entityId, outcome } });
    }
    // Settled as a kasbon or a loss, the deposit already left the bank's book: found after all,
    // the kasbon is cancelled first (pay), which opens it again.
    await requireDepositUnsettled(db, op, op.entityId);
    // A claim is checked by someone other than whoever made it (a Manajer given Cocokkan mutasi
    // cannot pass their own transfer). An owner checks anything: the money is theirs.
    if (entry.createdBy === op.userId && !(await isOwner(ctx, op.userId))) {
      throw refuse('ownEntry', {
        code: 'PERMISSION_DENIED',
        details: { permissionId: MONEY_PERMISSION.checkPayments, issue: 'their own entry' },
      });
    }
    // Nor their own card payments, through the settlement a colleague recorded over them.
    if (
      entry.kind === 'card_settled' &&
      outcome === 'matched' &&
      !(await isOwner(ctx, op.userId)) &&
      (await tookInWindow(db, storeOf(op), op.entityId, op.userId))
    ) {
      throw refuse('ownEntry', {
        code: 'PERMISSION_DENIED',
        details: { permissionId: MONEY_PERMISSION.checkPayments, issue: 'covers their own entry' },
      });
    }
    // An owner's tick stands until an owner changes it: a Manajer given Cocokkan mutasi does not
    // turn a payment the owner found missing back into a matched one.
    await requireOwnersTickKept(ctx, op, entry);
  };

  /**
   * An owner cancels a cash move typed wrong. Not once a count after it was settled: that owner
   * already put the book right for it, and taking the move away would open the difference again.
   */
  const cashMoveVoidedRule: Rule = async (op, ctx) => {
    const { db } = ctx;
    const entry = await db
      .selectFrom('moneyEntries')
      .select(['id', 'kind', 'voidedBy', 'createdAt', 'drawer', 'subKind', 'account'])
      .where('id', '=', op.entityId)
      .where('storeId', '=', storeOf(op))
      .executeTakeFirst();
    if (entry === undefined || entry.kind !== 'cash_moved') {
      throw refuse('cashMoveNotFound', {
        code: 'ENTITY_NOT_FOUND',
        details: { entityType: MONEY_ENTRY_ENTITY, entityId: op.entityId },
      });
    }
    if (entry.voidedBy !== null) {
      throw refuse('alreadyVoided', { details: { entityId: op.entityId } });
    }
    // A transfer moved cash in two drawers: a settled count of either stops its void.
    const lock = cashMoveLock(
      { ...entry, createdAt: Number(entry.createdAt) },
      await settledCountsThrough(db, storeOf(op), cashMoveDrawers(entry)),
      await settledDeposits(db, storeOf(op), [op.entityId]),
    );
    if (lock !== null) {
      throw refuse(lock, {
        code: 'INVALID_TRANSITION',
        details: { entityType: MONEY_ENTRY_ENTITY, entityId: op.entityId },
      });
    }
    // Money out of an account is the owners' to record, so theirs to take back.
    if (
      entry.subKind === FROM_BANK &&
      !(await ctx.holdsPermission(op.userId, MONEY_PERMISSION.recordAccountMoney))
    ) {
      throw refuse('accountMoneyNotAllowed', {
        code: 'PERMISSION_DENIED',
        details: { permissionId: MONEY_PERMISSION.recordAccountMoney },
      });
    }
    // Only someone who uses the drawer, and for a transfer both drawers, takes a move back.
    await requireDrawerUse(ctx, op, entry.drawer ?? CASH_ACCOUNT);
    if (entry.subKind === 'transfer' && entry.account !== null) {
      await requireDrawerUse(ctx, op, entry.account);
    }
  };

  /**
   * Money back to a customer. The counter may return what the customer paid beyond their charges,
   * through the account they paid with (the change of an overpayment, or a cancelled servisan's DP
   * less its fee), and only once the document is charged in full, so a DP on an unfinished
   * repair is not handed back by the counter. Anything else is an owner's refund.
   */
  const refundPaidRule: Rule = async (op, ctx) => {
    const { db, holdsPermission } = ctx;
    const { document, account, amount, exchangeTo } = payloadOf<{
      document: MoneyDocument;
      account: string;
      amount: number;
      exchangeTo?: string;
    }>(op);
    await requireFreshEntry(db, op);
    const { source, lookup } = await requireDocument(db, op, document);
    const store = storeOf(op);
    // Back to a deposit only on a document a deposit paid: the money goes back where it came from.
    if (
      account === SYSTEM_ACCOUNT.customerDeposits &&
      (await depositThatPaid(db, store, document)) === null
    ) {
      throw refuse('notDepositCustomer', {
        code: 'VALIDATION_FAILED',
        details: { field: 'account', issue: 'no deposit paid this document' },
      });
    }
    // Its value moving on to the goods taken instead: whoever sells does it, no money leaves.
    if (account === SYSTEM_ACCOUNT.exchangedSale || exchangeTo !== undefined) {
      if (account !== SYSTEM_ACCOUNT.exchangedSale) throw notExchanged(0);
      return requireExchangeRefund(ctx, op, document, { source, lookup }, { amount, exchangeTo });
    }
    // An account the customer paid this document through gives it back, even one since
    // deactivated or no longer shared with this store; any other is one this store may use.
    if (!(await paidThroughOnDocument(db, store, document, account))) {
      await requireAccount(db, op, account, { includeInactive: true });
    }
    // Cash goes back out of a drawer its author uses, as it came in.
    if (await isDrawerAccount(db, op, account)) await requireDrawerUse(ctx, op, account);
    // A deposit gives back only what is left of it as the phone knew it: what paid a sale already
    // left. Two phones offline that each hand back the same money both stand, as the cash has gone;
    // the deposit then reads below zero, which the customer owes, as when both spend it.
    const depositKnown =
      document.kind === DEPOSIT_DOCUMENT_KIND
        ? await depositLeftAsKnown(db, op, document.id, ctx.deviceSyncedAt ?? null)
        : null;
    if (depositKnown !== null && amount > depositKnown) {
      throw refuse('aboveDeposit', {
        code: 'VALIDATION_FAILED',
        details: { field: 'amount', issue: `at most ${Math.max(0, depositKnown)}` },
      });
    }
    // Nobody, not even an owner, gives back more than came in, as the phone knew it. Two phones
    // offline that each hand back the same money both stand, as the cash has gone, and an owner looks
    // at the second (server sync/money-conflicts.ts); so does money back of a payment another phone
    // cancelled. (A deposit is held to what was left of it above.)
    const unheard =
      depositKnown === null ? await unheardOn(db, ctx, store, document, 'refund_paid') : [];
    const unseen = unheard.reduce((sum, row) => sum + row.amount, 0);
    const cancelled =
      depositKnown === null &&
      // Not while a payment here is flagged: the counter then gives nothing back.
      ((await flaggedPayments(db, store, document)).length === 0 ||
        (await holdsPermission(op.userId, MONEY_PERMISSION.refund, { uses: false })))
        ? await cancelledUnheard(db, ctx, store, document)
        : NONE_CANCELLED;
    const refunded = (await documentTotal(db, store, document, 'refund_paid')) - unseen;
    const paidIn = (await documentPaidIn(db, store, document)) + cancelled.amount;
    if (depositKnown === null && refunded + amount > paidIn) {
      throw refuse('refundAbovePaid', {
        code: 'VALIDATION_FAILED',
        details: { field: 'amount', issue: `at most ${Math.max(0, paidIn - refunded)}` },
      });
    }
    const balance = -(await documentBalance(db, store, document));
    // What the document owes back, but for what another phone gave of it; `known`, as this one saw it.
    const credit = depositKnown ?? balance + unseen;
    const known = credit + cancelled.amount;
    // What other phones took out of a deposit unseen widens what came in through this account too,
    // and so does what they gave back through it or cancelled of its payments.
    const overpaid =
      (await overpaidThrough(
        db,
        store,
        source,
        document,
        account,
        [...unheard.map((row) => row.id), ...cancelled.replacements],
        cancelled.ids,
      )) + (depositKnown === null ? 0 : credit - balance);
    const aboveCredit = refuse('refundAboveCredit', {
      code: 'PERMISSION_DENIED',
      details: {
        permissionId: MONEY_PERMISSION.refund,
        issue: `at most ${Math.min(known, overpaid)}`,
      },
    });
    const goodsSwapped = refuse('refundAboveCredit', {
      code: 'PERMISSION_DENIED',
      details: {
        permissionId: MONEY_PERMISSION.refund,
        issue: 'goods brought back to be swapped',
      },
    });
    const counterRefusal = await (async () => {
      // Money that arrived after the document was called off, or that two devices may both have
      // recorded, waits for an owner to look.
      if ((await paymentAwaitsOwner(db, store, document)) !== null) {
        return refuse('refundAwaitsOwner', {
          code: 'PERMISSION_DENIED',
          details: {
            permissionId: MONEY_PERMISSION.refund,
            issue: 'a payment on this document waits for an owner to check it',
          },
        });
      }
      // Pieces came back to be swapped, and the new goods did not take all their value: handing
      // money out for them instead is a refund, decided as one.
      if (((await source.exchangeRest?.(db as unknown as Kysely<never>, lookup)) ?? 0) > 0) {
        return goodsSwapped;
      }
      if (!(await chargedInFull(db, source, document, lookup))) {
        const notCharged = refuse('notCharged', {
          code: 'PERMISSION_DENIED',
          details: { permissionId: MONEY_PERMISSION.refund, issue: 'the document is not charged' },
        });
        // A phone that had not heard of a new fee or price gave back what the old one left over.
        // The money is gone, so its record stands and an owner looks at it. Never on a document
        // that cannot be charged yet: there the counter knew it had no say.
        const settled = (await source.charge(db as unknown as Kysely<never>, lookup)) !== null;
        const changed = settled
          ? await ctx.unheardFrom?.(source.chargeChangedBy ?? [], [document.id])
          : null;
        if (changed == null) return notCharged;
        ctx.stands?.(notCharged.refusal);
      }
      return amount > known || amount > overpaid ? aboveCredit : null;
    })();
    // Cash given back for a payment its phone had not heard was cancelled, or for goods whose return
    // it had not heard could no longer stand, is gone: it stands, and an owner looks at it.
    const flagged = () => ctx.stands?.(aboveCredit.refusal);
    if (cancelled.amount > 0 && amount > credit) flagged();
    if (counterRefusal === null) return;
    if (counterRefusal === aboveCredit || counterRefusal === goodsSwapped) {
      const reductions = await unheardReductions(db, ctx, store, document);
      const unheardOff = reductions.reduce((sum, row) => sum + row.amount, 0);
      const refusedGoods = await refusedGoodsBack(
        op,
        ctx,
        document,
        async (reduced) => (await takenOffBy(ctx, op, document, { reduced })) - unheardOff,
      );
      // Beside what the document owed back as its phone knew it: without what others took off it.
      const knownThen = Math.min(known, overpaid) - unheardOff;
      if (amount <= refusedGoods && amount <= knownThen + refusedGoods) {
        flagged();
        return;
      }
    }
    if (!(await holdsPermission(op.userId, MONEY_PERMISSION.refund))) throw counterRefusal;
    // A limited role (a manager): everything taken off the document, this with it, within limit.
    const takenOff = await takenOffBy(ctx, op, document, { refund: { account, amount } });
    await requireWithinLimit(op, ctx, MONEY_PERMISSION.refund, takenOff - unseen, {
      record: document.id,
      takenOff,
    });
  };

  /**
   * Cash moves in or out of a drawer its author uses. A deposit goes into one of the store's bank
   * accounts; a transfer into another drawer, which its author must use too, so nobody
   * pushes cash into a drawer they have no part in. Other moves touch only the one drawer, but a
   * cost, other income or the owner's own money may go through one of the store's bank accounts
   * instead, by those allowed to (owners): no count ever checks an account.
   */
  const cashMovedRule: Rule = async (op, ctx) => {
    const { db } = ctx;
    const payload = payloadOf<{
      kind: CashMoveKind;
      amount: number;
      account: string | null;
      drawer?: string;
      category?: string | null;
      receipt?: object | null;
      outsideJob?: string | null;
      on?: string | null;
      bankLine?: string | null;
      months?: CostMonths | null;
      takenBy?: string | null;
    }>(op);
    const { kind, amount, account, drawer, category, receipt, outsideJob, on, bankLine, months } =
      payload;
    await requireFreshEntry(db, op);
    if (months != null && !startsInTime(months.from, recordTimes(op.timestamp, on).createdAt)) {
      throw refuse('costMonths', {
        code: 'VALIDATION_FAILED',
        details: { field: 'months', issue: 'the first month is too far from the payment' },
      });
    }
    const from = drawer ?? CASH_ACCOUNT;
    if (goesThroughAccount(kind) && !(await isDrawerAccount(db, op, from))) {
      // A bank account: QRIS and card machines only take customers' payments.
      if ((await requireAccountUsed(ctx, op, from)) !== 'transfer') {
        throw refuse('accountNotUsable', {
          code: 'VALIDATION_FAILED',
          details: { field: 'drawer', issue: `${kind} goes through a bank account` },
        });
      }
      if (!(await ctx.holdsPermission(op.userId, MONEY_PERMISSION.recordAccountMoney))) {
        throw refuse('accountMoneyNotAllowed', {
          code: 'PERMISSION_DENIED',
          details: { permissionId: MONEY_PERMISSION.recordAccountMoney },
        });
      }
      await requireLateDay(ctx, op, on);
    } else {
      // A drawer's cash is counted as it stands: a move put before a count would make it wrong.
      if (on != null || bankLine != null) {
        throw refuse('lateDrawer', {
          code: 'VALIDATION_FAILED',
          details: { field: 'on', issue: 'drawer cash moves the day it is recorded' },
        });
      }
      await requireDrawer(ctx, op, from);
    }
    // Money coming in that no customer paid is the owners' and the Manajer's to record.
    if (
      kind === 'income' &&
      !(await ctx.holdsPermission(op.userId, MONEY_PERMISSION.recordIncome))
    ) {
      throw refuse('incomeNotAllowed', {
        code: 'PERMISSION_DENIED',
        details: { permissionId: MONEY_PERMISSION.recordIncome },
      });
    }
    await requireCategory(db, op, kind, category ?? null);
    // An app from before the question could not ask it: the cash is gone all the same.
    if (op.schemaVersion >= 8) requireTaker(payload);
    await requireCashOutAllowed(ctx, op, { kind, amount, drawer: from, account });
    // A store cost shows what the money went on: a photo of its receipt, or of what was bought. One
    // the bank itself took or listed is shown by its statement, which an owner recorded it from.
    if (kind === 'expense' && (receipt ?? null) === null && bankLine == null) {
      throw refuse('receiptRequired', {
        code: 'VALIDATION_FAILED',
        details: { field: 'receipt', issue: 'a store cost carries a photo of its receipt' },
      });
    }
    if (kind === 'expense' && receipt != null)
      await requireReceiptUnused(db, op, receipt as ReceiptRef);
    if (
      outsideJob != null &&
      !(await outsideJobs.exists(db as unknown as Kysely<never>, {
        tenantId: op.tenantId,
        storeId: storeOf(op),
        jobId: outsideJob,
      }))
    ) {
      // The phone's return was refused, but the cash is gone: refusing the cost too would leave the
      // drawer reading too high.
      refuseUnlessHappened(
        ctx,
        refuse('outsideJobNotFound', {
          code: 'ENTITY_NOT_FOUND',
          details: { field: 'outsideJob', issue: 'no such repair by an outside technician here' },
        }),
      );
    }
    if (kind === 'deposit') {
      // Into a bank account: QRIS and card machines only take customers' payments.
      if (account === null || (await requireAccountUsed(ctx, op, account)) !== 'transfer') {
        throw refuse('accountNotUsable', {
          code: 'VALIDATION_FAILED',
          details: { field: 'account', issue: 'a deposit names the bank account it went into' },
        });
      }
    } else if (kind === 'transfer') {
      if (account === null) {
        throw refuse('notADrawer', {
          code: 'VALIDATION_FAILED',
          details: { field: 'account', issue: 'a transfer names the drawer it went to' },
        });
      }
      if (account === from) {
        throw refuse('sameDrawer', {
          code: 'VALIDATION_FAILED',
          details: { field: 'account', issue: 'a transfer goes to another drawer' },
        });
      }
      // Into a closed drawer the cash would leave every drawer an owner counts, so it is refused as
      // ever: the drawer it was taken from comes up short at its next count.
      await requireDrawerOfKind(ctx, op, account, await requireAccount(db, op, account));
    } else if (account !== null) {
      throw refuse('accountNotUsable', {
        code: 'VALIDATION_FAILED',
        details: { field: 'account', issue: `${kind} moves only drawer cash` },
      });
    }
  };

  /** Money out of an account the store uses into a drawer the owner uses. */
  const bankCashTakenRule: Rule = async (op, ctx) => {
    await requireFreshEntry(ctx.db, op);
    const { account, drawer } = payloadOf<{ account: string; drawer: string }>(op);
    await requireBankSource(ctx, op, account);
    await requireDrawerOfKind(ctx, op, drawer, await requireAccount(ctx.db, op, drawer));
  };

  /** A count is of one of the store's open drawers, by someone who uses it: no money moves by it. */
  const cashCountedRule: Rule = async (op, ctx) => {
    await requireFreshEntry(ctx.db, op);
    const drawer = payloadOf<{ drawer?: string }>(op).drawer ?? CASH_ACCOUNT;
    await requireDrawerOfKind(ctx, op, drawer, await requireAccount(ctx.db, op, drawer));
    await requireCheckFollowed(ctx, op, drawer);
  };

  /** A settlement is of one of the store's card machines, each slip once: no money moves by it. */
  const cardSettledRule: Rule = async (op, ctx) => {
    const { account, receipt } = payloadOf<{ account: string; receipt: ReceiptRef }>(op);
    await requireFreshEntry(ctx.db, op);
    // One switched off, or no longer shared with this store, is settled a last time.
    const id = paymentAccountIdOf(account);
    const machine =
      id === null
        ? null
        : await usableAccount(ctx.db, op.tenantId, storeOf(op), id, {
            includeInactive: true,
            unsharedToo: true,
          });
    if (machine?.kind !== 'edc') {
      throw refuse('notCardMachine', {
        code: 'VALIDATION_FAILED',
        details: { field: 'account', issue: 'not a card machine', account },
      });
    }
    await requireSlipUnused(ctx.db, op, receipt);
  };

  /** Whoever recorded a slip puts it right, only until an owner answered for it. */
  const cardSettlementCorrectedRule: Rule = async (op, ctx) => {
    const { receipt } = payloadOf<{ receipt: ReceiptRef }>(op);
    const entry = await requireSettlement(ctx.db, op);
    if (entry.checkedOutcome !== null) {
      throw refuse('settlementChecked', { details: { entityId: op.entityId } });
    }
    // The total stays one person's word: nobody rewrites a colleague's and then ticks it off.
    if (entry.createdBy !== op.userId) {
      throw refuse('settlementOthers', { details: { entityId: op.entityId } });
    }
    await requireSlipUnused(ctx.db, op, receipt);
  };

  /**
   * A cancelled settlement leaves its payments to the next one, so not once that one is matched:
   * they would be answered for unseen. One an owner answered is an owner's to cancel.
   */
  const cardSettlementVoidedRule: Rule = async (op, ctx) => {
    const entry = await requireSettlement(ctx.db, op);
    await requireOwnersTickKept(ctx, op, entry);
    if (lockedSettlements(await standingSettlements(ctx.db, storeOf(op))).has(op.entityId)) {
      throw refuse('nextSettlementChecked', { details: { entityId: op.entityId } });
    }
  };

  /**
   * An owner's adjustment settles this store's latest count, and once more what a record from before
   * it that came in later left over. The payload still allows no count
   * (schema v1), but a correction that names none would move the book with no count behind it, so
   * none is recorded any more.
   */
  const cashAdjustedRule: Rule = async (op, ctx) => {
    const { db } = ctx;
    const {
      amount,
      countId,
      drawer: named,
      countedAt,
      opening,
    } = payloadOf<{
      amount: number;
      countId: string | null;
      drawer?: string;
      countedAt?: number;
      opening?: number;
    }>(op);
    await requireFreshEntry(db, op);
    if (countId === null) {
      throw refuse('countRequired', {
        code: 'VALIDATION_FAILED',
        details: { field: 'countId', issue: 'an adjustment settles a count' },
      });
    }
    const count = await db
      .selectFrom('moneyEntries')
      .select(['id', 'amount', 'createdAt', 'drawer'])
      .where('id', '=', countId)
      .where('storeId', '=', storeOf(op))
      .where('kind', '=', 'cash_counted')
      .executeTakeFirst();
    if (count === undefined) {
      throw refuse('countNotFound', {
        code: 'ENTITY_NOT_FOUND',
        details: { entityType: MONEY_ENTRY_ENTITY, entityId: countId },
      });
    }
    const settled = await settledOf(db, storeOf(op), countId);
    // A later count found this difference again, since it was still in the book: only the latest
    // count is settled, or the drawer would be corrected twice.
    const drawer = count.drawer ?? CASH_ACCOUNT;
    // The drawer it names (v2) is the one counted, and the time it names (v3) the count's: the fold
    // books it there and then without the count.
    if (
      (named !== undefined && named !== drawer) ||
      (countedAt !== undefined && countedAt !== Number(count.createdAt))
    ) {
      throw refuse('countNotFound', {
        code: 'ENTITY_NOT_FOUND',
        details: { entityType: MONEY_ENTRY_ENTITY, entityId: countId },
      });
    }
    await requireDrawerUse(ctx, op, drawer);
    const later = await db
      .selectFrom('moneyEntries')
      .select('id')
      .where('storeId', '=', storeOf(op))
      .where('kind', '=', 'cash_counted')
      .where('drawer', '=', drawer)
      // Newest first by time, then id, as the drawer lists them: two counts in one millisecond
      // still have one latest.
      .where((eb) =>
        eb.or([
          eb('createdAt', '>', count.createdAt),
          eb.and([eb('createdAt', '=', count.createdAt), eb('id', '>', count.id)]),
        ]),
      )
      .executeTakeFirst();
    if (later !== undefined) {
      throw refuse('countSuperseded', { details: { entityId: countId } });
    }
    // The correction is the difference as it stands: a payment from before the count that synced
    // since changed it, and the owner settles what the count now shows, or what is left of it once
    // some was settled before that payment came in.
    const counted = Number(count.amount);
    const expected = await countExpected(db, storeOf(op), drawer, {
      id: count.id,
      createdAt: Number(count.createdAt),
    });
    const left = counted - expected - (settled ?? 0);
    if (settled !== null && left === 0) {
      throw refuse('countSettled', { details: { entityId: countId } });
    }
    if (amount !== left) {
      throw refuse('differenceChanged', { details: { entityId: countId } });
    }
    // What of it was there before Bolusi (v4) is judged here, never taken from the app's word.
    if (
      opening !== undefined &&
      opening !== (await openingToSettle(db, storeOf(op), drawer, countId))
    ) {
      throw refuse('differenceChanged', { details: { entityId: countId } });
    }
  };

  /**
   * A drawer's opening money is all its very first count found, recorded in that count's own
   * command while the book held nothing before it. A count already here from another device, or
   * money that moved earlier, leaves the count as it stands and its difference to an owner.
   */
  const drawerOpenedRule: Rule = async (op, ctx) => {
    const { db } = ctx;
    const { drawer, amount, countId } = payloadOf<{
      drawer: string;
      amount: number;
      countId: string;
    }>(op);
    await requireFreshEntry(db, op);
    const store = storeOf(op);
    const count = (await countsOf(db, store, drawer)).find((one) => one.id === countId);
    if (count === undefined || count.counted !== amount || count.createdAt !== op.timestamp) {
      throw refuse('countNotFound', {
        code: 'ENTITY_NOT_FOUND',
        details: { entityType: MONEY_ENTRY_ENTITY, entityId: countId },
      });
    }
    await requireDrawerUse(ctx, op, drawer);
    const settled = await db
      .selectFrom('moneyEntries')
      .select('id')
      .where('storeId', '=', store)
      .where('kind', '=', 'cash_adjusted')
      .where('drawer', '=', drawer)
      .executeTakeFirst();
    if (
      settled !== undefined ||
      !(await drawerUntouched(db, store, drawer, { id: count.id, at: count.createdAt }))
    ) {
      throw refuse('openingNotFirst', { details: { entityId: countId } });
    }
  };

  /** The record a payout follows, in this store, as its module's `find` reads it. */
  async function payoutOf(
    db: Db,
    op: SignedOperation,
    recordFirst: NonNullable<MoneyPayoutSource['recordFirst']>,
  ) {
    const record = await recordFirst.find(db as unknown as Kysely<never>, {
      tenantId: op.tenantId,
      storeId: storeOf(op),
      id: op.entityId,
    });
    if (record === null) {
      throw refuse('payoutNotFound', {
        code: 'ENTITY_NOT_FOUND',
        details: { entityType: MONEY_ENTRY_ENTITY, entityId: op.entityId },
      });
    }
    return record;
  }

  /**
   * Which account a payout moves, alone: a drawer its author uses, a bank account this store uses
   * (into one only by the owners, as no count checks it), or an account its kind names, such as the
   * owner's capital for a supplier, with the permission that account needs.
   */
  async function requirePayoutAccount(
    ctx: Parameters<Rule>[1],
    op: SignedOperation,
    kind: PayoutKind,
    account: string,
  ): Promise<void> {
    const other = payouts[kind].otherAccounts ?? {};
    if (Object.hasOwn(other, account)) {
      const permissionId = other[account] ?? null;
      if (permissionId !== null && !(await ctx.holdsPermission(op.userId, permissionId))) {
        throw refuse('payoutNotAllowed', {
          code: 'PERMISSION_DENIED',
          details: { permissionId, account },
        });
      }
      return;
    }
    const accountKind = await requireAccountUsed(ctx, op, account);
    if (isDrawerKind(accountKind)) {
      await requireDrawerUse(ctx, op, account);
      return;
    }
    if (accountKind !== 'transfer') {
      throw refuse('accountNotUsable', {
        code: 'VALIDATION_FAILED',
        details: { field: 'account', issue: 'a drawer or a bank account', account },
      });
    }
    if (
      PAYOUT_DIRECTION[kind] === 'in' &&
      !(await ctx.holdsPermission(op.userId, MONEY_PERMISSION.recordAccountMoney))
    ) {
      throw refuse('accountMoneyNotAllowed', {
        code: 'PERMISSION_DENIED',
        details: { permissionId: MONEY_PERMISSION.recordAccountMoney },
      });
    }
  }

  /**
   * A kind kept in the owners' book (payouts.ts) moves a drawer's money only in Kas, and anything
   * else only in the owners' book, so what the owners paid from a bank never reaches a store device.
   */
  async function requireBook(
    db: Db,
    op: SignedOperation,
    kind: PayoutKind,
    book: PayoutBook,
    account: string,
  ): Promise<void> {
    const wanted: PayoutBook =
      payouts[kind].ownerBook === true && !(await isDrawerAccount(db, op, account))
        ? 'owner'
        : 'shared';
    if (wanted !== book) {
      throw refuse('wrongBook', {
        code: 'VALIDATION_FAILED',
        details: { field: 'account', issue: `kept in the ${wanted} book`, account },
      });
    }
  }

  /**
   * Money moved for another module's record (a supplier payment, a kasbon, a month's pay), recorded
   * before that record (payouts.ts), so it stands on its own: once, through an account its author
   * may use, and money out within their limit for the kind. The record then requires it exactly.
   * A month's pay and an installment held back from it go the other way: the record first, and the
   * ledger's side only exactly as it says (the account, the amount), by the same person.
   * The drawer may go below zero here: the server records cash as it really moved, and the paying
   * command stops it on a device that sees the drawer.
   */
  const payoutRule =
    (kind: PayoutKind, book: PayoutBook = 'shared'): Rule =>
    async (op, ctx) => {
      const { db } = ctx;
      const { amount, account } = payloadOf<{ amount: number; account: string }>(op);
      await requireFreshEntry(db, op);
      const { recordFirst } = payouts[kind];
      if (recordFirst?.follows(account) !== true) {
        await requirePayoutAccount(ctx, op, kind, account);
        await requireBook(db, op, kind, book, account);
        if (PAYOUT_DIRECTION[kind] === 'out') {
          await requireWithinLimit(op, ctx, payouts[kind].permission, amount, {
            record: null,
          });
        }
        return;
      }
      const record = await payoutOf(db, op, recordFirst);
      if (
        record.voided ||
        record.account !== account ||
        record.amount !== amount ||
        record.userId !== op.userId
      ) {
        throw refuse('payoutNotFound', {
          code: 'VALIDATION_FAILED',
          details: { field: 'amount', issue: 'not as the record it pays out says' },
        });
      }
      if (await isDrawerAccount(db, op, account)) await requireDrawerUse(ctx, op, account);
      // The record's own rule judged the account; one closed unheard is flagged here, on the money.
      const id = paymentAccountIdOf(account);
      if (id !== null && (await usableAccount(db, op.tenantId, storeOf(op), id)) === null) {
        ctx.stands?.(accountNotUsable(account).refusal);
      }
    };

  /**
   * The ledger's side of a record being cancelled, before the record (which then requires it), or
   * after it for a month's pay. As a cash move's void, not once a count of the drawer after it was
   * settled.
   */
  const payoutVoidedRule =
    (kind: PayoutKind, book: PayoutBook = 'shared'): Rule =>
    async (op, ctx) => {
      const { db } = ctx;
      const entry = await db
        .selectFrom(book === 'owner' ? 'moneyOwnerEntries' : 'moneyEntries')
        .select(['kind', 'account', 'voidedBy', 'createdAt'])
        .where('id', '=', op.entityId)
        .where('storeId', '=', storeOf(op))
        .executeTakeFirst();
      if (entry === undefined || entry.kind !== kind) {
        throw refuse('payoutNotFound', {
          code: 'ENTITY_NOT_FOUND',
          details: { entityType: MONEY_ENTRY_ENTITY, entityId: op.entityId },
        });
      }
      if (entry.voidedBy !== null) {
        throw refuse('alreadyVoided', { details: { entityId: op.entityId } });
      }
      // Only a drawer is counted: money through a bank or the owner is cancelled any time.
      const account = entry.account ?? CASH_ACCOUNT;
      const { recordFirst } = payouts[kind];
      if (recordFirst?.follows(account) === true && !(await payoutOf(db, op, recordFirst)).voided) {
        throw refuse('payoutNotFound', {
          code: 'INVALID_TRANSITION',
          details: { entityType: MONEY_ENTRY_ENTITY, entityId: op.entityId },
        });
      }
      if (await isDrawerAccount(db, op, account)) {
        await requireOpenDrawer(ctx, op, account);
        await requireNoLaterSettledCount(db, op, account, Number(entry.createdAt));
      }
    };

  /**
   * A deposit an owner found missing from the statement, or cash handed to them that they never
   * got, as a settling entry names it: a live one of this store, flagged missing and not settled
   * yet, for its amount off the account it was said to be in (`settledFrom`). Only an owner settles it: the money is theirs.
   */
  async function requireMissingDeposit(
    ctx: Parameters<Rule>[1],
    op: SignedOperation,
    depositId: string,
    settles: { readonly amount: number; readonly account: string | null },
  ): Promise<{ readonly createdBy: string }> {
    const { db } = ctx;
    if (!(await isOwner(ctx, op.userId))) {
      throw refuse('depositOwnersOnly', {
        code: 'PERMISSION_DENIED',
        details: { permissionId: MONEY_PERMISSION.checkPayments, issue: 'an owner settles it' },
      });
    }
    const deposit = await db
      .selectFrom('moneyEntries')
      .select(['kind', 'subKind', 'amount', 'account', 'voidedBy', 'checkedOutcome', 'createdBy'])
      .where('id', '=', depositId)
      .where('storeId', '=', storeOf(op))
      .executeTakeFirst();
    if (
      deposit === undefined ||
      deposit.kind !== 'cash_moved' ||
      (deposit.subKind !== 'deposit' && !handedToOwner(deposit)) ||
      deposit.voidedBy !== null ||
      deposit.checkedOutcome !== 'missing'
    ) {
      throw refuse('depositNotMissing', {
        code: 'INVALID_TRANSITION',
        details: { entityType: MONEY_ENTRY_ENTITY, entityId: depositId },
      });
    }
    await requireDepositUnsettled(db, op, depositId);
    if (Number(deposit.amount) !== settles.amount || settledFrom(deposit) !== settles.account) {
      throw refuse('depositMismatch', {
        code: 'VALIDATION_FAILED',
        details: { field: 'amount', issue: 'not the deposit’s amount and account' },
      });
    }
    return { createdBy: deposit.createdBy };
  }

  /** "Catat sebagai kerugian": the deposit's whole amount off where it was said to be, as a loss. */
  const depositLossRecordedRule: Rule = async (op, ctx) => {
    await requireFreshEntry(ctx.db, op);
    const { deposit, amount, account } = payloadOf<{
      deposit: string;
      amount: number;
      account: string;
    }>(op);
    await requireMissingDeposit(ctx, op, deposit, { amount, account });
  };

  /**
   * "Jadikan kasbon": names the deposit on the kasbon's money, recorded just before it in the same
   * unit, for the deposit's amount from where it was said to be, owed by whoever deposited it.
   */
  const depositKasbonRecordedRule: Rule = async (op, ctx) => {
    const { db } = ctx;
    const { deposit } = payloadOf<{ deposit: string }>(op);
    const kasbon = await db
      .selectFrom('moneyEntries')
      .select(['kind', 'amount', 'account', 'voidedBy', 'relatedEntryId'])
      .where('id', '=', op.entityId)
      .where('storeId', '=', storeOf(op))
      .executeTakeFirst();
    if (
      kasbon === undefined ||
      kasbon.kind !== 'kasbon_granted' ||
      kasbon.voidedBy !== null ||
      kasbon.relatedEntryId !== null
    ) {
      throw refuse('payoutNotFound', {
        code: 'ENTITY_NOT_FOUND',
        details: { entityType: MONEY_ENTRY_ENTITY, entityId: op.entityId },
      });
    }
    const { createdBy } = await requireMissingDeposit(ctx, op, deposit, {
      amount: Number(kasbon.amount),
      account: kasbon.account,
    });
    const recipient = await payouts.kasbon_granted.recipient?.(db as unknown as Kysely<never>, {
      tenantId: op.tenantId,
      storeId: storeOf(op),
      id: op.entityId,
    });
    if (recipient !== createdBy) {
      throw refuse('notDepositor', {
        code: 'VALIDATION_FAILED',
        details: { field: 'userId', issue: 'not who deposited it' },
      });
    }
  };

  /**
   * "Mulai menggunakan Bolusi": a customer's deposit from before Bolusi, on their own deposit document (a
   * customer the store can reach), once while it stands, so an import run twice adds nothing.
   */
  const depositOpenedRule: Rule = async (op, { db }) => {
    await requireFreshEntry(db, op);
    const { document } = payloadOf<{ document: MoneyDocument }>(op);
    if (document.kind !== DEPOSIT_DOCUMENT_KIND) {
      throw refuse('notDepositCustomer', {
        code: 'VALIDATION_FAILED',
        details: { field: 'document', issue: 'not a customer deposit' },
      });
    }
    const { source, lookup } = await requireDocument(db, op, document);
    // The same customer saved twice (two devices importing one sheet) still has one.
    const same =
      source.sameAs === undefined
        ? [document.id]
        : await source.sameAs(db as unknown as Kysely<never>, lookup);
    const standing = await db
      .selectFrom('moneyEntries')
      .select('id')
      .where('storeId', '=', storeOf(op))
      .where('kind', '=', 'deposit_opened')
      .where('documentKind', '=', document.kind)
      .where('documentId', 'in', same.length === 0 ? [document.id] : same)
      .where('voidedBy', 'is', null)
      .executeTakeFirst();
    if (standing !== undefined) {
      throw refuse('depositOpenedTwice', {
        code: 'VALIDATION_FAILED',
        details: { field: 'document', issue: 'already has a deposit from before Bolusi' },
      });
    }
  };

  /** Cancelled only while all of it is still there: money the customer spent from it stands. */
  const depositOpeningVoidedRule: Rule = async (op, { db }) => {
    const entry = await db
      .selectFrom('moneyEntries')
      .select(['kind', 'voidedBy', 'amount', 'documentId'])
      .where('id', '=', op.entityId)
      .where('storeId', '=', storeOf(op))
      .executeTakeFirst();
    if (entry === undefined || entry.kind !== 'deposit_opened' || entry.documentId === null) {
      throw refuse('paymentNotFound', {
        code: 'ENTITY_NOT_FOUND',
        details: { entityType: MONEY_ENTRY_ENTITY, entityId: op.entityId },
      });
    }
    if (entry.voidedBy !== null) {
      throw refuse('alreadyVoided', { details: { entityId: op.entityId } });
    }
    if ((await depositLeft(db, storeOf(op), entry.documentId)) < Number(entry.amount)) {
      throw refuse('depositSpent', {
        details: { entityType: MONEY_ENTRY_ENTITY, entityId: op.entityId },
      });
    }
  };

  return {
    depositOpenedRule,
    depositOpeningVoidedRule,
    depositLossRecordedRule,
    depositKasbonRecordedRule,
    chargeRecordedRule,
    chargeReducedRule,
    chargeExchangedRule,
    paymentReceivedRule,
    paymentVoidedRule,
    paymentCheckedRule,
    cashMoveVoidedRule,
    refundPaidRule,
    cashMovedRule,
    bankCashTakenRule,
    cashCountedRule,
    cashAdjustedRule,
    drawerOpenedRule,
    cardSettledRule,
    cardSettlementCorrectedRule,
    cardSettlementVoidedRule,
    payoutRule,
    payoutVoidedRule,
  };
}

/**
 * A payment recorded in place of another (a corrected DP) names a live payment of the same
 * document, through the same account, that nothing else replaces yet, while the document is not
 * charged: before the bill, what the customer paid is still just the DP.
 */
async function requireReplaceable(
  db: Db,
  op: SignedOperation,
  document: MoneyDocument,
  account: string,
  replaces: string,
): Promise<void> {
  const store = storeOf(op);
  const target = await db
    .selectFrom('moneyEntries')
    .select(['kind', 'voidedBy', 'account', 'documentKind', 'documentId'])
    .where('id', '=', replaces)
    .where('storeId', '=', store)
    .executeTakeFirst();
  const replacedAlready = await db
    .selectFrom('moneyEntries')
    .select('id')
    .where('storeId', '=', store)
    .where('kind', '=', 'payment_received')
    .where('relatedEntryId', '=', replaces)
    .executeTakeFirst();
  const fits =
    target !== undefined &&
    target.kind === 'payment_received' &&
    target.voidedBy === null &&
    target.documentKind === document.kind &&
    target.documentId === document.id &&
    target.account === account &&
    replacedAlready === undefined &&
    (await documentTotal(db, store, document, 'charge_recorded')) === 0;
  if (!fits) {
    throw refuse('replacementNotFound', {
      code: 'VALIDATION_FAILED',
      details: { field: 'replaces', entityId: replaces },
    });
  }
}

/**
 * What voiding `voiding` (and recording `paying` in place of one) at `at` would leave taken off a
 * document, as the last of those voids is judged against the refund limit (`takenOffDocument`):
 * its charge reductions and the voids. Refunds are left out, so it holds only for documents
 * without any (a down payment fix is refused once one is paid).
 */
export async function takenOffByVoids(
  db: Db,
  storeId: string,
  document: { readonly kind: string; readonly id: string },
  change: {
    readonly voiding: readonly { readonly id: string; readonly amount: number }[];
    readonly paying?: { readonly replaces: string; readonly amount: number };
    readonly at: number;
  },
): Promise<number> {
  const voided = change.voiding.reduce((sum, { amount }) => sum + amount, 0);
  const owed =
    (await documentBalance(db, storeId, document)) + voided - (change.paying?.amount ?? 0);
  return (
    (await documentTotal(db, storeId, document, 'charge_reduced')) +
    (await voidedOffDocument(db, storeId, {
      ...document,
      voiding: change.voiding.map((entry) => ({ ...entry, at: change.at })),
      ...(change.paying === undefined ? {} : { paying: { ...change.paying, at: change.at } }),
      owed,
    }))
  );
}

/** `voidedOff` of a document as the ledger holds it. */
async function voidedOffDocument(
  db: Db,
  storeId: string,
  document: { readonly kind: string; readonly id: string } & VoidsJudged,
): Promise<number> {
  const recorded = await db
    .selectFrom('moneyEntries')
    .select(['id', 'amount', 'voidedBy', 'voidedAt', 'createdAt', 'relatedEntryId'])
    .where('storeId', '=', storeId)
    .where('kind', '=', 'payment_received')
    .where('documentKind', '=', document.kind)
    .where('documentId', '=', document.id)
    .execute();
  const billed = await db
    .selectFrom('moneyEntries')
    .select(sql<string | number | null>`MIN(created_at)`.as('at'))
    .where('storeId', '=', storeId)
    .where('kind', '=', 'charge_recorded')
    .where('documentKind', '=', document.kind)
    .where('documentId', '=', document.id)
    .executeTakeFirst();
  const billedAt = billed?.at === null || billed?.at === undefined ? null : Number(billed.at);
  return voidedOff(recorded, billedAt, document);
}

/**
 * An account stays with the store that made it (or central), and keeps its kind. A store's main
 * drawer settings (the id is the store's own) are always that store's: another store that saved
 * under its id first does not keep the store from its own drawer.
 */
async function requireSameAccount(db: Db, op: SignedOperation, kind: string): Promise<void> {
  const existing = await db
    .selectFrom('moneyAccounts')
    .select(['storeId', 'kind', 'tenantId'])
    .where('id', '=', op.entityId)
    .executeTakeFirst();
  if (existing === undefined) return;
  if (existing.tenantId === op.tenantId && op.entityId === op.storeId) return;
  if (existing.tenantId !== op.tenantId || existing.storeId !== op.storeId) {
    throw refuse('notThisStore', {
      code: 'PERMISSION_DENIED',
      details: { reason: 'restriction_violated', entityId: op.entityId },
    });
  }
  // Past payments read through the account's kind (an EDC needs its code), so it never changes.
  if (existing.kind !== kind) {
    throw refuse('accountKindChanged', {
      code: 'VALIDATION_FAILED',
      details: { field: 'kind', issue: 'an account keeps its kind' },
    });
  }
}

/**
 * A store's own account. Only a drawer names roles. The account whose id is the store's own holds
 * the main drawer's settings: it is a drawer, and stays on, since every store has its drawer.
 */
/** Whether BPJS or PPh 21 is on, as far as the records here say. */
async function staffDuesOn(db: Db, tenantId: string): Promise<boolean> {
  const pay = db as unknown as Kysely<Pick<PayDatabase, 'payBpjsSettings' | 'payTaxSettings'>>;
  const last = (table: 'payBpjsSettings' | 'payTaxSettings') =>
    pay
      .selectFrom(table)
      .select('enabled')
      .where('tenantId', '=', tenantId)
      .orderBy('setAt', 'desc')
      .orderBy('id', 'desc')
      .executeTakeFirst();
  const settings = [await last('payBpjsSettings'), await last('payTaxSettings')];
  return settings.some((row) => row !== undefined && Number(row.enabled) === 1);
}

/** One of the business's category lists as these records hold it (the built-ins until saved). */
export async function savedCategories(
  db: Db,
  tenantId: string,
  kind: CategoryKind,
): Promise<readonly MoneyCategory[]> {
  const row = await db
    .selectFrom('moneyCategories')
    .select('itemsJson')
    .where('tenantId', '=', tenantId)
    .where('kind', '=', kind)
    .executeTakeFirst();
  const list = categoryList(
    kind,
    row === undefined ? null : (JSON.parse(row.itemsJson) as MoneyCategory[]),
  );
  // Turned on before this cost was on any list, or beside a list saved without it.
  const without = kind === 'expense' && !list.some((item) => item.id === STAFF_DUES_CATEGORY);
  return without && (await staffDuesOn(db, tenantId))
    ? [...list, { id: STAFF_DUES_CATEGORY, name: null, active: true }]
    : list;
}

/**
 * Supplies bought for repair work say who took the cash, so each technician's purchases can be told
 * apart. A cost the bank itself listed has nobody to name.
 */
function requireTaker(move: {
  readonly kind: string;
  readonly category?: string | null;
  readonly takenBy?: string | null;
  readonly bankLine?: string | null;
}): void {
  if (!takesForRepairs(move.kind, move.category)) return;
  if ((move.takenBy ?? move.bankLine ?? null) === null) {
    throw refuse('takerNeeded', {
      code: 'VALIDATION_FAILED',
      details: { field: 'takenBy', issue: 'repair supplies name the technician who took the cash' },
    });
  }
}

/**
 * A cost or other income names a category of its own kind, or none ("Lainnya"); no other move
 * names one. A category the owner switched off still counts: the counter may have picked it offline
 * before the change, and the list never drops one.
 */
async function requireCategory(
  db: Db,
  op: SignedOperation,
  kind: CashMoveKind,
  category: string | null,
): Promise<void> {
  if (category === null) return;
  const listed =
    hasCategory(kind) &&
    (await savedCategories(db, op.tenantId, kind)).some((item) => item.id === category);
  if (!listed) {
    throw refuse('categoryNotUsable', {
      code: 'VALIDATION_FAILED',
      details: { field: 'category', issue: `${category} is not a ${kind} category` },
    });
  }
}

/**
 * A category list is the business's own, and replaces the one before without dropping a category
 * (every past record keeps its name) or naming two the same way.
 */
export const categoriesChangedRule: Rule = async (op, { db }) => {
  if (op.entityId !== op.tenantId) {
    throw refuse('notThisStore', {
      code: 'PERMISSION_DENIED',
      details: { reason: 'restriction_violated', entityId: op.entityId },
    });
  }
  const { kind, items } = payloadOf<{ kind: CategoryKind; items: readonly MoneyCategory[] }>(op);
  const before = await savedCategories(db, op.tenantId, kind);
  const problems = categoryListProblems(kind, items, before);
  if (problems.length > 0) {
    throw refuse('categoryListInvalid', {
      code: 'VALIDATION_FAILED',
      details: { field: 'items', issue: problems.join(', ') },
    });
  }
};

/**
 * Only a transfer method is a bank account, with its number and whether customers transfer to it; a
 * QRIS or card machine names the one it pays into: its own store's or a central one the store uses,
 * and for a central method a central one every store of it uses. One switched off since keeps what
 * already pays into it, and takes nothing new.
 */
async function requireLinks(db: Db, op: SignedOperation): Promise<void> {
  const {
    kind,
    bank,
    paidInto,
    takesTransfers,
    storeIds = [],
  } = payloadOf<{
    kind: string;
    bank?: unknown;
    paidInto?: string | null;
    takesTransfers?: boolean;
    storeIds?: readonly string[];
  }>(op);
  const refuseField = (field: string, issue: string) =>
    refuse('accountNotUsable', { code: 'VALIDATION_FAILED', details: { field, issue } });
  if (kind !== 'transfer' && (bank != null || takesTransfers !== undefined)) {
    throw refuseField(bank != null ? 'bank' : 'takesTransfers', 'only a transfer method has one');
  }
  if (paidInto == null) return;
  if (kind !== 'qris' && kind !== 'edc') {
    throw refuseField('paidInto', 'only a QRIS or card machine pays into a bank account');
  }
  const saved = await db
    .selectFrom('moneyAccounts')
    .select('paidInto')
    .where('id', '=', op.entityId)
    .where('tenantId', '=', op.tenantId)
    .executeTakeFirst();
  // One that stands is kept, so the method's name can still be put right.
  if (saved?.paidInto === paidInto) return;
  const into = await db
    .selectFrom('moneyAccounts')
    .select(['kind', 'storeId', 'storeIdsJson', 'active'])
    .where('id', '=', paidInto)
    .where('tenantId', '=', op.tenantId)
    .executeTakeFirst();
  const reached =
    into?.kind === 'transfer' &&
    Number(into.active) === 1 &&
    (op.storeId === null
      ? into.storeId === null &&
        reaches(
          { central: true, storeIds: centralStoreIds(into.storeIdsJson) },
          { central: true, storeIds },
        )
      : accountVisibleTo(
          { storeId: into.storeId, storeIds: centralStoreIds(into.storeIdsJson) },
          op.storeId,
        ));
  if (!reached) throw refuseField('paidInto', 'not a bank account it can pay into');
}

/** A store's own setting: the record is named by the store itself. */
export const costLimitSetRule: Rule = (op) =>
  op.storeId !== null && op.entityId === op.storeId
    ? Promise.resolve()
    : Promise.reject(
        refuse('notThisStore', {
          code: 'PERMISSION_DENIED',
          details: { reason: 'restriction_violated', entityId: op.entityId },
        }),
      );

export const accountSavedRule: Rule = async (op, { db }) => {
  if (op.storeId === null) {
    throw refuse('notThisStore', {
      code: 'PERMISSION_DENIED',
      details: { reason: 'restriction_violated', entityId: op.entityId },
    });
  }
  const { kind, active, roleIds } = payloadOf<{
    kind: string;
    active: boolean;
    roleIds?: readonly string[];
  }>(op);
  if (kind !== DRAWER_KIND && roleIds !== undefined && roleIds.length > 0) {
    throw refuse('notADrawer', {
      code: 'VALIDATION_FAILED',
      details: { field: 'roleIds', issue: 'only a drawer is limited to roles' },
    });
  }
  if (op.entityId === op.storeId && (kind !== DRAWER_KIND || !active)) {
    throw refuse('mainDrawerStays', {
      code: 'VALIDATION_FAILED',
      details: { field: 'active', issue: "the store's main drawer stays a drawer, and on" },
    });
  }
  await requireLinks(db, op);
  await requireSameAccount(db, op, kind);
};

export const centralAccountSavedRule: Rule = async (op, { db }) => {
  await requireLinks(db, op);
  await requireSameAccount(db, op, payloadOf<{ kind: string }>(op).kind);
};

// ── the owners' guided entries (books.ts) ───────────────────────────────────────────────────────

/** What is still owed on a loan of this store: its lines on the loan account. */
export async function loanOwed(db: Db, storeId: string, loanId: string): Promise<number> {
  const row = await db
    .selectFrom('moneyOwnerLines')
    .select(sql<string | number>`COALESCE(SUM(credit), 0) - COALESCE(SUM(debit), 0)`.as('owed'))
    .where('storeId', '=', storeId)
    .where('account', '=', SYSTEM_ACCOUNT.loanPayable)
    .where('documentKind', '=', LOAN_DOCUMENT)
    .where('documentId', '=', loanId)
    .executeTakeFirst();
  return Number(row?.owed ?? 0);
}

/** A loan of this store that was not cancelled, and the day it was taken. */
async function requireLoan(db: Db, op: SignedOperation, loanId: string): Promise<string> {
  const loan = await db
    .selectFrom('moneyOwnerEntries')
    .select(['kind', 'voidedBy', 'createdAt'])
    .where('id', '=', loanId)
    .where('storeId', '=', storeOf(op))
    .executeTakeFirst();
  if (loan === undefined || loan.kind !== 'loan_received' || loan.voidedBy !== null) {
    throw refuse('loanNotFound', {
      code: 'ENTITY_NOT_FOUND',
      details: { entityType: MONEY_OWNER_ENTRY_ENTITY, entityId: loanId },
    });
  }
  return storeDayOf(Number(loan.createdAt));
}

/** A record entered late names a day it may still stand on. */
async function requireLateDay(
  ctx: Parameters<typeof lateDayProblem>[0],
  op: SignedOperation,
  on: string | null | undefined,
): Promise<void> {
  const problem = await lateDayProblem(ctx, op, on);
  if (problem === null) return;
  throw refuse(problem, {
    code: 'VALIDATION_FAILED',
    details: { field: 'on', issue: 'not a day records may still be entered on' },
  });
}

/** An instalment is set on a loan of this store that stands. */
export const loanDueSetRule: Rule = async (op, { db }) => {
  await requireLoan(db, op, op.entityId);
};

/**
 * A guided entry, once: through a bank account this store uses, a payment on a live loan of this
 * store for no more than is still owed on it, and one balance at the start per bank account.
 */
export const bookRecordedRule: Rule = async (op, ctx) => {
  const { db } = ctx;
  await requireFreshEntry(db, op);
  const payload = payloadOf<BookRecorded>(op);
  await requireLateDay(ctx, op, payload.on);
  const account = bookAccountOf(payload.source);
  if (
    paymentAccountIdOf(account) !== null &&
    (await requireAccount(db, op, account)) !== 'transfer'
  ) {
    throw refuse('accountNotUsable', {
      code: 'VALIDATION_FAILED',
      details: { field: 'source', issue: 'a bank account', account },
    });
  }
  if (payload.kind === 'loan_paid' && payload.loanId !== undefined) {
    const taken = await requireLoan(db, op, payload.loanId);
    if (payload.on != null && payload.on < taken) {
      throw refuse('beforeLoan', {
        code: 'VALIDATION_FAILED',
        details: { field: 'on', issue: 'paid before the loan was taken' },
      });
    }
    if (payload.amount > (await loanOwed(db, storeOf(op), payload.loanId))) {
      throw refuse('aboveLoan', {
        code: 'VALIDATION_FAILED',
        details: { field: 'amount', issue: 'more than is still owed on the loan' },
      });
    }
  }
  if (payload.taxMonth !== undefined) {
    if (payload.taxMonth > storeDayOf(op.timestamp).slice(0, 7)) {
      throw refuse('taxMonthAhead', {
        code: 'VALIDATION_FAILED',
        details: { field: 'taxMonth', issue: 'a month still to come' },
      });
    }
    // The business is one taxpayer, so a month paid at any of its stores is paid.
    const paid = await db
      .selectFrom('moneyOwnerEntries')
      .select('id')
      .where('tenantId', '=', op.tenantId)
      .where('kind', '=', 'tax_paid')
      .where('taxMonth', '=', payload.taxMonth)
      .where('voidedBy', 'is', null)
      .executeTakeFirst();
    if (paid !== undefined) {
      throw refuse('taxPaid', {
        code: 'INVALID_TRANSITION',
        details: {
          field: 'taxMonth',
          issue: 'this month is already paid',
          month: payload.taxMonth,
        },
      });
    }
  }
  if (payload.kind === 'opening_balance') {
    const recorded = await db
      .selectFrom('moneyOwnerEntries')
      .select('id')
      .where('storeId', '=', storeOf(op))
      .where('kind', '=', 'opening_balance')
      .where('account', '=', account)
      .where('voidedBy', 'is', null)
      .executeTakeFirst();
    if (recorded !== undefined) {
      throw refuse('openingRecorded', {
        code: 'INVALID_TRANSITION',
        details: {
          field: 'source',
          issue: 'this account already has its starting balance',
          account,
        },
      });
    }
  }
};

/**
 * Money leaves a bank account, or what a QRIS or card machine holds: never a drawer (Setor ke bank).
 * One switched off still holds what it took, so its money may leave it; none goes into it.
 */
async function requireBankSource(
  { db }: Pick<DrawerCtx, 'db'>,
  op: SignedOperation,
  account: string,
): Promise<void> {
  if (isDrawerKind(await requireAccount(db, op, account, { includeInactive: true }))) {
    throw refuse('accountNotUsable', {
      code: 'VALIDATION_FAILED',
      details: { field: 'account', issue: 'not a bank account', account },
    });
  }
}

/** Money between two of the store's accounts: only a bank account receives it. */
export const bankMovedRule: Rule = async (op, ctx) => {
  await requireFreshEntry(ctx.db, op);
  const { account, to, on } = payloadOf<{ account: string; to: string; on?: string | null }>(op);
  await requireBankSource(ctx, op, account);
  await requireLateDay(ctx, op, on);
  if ((await requireAccountUsed(ctx, op, to)) !== 'transfer') {
    throw refuse('accountNotUsable', {
      code: 'VALIDATION_FAILED',
      details: { field: 'to', issue: 'money moves into a bank account', account: to },
    });
  }
  if (to === account) {
    throw refuse('sameAccount', {
      code: 'VALIDATION_FAILED',
      details: { field: 'to', issue: 'a move goes to another account' },
    });
  }
};

/** The owner's own money through one of the store's bank accounts. */
export const ownerMoneyMovedRule: Rule = async (op, ctx) => {
  await requireFreshEntry(ctx.db, op);
  const { kind, account, amount, on } = payloadOf<{
    kind: string;
    account: string;
    amount: number;
    on: string | null;
  }>(op);
  // QRIS and card machines only take customers' payments, and a drawer's cash is a cash move.
  if ((await requireAccountUsed(ctx, op, account)) !== 'transfer') {
    throw refuse('accountNotUsable', {
      code: 'VALIDATION_FAILED',
      details: { field: 'account', issue: `${kind} goes through a bank account`, account },
    });
  }
  await requireLateDay(ctx, op, on);
  await requireCashOutAllowed(ctx, op, { kind, amount, drawer: account, account: null });
};

/** A charge stands only with its move, from the same command (`bankChargeUnit`). */
export const bankChargedRule: Rule = async (op, ctx) => {
  await requireFreshEntry(ctx.db, op);
  const { account, on } = payloadOf<{ account: string; on?: string | null }>(op);
  await requireBankSource(ctx, op, account);
  await requireLateDay(ctx, op, on);
};

/** A move between accounts, a charge or the owner's own money cancelled as a mistake, once. */
export const bankMoveVoidedRule: Rule = async (op, { db }) => {
  const entry = await db
    .selectFrom('moneyOwnerEntries')
    .select(['kind', 'voidedBy'])
    .where('id', '=', op.entityId)
    .where('storeId', '=', storeOf(op))
    .executeTakeFirst();
  if (entry === undefined || !isBankMove(entry.kind)) {
    throw refuse('cashMoveNotFound', {
      code: 'ENTITY_NOT_FOUND',
      details: { entityType: MONEY_OWNER_ENTRY_ENTITY, entityId: op.entityId },
    });
  }
  if (entry.voidedBy !== null) {
    throw refuse('alreadyVoided', { details: { entityId: op.entityId } });
  }
};

/** A guided entry cancelled as a mistake: once, and a loan only while nothing was paid on it. */
export const bookVoidedRule: Rule = async (op, { db }) => {
  const entry = await db
    .selectFrom('moneyOwnerEntries')
    .select(['kind', 'voidedBy'])
    .where('id', '=', op.entityId)
    .where('storeId', '=', storeOf(op))
    .executeTakeFirst();
  if (entry === undefined || !isBookKind(entry.kind)) {
    throw refuse('bookEntryNotFound', {
      code: 'ENTITY_NOT_FOUND',
      details: { entityType: MONEY_OWNER_ENTRY_ENTITY, entityId: op.entityId },
    });
  }
  if (entry.voidedBy !== null) {
    throw refuse('alreadyVoided', { details: { entityId: op.entityId } });
  }
  if (entry.kind === 'loan_received') {
    const paid = await db
      .selectFrom('moneyOwnerEntries')
      .select('id')
      .where('storeId', '=', storeOf(op))
      .where('kind', '=', 'loan_paid')
      .where('loanId', '=', op.entityId)
      .where('voidedBy', 'is', null)
      .executeTakeFirst();
    if (paid !== undefined) {
      throw refuse('loanHasPayments', {
        code: 'INVALID_TRANSITION',
        details: { entityType: MONEY_OWNER_ENTRY_ENTITY, entityId: op.entityId },
      });
    }
  }
};

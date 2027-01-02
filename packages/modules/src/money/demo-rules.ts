/**
 * What the real Kas refuses because of what is already recorded, judged over the made-up store's
 * ledger (demo.ts), in the order the rules judge it (rules.ts). Every decision the module has as a
 * function is that function here too. `test/demo-money-twin.test.ts` does the same steps in the
 * made-up store and in the real module and fails where one refuses and the other does not.
 */
import type { RoomOf } from '../approvals/copy.js';
import { DomainError, type RuleRefusal } from '@bolusi/core';

import { storeDayBounds, storeDayOf, type MediaRef } from '@bolusi/schemas';

import { FEE_KINDS, feeStartDays } from './bank-fees.js';
import type { BookEntryRow } from './book-entries.js';
import { isBankMove, OWNER_MONEY_KIND } from './bank-moves.js';
import { bookAccountOf } from './books.js';
import { isLateDay, recordTimes } from './late.js';
import { categoryListProblems, takesForRepairs, type MoneyCategory } from './categories.js';
import {
  CASH_ACCOUNT,
  FROM_BANK,
  DEPOSIT_DOCUMENT_KIND,
  DEPOSIT_SETTLING_KINDS,
  DRAWER_KIND,
  goesThroughAccount,
  handedToOwner,
  hasCategory,
  isCashOut,
  MONEY_PERMISSION,
  movesOut,
  paymentAccountIdOf,
  PAYOUT_DIRECTION,
  referenceRequired,
  SYSTEM_ACCOUNT,
  type CashMoveKind,
  type CategoryKind,
  type PaymentAccountKind,
  type CountShift,
} from './constants.js';
import { isOpenCheck, sameCount } from './count-checks.js';
import { demoLockedSettlements, demoSettlementCovers } from './demo-cards.js';
import type { MoneyDocument } from './documents.js';
import { reaches } from './paid-into.js';
import type { PayoutKind } from './payouts.js';
import { dayStart, seesExpected } from './kas.js';
import { methodNamed, type CostDay } from './queries.js';
import type {
  CashCountRow,
  CashDrawer,
  DocumentMoney,
  DrawerRow,
  MoneyEntryRow,
  PaymentAccountRow,
} from './queries.js';
import { SALES_DOCUMENT_KIND } from '../sales/constants.js';
import { startsInTime, type CostMonths } from './cost-months.js';
import { recurringMonthStepRefusal, type RecurringMonthStage } from './recurring-machine.js';
import {
  accountVisibleTo,
  cashMoveDrawers,
  cashMoveLock,
  MONEY_REFUSALS,
  overpaidByAccount,
  paidAtSale,
  paymentVoidLock,
  statementChecked,
  type TakenOffChange,
} from './rules.js';
import { voidedOff, type VoidsJudged } from './voided-off.js';

type Input = Readonly<Record<string, unknown>>;
type Refusal = Parameters<typeof MONEY_REFUSALS.refuse>[0];

/** An entry as the ledger stores it, with the record it answers when it answers one. */
export interface DemoEntry extends MoneyEntryRow {
  readonly relatedEntryId: string | null;
  /** In the owners' book (payouts.ts), which only who keeps it reads. */
  readonly ownersOnly?: boolean | undefined;
}

/** The made-up ledger as its rules read it. */
export interface DemoBook {
  readonly now: number;
  readonly actor: () => string;
  readonly holds: (permission: string) => boolean;
  /** Whether the acting person uses this drawer (rules.ts `drawerOpenTo`). */
  readonly uses: (drawer: DrawerRow) => boolean;
  readonly limitOf: (permission: string) => number | null;
  readonly roomOf: RoomOf;
  readonly entries: readonly DemoEntry[];
  readonly books: readonly BookEntryRow[];
  readonly accounts: readonly PaymentAccountRow[];
  readonly drawers: readonly DrawerRow[];
  readonly categories: Readonly<Record<CategoryKind, readonly MoneyCategory[]>>;
  readonly drawer: (ref: string) => CashDrawer;
  /** What one person spends on the store's costs in a day without asking. */
  readonly costLimit: () => number;
  readonly documentMoney: (documentId: string) => DocumentMoney | null;
  readonly depositLeft: (customerId: string) => number;
  readonly owedOn: (loanId: string) => number;
  /** What a document costs; null for one the made-up store does not have. */
  readonly priceOf: (document: MoneyDocument) => number | null;
  /** False for a charge only its own cancel takes off, as an old bon's while it stands. */
  readonly reducible: (document: Pick<MoneyDocument, 'kind' | 'id'>) => boolean;
  /** The store itself, which a shared account may leave out. */
  readonly storeId: string;
  /** Whether they hold an owner's power. */
  readonly isOwner: (userId: string) => boolean;
  /** Who a document is for; null for nobody. */
  readonly customerOf: (documentId: string) => string | null;
  /** The customer whose Titipan first paid a document; null when none did. */
  readonly depositThatPaid: (documentId: string) => string | null;
  /** Every record of a customer Titipan is kept for, by their number; none without a number. */
  readonly depositorsWith: (customerId: string) => readonly string[];
  /** Where a month of a monthly cost stands; null for a cost it does not have. */
  readonly recurringStage: (id: string, month: string) => RecurringMonthStage | null;
  /** The most an owner approved for this cash-out, under the id it was asked with. */
  readonly approvedCashOut: (move: {
    readonly entryId: string;
    readonly kind: string;
    readonly drawer: string;
  }) => number;
}

const CODES: Partial<Record<Refusal, string>> = {
  cashOutNeedsApproval: 'PERMISSION_DENIED',
  drawerNotYours: 'PERMISSION_DENIED',
  incomeNotAllowed: 'PERMISSION_DENIED',
  accountMoneyNotAllowed: 'PERMISSION_DENIED',
  documentNotFound: 'ENTITY_NOT_FOUND',
  notThisStore: 'PERMISSION_DENIED',
  ownEntry: 'PERMISSION_DENIED',
  checkedByOwner: 'PERMISSION_DENIED',
  paymentNotFound: 'ENTITY_NOT_FOUND',
  cashMoveNotFound: 'ENTITY_NOT_FOUND',
  countNotFound: 'ENTITY_NOT_FOUND',
  loanNotFound: 'ENTITY_NOT_FOUND',
  bookEntryNotFound: 'ENTITY_NOT_FOUND',
  recurringNotFound: 'ENTITY_NOT_FOUND',
  settlementNotFound: 'ENTITY_NOT_FOUND',
};

function refuse(reason: Refusal): RuleRefusal {
  const code = CODES[reason] ?? 'VALIDATION_FAILED';
  return MONEY_REFUSALS.refuse(reason, { code: code as never });
}

/** Whether the store sees an account: its own, or one shared with it (rules.ts). */
export function demoAccountVisible(
  { storeId }: Pick<DemoBook, 'storeId'>,
  { central, storeIds }: PaymentAccountRow,
): boolean {
  return accountVisibleTo({ storeId: central ? null : storeId, storeIds }, storeId);
}

/** What money through `ref` is: drawer cash, a method's kind, or null for one not in use. */
function kindOf(book: DemoBook, ref: string, closedToo = false): string | null {
  const drawer = book.drawers.find((row) => row.ref === ref);
  if (drawer !== undefined) return drawer.active || closedToo ? DRAWER_KIND : null;
  const account = book.accounts.find((row) => row.id === paymentAccountIdOf(ref));
  if (account === undefined || !demoAccountVisible(book, account)) return null;
  return account.active || closedToo ? account.kind : null;
}

function requireDrawer(book: DemoBook, ref: string): void {
  const kind = kindOf(book, ref);
  if (kind === null) throw refuse('accountNotUsable');
  if (kind !== DRAWER_KIND) throw refuse('notADrawer');
  requireUse(book, ref);
}

/** Only who uses a drawer touches its cash; an account that is no drawer is open to all. */
function requireUse(book: DemoBook, ref: string): void {
  const drawer = book.drawers.find((row) => row.ref === ref);
  if (drawer !== undefined && !book.uses(drawer)) throw refuse('drawerNotYours');
}

/** `costsTaken` over the kept records. */
export function demoCostsTaken(
  book: Pick<DemoBook, 'entries' | 'drawers'>,
  of: {
    readonly userId: string;
    readonly from: number;
    readonly before: number;
    readonly throughBank: boolean;
  },
): number {
  return book.entries
    .filter(
      (e) =>
        ((e.kind === 'cash_moved' &&
          (e.subKind === 'expense' ||
            (of.throughBank && e.subKind === 'withdrawal' && !isDrawer(book, e.drawer)))) ||
          (of.throughBank && (e.kind as string) === OWNER_MONEY_KIND.withdrawal)) &&
        e.voidedBy === null &&
        e.createdBy === of.userId &&
        e.createdAt >= of.from &&
        e.createdAt < of.before,
    )
    .reduce((sum, e) => sum + e.amount, 0);
}

function isDrawer(book: Pick<DemoBook, 'drawers'>, ref: string | null): boolean {
  return book.drawers.some((row) => row.ref === (ref ?? CASH_ACCOUNT));
}

/** The limit and what the acting person spent today, which the form asks by and the rule judges. */
export function demoCostDay(book: DemoBook, drawer: string): CostDay {
  return {
    limit: book.costLimit(),
    total: demoCostsTaken(book, {
      userId: book.actor(),
      from: dayStart(book.now),
      before: Number.POSITIVE_INFINITY,
      throughBank: !isDrawer(book, drawer),
    }),
  };
}

function moveCash(book: DemoBook, input: Input): void {
  const kind = input['kind'] as CashMoveKind;
  const amount = Number(input['amount']);
  const from = String(input['drawer'] ?? CASH_ACCOUNT);
  const account = (input['account'] as string | null | undefined) ?? null;
  const entryId = input['entryId'];
  const drawer = book.drawers.some((row) => row.ref === from);
  if (
    movesOut(kind) &&
    seesExpected(book.holds, book.limitOf) &&
    (drawer || !goesThroughAccount(kind)) &&
    amount > book.drawer(from).expected
  ) {
    throw MONEY_REFUSALS.refuseOnDevice('moveAboveDrawer', { code: 'VALIDATION_FAILED' });
  }
  if (typeof entryId === 'string' && book.entries.some((e) => e.id === entryId)) {
    throw refuse('alreadyRecorded');
  }
  if (goesThroughAccount(kind) && !drawer) {
    if (kindOf(book, from) !== 'transfer') throw refuse('accountNotUsable');
    if (!book.holds(MONEY_PERMISSION.recordAccountMoney)) throw refuse('accountMoneyNotAllowed');
    requireLateDay(book, input['on']);
  } else {
    if (input['on'] != null || input['bankLine'] != null) throw refuse('lateDrawer');
    requireDrawer(book, from);
  }
  const months = input['months'] as CostMonths | null | undefined;
  const paidAt = recordTimes(book.now, input['on'] as string | null | undefined).createdAt;
  if (months != null && !startsInTime(months.from, paidAt)) throw refuse('costMonths');
  if (kind === 'income' && !book.holds(MONEY_PERMISSION.recordIncome)) {
    throw refuse('incomeNotAllowed');
  }
  const category = (input['category'] as string | null | undefined) ?? null;
  if (
    category !== null &&
    !(hasCategory(kind) && book.categories[kind].some((item) => item.id === category))
  ) {
    throw refuse('categoryNotUsable');
  }
  if (takesForRepairs(kind, category) && (input['takenBy'] ?? input['bankLine'] ?? null) === null) {
    throw refuse('takerNeeded');
  }
  if (
    isCashOut(kind) &&
    !(kind === 'withdrawal' && drawer) &&
    !book.holds(MONEY_PERMISSION.manageAccounts)
  ) {
    const { limit, total: taken } = demoCostDay(book, from);
    const approved =
      typeof entryId === 'string' ? book.approvedCashOut({ entryId, kind, drawer: from }) : 0;
    if (taken + amount > limit && amount > approved) throw refuse('cashOutNeedsApproval');
  }
  if (kind === 'expense') {
    const receipt = (input['receipt'] as MoneyEntryRow['receipt'] | undefined) ?? null;
    if (receipt === null && input['bankLine'] == null) throw refuse('receiptRequired');
    const used =
      receipt !== null &&
      book.entries.some(
        (e) =>
          e.subKind === 'expense' &&
          e.voidedBy === null &&
          e.receipt !== null &&
          (e.receipt.mediaId === receipt.mediaId || e.receipt.sha256 === receipt.sha256),
      );
    if (used) throw refuse('receiptUsed');
  }
  if (kind === 'deposit') {
    if (account === null || kindOf(book, account) !== 'transfer') throw refuse('accountNotUsable');
  } else if (kind === 'transfer') {
    if (account === null) throw refuse('notADrawer');
    if (account === from) throw refuse('sameDrawer');
    requireDrawer(book, account);
  }
  const paying = input['recurring'] as { id: string; month: string } | null | undefined;
  if (paying != null && kind === 'expense') settleMonth(book, paying, 'record');
}

function settleMonth(
  book: DemoBook,
  { id, month }: { readonly id: string; readonly month: string },
  step: 'record' | 'skip',
): void {
  const stage = book.recurringStage(id, month);
  if (stage === null) throw refuse('recurringNotFound');
  const wrong = recurringMonthStepRefusal(stage, step);
  if (wrong !== null) throw MONEY_REFUSALS.refuse(wrong, { code: 'INVALID_TRANSITION' });
}

function countCash(book: DemoBook, input: Input): void {
  const ref = String(input['drawer'] ?? CASH_ACCOUNT);
  requireDrawer(book, ref);
  const { counts, expected } = book.drawer(ref);
  const latest: CashCountRow | undefined = counts[0];
  const checked = (input['checkedCount'] as string | null | undefined) ?? null;
  const first = (input['firstCounted'] as number | null | undefined) ?? null;
  const counted = Number(input['counted']);
  if (checked === null) {
    if (first !== null) throw refuse('checkNotFollowed');
    const open =
      latest !== undefined &&
      isOpenCheck(
        {
          note: latest.note,
          countedBy: latest.countedBy,
          firstCounted: latest.firstCounted,
          checkedCount: latest.checkedCount,
          difference: latest.difference,
          seenDifference: null,
          settled: settledCount(book, latest.id),
          createdAt: latest.countedAt,
          shift: latest.shift,
        },
        book.now,
        {
          userId: book.actor(),
          blind: !seesExpected(book.holds, book.limitOf),
          shift: (input['shift'] as CountShift | undefined) ?? 'close',
        },
      );
    if (open) throw refuse('checkSkipped');
    return;
  }
  if (
    latest === undefined ||
    latest.id !== checked ||
    !sameCount(latest.shift, (input['shift'] as CountShift | undefined) ?? 'close') ||
    latest.checkedCount !== null ||
    latest.firstCounted !== null ||
    (first ?? counted) !== latest.counted ||
    (counted !== expected && String(input['note'] ?? '').trim() === '')
  ) {
    throw refuse('checkNotFollowed');
  }
}

const settledCount = (book: DemoBook, countId: string): boolean =>
  book.entries.some((e) => e.kind === 'cash_adjusted' && e.relatedEntryId === countId);

function adjustCash(book: DemoBook, input: Input): void {
  const count = book.entries.find((e) => e.kind === 'cash_counted' && e.id === input['countId']);
  if (count === undefined) throw refuse('countNotFound');
  if (settledCount(book, count.id)) throw MONEY_REFUSALS.refuse('countSettled');
  requireUse(book, count.drawer ?? CASH_ACCOUNT);
  const latest = book.drawer(count.drawer ?? CASH_ACCOUNT).counts[0];
  if (latest?.id !== count.id) throw MONEY_REFUSALS.refuse('countSuperseded');
  if (Number(input['amount']) !== latest.difference) {
    throw MONEY_REFUSALS.refuse('differenceChanged');
  }
}

export interface DemoPayment {
  readonly account: string;
  readonly amount: number;
  readonly reference?: string | null | undefined;
  readonly tendered?: number | null | undefined;
  /** Whose Titipan pays it. */
  readonly depositOf?: string | undefined;
}

/** Money another record pays out or takes back goes through a drawer or a bank account in use. */
export function judgePayoutAccount(book: DemoBook, payout: PayoutKind, account: string): void {
  const kind = kindOf(book, account);
  if (kind === null) throw refuse('accountNotUsable');
  if (kind === DRAWER_KIND) requireUse(book, account);
  else if (kind !== 'transfer') throw refuse('accountNotUsable');
  else if (PAYOUT_DIRECTION[payout] === 'in' && !book.holds(MONEY_PERMISSION.recordAccountMoney)) {
    throw refuse('accountMoneyNotAllowed');
  }
}

/** Whether an owner settled a count of the drawer this entry moved, made after it. */
export function demoSettledAfter(book: DemoBook, id: string): boolean {
  const moved = book.entries.find((e) => e.id === id);
  if (moved === undefined) return false;
  const drawer = moved.account ?? CASH_ACCOUNT;
  return book.entries.some(
    (e) =>
      e.kind === 'cash_counted' &&
      (e.drawer ?? CASH_ACCOUNT) === drawer &&
      e.createdAt > moved.createdAt &&
      settledCount(book, e.id),
  );
}

/**
 * What each payment of a sale, servisan or debt is refused for by itself. Titipan pays only for the
 * customer it is kept for, and never more than is left: `freed` is what a payment it replaces
 * gives back to it.
 */
export function judgePayments(
  book: DemoBook,
  payments: readonly DemoPayment[],
  customerId: string | null,
  freed = 0,
): void {
  let left = customerId === null ? 0 : book.depositLeft(customerId) + freed;
  for (const payment of payments) {
    if (payment.account !== SYSTEM_ACCOUNT.customerDeposits) {
      judgePayment(book, payment);
      continue;
    }
    if (customerId === null || (payment.depositOf ?? customerId) !== customerId) {
      throw refuse('notDepositCustomer');
    }
    if ((payment.tendered ?? null) !== null) throw refuse('tenderedTooLow');
    if (payment.amount > left) throw refuse('aboveDeposit');
    left -= payment.amount;
  }
}

function judgePayment(book: DemoBook, payment: DemoPayment): void {
  const { account, amount } = payment;
  const tendered = payment.tendered ?? null;
  const kind = kindOf(book, account);
  if (kind === null) throw refuse('accountNotUsable');
  const drawer = kind === DRAWER_KIND;
  if (drawer) requireUse(book, account);
  if (
    !drawer &&
    referenceRequired(kind as PaymentAccountKind) &&
    (payment.reference ?? '').trim() === ''
  ) {
    throw refuse('referenceRequired');
  }
  if (tendered !== null && (!drawer || tendered < amount)) throw refuse('tenderedTooLow');
}

function receivePayments(book: DemoBook, input: Input): void {
  const document = input['document'] as MoneyDocument;
  const price = book.priceOf(document);
  if (price === null) throw refuse('documentNotFound');
  const money = book.documentMoney(document.id);
  let paid = money?.paid ?? 0;
  const payments = input['payments'] as readonly DemoPayment[];
  judgePayments(book, payments, book.customerOf(document.id));
  for (const { amount } of payments) {
    // A DP is no more than the price still owes; once charged, what was really paid is recorded.
    if ((money?.charged ?? 0) === 0 && price > 0 && amount > price - paid) {
      throw refuse('aboveOwed');
    }
    paid += amount;
  }
}

/** Deposits an owner settled as a kasbon or a loss, which stand. */
const settledDeposits = (book: DemoBook): ReadonlySet<string> =>
  new Set(
    book.entries
      .filter(
        (e) =>
          (DEPOSIT_SETTLING_KINDS as readonly string[]).includes(e.kind) && e.voidedAt === null,
      )
      .flatMap((e) => (e.relatedEntryId === null ? [] : [e.relatedEntryId])),
  );

/** Why a standing payment or cash move can no longer be cancelled, as Kas lists it; else null. */
export function demoVoidLock(book: DemoBook, entry: DemoEntry): MoneyEntryRow['voidLock'] {
  if (entry.voidedBy !== null) return null;
  if (entry.kind === 'cash_moved') {
    const through = new Map<string, number>();
    for (const drawer of cashMoveDrawers(entry)) {
      const settled = book.drawer(drawer).counts.filter((count) => settledCount(book, count.id));
      if (settled.length > 0) through.set(drawer, Math.max(...settled.map((c) => c.countedAt)));
    }
    return cashMoveLock(entry, through, settledDeposits(book));
  }
  if (entry.kind === 'card_settled') {
    return demoLockedSettlements(book.entries).has(entry.id) ? 'nextSettlementChecked' : null;
  }
  if (entry.kind !== 'payment_received' || entry.documentId === null) return null;
  const onDocument = book.entries.filter((e) => e.documentId === entry.documentId);
  const total = (kind: string, account?: string | null): number =>
    onDocument
      .filter((e) => e.kind === kind && e.voidedBy === null)
      .filter((e) => account === undefined || e.account === account)
      .reduce((sum, e) => sum + e.amount, 0);
  return paymentVoidLock(entry.amount, {
    refunded: total('refund_paid'),
    paidIn: total('payment_received'),
    refundedThrough: total('refund_paid', entry.account),
    paidInThrough: total('payment_received', entry.account),
    depositLeft:
      entry.documentKind === DEPOSIT_DOCUMENT_KIND ? book.depositLeft(entry.documentId) : null,
    byExchange: entry.account === SYSTEM_ACCOUNT.exchangedSale,
  });
}

function chargedInFull(book: DemoBook, document: Pick<MoneyDocument, 'kind' | 'id'>): boolean {
  // A deposit is never charged: it is the customer's until they spend it.
  if (document.kind === DEPOSIT_DOCUMENT_KIND) return false;
  const price = book.priceOf({ ...document, label: '' });
  return price !== null && (book.documentMoney(document.id)?.charged ?? 0) >= price;
}

/** Everything taken off a document with `change`, as `takenOffDocument` counts it. */
export function demoTakenOff(
  book: DemoBook,
  document: Pick<MoneyDocument, 'kind' | 'id'>,
  change: TakenOffChange,
): number {
  // Its goods' value moved between these documents by swaps ("Tukar barang").
  const swaps = book.entries.filter(
    (e) =>
      e.kind === 'charge_reduced' &&
      e.documentId !== null &&
      book.documentMoney(e.relatedEntryId ?? '') !== null,
  );
  const linked = new Set([document.id]);
  for (let size = 0; size < linked.size;) {
    size = linked.size;
    for (const { documentId, relatedEntryId } of swaps) {
      if (!linked.has(documentId!) && !linked.has(relatedEntryId!)) continue;
      linked.add(documentId!);
      linked.add(relatedEntryId!);
    }
  }
  const carried = swaps
    .filter((e) => linked.has(e.documentId!))
    .reduce(
      (sum, e) => sum + Math.min(e.amount, book.documentMoney(e.relatedEntryId!)?.charged ?? 0),
      0,
    );
  linked.delete(document.id);
  return [...linked].reduce(
    (sum, id) => sum + takenOffAlone(book, { kind: document.kind, id }, {}),
    takenOffAlone(book, document, change) - carried,
  );
}

/** `demoTakenOff` for the one document, whatever it was swapped with. */
function takenOffAlone(
  book: DemoBook,
  document: Pick<MoneyDocument, 'kind' | 'id'>,
  change: TakenOffChange,
): number {
  const { reduced = 0, refund, voiding } = change;
  const mine = book.entries.filter((e) => e.documentId === document.id);
  const live = mine.filter((e) => e.voidedBy === null);
  const total = (kind: string): number =>
    live.filter((e) => e.kind === kind).reduce((sum, e) => sum + e.amount, 0);
  const balance =
    (book.documentMoney(document.id)?.balance ?? 0) -
    reduced +
    (refund?.amount ?? 0) +
    (voiding?.amount ?? 0);
  const net = new Map<string, number>();
  const move = (account: string | null, amount: number): void => {
    const ref = account ?? CASH_ACCOUNT;
    if (ref !== CASH_ACCOUNT && paymentAccountIdOf(ref) === null) return;
    net.set(ref, (net.get(ref) ?? 0) + amount);
  };
  for (const e of live) {
    if (e.kind === 'payment_received') move(e.account, e.amount);
    if (e.kind === 'refund_paid') move(e.account, -e.amount);
  }
  for (const out of [refund, voiding]) if (out !== undefined) move(out.account, -out.amount);
  // Goods brought back that paid for it have no account of their own: their worth goes back as cash,
  // unless a later swap moved it on.
  const swapped = live
    .filter((e) => e.account === SYSTEM_ACCOUNT.exchangedSale)
    .reduce((sum, e) => sum + (e.kind === 'payment_received' ? e.amount : -e.amount), 0);
  const short = [...net.values()].reduce((sum, left) => sum + Math.max(0, -left), 0);
  const overdrawn = Math.max(0, short - Math.max(0, swapped));
  // A customer keeps one deposit for good, so only what went back out of it that store day counts.
  const today = document.kind === DEPOSIT_DOCUMENT_KIND ? storeDayBounds(book.now).start : 0;
  const refunds =
    live
      .filter((e) => e.kind === 'refund_paid' && e.createdAt >= today)
      .reduce((sum, e) => sum + e.amount, 0) + (refund?.amount ?? 0);
  return (
    total('charge_reduced') +
    reduced +
    demoVoidedOff(book, document.id, {
      voiding: voiding === undefined ? [] : [{ ...voiding, at: Number.MAX_SAFE_INTEGER }],
      owed: balance,
    }) +
    (chargedInFull(book, document) ? Math.min(refunds, Math.max(0, balance) + overdrawn) : refunds)
  );
}

function demoVoidedOff(book: DemoBook, documentId: string, judged: VoidsJudged): number {
  const mine = book.entries.filter((e) => e.documentId === documentId);
  const charges = mine.filter((e) => e.kind === 'charge_recorded').map((e) => e.createdAt);
  return voidedOff(
    mine.filter((e) => e.kind === 'payment_received'),
    charges.length === 0 ? null : Math.min(...charges),
    judged,
  );
}

/** What fixing a down payment takes off, as `takenOffByVoids` counts it. */
export function demoTakenOffByVoids(
  book: DemoBook,
  documentId: string,
  {
    voiding,
    paying,
  }: {
    readonly voiding: readonly { readonly id: string; readonly amount: number }[];
    readonly paying?: { readonly replaces: string; readonly amount: number };
  },
): number {
  const money = book.documentMoney(documentId);
  // The fix comes after everything recorded now.
  const at = Number.MAX_SAFE_INTEGER;
  const voided = voiding.reduce((sum, { amount }) => sum + amount, 0);
  const owed = (money?.balance ?? 0) + voided - (paying?.amount ?? 0);
  return (
    (money?.reduced ?? 0) +
    demoVoidedOff(book, documentId, {
      voiding: voiding.map((entry) => ({ ...entry, at })),
      ...(paying === undefined ? {} : { paying: { ...paying, at } }),
      owed,
    })
  );
}

function requireWithinLimit(
  book: DemoBook,
  permission: string,
  record: string | null,
  amount: number,
): void {
  const room = book.roomOf(permission, record);
  if (room !== null && amount > room.amount) {
    throw MONEY_REFUSALS.refuse('overLimit', { code: 'PERMISSION_DENIED' });
  }
}

/** What voiding this payment counts against the refund limit, as `voidCounted` reads it. */
export function demoVoidCounted(book: DemoBook, entry: DemoEntry): number {
  const { id, amount, documentKind: kind, documentId } = entry;
  if (kind === null || documentId === null) return amount;
  const voiding = { id, amount, account: entry.account ?? '' };
  return demoTakenOff(book, { kind, id: documentId }, { voiding });
}

/** Refuses payments cancelled together, with what is recorded in place of one, as one change. */
export function judgePaymentFix(
  book: DemoBook,
  documentId: string,
  fix: {
    readonly voiding: readonly DemoEntry[];
    readonly paying?: { readonly replaces: string; readonly amount: number };
  },
): void {
  for (const entry of fix.voiding) requireVoidable(book, entry);
  requireWithinLimit(
    book,
    MONEY_PERMISSION.voidPayment,
    documentId,
    demoTakenOffByVoids(book, documentId, fix),
  );
}

function voidEntry(book: DemoBook, input: Input, kind: string, missing: Refusal): void {
  const entry = book.entries.find((e) => e.id === input['entryId'] && e.kind === kind);
  if (entry === undefined) throw refuse(missing);
  requireVoidable(book, entry);
  if (kind === 'payment_received') {
    requireWithinLimit(
      book,
      MONEY_PERMISSION.voidPayment,
      entry.documentId,
      demoVoidCounted(book, entry),
    );
  }
}

function requireVoidable(book: DemoBook, entry: DemoEntry): void {
  if (entry.voidedBy !== null) throw MONEY_REFUSALS.refuse('alreadyVoided');
  const lock = demoVoidLock(book, entry);
  if (lock !== null) throw MONEY_REFUSALS.refuse(lock);
  if (entry.subKind === FROM_BANK && !book.holds(MONEY_PERMISSION.recordAccountMoney)) {
    throw refuse('accountMoneyNotAllowed');
  }
  const touched =
    entry.kind === 'cash_moved' ? cashMoveDrawers(entry) : [entry.account ?? CASH_ACCOUNT];
  for (const drawer of touched) requireUse(book, drawer);
}

/** Refuses a cut off a document's bill beyond what was charged, or beyond a limited role's limit. */
export function judgeReduction(
  book: DemoBook,
  document: Pick<MoneyDocument, 'kind' | 'id'>,
  amount: number,
): void {
  const money = book.documentMoney(document.id);
  if (money === null && book.priceOf({ ...document, label: '' }) === null) {
    throw refuse('documentNotFound');
  }
  if (!book.reducible(document)) throw refuse('notReducible');
  if (money === null || amount > money.charged - money.reduced) {
    throw MONEY_REFUSALS.refuse('aboveCharged', { code: 'VALIDATION_FAILED' });
  }
  requireWithinLimit(
    book,
    MONEY_PERMISSION.refund,
    document.id,
    demoTakenOff(book, document, { reduced: amount }),
  );
}

/** Money given back: what is overpaid goes back by itself; beyond it the bill comes down first. */
function refundMoney(book: DemoBook, input: Input): void {
  const document = input['document'] as MoneyDocument;
  const account = String(input['account']);
  const amount = Number(input['amount']);
  const money = book.documentMoney(document.id);
  // Only a swap moves the worth of goods brought back, on to the goods taken instead.
  if (account === SYSTEM_ACCOUNT.exchangedSale) throw refuse('notExchanged');
  // An account it was paid through gives it back, even one no longer shared with this store.
  const paidThrough = book.entries.some(
    (e) =>
      e.documentId === document.id &&
      e.kind === 'payment_received' &&
      e.voidedBy === null &&
      e.account === account,
  );
  if (account === SYSTEM_ACCOUNT.customerDeposits) {
    if (book.depositThatPaid(document.id) === null) throw refuse('notDepositCustomer');
  } else if (!paidThrough && kindOf(book, account, true) === null) {
    throw refuse('accountNotUsable');
  }
  requireUse(book, account);
  // A deposit gives back what is left of it, over every record of the customer.
  const deposit = document.kind === DEPOSIT_DOCUMENT_KIND ? book.depositLeft(document.id) : null;
  const credit = Math.max(0, deposit ?? -(money?.balance ?? 0));
  if (deposit !== null && amount > deposit) throw refuse('aboveDeposit');
  if (deposit === null && (money === null || amount > money.paid)) {
    throw MONEY_REFUSALS.refuse('refundAbovePaid', { code: 'VALIDATION_FAILED' });
  }
  const decides = book.holds(MONEY_PERMISSION.refund);
  if (amount > credit) {
    if (!decides) {
      throw MONEY_REFUSALS.refuse('refundAboveCredit', { code: 'PERMISSION_DENIED' });
    }
    judgeReduction(book, document, amount - credit);
  }
  const charged = chargedInFull(book, document);
  const bill = (money?.charged ?? 0) - (money?.reduced ?? 0) - Math.max(0, amount - credit);
  const mine = book.entries
    .filter((e) => e.documentId === document.id)
    .sort((a, b) => a.createdAt - b.createdAt);
  const together = document.kind === SALES_DOCUMENT_KIND ? paidAtSale(mine) : undefined;
  const overpaid = overpaidByAccount(mine, bill, together).get(account) ?? 0;
  if (charged && amount <= Math.max(0, overpaid)) return;
  if (!decides) {
    throw MONEY_REFUSALS.refuse(charged ? 'refundAboveCredit' : 'notCharged', {
      code: 'PERMISSION_DENIED',
    });
  }
  requireWithinLimit(
    book,
    MONEY_PERMISSION.refund,
    document.id,
    demoTakenOff(book, document, {
      reduced: Math.max(0, amount - credit),
      refund: { account, amount },
    }),
  );
}

/** An owner's answer to cash handed to them, as the rule judges it. */
function answerHandover(book: DemoBook, entry: DemoEntry, outcome: unknown): void {
  if (!book.isOwner(book.actor())) {
    throw MONEY_REFUSALS.refuse('depositOwnersOnly', { code: 'PERMISSION_DENIED' });
  }
  if (entry.voidedBy !== null) throw MONEY_REFUSALS.refuse('alreadyVoided');
  if (entry.drawer !== null && kindOf(book, entry.drawer, true) !== DRAWER_KIND) {
    throw MONEY_REFUSALS.refuse('notCheckable');
  }
  if (entry.createdBy === book.actor()) throw refuse('ownEntry');
  if (entry.checkedOutcome === outcome) throw MONEY_REFUSALS.refuse('alreadyChecked');
  if (settledDeposits(book).has(entry.id)) {
    throw MONEY_REFUSALS.refuse('depositSettled', { code: 'INVALID_TRANSITION' });
  }
}

function checkPayment(book: DemoBook, input: Input): void {
  const handed = book.entries.find((e) => e.id === input['entryId'] && handedToOwner(e));
  if (handed !== undefined) return answerHandover(book, handed, input['outcome']);
  const entry = book.entries.find((e) => e.id === input['entryId'] && statementChecked(e));
  if (entry === undefined) throw refuse('paymentNotFound');
  if (entry.voidedBy !== null) throw MONEY_REFUSALS.refuse('alreadyVoided');
  const kind = entry.account === null ? null : kindOf(book, entry.account, true);
  if (kind === null || kind === DRAWER_KIND || entry.provider !== null) {
    throw MONEY_REFUSALS.refuse('notCheckable');
  }
  if (entry.checkedOutcome === input['outcome']) throw MONEY_REFUSALS.refuse('alreadyChecked');
  if (settledDeposits(book).has(entry.id)) {
    throw MONEY_REFUSALS.refuse('depositSettled', { code: 'INVALID_TRANSITION' });
  }
  if (book.isOwner(book.actor())) return;
  if (entry.createdBy === book.actor()) throw refuse('ownEntry');
  if (
    entry.kind === 'card_settled' &&
    input['outcome'] === 'matched' &&
    demoSettlementCovers(book.entries, entry.id)?.some((e) => e.createdBy === book.actor())
  ) {
    throw refuse('ownEntry');
  }
  requireOwnersTickKept(book, entry);
}

function requireOwnersTickKept(book: DemoBook, entry: DemoEntry): void {
  if (book.isOwner(book.actor()) || entry.checkedBy === book.actor()) return;
  if (entry.checkedOutcome !== null && entry.checkedBy !== null && book.isOwner(entry.checkedBy)) {
    throw refuse('checkedByOwner');
  }
}

/** A settlement slip counts once, whichever machine it is said to be of. */
function requireSlipUnused(book: DemoBook, input: Input): void {
  const slip = input['receipt'] as MediaRef;
  const used = book.entries.some(
    (e) =>
      e.kind === 'card_settled' &&
      e.voidedBy === null &&
      e.id !== input['entryId'] &&
      (e.receipt?.mediaId === slip.mediaId || e.receipt?.sha256 === slip.sha256),
  );
  if (used) throw refuse('slipUsed');
}

function settleCards(book: DemoBook, input: Input): void {
  if (kindOf(book, String(input['account']), true) !== 'edc') throw refuse('notCardMachine');
  requireSlipUnused(book, input);
}

function requireSettlement(book: DemoBook, input: Input): DemoEntry {
  const entry = book.entries.find((e) => e.id === input['entryId'] && e.kind === 'card_settled');
  if (entry === undefined) throw refuse('settlementNotFound');
  if (entry.voidedBy !== null) throw MONEY_REFUSALS.refuse('alreadyVoided');
  return entry;
}

function correctCardSettlement(book: DemoBook, input: Input): void {
  const entry = requireSettlement(book, input);
  if (entry.checkedOutcome !== null) throw MONEY_REFUSALS.refuse('settlementChecked');
  if (entry.createdBy !== book.actor()) throw MONEY_REFUSALS.refuse('settlementOthers');
  requireSlipUnused(book, input);
}

function voidCardSettlement(book: DemoBook, input: Input): void {
  const entry = requireSettlement(book, input);
  requireOwnersTickKept(book, entry);
  if (demoLockedSettlements(book.entries).has(entry.id)) throw refuse('nextSettlementChecked');
}

function recordBookEntry(book: DemoBook, input: Input): void {
  const typed = input['entry'] as Input;
  const account = bookAccountOf(String(typed['source']));
  if (paymentAccountIdOf(account) !== null && kindOf(book, account) !== 'transfer') {
    throw refuse('accountNotUsable');
  }
  requireLateDay(book, typed['on']);
  const standing = book.books.filter((row) => row.voidedAt === null);
  if (typed['kind'] === 'loan_paid') {
    const loanId = String(typed['loanId']);
    const taken = requireLoan(book, loanId);
    if (typed['on'] != null && String(typed['on']) < taken) throw refuse('beforeLoan');
    if (Number(typed['amount']) > book.owedOn(loanId)) throw refuse('aboveLoan');
  }
  const taxMonth = typed['taxMonth'];
  if (taxMonth !== undefined) {
    if (String(taxMonth) > storeDayOf(book.now).slice(0, 7)) throw refuse('taxMonthAhead');
    if (standing.some((row) => row.taxMonth === taxMonth)) {
      throw MONEY_REFUSALS.refuse('taxPaid', { code: 'INVALID_TRANSITION' });
    }
  }
  if (
    typed['kind'] === 'opening_balance' &&
    standing.some((row) => row.kind === 'opening_balance' && row.account === account)
  ) {
    throw MONEY_REFUSALS.refuse('openingRecorded', { code: 'INVALID_TRANSITION' });
  }
}

function requireLateDay(book: DemoBook, on: unknown): void {
  if (on != null && !isLateDay(String(on), storeDayOf(book.now))) throw refuse('lateDay');
}

function requireLoan(book: DemoBook, loanId: string): string {
  const loan = book.books.find((row) => row.id === loanId);
  if (loan === undefined || loan.kind !== 'loan_received' || loan.voidedAt !== null) {
    throw refuse('loanNotFound');
  }
  return storeDayOf(loan.createdAt);
}

function voidBookEntry(book: DemoBook, input: Input): void {
  const entry = book.books.find((row) => row.id === input['entryId']);
  if (entry === undefined) throw refuse('bookEntryNotFound');
  if (entry.voidedAt !== null) throw MONEY_REFUSALS.refuse('alreadyVoided');
  if (
    entry.kind === 'loan_received' &&
    book.books.some((row) => row.loanId === entry.id && row.voidedAt === null)
  ) {
    throw MONEY_REFUSALS.refuse('loanHasPayments', { code: 'INVALID_TRANSITION' });
  }
}

function moveBankMoney(book: DemoBook, input: Input): void {
  const from = String(input['from']);
  const to = String(input['to']);
  const source = kindOf(book, from, true);
  if (source === null || source === DRAWER_KIND) throw refuse('accountNotUsable');
  if (book.drawers.some((row) => row.ref === to)) return requireDrawer(book, to);
  if (kindOf(book, to) !== 'transfer') throw refuse('accountNotUsable');
  if (from === to) throw refuse('sameAccount');
  requireLateDay(book, input['on']);
}

function voidBankMove(book: DemoBook, input: Input): void {
  const entry = book.entries.find((e) => e.id === input['entryId'] && isBankMove(e.kind));
  if (entry === undefined) throw refuse('cashMoveNotFound');
  if (entry.voidedBy !== null) throw MONEY_REFUSALS.refuse('alreadyVoided');
}

function saveCategory(book: DemoBook, input: Input): void {
  const kind = input['kind'] as CategoryKind;
  const before = book.categories[kind];
  const id = (input['category'] as string | undefined) ?? 'c-new';
  const item = {
    id,
    name: (input['name'] as string | null) ?? null,
    active: input['active'] !== false,
  };
  const items = before.some((row) => row.id === id)
    ? before.map((row) => (row.id === id ? item : row))
    : [...before, item];
  if (categoryListProblems(kind, items, before).length > 0) throw refuse('categoryListInvalid');
}

function saveAccount(book: DemoBook, input: Input, central: boolean): void {
  const saved = book.accounts.find((row) => row.id === input['accountId']);
  if (saved !== undefined && saved.central !== central) throw refuse('notThisStore');
  if (saved !== undefined && saved.kind !== input['kind']) throw refuse('accountKindChanged');
  if (input['kind'] !== 'transfer' && (input['bank'] != null || input['takesTransfers'] != null)) {
    throw refuse('accountNotUsable');
  }
  if (input['paidInto'] != null && saved?.paidInto !== input['paidInto']) {
    const into = book.accounts.find((row) => row.id === input['paidInto']);
    const pays = input['kind'] === 'qris' || input['kind'] === 'edc';
    const scope = { central, storeIds: (input['storeIds'] as string[] | undefined) ?? [] };
    if (!pays || into?.kind !== 'transfer' || !into.active || !reaches(into, scope)) {
      throw refuse('accountNotUsable');
    }
  }
  if (input['active'] === false) return;
  if (
    methodNamed(book.accounts, {
      id: saved?.id,
      name: String(input['name']),
      central,
      storeIds: (input['storeIds'] as string[] | undefined) ?? [],
    }) !== undefined
  ) {
    throw new DomainError('VALIDATION_FAILED', { field: 'name', issue: 'already in use' });
  }
}

function setFee(book: DemoBook, input: Input, central: boolean): void {
  const method = book.accounts.find((row) => row.id === input['accountId']);
  if (method === undefined || !FEE_KINDS.includes(method.kind)) throw refuse('accountNotUsable');
  if (method.central !== central) throw refuse('notThisStore');
  const { first, last } = feeStartDays(storeDayOf(book.now));
  const from = String(input['from']);
  if (from < first || from > last) throw refuse('feeStart');
}

function openDeposit(book: DemoBook, input: Input): void {
  const same = book.depositorsWith(String(input['customerId']));
  if (same.length === 0) throw refuse('documentNotFound');
  const standing = book.entries.some(
    (e) => e.kind === 'deposit_opened' && same.includes(e.documentId ?? '') && e.voidedBy === null,
  );
  if (standing) throw refuse('depositOpenedTwice');
}

function voidDepositOpening(book: DemoBook, input: Input): void {
  const opened = book.entries.find((e) => e.id === input['entryId'] && e.kind === 'deposit_opened');
  if (opened === undefined) throw refuse('paymentNotFound');
  if (opened.voidedBy !== null) throw MONEY_REFUSALS.refuse('alreadyVoided');
  if (book.depositLeft(opened.documentId ?? '') < opened.amount) {
    throw MONEY_REFUSALS.refuse('depositSpent');
  }
}

/** Throws what the real module refuses `name` with, as the ledger stands. */
export function judgeMoney(book: DemoBook, name: string, input: Input): void {
  switch (name) {
    case 'moveCash':
      return moveCash(book, input);
    case 'countCash':
      return countCash(book, input);
    case 'adjustCash':
      return adjustCash(book, input);
    case 'receivePayments':
      return receivePayments(book, input);
    case 'receiveDebts':
      for (const receipt of input['receipts'] as readonly Input[]) receivePayments(book, receipt);
      return;
    case 'voidPayment':
      return voidEntry(book, input, 'payment_received', 'paymentNotFound');
    case 'voidCashMove':
      return voidEntry(book, input, 'cash_moved', 'cashMoveNotFound');
    case 'refund':
      return refundMoney(book, input);
    case 'reduceCharge':
      return judgeReduction(book, input['document'] as MoneyDocument, Number(input['amount']));
    case 'settleCards':
      return settleCards(book, input);
    case 'correctCardSettlement':
      return correctCardSettlement(book, input);
    case 'voidCardSettlement':
      return voidCardSettlement(book, input);
    case 'checkPayment':
      return checkPayment(book, input);
    case 'checkPayments':
      for (const entryId of input['entryIds'] as readonly string[]) {
        checkPayment(book, { entryId, outcome: input['outcome'] });
      }
      return;
    case 'moveBankMoney':
      return moveBankMoney(book, input);
    case 'voidBankMove':
      return voidBankMove(book, input);
    case 'recordBookEntry':
      return recordBookEntry(book, input);
    case 'setLoanDue':
      requireLoan(book, String(input['loanId']));
      return;
    case 'voidBookEntry':
      return voidBookEntry(book, input);
    case 'saveCategory':
      return saveCategory(book, input);
    case 'saveAccount':
    case 'saveCentralAccount':
      return saveAccount(book, input, name === 'saveCentralAccount');
    case 'setMethodFee':
    case 'setCentralMethodFee':
      return setFee(book, input, name === 'setCentralMethodFee');
    case 'saveDrawer':
      if (input['drawer'] === CASH_ACCOUNT && input['active'] === false) {
        throw refuse('mainDrawerStays');
      }
      return undefined;
    case 'voidDepositOpening':
      return voidDepositOpening(book, input);
    case 'openDeposit':
      return openDeposit(book, input);
    case 'skipRecurringMonth':
      return settleMonth(book, input as { id: string; month: string }, 'skip');
    default:
      return undefined;
  }
}

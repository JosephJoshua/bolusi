// The store's Kas, platform-free so the phone and the PC read it the same: what came in today by
// method, the drawer's moves, a count's difference and what customers still owe.
import { recordPress, type RecordOpener } from '../screen-kit/record-opener.js';
import {
  formatDay,
  formatDayInText,
  formatDayTime,
  formatDayTimeInText,
  formatMoney,
  formatTime,
  joinFactsWhole,
  keepCodeWhole,
} from '@bolusi/i18n';
import { storeDayBounds, type MediaRef } from '@bolusi/schemas';

import {
  categoryList,
  isBuiltIn,
  REPAIR_SUPPLIES_CATEGORY,
  STAFF_DUES_CATEGORY,
  type MoneyCategory,
} from './categories.js';
import {
  CASH_ACCOUNT,
  FROM_BANK,
  type CashEntryKind,
  HANDOVER_REFUND_REASON,
  MONEY_PERMISSION,
  hasCategory,
  movesOut,
  BANK_FEE_KIND,
  DEPOSIT_DOCUMENT_KIND,
  PAYOUT_DIRECTION,
  paymentAccountIdOf,
  PAYOUT_KINDS,
  NO_MONEY_ACCOUNTS,
  SYSTEM_ACCOUNT,
  type CategoryKind,
  type CountShift,
} from './constants.js';
import { isBankMove, OWNER_MONEY_KIND } from './bank-moves.js';
import { BOOK_DIRECTION, isBookKind } from './books.js';
import { isOpenCheck, type NextCounter } from './count-checks.js';
import { countBefore, opensDrawer, type DrawerState } from './drawer-shift.js';
import type { PaymentInput } from './commands.js';
import type { MoneyDocument } from './documents.js';
import type { PayoutKind } from './payouts.js';
import type { CostMonths } from './cost-months.js';
import { monthsText } from './cost-months-text.js';
import { tm, type MoneyKey } from './i18n.js';
import {
  type PaymentDeposit,
  paymentEntry,
  rupiah,
  type PaymentEntry,
  type PaymentLine,
} from './payment-entry.js';
import type {
  CashCountRow,
  CashDrawer,
  DrawerRow,
  MoneyCategoryLists,
  MoneyEntryRow,
  OpenBalanceRow,
  PaymentAccountRow,
} from './queries.js';

/**
 * The start of the store day `now` falls in (WIT, `storeDayBounds`): "today" is the store's day,
 * the one the server's limits and the evening summary count, whatever zone this device is set to.
 */
export function dayStart(now: number): number {
  return storeDayBounds(now).start;
}

/**
 * A drawer as the place money leaves from or comes into, the same words on Kas, pay and supplier
 * bills: its own name once an owner names it; else "Laci kas" where the store keeps one drawer and
 * "Laci utama" beside others.
 */
export function drawerSourceLabel(
  drawer: Pick<DrawerRow, 'name' | 'main'> | null,
  several: boolean,
): string {
  if (drawer !== null && drawer.name !== null) return drawer.name;
  return several ? tm('money.drawer.main') : tm('money.kas.drawer');
}

/**
 * Where cash leaves from, as its own line: a drawer the store named reads "Laci: Depan", the
 * built-in one "Dari laci kas" (or "Dari laci utama" beside others).
 */
export function drawerSourceLine(
  drawer: Pick<DrawerRow, 'name' | 'main'> | null,
  several: boolean,
): string {
  if (drawer !== null && drawer.name !== null) {
    return tm('money.cashOut.fromNamed', { drawer: drawer.name });
  }
  return tm(several ? 'money.cashOut.fromMain' : 'money.cashOut.fromCash');
}

/**
 * The ledger's own accounts a record can name as where money went or came from, none of them money
 * in hand: kasbon taken off a payout, or written off by an owner.
 */
const SYSTEM_ACCOUNT_LABEL: Readonly<Record<string, MoneyKey>> = {
  [SYSTEM_ACCOUNT.ownerCapital]: 'money.method.ownerFunds',
  [SYSTEM_ACCOUNT.openingBalance]: 'money.method.beforeBolusi',
  [SYSTEM_ACCOUNT.ownerDraw]: 'money.method.handedToOwner',
  [SYSTEM_ACCOUNT.salaries]: 'money.method.fromSalary',
  [SYSTEM_ACCOUNT.expense]: 'money.method.writtenOff',
  [SYSTEM_ACCOUNT.customerDeposits]: 'money.method.customerDeposits',
  [SYSTEM_ACCOUNT.exchangedSale]: 'money.method.exchangedSale',
};

/** Whether a kasbon repayment moved no money: taken off pay, or written off by an owner. */
export function settledWithoutMoney(entry: Pick<MoneyEntryRow, 'kind' | 'account'>): boolean {
  return (
    entry.kind === 'kasbon_settled' &&
    (entry.account === SYSTEM_ACCOUNT.salaries || entry.account === SYSTEM_ACCOUNT.expense)
  );
}

/**
 * A method's name, also for one switched off since: past money keeps the name it came in by. Never
 * an id: an account this device does not know reads "Akun lain".
 */
export function accountLabel(
  account: string,
  accounts: readonly PaymentAccountRow[],
  drawers: readonly DrawerRow[],
): string {
  const system = SYSTEM_ACCOUNT_LABEL[account];
  if (system !== undefined) return tm(system);
  // Cash names its drawer only where the store keeps more than one.
  const drawer = drawers.find((row) => row.ref === account);
  if (drawer !== undefined && drawers.length > 1) {
    return tm('money.method.cashIn', { drawer: drawer.name ?? tm('money.drawer.main') });
  }
  if (account === CASH_ACCOUNT || drawer !== undefined) return tm('money.method.cash');
  return (
    accounts.find((row) => `account:${row.id}` === account)?.name ?? tm('money.method.otherAccount')
  );
}

/**
 * Both ends of a move in one phrase ("BCA ke Laci utama"): out of a bank account, or between two
 * drawers the reader knows; null for any other record.
 */
export function bankRoute(
  entry: Pick<MoneyEntryRow, 'kind' | 'subKind' | 'account' | 'drawer' | 'toAccount'>,
  accounts: readonly PaymentAccountRow[],
  drawers: readonly DrawerRow[],
): string | null {
  if (entry.kind === 'cash_moved' && entry.subKind === 'transfer') {
    const nameOf = (ref: string | null): string | null => {
      const row = drawers.find((one) => one.ref === (ref ?? CASH_ACCOUNT));
      return row === undefined ? null : (row.name ?? tm('money.drawer.main'));
    };
    const from = nameOf(entry.drawer);
    const to = nameOf(entry.account);
    return from === null || to === null ? null : tm('money.move.route', { from, to });
  }
  const fromBank = entry.kind === 'cash_moved' && entry.subKind === FROM_BANK;
  if (!fromBank && (entry.kind as string) !== 'bank_moved') return null;
  const drawer = drawers.find((row) => row.ref === (entry.drawer ?? CASH_ACCOUNT));
  return tm('money.move.route', {
    from: accountLabel(entry.account ?? '', accounts, drawers),
    to: fromBank
      ? (drawer?.name ?? tm('money.drawer.main'))
      : accountLabel(entry.toAccount ?? '', accounts, drawers),
  });
}

export interface MethodTotal {
  readonly account: string;
  readonly amount: number;
}

/** The day's money in: payments by method, what went back, and the net of both. */
export interface MoneyIn {
  readonly methods: MethodTotal[];
  /** Handed back to customers, through any method: its own line, never a negative money in. */
  readonly refunded: number;
  readonly total: number;
}

/** The drawer first, then the rest by size. */
function byMethodOrder(totals: Map<string, number>): MethodTotal[] {
  return [...totals]
    .map(([account, amount]) => ({ account, amount }))
    .filter((total) => total.amount !== 0)
    .sort(
      (a, b) =>
        Number(b.account === CASH_ACCOUNT) - Number(a.account === CASH_ACCOUNT) ||
        b.amount - a.amount ||
        a.account.localeCompare(b.account),
    );
}

/**
 * What a drawer's board counts as money in: everything where the store keeps one drawer; with
 * several, only the cash taken into this one. QRIS, EDC and transfers belong to no drawer, so they
 * are read with every account in Posisi kas instead.
 */
export function takenInto(
  drawer: string,
  drawers: readonly DrawerRow[],
): (account: string) => boolean {
  return (account) => drawers.length <= 1 || account === drawer;
}

/**
 * Money in through each method over the records given (payments that still count), through the
 * accounts `counts` keeps; what was handed back is its own figure, so a refund of an earlier day's
 * payment never shows as a method's negative money in.
 */
export function moneyIn(
  entries: readonly MoneyEntryRow[],
  counts: (account: string) => boolean = () => true,
): MoneyIn {
  const totals = new Map<string, number>();
  let refunded = 0;
  for (const entry of entries) {
    if (entry.account === null || !counts(entry.account)) continue;
    // Paid from a deposit or by goods brought back: that money came in earlier.
    if (NO_MONEY_ACCOUNTS.includes(entry.account)) continue;
    if (entry.kind === 'payment_received' && entry.voidedAt === null) {
      totals.set(entry.account, (totals.get(entry.account) ?? 0) + entry.amount);
    }
    if (entry.kind === 'refund_paid') refunded += entry.amount;
  }
  const methods = byMethodOrder(totals);
  const paid = methods.reduce((sum, method) => sum + method.amount, 0);
  return { methods, refunded, total: paid - refunded };
}

/** That no customer paid today: into this drawer, where the board counts only its cash (`takenInto`). */
export function nothingInKey(drawers: readonly DrawerRow[]): MoneyKey {
  return drawers.length > 1 ? 'money.kas.nothingInDrawer' : 'money.kas.nothingIn';
}

/** What is still in through each method on one document: its payments less what went back. */
export function moneyInByMethod(entries: readonly MoneyEntryRow[]): MethodTotal[] {
  const totals = new Map<string, number>();
  for (const entry of entries) {
    if (entry.account === null) continue;
    const amount =
      entry.kind === 'payment_received' && entry.voidedAt === null
        ? entry.amount
        : entry.kind === 'refund_paid'
          ? -entry.amount
          : 0;
    if (amount !== 0) totals.set(entry.account, (totals.get(entry.account) ?? 0) + amount);
  }
  return byMethodOrder(totals);
}

/**
 * What came in per account, with what goods brought back by a swap paid ("Tukar barang") counted as
 * cash of `drawer`: no method holds that worth, so it goes back to the customer as cash.
 */
export function swapAsCash(net: ReadonlyMap<string, number>, drawer: string): Map<string, number> {
  const merged = new Map(net);
  let left = merged.get(SYSTEM_ACCOUNT.exchangedSale) ?? 0;
  if (left <= 0) return merged;
  merged.delete(SYSTEM_ACCOUNT.exchangedSale);
  // Cash given back beyond what an account took in came out of this worth.
  for (const [account, amount] of merged) {
    if (amount >= 0) continue;
    left += amount;
    merged.delete(account);
  }
  return merged.set(drawer, (merged.get(drawer) ?? 0) + Math.max(0, left));
}

/** How each move reads, in the order the counter is offered them. */
export const CASH_MOVE_LABEL: Readonly<Record<CashEntryKind, MoneyKey>> = {
  withdrawal: 'money.moveKind.withdrawal',
  expense: 'money.moveKind.expense',
  deposit: 'money.moveKind.deposit',
  float: 'money.moveKind.float',
  transfer: 'money.moveKind.transfer',
  income: 'money.moveKind.income',
  [FROM_BANK]: 'money.moveKind.fromBank',
};

/** A move's name; the owner's own money in or out of a bank account says whose it is, not a drawer's. */
export function moveLabel(kind: CashEntryKind, throughBank: boolean): MoneyKey {
  if (throughBank && kind === 'withdrawal') return 'money.moveKind.ownerOut';
  if (throughBank && kind === 'float') return 'money.moveKind.ownerIn';
  return CASH_MOVE_LABEL[kind];
}

/** The built-in categories' app names. */
const BUILT_IN_CATEGORY_LABEL: Readonly<Record<string, MoneyKey>> = {
  rent: 'money.category.rent',
  utilities: 'money.category.utilities',
  internet: 'money.category.internet',
  meals: 'money.category.meals',
  transport: 'money.category.transport',
  supplies: 'money.category.supplies',
  [REPAIR_SUPPLIES_CATEGORY]: 'money.category.repairSupplies',
  upkeep: 'money.category.upkeep',
  fees: 'money.category.fees',
  bank: 'money.category.bank',
  [STAFF_DUES_CATEGORY]: 'money.category.bpjs',
  scrap: 'money.category.scrap',
  cashback: 'money.category.cashback',
  interest: 'money.category.interest',
};

/** A built-in's app name in the reader's language; null for one the owner added. */
export function builtInCategoryName(kind: CategoryKind, id: string): string | null {
  const key = isBuiltIn(kind, id) ? BUILT_IN_CATEGORY_LABEL[id] : undefined;
  return key === undefined ? null : tm(key);
}

/** How a category reads: what the owner typed, else its app name. */
export function categoryName(kind: CategoryKind, item: MoneyCategory): string {
  return item.name ?? builtInCategoryName(kind, item.id) ?? item.id;
}

/** The lists before any is read: the built-ins, so a form never waits on them. */
export const BUILT_IN_CATEGORY_LISTS: MoneyCategoryLists = {
  expense: categoryList('expense', null),
  income: categoryList('income', null),
};

/** A cost's or other income's category name ("Lainnya" for none); null for any other record. */
export function entryCategory(entry: MoneyEntryRow, lists: MoneyCategoryLists): string | null {
  const kind = entry.kind === 'cash_moved' ? (entry.subKind ?? 'expense') : null;
  if (kind === null || !hasCategory(kind)) return null;
  const item = lists[kind].find((row) => row.id === entry.category);
  return item === undefined ? tm('money.category.other') : categoryName(kind, item);
}

/** How each kind of payout reads in Kas: a new kind only needs its copy here. */
export const PAYOUT_LABEL: Readonly<Record<PayoutKind, MoneyKey>> = {
  supplier_paid: 'money.kas.supplierPaid',
  gudang_paid: 'money.kas.gudangPaid',
  kasbon_granted: 'money.kas.kasbonGranted',
  kasbon_settled: 'money.kas.kasbonSettled',
  salary_paid: 'money.kas.salaryPaid',
  supplier_refunded: 'money.kas.supplierRefunded',
};

export const isPayout = (kind: string): kind is PayoutKind =>
  (PAYOUT_KINDS as readonly string[]).includes(kind);

/** A change to the drawer the counter did not take at the counter: a move, or a settled difference. */
export interface DrawerMove {
  readonly entry: MoneyEntryRow;
  readonly label: MoneyKey;
  /**
   * A cost's or other income's category, the other drawer of a move, or the bank account it went to
   * or came from.
   */
  readonly about: string | null;
  /**
   * What it did to the drawer: positive in, negative out. Null for an amount this reader may not
   * see (`MoneyEntryRow.amountHidden`): the row names it without a figure.
   */
  readonly delta: number | null;
}

/**
 * How one record changed `drawer`, cancelled or not, or null when it did not move that drawer's
 * cash by hand (a payment at the counter, another drawer's move).
 */
function drawerMove(
  entry: MoneyEntryRow,
  drawer: string,
  categories: MoneyCategoryLists,
  drawers: readonly DrawerRow[] = [],
  accounts: readonly PaymentAccountRow[] = [],
): DrawerMove | null {
  const drawerName = (ref: string | null): string | null => {
    const row = drawers.find((item) => item.ref === (ref ?? CASH_ACCOUNT));
    return row === undefined ? null : (row.name ?? tm('money.drawer.main'));
  };
  const here = (entry.drawer ?? CASH_ACCOUNT) === drawer;
  if (entry.kind === 'cash_moved') {
    const kind = entry.subKind ?? 'expense';
    // A transfer leaves one drawer and lands in the other: each reads it from its own side.
    if (kind === 'transfer' && entry.account === drawer) {
      return {
        entry,
        label: 'money.moveKind.transferIn',
        about: drawerName(entry.drawer),
        delta: entry.amount,
      };
    }
    if (!here) return null;
    if (kind === FROM_BANK) {
      return {
        entry,
        label: CASH_MOVE_LABEL[kind],
        about: accounts.length === 0 ? null : accountLabel(entry.account ?? '', accounts, drawers),
        delta: entry.amount,
      };
    }
    return {
      entry,
      label: kind === 'transfer' ? 'money.moveKind.transferOut' : CASH_MOVE_LABEL[kind],
      about:
        kind === 'transfer'
          ? drawerName(entry.account)
          : kind === 'deposit' && accounts.length > 0
            ? accountLabel(entry.account ?? '', accounts, drawers)
            : entryCategory(entry, categories),
      delta: movesOut(kind) ? -entry.amount : entry.amount,
    };
  }
  if (entry.kind === 'cash_adjusted' && here) {
    return {
      entry,
      label: entry.opening?.whole === true ? 'money.kas.openingTitle' : 'money.kas.adjusted',
      about:
        entry.opening == null || entry.opening.whole
          ? null
          : tm('money.kas.opening', { amount: formatMoney(entry.opening.amount) }),
      delta: entry.amountHidden ? null : entry.amount,
    };
  }
  if (isPayout(entry.kind) && entry.account === drawer) {
    // Who was paid and for what is the paying module's; the drawer shows only that it moved.
    return {
      entry,
      label: PAYOUT_LABEL[entry.kind],
      about: null,
      delta: entry.amountHidden
        ? null
        : PAYOUT_DIRECTION[entry.kind] === 'out'
          ? -entry.amount
          : entry.amount,
    };
  }
  return null;
}

/**
 * Today's cash moved in or out, with an owner's corrections, so the moves explain the drawer's
 * figure next to what came in. A cancelled record no longer moves the figure, so it is left out
 * here, as a cancelled payment is from the money in; Riwayat still lists it as cancelled.
 */
export function drawerMoves(
  entries: readonly MoneyEntryRow[],
  drawer: string,
  categories: MoneyCategoryLists,
  drawers: readonly DrawerRow[] = [],
  accounts: readonly PaymentAccountRow[] = [],
): DrawerMove[] {
  return entries.flatMap((entry) => {
    if (entry.voidedAt !== null) return [];
    const move = drawerMove(entry, drawer, categories, drawers, accounts);
    return move === null ? [] : [move];
  });
}

/** What of a count's difference is not settled: a payment from before it may come in after it was. */
export const unsettledPart = (count: Pick<CashCountRow, 'difference' | 'settled'>): number =>
  count.difference - count.settled;

/**
 * The difference an owner still has to settle: the latest count's, when it is off and not settled,
 * or what a record that came in later left of it, against a drawer the settled part already moved.
 * Only the latest one: an earlier difference left unsettled is still in the book, so the next count
 * finds it again, and settling both would correct the drawer twice. `counts` is newest first, as
 * `cashDrawer` lists them (the server's rule orders them the same way).
 */
export function differenceToSettle(counts: readonly CashCountRow[]): CashCountRow | null {
  const latest = counts[0] ?? null;
  if (latest === null || unsettledPart(latest) === 0) return null;
  return latest.settled === 0
    ? latest
    : {
        ...latest,
        expected: latest.expected + latest.settled,
        difference: unsettledPart(latest),
        opening: 0,
      };
}

/** What a count did, as its title and its button read: "Buka kas", "Ganti kasir", "Tutup kas". */
export const SHIFT_LABEL = {
  open: 'money.shift.open',
  close: 'money.kas.count',
  handover: 'money.shift.handover',
} as const satisfies Record<CountShift, MoneyKey>;

/** The button for one count: counting a drawer already closed today is counting it again. */
export const shiftLabel = (state: DrawerState, shift: CountShift): MoneyKey =>
  state.kind === 'closed' && shift === 'close' ? 'money.count.recount' : SHIFT_LABEL[shift];

/** How the drawer stands now, in one line: "Dibuka oleh Maria, 08.10". */
export function drawerStateText(
  state: DrawerState,
  nameOf: (userId: string) => string | null,
  now: number,
): string {
  switch (state.kind) {
    case 'open': {
      if (state.stale) {
        return tm('money.shift.stale', { time: formatDayTimeInText(state.at, now) });
      }
      const name = nameOf(state.by);
      const time = formatTime(state.at);
      return name === null
        ? tm('money.shift.openedAt', { time })
        : tm('money.shift.openedBy', { name, time });
    }
    case 'closed':
      return tm('money.kas.counted', { time: formatTime(state.at) });
    case 'unopened':
      return tm(state.cashMoved ? 'money.shift.skipped' : 'money.shift.unopened');
  }
}

/**
 * Where a count's difference began, for whoever settles it: how the drawer was when the shift
 * before it opened ("Buka kas hari ini 08.10, Maria: Pas"), or that nobody opened it. Null for a count
 * from before shifts.
 */
export function shiftLine(
  counts: readonly CashCountRow[],
  count: CashCountRow,
  nameOf: (userId: string) => string | null,
  now: number = Date.now(),
): string | null {
  if (count.shift === null) return null;
  if (count.shift === 'open') return tm('money.shift.foundOpening');
  const opened = countBefore(counts, count);
  if (opened === null || !opensDrawer(opened.shift)) return tm('money.shift.notOpened');
  return tm('money.shift.opened', {
    name: nameOf(opened.countedBy) ?? '',
    time: formatDayTimeInText(opened.countedAt, now),
    difference: differenceText(unsettledPart(opened)),
  });
}

/** An open balance with the customer it is for, when the document's module can name them. */
export interface NamedBalance extends OpenBalanceRow {
  readonly customer: string | null;
}

/**
 * The line under an owed balance: its servisan code when a customer name leads, and since when.
 * Each fact stays whole ("Sejak 29/11/2026"); a narrow row wraps only between them.
 */
export function owedDetail(row: NamedBalance): string {
  return joinFactsWhole([
    row.customer === null ? '' : row.documentLabel,
    tm('money.kas.since', { date: formatDayInText(row.since) }),
  ]);
}

/**
 * Over a customer's payment: whose debts and which ("Petrus Yikwa", "K7Q-0010"); several name how
 * many and their numbers ("2 tagihan: K7Q-0010, S-0042").
 */
export function debtsHeading(balances: readonly NamedBalance[]): {
  readonly title: string;
  readonly detail: string | null;
} {
  const first = balances[0];
  if (first === undefined) return { title: '', detail: null };
  const labels = balances.map((one) => keepCodeWhole(one.documentLabel));
  const detail =
    balances.length === 1
      ? first.documentLabel
      : tm('money.receive.several', { count: balances.length, labels: labels.join(', ') });
  if (first.customer !== null) return { title: first.customer, detail };
  return { title: detail, detail: null };
}

/** What money goes back for, and whose it is. */
export interface MoneyTarget {
  readonly document: MoneyDocument;
  readonly customer: string | null;
}

/** Under money owed back that waits for an owner first: not to hand it out yet, and why. */
export function owedBackNote(row: Pick<OpenBalanceRow, 'awaiting'>): string | null {
  return row.awaiting === null
    ? null
    : tm(row.awaiting === 'paidTwice' ? 'money.kas.maybeTwice' : 'money.kas.checkFirst');
}

/** Whether every balance owed back may be handed out now, so the card may say to. */
export function givesBack(rows: readonly Pick<OpenBalanceRow, 'awaiting'>[]): boolean {
  return rows.some((row) => row.awaiting === null);
}

export function targetOf(balance: NamedBalance): MoneyTarget {
  return {
    document: { kind: balance.documentKind, id: balance.documentId, label: balance.documentLabel },
    customer: balance.customer,
  };
}

/** The open balances, each with its customer's name. */
export function nameBalances(
  rows: readonly OpenBalanceRow[],
  customers: ReadonlyMap<string, string>,
): NamedBalance[] {
  return rows.map((row) => ({ ...row, customer: customers.get(row.documentId) ?? null }));
}

export interface OpenBalances<T extends OpenBalanceRow = OpenBalanceRow> {
  /** Customers who took their phone before paying it all, longest waiting first. */
  readonly owed: readonly T[];
  /** More was recorded than was due: the store owes it back. */
  readonly owedBack: readonly T[];
}

export function splitOpenBalances<T extends OpenBalanceRow>(rows: readonly T[]): OpenBalances<T> {
  return {
    owed: rows.filter((row) => row.balance > 0),
    owedBack: rows.filter((row) => row.balance < 0),
  };
}

/**
 * A record's reason as the history shows it. The handover refund's code reads in this reader's
 * language, and so do the fixed words older versions saved in its place.
 */
const HANDOVER_REFUND_WORDS = new Set([
  HANDOVER_REFUND_REASON,
  'Returned at handover',
  'Sisa DP dikembalikan saat serah terima',
  'Rest of the DP returned at handover',
]);

export function reasonText(reason: string | null): string | null {
  return reason !== null && HANDOVER_REFUND_WORDS.has(reason)
    ? tm('money.history.handoverRefund')
    : reason;
}

/**
 * Whether Riwayat lists a record. It is the money that moved and what an owner decided about it; a
 * bill recorded at handover moved no money, and the servisan's own history already says it.
 */
export function inHistory(entry: Pick<MoneyEntryRow, 'kind'>): boolean {
  return entry.kind !== 'charge_recorded';
}

/** A drawer or a QRIS, EDC or transfer account, as against the ledger's own accounts. */
const isPlace = (account: string | null): account is string =>
  account !== null && (account === CASH_ACCOUNT || paymentAccountIdOf(account) !== null);

/**
 * The drawers and accounts a record's money went through, for Riwayat's Metode filter: a payment's
 * method, the drawer a move, count or settlement is of, and where a deposit, a transfer or a move
 * between accounts went.
 */
export function historyPlaces(
  entry: Pick<MoneyEntryRow, 'account' | 'drawer' | 'toAccount'>,
): string[] {
  return [...new Set([entry.account, entry.drawer, entry.toAccount].filter(isPlace))];
}

/**
 * The Metode choices of a list of records: each place their money went through, named as Riwayat
 * names it, the drawers first.
 */
export function historyPlaceOptions(
  entries: readonly Pick<MoneyEntryRow, 'account' | 'drawer' | 'toAccount'>[],
  accounts: readonly PaymentAccountRow[],
  drawers: readonly DrawerRow[],
): { value: string; label: string }[] {
  const isDrawer = (ref: string) => ref === CASH_ACCOUNT || drawers.some((row) => row.ref === ref);
  return [...new Set(entries.flatMap(historyPlaces))]
    .map((value) => ({ value, label: accountLabel(value, accounts, drawers) }))
    .sort(
      (a, b) =>
        Number(isDrawer(b.value)) - Number(isDrawer(a.value)) ||
        a.label.localeCompare(b.label, 'id'),
    );
}

/** How each kind of record reads in the day's history. */
const ENTRY_LABEL: Readonly<Record<string, MoneyKey>> = {
  charge_reduced: 'money.opType.chargeReduced',
  payment_received: 'money.opType.paymentReceived',
  refund_paid: 'money.opType.refundPaid',
  cash_counted: 'money.opType.cashCounted',
  card_settled: 'money.card.title',
  deposit_loss_recorded: 'money.kas.depositLoss',
  deposit_opened: 'money.kas.depositOpened',
  equipment_bought: 'money.book.kind.equipmentBought',
  loan_received: 'money.book.kind.loanReceived',
  loan_paid: 'money.book.kind.loanPaid',
  opening_balance: 'money.book.kind.openingBalance',
  tax_paid: 'money.book.kind.taxPaid',
  [BANK_FEE_KIND]: 'money.fee.title',
  bank_moved: 'money.moveKind.fromBank',
  bank_charged: 'money.moveKind.bankCharge',
  [OWNER_MONEY_KIND.withdrawal]: 'money.moveKind.ownerOut',
  [OWNER_MONEY_KIND.float]: 'money.moveKind.ownerIn',
};

/** The record's own name over it while it is only being read. */
export function recordTitle(
  entry: Pick<MoneyEntryRow, 'kind' | 'voidedAt' | 'countShift'>,
): MoneyKey {
  if (entry.countShift !== null) return SHIFT_LABEL[entry.countShift];
  if (entry.kind === 'payment_received' && entry.voidedAt !== null) {
    return 'money.opType.paymentVoided';
  }
  if (entry.kind === 'cash_moved') return 'money.history.cashRecord';
  return ENTRY_LABEL[entry.kind] ?? 'money.opType.paymentReceived';
}

/** What kind of record a jurnal entry is, as Kas names it (Untuk akuntan). */
export function entryKindName(kind: string, subKind: string | null, throughBank: boolean): string {
  return tm(entryKindKey(kind, subKind, throughBank));
}

function entryKindKey(kind: string, subKind: string | null, throughBank: boolean): MoneyKey {
  if (kind === 'cash_moved' && subKind !== null) {
    return moveLabel(subKind as CashEntryKind, throughBank);
  }
  if (kind === 'charge_recorded') return 'money.opType.chargeRecorded';
  if (kind === 'cash_adjusted') return 'money.kas.difference';
  if (isPayout(kind)) return PAYOUT_LABEL[kind];
  return ENTRY_LABEL[kind] ?? 'money.history.cashRecord';
}

const isBankFee = (entry: { readonly kind: string }): boolean => entry.kind === BANK_FEE_KIND;

export interface HistoryLine {
  readonly label: MoneyKey;
  /**
   * The customer, the servisan, the method, the reason and who recorded it, as far as the record
   * has them. A cancelled one keeps all of it and adds why it was cancelled.
   */
  readonly details: readonly string[];
  /**
   * How far a count was off, in words ("Kurang Rp 198.000"), for whoever sees that figure: a line
   * of its own in warning colour, danger when money is short. Null when it was exact or not shown.
   */
  readonly difference: {
    readonly text: string;
    /** `text` for money the drawer already held before Bolusi: nothing is wrong with it. */
    readonly tone: 'danger' | 'warning' | 'text';
  } | null;
  /** A count counted again: the figure first checked, labelled, for a line of its own. */
  readonly firstCount: string | null;
  /** Signed for the drawer's moves and refunds, as the amount reads; empty where it is hidden. */
  readonly amount: string;
  /** The same amount as a number; null for one this reader may not see (`amountHidden`). */
  readonly signed: number | null;
  /**
   * No money moved (a drawer count, kasbon taken off pay or written off): drawn plain, never as
   * money in, and left out of what came in.
   */
  readonly neutral: boolean;
  readonly voided: boolean;
}

/**
 * A fact longer than this in a record's line (a reason typed) may wrap between its words. Beside an
 * amount at a large font a phone's column holds no more, and a longer one would break inside a word.
 */
export const WHOLE_FACT_MAX = 15;

/**
 * A record's facts on one line, each short one kept whole (a name, a time, a code) and a long one
 * free to wrap between its words, the dot ending the line before a break.
 */
export function factsLine(facts: readonly (string | null | undefined)[]): string {
  return joinFactsWhole(
    facts.filter((fact): fact is string => typeof fact === 'string' && fact !== ''),
    WHOLE_FACT_MAX,
  );
}

/**
 * A count counted again keeps the figure first checked: "Hitungan pertama Rp 170.000", on a line
 * of its own under the count, so it never reads as part of the sum. Null for a count made once.
 */
export function firstCountLine(firstCounted: number | null): string | null {
  return firstCounted === null
    ? null
    : joinFactsWhole([tm('money.count.firstCountedWas', { amount: formatMoney(firstCounted) })]);
}

/** A card settlement put right keeps the total first typed: "Total pertama Rp 170.000". */
export function firstSlipLine(first: number | null): string | null {
  return first === null
    ? null
    : joinFactsWhole([tm('money.card.firstTotal', { amount: formatMoney(first) })]);
}

/** When a count was made ("Kemarin 22.00") and who made it, each kept whole. */
export function countedLine(
  countedAt: number,
  countedBy: string | null,
  now: number = Date.now(),
): string {
  return joinFactsWhole([formatDayTime(countedAt, now), countedBy ?? '']);
}

/**
 * The day's records as Riwayat lists them. A blind count saved at its check and then followed by
 * the count saved after it is one closing: the later count stands for both and names the first
 * figure ("Hitungan pertama"), so the check is not listed again. Whoever counts blind reads them as
 * `asReaderMaySee` gives them.
 */
export function historyRecords(
  rows: readonly MoneyEntryRow[],
  seesDrawer: boolean,
): MoneyEntryRow[] {
  const followed = new Set(
    rows.flatMap((row) => (row.checkedCount === null ? [] : [row.checkedCount])),
  );
  return asReaderMaySee(
    rows.filter((row) => !(row.kind === 'cash_counted' && followed.has(row.id))),
    seesDrawer,
  );
}

/**
 * Records as someone who counts blind may read them: a count without how far it was off, and a
 * settled difference without its amount, since either tells what the drawer held.
 */
export function asReaderMaySee(
  rows: readonly MoneyEntryRow[],
  seesDrawer: boolean,
): MoneyEntryRow[] {
  if (seesDrawer) return [...rows];
  return rows.map((row) => {
    if (row.kind === 'cash_adjusted') {
      const opening = row.opening?.whole === true ? { amount: 0, whole: true } : null;
      return { ...row, amount: 0, amountHidden: true, opening };
    }
    if (row.countDifference === undefined) return row;
    const rest = { ...row };
    delete rest.countDifference;
    delete rest.countOpening;
    return rest;
  });
}

/** A move through a bank account (`goesThroughAccount`): `drawer` names that account, and no drawer moved. */
function missesDrawers(
  entry: Pick<MoneyEntryRow, 'kind' | 'drawer'>,
  drawers: readonly DrawerRow[],
): boolean {
  return (
    entry.kind === 'cash_moved' &&
    entry.drawer !== null &&
    entry.drawer !== CASH_ACCOUNT &&
    drawers.length > 0 &&
    drawers.every((row) => row.ref !== entry.drawer)
  );
}

/** What finds the other side of a record (`MoneyRuntime.partiesOf`). */
export type PartyEntry = Pick<
  MoneyEntryRow,
  'id' | 'kind' | 'subKind' | 'documentKind' | 'documentId'
>;

/** The other side of a record: who its money came from or went to, and the record that opens. */
export interface MoneyParty {
  readonly name: string;
  readonly record: {
    readonly kind: string;
    readonly id: string;
    /** What the link reads, where it is not the name itself (an outside repair's servisan). */
    readonly label?: string;
  } | null;
}

/** "Dicatat 26 Des", for a record entered later than the day it stands on. */
export const lateNote = (recordedAt: number): string =>
  tm('money.late.recorded', { date: formatDayInText(recordedAt) });

/** The time a record was made, on its day's list; null for one entered late, whose time nobody knows. */
export const entryTime = (entry: Pick<MoneyEntryRow, 'createdAt' | 'recordedAt'>): string | null =>
  entry.recordedAt === null ? formatTime(entry.createdAt) : null;

/** One record as the history lists it. */
export function historyLine(
  entry: MoneyEntryRow,
  accounts: readonly PaymentAccountRow[],
  drawers: readonly DrawerRow[],
  categories: MoneyCategoryLists,
  party: string | null = null,
): HistoryLine {
  // The drawer's own moves read as the board lists them; a transfer names both drawers below.
  const own = drawerMove(entry, entry.drawer ?? CASH_ACCOUNT, categories);
  const move =
    own !== null && entry.kind === 'cash_moved' && missesDrawers(entry, drawers)
      ? { ...own, label: moveLabel(entry.subKind as CashEntryKind, true) }
      : own;
  const voided = entry.voidedAt !== null;
  // A cancelled payment says so in its title.
  const voidedPayment = voided && entry.kind === 'payment_received';
  const label = voidedPayment
    ? 'money.opType.paymentVoided'
    : entry.countShift !== null
      ? SHIFT_LABEL[entry.countShift]
      : isPayout(entry.kind)
        ? PAYOUT_LABEL[entry.kind]
        : (move?.label ?? ENTRY_LABEL[entry.kind] ?? 'money.opType.paymentReceived');
  // A payout says which account it left, the drawer, a bank or the owner's own money.
  const method =
    entry.account === null ||
    !(
      [
        'payment_received',
        'refund_paid',
        'cash_moved',
        'deposit_loss_recorded',
        'card_settled',
      ].includes(entry.kind) ||
      isPayout(entry.kind) ||
      isBookKind(entry.kind) ||
      isBankFee(entry) ||
      isBankMove(entry.kind)
    )
      ? null
      : accountLabel(entry.account, accounts, drawers);
  // A move, count or settlement names its drawer where the store keeps more than one; a transfer
  // names both. A move through a bank account always names it.
  const inDrawer =
    entry.drawer === null || (drawers.length < 2 && !missesDrawers(entry, drawers))
      ? null
      : accountLabel(entry.drawer, accounts, drawers);
  const route = bankRoute(entry, accounts, drawers);
  // Kasbon taken off pay or written off moved no money: it reads as it is, neither in nor out.
  // A month's pay whose amount is not this reader's reads as "Gaji" alone.
  const signed = entry.amountHidden
    ? null
    : move !== null
      ? move.delta
      : (isPayout(entry.kind) && PAYOUT_DIRECTION[entry.kind] === 'out') ||
          entry.kind === 'refund_paid' ||
          entry.kind === 'deposit_loss_recorded' ||
          isBankFee(entry) ||
          (entry.kind as string) === 'bank_charged' ||
          (entry.kind as string) === OWNER_MONEY_KIND.withdrawal ||
          (isBookKind(entry.kind) && BOOK_DIRECTION[entry.kind] === 'out')
        ? -entry.amount
        : entry.amount;
  // A count is a figure read off the drawer, not money that moved.
  const neutral =
    signed === null ||
    (move === null &&
      (settledWithoutMoney(entry) ||
        entry.kind === 'cash_counted' ||
        // Still the store's, in another of its accounts.
        (entry.kind as string) === 'bank_moved' ||
        // The total a card machine's slip prints: its payments are listed themselves.
        entry.kind === 'card_settled' ||
        // Held for the customer from the start: no drawer or bank took it in.
        entry.kind === 'deposit_opened' ||
        // A bill made smaller moved no money: a return's cash back is its own refund record.
        entry.kind === 'charge_reduced'));
  return {
    label,
    details: [
      party,
      entry.documentLabel,
      ...(route === null ? [inDrawer, method] : [route]),
      move?.about ?? null,
      reasonText(entry.reason),
      entry.months === null
        ? null
        : tm('money.costMonths.for', { months: monthsText(entry.months) }),
      !voided
        ? null
        : entry.voidedByName !== null
          ? tm('money.history.voidedBy', {
              name: entry.voidedByName,
              reason: entry.voidReason ?? '',
            })
          : voidedPayment
            ? entry.voidReason
            : tm('money.history.voided', { reason: entry.voidReason ?? '' }),
      // A count that came out exact says so among its facts; one that was off has its own line.
      entry.countDifference === 0 ? differenceText(0) : null,
      entry.takenByName === null ? null : tm('money.history.takenBy', { name: entry.takenByName }),
      entry.createdByName,
      entry.recordedAt === null ? null : lateNote(entry.recordedAt),
      entry.kind === 'cash_moved' && entry.reference !== null
        ? tm('money.history.fromStatement')
        : null,
      // Saved from a form Tanya AI filled: the person saved it, the AI drafted it.
      entry.aiDrafted ? tm('money.history.fromAi') : null,
    ].filter((part): part is string => part !== null && part !== ''),
    // How far the count was off what the drawer should have held, for whoever sees that figure.
    difference:
      entry.countDifference === undefined || entry.countDifference === 0
        ? null
        : {
            text: differenceText(entry.countDifference, entry.countOpening),
            tone:
              entry.countDifference < 0
                ? 'danger'
                : entry.countDifference === entry.countOpening
                  ? 'text'
                  : 'warning',
          },
    // A blind count counted again keeps the figure first checked, for whoever reads Riwayat.
    firstCount:
      entry.kind === 'card_settled'
        ? firstSlipLine(entry.firstCounted)
        : firstCountLine(entry.firstCounted),
    amount: signed === null ? '' : formatMoney(signed),
    signed,
    neutral,
    voided,
  };
}

/**
 * What a record is, read on its own (the detail and cancel screens): what kind it is where `title`
 * does not say it, then its line as Riwayat reads it, and when it was made. `document` false leaves
 * out the servisan or sale, for a screen that names it itself.
 */
export function recordFacts(
  entry: MoneyEntryRow,
  read: {
    readonly accounts: readonly PaymentAccountRow[];
    readonly drawers: readonly DrawerRow[];
    readonly categories: MoneyCategoryLists;
    readonly customer: string | null;
  },
  title: MoneyKey,
  /** What a link beside them already names. */
  linked?: string,
): string {
  const line = historyLine(entry, read.accounts, read.drawers, read.categories, read.customer);
  return factsLine([
    entry.kind === 'payment_received' || line.label === title ? null : tm(line.label),
    ...line.details.filter((fact) => fact !== linked),
    entry.recordedAt === null ? formatDayTime(entry.createdAt) : formatDay(entry.createdAt),
  ]);
}

/**
 * What the person may cancel in Riwayat: payments (`voidPayment`), cash moves (`adjustCash`).
 * A void limit of 0 (`ModulePort.limitOf(money.void_payment)`) cancels nothing, the same as not
 * holding it; any other limit is said in the void step, which asks an owner beyond it.
 */
export interface VoidAbilities {
  readonly payments: boolean;
  /** May ask an owner to cancel a payment on a servisan instead (as `useVoidAsk` allows). */
  readonly askPayments: boolean;
  readonly cashMoves: boolean;
  /** Money moved out of a bank account, and the bank's charge for it (owners). */
  readonly bankMoves: boolean;
}

export function voidAbilities(
  hasPermission: (id: string) => boolean,
  limitOf: (id: string) => number | null,
  /** Approvals' own check: whether this person may ask for decisions at all. */
  mayAsk = false,
): VoidAbilities {
  return {
    payments:
      hasPermission(MONEY_PERMISSION.voidPayment) && limitOf(MONEY_PERMISSION.voidPayment) !== 0,
    askPayments:
      (hasPermission(MONEY_PERMISSION.receive) || hasPermission(MONEY_PERMISSION.voidPayment)) &&
      mayAsk,
    cashMoves: hasPermission(MONEY_PERMISSION.adjustCash),
    bankMoves: hasPermission(MONEY_PERMISSION.recordAccountMoney),
  };
}

/**
 * Whether this person may still cancel this record, or ask an owner to: a payment, a card machine's
 * settlement, or money put in or taken out of the drawer by hand, not cancelled yet and not locked by its rule (`voidLock`).
 */
export function voidable(entry: MoneyEntryRow, can: VoidAbilities): boolean {
  return entry.voidLock === null && mayVoidUnlocked(entry, can);
}

/** Why a record this person could otherwise cancel no longer can be; null for any other. */
export function voidLockText(entry: MoneyEntryRow, can: VoidAbilities): string | null {
  return entry.voidLock !== null && mayVoidUnlocked(entry, can)
    ? tm(`money.refusal.${entry.voidLock}`)
    : null;
}

function mayVoidUnlocked(entry: MoneyEntryRow, can: VoidAbilities): boolean {
  if (entry.voidedAt !== null) return false;
  if (isBankMove(entry.kind)) return can.bankMoves;
  if (entry.subKind === FROM_BANK && !can.bankMoves) return false;
  return entry.kind === 'payment_received'
    ? can.payments || (can.askPayments && entry.documentId !== null)
    : (entry.kind === 'cash_moved' || entry.kind === 'card_settled') && can.cashMoves;
}

/**
 * How a record is cancelled, and what the screen calls it. `drawers` are the store's, to say what
 * becomes of the drawer only for a record that moved one.
 */
export function voidKind(
  entry: Pick<MoneyEntryRow, 'kind' | 'subKind' | 'documentKind' | 'drawer'>,
  drawers: readonly DrawerRow[] = [],
): {
  readonly command: 'voidPayment' | 'voidCashMove' | 'voidBankMove' | 'voidCardSettlement';
  readonly title: MoneyKey;
  readonly save: MoneyKey;
  readonly explain: MoneyKey;
  /** The void button's full name in a list, with the amount and time. */
  readonly label: MoneyKey;
} {
  if (entry.kind === 'card_settled') {
    return {
      command: 'voidCardSettlement',
      title: 'money.void.cardTitle',
      save: 'money.void.cardSave',
      explain: 'money.void.cardExplain',
      label: 'money.history.voidCardLabel',
    };
  }
  const bank = isBankMove(entry.kind);
  return entry.kind === 'cash_moved' || bank
    ? {
        command: bank ? 'voidBankMove' : 'voidCashMove',
        title: 'money.void.cashTitle',
        save: 'money.void.cashSave',
        explain:
          (entry.kind as string) === 'bank_charged'
            ? 'money.void.chargeExplain'
            : bank || missesDrawers(entry, drawers)
              ? 'money.void.bankExplain'
              : 'money.void.cashExplain',
        label: 'money.history.voidCashLabel',
      }
    : {
        command: 'voidPayment',
        title: 'money.void.title',
        save: 'money.void.save',
        explain:
          entry.documentKind === DEPOSIT_DOCUMENT_KIND
            ? 'money.void.depositExplain'
            : 'money.void.explain',
        label: 'money.history.voidLabel',
      };
}

/**
 * The count an owner is settling, as it stands now (a payment from before the count can sync while
 * they read), and whether it is still the one to settle.
 */
export function settleState(
  counts: readonly CashCountRow[] | null,
  count: CashCountRow,
): { readonly live: CashCountRow; readonly open: boolean } {
  const waiting = counts === null ? null : differenceToSettle(counts);
  const open = counts === null || waiting?.id === count.id;
  return {
    live: (open ? waiting : counts?.find((row) => row.id === count.id)) ?? count,
    open,
  };
}

/**
 * "Kurang Rp 5.000" or "Lebih Rp 5.000": a count's difference as the counter says it. What the
 * drawer already held before Bolusi (`opening`) reads as that: "Uang awal Rp 500.000".
 */
export function differenceText(difference: number, opening = 0): string {
  if (difference === 0) return tm('money.kas.exact');
  if (opening > 0) {
    const held = tm('money.kas.opening', { amount: formatMoney(opening) });
    return opening === difference
      ? held
      : joinFactsWhole([held, differenceText(difference - opening)]);
  }
  return tm(difference < 0 ? 'money.kas.short' : 'money.kas.over', {
    amount: formatMoney(Math.abs(difference)),
  });
}

/**
 * A waiting difference as its reader may know it: its size for whoever sees the drawer's figure,
 * and only that it is off for someone counting blind, who could count it away knowing the size.
 */
export function waitingDifference(
  { difference, opening }: Pick<CashCountRow, 'difference' | 'opening'>,
  blind: boolean,
): { readonly text: string; readonly tone: 'danger' | 'text' } {
  return blind
    ? { text: tm('money.count.off'), tone: 'text' }
    : { text: differenceText(difference, opening), tone: differenceTone(difference) };
}

/** Whether all a count was over is money the drawer already held before Bolusi: nothing is off. */
export function isOpeningMoney(count: Pick<CashCountRow, 'difference' | 'opening'>): boolean {
  return count.opening > 0 && count.opening === count.difference;
}

/** Over the counts that wait for an owner: "Uang awal laci" where nothing in them is off. */
export function differencesTitle(counts: readonly CashCountRow[], blind: boolean): string {
  return tm(
    !blind && counts.every(isOpeningMoney) ? 'money.kas.openingTitle' : 'money.kas.difference',
  );
}

/** A count's difference as a label and its amount, in the count form and where it is settled. */
export function differenceLine(
  difference: number,
  opening: number,
): { readonly label: string; readonly value: string } {
  return isOpeningMoney({ difference, opening })
    ? { label: tm('money.kas.openingTitle'), value: formatMoney(opening) }
    : { label: tm('money.count.difference'), value: differenceText(difference, opening) };
}

/** A difference reads in danger colour when money is short, whichever app shows it. */
export function differenceTone(difference: number): 'danger' | 'text' {
  return difference < 0 ? 'danger' : 'text';
}

/** One line of a count's sum: a label left and its amount right. */
export interface SumLine {
  readonly key: 'expected' | 'counted' | 'difference';
  readonly label: string;
  readonly value: string;
  readonly strong: boolean;
  readonly tone: 'danger' | 'text';
}

/**
 * What an owner settles, the same on the phone and the PC: what should be there, what was counted
 * last ("Hitungan akhir" once it was counted again), and the difference between the two. A recount's
 * first figure follows apart, under a divider, so it never reads as part of the sum.
 */
export function settleSum(
  count: Pick<CashCountRow, 'expected' | 'counted' | 'difference' | 'firstCounted' | 'opening'>,
): { readonly lines: readonly SumLine[]; readonly firstCount: string | null } {
  return {
    lines: [
      {
        key: 'expected',
        label: tm('money.kas.expected'),
        value: formatMoney(count.expected),
        strong: false,
        tone: 'text',
      },
      {
        key: 'counted',
        label: tm(count.firstCounted === null ? 'money.count.counted' : 'money.count.finalCounted'),
        value: formatMoney(count.counted),
        strong: false,
        tone: 'text',
      },
      {
        key: 'difference',
        ...differenceLine(count.difference, count.opening),
        strong: true,
        tone: differenceTone(count.difference),
      },
    ],
    firstCount: firstCountLine(count.firstCounted),
  };
}

/** What the person picked, or the only choice: a guess among several could be the wrong account. */
export function pickedOrOnly(
  options: readonly { readonly value: string }[],
  picked: string | null,
): string | null {
  if (options.some((row) => row.value === picked)) return picked;
  return options.length === 1 ? (options[0]?.value ?? null) : null;
}

export interface CashMoveCheck {
  /** The store's bank accounts a deposit can go into. */
  readonly banks: readonly PaymentAccountRow[];
  /** Where a deposit goes: the one picked, else the only bank account; null while one is to pick. */
  readonly depositAccount: PaymentAccountRow | null;
  /** What is still missing before it can be saved, in words; null when nothing is. */
  readonly missing: MoneyKey | null;
  /** The values `missing` reads with. */
  readonly missingValues?: { readonly amount: string };
}

/**
 * Cash out of or into the drawer: what it needs before it is saved. Cash is deposited into a bank
 * account; QRIS and card machines settle there on their own. Nobody takes out more than the book
 * says is in the drawer (`drawer`, null while it loads; the command checks again on save): the
 * server records real cash as it comes, so the device is where an over-withdrawal is stopped.
 */
export function cashMoveCheck(move: {
  readonly kind: CashEntryKind;
  readonly account: string | null;
  readonly amount: number | null;
  readonly reason: string;
  readonly accounts: readonly PaymentAccountRow[];
  readonly drawer: number | null;
  /** Counts blind (`seesExpected`): never checked against the drawer, which would give it away. */
  readonly blind?: boolean | undefined;
  /** A transfer's other drawer, once picked. */
  readonly to?: string | null | undefined;
  /** A cost's or other income's category: null for "Lainnya", undefined while none is picked. */
  readonly category?: string | null | undefined;
  /** Repair supplies still to say which technician took the cash. */
  readonly needsTaker?: boolean | undefined;
}): CashMoveCheck {
  const banks = move.accounts.filter((row) => row.kind === 'transfer');
  const depositRef =
    move.kind === 'deposit'
      ? pickedOrOnly(
          banks.map((row) => ({ value: `account:${row.id}` })),
          move.account,
        )
      : null;
  const depositAccount = banks.find((row) => `account:${row.id}` === depositRef) ?? null;
  const aboveDrawer =
    move.amount !== null &&
    movesOut(move.kind) &&
    move.drawer !== null &&
    move.amount > move.drawer;
  // Someone counting blind is not stopped: a refusal would tell them, a try at a time, what the
  // drawer holds. They cannot take out cash that is not there, and the count shows a wrong record.
  if (aboveDrawer && move.blind !== true) {
    return {
      banks,
      depositAccount,
      missing: 'money.move.aboveDrawer',
      missingValues: { amount: formatMoney(Math.max(0, move.drawer ?? 0)) },
    };
  }
  const missing: MoneyKey | null =
    move.amount === null || move.amount <= 0
      ? 'money.move.hintAmount'
      : move.kind === FROM_BANK
        ? move.account === null
          ? 'money.move.hintBankFrom'
          : (move.to ?? null) === null
            ? 'money.move.hintBankTo'
            : null
        : move.reason.trim() === ''
          ? 'money.move.hintReason'
          : move.kind === 'deposit' && depositAccount === null
            ? banks.length === 0
              ? 'money.move.noAccount'
              : 'money.move.hintAccount'
            : move.kind === 'transfer' && (move.to ?? null) === null
              ? 'money.move.hintTo'
              : hasCategory(move.kind) && move.category === undefined
                ? 'money.move.hintCategory'
                : move.needsTaker === true
                  ? 'money.move.hintTakenBy'
                  : null;
  return { banks, depositAccount, missing };
}

export interface DebtPayment {
  /** The lines against the whole debt: what is left, what is over. */
  readonly entry: PaymentEntry;
  /** What is recorded: the amount typed, which may be part of the debt; null while nothing is. */
  readonly taken: PaymentEntry | null;
}

/**
 * A customer paying (part of) a debt for a phone they already took home. Part of it is fine, so
 * what is recorded is what was typed; more than the debt is not.
 */
export function debtPayment(
  owed: number,
  lines: readonly PaymentLine[],
  accounts: readonly PaymentAccountRow[],
  drawer: string,
  deposit: PaymentDeposit | null = null,
): DebtPayment {
  const entry = paymentEntry(owed, lines, accounts, drawer, deposit);
  const taken =
    entry.paid > 0 && entry.overpaid === 0
      ? paymentEntry(entry.paid, lines, accounts, drawer, deposit)
      : null;
  return { entry, taken };
}

/**
 * One payment over several debts of a customer, oldest first: each line's amount fills the oldest
 * debt still open, then the next, so a lump sum settles whole bills before it starts a new one. The
 * cash handed over (`tendered`) stays on a line that lands whole on one debt; a line split over
 * several keeps none, since no piece of it was handed over alone. What goes past every debt is left
 * out; the screen refuses an overpayment before this runs. Paid from the customer's deposit, each
 * debt names the record it is under (`payer`), as its rule asks.
 */
export function allocatePayments(
  payments: readonly PaymentInput[],
  debts: readonly {
    readonly document: MoneyDocument;
    readonly owed: number;
    readonly payer?: string | undefined;
  }[],
): { readonly document: MoneyDocument; readonly payments: PaymentInput[] }[] {
  const left = debts.map((debt) => debt.owed);
  const out = debts.map((debt) => ({ document: debt.document, payments: [] as PaymentInput[] }));
  let at = 0;
  for (const payment of payments) {
    let rest = payment.amount;
    const pieces: { at: number; amount: number }[] = [];
    while (rest > 0 && at < debts.length) {
      const piece = Math.min(rest, left[at]!);
      if (piece > 0) {
        pieces.push({ at, amount: piece });
        left[at]! -= piece;
        rest -= piece;
      }
      if (left[at]! <= 0) at += 1;
    }
    for (const piece of pieces) {
      out[piece.at]!.payments.push({
        ...payment,
        amount: piece.amount,
        ...(payment.depositOf === undefined
          ? {}
          : { depositOf: debts[piece.at]!.payer ?? payment.depositOf }),
        tendered: pieces.length === 1 ? (payment.tendered ?? null) : null,
      });
    }
  }
  return out.filter((one) => one.payments.length > 0);
}

/**
 * Whether this person sees what should be in the drawer before they count it. Whoever checks the
 * drawer does: an owner, who settles a difference, or a manager, who cancels payments. Everyone
 * else counts blind, so a count is what was in the drawer, not the figure on the screen (Joseph,
 * 2026-10-31).
 */
export function seesExpected(
  hasPermission: (id: string) => boolean,
  limitOf: (id: string) => number | null,
): boolean {
  return (
    hasPermission(MONEY_PERMISSION.adjustCash) || voidAbilities(hasPermission, limitOf).payments
  );
}

/** A cash count as it is typed: the amount, and for a blind count whether it was checked yet. */
export interface CashCountForm {
  readonly counted: string;
  /** Blind counts only: the count was checked against the drawer, so the difference shows. */
  readonly checked: boolean;
  /** Blind counts only: counted again once already, so no second recount is offered. */
  readonly recounted: boolean;
  /**
   * The count saved when it was checked (blind), which the count saved next follows; also one
   * left open earlier today and taken up again. Null before any check.
   */
  readonly check: {
    readonly id: string;
    readonly counted: number;
    /** When the check was saved. */
    readonly at: number;
  } | null;
}

export const NEW_CASH_COUNT: CashCountForm = {
  counted: '',
  checked: false,
  recounted: false,
  check: null,
};

export interface CashCountView {
  readonly amount: number | null;
  /** What should be in the drawer, when this person may see it now. */
  readonly expected: number | null;
  /** Counted less what should be there, once both are known and shown. */
  readonly difference: number | null;
  /** How much of `difference` is money the drawer already held before Bolusi. */
  readonly opening: number;
  /**
   * Blind counts only, once checked: whether the count is what the drawer should hold. The figure
   * and the size of a difference never show to someone counting blind. `opening` for the first
   * count of a drawer that never held money here: there is no figure to tell.
   */
  readonly outcome: 'exact' | 'off' | 'opening' | null;
  /** A blind count is checked before it is saved; then it is saved. */
  readonly next: 'check' | 'save';
  /** The amount stays as checked: changing it means counting again. */
  readonly locked: boolean;
  /** A blind count that came out off may be counted once more before it is saved. */
  readonly mayRecount: boolean;
  /** Saving a count that is off needs a reason in its note, for the owner who settles it. */
  readonly noteRequired: boolean;
  /**
   * The amount shown is the count saved at its check, kept as it is: when that was. Null while
   * typing and for a recount, which is saved only next.
   */
  readonly keptAt: number | null;
}

/** What a blind count's check says, and how it reads. */
export const COUNT_OUTCOME = {
  exact: 'money.kas.exact',
  off: 'money.count.off',
  opening: 'money.kas.openingTitle',
} as const satisfies Record<NonNullable<CashCountView['outcome']>, MoneyKey>;
export const OUTCOME_TONE = { exact: 'success', off: 'danger', opening: 'text' } as const;

/** What the drawer's counts so far say about the next one's surplus. */
export interface CountStart {
  /** Never counted and never held money here (`CashDrawer.untouched`). */
  readonly untouched: boolean;
  /** The most of a surplus that is money the drawer already held before Bolusi. */
  readonly opening: number;
}

const NOT_THE_START: CountStart = { untouched: false, opening: 0 };

/**
 * All that a drawer's first count finds over is its opening money; until a count is settled, a
 * later one's is no more than the latest already found (rules.ts `openingParts`).
 */
export function countStart(drawer: CashDrawer | null): CountStart {
  if (drawer === null) return NOT_THE_START;
  const latest = drawer.counts[0];
  return {
    untouched: drawer.untouched,
    opening:
      latest === undefined ? Number.POSITIVE_INFINITY : latest.settled === 0 ? latest.opening : 0,
  };
}

/**
 * What a count step shows. Seen up front, the expected figure and the difference show as the
 * amount is typed. Blind, they never show: once the counter checks what they typed, it says only
 * whether the count is exact or off; when it is off, they may count once more, then save.
 */
export function cashCountView(
  form: CashCountForm,
  drawer: number | null,
  blind: boolean,
  start: CountStart = NOT_THE_START,
): CashCountView {
  const amount = rupiah(form.counted);
  const judged = !blind || form.checked;
  const gap = amount === null || drawer === null || !judged ? null : amount - drawer;
  const opening = gap === null ? 0 : Math.max(0, Math.min(gap, start.opening));
  const starts = start.untouched && gap !== null && gap > 0;
  const off = gap !== null && gap !== 0 && !starts;
  return {
    amount,
    expected: blind ? null : drawer,
    difference: blind ? null : gap,
    opening: blind ? 0 : opening,
    outcome: !blind || gap === null ? null : starts ? 'opening' : off ? 'off' : 'exact',
    next: blind && !form.checked ? 'check' : 'save',
    locked: blind && form.checked,
    mayRecount: blind && form.checked && !form.recounted && (off || starts),
    // Someone counting blind is not told that what is over is the drawer's opening money.
    noteRequired: off && (blind ? form.checked : gap !== opening),
    keptAt: blind && form.checked && !form.recounted ? (form.check?.at ?? null) : null,
  };
}

/**
 * Counting once more: the amount goes, and the count is unjudged again until it is checked.
 * The check stays on the form, so the count saved next keeps its figure for the owner.
 */
export function recountCash(form: CashCountForm): CashCountForm {
  return { counted: '', checked: false, recounted: true, check: form.check };
}

/**
 * The count form taken up where it was left: a check of this drawer still open today (saved at
 * Cek, off, with no count after it) opens as checked, its figure shown, to count again or explain.
 * Null when there is none, so the form starts empty. `counts` newest first, as `cashDrawer` lists them.
 */
export function resumeCount(
  counts: readonly CashCountRow[],
  now: number,
  me: NextCounter,
): CashCountForm | null {
  const latest = counts[0];
  if (latest === undefined) return null;
  const open = isOpenCheck(
    {
      note: latest.note,
      countedBy: latest.countedBy,
      firstCounted: latest.firstCounted,
      checkedCount: latest.checkedCount,
      difference: unsettledPart(latest),
      seenDifference: latest.expectedSeen === null ? null : latest.counted - latest.expectedSeen,
      settled: latest.settled !== 0,
      createdAt: latest.countedAt,
      shift: latest.shift,
    },
    now,
    me,
  );
  return open
    ? {
        counted: String(latest.counted),
        checked: true,
        recounted: false,
        check: { id: latest.id, counted: latest.counted, at: latest.countedAt },
      }
    : null;
}

/**
 * The latest count, when it was made after the check this form holds: someone else counted the
 * drawer in between. Null while the check is the latest, or its count has not arrived yet.
 */
export function overtakenBy(
  form: CashCountForm,
  counts: readonly CashCountRow[],
): CashCountRow | null {
  return counts.findIndex((count) => count.id === form.check?.id) > 0 ? counts[0]! : null;
}

/**
 * What the count saved for a form carries: the check it follows, and that check's figure where the
 * final count differs from it. Null when nothing is left to save: a check that came out as it
 * stands, with nothing typed beside it.
 */
export function countToSave(
  form: CashCountForm,
  amount: number,
  note: string,
): { readonly checkedCount: string | null; readonly firstCounted: number | null } | null {
  const { check } = form;
  if (check === null) return { checkedCount: null, firstCounted: null };
  if (amount === check.counted && note.trim() === '') return null;
  return {
    checkedCount: check.id,
    firstCounted: amount === check.counted ? null : check.counted,
  };
}

/** Who sees Kas: whoever counts the drawer or reads the store's money. */
export function opensKas(reader: { hasPermission(permissionId: string): boolean }): boolean {
  return (
    reader.hasPermission(MONEY_PERMISSION.read) || reader.hasPermission(MONEY_PERMISSION.countCash)
  );
}

/**
 * Who records a store cost on Kas, so a cost Tanya AI drafted is offered only to them: Kas open to
 * them, and moving cash in and out of the drawer.
 */
export function recordsCosts(reader: { hasPermission(permissionId: string): boolean }): boolean {
  return opensKas(reader) && reader.hasPermission(MONEY_PERMISSION.moveCash);
}

/** Who keeps the owners' book ("Peralatan dan pinjaman", book-forms.tsx): the owners. */
export function keepsBooks(reader: { hasPermission(permissionId: string): boolean }): boolean {
  return reader.hasPermission(MONEY_PERMISSION.recordAccountMoney);
}

/** Who keeps the payment methods: the list reads them as the payment step does, so `receive` too. */
export function managesPaymentMethods(reader: {
  hasPermission(permissionId: string): boolean;
}): boolean {
  return (
    reader.hasPermission(MONEY_PERMISSION.receive) &&
    (reader.hasPermission(MONEY_PERMISSION.manageAccounts) ||
      reader.hasPermission(MONEY_PERMISSION.manageCentralAccounts))
  );
}

/** Whether this person edits the business's categories of costs and other money in. */
export function managesCategories(reader: {
  hasPermission(permissionId: string): boolean;
}): boolean {
  return reader.hasPermission(MONEY_PERMISSION.manageCategories);
}

/** A store cost filled in elsewhere (a Tanya AI draft), for the person to check and save. */
export interface CostPrefill {
  readonly amountRp: number | null;
  readonly reason: string;
  /** One of the business's cost categories; null leaves it to pick. */
  readonly categoryId: string | null;
  /** The Tanya AI answer that drafted it, so the saved record carries the AI mark; else null. */
  readonly aiTurnId?: string | null;
  /** The id the cost is saved under, so one draft is never recorded twice; else a new one. */
  readonly entryId?: string | undefined;
  /** The month of a monthly cost ("Biaya rutin") it pays, opened from Perlu dicek; else absent. */
  readonly recurring?: { readonly id: string; readonly month: string } | null;
  /** The months it pays for, when several (cost-months.ts). */
  readonly months?: CostMonths | null;
  /** The outside technician's repair it pays, opened from Perlu dicek or its servisan. */
  readonly outsideJob?: string | null;
  /** Its receipt, already photographed. */
  readonly receipt?: MediaRef | null | undefined;
}

/**
 * What another place may open on Kas: Buka or Tutup kas, Riwayat on today, Uang keluar filled in (a Tanya AI
 * draft), a record to cancel (`void`), or one only to read (`record`).
 */
export type KasOpenTarget =
  /** The count the drawer waits for, opening or closing, unless `shift` names one. */
  | { readonly kind: 'count'; readonly shift?: CountShift | undefined }
  | { readonly kind: 'history' }
  | { readonly kind: 'move'; readonly prefill: CostPrefill }
  /** Money owed back to a customer, from their page. */
  | { readonly kind: 'refund'; readonly target: MoneyTarget }
  | { readonly kind: 'void'; readonly entry: MoneyEntryRow }
  | { readonly kind: 'record'; readonly entry: MoneyEntryRow };

/** Which documents the host app opens, and how: a record's code becomes a link to it. */
export type DocumentOpener = RecordOpener;

/** Where a record leads: its servisan or sale by number, else who its money went to by name. */
export interface EntryLink {
  readonly label: string;
  readonly open: () => void;
}

/** What `entry` opens here; null where nothing on this device does. */
export function entryLink(
  entry: Pick<MoneyEntryRow, 'documentKind' | 'documentId' | 'documentLabel' | 'createdAt'>,
  party: MoneyParty | undefined,
  opener: DocumentOpener | undefined,
): EntryLink | null {
  const at = entry.createdAt;
  if (entry.documentLabel !== null && entry.documentKind !== null && entry.documentId !== null) {
    const record = { kind: entry.documentKind, id: entry.documentId };
    const open = recordPress(record, at, opener);
    if (open !== undefined) return { label: entry.documentLabel, open };
  }
  if (party === undefined || party.record === null) return null;
  const { kind, id, label } = party.record;
  const open = recordPress({ kind, id }, at, opener);
  return open === undefined ? null : { label: label ?? party.name, open };
}

/** The button that saves a debt's payment: money taken in, or the customer's Titipan used. */
export function receiveLabel(paid: number, lines: readonly PaymentLine[]): string {
  if (paid <= 0) return tm('money.receive.saveEmpty');
  const fromDeposit = lines.every((line) => line.account === SYSTEM_ACCOUNT.customerDeposits);
  return tm(fromDeposit ? 'money.receive.saveDeposit' : 'money.receive.save', {
    amount: formatMoney(paid),
  });
}

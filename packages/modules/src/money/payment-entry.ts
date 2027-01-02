// Taking a payment at a counter, platform-free so the phone and the PC (and a till later) work
// the same: one or more lines, each a method and an amount, against what is due. A cash line may
// carry what the customer handed over, so the screen can show the change; an EDC line needs its
// approval code (`referenceRequired`).
import { amountDigits, formatNumber } from '@bolusi/i18n';

import {
  CASH_ACCOUNT,
  SYSTEM_ACCOUNT,
  referenceRequired,
  type PaymentAccountKind,
} from './constants.js';
import type { PaymentInput } from './commands.js';
import { tm } from './i18n.js';
import type { PaymentAccountRow } from './queries.js';

/** What the counter typed for one method. Amounts are digits as typed, '' when empty. */
export interface PaymentLine {
  readonly key: string;
  /** `cash` or `account:<id>`. */
  readonly account: string;
  readonly amount: string;
  /** Somebody typed the amount: it stays as typed, whatever is due (`followDue`). */
  readonly amountTyped?: boolean | undefined;
  /** Cash handed over, for the change; cash lines only. */
  readonly tendered: string;
  readonly reference: string;
}

/**
 * `pick`: no method picked yet. `which`: QRIS, card or transfer is, but not yet which of the
 * store's several. `method`: the store switched the line's method off since it was picked.
 */
export type PaymentLineProblem =
  'amount' | 'pick' | 'which' | 'method' | 'reference' | 'tendered' | 'deposit';

/** The method a line names to pay from the customer's deposit ("Titipan"). */
export const DEPOSIT_METHOD = SYSTEM_ACCOUNT.customerDeposits;

/**
 * The customer's deposit a bill may be paid from, offered as a method while something is left: the
 * customer the bill is for, and what they have left with this store.
 */
export interface PaymentDeposit {
  readonly customerId: string;
  readonly left: number;
}

/** Whether a deposit is offered as a method: one with something left. */
function depositOffered(deposit: PaymentDeposit | null | undefined): deposit is PaymentDeposit {
  return deposit != null && deposit.left > 0;
}

/**
 * No method picked yet. Where the store takes more than cash nothing is picked for the counter, so
 * money that came in by transfer is never booked to the drawer for want of a tap; where cash is all
 * it takes, cash it is.
 */
export const NO_METHOD = '';

const KINDS = ['qris', 'edc', 'transfer'] as const satisfies readonly PaymentAccountKind[];

/** QRIS, card or transfer picked where the store has several: which one is still asked. */
const pickOf = (kind: PaymentAccountKind): string => `pick:${kind}`;
const kindAsked = (account: string): PaymentAccountKind | undefined =>
  KINDS.find((kind) => pickOf(kind) === account);

/**
 * The method a line or a DP names, with "none picked" read as cash where cash is all there is, and
 * a kind picked read as none once the store takes none of it. A kind picked from several stays asked
 * even when a sync leaves just one: which one the customer paid through is the counter's to say.
 */
export function pickedAccount(account: string, accounts: readonly PaymentAccountRow[]): string {
  if (account === NO_METHOD && accounts.length === 0) return CASH_ACCOUNT;
  const asked = kindAsked(account);
  if (asked === undefined) return account;
  return accounts.some(({ kind }) => kind === asked) ? account : NO_METHOD;
}

/** Whether the counter still has to pick, the kind or which of its several. */
export function stillToPick(account: string, accounts: readonly PaymentAccountRow[]): boolean {
  const picked = pickedAccount(account, accounts);
  return picked === NO_METHOD || kindAsked(picked) !== undefined;
}

export interface PaymentEntry {
  /** The payments to record, once every line is complete; empty while one is not. */
  readonly payments: readonly PaymentInput[];
  /** The sum of the amounts typed. */
  readonly paid: number;
  /** Still to pay after them; never below zero. */
  readonly remaining: number;
  /** More typed than is due: an amount to lower, not change to give. */
  readonly overpaid: number;
  /** Change to hand back on cash lines with what was handed over. */
  readonly change: number;
  readonly problems: Readonly<Record<string, PaymentLineProblem>>;
  /** Every line is complete and together they pay exactly what is due. */
  readonly complete: boolean;
}

const MAX_DIGITS = 13;

/**
 * The largest rupiah note. Change of a whole one or more means the customer handed over a note they
 * did not need to, which happens far less often than a mistyped zero (1.750.000 for 175.000).
 */
export const LARGEST_NOTE = 100_000;

const NOTES = [10_000, 20_000, 50_000, LARGEST_NOTE] as const;

/** What a customer most likely hands over for `amount`, in one press; the exact amount first. */
export interface CashShortcut {
  /** The digits it fills in. */
  readonly tendered: string;
  readonly label: string;
}

/**
 * "Uang pas", then the notes over the amount: the single notes that cover it, or the next whole
 * 50.000 and 100.000 for a bill above the largest note.
 */
export function cashShortcuts(amount: number): readonly CashShortcut[] {
  if (amount <= 0) return [];
  const over =
    amount < LARGEST_NOTE
      ? NOTES.filter((note) => note > amount).slice(0, 3)
      : [...new Set([50_000, LARGEST_NOTE].map((note) => Math.ceil(amount / note) * note))].filter(
          (sum) => sum > amount,
        );
  return [
    { tendered: String(amount), label: tm('money.pay.exact') },
    ...over.map((sum) => ({ tendered: String(sum), label: formatNumber(sum) })),
  ];
}

/** Whether the change on a cash line is big enough that the counter should check what was typed. */
export function changeLooksWrong(tendered: number, amount: number): boolean {
  return tendered - amount >= LARGEST_NOTE;
}

/** Change that looks wrong on the payments about to be recorded: what to ask about first. */
export interface ChangeToCheck {
  readonly change: number;
  readonly tendered: number;
  readonly amount: number;
}

/**
 * The cash lines whose change looks wrong, summed; null when none does. Read from the payments
 * that will be recorded, so a payment let go unpaid never asks.
 */
export function changeToCheck(payments: readonly PaymentInput[]): ChangeToCheck | null {
  let change = 0;
  let tendered = 0;
  let amount = 0;
  for (const payment of payments) {
    const handed = payment.tendered ?? null;
    if (handed === null || !changeLooksWrong(handed, payment.amount)) continue;
    change += handed - payment.amount;
    tendered += handed;
    amount += payment.amount;
  }
  return change === 0 ? null : { change, tendered, amount };
}

/** The digits of what was typed into an amount field, or null when it is too long to be money. */
export function digitsOf(text: string): string | null {
  const digits = amountDigits(text).replace(/^0+(?=\d)/, '');
  return digits.length > MAX_DIGITS ? null : digits;
}

/** "650.000" for typed digits, empty for none: the amount reads as the customer hears it. */
export function digitsText(digits: string): string {
  return digits === '' ? '' : formatNumber(Number(digits));
}

/** Whole rupiah from typed digits; null when empty. */
export function rupiah(text: string): number | null {
  const digits = amountDigits(text);
  return digits === '' ? null : Number(digits);
}

/** The kind of the method a line names; cash for the drawer. */
export function lineKind(
  account: string,
  accounts: readonly PaymentAccountRow[],
): PaymentAccountKind | 'cash' | 'deposit' {
  if (account === DEPOSIT_METHOD) return 'deposit';
  if (account === CASH_ACCOUNT) return 'cash';
  const asked = kindAsked(account);
  if (asked !== undefined) return asked;
  return accounts.find((row) => `account:${row.id}` === account)?.kind ?? 'cash';
}

/**
 * `drawer` is the cash drawer this device takes cash into (`CashDrawer.ref`): a cash line is booked
 * there.
 */
export function paymentEntry(
  due: number,
  lines: readonly PaymentLine[],
  accounts: readonly PaymentAccountRow[],
  drawer: string,
  deposit: PaymentDeposit | null = null,
): PaymentEntry {
  let fromDeposit = 0;
  const problems: Record<string, PaymentLineProblem> = {};
  const payments: PaymentInput[] = [];
  let paid = 0;
  let change = 0;
  for (const line of lines) {
    const amount = rupiah(line.amount);
    if (amount === null || amount <= 0) {
      problems[line.key] = 'amount';
      continue;
    }
    paid += amount;
    const account = pickedAccount(line.account, accounts);
    if (stillToPick(account, accounts)) {
      problems[line.key] = account === NO_METHOD ? 'pick' : 'which';
      continue;
    }
    // A method switched off while the line was open is picked again, never booked to the drawer.
    if (!methodOffered(account, accounts, deposit)) {
      problems[line.key] = 'method';
      continue;
    }
    // Never more from the deposit, across its lines, than the customer has left in it.
    if (account === DEPOSIT_METHOD && depositOffered(deposit)) {
      fromDeposit += amount;
      if (fromDeposit > deposit.left) {
        problems[line.key] = 'deposit';
        continue;
      }
      payments.push({
        account,
        amount,
        reference: null,
        tendered: null,
        depositOf: deposit.customerId,
      });
      continue;
    }
    const kind = lineKind(account, accounts);
    const reference = kind === 'cash' ? '' : line.reference.trim();
    if (referenceRequired(kind) && reference === '') {
      problems[line.key] = 'reference';
      continue;
    }
    const tendered = kind === 'cash' ? rupiah(line.tendered) : null;
    if (tendered !== null && tendered < amount) {
      problems[line.key] = 'tendered';
      continue;
    }
    if (tendered !== null) change += tendered - amount;
    payments.push({
      account: kind === 'cash' ? drawer : account,
      amount,
      reference: reference === '' ? null : reference,
      tendered,
    });
  }
  const complete = Object.keys(problems).length === 0 && paid === due && due > 0;
  return {
    payments: complete ? payments : [],
    paid,
    remaining: Math.max(0, due - paid),
    overpaid: Math.max(0, paid - due),
    change,
    problems,
    complete,
  };
}

/** A new line for what is still due, with no method until the counter picks one. */
export function newPaymentLine(
  key: string,
  remaining: number,
  account: string = NO_METHOD,
): PaymentLine {
  return {
    key,
    account,
    amount: remaining > 0 ? String(remaining) : '',
    tendered: '',
    reference: '',
  };
}

/** The lines a payment starts with: the DP from the customer's deposit, then the rest. */
export function startingLines(due: number, downPaid: number): readonly PaymentLine[] {
  const ahead = Math.min(due, downPaid);
  return [
    ...(ahead > 0
      ? [{ ...newPaymentLine('downPaid', ahead, DEPOSIT_METHOD), amountTyped: true }]
      : []),
    ...(due > ahead ? [newPaymentLine('line0', due - ahead)] : []),
  ];
}

/**
 * The highest number any kept line's `line<n>` key holds: new lines are keyed past it, whichever
 * lines were removed before they were kept, so no two lines share a key.
 */
export function lastLineNumber(lines: readonly Pick<PaymentLine, 'key'>[]): number {
  return Math.max(0, ...lines.map((line) => Number(/^line(\d+)$/.exec(line.key)?.[1] ?? 0)));
}

/** Whether the store still offers a method picked earlier: the drawer always. */
export function methodOffered(
  account: string,
  accounts: readonly PaymentAccountRow[],
  deposit: PaymentDeposit | null = null,
): boolean {
  if (account === DEPOSIT_METHOD) return depositOffered(deposit);
  return account === CASH_ACCOUNT || accounts.some((row) => `account:${row.id}` === account);
}

/**
 * The method a payment goes through, as offered here: the one picked while the store still offers
 * it. None (`NO_METHOD`) when nothing is picked yet, or the account picked was switched off since,
 * so the counter picks again; where the store takes only cash, cash.
 */
export function offeredAccount(
  account: string,
  accounts: readonly PaymentAccountRow[],
  deposit: PaymentDeposit | null = null,
): string {
  const picked = pickedAccount(account, accounts);
  if (methodOffered(picked, accounts, deposit)) return picked;
  return accounts.length === 0 ? CASH_ACCOUNT : NO_METHOD;
}

/** Whether a single payment (a DP) still needs its method picked. */
export function methodMissing(
  account: string,
  accounts: readonly PaymentAccountRow[],
  deposit: PaymentDeposit | null = null,
): boolean {
  return offeredAccount(account, accounts, deposit) === NO_METHOD;
}

/** Whether a single payment (a DP) from the customer's deposit is more than they have left in it. */
export function depositExceeded(
  account: string,
  amount: number,
  accounts: readonly PaymentAccountRow[],
  deposit: PaymentDeposit | null,
): boolean {
  return (
    deposit !== null &&
    offeredAccount(account, accounts, deposit) === DEPOSIT_METHOD &&
    amount > deposit.left
  );
}

/** Whether a single payment (a DP) still needs the reference its method asks for (an EDC code). */
export function referenceMissing(
  account: string,
  reference: string,
  accounts: readonly PaymentAccountRow[],
  deposit: PaymentDeposit | null = null,
): boolean {
  return (
    referenceRequired(lineKind(offeredAccount(account, accounts, deposit), accounts)) &&
    reference.trim() === ''
  );
}

/**
 * Money the counter has in hand by a line, which is never dropped because the rest became bon or
 * goods brought back cover it: an amount somebody typed, or up to `due` (all there is to pay) by cash
 * counted out, an approval code off the card machine, or the customer's deposit. Nothing for a line
 * that only stands at what is due.
 */
export function moneyInHand(
  line: PaymentLine,
  deposit: PaymentDeposit | null = null,
  due: number = rupiah(line.amount) ?? 0,
): number {
  const amount = rupiah(line.amount) ?? 0;
  // Typed down to nothing, the cash counted out beside it is still in the drawer.
  if (line.amountTyped === true && (amount > 0 || line.tendered === '')) return amount;
  if (line.tendered !== '') return Math.min(due, rupiah(line.tendered) ?? 0);
  if (line.reference.trim() !== '') return Math.min(due, amount);
  if (line.account === DEPOSIT_METHOD && depositOffered(deposit)) {
    return Math.min(due, deposit.left);
  }
  return 0;
}

/** Whether one line that follows what is due holds money by what is typed beside its amount. */
export function holdsTyped(lines: readonly PaymentLine[]): boolean {
  const [line] = lines;
  return (
    lines.length === 1 &&
    line !== undefined &&
    line.amountTyped !== true &&
    (line.tendered !== '' || line.reference.trim() !== '')
  );
}

/**
 * A payment on one line is all of what is due, so it follows it as the cart changes, its method and
 * the cash handed over kept, until somebody types its amount. With nothing due it goes, unless it holds money in hand (`moneyInHand`), which the counter lowers. From the customer's
 * deposit it takes at most what is left.
 */
export function followDue(
  lines: readonly PaymentLine[],
  due: number,
  deposit: PaymentDeposit | null = null,
): readonly PaymentLine[] {
  const [line] = lines;
  if (lines.length !== 1 || line === undefined) return lines;
  if (line.amountTyped === true) return lines;
  if (due <= 0) return moneyInHand(line, deposit) > 0 ? lines : [];
  const amount = String(
    line.account === DEPOSIT_METHOD && depositOffered(deposit) ? Math.min(due, deposit.left) : due,
  );
  return line.amount === amount ? lines : [{ ...line, amount }];
}

/**
 * Whether a line's amount goes unsaid: cash that pays all of what is due. One box is left, the money
 * the customer handed over, so it cannot be typed into the wrong one.
 */
export function amountUnsaid(
  lines: readonly PaymentLine[],
  entry: PaymentEntry,
  accounts: readonly PaymentAccountRow[],
): boolean {
  const [line] = lines;
  return (
    lines.length === 1 &&
    line !== undefined &&
    !stillToPick(line.account, accounts) &&
    lineKind(pickedAccount(line.account, accounts), accounts) === 'cash' &&
    line.amountTyped !== true &&
    (rupiah(line.amount) ?? 0) > 0 &&
    entry.remaining === 0 &&
    entry.overpaid === 0
  );
}

/** What a method is, which picks its picture. */
export type PaymentMethodKind = ReturnType<typeof lineKind>;

export interface PaymentMethod {
  /** `cash` or `account:<id>`. */
  readonly account: string;
  readonly kind: PaymentMethodKind;
  readonly label: string;
}

/** How a payment is picked, in at most two steps (owner decision 2026-12-31). */
export interface MethodChoices {
  /** Cash, QRIS, card and transfer, as far as the store takes them, then the customer's deposit. */
  readonly methods: readonly PaymentMethod[];
  /** The one of `methods` that is on; `NO_METHOD` for none. */
  readonly chosen: string;
  /** Which of the store's several QRIS codes, card machines or accounts; null with one or none. */
  readonly which: {
    readonly label: string;
    readonly options: readonly PaymentMethod[];
    readonly chosen: string;
  } | null;
}

const WHICH = {
  qris: 'money.pay.which.qris',
  edc: 'money.pay.which.edc',
  transfer: 'money.pay.which.transfer',
} as const;

const KIND_LABEL = {
  qris: 'money.pay.kind.qris',
  edc: 'money.pay.kind.edc',
  transfer: 'money.pay.kind.transfer',
} as const;

/**
 * What a counter picks from: the drawer first, the customer's deposit last. `cash` is false where
 * no drawer takes it: a store that has closed.
 */
export function methodChoices(
  account: string,
  accounts: readonly PaymentAccountRow[],
  deposit: PaymentDeposit | null = null,
  cash = true,
): MethodChoices {
  const picked = pickedAccount(account, accounts);
  const rowsOf = (kind: PaymentAccountKind) => accounts.filter((row) => row.kind === kind);
  // The only one of its kind is picked with the kind itself.
  const valueOf = (kind: PaymentAccountKind): string => {
    const [only, ...others] = rowsOf(kind);
    return only !== undefined && others.length === 0 ? `account:${only.id}` : pickOf(kind);
  };
  const offered = methodOffered(picked, accounts, deposit) || kindAsked(picked) !== undefined;
  const kind = offered ? lineKind(picked, accounts) : 'cash';
  const methods = [
    ...(cash
      ? [{ account: CASH_ACCOUNT, kind: 'cash' as const, label: tm('money.method.cash') }]
      : []),
    ...KINDS.filter((one) => rowsOf(one).length > 0).map((one) => ({
      account: valueOf(one),
      kind: one,
      label: tm(KIND_LABEL[one]),
    })),
    ...(depositOffered(deposit)
      ? [
          {
            account: DEPOSIT_METHOD,
            kind: 'deposit' as const,
            label: tm('money.method.customerDeposits'),
          },
        ]
      : []),
  ];
  if (kind === 'cash' || kind === 'deposit') {
    return { methods, chosen: offered ? picked : NO_METHOD, which: null };
  }
  const several = rowsOf(kind);
  // Picked from several of which one is left: that one is still asked for.
  const asking = several.length === 1 && kindAsked(picked) !== undefined;
  return {
    methods,
    chosen: valueOf(kind),
    which:
      several.length < 2 && !asking
        ? null
        : {
            label: tm(WHICH[kind]),
            options: several.map((row) => ({
              account: `account:${row.id}`,
              kind,
              label: row.name,
            })),
            chosen: picked,
          },
  };
}

/**
 * A single payment's method as it is sent: the offered account, and a reference unless cash. Cash
 * goes into `drawer`, the one this device takes cash into.
 */
export function chosenMethod(
  account: string,
  reference: string,
  accounts: readonly PaymentAccountRow[],
  drawer: string,
  deposit: PaymentDeposit | null = null,
): { readonly account: string; readonly reference: string | null } {
  const offered = offeredAccount(account, accounts, deposit);
  if (offered === DEPOSIT_METHOD) return { account: offered, reference: null };
  const trimmed = reference.trim();
  return offered === CASH_ACCOUNT
    ? { account: drawer, reference: null }
    : { account: offered, reference: trimmed === '' ? null : trimmed };
}

// The posting rules: which ledger accounts each money record debits and credits. This is the one
// place bookkeeping is decided, so the counter never sees a journal and every entry balances by
// construction. A later accounting module reads `money_lines`; it never re-derives them.
import {
  CASH_ACCOUNT,
  DEPOSIT_DOCUMENT_KIND,
  SYSTEM_ACCOUNT,
  type CashEntryKind,
  FROM_BANK,
  type EntryKind,
} from './constants.js';
import { REPAIR_SUPPLIES_CATEGORY } from './categories.js';
import type { costShares } from './cost-months.js';

export interface Posting {
  readonly account: string;
  readonly debit: number;
  readonly credit: number;
  /** The document this line is on, when not the record's own (the deposit a sale is paid from). */
  readonly document?: { readonly kind: string; readonly id: string };
  /** When this line counts, when not with the record (a later month's share of a cost). */
  readonly at?: number;
}

/** The fields of a record its posting depends on. */
export interface PostingInput {
  readonly kind: EntryKind;
  readonly amount: number;
  /**
   * The payment account (payments, refunds, deposits), the drawer cash moved to (a transfer) or
   * the revenue account (charges).
   */
  readonly account: string | null;
  readonly subKind: string | null;
  /** The drawer a cash move or adjustment touches; the main drawer when absent. */
  readonly drawer?: string | null;
  /** How much of a cash adjustment is money the drawer held before Bolusi (rules.ts `openingParts`). */
  readonly opening?: number;
  /** The customer whose deposit a payment or refund through `customerDeposits` moves money from or to. */
  readonly depositOf?: string | null;
  /** What a cost paid for several months costs with the payment, and in which later months. */
  readonly shares?: ReturnType<typeof costShares> | null;
  /** A store cost's category: supplies for repair work are a repair cost, not Biaya toko. */
  readonly category?: string | null;
}

/**
 * The deposit side of a payment or refund through a customer's deposit: the customer's own deposit
 * document on `receivable`, so its balance is the money they still have with the store.
 */
function depositSide(input: PostingInput): Pick<Posting, 'account' | 'document'> {
  if (input.account !== SYSTEM_ACCOUNT.customerDeposits)
    return { account: input.account ?? CASH_ACCOUNT };
  if (input.depositOf == null) throw new Error('postingsFor: a deposit payment names no customer');
  return {
    account: SYSTEM_ACCOUNT.receivable,
    document: { kind: DEPOSIT_DOCUMENT_KIND, id: input.depositOf },
  };
}

const dr = (account: string, amount: number): Posting => ({ account, debit: amount, credit: 0 });
const cr = (account: string, amount: number): Posting => ({ account, debit: 0, credit: amount });

const costAccount = (category: string | null | undefined): string =>
  category === REPAIR_SUPPLIES_CATEGORY ? SYSTEM_ACCOUNT.repairSupplies : SYSTEM_ACCOUNT.expense;

/** A cost for several months: paid once, and a cost of each month as it starts. */
function costOverMonths(
  amount: number,
  drawer: string,
  expense: string,
  { now, later }: ReturnType<typeof costShares>,
): Posting[] {
  const { prepaidCosts } = SYSTEM_ACCOUNT;
  return [
    ...(now > 0 ? [dr(expense, now)] : []),
    ...(amount > now ? [dr(prepaidCosts, amount - now)] : []),
    cr(drawer, amount),
    ...later.flatMap((share) => [
      { ...dr(expense, share.amount), at: share.at },
      { ...cr(prepaidCosts, share.amount), at: share.at },
    ]),
  ];
}

function cashMove(
  kind: CashEntryKind,
  amount: number,
  account: string | null,
  drawer: string,
  expense: string,
): Posting[] {
  switch (kind) {
    case 'withdrawal':
      return [dr(SYSTEM_ACCOUNT.ownerDraw, amount), cr(drawer, amount)];
    case 'expense':
      return [dr(expense, amount), cr(drawer, amount)];
    case 'deposit':
    case 'transfer':
      return [dr(account ?? drawer, amount), cr(drawer, amount)];
    case FROM_BANK:
      return [dr(drawer, amount), cr(account ?? drawer, amount)];
    case 'float':
      return [dr(drawer, amount), cr(SYSTEM_ACCOUNT.ownerCapital, amount)];
    case 'income':
      return [dr(drawer, amount), cr(SYSTEM_ACCOUNT.otherIncome, amount)];
  }
}

/** The balanced lines of one record. A count or a card settlement posts nothing. */
export function postingsFor(input: PostingInput): Posting[] {
  const { amount, account } = input;
  const drawer = input.drawer ?? CASH_ACCOUNT;
  const receivable = SYSTEM_ACCOUNT.receivable;
  const opening = input.opening ?? 0;
  switch (input.kind) {
    case 'charge_recorded':
      return [dr(receivable, amount), cr(account ?? SYSTEM_ACCOUNT.serviceRevenue, amount)];
    case 'charge_reduced':
      return [dr(account ?? SYSTEM_ACCOUNT.revenueAdjustment, amount), cr(receivable, amount)];
    case 'payment_received':
      return [{ ...depositSide(input), debit: amount, credit: 0 }, cr(receivable, amount)];
    case 'refund_paid':
      return [dr(receivable, amount), { ...depositSide(input), debit: 0, credit: amount }];
    case 'cash_moved':
      return input.shares == null
        ? cashMove(
            input.subKind as CashEntryKind,
            amount,
            account,
            drawer,
            costAccount(input.category),
          )
        : costOverMonths(amount, drawer, costAccount(input.category), input.shares);
    case 'cash_counted':
    case 'card_settled':
      return [];
    case 'cash_adjusted':
      return amount >= 0
        ? [
            dr(drawer, amount),
            ...(opening > 0 ? [cr(SYSTEM_ACCOUNT.openingBalance, opening)] : []),
            ...(amount > opening ? [cr(SYSTEM_ACCOUNT.cashOverShort, amount - opening)] : []),
          ]
        : [dr(SYSTEM_ACCOUNT.cashOverShort, -amount), cr(drawer, -amount)];
    case 'supplier_paid':
      return [dr(SYSTEM_ACCOUNT.payable, amount), cr(account ?? CASH_ACCOUNT, amount)];
    case 'gudang_paid':
      return [dr(SYSTEM_ACCOUNT.gudangPayable, amount), cr(account ?? CASH_ACCOUNT, amount)];
    case 'kasbon_granted':
      return [dr(SYSTEM_ACCOUNT.staffAdvances, amount), cr(account ?? CASH_ACCOUNT, amount)];
    case 'kasbon_settled':
      return [dr(account ?? CASH_ACCOUNT, amount), cr(SYSTEM_ACCOUNT.staffAdvances, amount)];
    case 'salary_paid':
      return [dr(SYSTEM_ACCOUNT.salaries, amount), cr(account ?? CASH_ACCOUNT, amount)];
    case 'supplier_refunded':
      // The supplier's credit is what they owe the store back (a debit on payable): paid out.
      return [dr(account ?? CASH_ACCOUNT, amount), cr(SYSTEM_ACCOUNT.payable, amount)];
    case 'deposit_opened':
      // Money the customer left before Bolusi: the store holds it for them from the start.
      return [dr(SYSTEM_ACCOUNT.openingBalance, amount), cr(receivable, amount)];
    case 'deposit_loss_recorded':
      // The deposit put money in the bank's book that never reached it: the store's loss.
      return [dr(SYSTEM_ACCOUNT.expense, amount), cr(account ?? CASH_ACCOUNT, amount)];
  }
}

/** A void reverses a record's lines exactly. */
export function reversalOf(postings: readonly Posting[]): Posting[] {
  return postings.map((p) => ({ ...p, debit: p.credit, credit: p.debit }));
}

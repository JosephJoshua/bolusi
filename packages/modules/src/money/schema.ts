// The dialect-neutral shape the `money` appliers and queries are typed against, as repair does
// (see repair/schema.ts). No boolean columns (0/1 integers instead); times are ms epoch integers;
// money is integer IDR. Column order is the DDL order in both migrations and the manifest.

import type { ColumnType, Generated } from 'kysely';

import type { CountShift } from './constants.js';

/** A configured payment account: a store's own, or a central one shared by stores. */
export interface MoneyAccountsTable {
  id: string;
  tenantId: string;
  /** The owning store; null for a central account. */
  storeId: string | null;
  /** `MoneyAccountKind`: a payment method, or `drawer` (a store's cash drawer, constants.ts). */
  kind: string;
  name: string;
  /** 0/1: hidden from new payments when 0; past records keep naming it. */
  active: number;
  /** Central accounts only: JSON array of the store ids that use it; `[]` means every store. */
  storeIdsJson: string | null;
  /** Drawers only: JSON array of the role ids that use it; `[]` or null means every role. */
  roleIdsJson: string | null;
  /** Transfer methods only: the `BankAccount` behind it as JSON; null while not filled in. */
  bankJson: string | null;
  /** QRIS and card machines only: the transfer method (bank account) it pays into; null while unknown. */
  paidInto: string | null;
  /** Transfer methods only: 0 for a bank account customers do not transfer to themselves. */
  takesTransfers: Generated<number>;
  createdAt: number;
  updatedBy: string;
  updatedAt: number;
}

/** One money record. Its lines, if any, are in `money_lines`. */
export interface MoneyEntriesTable {
  id: string;
  tenantId: string;
  storeId: string;
  /** `EntryKind`: the op type without the module prefix. */
  kind: string;
  /** The document it is for (`repair.ticket`), or null for cash moves and counts. */
  documentKind: string | null;
  documentId: string | null;
  /** How the document reads to a person (a servisan number). */
  documentLabel: string | null;
  /** The payment account the money moved through (`cash`, `account:<id>`), or the revenue account. */
  account: string | null;
  /** Always positive, except a cash adjustment, which is signed (more or less cash). */
  amount: number;
  /** A cash move's kind (`CashMoveKind`). */
  subKind: string | null;
  reference: string | null;
  reason: string | null;
  /** What the customer handed over in cash, when the counter typed it, for the change. */
  tendered: number | null;
  /**
   * The count an owner's adjustment settles; the payment a payment is recorded in place of; the
   * outside technician's repair a store cost pays.
   */
  relatedEntryId: string | null;
  /** The drawer a cash move, count or adjustment is about (`cash` or `account:<id>`). */
  drawer: string | null;
  createdBy: string;
  createdAt: number;
  /** When a record entered late was written down (late.ts); null for one made as it happened. */
  recordedAt: ColumnType<number | null, number | null | undefined, number | null>;
  voidedBy: string | null;
  voidedAt: number | null;
  voidReason: string | null;
  /** A payment its provider confirmed (`xendit`), recorded by the server; null for the rest. */
  provider: string | null;
  /** A non-cash payment ticked off against the statement (`PaymentCheckOutcome`), and by whom. */
  checkedOutcome: string | null;
  checkedBy: string | null;
  checkedAt: number | null;
  /** A cost's or other income's category (`categories.ts`); null for "Lainnya" and other records. */
  category: string | null;
  /** A store cost's receipt photo or a card settlement's slip, as `mediaRef` JSON; else null. */
  receiptJson: string | null;
  /** The first figure of a blind count counted again or a corrected card settlement; else null. */
  firstCounted: number | null;
  /** A cash count: what the drawer should have held as the counting device knew it; null before v4. */
  expectedSeen: number | null;
  /** A cash count: whether it opened, closed or handed over the drawer; null before v5 (closing). */
  countShift: CountShift | null;
  /** The months a store cost pays for, when several: the first (`2027-01`) and how many. */
  costFrom: ColumnType<string | null, string | null | undefined, string | null>;
  costMonths: ColumnType<number | null, number | null | undefined, number | null>;
  /** Repair supplies bought with the store's money: the technician who took the cash; else null. */
  takenBy: ColumnType<string | null, string | null | undefined, string | null>;
}

/** The double-entry lines. Each entry's lines balance: total debit = total credit. */
export interface MoneyLinesTable {
  /** `<entry id>:<n>`. */
  id: string;
  tenantId: string;
  storeId: string;
  entryId: string;
  account: string;
  documentKind: string | null;
  documentId: string | null;
  debit: number;
  credit: number;
  /**
   * The entry's time (for a payment's reversing lines, the void's), or the first of the later month
   * a cost's share belongs to (cost-months.ts).
   */
  at: number;
}

/**
 * A payout in the owners' book: through a bank account or the owner's own money, for a record only
 * the owners read (payouts.ts). Its lines are in `money_owner_lines`, shaped as `money_lines`.
 */
export interface MoneyOwnerEntriesTable {
  id: string;
  tenantId: string;
  storeId: string;
  /** The `PayoutKind`, a guided entry's `BookKind` (books.ts), or a day's `bank_fee`. */
  kind: string;
  account: string;
  amount: number;
  /** A guided entry's name: the equipment or the loan. */
  name: string | null;
  /** Equipment's months of use, over which it is written down. */
  lifeMonths: number | null;
  /** A loan payment's interest, beside `amount` which pays the loan down. */
  interest: number | null;
  /** The loan a payment pays. */
  loanId: string | null;
  /** A tax payment's: the month it is for, `2026-12`. */
  taxMonth: ColumnType<string | null, string | null | undefined, string | null>;
  /** A loan's: the day of the month its instalment is due, 1 to 28; null without a fixed day. */
  dueDay: ColumnType<number | null, number | null | undefined, number | null>;
  /** That instalment, interest included, integer IDR. */
  installment: ColumnType<number | null, number | null | undefined, number | null>;
  /** The store day instalments are asked for from, `2026-12-31`. */
  dueFrom: ColumnType<string | null, string | null | undefined, string | null>;
  /** The bank account a move between accounts went to (bank-moves.ts). */
  toAccount: ColumnType<string | null, string | null | undefined, string | null>;
  /** The move a bank's charge was taken for. */
  moveId: ColumnType<string | null, string | null | undefined, string | null>;
  createdBy: string;
  createdAt: number;
  /** When a record entered late was written down (late.ts); null for one made as it happened. */
  recordedAt: ColumnType<number | null, number | null | undefined, number | null>;
  voidedBy: string | null;
  voidedAt: number | null;
  voidReason: string | null;
}

/** One of the business's category lists: `expense` or `income`. */
export interface MoneyCategoriesTable {
  tenantId: string;
  kind: string;
  /** JSON array of `MoneyCategory`, in the owner's order. */
  itemsJson: string;
  updatedBy: string;
  updatedAt: number;
}

/** A store's monthly cost ("Biaya rutin"), as last saved. Keyed by its own id. */
export interface MoneyRecurringCostsTable {
  id: string;
  tenantId: string;
  storeId: string;
  name: string;
  /** A cost category (`categories.ts`); null for "Lainnya". */
  category: string | null;
  /** What it usually costs, integer IDR: the cost form starts from it. */
  amount: number;
  /** The day of the month it is due, 1 to 28. */
  dueDay: number;
  /** Months from one payment to the next: 1 for a monthly cost, 12 for rent paid a year ahead. */
  everyMonths: ColumnType<number, number | undefined, number>;
  /** A month it falls due in, `2027-01`, when not every month is one; else null. */
  dueMonth: ColumnType<string | null, string | null | undefined, string | null>;
  /** 1 while it reminds, 0 once stopped. */
  active: number;
  createdAt: number;
  updatedBy: string;
  updatedAt: number;
}

/** One month of a monthly cost done. Keyed by the op. */
export interface MoneyRecurringSettledTable {
  id: string;
  tenantId: string;
  storeId: string;
  recurringId: string;
  /** `2026-12`, store time. */
  month: string;
  /** The store cost recorded for it; null where an owner skipped the month. */
  entryId: string | null;
  settledBy: string;
  settledAt: number;
}

/** A method's fee as set, counting from a day. Keyed by its own id: each setting is kept. */
export interface MoneyFeeRatesTable {
  id: string;
  tenantId: string;
  /** The store whose own method it is; null for a method shared by stores. */
  storeId: string | null;
  accountId: string;
  /** Hundredths of a percent. */
  percent: number;
  freeUpTo: number;
  /** `2026-12-24`, store time. */
  fromDay: string;
  setBy: string;
  setAt: number;
}

/** What one person spends on a store's costs in a day without asking, once its owner set it. */
export interface MoneyCostLimitsTable {
  storeId: string;
  tenantId: string;
  amount: number;
  updatedBy: string;
  updatedAt: number;
}

export interface MoneyDatabase {
  moneyAccounts: MoneyAccountsTable;
  moneyEntries: MoneyEntriesTable;
  moneyLines: MoneyLinesTable;
  moneyCategories: MoneyCategoriesTable;
  moneyOwnerEntries: MoneyOwnerEntriesTable;
  moneyOwnerLines: MoneyLinesTable;
  moneyRecurringCosts: MoneyRecurringCostsTable;
  moneyRecurringSettled: MoneyRecurringSettledTable;
  moneyFeeRates: MoneyFeeRatesTable;
  moneyCostLimits: MoneyCostLimitsTable;
}

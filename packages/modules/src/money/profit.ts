// Laba rugi (Beranda, owner decision 2026-12-09): which of the ledger's own accounts are a store's
// income and costs, and the lines a store's profit is read in. Each system account says where it
// goes, so a new account cannot be added without deciding it. Drawers and payment accounts, and
// what is owed either way, are money the store holds or owes, never profit.
import { SYSTEM_ACCOUNT } from './constants.js';

/**
 * The lines of a store's profit, in the order they are read: what came in (servisan charged, goods
 * sold at the counter, other money in, and what a Gudang earns on parts it sends at harga kirim),
 * then what it cost (parts used, supplies taken or bought for repair work, goods sold, store costs, what banks kept of QRIS and card payments, pay, stock written off or found, cash
 * short or over at a count, equipment worn down over its months of use, interest on loans, and PPh final paid).
 */
export const PROFIT_LINES = [
  'revenue',
  'sales',
  'otherIncome',
  'shipped',
  'parts',
  'supplies',
  'goods',
  'costs',
  'bankFees',
  'salaries',
  'stock',
  'cash',
  'depreciation',
  'interest',
  'tax',
] as const;
export type ProfitLine = (typeof PROFIT_LINES)[number];

type SystemAccount = (typeof SYSTEM_ACCOUNT)[keyof typeof SYSTEM_ACCOUNT];

/**
 * The line each ledger account's credit less debit goes to, or null for what the store holds or
 * owes. Stock is valued from its movements at average cost (inventory stock-journal.ts), so the
 * ledger's reserved stock accounts are not read here.
 */
const LINE_OF_ACCOUNT = {
  [SYSTEM_ACCOUNT.serviceRevenue]: 'revenue',
  [SYSTEM_ACCOUNT.cancelFeeRevenue]: 'revenue',
  [SYSTEM_ACCOUNT.keptDepositRevenue]: 'revenue',
  [SYSTEM_ACCOUNT.salesRevenue]: 'sales',
  // Discounts and write-offs after a charge lower what came in.
  [SYSTEM_ACCOUNT.revenueAdjustment]: 'revenue',
  [SYSTEM_ACCOUNT.otherIncome]: 'otherIncome',
  // Store costs, and kasbon an owner wrote off.
  [SYSTEM_ACCOUNT.expense]: 'costs',
  [SYSTEM_ACCOUNT.repairSupplies]: 'supplies',
  // Becomes a cost month by month (cost-months.ts).
  [SYSTEM_ACCOUNT.prepaidCosts]: null,
  // Pay and commission, with what was held back of them for kasbon, when paid.
  [SYSTEM_ACCOUNT.salaries]: 'salaries',
  [SYSTEM_ACCOUNT.cashOverShort]: 'cash',
  [SYSTEM_ACCOUNT.receivable]: null,
  [SYSTEM_ACCOUNT.ownerDraw]: null,
  [SYSTEM_ACCOUNT.ownerCapital]: null,
  [SYSTEM_ACCOUNT.staffAdvances]: null,
  [SYSTEM_ACCOUNT.inventory]: null,
  [SYSTEM_ACCOUNT.partsOnOrder]: null,
  [SYSTEM_ACCOUNT.cogs]: null,
  [SYSTEM_ACCOUNT.payable]: null,
  [SYSTEM_ACCOUNT.gudangPayable]: null,
  [SYSTEM_ACCOUNT.purchaseReturns]: null,
  // Equipment wears down by its months of use, read on its own (books.ts): never from the ledger.
  [SYSTEM_ACCOUNT.equipment]: null,
  [SYSTEM_ACCOUNT.loanPayable]: null,
  [SYSTEM_ACCOUNT.bankFees]: 'bankFees',
  [SYSTEM_ACCOUNT.interest]: 'interest',
  [SYSTEM_ACCOUNT.incomeTax]: 'tax',
  [SYSTEM_ACCOUNT.openingBalance]: null,
  // Never posted to: a deposit payment's lines are on the deposit's and the sale's documents.
  [SYSTEM_ACCOUNT.customerDeposits]: null,
  // Moves an exchange's value between two sales: comes back to nothing.
  [SYSTEM_ACCOUNT.exchangedSale]: null,
} as const satisfies Record<SystemAccount, ProfitLine | null>;

/** The ledger accounts that are profit, each with its line. */
export const PROFIT_ACCOUNTS: ReadonlyMap<string, ProfitLine> = new Map(
  Object.entries(LINE_OF_ACCOUNT).flatMap(([account, line]) =>
    line === null ? [] : [[account, line as ProfitLine] as const],
  ),
);

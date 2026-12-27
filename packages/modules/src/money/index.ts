// The `money` module's platform-free public surface: the ledger other modules record money in.
export { createMoneyModule, type MoneyModule } from './manifest.js';
export * from './constants.js';
export { answersFor, type AnsweredCount } from './drawer-shift.js';
export { categoryList, STAFF_DUES_CATEGORY, type MoneyCategory } from './categories.js';
export {
  builtInCategoryName,
  entryKindName,
  keepsBooks,
  managesCategories,
  managesPaymentMethods,
  opensKas,
  recordsCosts,
  seesExpected,
} from './kas.js';
export {
  landedInMatchedSettlement,
  matchedAs,
  matchedOn,
  settlementWindows,
  standingSettlements,
} from './card-windows.js';
export type * from './schema.js';
export * from './documents.js';
export type * from './payouts.js';
export { postingsFor, reversalOf, type Posting } from './postings.js';
export { PROFIT_ACCOUNTS, PROFIT_LINES, type ProfitLine } from './profit.js';
export * from './books.js';
export {
  FEE_DAYS_BACK,
  FEE_KINDS,
  feeOn,
  feesToRecord,
  feeWindow,
  type FeeToRecord,
} from './bank-fees.js';
export { drawerTotal } from './rules.js';
export { claimOf, storeMoneyIn, type StatementReads } from './statement-claims.js';
export type { LateDevicesRead } from './late-devices.js';
export type {
  StatementElsewhere,
  StatementElsewhereOutcome,
  StatementServerRead,
} from './statement-elsewhere.js';
export {
  MONEY_REFUSALS,
  accountVisibleTo,
  cashOutApproved,
  centralStoreIds,
  countAfter,
  otherPaymentsOf,
  otherRefundsOf,
  countShrankUnsettled,
  documentBalance,
  documentPaidIn,
  documentTotal,
  drawerCashOutLimit,
  drawerOpenTo,
  overpaidByAccount,
  type OverpaymentEntry,
} from './rules.js';
export {
  chargeOp,
  paymentOp,
  refundOp,
  zPaymentInput,
  type PaymentDraft,
  type PaymentInput,
  type ReceivePaymentsInput,
  type RefundInput,
  type ReduceChargeInput,
} from './commands.js';
export {
  documentMoneyQuery,
  paidOnDocumentSql,
  reducedOnDocumentSql,
  paymentAccountsQuery,
  type CashCountRow,
  type CashDrawer,
  type DocumentMoney,
  type MoneyEntryRow,
  type OpenBalanceRow,
  type PaymentAccountRow,
} from './queries.js';
export {
  QRIS_FAILURES,
  QrisError,
  canSimulateQris,
  qrisFailure,
  type QrisFailure,
  type QrisPort,
} from './qris.js';
export {
  createDrawerChoice,
  memoryDrawerChoice,
  pickDrawer,
  type DrawerChoice,
  type DrawerChoiceStorage,
} from './drawer-choice.js';
export type { DrawerRow } from './queries.js';
export type { ReceiptReader, ReceiptReadOutcome } from './receipt-scan.js';
export { bankLedger } from './bank-ledger.js';
export type { CostPrefill, DocumentOpener, KasOpenTarget } from './kas.js';
export { registerMoneyCatalog, tm } from './i18n.js';
export { loanInstallments } from './loan-due.js';
export { recurringUntil } from './recurring.js';
export {
  FORECAST_DAYS,
  FORECAST_WEEKS_MAX,
  FORECAST_WEEKS_MIN,
  addDays,
  cashForecast,
  daysFrom,
  saidAtLeast,
  saidAtMost,
  suggestedSafe,
  type Forecast,
  type ForecastInput,
  type KnownOut,
  type PastDay,
  type Spend,
} from './forecast.js';
export type { SpendCheck } from './spend-check.js';
export { cashAdvice, type Advice, type AdviceFacts } from './advice.js';
export { LATE_DAYS_BACK } from './late.js';

// The `sales` module's platform-free public surface.
export {
  salesModule,
  SALES_PERMISSIONS,
  type SalesModule,
  type SalesModuleManifest,
} from './manifest.js';
export * from './constants.js';
export type * from './schema.js';
export { SALES_REFUSALS } from './rules.js';
export type { CartEmptiedPayload } from './operations.js';
export type { ArrivedLateSaleRow, CustomerTermsRow, PriceCategoryRow } from './queries.js';
export { priceCategoriesBasisOf } from './queries.js';
export { claimArrivedLate, returnArrivedLate } from './arrived-late.js';
export { soldTwice, soldTwiceCashiers } from './sold-twice.js';
export { counterOrderLines, takenOffOrder } from './counter-orders.js';
export { opensSale, opensSalesRecords } from './sale-access.js';
export { cartsLeft, parseSalesDraft, type CartDraft, type SalesDraft } from './cart-draft.js';
export { loadPrices, ownPrice, priceKey, rulePercent, sellPrice } from './pricing.js';
export { SALES_MODULE_ID } from './constants.js';
export { registerSalesCatalog } from './i18n.js';
export {
  isNik,
  nikDigits,
  readKtpLines,
  type KtpReader,
  type KtpReading,
  type KtpReadOutcome,
} from './ktp.js';
export type { OrderReader } from './order-match.js';
export { splitSalePayments } from './receipt.js';
export { refusedCart, REFUSED_SALE_NOT_REFILLED } from './refused-cart.js';
export { refusedDepositSubject, refusedSaleSubject } from './refused-subject.js';
export {
  displayOrderCode,
  normalizeOrderCode,
  orderCodeFor,
  orderLink,
  orderNonceFrom,
  ORDER_NONCE_BYTES,
} from './order-link.js';
export {
  linkOrderNumber,
  linkOrderWrite,
  quoteOfLink,
  readOrderPage,
  type LinkOrderWrite,
  type OrderPageLink,
} from './order-page.js';

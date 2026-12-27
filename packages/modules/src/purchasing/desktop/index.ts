// The purchasing module's React DOM pieces for the counter PC app (apps/desktop only).
export { registerPurchasingCatalog, tp } from '../i18n.js';
export {
  PurchasingRuntimeProvider,
  usePurchasingRuntime,
  type PurchasingRuntime,
} from '../runtime.js';
export { PURCHASING_PERMISSION, opensPurchasing } from '../constants.js';
export type { OrderFilter } from '../queries.js';
export type { BelanjaTab } from '../bills/bill-form.js';
export { ArrivalsPage, type ArrivalsPageProps } from './ArrivalsPage.js';
export { OrdersPage, type OrdersPageProps } from './OrdersPage.js';
export {
  BILL_RECORD_KIND,
  ORDER_RECORD_KIND,
  SUPPLIER_RECORD_KIND,
  billCardHit,
  billCardSources,
  purchasingSearchSources,
} from '../everywhere.js';
export { OrderDraftCard } from './OrderDraftCard.js';
export { OrderDialog, ReceiveDialog, SupplierDialog } from './dialogs.js';
export { PayDialog } from './payments.js';
export { SLOW_READING_MS } from '../receive-form.js';

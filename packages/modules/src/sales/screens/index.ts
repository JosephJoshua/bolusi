// The sales module's React Native surface: importable only from apps/mobile (screens split).
export { registerSalesCatalog, tsales } from '../i18n.js';
export { SALES_PERMISSION } from '../constants.js';
export { SalesRuntimeProvider, useSalesRuntime, type SalesRuntime } from '../runtime.js';
export { WarrantiesSurface, type WarrantiesSurfaceProps } from './Warranties.js';
export { CashRoundingSurface, type CashRoundingSurfaceProps } from './CashRounding.js';
export { PaketsSurface, type PaketsSurfaceProps } from './Pakets.js';
export { PriceCategoriesSurface, type PriceCategoriesSurfaceProps } from './PriceCategories.js';
export { ItemPrices, PriceStep, type ItemPricesProps, type PriceStepProps } from './ItemPrices.js';
export { SaleSurface, type SaleSurfaceProps } from './Sale.js';
export {
  managesCashRounding,
  managesPakets,
  managesPriceCategories,
  managesWarranties,
  opensSale,
  opensSalesRecords,
} from '../sale-access.js';
export { parseSalesDraft, type CartDraft, type SalesDraft } from '../cart-draft.js';
export type { SaleDraftKeeping, SellTo } from '../sale.js';
export type { ExchangeStart } from '../sale-exchange.js';
export type { SaleCustomerRow } from '../queries.js';
export { SALES_MODULE_ID } from '../constants.js';
export { CustomersSurface, type CustomersSurfaceProps } from './Customers.js';
export { receiptPrinter } from '../receipt-printer.js';
export { SalesHistorySurface, type SalesHistorySurfaceProps } from './SalesHistory.js';
export { QuotesSurface, type QuotesSurfaceProps } from './Quotes.js';
export type { QuoteDetail } from '../quotes.js';
export { ReceiptPrinterScreen, type ReceiptPrinterScreenProps } from './ReceiptPrinter.js';
export { useOrdersWaiting } from '../quote-list.js';
export { QUOTE_RECORD_KIND, saleCardHit, salesCardSources } from '../everywhere.js';
export { SalesPricesCard } from './PricesDraftCard.js';
export { sellCount, useWaitingOrders } from '../counter-order-flow.js';

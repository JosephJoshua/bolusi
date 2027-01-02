// The sales module's React DOM pieces for the counter PC app (apps/desktop only).
export { registerSalesCatalog, tsales } from '../i18n.js';
export { SalesRuntimeProvider, useSalesRuntime, type SalesRuntime } from '../runtime.js';
export { WarrantiesSettings, type WarrantiesSettingsProps } from './Warranties.js';
export { CashRoundingSettings, type CashRoundingSettingsProps } from './CashRounding.js';
export { PaketsSettings, type PaketsSettingsProps } from './Pakets.js';
export { PriceCategoriesSettings, type PriceCategoriesSettingsProps } from './PriceCategories.js';
export { SALES_PERMISSION } from '../constants.js';
export { SalePage, type SalePageProps } from './SalePage.js';
export {
  managesCashRounding,
  managesPakets,
  managesPriceCategories,
  managesWarranties,
  opensSale,
  opensSalesRecords,
} from '../sale-access.js';
export { parseSalesDraft, type SalesDraft } from '../cart-draft.js';
export type { SaleDraftKeeping, SellTo } from '../sale.js';
export type { ExchangeStart } from '../sale-exchange.js';
export { SALES_MODULE_ID } from '../constants.js';
export { CustomersPage, type CustomersPageProps } from './CustomersPage.js';
export type { PrinterKind } from '../paper-output.js';
export { ReceiptPrintSettings } from './ReceiptPrintSettings.js';
export { receiptPrinter } from '../receipt-printer.js';
export { SalesHistoryPage, type SalesHistoryPageProps } from './SalesHistoryPage.js';
export { QuotesPage, type QuotesPageProps } from './QuotesPage.js';
export type { QuoteDetail } from '../quotes.js';
export { useOrdersWaiting } from '../quote-list.js';
export { QUOTE_RECORD_KIND, saleCardHit, salesCardSources } from '../everywhere.js';
export { SalesPricesCard } from './PricesDraftCard.js';
export { sellCount, useWaitingOrders } from '../counter-order-flow.js';

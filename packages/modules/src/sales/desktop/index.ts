// The sales module's React DOM pieces for the counter PC app (apps/desktop only).
export { registerSalesCatalog, tsales } from '../i18n.js';
export { SalesRuntimeProvider, useSalesRuntime, type SalesRuntime } from '../runtime.js';
export { managesPriceCategories } from '../category-settings.js';
export { managesWarranties } from '../warranty-settings.js';
export { WarrantiesSettings, type WarrantiesSettingsProps } from './Warranties.js';
export { PriceCategoriesSettings, type PriceCategoriesSettingsProps } from './PriceCategories.js';
export { SALES_PERMISSION } from '../constants.js';
export { SalePage, type SalePageProps } from './SalePage.js';
export { opensSale, opensSalesRecords } from '../sale-access.js';
export { parseSalesDraft, type SalesDraft } from '../cart-draft.js';
export type { SaleDraftKeeping, SellTo } from '../sale.js';
export { SALES_MODULE_ID } from '../constants.js';
export { CustomersPage, type CustomersPageProps } from './CustomersPage.js';
export { ReceiptPrintSettings } from './ReceiptPrintSettings.js';
export { receiptPrinter } from '../receipt-printer.js';
export { SalesHistoryPage, type SalesHistoryPageProps } from './SalesHistoryPage.js';
export { salesSearchSources } from '../everywhere.js';

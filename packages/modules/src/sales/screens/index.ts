// The sales module's React Native surface: importable only from apps/mobile (screens split).
export { SALES_KEYS, registerSalesCatalog, tsales } from '../i18n.js';
export { SALES_PERMISSION } from '../constants.js';
export { SalesRuntimeProvider, useSalesRuntime, type SalesRuntime } from '../runtime.js';
export { managesPriceCategories } from '../category-settings.js';
export { managesWarranties } from '../warranty-settings.js';
export { WarrantiesSurface, type WarrantiesSurfaceProps } from './Warranties.js';
export { PriceCategoriesSurface, type PriceCategoriesSurfaceProps } from './PriceCategories.js';
export { ItemPrices, PriceStep, type ItemPricesProps, type PriceStepProps } from './ItemPrices.js';
export { SaleSurface, type SaleSurfaceProps } from './Sale.js';
export { opensSale, opensSalesRecords } from '../sale-access.js';
export { parseSalesDraft, type SalesDraft } from '../cart-draft.js';
export type { SaleDraftKeeping } from '../sale.js';
export { SALES_MODULE_ID } from '../constants.js';
export { CustomersSurface, type CustomersSurfaceProps } from './Customers.js';
export { receiptPrinter } from '../receipt-printer.js';
export { SalesHistorySurface, type SalesHistorySurfaceProps } from './SalesHistory.js';
export { ReceiptPrinterScreen, type ReceiptPrinterScreenProps } from './ReceiptPrinter.js';
export { salesSearchSources } from '../everywhere.js';

// Module-owned translations for `sales`, merged into the app's i18n instance like pay's.
// The key list is pinned to both shipped catalogs by apps/mobile/test/module-catalog-keys.test.ts.
import {
  moduleTranslator,
  registerModuleCatalog,
  type ModuleCatalogs,
} from '../screen-kit/i18n.js';

export const SALES_KEYS = [
  'sales.opType.priceCategoriesSet',
  'sales.opType.customerCategorySet',
  'sales.opType.customerBonLimitSet',
  'sales.opType.pricesSet',
  'sales.opType.storePricesSet',
  'sales.refusal.otherBusiness',
  'sales.refusal.sameName',
  'sales.refusal.listedTwice',
  'sales.refusal.customerNotFound',
  'sales.refusal.categoryNotFound',
  'sales.refusal.needsPhone',
  'sales.refusal.itemNotFound',
  'sales.refusal.otherStore',
  'sales.category.umum',
  'sales.amount.currency',
  'sales.settings.section',
  'sales.categories.title',
  'sales.categories.intro',
  'sales.categories.summary',
  'sales.categories.name',
  'sales.categories.namePlaceholder',
  'sales.categories.bon',
  'sales.categories.add',
  'sales.categories.remove',
  'sales.categories.removeNamed',
  'sales.categories.removeTitle',
  'sales.categories.removeMessage',
  'sales.categories.removeConfirm',
  'sales.categories.save',
  'sales.categories.saved',
  'sales.categories.nameRequired',
  'sales.categories.nameTaken',
  'sales.categories.bonTooHigh',
  'sales.categories.bonPlaceholder',
  'sales.prices.title',
  'sales.prices.notSet',
  'sales.prices.fromUmum',
  'sales.prices.storeOwn',
  'sales.prices.storeOverList',
  'sales.prices.storeNow',
  'sales.prices.belowCost',
  'sales.prices.editList',
  'sales.prices.editStore',
  'sales.prices.optionOwn',
  'sales.prices.editOption',
  'sales.prices.optionTitle',
  'sales.prices.optionLead',
  'sales.prices.listTitle',
  'sales.prices.listLead',
  'sales.prices.storeTitle',
  'sales.prices.storeLead',
  'sales.prices.forProduct',
  'sales.prices.forProductRest',
  'sales.prices.optionOwnOver',
  'sales.prices.optionOnly',
  'sales.prices.emptyMeans',
  'sales.prices.category',
  'sales.prices.price',
  'sales.prices.save',
  'sales.prices.saved',
  'sales.prices.discard',
  'sales.discard.title',
  'sales.discard.message',
  'sales.discard.confirm',
  'sales.discard.keep',
] as const;

export type SalesKey = (typeof SALES_KEYS)[number];

/** Translate a `sales.*` key (see `moduleTranslator`). */
export const tsales = moduleTranslator<SalesKey>();

/** Merge the sales catalog under the `sales` namespace. Idempotent (deep + overwrite). */
export function registerSalesCatalog(catalogs: ModuleCatalogs): void {
  registerModuleCatalog('sales', catalogs);
}

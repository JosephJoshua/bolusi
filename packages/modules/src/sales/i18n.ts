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
  'sales.refusal.otherBusiness',
  'sales.refusal.sameName',
  'sales.refusal.listedTwice',
  'sales.refusal.customerNotFound',
  'sales.refusal.categoryNotFound',
  'sales.refusal.needsPhone',
  'sales.category.umum',
] as const;

export type SalesKey = (typeof SALES_KEYS)[number];

/** Translate a `sales.*` key (see `moduleTranslator`). */
export const tsales = moduleTranslator<SalesKey>();

/** Merge the sales catalog under the `sales` namespace. Idempotent (deep + overwrite). */
export function registerSalesCatalog(catalogs: ModuleCatalogs): void {
  registerModuleCatalog('sales', catalogs);
}

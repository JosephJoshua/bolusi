// Module-owned translations for `sales`, merged into the app's i18n instance like pay's.
import {
  moduleTranslator,
  registerModuleCatalog,
  type CatalogKey,
  type ModuleCatalogs,
} from '../screen-kit/i18n.js';
import type catalog from './i18n/id.json';

/** Every `sales.*` label, read from the shipped catalog. */
export type SalesKey = CatalogKey<'sales', typeof catalog>;

/** Translate a `sales.*` key (see `moduleTranslator`). */
export const tsales = moduleTranslator<SalesKey>();

/** Merge the sales catalog under the `sales` namespace. Idempotent (deep + overwrite). */
export function registerSalesCatalog(catalogs: ModuleCatalogs): void {
  registerModuleCatalog('sales', catalogs);
}

// Module-owned translations for `inventory`, merged into the app's i18n instance like repair's.
import {
  moduleTranslator,
  registerModuleCatalog,
  type CatalogKey,
  type ModuleCatalogs,
} from '../screen-kit/i18n.js';
import type catalog from './i18n/id.json';

/** Every `inventory.*` label, read from the shipped catalog. */
export type InventoryKey = CatalogKey<'inventory', typeof catalog>;

/** Translate an `inventory.*` key (see `moduleTranslator`). */
export const ti = moduleTranslator<InventoryKey>();

/** Merge the inventory catalog under the `inventory` namespace. Idempotent (deep + overwrite). */
export function registerInventoryCatalog(catalogs: ModuleCatalogs): void {
  registerModuleCatalog('inventory', catalogs);
}

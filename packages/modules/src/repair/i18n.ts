// Module-owned translations for `repair`, merged into the app's i18n instance like notes'.
import {
  moduleTranslator,
  registerModuleCatalog,
  type CatalogKey,
  type ModuleCatalogs,
} from '../screen-kit/i18n.js';
import type catalog from './i18n/id.json';

/** Every `repair.*` label, read from the shipped catalog. */
export type RepairKey = CatalogKey<'repair', typeof catalog>;

/** Translate a `repair.*` key (see `moduleTranslator`). */
export const tn = moduleTranslator<RepairKey>();

/** Merge the repair catalog under the `repair` namespace. Idempotent (deep + overwrite). */
export function registerRepairCatalog(catalogs: ModuleCatalogs): void {
  registerModuleCatalog('repair', catalogs);
}

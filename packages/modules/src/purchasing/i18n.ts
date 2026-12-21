// Module-owned translations for `purchasing`, merged into the app's i18n instance like inventory's.
import {
  moduleTranslator,
  registerModuleCatalog,
  type CatalogKey,
  type ModuleCatalogs,
} from '../screen-kit/i18n.js';
import type catalog from './i18n/id.json';

/** Every `purchasing.*` label, read from the shipped catalog. */
export type PurchasingKey = CatalogKey<'purchasing', typeof catalog>;

/** Translate a `purchasing.*` key (see `moduleTranslator`). */
export const tp = moduleTranslator<PurchasingKey>();

/** Merge the purchasing catalog under the `purchasing` namespace. Idempotent (deep + overwrite). */
export function registerPurchasingCatalog(catalogs: ModuleCatalogs): void {
  registerModuleCatalog('purchasing', catalogs);
}

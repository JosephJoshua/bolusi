// Module-owned translations for `pay`, merged into the app's i18n instance like purchasing's.
import {
  moduleTranslator,
  registerModuleCatalog,
  type CatalogKey,
  type ModuleCatalogs,
} from '../screen-kit/i18n.js';
import type catalog from './i18n/id.json';

/** Every `pay.*` label, read from the shipped catalog. */
export type PayKey = CatalogKey<'pay', typeof catalog>;

/** Translate a `pay.*` key (see `moduleTranslator`). */
export const tpay = moduleTranslator<PayKey>();

/** Merge the pay catalog under the `pay` namespace. Idempotent (deep + overwrite). */
export function registerPayCatalog(catalogs: ModuleCatalogs): void {
  registerModuleCatalog('pay', catalogs);
}

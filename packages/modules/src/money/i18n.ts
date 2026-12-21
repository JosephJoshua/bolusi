// Module-owned translations for `money`, merged into the app's i18n instance like repair's.
import {
  moduleTranslator,
  registerModuleCatalog,
  type CatalogKey,
  type ModuleCatalogs,
} from '../screen-kit/i18n.js';
import type catalog from './i18n/id.json';

/** Every `money.*` label, read from the shipped catalog. */
export type MoneyKey = CatalogKey<'money', typeof catalog>;

/** Translate a `money.*` key (see `moduleTranslator`). */
export const tm = moduleTranslator<MoneyKey>();

/** Merge the money catalog under the `money` namespace. Idempotent (deep + overwrite). */
export function registerMoneyCatalog(catalogs: ModuleCatalogs): void {
  registerModuleCatalog('money', catalogs);
}

// Module-owned translations for `approvals`, merged into the app's i18n instance like money's.
import {
  moduleTranslator,
  registerModuleCatalog,
  type CatalogKey,
  type ModuleCatalogs,
} from '../screen-kit/i18n.js';
import type catalog from './i18n/id.json';

/** Every `approvals.*` label, read from the shipped catalog. */
export type ApprovalsKey = CatalogKey<'approvals', typeof catalog>;

/** Translate an `approvals.*` key (see `moduleTranslator`). */
export const ta = moduleTranslator<ApprovalsKey>();

/** Merge the approvals catalog under the `approvals` namespace. Idempotent (deep + overwrite). */
export function registerApprovalsCatalog(catalogs: ModuleCatalogs): void {
  registerModuleCatalog('approvals', catalogs);
}

/** A kind's copy key: `repair.discount` reads as `approvals.kind.repairDiscount`. */
export function approvalKindKey(kind: string): ApprovalsKey {
  const [module = '', decision = ''] = kind.split('.');
  return `approvals.kind.${module}${decision.charAt(0).toUpperCase()}${decision.slice(1)}` as ApprovalsKey;
}

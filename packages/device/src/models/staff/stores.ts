// "Toko & Gudang", the main owner's list of the business's stores, shared by the phone and the PC:
// what each kind of store is called and does, the order they show in, and what is wrong with a
// name. The server decides every change (apps/server routes/tenant.ts). NODE-SAFE.
import type { BusinessStores, StaffAdminFailure, StoreName } from '@bolusi/core';
import { t } from '@bolusi/i18n';
import { STORE_NAME_MAX, type StoreKind } from '@bolusi/schemas';

/** The kinds a new store may be, in the order the form offers them. */
export const STORE_KINDS: readonly StoreKind[] = ['store', 'warehouse', 'warehouse_only'];

const KIND_LABEL = {
  store: 'auth.stores.kind.store',
  warehouse: 'auth.stores.kind.warehouse',
  warehouse_only: 'auth.stores.kind.warehouseOnly',
} as const satisfies Record<StoreKind, string>;

const KIND_HINT = {
  store: 'auth.stores.kindHint.store',
  warehouse: 'auth.stores.kindHint.warehouse',
  warehouse_only: 'auth.stores.kindHint.warehouseOnly',
} as const satisfies Record<StoreKind, string>;

export function storeKindOf(store: StoreName): StoreKind {
  return store.kind ?? 'store';
}

export function storeKindLabel(kind: StoreKind): string {
  return t(KIND_LABEL[kind]);
}

export function storeKindHint(kind: StoreKind): string {
  return t(KIND_HINT[kind]);
}

/** The button that adds a place of this kind, and the one that closes it: a Gudang is no "toko". */
export function storeAddLabel(kind: StoreKind): string {
  return t(kind === 'store' ? 'auth.stores.create' : 'auth.stores.createWarehouse');
}

export function storeCloseLabel(kind: StoreKind): string {
  return t(kind === 'store' ? 'auth.stores.closing.open' : 'auth.stores.closing.openWarehouse');
}

/** What a store's line says beside its name: its kind, that it has closed, that this device is there. */
export function storeLine(store: StoreName, homeStoreId: string | null): string {
  return [
    storeKindLabel(storeKindOf(store)),
    ...(store.closed === true ? [t('auth.stores.closed')] : []),
    ...(store.id === homeStoreId ? [t('auth.stores.here')] : []),
  ].join(' · ');
}

/** Shops first, then the Gudangs, each by name, closed ones last; the device's own store is marked, not moved. */
export function storesInOrder(business: BusinessStores): readonly StoreName[] {
  const rank = (store: StoreName): number => STORE_KINDS.indexOf(storeKindOf(store));
  return [...business.stores].sort(
    (a, b) =>
      Number(a.closed === true) - Number(b.closed === true) ||
      rank(a) - rank(b) ||
      a.name.localeCompare(b.name, 'id'),
  );
}

export type StoreNameProblem = 'missing' | 'tooLong' | 'taken';

/** What is wrong with a store name, or null: compared without case, as the server compares it. */
export function storeNameProblem(
  name: string,
  stores: readonly StoreName[],
  editingId: string | null,
): StoreNameProblem | null {
  const trimmed = name.trim();
  if (trimmed === '') return 'missing';
  if (trimmed.length > STORE_NAME_MAX) return 'tooLong';
  const folded = trimmed.toLowerCase();
  const taken = stores.some(
    (store) => store.id !== editingId && store.name.toLowerCase() === folded,
  );
  return taken ? 'taken' : null;
}

const NAME_PROBLEM_KEY = {
  missing: 'auth.stores.problem.missing',
  tooLong: 'auth.stores.problem.tooLong',
  taken: 'auth.stores.problem.taken',
} as const satisfies Record<StoreNameProblem, string>;

export function storeNameProblemText(problem: StoreNameProblem): string {
  return t(NAME_PROBLEM_KEY[problem], { max: STORE_NAME_MAX });
}

const FAILURE_KEY = {
  offline: 'auth.stores.failure.offline',
  denied: 'auth.stores.failure.denied',
  lastOwner: 'auth.stores.failure.unexpected',
  rateLimited: 'auth.stores.failure.rateLimited',
  needsApprovalPin: 'auth.stores.failure.needsApprovalPin',
  unexpected: 'auth.stores.failure.unexpected',
} as const satisfies Record<StaffAdminFailure, string>;

export function storeFailureText(failure: StaffAdminFailure): string {
  return t(FAILURE_KEY[failure]);
}

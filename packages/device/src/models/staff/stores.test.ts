import { expect, test } from 'vitest';

import { storeNameProblem, storesInOrder } from './stores.js';

const STORES = [
  { id: 's-3', name: 'Gudang Jakarta', kind: 'warehouse' as const },
  { id: 's-2', name: 'Toko Sorong', kind: 'store' as const },
  { id: 's-1', name: 'Toko Abepura' },
  { id: 's-4', name: 'Gudang Surabaya', kind: 'warehouse_only' as const },
];

test('shops come first, then Gudangs, each by name; a store an older server sent is a shop', () => {
  expect(storesInOrder({ homeStoreId: 's-2', stores: STORES }).map((s) => s.id)).toStrictEqual([
    's-1',
    's-2',
    's-3',
    's-4',
  ]);
});

test('a store name is needed, short enough, and not another store’s whatever the case', () => {
  expect(storeNameProblem('   ', STORES, null)).toBe('missing');
  expect(storeNameProblem('x'.repeat(61), STORES, null)).toBe('tooLong');
  expect(storeNameProblem(' toko SORONG ', STORES, null)).toBe('taken');
  expect(storeNameProblem('TOKO SORONG', STORES, 's-2')).toBeNull();
  expect(storeNameProblem('Toko Waena', STORES, null)).toBeNull();
});

import { expect, test } from 'vitest';

import { closingSteps } from './store-closing.js';
import { storeLine, storeNameProblem, storesInOrder } from './stores.js';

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

test('a store that has closed comes last and its line says so', () => {
  const stores = [{ ...STORES[2]!, closed: true }, STORES[0]!, STORES[1]!];
  expect(storesInOrder({ homeStoreId: null, stores }).map((s) => s.id)).toStrictEqual([
    's-2',
    's-3',
    's-1',
  ]);
  expect(storeLine(stores[0]!, 's-2')).toBe('Toko · Ditutup');
  expect(storeLine(STORES[1]!, 's-2')).toBe('Toko · Perangkat ini');
});

const EMPTY = {
  lastOpen: false,
  neverUsed: false,
  devices: 0,
  servisan: 0,
  bookings: 0,
  items: 0,
  transfers: 0,
  cash: 0,
  deposits: 0,
  refunds: 0,
  opnames: 0,
  approvals: 0,
  held: 0,
  orders: 0,
  returns: 0,
};

test('what to finish before a store closes, its devices last, and nothing once it is empty', () => {
  expect(closingSteps(EMPTY)).toStrictEqual([]);
  const steps = closingSteps({ ...EMPTY, devices: 2, servisan: 3, items: 12, cash: 350_000 });
  expect(steps.map((step) => step.title)).toStrictEqual([
    '3 HP pelanggan masih di toko',
    '12 jenis barang masih ada stok',
    'Uang di laci Rp\u00a0350.000',
    '2 perangkat',
  ]);
  // The only open store: nothing else is worth doing first.
  expect(
    closingSteps({ ...EMPTY, lastOpen: true, servisan: 3 }).map((step) => step.key),
  ).toStrictEqual(['lastOpen']);
});

test('a store name is needed, short enough, and not another store’s whatever the case', () => {
  expect(storeNameProblem('   ', STORES, null)).toBe('missing');
  expect(storeNameProblem('x'.repeat(61), STORES, null)).toBe('tooLong');
  expect(storeNameProblem(' toko SORONG ', STORES, null)).toBe('taken');
  expect(storeNameProblem('TOKO SORONG', STORES, 's-2')).toBeNull();
  expect(storeNameProblem('Toko Waena', STORES, null)).toBeNull();
});

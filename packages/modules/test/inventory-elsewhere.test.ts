// Stok di toko lain: the stores that hold a part, most first, a Gudang first among equals, and
// none of the stores that hold nothing.
import { expect, test } from 'vitest';

import { otherStoresStock } from '../src/inventory/elsewhere.js';

test('lists the stores holding the part, most first, a Gudang before a store holding as many', () => {
  const res = {
    stores: [
      {
        id: 'a',
        name: 'Toko A',
        kind: 'store',
        items: [{ itemId: 'p', onHand: 2, asked: 0, idle: false }],
      },
      {
        id: 'g',
        name: 'Gudang',
        kind: 'warehouse_only',
        items: [{ itemId: 'p', onHand: 2, asked: 0, idle: false }],
      },
      {
        id: 'b',
        name: 'Toko B',
        kind: 'store',
        items: [{ itemId: 'p', onHand: 5, asked: 0, idle: false }],
      },
      {
        id: 'c',
        name: 'Toko C',
        kind: 'store',
        items: [{ itemId: 'p', onHand: 0, asked: 0, idle: false }],
      },
      {
        id: 'd',
        name: 'Toko D',
        kind: 'store',
        items: [{ itemId: 'p', onHand: -1, asked: 0, idle: false }],
      },
    ],
  };
  expect(otherStoresStock(res, 'p').map((store) => [store.storeId, store.onHand])).toEqual([
    ['b', 5],
    ['g', 2],
    ['a', 2],
  ]);
  expect(otherStoresStock(res, 'p')[1]?.warehouse).toBe(true);
});

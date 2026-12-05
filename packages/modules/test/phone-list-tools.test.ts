import { describe, expect, test } from 'vitest';

import { listInput, NO_FILTER, phoneFilterCount } from '../src/inventory/list-filter.js';
import { pickedCount } from '../src/screen-kit/table-view.js';

describe('the phone list tools', () => {
  test('the filter button counts each picked choice, and an order other than the list’s own', () => {
    expect(pickedCount({})).toBe(0);
    expect(pickedCount({ kinds: ['a', 'b'], methods: [] })).toBe(2);
    expect(pickedCount({ kinds: ['a'] }, true)).toBe(2);
  });

  test('Barang counts its category and a changed order with its other filters', () => {
    expect(phoneFilterCount(NO_FILTER)).toBe(0);
    expect(phoneFilterCount({ ...NO_FILTER, sort: 'name.asc' })).toBe(0);
    expect(phoneFilterCount({ ...NO_FILTER, categoryId: 'c1', sort: 'stock.asc' })).toBe(2);
    expect(phoneFilterCount({ ...NO_FILTER, stock: 'outOfStock', tags: ['Laris'] })).toBe(2);
  });

  test('only a picked order reaches the query, so the PC’s count query never gets one', () => {
    const window = { offset: 0, limit: 50 };
    expect(listInput(NO_FILTER, '', window, 0)).not.toHaveProperty('sort');
    expect(listInput({ ...NO_FILTER, sort: 'stock.desc' }, '', window, 0).sort).toBe('stock.desc');
  });
});

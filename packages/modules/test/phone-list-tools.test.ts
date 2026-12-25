import { describe, expect, test } from 'vitest';

import { listInput, NO_FILTER, phoneFilterCount } from '../src/inventory/list-filter.js';
import { transferStagesOf } from '../src/inventory/constants.js';
import { ORDER_STAGES, orderStagesOf } from '../src/purchasing/constants.js';
import { pickedDayBounds } from '../src/screen-kit/days.js';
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

  test('quick day choices narrow to the widest one picked, and none narrows nothing', () => {
    // 10:00 in Jayapura on 25 December 2026, a day that starts at 15:00 UTC the day before.
    const now = Date.UTC(2026, 11, 25, 1);
    const from = Date.UTC(2026, 11, 24, 15);
    const day = 24 * 60 * 60 * 1000;
    expect(pickedDayBounds(undefined, now)).toEqual({});
    expect(pickedDayBounds(['today'], now)).toEqual({ from, before: from + day });
    expect(pickedDayBounds(['today', 'last7'], now)).toEqual({
      from: from - 6 * day,
      before: from + day,
    });
  });

  test('each list offers only the stages it can hold', () => {
    expect(orderStagesOf('open')).toEqual(['draft', 'ordered', 'partial']);
    expect([...orderStagesOf('open'), ...orderStagesOf('done')]).toEqual([...ORDER_STAGES]);
    expect(transferStagesOf('open')).not.toContain('done');
    expect(transferStagesOf('all')).toContain('done');
  });
});

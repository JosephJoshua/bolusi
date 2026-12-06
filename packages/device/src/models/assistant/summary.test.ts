// The evening summary in words: what stood out first, each figure beside its usual day.
import { expect, test } from 'vitest';

import { summaryView } from './summary.js';

const STORE = '00000000-0000-4000-8000-000000000001';

test('a figure that stood out leads, said against its top; the rest against their middle', () => {
  const view = summaryView({
    day: '2026-12-06',
    stores: [
      {
        id: STORE,
        name: 'Sorong Kota',
        figures: [
          {
            measure: 'repair.received',
            unit: 'count',
            value: 12,
            usual: { median: 11, low: 3, high: 20 },
            stands: null,
          },
          {
            measure: 'money.refunds',
            unit: 'rupiah',
            value: 750_000,
            usual: { median: 0, low: 0, high: 300_000 },
            stands: 'high',
          },
          { measure: 'money.costs', unit: 'rupiah', value: 0, usual: null, stands: null },
          {
            measure: 'repair.cancelled',
            unit: 'count',
            value: 0,
            usual: { median: 0, low: 0, high: 3 },
            stands: null,
          },
        ],
        checks: [
          { measure: 'repair.late', value: 2 },
          { measure: 'inventory.low', value: 0 },
        ],
      },
    ],
  });
  expect(view.looks).toStrictEqual([
    {
      key: `${STORE}:money.refunds`,
      store: 'Sorong Kota',
      where: '\u00a0·\u00a0Sorong Kota',
      text: 'Pengembalian dana Rp\u00a0750.000',
      usual: 'biasanya paling banyak Rp 300.000',
    },
    {
      key: `${STORE}:repair.late`,
      store: 'Sorong Kota',
      where: '\u00a0·\u00a0Sorong Kota',
      text: '2 servisan terlambat',
      usual: null,
    },
  ]);
  const rows = view.stores[0]!.rows;
  expect(rows.map((row) => row.usual)).toStrictEqual([
    'biasanya sekitar 11',
    'biasanya paling banyak Rp 300.000',
    // A new store has no usual day yet.
    null,
    'biasanya tidak ada',
  ]);
});

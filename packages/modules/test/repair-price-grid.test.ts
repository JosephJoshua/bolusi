// The price list as the counter reads it on the PC: one type at a time, grades side by side.
import { describe, expect, test } from 'vitest';

import { linesByType, priceGrid } from '../src/repair/price-grid.js';
import type { PriceRow } from '../src/repair/price-rows.js';

const row = (
  id: string,
  repairType: string,
  grade: string | null,
  models: string[],
  amount: number,
): PriceRow => ({
  id,
  repairType,
  grade,
  models: models.map((model) => ({ brand: 'Samsung', model })),
  listAmount: amount,
  storeAmount: null,
  amount,
  updatedAt: 0,
});

describe('the price grid', () => {
  const rows = [
    row('a12-kw', 'screen', 'kw', ['Galaxy A12', 'Galaxy M12'], 275_000),
    row('a14', 'screen', 'original', ['Galaxy A14'], 520_000),
    // The same phones in another order and case meet the KW row on one line.
    row('a12-ori', 'screen', 'original', ['galaxy m12', 'Galaxy A12'], 450_000),
    row('a04', 'screen', null, ['Galaxy A04'], 380_000),
    row('bat', 'battery', null, ['Galaxy A12'], 225_000),
  ];

  test("one line per set of phones, each grade in the business's order, any grade last", () => {
    const grid = priceGrid(rows, 'screen', ['original', 'oem', 'kw']);
    expect(grid.grades).toEqual(['original', 'kw', null]);
    expect(
      grid.lines.map((line) => [
        line.models.map((m) => m.model).join(', '),
        grid.grades.map((grade) => line.prices.get(grade)?.amount ?? null),
      ]),
    ).toEqual([
      ['Galaxy A12, Galaxy M12', [450_000, 275_000, null]],
      ['Galaxy A14', [520_000, null, null]],
      ['Galaxy A04', [null, null, 380_000]],
    ]);
  });

  test('a type counts its lines, not its rows', () => {
    expect([...linesByType(rows)]).toEqual([
      ['screen', 3],
      ['battery', 1],
    ]);
    expect(priceGrid(rows, 'camera', [])).toEqual({ grades: [], lines: [] });
  });
});

// A handwritten price list read from a photo becomes rows of the price sheet: the business's own
// repair types and grades where the words clearly are one, the paper's words where they are not.
import type { PriceListLine, ReadPriceListRes } from '@bolusi/schemas';
import { DEFAULT_SYNONYMS } from '@bolusi/core';
import { initI18n } from '@bolusi/i18n';
import { beforeAll, describe, expect, test } from 'vitest';

import { nameFromWritten, phoneFromWritten, priceReadRows } from '../src/repair/price-read.js';

beforeAll(() => {
  initI18n({ locale: 'id' });
});

const TYPES = [
  { id: 'lcd', label: 'Ganti LCD' },
  { id: 'battery', label: 'Ganti baterai' },
  { id: 'port', label: 'Ganti konektor cas' },
];
const GRADES = [
  { id: 'ori', label: 'Original' },
  { id: 'kw', label: 'KW' },
];

const line = (over: Partial<PriceListLine>): PriceListLine => ({
  repair: 'LCD',
  phones: 'iPhone 11',
  grade: null,
  priceRp: 450_000,
  priceText: '450',
  sure: true,
  top: null,
  ...over,
});

const page = (lines: PriceListLine[], priceChecks = lines.map(() => true)): ReadPriceListRes => ({
  reading: { lines },
  priceChecks,
});

describe('a price list read from a photo', () => {
  test('written words become the business’s own names when they clearly are one', () => {
    expect(nameFromWritten(TYPES, 'ganti lcd')?.id).toBe('lcd');
    expect(nameFromWritten(TYPES, 'LCD')?.id).toBe('lcd');
    expect(nameFromWritten(TYPES, 'konektor cas')?.id).toBe('port');
    expect(nameFromWritten(GRADES, 'kw')?.id).toBe('kw');
    // "Ganti" alone is every repair: no match, so the person picks.
    expect(nameFromWritten(TYPES, 'ganti')).toBeNull();
    expect(nameFromWritten(TYPES, 'speaker')).toBeNull();
    expect(nameFromWritten(TYPES, '  ')).toBeNull();
  });

  test('the shop’s own words for a repair are counted', () => {
    const types = [
      { id: 'screen', label: 'Ganti layar' },
      { id: 'battery', label: 'Ganti baterai' },
      { id: 'chargingPort', label: 'Ganti konektor cas' },
    ];
    expect(nameFromWritten(types, 'LCD')).toBeNull();
    expect(nameFromWritten(types, 'LCD', DEFAULT_SYNONYMS)?.id).toBe('screen');
    expect(nameFromWritten(types, 'batre', DEFAULT_SYNONYMS)?.id).toBe('battery');
    expect(nameFromWritten(types, 'port cas', DEFAULT_SYNONYMS)?.id).toBe('chargingPort');
    expect(nameFromWritten(GRADES, 'ori', DEFAULT_SYNONYMS)?.id).toBe('ori');
  });

  test('a written phone is the catalog’s only when one model alone fits it', () => {
    const a12 = { brand: 'Samsung', model: 'Galaxy A12' };
    const a12s = { brand: 'Samsung', model: 'Galaxy A12s' };
    const oppo = { brand: 'Oppo', model: 'A12' };
    expect(phoneFromWritten([a12s, a12], 'a12')).toBe(a12);
    expect(phoneFromWritten([a12, a12s], 'Samsung Galaxy A12s')).toBe(a12s);
    // The paper's own spelling of one model wins over another that only ends in it.
    expect(phoneFromWritten([a12, oppo], 'A12')).toBe(oppo);
    // Two brands' models end in it and neither is spelled so: the person picks.
    expect(phoneFromWritten([a12, { brand: 'Oppo', model: 'Reno A12' }], 'A12')).toBeNull();
    expect(phoneFromWritten([a12], 'ip 11')).toBeNull();
    expect(phoneFromWritten([a12], '2')).toBeNull();
  });

  test('each line is a sheet row, in the paper’s order across pages', () => {
    const rows = priceReadRows(
      [
        page([line({}), line({ repair: 'ganti batre', phones: 'A12, A02s', priceRp: 150_000 })]),
        page([line({ repair: 'speaker', grade: 'kw', priceRp: 1_200_000, priceText: '1,2jt' })]),
      ],
      TYPES,
      GRADES,
    );
    expect(rows.map((row) => row.cells)).toEqual([
      { type: 'Ganti LCD', models: 'iPhone 11', grade: '', amount: '450.000' },
      { type: 'Ganti baterai', models: 'A12, A02s', grade: '', amount: '150.000' },
      // No such repair type: kept as written, for the sheet to mark.
      { type: 'speaker', models: 'iPhone 11', grade: 'KW', amount: '1.200.000' },
    ]);
    expect(rows.map((row) => row.doubt)).toEqual([null, null, null]);
    expect(rows[2]!.priceText).toBe('1,2jt');
  });

  test('a line read unclearly or with a price no shop writes is marked; an empty one is dropped', () => {
    const rows = priceReadRows(
      [
        page(
          [
            line({ sure: false }),
            line({ priceRp: 450, priceText: '450' }),
            line({ priceRp: null, priceText: '' }),
            line({ repair: '', phones: '', priceRp: null, priceText: '' }),
          ],
          [true, false, false, false],
        ),
      ],
      TYPES,
      GRADES,
    );
    // A row in doubt carries no price: the person types it from the paper.
    expect(rows.map((row) => row.readAmount)).toEqual([450_000, 450, null]);
    expect(rows.map((row) => [row.cells.amount, row.doubt])).toEqual([
      ['', 'unclear'],
      ['', 'price'],
      ['', 'price'],
    ]);
  });
});

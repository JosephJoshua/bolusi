// The price-list reply's shape is enforced, and a price no shop would write is marked.
import { describe, expect, test } from 'vitest';

import { checkPriceList, parsePriceList } from './price-list.js';

const line = (priceRp: number | null, priceText = '450') => ({
  repair: 'LCD',
  phones: 'iPhone 11',
  grade: null,
  priceRp,
  priceText,
  sure: true,
  top: 200,
});

describe('a price-list reply', () => {
  test('that is no reading is refused; an odd line is marked, the rest kept', () => {
    expect(() => parsePriceList('not json')).toThrow('not JSON');
    const read = (legible: string) =>
      parsePriceList(
        JSON.stringify({
          legible,
          lines: [line(450_000.5), { ...line(450_000), grade: 'g'.repeat(300) }, null],
        }),
      ).lines.map((one) => [one.priceRp, one.sure]);
    expect(read('clear')).toEqual([
      [null, false],
      [450_000, true],
    ]);
    expect(read('poor')).toEqual([
      [null, false],
      [450_000, false],
    ]);
  });

  test('a price missing, with its thousands dropped, or not in whole hundreds is marked', () => {
    const reading = parsePriceList(
      JSON.stringify({
        lines: [
          line(450_000),
          line(450),
          line(null, ''),
          line(75_050, '75.050'),
          line(1_200_000, '1,2jt'),
        ],
      }),
    );
    expect(checkPriceList(reading)).toEqual({
      reading,
      priceChecks: [true, false, false, false, true],
    });
  });

  test('a price whose digits are not those copied beside it is marked', () => {
    const lines = [
      line(460_000, '450'),
      line(1_200_000, '1.200'),
      line(75_000, 'Rp 75.000,-'),
      line(350_000, '350/400'),
      line(90_000, ''),
    ];
    expect(checkPriceList({ lines }).priceChecks).toEqual([false, true, true, false, true]);
  });
});

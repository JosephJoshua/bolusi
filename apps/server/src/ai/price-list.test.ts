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
  test('that is not JSON or not the shape is refused with the reason, for the model to retry', () => {
    expect(() => parsePriceList('not json')).toThrow('not JSON');
    expect(() => parsePriceList(JSON.stringify({ lines: [line(450_000.5)] }))).toThrow(
      'lines.0.priceRp',
    );
    expect(() => parsePriceList(JSON.stringify({ lines: [{ ...line(1), extra: true }] }))).toThrow(
      'lines.0',
    );
  });

  test('a price missing, with its thousands dropped, or not in whole hundreds is marked', () => {
    const reading = parsePriceList(
      JSON.stringify({
        lines: [line(450_000), line(450), line(null, ''), line(75_050, '75.050'), line(1_200_000)],
      }),
    );
    expect(checkPriceList(reading)).toEqual({
      reading,
      priceChecks: [true, false, false, false, true],
    });
  });
});

import { describe, expect, test } from 'vitest';

import { returnAmount } from '../src/sales/returns.js';

const sale = {
  // A glass and a softcase sold as a Paket and one more glass: Rp 90.000 less Rp 6.800, rounded.
  total: 83_000,
  lines: [
    { itemId: 'glass', qty: 2, unitPrice: 25_000 },
    { itemId: 'case', qty: 1, unitPrice: 40_000 },
  ],
};

describe('returnAmount', () => {
  test('a piece comes back at its share to the nearest cash step', () => {
    // Rp 36.889 exactly; the drawer gives back Rp 37.000.
    expect(returnAmount(sale, new Map(), [{ itemId: 'case', qty: 1 }], 500)).toBe(37_000);
    expect(returnAmount(sale, new Map(), [{ itemId: 'case', qty: 1 }], 100)).toBe(36_900);
  });

  test('the last pieces back take exactly what is left of the total', () => {
    const before = new Map([['case', 1]]);
    expect(
      returnAmount(sale, before, [{ itemId: 'glass', qty: 2 }], 500) +
        returnAmount(sale, new Map(), [{ itemId: 'case', qty: 1 }], 500),
    ).toBe(83_000);
  });

  test('never more than the total, even when the total is not on the step', () => {
    const odd = { total: 1_150, lines: [{ itemId: 'a', qty: 100, unitPrice: 12 }] };
    expect(returnAmount(odd, new Map(), [{ itemId: 'a', qty: 99 }], 1_000)).toBe(1_000);
    expect(returnAmount(odd, new Map([['a', 99]]), [{ itemId: 'a', qty: 1 }], 1_000)).toBe(150);
  });
});

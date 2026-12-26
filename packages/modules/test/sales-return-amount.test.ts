import { describe, expect, test } from 'vitest';

import {
  keptPieces,
  paketsBroken,
  returnAmount,
  swapSaving,
  swapsOf,
  type LinkedSale,
} from '../src/sales/returns.js';

const sale = {
  // Two glasses and a softcase: Rp 90.000 less Rp 6.800 off, rounded.
  total: 83_000,
  left: 83_000,
  lines: [
    { itemId: 'glass', qty: 2, unitPrice: 25_000 },
    { itemId: 'case', qty: 1, unitPrice: 40_000 },
  ],
};

describe('returnAmount', () => {
  test('a piece comes back at its share to the nearest cash step', () => {
    // Rp 36.889 exactly; the drawer gives back Rp 37.000.
    expect(returnAmount(sale, new Map(), [{ itemId: 'case', qty: 1 }], 500, 0)).toBe(37_000);
    expect(returnAmount(sale, new Map(), [{ itemId: 'case', qty: 1 }], 100, 0)).toBe(36_900);
  });

  test('the last pieces back take exactly what is left of the total', () => {
    const before = new Map([['case', 1]]);
    expect(
      returnAmount(sale, before, [{ itemId: 'glass', qty: 2 }], 500, 37_000) +
        returnAmount(sale, new Map(), [{ itemId: 'case', qty: 1 }], 500, 0),
    ).toBe(83_000);
  });

  test('the step changing between returns still gives back the whole total', () => {
    // The case came back at Rp 100 steps; the store moved to Rp 1.000 before the glasses came back.
    const first = returnAmount(sale, new Map(), [{ itemId: 'case', qty: 1 }], 100, 0);
    const last = returnAmount(
      sale,
      new Map([['case', 1]]),
      [{ itemId: 'glass', qty: 2 }],
      1_000,
      first,
    );
    expect(first + last).toBe(83_000);
  });

  test('never more than the total, even when the total is not on the step', () => {
    const odd = { total: 1_150, left: 1_150, lines: [{ itemId: 'a', qty: 100, unitPrice: 12 }] };
    expect(returnAmount(odd, new Map(), [{ itemId: 'a', qty: 99 }], 1_000, 0)).toBe(1_000);
    expect(returnAmount(odd, new Map([['a', 99]]), [{ itemId: 'a', qty: 1 }], 1_000, 1_000)).toBe(
      150,
    );
  });

  test('never more than is still billed: what an owner took off is not given back again', () => {
    // Rp 50.000 of the Rp 83.000 was already handed back.
    const lowered = { ...sale, left: 33_000 };
    expect(returnAmount(lowered, new Map(), [{ itemId: 'case', qty: 1 }], 500, 0)).toBe(33_000);
    const nothingLeft = { ...sale, left: 0 };
    expect(returnAmount(nothingLeft, new Map(), [{ itemId: 'case', qty: 1 }], 500, 0)).toBe(0);
  });

  describe('with a Paket', () => {
    // A glass and a softcase as a Paket at Rp 60.000 (saves Rp 5.000), and one more glass.
    const paketSale = {
      total: 85_000,
      left: 85_000,
      lines: [
        { itemId: 'glass', qty: 2, unitPrice: 25_000 },
        { itemId: 'case', qty: 1, unitPrice: 40_000 },
      ],
      pakets: [
        {
          count: 1,
          saving: 5_000,
          items: [
            { itemId: 'glass', qty: 1 },
            { itemId: 'case', qty: 1 },
          ],
        },
      ],
    };

    test('a piece outside the Paket comes back at its own price', () => {
      expect(returnAmount(paketSale, new Map(), [{ itemId: 'glass', qty: 1 }], 1, 0)).toBe(25_000);
    });

    test('breaking the Paket takes its saving back from the refund', () => {
      // Kept: two glasses at their price, Rp 50.000; paid Rp 85.000.
      expect(returnAmount(paketSale, new Map(), [{ itemId: 'case', qty: 1 }], 1, 0)).toBe(35_000);
    });

    test('returns one by one give back exactly what was paid', () => {
      const first = returnAmount(paketSale, new Map(), [{ itemId: 'glass', qty: 1 }], 1, 0);
      const second = returnAmount(
        paketSale,
        new Map([['glass', 1]]),
        [{ itemId: 'case', qty: 1 }],
        1,
        first,
      );
      const third = returnAmount(
        paketSale,
        new Map([
          ['glass', 1],
          ['case', 1],
        ]),
        [{ itemId: 'glass', qty: 1 }],
        1,
        first + second,
      );
      expect([first, second, third]).toEqual([25_000, 35_000, 25_000]);
    });

    test('keeping the dear piece of a Paket gives nothing back, never a charge', () => {
      // Rp 190.000 and Rp 10.000 as a Paket at Rp 150.000.
      const bundle = {
        total: 150_000,
        left: 150_000,
        lines: [
          { itemId: 'lcd', qty: 1, unitPrice: 190_000 },
          { itemId: 'glass', qty: 1, unitPrice: 10_000 },
        ],
        pakets: [
          {
            count: 1,
            saving: 50_000,
            items: [
              { itemId: 'lcd', qty: 1 },
              { itemId: 'glass', qty: 1 },
            ],
          },
        ],
      };
      expect(returnAmount(bundle, new Map(), [{ itemId: 'glass', qty: 1 }], 1, 0)).toBe(0);
      expect(returnAmount(bundle, new Map([['glass', 1]]), [{ itemId: 'lcd', qty: 1 }], 1, 0)).toBe(
        150_000,
      );
    });

    test('a refund rounds to the cash step, and the last return takes the rest', () => {
      const rounded = { ...paketSale, total: 85_000, left: 85_000 };
      expect(returnAmount(rounded, new Map(), [{ itemId: 'case', qty: 1 }], 500, 0)).toBe(35_000);
      expect(
        returnAmount(rounded, new Map([['case', 1]]), [{ itemId: 'glass', qty: 2 }], 500, 35_000),
      ).toBe(50_000);
    });
  });
});

test('a paket brought back whole keeps its price, so nothing is said to be lost', () => {
  const sale = {
    lines: [
      { itemId: 'case', qty: 2, unitPrice: 40_000 },
      { itemId: 'glass', qty: 2, unitPrice: 25_000 },
    ],
    pakets: [
      {
        name: 'Paket lengkap',
        count: 2,
        saving: 10_000,
        items: [
          { itemId: 'case', qty: 1 },
          { itemId: 'glass', qty: 1 },
        ],
      },
    ],
  };
  const one = (itemId: string) => ({ itemId, qty: 1 });
  expect(paketsBroken(sale, new Map(), [one('case'), one('glass')])).toEqual({
    names: [],
    saving: 0,
  });
  expect(paketsBroken(sale, new Map(), [one('case')])).toEqual({
    names: ['Paket lengkap'],
    saving: 10_000,
  });
});

test('swaps and returns in any order cost no more than one lost saving a paket', () => {
  let seed = 11;
  const pick = (n: number): number => {
    seed = (seed * 48_271) % 2_147_483_647;
    return seed % n;
  };
  const price = { lcd: 350_000, glass: 15_000, box: 35_000 };
  type Product = keyof typeof price;
  const colours = (product: Product) => [`${product}-a`, `${product}-b`];
  const productOf = (itemId: string) => itemId.split('-')[0] as Product;
  for (let round = 0; round < 400; round += 1) {
    const count = 1 + pick(2);
    const lines = (['lcd', 'glass', 'box'] as const).map((product) => ({
      itemId: `${product}-a`,
      qty: count + pick(2),
      unitPrice: price[product],
    }));
    const saving = [5_000, 20_000, 60_000][pick(3)]!;
    const items = lines.map(({ itemId }) => ({ itemId, qty: 1 }));
    const pakets = [{ paketId: 'paket', name: 'Paket', count, saving, items }];
    const list = lines.reduce((sum, line) => sum + line.qty * line.unitPrice, 0);
    let sales: LinkedSale[] = [
      { id: 's0', total: list - count * saving, cancelled: false, lines, pakets, returns: [] },
    ];
    let paid = list - count * saving;
    let returnedForMoney = false;
    for (let step = 0; step < 8; step += 1) {
      const sale = sales[pick(sales.length)]!;
      const before = new Map<string, number>();
      for (const line of sale.returns.flatMap((one) => one.lines)) {
        before.set(line.itemId, (before.get(line.itemId) ?? 0) + line.qty);
      }
      const out = sale.lines.filter((line) => line.qty > (before.get(line.itemId) ?? 0));
      if (out.length === 0) continue;
      const line = out[pick(out.length)]!;
      const back = [{ itemId: line.itemId, qty: 1 }];
      const refunded = sale.returns.reduce((sum, one) => sum + one.amount, 0);
      const now = { ...sale, left: sale.total - refunded, swaps: swapsOf(sales, sale.id) };
      const forGoods = pick(2) === 0;
      const by = colours(productOf(line.itemId))[pick(2)]!;
      const taken = forGoods ? [{ itemId: by, qty: 1, unitPrice: line.unitPrice }] : [];
      const kept = keptPieces(now, before, back, taken, productOf);
      const amount = returnAmount(now, before, back, 0, refunded, kept);
      const to = forGoods ? `s${String(sales.length)}` : null;
      const put = { ...sale, returns: [...sale.returns, { amount, lines: back, to, kept }] };
      sales = sales.map((one) => (one.id === sale.id ? put : one));
      if (to === null) {
        returnedForMoney = true;
        paid -= amount;
      } else {
        const carried = swapSaving(now, before, back, refunded, kept);
        const total = line.unitPrice - (carried?.saving ?? 0);
        const own = carried === null ? [] : [{ paketId: sale.id, count: 1, items: [], ...carried }];
        // The same product at the same price: nothing to pay, whatever came before.
        if (!returnedForMoney) expect(total - amount).toBe(0);
        paid += total - amount;
        sales.push({ id: to, total, cancelled: false, lines: taken, pakets: own, returns: [] });
      }
      const worth = sales.reduce(
        (sum, one) =>
          sum +
          one.lines.reduce((s, l) => s + l.qty * l.unitPrice, 0) -
          one.returns
            .flatMap((r) => r.lines)
            .reduce((s, l) => s + l.qty * price[productOf(l.itemId)], 0),
        0,
      );
      expect(paid).toBeGreaterThanOrEqual(worth - count * saving);
      expect(paid).toBeLessThanOrEqual(worth + count * saving);
    }
  }
});

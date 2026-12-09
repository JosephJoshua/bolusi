// The carts a counter device keeps (product-scope.md, "POS: selling goods", held carts): a draft
// this version cannot read is dropped whole, never half-read into a cart.
import { describe, expect, test } from 'vitest';

import { MAX_HELD_CARTS, parseSalesDraft } from '../src/sales/cart-draft.js';

const cart = (key: string, heldAt: number | null) => ({
  key,
  customer: null,
  lines: [{ itemId: 'item-1', name: 'Tempered glass', qty: 2, onHand: 10 }],
  checkout: null,
  total: 760_000,
  heldAt,
});

describe('parseSalesDraft', () => {
  test('reads a cart in hand and the held ones', () => {
    const draft = parseSalesDraft({ current: cart('current', null), held: [cart('held-1', 1)] });
    expect(draft?.current?.lines[0]?.qty).toBe(2);
    expect(draft?.held.map((entry) => entry.key)).toEqual(['held-1']);
  });

  test('a cart kept before totals were kept reads with no total', () => {
    const older: Record<string, unknown> = { ...cart('held-1', 1) };
    delete older['total'];
    expect(parseSalesDraft({ current: null, held: [older] })?.held[0]?.total).toBeNull();
  });

  test('anything else is dropped', () => {
    expect(parseSalesDraft(null)).toBeNull();
    expect(parseSalesDraft({ current: null })).toBeNull();
    expect(
      parseSalesDraft({ current: { ...cart('current', null), extra: 1 }, held: [] }),
    ).toBeNull();
    expect(
      parseSalesDraft({
        current: null,
        held: [{ ...cart('held-1', 1), lines: [{ itemId: 'x', name: 'x', qty: 0, onHand: 0 }] }],
      }),
    ).toBeNull();
    const many = Array.from({ length: MAX_HELD_CARTS + 1 }, (_, i) => cart(`held-${String(i)}`, i));
    expect(parseSalesDraft({ current: null, held: many })).toBeNull();
  });
});

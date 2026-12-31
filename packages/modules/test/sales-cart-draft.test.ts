// The carts a counter device keeps (product-scope.md, "POS: selling goods", held carts): a cart this
// version cannot read is dropped on its own, never half-read, and never takes the others with it.
import { describe, expect, test } from 'vitest';

import { cartsLeft, heldLines, MAX_HELD_CARTS, parseSalesDraft } from '../src/sales/cart-draft.js';

const cart = (key: string, heldAt: number | null) => ({
  key,
  customer: null,
  lines: [{ itemId: 'item-1', name: 'Tempered glass', qty: 2, onHand: 10 }],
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

  test('a cart an earlier build opened for a QR is kept, without the QR', () => {
    const checkout = { id: 'sale-1', saleNumber: 'J-K7Q-0002', total: 760_000 };
    const draft = parseSalesDraft({
      current: { ...cart('current', null), saleId: 'sale-1', checkout },
      held: [{ ...cart('held-1', 1), checkout: null }],
    });
    expect(draft?.current).toMatchObject({ saleId: 'sale-1', lines: [{ qty: 2 }] });
    expect(draft?.current).not.toHaveProperty('checkout');
    expect(draft?.held).toHaveLength(1);
  });

  test('a customer picked from the list keeps the cart, with only what the cart keeps of them', () => {
    // As an earlier build kept it: the list's row, with its category's name besides.
    const customer = {
      id: 'cust-1',
      name: 'Toko Sinar',
      phone: null,
      categoryId: 'cat-reseller',
      categoryName: 'Reseller',
      atUmum: false,
    };
    const draft = parseSalesDraft({
      current: { ...cart('current', null), customer },
      held: [{ ...cart('held-1', 1), customer }, cart('held-2', 2)],
    });
    expect(draft?.current?.customer).toEqual({
      id: 'cust-1',
      name: 'Toko Sinar',
      phone: null,
      categoryId: 'cat-reseller',
    });
    expect(draft?.held.map((entry) => entry.key)).toEqual(['held-1', 'held-2']);
  });

  test('a cart this version cannot read is dropped on its own', () => {
    const draft = parseSalesDraft({
      current: { ...cart('current', null), extra: 1 },
      held: [
        cart('held-1', 1),
        { ...cart('held-2', 2), lines: [{ itemId: 'x', name: 'x', qty: 0, onHand: 0 }] },
        cart('held-3', 3),
      ],
    });
    expect(draft?.current).toBeNull();
    expect(draft?.held.map((entry) => entry.key)).toEqual(['held-1', 'held-3']);
  });

  test('anything else is dropped', () => {
    expect(parseSalesDraft(null)).toBeNull();
    expect(parseSalesDraft({ current: null })).toBeNull();
    expect(
      parseSalesDraft({ current: { ...cart('current', null), extra: 1 }, held: [] }),
    ).toBeNull();
  });

  test('one held cart too many loses none of them', () => {
    const many = Array.from({ length: MAX_HELD_CARTS + 1 }, (_, i) => cart(`held-${String(i)}`, i));
    expect(parseSalesDraft({ current: null, held: many })?.held).toHaveLength(MAX_HELD_CARTS + 1);
  });
});

describe('cartsLeft, for Tutup kas', () => {
  test('counts the held carts and the one in hand when it holds anything', () => {
    expect(cartsLeft(null)).toBe(0);
    expect(
      cartsLeft(parseSalesDraft({ current: cart('current', null), held: [cart('held-1', 1)] })),
    ).toBe(2);
    const empty = { ...cart('current', null), lines: [] };
    expect(cartsLeft(parseSalesDraft({ current: empty, held: [cart('held-1', 1)] }))).toBe(1);
  });

  test('a Jasa line, with no stock, is read back from a kept cart', () => {
    const jasa = {
      ...cart('current', null),
      lines: [{ itemId: 'jasa-1', name: 'Ongkir', qty: 1, onHand: null }],
    };
    expect(parseSalesDraft({ current: jasa, held: [] })?.current?.lines[0]?.onHand).toBeNull();
  });
});

describe('heldLines', () => {
  const line = (itemId: string, qty: number) => ({ itemId, name: itemId, qty, unitPrice: 1000 });

  test('names an item once, at the most it had before it was cut or taken off', () => {
    expect(heldLines([line('a', 1)], [line('a', 10), line('b', 2)])).toEqual([
      line('a', 10),
      line('b', 2),
    ]);
  });
});

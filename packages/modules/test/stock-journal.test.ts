// What stock does to a store's Laba rugi (owner decision 2026-12-09): parts used at the average they
// left at, counts writing parts off or finding them, and the first record of a part as its start.
import { describe, expect, test } from 'vitest';

import { foldCost, OWN_ITEM, type CostMovement } from '../src/inventory/cost.js';
import { heldIn, stockJournal, type Lot, type StockEntry } from '../src/inventory/stock-journal.js';

const DAY = 86_400_000;
const DEC1 = Date.UTC(2026, 11, 1);
const range = { fromMs: DEC1, beforeMs: DEC1 + 31 * DAY };

function movement(
  id: string,
  at: number,
  over: Partial<CostMovement> & Pick<CostMovement, 'kind' | 'qty'>,
): CostMovement {
  return {
    id,
    at,
    place: 'stock',
    fromPlace: null,
    counted: null,
    unitCost: null,
    useKind: null,
    useId: null,
    ...over,
  };
}

function journalOf(movements: CostMovement[], lots: Lot[] = []) {
  const rows = [...movements].sort((a, b) => a.at - b.at);
  const fold = foldCost(rows, OWN_ITEM);
  return stockJournal({
    items: [{ storeId: 's', itemId: 'i', rows, fold }],
    lots,
    credits: [],
  });
}

/** What the month's entries did to Laba rugi, by how they are read there. */
function profitOf(movements: CostMovement[]) {
  const { entries, unpriced } = journalOf(movements);
  const within = (one: { at: number }) => one.at >= range.fromMs && one.at < range.beforeMs;
  const line = (kind: StockEntry['kind'], account: 'parts' | 'supplies' | 'goods' | 'stock') =>
    0 -
    heldIn(
      entries.filter((entry) => within(entry) && entry.kind === kind),
      account,
      Infinity,
    );
  return {
    used: line('used', 'parts'),
    // Said only where there is any, so a test about parts need not name it.
    ...(line('used', 'supplies') !== 0 && { forWork: line('used', 'supplies') }),
    sold: line('sold', 'goods'),
    counted: line('counted', 'stock'),
    repriced: line('repriced', 'stock'),
    unpriced: unpriced.filter(within).reduce((sum, one) => sum + one.pieces, 0),
  };
}

describe('stock in Laba rugi', () => {
  test('parts used cost their average when taken, and a put-back brings it back', () => {
    const movements = [
      movement('a', DEC1 - 10 * DAY, {
        kind: 'received',
        qty: 2,
        unitCost: 100_000,
        useKind: 'purchase_receipt',
        useId: 'r1',
      }),
      movement('b', DEC1 - 5 * DAY, {
        kind: 'received',
        qty: 2,
        unitCost: 200_000,
        useKind: 'purchase_receipt',
        useId: 'r2',
      }),
      // Taken in November: last month's cost, not this one's.
      movement('c', DEC1 - DAY, { kind: 'taken', qty: -1, useKind: 'repair_ticket', useId: 't0' }),
      movement('d', DEC1 + DAY, { kind: 'taken', qty: -2, useKind: 'repair_ticket', useId: 't1' }),
      movement('e', DEC1 + 2 * DAY, {
        kind: 'put_back',
        qty: 1,
        useKind: 'repair_ticket',
        useId: 't1',
      }),
    ];
    // Average 150.000 from both receipts; two taken, one back.
    expect(profitOf(movements)).toEqual({
      used: -150_000,
      sold: 0,
      counted: 0,
      repriced: 0,
      unpriced: 0,
    });
  });

  test('glue taken for work costs its own line, less what went back, and no servisan’s parts', () => {
    const work = { useKind: 'shop_work', useId: 'b' } as const;
    const profit = profitOf([
      movement('a', DEC1, {
        kind: 'received',
        qty: 10,
        unitCost: 5_000,
        useKind: 'purchase_receipt',
        useId: 'r',
      }),
      movement('b', DEC1 + DAY, { kind: 'taken', qty: -3, ...work }),
      movement('c', DEC1 + 2 * DAY, { kind: 'put_back', qty: 1, ...work }),
    ]);
    expect(profit).toMatchObject({ used: 0, forWork: -10_000 });
  });

  test('goods sold at the counter cost their average when sold, apart from parts used', () => {
    const movements = [
      movement('a', DEC1 - 10 * DAY, {
        kind: 'received',
        qty: 4,
        unitCost: 20_000,
        useKind: 'purchase_receipt',
        useId: 'r1',
      }),
      movement('b', DEC1 + DAY, { kind: 'sold', qty: -3, useKind: 'sale', useId: 's1' }),
    ];
    expect(profitOf(movements)).toEqual({
      used: 0,
      sold: -60_000,
      counted: 0,
      repriced: 0,
      unpriced: 0,
    });
    // Sold before any price came: counted apart, never as free.
    const unpriced = [
      movement('a', DEC1 + DAY, { kind: 'sold', qty: -1, useKind: 'sale', useId: 's2' }),
    ];
    expect(profitOf(unpriced)).toEqual({ used: 0, sold: 0, counted: 0, repriced: 0, unpriced: 1 });
  });

  test('a sale before the part ever came in waits for a price only until one comes', () => {
    const sold = movement('a', DEC1 + DAY, { kind: 'sold', qty: -3, useKind: 'sale', useId: 's1' });
    const came = (qty: number) =>
      movement('b', DEC1 + 2 * DAY, {
        kind: 'received',
        qty,
        unitCost: 10_000,
        useKind: 'purchase_receipt',
        useId: 'r1',
      });
    expect(profitOf([sold]).unpriced).toBe(3);
    expect(profitOf([sold, came(10)])).toMatchObject({ repriced: -30_000, unpriced: 0 });
    // Two came with no price before the sale, and still wait for theirs.
    const early = movement('0', DEC1, { kind: 'received', qty: 2, useId: 'r0' });
    expect(profitOf([early, sold, came(10)])).toMatchObject({ repriced: -10_000, unpriced: 2 });
  });

  test('a count writes parts off or finds them at the average; the first count is the start', () => {
    const movements = [
      movement('a', DEC1 - 10 * DAY, {
        kind: 'counted',
        qty: 5,
        counted: 5,
        unitCost: 50_000,
      }),
      movement('b', DEC1 + DAY, { kind: 'counted', qty: -2, counted: 3, useKind: 'opname' }),
      movement('c', DEC1 + 3 * DAY, { kind: 'counted', qty: 1, counted: 4 }),
    ];
    expect(profitOf(movements)).toEqual({
      used: 0,
      sold: 0,
      counted: -50_000,
      repriced: 0,
      unpriced: 0,
    });
    // The opening count inside the month is not a gain either.
    const opening = [movement('a', DEC1 + DAY, { kind: 'counted', qty: 5, counted: 5 })];
    expect(profitOf(opening)).toEqual({ used: 0, sold: 0, counted: 0, repriced: 0, unpriced: 0 });
  });

  test('a count is a loss or gain against the book, not what the counting phone expected', () => {
    const received = movement('a', DEC1 - 10 * DAY, {
      kind: 'received',
      qty: 10,
      unitCost: 100,
      useKind: 'purchase_receipt',
      useId: 'r1',
    });
    // Phone B takes 2 for a servisan; phone A has not pulled it and counts 8 expecting 10.
    const stale = [
      received,
      movement('b', DEC1 + DAY, { kind: 'taken', qty: -2, useKind: 'repair_ticket', useId: 't1' }),
      movement('c', DEC1 + 2 * DAY, { kind: 'counted', qty: -2, counted: 8 }),
    ];
    expect(profitOf(stale)).toEqual({ used: -200, sold: 0, counted: 0, repriced: 0, unpriced: 0 });
    // Phone B receives 2 more; phone A counts 12 expecting 10: nothing was found.
    const staleLow = [
      received,
      movement('b', DEC1 + DAY, {
        kind: 'received',
        qty: 2,
        unitCost: 100,
        useKind: 'purchase_receipt',
        useId: 'r2',
      }),
      movement('c', DEC1 + 2 * DAY, { kind: 'counted', qty: 2, counted: 12 }),
    ];
    expect(profitOf(staleLow)).toEqual({ used: 0, sold: 0, counted: 0, repriced: 0, unpriced: 0 });
    // A phone that expected too much still writes off only what the book is short.
    const short = [
      received,
      movement('b', DEC1 + DAY, { kind: 'taken', qty: -2, useKind: 'repair_ticket', useId: 't1' }),
      movement('c', DEC1 + 2 * DAY, { kind: 'counted', qty: -3, counted: 7 }),
    ];
    expect(profitOf(short)).toEqual({
      used: -200,
      sold: 0,
      counted: -100,
      repriced: 0,
      unpriced: 0,
    });
  });

  test('receipts, sends and Rusak moves are not profit', () => {
    const movements = [
      movement('a', DEC1 + DAY, {
        kind: 'received',
        qty: 3,
        unitCost: 10_000,
        useKind: 'purchase_receipt',
        useId: 'r1',
      }),
      movement('b', DEC1 + 2 * DAY, { kind: 'moved', qty: 1, place: 'rusak', fromPlace: 'stock' }),
      movement('c', DEC1 + 3 * DAY, {
        kind: 'sent',
        qty: -1,
        useKind: 'transfer',
        useId: 'x1',
      }),
    ];
    expect(profitOf(movements)).toEqual({ used: 0, sold: 0, counted: 0, repriced: 0, unpriced: 0 });
  });

  test('a part with no cost yet is counted apart, never as free', () => {
    const movements = [
      movement('a', DEC1 + DAY, {
        kind: 'received',
        qty: 3,
        useKind: 'purchase_receipt',
        useId: 'r1',
      }),
      movement('b', DEC1 + 2 * DAY, {
        kind: 'taken',
        qty: -2,
        useKind: 'repair_ticket',
        useId: 't1',
      }),
    ];
    expect(profitOf(movements)).toEqual({ used: 0, sold: 0, counted: 0, repriced: 0, unpriced: 2 });
  });

  test('a receipt into stock below zero counts what the pieces sold before it really cost', () => {
    const movements = [
      movement('a', DEC1 - 10 * DAY, {
        kind: 'received',
        qty: 1,
        unitCost: 398_000,
        useKind: 'purchase_receipt',
        useId: 'r1',
      }),
      // Two sold with one on the shelf: the second left below zero at the average, 398.000.
      movement('b', DEC1 + DAY, { kind: 'sold', qty: -2, useKind: 'sale', useId: 's1' }),
      movement('c', DEC1 + 2 * DAY, {
        kind: 'received',
        qty: 3,
        unitCost: 402_000,
        useKind: 'purchase_receipt',
        useId: 'r2',
      }),
    ];
    const fold = foldCost(movements, OWN_ITEM);
    // The bill is 1.206.000; the stock holds 2 at 402.000, so the piece sold short cost 4.000 more.
    expect(fold.value).toBe(804_000);
    expect(profitOf(movements)).toEqual({
      used: 0,
      sold: -796_000,
      counted: 0,
      repriced: -4_000,
      unpriced: 0,
    });
    // Worth on the shelf plus what Laba rugi counted is what was paid: nothing is lost.
    expect(fold.value - (-796_000 - 4_000)).toBe(398_000 + 1_206_000);
  });

  test('a piece sold before any price costs the price that came after it', () => {
    const movements = [
      movement('a', DEC1 + DAY, { kind: 'sold', qty: -1, useKind: 'sale', useId: 's1' }),
      movement('b', DEC1 + 2 * DAY, {
        kind: 'received',
        qty: 2,
        unitCost: 50_000,
        useKind: 'purchase_receipt',
        useId: 'r1',
      }),
    ];
    expect(profitOf(movements)).toEqual({
      used: 0,
      sold: 0,
      counted: 0,
      repriced: -50_000,
      unpriced: 0,
    });
  });
  test('the last piece out on a supplier return carries its frozen cost; a later bill counts the rest', () => {
    const movements = [
      movement('a', DEC1 + DAY, {
        kind: 'received',
        qty: 1,
        unitCost: 5_000,
        useKind: 'purchase_receipt',
        useId: 'r1',
      }),
      // Priced later by its bill at 8.000: the stock is worth 13.000 over 2 pieces.
      movement('b', DEC1 + 2 * DAY, {
        kind: 'received',
        qty: 1,
        unitCost: 8_000,
        useKind: 'purchase_receipt',
        useId: 'r2',
      }),
      movement('c', DEC1 + 3 * DAY, { kind: 'sold', qty: -1, useKind: 'sale', useId: 's1' }),
      // Sent back frozen at 5.000, the average before the bill came.
      movement('d', DEC1 + 4 * DAY, {
        kind: 'sent',
        qty: -1,
        unitCost: 5_000,
        useKind: 'supplier_return',
        useId: 'x1',
      }),
    ];
    const fold = foldCost(movements, OWN_ITEM);
    // The return carries 5.000 to the supplier; the 1.500 more the piece cost is counted.
    expect(fold.moved.get('d')).toBe(-5_000);
    expect(fold.value).toBe(0);
    expect(profitOf(movements)).toEqual({
      used: 0,
      sold: -6_500,
      counted: 0,
      repriced: -1_500,
      unpriced: 0,
    });
    // What was paid is what was sold, what the supplier holds, and the difference.
    expect(6_500 + 5_000 + 1_500).toBe(5_000 + 8_000);
  });
});

describe('stock on its way', () => {
  const T = DEC1 + DAY;
  const bought = (id: string, at: number, qty: number, unitCost: number) =>
    movement(id, at, {
      kind: 'received',
      qty,
      unitCost,
      useKind: 'purchase_receipt',
      useId: `r-${id}`,
    });
  const kiriman = (events: Lot['events']): Lot => ({
    account: 'transit',
    storeId: 's',
    itemId: 'i',
    sent: ['sent'],
    events,
  });
  /** Two pieces at 100, one sent on, then two more bought at 400: the average is 300. */
  const history = [
    bought('a', T, 2, 100),
    movement('sent', T + 1, {
      kind: 'sent',
      qty: -1,
      unitCost: 100,
      useKind: 'transfer',
      useId: 'k1',
    }),
    bought('b', T + 2, 2, 400),
  ];
  const profit = (entries: readonly StockEntry[]) => 0 - heldIn(entries, 'stock', Infinity);

  test('a Kiriman cancelled after the average moved books what its pieces came back at past their cost', () => {
    const back = movement('back', T + 3, {
      kind: 'received',
      qty: 1,
      useKind: 'transfer_cancel',
      useId: 'k1',
    });
    const { entries } = journalOf(
      [...history, back],
      [
        kiriman([
          {
            kind: 'shelf',
            id: 'k1',
            at: T + 3,
            pieces: 1,
            source: { kind: 'transfer_cancel', id: 'k1' },
          },
        ]),
      ],
    );
    expect(heldIn(entries, 'transit', T + 3)).toBe(100);
    expect(heldIn(entries, 'transit', Infinity)).toBe(0);
    // It left at 100 and is back at the average, 300: 200 more on the shelf, 200 in Laba rugi.
    expect(heldIn(entries, 'shelf', Infinity)).toBe(1_200);
    expect(profit(entries)).toBe(200);
  });

  test('a piece lost on the way costs what it left at, and one found again gives it back', () => {
    const { entries } = journalOf(history, [
      kiriman([{ kind: 'lost', id: 'x1', at: T + 3, pieces: 1 }]),
    ]);
    expect(profit(entries)).toBe(-100);
    const found = journalOf(history, [
      kiriman([
        { kind: 'found', id: 'x2', at: T + 4, pieces: -1 },
        { kind: 'lost', id: 'x1', at: T + 3, pieces: 1 },
      ]),
    ]);
    expect(profit(found.entries)).toBe(0);
    expect(heldIn(found.entries, 'transit', Infinity)).toBe(100);
  });

  test('a Titip jual piece lost on the way is owed its supplier at the payout it left at', () => {
    const rows = [
      movement('in', T, {
        kind: 'received',
        qty: 2,
        useKind: 'consignment_receipt',
        useId: 'c1',
        consignedBy: 'sup',
      }),
      movement('sent', T + 1, {
        kind: 'sent',
        qty: -1,
        useKind: 'transfer',
        useId: 'k1',
        consignedBy: 'sup',
      }),
    ];
    const fold = foldCost(rows, [{ id: 't', at: T, supplierId: 'sup', payout: 7_000 }]);
    const { entries } = stockJournal({
      items: [{ storeId: 's', itemId: 'i', rows, fold }],
      lots: [kiriman([{ kind: 'lost', id: 'x1', at: T + 3, pieces: 1 }])],
      credits: [],
    });
    expect(profit(entries)).toBe(-7_000);
    expect(heldIn(entries, 'suppliers', Infinity)).toBe(-7_000);
    expect(heldIn(entries, 'transit', Infinity)).toBe(0);
  });

  test('a harga kirim margin is the sender’s, and earns nothing while both stores read as one', () => {
    const arrival = {
      kind: 'arrival',
      id: 'in',
      at: T + 3,
      pieces: 1,
      movementId: 'in',
      price: 130,
      inside: false,
      voided: false,
    } as const;
    const { entries } = journalOf(history, [kiriman([arrival])]);
    expect(0 - heldIn(entries, 'shipped', Infinity)).toBe(30);
    expect(heldIn(entries, 'between', Infinity)).toBe(130);
    const voided = journalOf(history, [
      kiriman([
        { ...arrival, voided: true },
        { ...arrival, voided: true, at: T + 4, pieces: -1 },
      ]),
    ]);
    expect(0 - heldIn(voided.entries, 'shipped', Infinity)).toBe(0);
    expect(heldIn(voided.entries, 'transit', Infinity)).toBe(100);
  });

  test('a delivery voided after the average moved counts what the shelf lost past it', () => {
    const { entries } = journalOf([
      bought('a', T, 1, 100),
      bought('b', T + 1, 1, 300),
      bought('c', T + 2, 2, 600),
      movement('void', T + 3, {
        kind: 'reversed',
        qty: -1,
        useKind: 'purchase_receipt',
        useId: 'r-b',
      }),
    ]);
    const shelf = heldIn(entries, 'shelf', Infinity);
    // Bought for 100 and 1.200; whatever the shelf holds, the rest is in Laba rugi.
    expect(heldIn(entries, 'suppliers', Infinity)).toBe(-1_300);
    expect(shelf - profit(entries)).toBe(1_300);
  });
});

// Part costs (owner decisions 2026-10-28, least-privilege sync 2026-11-01): a buy price per piece
// typed at receiving or later, a moving average cost per store worked out from the records, and
// costs travelling in their own change type that only people who may see costs read.
import { afterEach, describe, expect, test } from 'vitest';

import { DomainError, refusalKeyOf } from '@bolusi/core';
import type { SignedOperation } from '@bolusi/schemas';

import { serverStockCost } from '../src/index.js';
import {
  foldCost,
  heldBefore,
  OWN_ITEM,
  shareOf,
  sliceOf,
  type CostMovement,
} from '../src/inventory/cost.js';
import { landedCosts } from '../src/purchasing/bills/landed.js';
import { inventoryOperations } from '../src/inventory/operations.js';
import { costFar } from '../src/inventory/odd-cost.js';
import { MAX_ORDER_LINES } from '../src/purchasing/constants.js';
import { PRESET_ROLE_ABILITIES, permissionsFor } from '../src/role-abilities.js';
import type { ItemCostRow } from '../src/inventory/queries.js';
import type { ReceiptCostRow } from '../src/purchasing/queries.js';
import type { UseCostRow } from '../src/inventory/queries.js';
import { intake, openRepairHarness, type RepairHarness } from './support/repair-harness.js';

const open: RepairHarness[] = [];
afterEach(async () => {
  for (const h of open.splice(0)) await h.close();
});

async function harness(
  seed: number,
  readHere?: (permissionId: string) => boolean,
): Promise<RepairHarness> {
  const h = await openRepairHarness(seed, undefined, readHere === undefined ? {} : { readHere });
  open.push(h);
  return h;
}

async function expectRefused(p: Promise<unknown>, code: string, refusal?: string): Promise<void> {
  const err = await p.then(
    () => new Error(`expected ${code}, but the call resolved`),
    (e: unknown) => e,
  );
  expect(err).toBeInstanceOf(DomainError);
  expect((err as DomainError).code).toBe(code);
  if (refusal !== undefined) expect(refusalKeyOf(err)).toBe(refusal);
}

/** A placed order for 3 LCDs (one already on the shelf from a count) and 2 batteries. */
async function placed(h: RepairHarness) {
  const { supplierId } = (await h.purchasing(
    'addSupplier',
    { name: 'Sumber Jaya', phone: null, note: null },
    h.storeOwnerId,
  )) as { supplierId: string };
  const add = async (name: string) =>
    (
      (await h.runInventory('addItem', { name, code: null, fits: [] }, h.storeOwnerId)) as {
        itemId: string;
      }
    ).itemId;
  const lcd = await add('LCD Redmi Note 10 + frame');
  const battery = await add('Baterai Redmi Note 10');
  await h.runInventory('countStock', { counts: [{ itemId: lcd, counted: 1 }] }, h.storeOwnerId);
  const { orderId } = (await h.purchasing(
    'draftOrder',
    {
      supplierId,
      note: null,
      lines: [
        { itemId: lcd, qty: 3 },
        { itemId: battery, qty: 2 },
      ],
      place: true,
    },
    h.storeOwnerId,
  )) as { orderId: string };
  return { lcd, battery, orderId, supplierId };
}

async function cost(h: RepairHarness, itemId: string): Promise<ItemCostRow> {
  return (await h.queryInventory('itemCost', { itemId }, h.storeOwnerId)).rows[0] as ItemCostRow;
}

async function orderCosts(h: RepairHarness, orderId: string): Promise<ReceiptCostRow[]> {
  return (await h.purchasingQuery('orderCosts', { orderId }, h.storeOwnerId))
    .rows as ReceiptCostRow[];
}

describe('the average cost fold', () => {
  const move = (
    id: string,
    at: number,
    kind: CostMovement['kind'],
    qty: number,
    extra: Partial<CostMovement> = {},
  ): CostMovement => ({
    id,
    at,
    kind,
    qty,
    place: 'stock',
    fromPlace: null,
    counted: null,
    unitCost: null,
    useKind: null,
    useId: null,
    ...extra,
  });

  test('matches a hand-worked table', () => {
    // at | what                        | on hand | average
    //  1 | counted 10 (no price)       |      10 | none
    //  2 | 5 in at 100                 |      15 | 100 (first price)
    //  3 | 3 taken                     |      12 | 100
    //  4 | 4 in at 130                 |      16 | (12×100 + 4×130) ÷ 16 = 107.5 → 108
    //  5 | 2 in, no price yet          |      18 | 108, one receipt unpriced
    //  6 | counted 0                   |       0 | 108
    //  7 | 1 in at 90                  |       1 | 90 (nothing on hand to mix with)
    const fold = foldCost(
      [
        move('g', 7, 'received', 1, { unitCost: 90 }),
        move('a', 1, 'counted', 10, { counted: 10 }),
        move('b', 2, 'received', 5, { unitCost: 100 }),
        move('c', 3, 'taken', -3),
        move('d', 4, 'received', 4, { unitCost: 130 }),
        move('e', 5, 'received', 2),
        move('f', 6, 'counted', -18, { counted: 0 }),
      ],
      OWN_ITEM,
    );
    expect(fold.average).toBe(90);
    expect(fold.unpriced).toBe(1);
    expect(fold.at.get('a')).toBeNull();
    expect(fold.at.get('c')).toBe(100);
    expect(fold.at.get('d')).toBe(108);
    expect(fold.at.get('f')).toBe(108);
  });

  test('stock below zero takes the next price as it is; ties keep id order', () => {
    const fold = foldCost(
      [
        move('b', 1, 'received', 2, { unitCost: 50_000 }),
        move('a', 1, 'taken', -1),
        move('c', 2, 'taken', -4),
        move('d', 3, 'received', 3, { unitCost: 70_000 }),
      ],
      OWN_ITEM,
    );
    // a (take) runs before b at the same time: nothing priced yet.
    expect(fold.at.get('a')).toBeNull();
    // -1 + 2 - 4 = -3 on hand, so the next price stands alone.
    expect(fold.average).toBe(70_000);
  });

  test('a part out of a dead phone never says what the others cost', () => {
    const free = (id: string, at: number) =>
      move(id, at, 'received', 1, { unitCost: 0, useKind: 'donor_phone', useId: id });
    const average = (...moves: CostMovement[]) => foldCost(moves, OWN_ITEM).average;
    const counted = move('a', 1, 'counted', 5, { counted: 5 });
    // Counted and not priced yet: it waits with them, and their price is theirs.
    expect(average(counted, free('b', 2))).toBeNull();
    expect(average(counted, free('b', 2), move('c', 3, 'received', 1, { unitCost: 300 }))).toBe(
      300,
    );
    // The only stock: it cost nothing, until something with a price joins it.
    expect(average(free('a', 1))).toBe(0);
    expect(average(free('a', 1), move('b', 2, 'counted', 4, { counted: 5, unitCost: 300 }))).toBe(
      300,
    );
    // Below zero it stands in for one that left, at what that one left at.
    const below = foldCost(
      [
        move('a', 1, 'received', 1, { unitCost: 300 }),
        move('b', 2, 'taken', -3),
        free('c', 3),
        move('d', 4, 'taken', -1),
      ],
      OWN_ITEM,
    );
    expect(below.average).toBe(300);
    expect(below.at.get('d')).toBe(300);
    expect(below.repriced.get('c')).toBe(300);
  });

  test('parts sent to another store leave at the average and leave less to mix with', () => {
    const fold = foldCost(
      [
        move('a', 1, 'received', 4, { unitCost: 100 }),
        move('b', 2, 'sent', -3),
        move('c', 3, 'received', 1, { unitCost: 200 }),
      ],
      OWN_ITEM,
    );
    expect(fold.at.get('b')).toBe(100);
    // 1 left at 100, 1 in at 200: (100 + 200) ÷ 2. Had the send not counted, (4×100 + 200) ÷ 5 = 120.
    expect(fold.average).toBe(150);
  });

  test('a price that comes late pays for the pieces sent below zero, not for one taken off the shelf before', () => {
    const fold = foldCost(
      [
        move('a', 1, 'received', 1),
        move('b', 2, 'taken', -1),
        move('c', 3, 'sent', -2),
        move('d', 4, 'received', 5, { unitCost: 100 }),
      ],
      OWN_ITEM,
    );
    expect(fold.pricedLater).toEqual(new Map([['c', 2]]));
  });

  test('rounds half up once per receipt, in whole rupiah', () => {
    const fold = foldCost(
      [
        move('a', 1, 'received', 2, { unitCost: 10_001 }),
        move('b', 2, 'received', 1, { unitCost: 10_000 }),
      ],
      OWN_ITEM,
    );
    // (2 × 10.001 + 10.000) ÷ 3 = 10.000,67 → 10.001
    expect(fold.average).toBe(10_001);
  });

  test('keeps what the stock cost to the rupiah: the last piece out takes what is left', () => {
    // 3 at 870.000 with 50.000 ongkir: Rp 2.660.000 in all, 886.666,67 a piece.
    const fold = foldCost(
      [
        move('a', 1, 'received', 3, { unitCost: 886_667, totalCost: 2_660_000 }),
        move('b', 2, 'taken', -1, { useId: 's1' }),
        move('c', 3, 'taken', -1, { useId: 's2' }),
      ],
      OWN_ITEM,
    );
    expect(fold.average).toBe(886_667);
    expect(fold.value).toBe(886_666);
    expect(fold.moved.get('b')).toBe(-886_667);
    expect(fold.moved.get('c')).toBe(-886_667);
    const last = foldCost(
      [
        move('a', 1, 'received', 3, { unitCost: 886_667, totalCost: 2_660_000 }),
        move('b', 2, 'taken', -1),
        move('c', 3, 'taken', -1),
        move('d', 4, 'sold', -1),
      ],
      OWN_ITEM,
    );
    expect(last.moved.get('d')).toBe(-886_666);
    expect(last.value).toBe(0);
    // Every rupiah paid left with a piece.
    expect([...last.moved.values()].reduce((sum, v) => sum! + v!, 0)).toBe(0);
  });

  test('a put-back comes in at the average it went out at; a priced receipt mixes in the exact worth', () => {
    const fold = foldCost(
      [
        move('a', 1, 'received', 3, { unitCost: 886_667, totalCost: 2_660_000 }),
        move('b', 2, 'taken', -2),
        move('c', 3, 'put_back', 2),
        move('d', 4, 'received', 1, { unitCost: 900_000 }),
      ],
      OWN_ITEM,
    );
    expect(fold.moved.get('b')).toBe(-1_773_334);
    expect(fold.moved.get('c')).toBe(1_773_334);
    expect(fold.value).toBe(3_560_000);
    // 3.560.000 ÷ 4 = 890.000
    expect(fold.average).toBe(890_000);
  });

  test('what was held before a moment: a count sets its place, moves shift between places', () => {
    const movements = [
      move('a', 1, 'received', 10, { unitCost: 100 }),
      move('b', 2, 'taken', -2),
      move('c', 3, 'moved', 1, { place: 'rusak', fromPlace: 'stock' }),
      // The phone expected 7 and the count found 6; it sets the shelf, whatever it expected.
      move('d', 4, 'counted', -2, { counted: 6 }),
      move('e', 5, 'received', 4, { unitCost: 200 }),
    ];
    const fold = foldCost(movements, OWN_ITEM);
    const at = (moment: number) => {
      const { held, average } = heldBefore(movements, fold, moment);
      return [held.get('stock'), held.get('rusak'), average];
    };
    expect(at(1)).toStrictEqual([0, 0, null]);
    expect(at(4)).toStrictEqual([7, 1, 100]);
    expect(at(5)).toStrictEqual([6, 1, 100]);
    // (7 held in all × 100 + 4 × 200) ÷ 11 = 136,4 → 136
    expect(at(6)).toStrictEqual([10, 1, 136]);
  });
});

describe('buy prices at receiving', () => {
  test('a price per piece goes with what arrived, and the average follows it', async () => {
    const h = await harness(7301);
    const { lcd, battery, orderId } = await placed(h);
    await h.purchasing(
      'receiveOrder',
      {
        orderId,
        lines: [
          { itemId: lcd, qty: 2, unitCost: 185_000 },
          { itemId: battery, qty: 2 },
        ],
      },
      h.storeOwnerId,
    );
    const priced = await orderCosts(h, orderId);
    expect(priced.map((row) => [row.itemId, row.qty, row.unitCost])).toEqual([
      [lcd, 2, 185_000],
      [battery, 2, null],
    ]);
    // The one counted before had no price, so the first price is the average.
    expect(await cost(h, lcd)).toMatchObject({ average: 185_000, unpriced: 0 });
    expect(await cost(h, battery)).toMatchObject({ average: null, unpriced: 1 });

    // Filled in later from the supplier's nota.
    const movementId = priced[1]!.movementId;
    await h.runInventory('priceStock', { movementId, unitCost: 60_000 }, h.storeOwnerId);
    expect(await cost(h, battery)).toMatchObject({ average: 60_000, unpriced: 0 });

    // A second delivery mixes in: (3 × 185.000 + 1 × 205.000) ÷ 4 = 190.000.
    await h.purchasing(
      'receiveOrder',
      { orderId, lines: [{ itemId: lcd, qty: 1, unitCost: 205_000 }] },
      h.storeOwnerId,
    );
    const lcdCost = await cost(h, lcd);
    expect(lcdCost.average).toBe(190_000);
    expect(lcdCost.receipts.map((row) => row.unitCost)).toEqual([205_000, 185_000]);
  });

  test('prices travel apart from quantities, read only with Lihat harga beli', async () => {
    const h = await harness(7302);
    const { lcd, orderId } = await placed(h);
    await h.purchasing(
      'receiveOrder',
      { orderId, lines: [{ itemId: lcd, qty: 3, unitCost: 185_000 }] },
      h.storeOwnerId,
    );
    const ops = await h.ownOps();
    const received = ops.find((op) => op.type === 'purchasing.order_received')!;
    const stock = ops.find((op) => op.type === 'inventory.stock_received')!;
    const priced = ops.find((op) => op.type === 'inventory.stock_costed')!;
    expect(JSON.stringify(received.payload)).not.toContain('185000');
    expect(JSON.stringify(stock.payload)).not.toContain('185000');
    expect(priced).toMatchObject({
      entityType: 'inventory_cost',
      entityId: stock.entityId,
      payload: { itemId: lcd, unitCost: 185_000 },
    });
    const declared = inventoryOperations({} as never, {} as never, {} as never, {} as never);
    expect(declared['inventory.stock_costed']!.read).toBe('inventory.read_cost');
    expect(declared['inventory.stock_received']!.read).toBe('inventory.read');
  });

  test('a price far from the last one is told apart, until it is put right', async () => {
    const h = await harness(7313);
    const { lcd, battery, orderId } = await placed(h);
    const receive = (unitCost: number) =>
      h.purchasing(
        'receiveOrder',
        { orderId, lines: [{ itemId: lcd, qty: 1, unitCost }] },
        h.storeOwnerId,
      );
    const last = async (beforeMovementId: string | null = null) =>
      (
        await h.queryInventory(
          'lastCosts',
          { itemIds: [lcd, battery], beforeMovementId },
          h.storeOwnerId,
        )
      ).rows;
    expect(await last()).toEqual([]);
    await receive(185_000);
    expect(await last()).toEqual([{ itemId: lcd, unitCost: 185_000 }]);
    await receive(1_850_000);
    const [, wrong] = (await orderCosts(h, orderId)).sort((a, b) => a.unitCost! - b.unitCost!);
    const odd = async () =>
      (
        await h.queryInventory(
          'oddCosts',
          { movementIds: (await orderCosts(h, orderId)).map((row) => row.movementId) },
          h.storeOwnerId,
        )
      ).rows;
    expect(await odd()).toEqual([
      expect.objectContaining({
        movementId: wrong!.movementId,
        itemName: 'LCD Redmi Note 10 + frame',
        qty: 1,
        unitCost: 1_850_000,
        lastCost: 185_000,
      }),
    ]);
    // Correcting it, the price before it is the one to compare with, not its own.
    expect(await last(wrong!.movementId)).toEqual([{ itemId: lcd, unitCost: 185_000 }]);
    await h.runInventory(
      'priceStock',
      { movementId: wrong!.movementId, unitCost: 190_000 },
      h.storeOwnerId,
    );
    expect(await odd()).toEqual([]);
    expect([costFar(200, 100), costFar(199, 100), costFar(50, 100), costFar(51, 100)]).toEqual([
      true,
      false,
      true,
      false,
    ]);
  });

  test('a small fix keeps an odd Modal awal in sight; the right price clears it', async () => {
    const h = await harness(7323);
    const { itemId } = (await h.runInventory(
      'addItem',
      { name: 'LCD', code: null, fits: [] },
      h.storeOwnerId,
    )) as { itemId: string };
    await h.runInventory('countStock', { counts: [{ itemId, counted: 5 }] }, h.storeOwnerId);
    const counted = (await h.ownOps()).find((op) => op.type === 'inventory.stock_counted')!;
    const price = (unitCost: number) => {
      h.advance(1_000);
      return h.runInventory('setOpeningCost', { itemId, unitCost }, h.storeOwnerId);
    };
    const odd = async () =>
      (await h.queryInventory('oddCosts', { movementIds: [counted.entityId] }, h.storeOwnerId))
        .rows;
    await price(100_000);
    await price(1_000_000);
    expect(await odd()).toMatchObject([{ unitCost: 1_000_000, lastCost: 100_000 }]);
    await price(1_010_000);
    expect(await odd()).toMatchObject([{ unitCost: 1_010_000, lastCost: 100_000 }]);
    await price(110_000);
    expect(await odd()).toEqual([]);
  });

  test('a delivery taken back is no odd price any more', async () => {
    const h = await harness(7325);
    const { lcd, orderId } = await placed(h);
    const receive = async (unitCost: number) =>
      (await h.purchasing(
        'receiveOrder',
        { orderId, lines: [{ itemId: lcd, qty: 1, unitCost }] },
        h.storeOwnerId,
      )) as { receiptId: string };
    await receive(185_000);
    h.advance(1_000);
    const { receiptId } = await receive(1_850_000);
    const movementIds = (await orderCosts(h, orderId)).map((row) => row.movementId);
    const odd = async () =>
      (await h.queryInventory('oddCosts', { movementIds }, h.storeOwnerId)).rows;
    expect(await odd()).toHaveLength(1);
    h.advance(1_000);
    await h.purchasing(
      'voidReceipt',
      { orderId, receiptId, reason: 'Salah order' },
      h.storeOwnerId,
    );
    expect(await odd()).toEqual([]);
  });

  test('a form as long as an order gets its last prices', async () => {
    const h = await harness(7327);
    const itemIds = Array.from({ length: MAX_ORDER_LINES }, (_, i) => `item-${String(i)}`);
    await expect(h.queryInventory('lastCosts', { itemIds }, h.storeOwnerId)).resolves.toMatchObject(
      { rows: [] },
    );
  });

  test('a fix replaces the price; a price on anything but a delivery is refused', async () => {
    const h = await harness(7303);
    const { lcd, orderId } = await placed(h);
    await h.purchasing(
      'receiveOrder',
      { orderId, lines: [{ itemId: lcd, qty: 3, unitCost: 1_850_000 }] },
      h.storeOwnerId,
    );
    const movementId = (await orderCosts(h, orderId))[0]!.movementId;
    await h.runInventory('priceStock', { movementId, unitCost: 185_000 }, h.ownerId);
    expect((await cost(h, lcd)).average).toBe(185_000);

    const count = (await h.ownOps()).find((op) => op.type === 'inventory.stock_counted')!;
    await expectRefused(
      h.runInventory('priceStock', { movementId: count.entityId, unitCost: 1 }, h.ownerId),
      'VALIDATION_FAILED',
    );
    const priced = (await h.ownOps()).find((op) => op.type === 'inventory.stock_costed')!;
    await expectRefused(
      h.checkRule({ ...priced, entityId: count.entityId } as SignedOperation),
      'ENTITY_NOT_FOUND',
      'inventory.refusal.notReceived',
    );
  });

  test('without Lihat harga beli, only a buyer who received it prices it, and only once', async () => {
    const h = await harness(7304);
    const { lcd, battery, orderId } = await placed(h);
    await h.purchasing(
      'receiveOrder',
      {
        orderId,
        lines: [
          { itemId: lcd, qty: 3, unitCost: 185_000 },
          { itemId: battery, qty: 2 },
        ],
      },
      h.storeOwnerId,
    );
    const priced = (await h.ownOps()).find((op) => op.type === 'inventory.stock_costed')!;
    // The store owner buys but, here, may not read costs.
    const buysOnly = {
      holdsPermission: (userId: string, permissionId: string) =>
        Promise.resolve(userId === h.storeOwnerId && permissionId === 'purchasing.buy'),
    };
    const ok = () => Promise.resolve(true);
    // Someone else, even before anyone priced it.
    const battMove = (await orderCosts(h, orderId)).find((row) => row.itemId === battery)!;
    const forBattery = {
      ...priced,
      entityId: battMove.movementId,
      payload: { itemId: battery, unitCost: 60_000 },
    } as SignedOperation;
    await expectRefused(
      h.checkRule({ ...forBattery, userId: h.cashierId }, ok, buysOnly),
      'PERMISSION_DENIED',
      'inventory.refusal.costNotYours',
    );
    // The buyer who received it, the first time: fine.
    await expect(h.checkRule(forBattery, ok, buysOnly)).resolves.toBeUndefined();
    // A second price over one they cannot read: refused.
    await expectRefused(
      h.checkRule(priced, ok, buysOnly),
      'PERMISSION_DENIED',
      'inventory.refusal.costNotYours',
    );
  });

  test('a Kasir who counted a delivery in cannot price it: prices stay with whoever buys', async () => {
    const h = await harness(7307);
    const { battery, orderId } = await placed(h);
    await h.purchasing(
      'receiveOrder',
      { orderId, lines: [{ itemId: battery, qty: 2 }] },
      h.cashierId,
    );
    const movementId = (await orderCosts(h, orderId))[0]!.movementId;
    // Refused on the device, against the Kasir's own roles.
    await expectRefused(
      h.runInventory('priceStock', { movementId, unitCost: 60_000 }, h.cashierId),
      'PERMISSION_DENIED',
      'inventory.refusal.costNotYours',
    );
    // And by the server, which judges the op alone.
    await h.runInventory('priceStock', { movementId, unitCost: 60_000 }, h.storeOwnerId);
    const priced = (await h.ownOps()).find((op) => op.type === 'inventory.stock_costed')!;
    const holdsNothing = { holdsPermission: () => Promise.resolve(false) };
    await expectRefused(
      h.checkRule({ ...priced, userId: h.cashierId } as SignedOperation, undefined, holdsNothing),
      'PERMISSION_DENIED',
      'inventory.refusal.costNotYours',
    );
  });
});

describe('who sees costs', () => {
  test('without Lihat harga beli there is no cost to read', async () => {
    const h = await harness(7305);
    const { lcd, orderId } = await placed(h);
    await h.purchasing(
      'receiveOrder',
      { orderId, lines: [{ itemId: lcd, qty: 3, unitCost: 185_000 }] },
      h.storeOwnerId,
    );
    await expectRefused(
      h.queryInventory('itemCost', { itemId: lcd }, h.cashierId),
      'PERMISSION_DENIED',
    );
    await expectRefused(
      h.purchasingQuery('orderCosts', { orderId }, h.cashierId),
      'PERMISSION_DENIED',
    );
  });

  test('on a device without costs, the cost says it needs internet, never Rp 0', async () => {
    let costsHere = true;
    const h = await harness(7306, (read) => read !== 'inventory.read_cost' || costsHere);
    const { lcd, orderId } = await placed(h);
    costsHere = false;
    await expect(
      h.queryInventory('itemCost', { itemId: lcd }, h.storeOwnerId),
    ).rejects.toMatchObject({ code: 'NOT_ON_DEVICE' });
    await expect(orderCosts(h, orderId)).rejects.toMatchObject({ code: 'NOT_ON_DEVICE' });
    // The order itself still opens: its prices are read apart.
    const detail = await h.purchasingQuery('getOrder', { orderId }, h.storeOwnerId);
    expect(detail.rows).toHaveLength(1);
  });

  test('no staff preset holds it, so store devices start without costs', () => {
    for (const abilities of Object.values(PRESET_ROLE_ABILITIES)) {
      expect(permissionsFor(new Set(abilities))).not.toContain('inventory.read_cost');
    }
  });
});

/** A servisan the first technician is working on, and what its parts cost the store. */
async function inWork(h: RepairHarness) {
  const { ticketId, ticketNumber } = (await h.run('openTicket', intake(h), h.cashierId)) as {
    ticketId: string;
    ticketNumber: string;
  };
  await h.run('startWork', { ticketId, beforePhotos: [h.photo(1)] }, h.technicianId);
  const use = { kind: 'repair_ticket' as const, id: ticketId, label: ticketNumber };
  const take = (itemId: string, qty: number) =>
    h.runInventory('takePart', { itemId, qty, use }, h.technicianId);
  const putBack = (itemId: string, qty: number) =>
    h.runInventory('putBackPart', { itemId, qty, use }, h.technicianId);
  const costs = async (actor = h.storeOwnerId) =>
    (await h.queryInventory('useCost', { useKind: 'repair_ticket', useId: ticketId }, actor))
      .rows as UseCostRow[];
  return { take, putBack, costs };
}

describe("what a servisan's parts cost", () => {
  test('each part at the average when taken; a put-back returns at the average then', async () => {
    const h = await harness(7310);
    const { lcd, battery, orderId } = await placed(h);
    await h.purchasing(
      'receiveOrder',
      {
        orderId,
        lines: [
          { itemId: lcd, qty: 3, unitCost: 185_000 },
          { itemId: battery, qty: 2 },
        ],
      },
      h.storeOwnerId,
    );
    const s = await inWork(h);
    await s.take(lcd, 2);
    await s.take(battery, 1);
    await s.putBack(lcd, 1);
    expect(await s.costs()).toEqual([
      { itemId: battery, name: 'Baterai Redmi Note 10', out: 1, cost: null },
      { itemId: lcd, name: 'LCD Redmi Note 10 + frame', out: 1, cost: 185_000 },
    ]);

    // A dearer delivery after the take leaves what this servisan used alone.
    await h.purchasing(
      'receiveOrder',
      { orderId, lines: [{ itemId: lcd, qty: 1, unitCost: 245_000 }] },
      h.storeOwnerId,
    );
    // The battery's price, typed in later from the nota, reaches the servisan too.
    const batteryReceipt = (await orderCosts(h, orderId)).find((row) => row.itemId === battery)!;
    await h.runInventory(
      'priceStock',
      { movementId: batteryReceipt.movementId, unitCost: 60_000 },
      h.storeOwnerId,
    );
    expect((await s.costs()).map((row) => [row.out, row.cost])).toEqual([
      [1, 60_000],
      [1, 185_000],
    ]);

    // Everything put back leaves nothing to cost.
    await s.putBack(lcd, 1);
    await s.putBack(battery, 1);
    expect(await s.costs()).toEqual([]);
  });

  test('read only with Lihat harga beli, and live on a device without costs', async () => {
    let costsHere = true;
    const h = await harness(7311, (read) => read !== 'inventory.read_cost' || costsHere);
    const { lcd, orderId } = await placed(h);
    await h.purchasing(
      'receiveOrder',
      { orderId, lines: [{ itemId: lcd, qty: 3, unitCost: 185_000 }] },
      h.storeOwnerId,
    );
    const s = await inWork(h);
    await s.take(lcd, 1);
    await expectRefused(s.costs(h.cashierId), 'PERMISSION_DENIED');
    costsHere = false;
    await expect(s.costs()).rejects.toMatchObject({ code: 'NOT_ON_DEVICE' });
  });
});

describe('costs to the rupiah (owner decision 2026-12-10)', () => {
  /** 3 flexibles at 870.000 with 50.000 ongkir on the nota: Rp 2.660.000, 886.666,67 a piece. */
  async function billed(h: RepairHarness) {
    const { supplierId } = (await h.purchasing(
      'addSupplier',
      { name: 'Mitra Ponsel', phone: null, note: null },
      h.storeOwnerId,
    )) as { supplierId: string };
    const { itemId } = (await h.runInventory(
      'addItem',
      { name: 'LCD iPhone 11 Pro', code: null, fits: [] },
      h.storeOwnerId,
    )) as { itemId: string };
    const { orderId } = (await h.purchasing(
      'draftOrder',
      { supplierId, note: null, lines: [{ itemId, qty: 3 }], place: true },
      h.storeOwnerId,
    )) as { orderId: string };
    await h.purchasing(
      'recordBill',
      {
        supplierId,
        orderId,
        supplierRef: null,
        billedOn: Date.UTC(2026, 11, 10),
        dueOn: null,
        note: null,
        charges: 50_000,
        lines: [{ itemId, qty: 3, unitPrice: 870_000 }],
      },
      h.ownerId,
    );
    return { itemId, orderId };
  }

  test('deliveries add up to the bill, and the parts used add up to what was paid', async () => {
    const h = await harness(7330);
    const { itemId, orderId } = await billed(h);
    // Two deliveries: 2, then 1. Each takes its share of the 2.660.000 in turn.
    await h.purchasing('receiveOrder', { orderId, lines: [{ itemId, qty: 2 }] }, h.storeOwnerId);
    await h.purchasing('receiveOrder', { orderId, lines: [{ itemId, qty: 1 }] }, h.storeOwnerId);
    const rows = await orderCosts(h, orderId);
    expect(rows.map((row) => [row.qty, row.unitCost, row.totalCost]).sort()).toEqual([
      [1, 886_667, null],
      [2, 886_667, 1_773_333],
    ]);
    expect((await cost(h, itemId)).average).toBe(886_667);

    const one = await inWork(h);
    await one.take(itemId, 1);
    const two = await inWork(h);
    await two.take(itemId, 2);
    const used = [...(await one.costs()), ...(await two.costs())].map((row) => row.cost!);
    // The last pieces out take what is left: not 3 × 886.667 = 2.660.001.
    expect(used).toEqual([886_667, 1_773_333]);
    expect(used.reduce((sum, v) => sum + v, 0)).toBe(2_660_000);
  });

  test('a price a piece that does not round from the total is refused', async () => {
    const h = await harness(7331);
    const { itemId, orderId } = await billed(h);
    await h.purchasing('receiveOrder', { orderId, lines: [{ itemId, qty: 3 }] }, h.storeOwnerId);
    const priced = (await h.ownOps()).filter((op) => op.type === 'inventory.stock_costed').at(-1)!;
    expect(priced.payload).toMatchObject({ unitCost: 886_667, totalCost: 2_660_000 });
    await expectRefused(
      h.checkRule({
        ...priced,
        payload: { itemId, unitCost: 886_000, totalCost: 2_660_000 },
      } as SignedOperation),
      'VALIDATION_FAILED',
      'inventory.refusal.costNotPieces',
    );
  });
});

describe('a delivery the server prices from its bill', () => {
  const SYSTEM_USER = '01920000-0000-7000-8000-00000000c0de';

  /** A bill for the whole order, then a Kasir counting 2 LCDs in: a device holding no bills. */
  async function billedThenReceived(h: RepairHarness) {
    const { lcd, battery, orderId, supplierId } = await placed(h);
    const billed = {
      charges: 15_000,
      lines: [
        { itemId: lcd, qty: 3, unitPrice: 180_000 },
        { itemId: battery, qty: 2, unitPrice: 60_000 },
      ],
    };
    const { billId } = (await h.purchasing(
      'recordBill',
      {
        supplierId,
        orderId,
        supplierRef: null,
        billedOn: Date.UTC(2026, 10, 20),
        dueOn: null,
        note: null,
        ...billed,
      },
      h.ownerId,
    )) as { billId: string };
    await h.purchasing('receiveOrder', { orderId, lines: [{ itemId: lcd, qty: 2 }] }, h.cashierId);
    const row = (await orderCosts(h, orderId))[0]!;
    const stock = (await h.ownOps()).filter((op) => op.type === 'inventory.stock_received').at(-1)!;
    // What the server would sign: the movement's price, by the system's own user.
    const systemOp = (unitCost: number): SignedOperation => ({
      ...stock,
      type: 'inventory.stock_costed',
      entityType: 'inventory_cost',
      entityId: row.movementId,
      userId: SYSTEM_USER,
      payload: { itemId: lcd, unitCost },
    });
    return { lcd, orderId, billId, billed, row, systemOp };
  }

  test("the Kasir's delivery comes in unpriced; the server's price is what a bill save gives", async () => {
    const h = await harness(7320);
    const { lcd, billed, row } = await billedThenReceived(h);
    expect(row.unitCost).toBeNull();
    const expected = landedCosts([billed]).get(lcd)!;
    expect(
      await serverStockCost(h.db, { tenantId: h.tenantId, storeId: h.storeId }, row.movementId),
    ).toEqual({ itemId: lcd, unitCost: expected, totalCost: null });
  });

  test('the rule takes that price from the system author only, and nothing else', async () => {
    const h = await harness(7321);
    const { lcd, billed, systemOp } = await billedThenReceived(h);
    const price = landedCosts([billed]).get(lcd)!;
    const nobody = { holdsPermission: () => Promise.resolve(false) };
    await expect(
      h.checkRule(systemOp(price), undefined, { ...nobody, bySystem: true }),
    ).resolves.toBeUndefined();
    await expectRefused(
      h.checkRule(systemOp(price + 1), undefined, { ...nobody, bySystem: true }),
      'PERMISSION_DENIED',
      'inventory.refusal.costNotYours',
    );
    // The same op pushed by a device: its author may not price it.
    await expectRefused(
      h.checkRule(systemOp(price), undefined, nobody),
      'PERMISSION_DENIED',
      'inventory.refusal.costNotYours',
    );
  });

  test('no price when the bill is voided, or once someone priced the delivery', async () => {
    const h = await harness(7322);
    const { billId, row, orderId } = await billedThenReceived(h);
    await h.purchasing('voidBill', { billId, reason: 'Salah nota' }, h.ownerId);
    const scope = { tenantId: h.tenantId, storeId: h.storeId };
    expect(await serverStockCost(h.db, scope, row.movementId)).toBeNull();
    await h.runInventory('priceStock', { movementId: row.movementId, unitCost: 1 }, h.ownerId);
    expect((await orderCosts(h, orderId))[0]!.unitCost).toBe(1);
    expect(await serverStockCost(h.db, scope, row.movementId)).toBeNull();
  });
});

describe('Harga modal awal: the opening cost of stock that was counted, not bought', () => {
  async function counted(h: RepairHarness) {
    const { itemIds } = (await h.runInventory(
      'addItems',
      { items: [{ name: 'LCD Oppo A5s', counted: 5 }] },
      h.storeOwnerId,
    )) as { itemIds: string[] };
    return itemIds[0]!;
  }

  test('an owner sets it on counted stock with no cost; the average starts there', async () => {
    const h = await harness(7330);
    const itemId = await counted(h);
    const before = await cost(h, itemId);
    expect(before.average).toBeNull();
    expect(before.openingFrom).not.toBeNull();
    await h.runInventory('setOpeningCost', { itemId, unitCost: 150_000 }, h.ownerId);
    const after = await cost(h, itemId);
    expect(after).toMatchObject({ average: 150_000, unpriced: 0, openingFrom: null });
    const op = (await h.ownOps()).find((o) => o.type === 'inventory.opening_cost_set')!;
    expect(op).toMatchObject({
      entityType: 'inventory_cost',
      entityId: before.openingFrom,
      payload: { itemId, unitCost: 150_000 },
    });
  });

  test('only someone who reads costs, and only on a count of a part with no other cost', async () => {
    const h = await harness(7331);
    const itemId = await counted(h);
    await expectRefused(
      h.runInventory('setOpeningCost', { itemId, unitCost: 150_000 }, h.managerId),
      'PERMISSION_DENIED',
    );
    await h.runInventory('setOpeningCost', { itemId, unitCost: 150_000 }, h.ownerId);
    const op = (await h.ownOps()).find((o) => o.type === 'inventory.opening_cost_set')!;
    const { lcd, orderId } = await placed(h);
    await h.purchasing(
      'receiveOrder',
      { orderId, lines: [{ itemId: lcd, qty: 1, unitCost: 100 }] },
      h.storeOwnerId,
    );
    const count = (await h.ownOps()).filter((o) => o.type === 'inventory.stock_counted').at(-1)!;
    await expectRefused(
      h.checkRule({ ...op, entityId: count.entityId, payload: { itemId: lcd, unitCost: 5 } }),
      'VALIDATION_FAILED',
      'inventory.refusal.openingCostTaken',
    );
    const received = (await orderCosts(h, orderId))[0]!.movementId;
    await expectRefused(
      h.checkRule({ ...op, entityId: received, payload: { itemId: lcd, unitCost: 5 } }),
      'ENTITY_NOT_FOUND',
      'inventory.refusal.notCounted',
    );
  });

  test('a mistyped one is corrected on its count, also after a priced delivery', async () => {
    const h = await harness(7332);
    const { lcd, orderId } = await placed(h);
    await h.runInventory('setOpeningCost', { itemId: lcd, unitCost: 1_500_000 }, h.ownerId);
    const { opening } = await cost(h, lcd);
    expect(opening).toMatchObject({ unitCost: 1_500_000 });
    await h.purchasing(
      'receiveOrder',
      { orderId, lines: [{ itemId: lcd, qty: 3, unitCost: 190_000 }] },
      h.storeOwnerId,
    );
    await expectRefused(
      h.runInventory('setOpeningCost', { itemId: lcd, unitCost: 150_000 }, h.managerId),
      'PERMISSION_DENIED',
    );
    await h.runInventory('setOpeningCost', { itemId: lcd, unitCost: 150_000 }, h.ownerId);
    // (1 × 150.000 + 3 × 190.000) ÷ 4.
    expect(await cost(h, lcd)).toMatchObject({
      average: 180_000,
      openingFrom: null,
      opening: { movementId: opening!.movementId, unitCost: 150_000 },
    });
    // The server takes the correction, and still no first price on a later count.
    const ops = await h.ownOps();
    const fixed = ops.filter((o) => o.type === 'inventory.opening_cost_set').at(-1)!;
    await expect(h.checkRule(fixed)).resolves.toBeUndefined();
    await h.runInventory('countStock', { counts: [{ itemId: lcd, counted: 5 }] }, h.ownerId);
    const later = (await h.ownOps()).filter((o) => o.type === 'inventory.stock_counted').at(-1)!;
    await expectRefused(
      h.checkRule({ ...fixed, entityId: later.entityId }),
      'VALIDATION_FAILED',
      'inventory.refusal.openingCostTaken',
    );
  });

  test('the fold: a priced count starts the average, a later delivery mixes in', () => {
    const base = { place: 'stock', fromPlace: null, useKind: null, useId: null } as const;
    const fold = foldCost(
      [
        { ...base, id: 'a', at: 1, kind: 'counted', qty: 5, counted: 5, unitCost: 100 },
        { ...base, id: 'b', at: 2, kind: 'taken', qty: -1, counted: null, unitCost: null },
        { ...base, id: 'c', at: 3, kind: 'received', qty: 4, counted: null, unitCost: 200 },
      ],
      OWN_ITEM,
    );
    expect(fold.at.get('b')).toBe(100);
    // (4 × 100 + 4 × 200) ÷ 8 = 150.
    expect(fold.average).toBe(150);
  });
});

describe('pieces settled one after another', () => {
  test('slices and what is still left add up to the whole worth, to the rupiah', () => {
    // A last piece out took the odd rupiah: 3 pieces left on a return at 46.019.
    const worth = 46_019;
    const first = sliceOf(worth, 3, 0, 1);
    const second = sliceOf(worth, 3, 1, 1);
    const left = shareOf(worth, 1, 3);
    expect(first + second + left).toBe(worth);
    expect(sliceOf(worth, 3, 0, 3)).toBe(worth);
    // Asking for more than is out takes what is out, never more.
    expect(sliceOf(worth, 3, 2, 5)).toBe(left);
  });
});

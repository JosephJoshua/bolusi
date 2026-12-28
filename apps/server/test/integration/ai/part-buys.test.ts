// "Terakhir beli LCD A15 berapa, dari siapa?" (docs/ai.md, "Answering a question"): the price of one
// piece on the nota, its supplier and day, for whoever may read what the stock cost.
import { afterEach, beforeEach, expect, test } from 'vitest';

import { uuidv7 } from '../../../src/uuidv7.js';
import { makeIdentityHarness, type IdentityHarness } from '../../helpers/identity-app.js';
import {
  askIn,
  askShop,
  NOV30,
  scriptedAi,
  seedGoods,
  toolResults,
  type ScriptedAi,
} from './asking.js';

const DAY = 86_400_000;

let h: IdentityHarness;
let model: ScriptedAi;
let shop: Awaited<ReturnType<typeof askShop>>;
beforeEach(async () => {
  model = scriptedAi();
  h = await makeIdentityHarness({ deps: () => ({ ai: model.ai }) });
  h.clock.set(NOV30);
  shop = await askShop(h);
});
afterEach(async () => {
  await h.close();
});

/** The part's delivery of four days ago came on an order from this supplier, with this price on its nota. */
async function billed(
  itemId: string,
  supplier: string,
  ...prices: readonly number[]
): Promise<string> {
  const { tenantId, owner, storeA } = shop;
  const { useId } = await h.idb.db
    .selectFrom('inventoryMovements')
    .select('useId')
    .where('itemId', '=', itemId)
    .where('at', '=', String(NOV30 - 4 * DAY))
    .executeTakeFirstOrThrow();
  const [supplierId, orderId] = [uuidv7(), uuidv7()];
  const stamp = String(NOV30 - 4 * DAY);
  const written = { createdAt: stamp, createdBy: owner, updatedAt: stamp, updatedBy: owner };
  const { db } = h.idb;
  await db
    .insertInto('purchasingSuppliers')
    .values({ id: supplierId, tenantId, name: supplier, archived: 0, ...written })
    .execute();
  await db
    .insertInto('purchasingOrders')
    .values({
      id: orderId,
      tenantId,
      storeId: storeA,
      orderNumber: 'PO-1',
      supplierId,
      status: 'ordered',
      createdAt: stamp,
      createdBy: owner,
      updatedAt: stamp,
    })
    .execute();
  await db
    .insertInto('purchasingReceipts')
    .values({ id: useId!, tenantId, storeId: storeA, orderId, at: stamp, userId: owner })
    .execute();
  let billId = '';
  for (const [at, unitPrice] of prices.entries()) {
    billId = uuidv7();
    await db
      .insertInto('purchasingBills')
      .values({
        id: billId,
        tenantId,
        storeId: storeA,
        orderId,
        billNumber: `TG-${String(at + 1)}`,
        supplierId,
        billedOn: stamp,
        charges: '45000',
        status: 'open',
        voidedAt: null,
        ...written,
      })
      .execute();
    await db
      .insertInto('purchasingBillLines')
      .values({
        billId,
        position: 0,
        tenantId,
        itemId,
        itemName: 'LCD',
        qty: 1,
        packSize: 10,
        unitPrice: String(unitPrice),
      })
      .execute();
  }
  return billId;
}

const ask = async (userId: string, args: object) => {
  model.script.push([['last_buys', args]]);
  const { body } = await askIn(h, shop.device.token, userId, 'terakhir beli LCD A15 berapa?');
  return { body, told: toolResults(model.calls.at(-1)!).at(-1) as Record<string, unknown> };
};

test('the last buys of a part are told with their price, supplier and day, the newest first', async () => {
  const lcd = await seedGoods(h, shop, 'LCD Samsung A15', [
    { storeId: shop.storeB, rp: 150_000, daysAgo: 60 },
    { storeId: shop.storeB, rp: 155_000, daysAgo: 40 },
    { storeId: shop.storeB, rp: 160_000, daysAgo: 20 },
    { storeId: shop.storeA, rp: 189_500, daysAgo: 4 },
    { storeId: shop.storeA, rp: 999_000, daysAgo: 2, voided: true },
    { storeId: shop.storeA, rp: 120_000, daysAgo: 1, useKind: 'transfer_arrival' },
  ]);
  await seedGoods(h, shop, 'LCD Samsung A15 5G', []);
  const billId = await billed(lcd, 'Mitra Ponsel', 1_850_000);
  const { body, told } = await ask(shop.owner, { words: 'lcd a15' });
  expect(told).toMatchObject({
    found: 3,
    noDelivery: ['LCD Samsung A15 5G'],
    rows: [
      { title: 'LCD Samsung A15', Rp: 185_000, day: '2026-11-26', store: 'Sorong Kota' },
      { Rp: 160_000, store: 'Sentani', facts: ['Tanpa catatan supplier', '5 buah'] },
      { Rp: 155_000 },
    ],
  });
  expect(body.sources).toMatchObject([
    {
      kind: 'buys',
      rows: [
        {
          facts: ['Dari Mitra Ponsel', '5 buah'],
          record: { kind: 'purchasing.bill', id: billId },
        },
        { record: { kind: 'inventory.item', id: lcd } },
        {},
      ],
    },
  ]);
  const from = await ask(shop.owner, { words: 'lcd a15', supplier: 'mitra' });
  expect(from.told).toMatchObject({ found: 1, rows: [{ Rp: 185_000 }] });
});

test('notas of one order at two prices say nothing of one delivery: its own cost does', async () => {
  const lcd = await seedGoods(h, shop, 'LCD Samsung A15', [
    { storeId: shop.storeA, rp: 150_000, daysAgo: 4 },
  ]);
  await billed(lcd, 'Mitra Ponsel', 1_000_000, 1_200_000);
  const { told } = await ask(shop.owner, { words: 'lcd a15' });
  expect(told).toMatchObject({ rows: [{ Rp: 150_000, facts: ['Dari Mitra Ponsel', '5 buah'] }] });
});

test('one that came in before its price was recorded is told so, not as never bought', async () => {
  await seedGoods(h, shop, 'LCD Samsung A15', [
    { storeId: shop.storeA, rp: 150_000, daysAgo: 9 },
    { storeId: shop.storeA, rp: null, daysAgo: 2 },
  ]);
  const { told } = await ask(shop.owner, { words: 'lcd a15' });
  expect(told).toMatchObject({
    found: 2,
    rows: [{ facts: expect.arrayContaining(['Harga belum dicatat']) }, { Rp: 150_000 }],
  });
  const other = await ask(shop.owner, { words: 'lcd a15', supplier: 'sumber' });
  expect(other.told).toMatchObject({ found: 0, noneFromThisSupplier: ['LCD Samsung A15'] });
});

test('one who may not read what the stock cost is told so, and nothing of it', async () => {
  await seedGoods(h, shop, 'LCD Samsung A15', [{ storeId: shop.storeA, rp: 150_000, daysAgo: 6 }]);
  const { told, body } = await ask(shop.manager, { words: 'lcd a15' });
  expect(told).toEqual({ error: expect.stringContaining('not allowed') });
  expect(body.sources).toEqual([]);
});

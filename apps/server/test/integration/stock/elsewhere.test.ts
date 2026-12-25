// Stok di toko lain over HTTP: a staff member who reads Barang at one store sees how many of a part
// every store holds now, counted from its last count; never a cost, and never another business's.
import { slowItems } from '@bolusi/modules/inventory';
import type { StockElsewhereRes } from '@bolusi/schemas';
import { afterEach, beforeEach, expect, test } from 'vitest';

import { uuidv7 } from '../../../src/uuidv7.js';
import {
  asPerson,
  makeIdentityHarness,
  provision,
  seedDevice,
  seedUser,
  type IdentityHarness,
} from '../../helpers/identity-app.js';

let h: IdentityHarness;
beforeEach(async () => {
  h = await makeIdentityHarness();
});
afterEach(async () => {
  await h.close();
});

const T0 = Date.UTC(2026, 10, 1, 1);
let n = 0;

async function setup() {
  const p = await provision(h, {
    tenantName: 'T',
    storeNames: ['Sorong Kota', 'Sentani', 'Gudang Jakarta'],
    ownerName: 'O',
    ownerLogin: `o-${Math.random()}`,
  });
  const [storeA, storeB, storeC] = p.storeIds as [string, string, string];
  const device = await seedDevice(h, { tenantId: p.tenantId, storeId: storeA });
  const cashier = await seedUser(h, {
    tenantId: p.tenantId,
    name: 'K',
    storeIds: [storeA],
    roleKeys: ['cashier'],
  });
  const item = async (name: string) => {
    const id = uuidv7(T0 + (n += 1));
    await h.idb.db
      .insertInto('inventoryItems')
      .values({
        id,
        tenantId: p.tenantId,
        name,
        nameAuto: 0,
        archived: 0,
        fieldValues: '{}',
        createdAt: String(T0),
        createdBy: p.ownerUserId,
        updatedAt: String(T0),
        updatedBy: p.ownerUserId,
      })
      .execute();
    return id;
  };
  const move = (
    storeId: string,
    itemId: string,
    kind: string,
    qty: number,
    at: number,
    extra: { place?: string; fromPlace?: string; counted?: number } = {},
  ) =>
    h.idb.db
      .insertInto('inventoryMovements')
      .values({
        id: uuidv7(at + (n += 1)),
        tenantId: p.tenantId,
        storeId,
        itemId,
        kind,
        qty,
        at: String(at),
        userId: p.ownerUserId,
        ...(extra.place === undefined ? {} : { place: extra.place }),
        ...(extra.fromPlace === undefined ? {} : { fromPlace: extra.fromPlace }),
        ...(extra.counted === undefined ? {} : { counted: extra.counted }),
      })
      .execute();
  const ask = async (userId: string, itemIds: readonly string[]) => {
    const res = await h.app.request('http://srv.test/v1/ai/stock/elsewhere', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${device.token}`,
        ...(await asPerson(h, device.token, userId)),
      },
      body: JSON.stringify({ itemIds }),
    });
    return { status: res.status, body: (await res.json()) as StockElsewhereRes };
  };
  return { p, storeA, storeB, storeC, cashier, item, move, ask };
}

test('a cashier sees every store’s pieces of a part, from the last count on, and no cost', async () => {
  const { storeA, storeB, storeC, cashier, item, move, ask } = await setup();
  const lcd = await item('LCD A14');
  await move(storeA, lcd, 'received', 2, T0 + 1000);
  await move(storeB, lcd, 'received', 10, T0 + 1000);
  await move(storeB, lcd, 'sold', -3, T0 + 2000);
  // Counted 4 after the sale; one more taken after the count.
  await move(storeB, lcd, 'counted', 0, T0 + 3000, { counted: 4 });
  await move(storeB, lcd, 'taken', -1, T0 + 4000);
  // One broken one moved to Rusak leaves the shelf.
  await move(storeB, lcd, 'moved', 1, T0 + 5000, { place: 'rusak', fromPlace: 'stock' });

  const { status, body } = await ask(cashier, [lcd]);
  expect(status).toBe(200);
  const held = new Map(body.stores.map((store) => [store.id, store.items[0]?.onHand]));
  expect(held.get(storeA)).toBe(2);
  expect(held.get(storeB)).toBe(2);
  expect(held.get(storeC)).toBe(0);
  expect(body.stores.map((store) => store.name).sort()).toEqual([
    'Gudang Jakarta',
    'Sentani',
    'Sorong Kota',
  ]);
  expect(JSON.stringify(body)).not.toMatch(/cost/i);
});

test('a part lies still after 90 days with nothing but counts, the same as "Lama tidak keluar"', async () => {
  const { p, storeA, storeB, storeC, cashier, item, move, ask } = await setup();
  const lcd = await item('LCD A14');
  const day = 86_400_000;
  h.clock.set(T0 + 100 * day);
  // Sorong: untouched since, though counted last week. Sentani: sold one last week. Gudang: sold out.
  await move(storeA, lcd, 'received', 5, T0);
  await move(storeA, lcd, 'counted', 0, T0 + 93 * day, { counted: 5 });
  await move(storeB, lcd, 'received', 5, T0);
  await move(storeB, lcd, 'sold', -1, T0 + 93 * day);
  await move(storeC, lcd, 'received', 1, T0);
  await move(storeC, lcd, 'sold', -1, T0 + 1000);

  const { body } = await ask(cashier, [lcd]);
  const idle = new Map(body.stores.map((store) => [store.id, store.items[0]?.idle]));
  expect(idle).toEqual(
    new Map([
      [storeA, true],
      [storeB, false],
      [storeC, false],
    ]),
  );
  for (const storeId of [storeA, storeB, storeC]) {
    const slow = await slowItems(
      { db: h.idb.db as never, tenantId: p.tenantId, storeId },
      T0 + 100 * day,
    );
    expect(slow.has(lcd)).toBe(idle.get(storeId));
  }
});

test('what open requests already ask of a store is told, not the answered ones', async () => {
  const { p, storeA, storeB, cashier, item, ask } = await setup();
  const lcd = await item('LCD A14');
  const request = (qty: number, closedAs: string | null) =>
    h.idb.db
      .insertInto('inventoryStockRequests')
      .values({
        id: uuidv7(T0 + (n += 1)),
        tenantId: p.tenantId,
        storeId: storeA,
        fromStoreId: storeB,
        linesJson: JSON.stringify([{ itemId: lcd, qty }]),
        createdAt: String(T0),
        createdBy: p.ownerUserId,
        closedAs,
      })
      .execute();
  await request(3, null);
  await request(2, null);
  await request(4, 'declined');
  const { body } = await ask(cashier, [lcd]);
  const asked = new Map(body.stores.map((store) => [store.id, store.items[0]?.asked]));
  expect(asked.get(storeB)).toBe(5);
  expect(asked.get(storeA)).toBe(0);
});

test('a part only ever counted is idle from its first count, not from the moment it is added', async () => {
  const { p, storeA, storeB, move, item, ask, cashier } = await setup();
  const lcd = await item('LCD A14');
  const day = 86_400_000;
  h.clock.set(T0 + 100 * day);
  await move(storeA, lcd, 'counted', 0, T0, { counted: 5 });
  await move(storeB, lcd, 'counted', 0, T0 + 99 * day, { counted: 5 });
  const { body } = await ask(cashier, [lcd]);
  const idle = new Map(body.stores.map((store) => [store.id, store.items[0]?.idle]));
  expect([idle.get(storeA), idle.get(storeB)]).toEqual([true, false]);
  for (const storeId of [storeA, storeB]) {
    const slow = await slowItems(
      { db: h.idb.db as never, tenantId: p.tenantId, storeId },
      T0 + 100 * day,
    );
    expect(slow.has(lcd)).toBe(idle.get(storeId));
  }
});

test('another business’s person, or someone without Barang, reads nothing', async () => {
  const { p, storeA, item, ask } = await setup();
  const lcd = await item('LCD A14');
  const other = await provision(h, {
    tenantName: 'U',
    storeNames: ['Lain'],
    ownerName: 'X',
    ownerLogin: `x-${Math.random()}`,
  });
  expect((await ask(other.ownerUserId, [lcd])).status).toBeGreaterThanOrEqual(400);
  const nobody = await seedUser(h, {
    tenantId: p.tenantId,
    name: 'N',
    storeIds: [storeA],
    roleKeys: [],
  });
  expect((await ask(nobody, [lcd])).status).toBe(403);
});

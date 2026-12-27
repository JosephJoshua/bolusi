// "Tutup toko": a store closes once no customer phone, stock, cash or device is left there, and only
// the main owner closes one. A closed store takes nothing new, a store never used is taken away, and
// a closed one opens again.
import { afterEach, beforeEach, expect, test } from 'vitest';

import type { CloseStoreRes, StoreClosingRes } from '@bolusi/schemas';

import { seedShopRecords } from '../../eval/shop-records.js';
import {
  makeIdentityHarness,
  provision,
  roleIdOf,
  seedControlSession,
  seedDevice,
  seedUser,
  type IdentityHarness,
} from '../helpers/identity-app.js';
import { uuidv7 } from '../../src/uuidv7.js';

let h: IdentityHarness;
beforeEach(async () => {
  h = await makeIdentityHarness();
});
afterEach(async () => {
  await h.close();
});

const NOTHING = {
  devices: 0,
  servisan: 0,
  bookings: 0,
  items: 0,
  transfers: 0,
  cash: 0,
  deposits: 0,
  refunds: 0,
  opnames: 0,
  approvals: 0,
  held: 0,
  orders: 0,
  returns: 0,
};

async function setup() {
  const p = await provision(h, {
    tenantName: 'T',
    storeNames: ['Toko Sentani', 'Toko Abepura'],
    ownerName: 'O',
    ownerLogin: `o-${Math.random()}`,
  });
  const [storeA, storeB] = p.storeIds as [string, string];
  const storeOwner = await seedUser(h, {
    tenantId: p.tenantId,
    name: 'SO',
    storeIds: [storeA, storeB],
    roleKeys: ['store_owner'],
  });
  return {
    p,
    storeA,
    storeB,
    storeOwnerId: storeOwner,
    owner: await seedControlSession(h, { tenantId: p.tenantId, userId: p.ownerUserId }),
    storeOwner: await seedControlSession(h, { tenantId: p.tenantId, userId: storeOwner }),
  };
}

async function call(token: string, method: string, path: string, body?: unknown) {
  return h.app.request(`http://srv.test/v1/${path}`, {
    method,
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
}

async function closing(token: string, storeId: string): Promise<StoreClosingRes> {
  const res = await call(token, 'GET', `tenant/stores/${storeId}/closing`);
  expect(res.status).toBe(200);
  return (await res.json()) as StoreClosingRes;
}

async function close(token: string, storeId: string, remove = false): Promise<CloseStoreRes> {
  const res = await call(token, 'POST', `tenant/stores/${storeId}/close`, { remove });
  expect(res.status).toBe(200);
  return (await res.json()) as CloseStoreRes;
}

async function closedAt(storeId: string): Promise<unknown> {
  const row = await h.idb.db
    .selectFrom('stores')
    .select('closedAt')
    .where('id', '=', storeId)
    .executeTakeFirst();
  return row === undefined ? 'gone' : row.closedAt;
}

async function audited(action: string): Promise<string[]> {
  const rows = await h.idb.db
    .selectFrom('identityAudit')
    .select('entityId')
    .where('action', '=', action)
    .execute();
  return rows.map((row) => row.entityId!);
}

test('phones, stock, cash and devices keep a store open, and nothing of it changes', async () => {
  const { p, storeA, storeB, owner } = await setup();
  const now = h.clock.now();
  const staff = [
    await seedUser(h, {
      tenantId: p.tenantId,
      name: 'Andi',
      storeIds: [storeA],
      roleKeys: ['technician'],
    }),
    await seedUser(h, {
      tenantId: p.tenantId,
      name: 'Rina',
      storeIds: [storeA],
      roleKeys: ['cashier'],
    }),
  ] as const;
  const item = { id: uuidv7(), name: 'LCD Samsung A15' };
  const made = { createdBy: p.ownerUserId, createdAt: String(now) };
  await h.idb.db
    .insertInto('inventoryItems')
    .values({
      ...item,
      tenantId: p.tenantId,
      nameAuto: 0,
      archived: 0,
      fieldValues: '{}',
      ...made,
      updatedBy: p.ownerUserId,
      updatedAt: String(now),
    })
    .execute();
  await seedShopRecords(h.idb.db, {
    tenantId: p.tenantId,
    stores: [storeA, storeB],
    storeNames: ['Toko Sentani', 'Toko Abepura'],
    owner: p.ownerUserId,
    staff,
    item,
    now,
  });
  await h.idb.db
    .insertInto('inventoryMovements')
    .values({
      id: uuidv7(),
      tenantId: p.tenantId,
      storeId: storeA,
      itemId: item.id,
      kind: 'received',
      qty: 3,
      at: String(now),
      userId: p.ownerUserId,
    })
    .execute();
  const phone = await seedDevice(h, { tenantId: p.tenantId, storeId: storeA });

  const left = await closing(owner, storeA);
  expect(left).toMatchObject({ lastOpen: false, neverUsed: false, devices: 1, items: 1 });
  expect(left.servisan).toBeGreaterThan(0);
  expect(left.cash).toBeGreaterThan(0);

  expect(await close(owner, storeA)).toStrictEqual({ done: false, left });
  expect(await close(owner, storeA, true)).toStrictEqual({ done: false, left });
  expect(await closedAt(storeA)).toBeNull();
  expect(await audited('store.closed')).toStrictEqual([]);
  expect(
    (
      await h.app.request('http://srv.test/v1/devices/me/bundle', {
        headers: { Authorization: `Bearer ${phone.token}` },
      })
    ).status,
  ).toBe(200);
});

test('a phone another store sent here keeps it open before anyone takes it in', async () => {
  const { p, storeA, storeB, owner } = await setup();
  const now = h.clock.now();
  await h.idb.db
    .insertInto('repairStoreJobs')
    .values({
      id: uuidv7(),
      tenantId: p.tenantId,
      storeId: storeA,
      toStoreId: storeB,
      sentBy: p.ownerUserId,
      sentAt: String(now),
    })
    .execute();
  expect(await closing(owner, storeB)).toMatchObject({ ...NOTHING, servisan: 1 });
  expect((await close(owner, storeB)).done).toBe(false);
});

test('a count, an order and work waiting for the owner keep it open', async () => {
  const { p, storeA, storeB, owner } = await setup();
  const { tenantId, ownerUserId: by } = p;
  const at = String(h.clock.now());
  const device = await seedDevice(h, { tenantId, storeId: storeA });
  const supplierId = uuidv7();
  await h.idb.db
    .insertInto('inventoryOpnames')
    .values({
      id: uuidv7(),
      tenantId,
      storeId: storeB,
      opnameNumber: 'OP-1',
      stage: 'submitted',
      startedAt: at,
      startedBy: by,
      missingAsZero: 0,
    })
    .execute();
  await h.idb.db
    .insertInto('purchasingSuppliers')
    .values({
      id: supplierId,
      tenantId,
      name: 'Sumber Jaya',
      archived: 0,
      createdAt: at,
      createdBy: by,
      updatedAt: at,
      updatedBy: by,
    })
    .execute();
  await h.idb.db
    .insertInto('purchasingOrders')
    .values(
      (['draft', 'ordered'] as const).map((status, n) => ({
        id: uuidv7(),
        tenantId,
        storeId: storeB,
        supplierId,
        orderNumber: `PO-${String(n)}`,
        status,
        createdAt: at,
        createdBy: by,
        updatedAt: at,
      })),
    )
    .execute();
  await h.idb.db
    .insertInto('heldOperations')
    .values({
      id: uuidv7(),
      tenantId,
      storeId: storeB,
      deviceId: device.deviceId,
      userId: by,
      type: 'notes.note_created',
      entityType: 'note',
      entityId: uuidv7(),
      seq: '1',
      op: '{}',
      opAt: at,
      heldAt: at,
    })
    .execute();
  // A draft order went to nobody, so it holds nothing up.
  expect(await closing(owner, storeB)).toMatchObject({
    ...NOTHING,
    opnames: 1,
    orders: 1,
    held: 1,
  });
  expect((await close(owner, storeB)).done).toBe(false);
});

test('an empty store closes, takes nothing new, and opens again', async () => {
  const { p, storeA, storeB, owner } = await setup();
  const device = await seedDevice(h, { tenantId: p.tenantId, storeId: storeA });
  const andi = await seedUser(h, {
    tenantId: p.tenantId,
    name: 'Andi',
    storeIds: [storeB],
    roleKeys: ['technician'],
  });

  expect(await closing(owner, storeB)).toStrictEqual({
    ...NOTHING,
    lastOpen: false,
    neverUsed: false,
  });
  expect((await close(owner, storeB)).done).toBe(true);
  // Asked again after its answer was lost.
  expect((await close(owner, storeB)).done).toBe(true);
  expect(await audited('store.closed')).toStrictEqual([storeB]);

  const bundleStore = async () => {
    const res = await h.app.request('http://srv.test/v1/devices/me/bundle', {
      headers: { Authorization: `Bearer ${device.token}` },
    });
    const { bundle } = (await res.json()) as {
      bundle: { stores: { id: string; closed?: boolean }[] };
    };
    return bundle.stores.find((store) => store.id === storeB);
  };
  expect(await bundleStore()).toMatchObject({ closed: true });

  const technician = await roleIdOf(h, p.tenantId, 'technician');
  // Nobody joins it; who worked there already stays.
  const join = (storeIds: string[]) =>
    call(owner, 'POST', 'users', {
      name: 'Baru',
      loginIdentifier: null,
      password: null,
      storeIds,
      roleIds: [technician],
      pinVerifier: null,
    });
  expect((await join([storeA, storeB])).status).toBe(403);
  expect((await join([storeA])).status).toBe(201);
  expect(
    await h.idb.db.selectFrom('userStores').select('storeId').where('userId', '=', andi).execute(),
  ).toStrictEqual([{ storeId: storeB }]);

  // The business keeps one open store.
  await h.idb.db.deleteFrom('devices').where('storeId', '=', storeA).execute();
  expect(await close(owner, storeA)).toMatchObject({ done: false, left: { lastOpen: true } });

  expect((await call(owner, 'POST', `tenant/stores/${storeB}/reopen`)).status).toBe(200);
  expect(await closedAt(storeB)).toBeNull();
  expect(await audited('store.reopened')).toStrictEqual([storeB]);
});

test('a store never used is taken away with nothing left behind', async () => {
  const { p, owner } = await setup();
  const made = (await (
    await call(owner, 'POST', 'tenant/stores', { name: 'Toko Salah', kind: 'store' })
  ).json()) as { store: { id: string } };
  const { id } = made.store;
  expect(await closing(owner, id)).toStrictEqual({ ...NOTHING, lastOpen: false, neverUsed: true });
  expect((await close(owner, id, true)).done).toBe(true);
  expect(await closedAt(id)).toBe('gone');
  expect(await audited('store.removed')).toStrictEqual([id]);
  // Its name is free again.
  expect(
    (await call(owner, 'POST', 'tenant/stores', { name: 'Toko Salah', kind: 'store' })).status,
  ).toBe(201);
  expect(p.storeIds).not.toContain(id);
});

test('refused: anyone but the main owner, and a store that is not there', async () => {
  const { storeA, storeB, owner, storeOwner } = await setup();
  for (const [token, id] of [
    [storeOwner, storeB],
    [owner, 'not-a-store'],
    [owner, uuidv7()],
  ] as const) {
    expect((await call(token, 'GET', `tenant/stores/${id}/closing`)).status).toBe(403);
    expect((await call(token, 'POST', `tenant/stores/${id}/close`, { remove: false })).status).toBe(
      403,
    );
    expect((await call(token, 'POST', `tenant/stores/${id}/reopen`)).status).toBe(403);
  }
  expect(await closedAt(storeA)).toBeNull();
  expect(await closedAt(storeB)).toBeNull();
});

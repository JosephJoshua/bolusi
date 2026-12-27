// "Tambah toko": only the main owner adds a store (a shop, a Gudang that sells, or a Gudang that
// only keeps stock) or renames one; the main owners become its members so they can set up its
// devices; names stay unique whatever the case; every change is audited and reaches devices with
// their bundle.
import { afterEach, beforeEach, expect, test } from 'vitest';

import {
  makeIdentityHarness,
  provision,
  seedControlSession,
  seedDevice,
  seedUser,
  type IdentityHarness,
} from '../helpers/identity-app.js';

let h: IdentityHarness;
beforeEach(async () => {
  h = await makeIdentityHarness();
});
afterEach(async () => {
  await h.close();
});

async function setup() {
  const p = await provision(h, {
    tenantName: 'T',
    storeNames: ['Toko Sentani'],
    ownerName: 'O',
    ownerLogin: `o-${Math.random()}`,
  });
  const storeA = p.storeIds[0]!;
  const storeOwner = await seedUser(h, {
    tenantId: p.tenantId,
    name: 'SO',
    storeIds: [storeA],
    roleKeys: ['store_owner'],
  });
  return {
    p,
    storeA,
    owner: await seedControlSession(h, { tenantId: p.tenantId, userId: p.ownerUserId }),
    storeOwner: await seedControlSession(h, { tenantId: p.tenantId, userId: storeOwner }),
  };
}

async function call(token: string, method: string, path: string, body: unknown) {
  return h.app.request(`http://srv.test/v1/tenant/stores${path}`, {
    method,
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify(body),
  });
}

async function bundleStores(token: string) {
  const res = await h.app.request('http://srv.test/v1/devices/me/bundle', {
    headers: { Authorization: `Bearer ${token}` },
  });
  return (
    (await res.json()) as { bundle: { stores: { id: string; name: string; kind?: string }[] } }
  ).bundle.stores;
}

test('a store added again after its answer was lost is the same store', async () => {
  const { p, owner } = await setup();
  const asked = {
    name: 'Toko Abepura',
    kind: 'store',
    key: '0190a000-0000-7000-8000-0000000000aa',
  };
  const first = await call(owner, 'POST', '', asked);
  const again = await call(owner, 'POST', '', asked);
  expect([first.status, again.status]).toEqual([201, 201]);
  const id = async (res: Response) => ((await res.json()) as { store: { id: string } }).store.id;
  expect(await id(again)).toBe(await id(first));
  const rows = await h.idb.db
    .selectFrom('stores')
    .select('id')
    .where('tenantId', '=', p.tenantId)
    .where('name', '=', 'Toko Abepura')
    .execute();
  expect(rows).toHaveLength(1);
  // Another request for the same name is refused as before.
  expect((await call(owner, 'POST', '', { name: 'Toko Abepura', kind: 'store' })).status).not.toBe(
    201,
  );
});

test('the main owner adds a Gudang: its kind, the owner belongs to it, audited, on every device', async () => {
  const { p, storeA, owner } = await setup();
  const device = await seedDevice(h, { tenantId: p.tenantId, storeId: storeA });

  const res = await call(owner, 'POST', '', { name: '  Gudang Jakarta ', kind: 'warehouse_only' });
  expect(res.status).toBe(201);
  const { store } = (await res.json()) as { store: { id: string; name: string; kind: string } };
  expect(store).toMatchObject({ name: 'Gudang Jakarta', kind: 'warehouse_only' });

  const row = await h.idb.db
    .selectFrom('stores')
    .select(['name', 'kind', 'tenantId'])
    .where('id', '=', store.id)
    .executeTakeFirstOrThrow();
  expect(row).toStrictEqual({
    name: 'Gudang Jakarta',
    kind: 'warehouse_only',
    tenantId: p.tenantId,
  });

  // The main owner can set up a device there: they are one of its people.
  const members = await h.idb.db
    .selectFrom('userStores')
    .select('userId')
    .where('storeId', '=', store.id)
    .execute();
  expect(members.map((m) => m.userId)).toStrictEqual([p.ownerUserId]);

  const audit = await h.idb.db
    .selectFrom('identityAudit')
    .select(['actorUserId', 'entityId'])
    .where('action', '=', 'store.created')
    .execute();
  expect(audit).toStrictEqual([{ actorUserId: p.ownerUserId, entityId: store.id }]);

  expect((await bundleStores(device.token)).find((s) => s.id === store.id)).toStrictEqual({
    id: store.id,
    name: 'Gudang Jakarta',
    kind: 'warehouse_only',
  });
});

test('the main owner renames a store; its kind stays', async () => {
  const { p, storeA, owner } = await setup();
  const device = await seedDevice(h, { tenantId: p.tenantId, storeId: storeA });

  const res = await call(owner, 'PATCH', `/${storeA}`, { name: 'Toko Abepura' });
  expect(res.status).toBe(200);
  expect((await bundleStores(device.token)).find((s) => s.id === storeA)).toMatchObject({
    name: 'Toko Abepura',
    kind: 'store',
  });
  const audit = await h.idb.db
    .selectFrom('identityAudit')
    .select(['before', 'after'])
    .where('action', '=', 'store.renamed')
    .executeTakeFirstOrThrow();
  expect(audit).toMatchObject({
    before: { name: 'Toko Sentani' },
    after: { name: 'Toko Abepura' },
  });
});

test('refused: a taken name, a blank name, an unknown kind or store, and anyone but the main owner', async () => {
  const { p, storeA, owner, storeOwner } = await setup();

  expect((await call(owner, 'POST', '', { name: 'toko sentani', kind: 'store' })).status).toBe(422);
  expect((await call(owner, 'POST', '', { name: '   ', kind: 'store' })).status).toBe(422);
  expect((await call(owner, 'POST', '', { name: 'Baru', kind: 'counter' })).status).toBe(422);
  expect((await call(storeOwner, 'POST', '', { name: 'Baru', kind: 'store' })).status).toBe(403);

  const made = (await (
    await call(owner, 'POST', '', { name: 'Toko Waena', kind: 'store' })
  ).json()) as { store: { id: string } };
  expect((await call(owner, 'PATCH', `/${made.store.id}`, { name: 'TOKO SENTANI' })).status).toBe(
    422,
  );
  // Its own name, in another case, is no clash.
  expect((await call(owner, 'PATCH', `/${storeA}`, { name: 'TOKO SENTANI' })).status).toBe(200);
  expect((await call(storeOwner, 'PATCH', `/${storeA}`, { name: 'Milik saya' })).status).toBe(403);
  expect((await call(owner, 'PATCH', '/not-a-store', { name: 'X' })).status).toBe(403);

  const stores = await h.idb.db
    .selectFrom('stores')
    .select('name')
    .where('tenantId', '=', p.tenantId)
    .orderBy('name')
    .execute();
  expect(stores.map((s) => s.name)).toStrictEqual(['TOKO SENTANI', 'Toko Waena']);
});

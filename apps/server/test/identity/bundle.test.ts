// Bundle build — the crown-jewel grants-tuple filtering (§5.2) and verifier minimization (§5.1).
// Fixture-first (T-14b): the store-2-only grant is asserted PRESENT in the DB before its absence
// from the store-1 bundle is believed — an empty directory would pass vacuously.
import { afterEach, beforeEach, expect, test } from 'vitest';

import { DeviceBundleSchema } from '@bolusi/schemas';

import {
  makeIdentityHarness,
  provision,
  roleIdOf,
  seedControlSession,
  seedDevice,
  seedUser,
  type IdentityHarness,
} from '../helpers/identity-app.js';

const NIL_DEVICE = '00000000-0000-0000-0000-000000000000';
const SALT_B64 = Buffer.alloc(16, 1).toString('base64');
const HASH_B64 = Buffer.alloc(32, 2).toString('base64');

let h: IdentityHarness;
beforeEach(async () => {
  h = await makeIdentityHarness();
});
afterEach(async () => {
  await h.close();
});

interface Provisioned {
  tenantId: string;
  s1: string;
  s2: string;
}

async function twoStoreTenant(): Promise<Provisioned> {
  const p = await provision(h, {
    tenantName: 'T',
    storeNames: ['Store One', 'Store Two'],
    ownerName: 'Owner',
    ownerLogin: `owner-${Date.now()}`,
  });
  return { tenantId: p.tenantId, s1: p.storeIds[0] as string, s2: p.storeIds[1] as string };
}

async function fetchBundle(
  token: string,
  query = '',
): Promise<{
  users: Array<{
    id: string;
    status: string;
    grants: Array<{ roleId: string; storeId: string | null }>;
    pinVerifier: unknown;
    away?: Array<{ from: number; to: number | null }>;
    excused?: Array<{ from: number; to: number | null }>;
    elsewhereUntil?: number | null;
    alsoAt?: string[];
  }>;
}> {
  const res = await h.app.request(`http://srv.test/v1/devices/me/bundle${query}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  expect(res.status).toBe(200);
  const body = (await res.json()) as { bundle: { users: never[] } };
  return body.bundle;
}

test('bundle grants-tuple filtering: a store-2-only grant never reaches the store-1 device', async () => {
  const { tenantId, s1, s2 } = await twoStoreTenant();
  const staffRole = await roleIdOf(h, tenantId, 'staff');
  const mainOwnerRole = await roleIdOf(h, tenantId, 'main_owner');

  // A user in BOTH stores with a store-scoped grant in each + one tenant-wide grant.
  const userId = await seedUser(h, {
    tenantId,
    name: 'Multi',
    storeIds: [s1, s2],
    roleKeys: ['staff'], // → (staff, s1) and (staff, s2)
  });
  await h.idb.db
    .insertInto('userRoles')
    .values({ tenantId, userId, roleId: mainOwnerRole, storeId: null })
    .execute();

  // FIXTURE PRESENCE FIRST (T-14b): the store-2 grant must provably EXIST, else "absent from the
  // store-1 bundle" is vacuous.
  const store2Grant = await h.idb.db
    .selectFrom('userRoles')
    .select(['roleId', 'storeId'])
    .where('userId', '=', userId)
    .where('storeId', '=', s2)
    .execute();
  expect(
    store2Grant,
    'store-2 grant fixture missing — the leak test would be vacuous',
  ).toHaveLength(1);

  const device = await seedDevice(h, { tenantId, storeId: s1 });
  const bundle = await fetchBundle(device.token);
  const multi = bundle.users.find((u) => u.id === userId);
  expect(multi).toBeDefined();

  const grantKeys = multi!.grants.map((g) => `${g.roleId}:${g.storeId ?? 'null'}`).sort();
  // Present: the store-1 grant + the tenant-wide grant.
  expect(grantKeys).toContain(`${staffRole}:${s1}`);
  expect(grantKeys).toContain(`${mainOwnerRole}:null`);
  // ABSENT: the store-2-only grant — the whole point.
  expect(grantKeys).not.toContain(`${staffRole}:${s2}`);
  expect(multi!.grants.some((g) => g.storeId === s2)).toBe(false);
});

test('an owner-role grant at another store reaches the device, so it knows whose PIN is the main owner’s', async () => {
  const { tenantId, s1, s2 } = await twoStoreTenant();
  const cashierRole = await roleIdOf(h, tenantId, 'cashier');
  const storeOwnerRole = await roleIdOf(h, tenantId, 'store_owner');
  const userId = await seedUser(h, {
    tenantId,
    name: 'Ana',
    storeIds: [s1, s2],
    roleKeys: ['cashier'],
  });
  // Cashier at both stores, store owner at store 2 only.
  await h.idb.db
    .insertInto('userRoles')
    .values({ tenantId, userId, roleId: storeOwnerRole, storeId: s2 })
    .execute();

  const device = await seedDevice(h, { tenantId, storeId: s1 });
  const ana = (await fetchBundle(device.token)).users.find((u) => u.id === userId)!;
  const grantKeys = ana.grants.map((g) => `${g.roleId}:${g.storeId ?? 'null'}`).sort();
  expect(grantKeys).toEqual([`${cashierRole}:${s1}`, `${storeOwnerRole}:${s2}`].sort());
});

test('a device that knows it is told who works at another store too, an older one is not', async () => {
  const { tenantId, s1, s2 } = await twoStoreTenant();
  const seed = (name: string, storeIds: string[]) =>
    seedUser(h, { tenantId, name, storeIds, roleKeys: ['cashier'] });
  const both = await seed('Ana', [s1, s2]);
  const here = await seed('Budi', [s1]);
  const device = await seedDevice(h, { tenantId, storeId: s1 });

  const res = await fetchBundle(device.token, '?knows=excused');
  expect(DeviceBundleSchema.safeParse(res).success).toBe(true);
  expect(res.users.find((u) => u.id === both)?.alsoAt).toEqual([s2]);
  expect(res.users.find((u) => u.id === here)).not.toHaveProperty('alsoAt');
  const older = await fetchBundle(device.token);
  expect(older.users.some((u) => 'alsoAt' in u)).toBe(false);
});

test('bundle verifier minimization: active in-store user carries the verifier; deactivated → null; out-of-store user absent', async () => {
  const { tenantId, s1, s2 } = await twoStoreTenant();

  // Active user in store 1 with a verifier.
  const active = await seedUser(h, {
    tenantId,
    name: 'Active',
    storeIds: [s1],
    roleKeys: ['staff'],
  });
  await writeVerifier(active, tenantId);

  // Deactivated user in store 1 with a (stored) verifier — must appear with pinVerifier: null.
  const deactivated = await seedUser(h, {
    tenantId,
    name: 'Gone',
    storeIds: [s1],
    roleKeys: ['staff'],
    status: 'deactivated',
  });
  await writeVerifier(deactivated, tenantId);

  // User only in store 2 — must not appear in the store-1 bundle at all.
  const otherStore = await seedUser(h, {
    tenantId,
    name: 'Elsewhere',
    storeIds: [s2],
    roleKeys: ['staff'],
  });

  const device = await seedDevice(h, { tenantId, storeId: s1 });
  const bundle = await fetchBundle(device.token);

  const activeUser = bundle.users.find((u) => u.id === active);
  expect(activeUser?.status).toBe('active');
  expect(activeUser?.pinVerifier).not.toBeNull();

  const deactivatedUser = bundle.users.find((u) => u.id === deactivated);
  expect(deactivatedUser?.status).toBe('deactivated');
  expect(deactivatedUser?.pinVerifier).toBeNull();

  expect(bundle.users.some((u) => u.id === otherStore)).toBe(false);
});

test('bundle etag flips when a directory mutation affects it', async () => {
  const { tenantId, s1 } = await twoStoreTenant();
  const device = await seedDevice(h, { tenantId, storeId: s1 });
  const first = await etagOf(device.token);

  await seedUser(h, { tenantId, name: 'New', storeIds: [s1], roleKeys: ['staff'] });
  const second = await etagOf(device.token);
  expect(second).not.toBe(first);
});

async function etagOf(token: string): Promise<string> {
  const res = await h.app.request('http://srv.test/v1/devices/me/bundle', {
    headers: { Authorization: `Bearer ${token}` },
  });
  return ((await res.json()) as { etag: string }).etag;
}

async function writeVerifier(userId: string, tenantId: string): Promise<void> {
  await h.idb.db
    .insertInto('userPinVerifiers')
    .values({
      userId,
      tenantId,
      algo: 'argon2id',
      salt: SALT_B64,
      params: { m: 32768, t: 3, p: 1 } as never,
      hash: HASH_B64,
      asOfTimestamp: 1n,
      asOfDeviceId: NIL_DEVICE,
      asOfSeq: 0n,
    })
    .execute();
}

// ── task 180: the server-emitted bundle round-trips through the CLIENT schema ──────────────────────
// Task 161 made the CLIENT parse the bundle at applyBundle with DeviceBundleSchema (fail-closed), but
// nothing asserted the SERVER emits a bundle that schema accepts. So a bundle the server considers
// valid but the client rejects (a >64-char permission id; a new field; a tightened client bound)
// would pass server CI and only fail at a real device's enrollment. This moves that DETECTION into
// server CI. The emitted permissionsSnapshot carries EVERY permission id (bundle.ts PERMISSIONS.map),
// so the round-trip exercises zPermissionId over the whole permission set — the maximal case.
test('the server-emitted bundle satisfies the client DeviceBundleSchema (task 180)', async () => {
  const { tenantId, s1 } = await twoStoreTenant();
  const device = await seedDevice(h, { tenantId, storeId: s1 });
  const res = await h.app.request('http://srv.test/v1/devices/me/bundle', {
    headers: { Authorization: `Bearer ${device.token}` },
  });
  expect(res.status).toBe(200);
  const { bundle } = (await res.json()) as { bundle: unknown };

  // FIXTURE PRESENCE FIRST (T-14b): a bundle carrying zero permissions would round-trip vacuously.
  const snapshot = (bundle as { permissionsSnapshot: Array<{ id: string }> }).permissionsSnapshot;
  expect(
    snapshot.length,
    'bundle carries no permissions — the round-trip would be vacuous',
  ).toBeGreaterThan(0);

  const parsed = DeviceBundleSchema.safeParse(bundle);
  expect(parsed.success, parsed.success ? '' : JSON.stringify(parsed.error.issues)).toBe(true);

  // FALSIFY (§2.11): the assertion is load-bearing, not a tautology — a permission id one char over
  // the client's 64-cap must make the SAME schema REJECT. This is exactly the drift the server-side
  // length cap (registry.ts, task 180) now prevents from ever reaching a real bundle.
  const drifted = structuredClone(bundle) as { permissionsSnapshot: Array<{ id: string }> };
  const overCapId = `notes.${'a'.repeat(60)}`; // 66 chars > 64
  expect(overCapId.length).toBeGreaterThan(64);
  const firstPerm = drifted.permissionsSnapshot[0];
  expect(firstPerm, 'no permission to mutate — falsify would be vacuous').toBeDefined();
  firstPerm!.id = overCapId;
  expect(DeviceBundleSchema.safeParse(drifted).success).toBe(false);
});

test('the bundle names every store of its business, and no other business’s', async () => {
  const { tenantId, s1, s2 } = await twoStoreTenant();
  const other = await provision(h, {
    tenantName: 'Other',
    storeNames: ['Elsewhere'],
    ownerName: 'Other owner',
    ownerLogin: `other-${Date.now()}`,
  });
  expect(other.storeIds).toHaveLength(1);
  const device = await seedDevice(h, { tenantId, storeId: s1 });
  const bundle = (await fetchBundle(device.token)) as unknown as {
    stores: { id: string; name: string; kind: string }[];
  };
  expect([...bundle.stores].sort((a, b) => a.name.localeCompare(b.name))).toEqual([
    { id: s1, name: 'Store One', kind: 'store' },
    { id: s2, name: 'Store Two', kind: 'store' },
  ]);
});

test('someone moved to another store stays named in the old one, with no role and no PIN there', async () => {
  const { tenantId, s1, s2 } = await twoStoreTenant();
  const userId = await seedUser(h, {
    tenantId,
    name: 'Rina',
    storeIds: [s1],
    roleKeys: ['cashier'],
  });
  await writeVerifier(userId, tenantId);
  const owner = await h.idb.db
    .selectFrom('users')
    .select('id')
    .where('tenantId', '=', tenantId)
    .where('name', '=', 'Owner')
    .executeTakeFirstOrThrow();
  const token = await seedControlSession(h, { tenantId, userId: owner.id });
  const old = await seedDevice(h, { tenantId, storeId: s1, enrolledBy: owner.id });
  const joined = await seedDevice(h, { tenantId, storeId: s2, enrolledBy: owner.id });
  const inBundle = async (device: { token: string }) =>
    (await fetchBundle(device.token)).users.find((user) => user.id === userId);
  const work = async (storeIds: string[]) => {
    h.clock.advance(60_000);
    const res = await h.app.request(`http://srv.test/v1/users/${userId}`, {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ storeIds }),
    });
    expect(res.status).toBe(200);
  };

  expect(await inBundle(joined)).toBeUndefined();
  await work([s2]);
  expect(await inBundle(old)).toMatchObject({
    name: 'Rina',
    status: 'deactivated',
    grants: [],
    pinVerifier: null,
  });
  expect(await inBundle(joined)).toMatchObject({ status: 'active', grants: [{ storeId: s2 }] });
  expect((await inBundle(joined))?.pinVerifier).not.toBeNull();

  // Back at the old store as well: a person of both, and when they were away is kept.
  await work([s1, s2]);
  const again = await inBundle(old);
  expect(again).toMatchObject({
    status: 'active',
    grants: [{ storeId: s1 }],
    elsewhereUntil: null,
  });
  expect(again?.away).toEqual([{ from: expect.any(Number), to: expect.any(Number) }]);
  expect((await inBundle(joined))?.away).toBeUndefined();

  // Only at the old store again: when they last worked at the other one is still said.
  await work([s1]);
  expect((await inBundle(old))?.elsewhereUntil).toEqual(expect.any(Number));
});

test('the first open month of the books goes only to an app that says it knows it', async () => {
  const { tenantId, s1 } = await twoStoreTenant();
  const { token } = await seedDevice(h, { tenantId, storeId: s1 });
  const ask = async (query: string) => {
    const res = await h.app.request(`http://srv.test/v1/devices/me/bundle${query}`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    return ((await res.json()) as { bundle: Record<string, unknown> }).bundle;
  };
  // An older app refuses a whole bundle over a key it does not know.
  expect(await ask('')).not.toHaveProperty('booksOpenFrom');
  expect((await ask('?knows=booksOpenFrom'))['booksOpenFrom']).toMatch(/^\d{4}-\d{2}$/);
});

test('an app from before the day’s limit reads the one per servisan for each kind', async () => {
  const { tenantId, s1 } = await twoStoreTenant();
  const { token } = await seedDevice(h, { tenantId, storeId: s1 });
  const limitsOf = async (query: string) => {
    const res = await h.app.request(`http://srv.test/v1/devices/me/bundle${query}`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    const { bundle } = (await res.json()) as {
      bundle: { rolesSnapshot: { limits: Record<string, number> | null }[] };
    };
    return bundle.rolesSnapshot.flatMap(({ limits }) => (limits === null ? [] : [limits]))[0];
  };
  const now = await limitsOf('?knows=dayLimit');
  expect(Object.keys(now!).sort()).toEqual(['perDay', 'perRecord']);
  const { perRecord } = now!;
  expect(await limitsOf('')).toEqual({
    ...now,
    priceDrop: perRecord,
    refund: perRecord,
    credit: perRecord,
  });
});

test('a store is told from when to when someone also worked at another one', async () => {
  const { tenantId, s1, s2 } = await twoStoreTenant();
  const owner = await h.idb.db
    .selectFrom('users')
    .select('id')
    .where('tenantId', '=', tenantId)
    .where('name', '=', 'Owner')
    .executeTakeFirstOrThrow();
  const token = await seedControlSession(h, { tenantId, userId: owner.id });
  const device = await seedDevice(h, { tenantId, storeId: s1, enrolledBy: owner.id });
  const send = async (path: string, method: string, body?: object) => {
    h.clock.advance(60_000);
    const res = await h.app.request(`http://srv.test/v1/users/${path}`, {
      method,
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    expect(res.status).toBe(200);
    return h.clock.now();
  };
  const seed = (name: string, roleKeys: string[]) =>
    seedUser(h, { tenantId, name, storeIds: [s1], roleKeys });
  const seen = async (userId: string) =>
    (await fetchBundle(device.token, '?knows=excused')).users.find((user) => user.id === userId);
  const rina = await seed('Rina', ['cashier']);
  const works = (storeIds: string[]) => send(rina, 'PATCH', { storeIds });

  // A second store ticked says nothing of the days before it; staying keeps when they joined.
  const second = await works([s1, s2]);
  expect((await seen(rina))?.excused).toEqual([{ from: second, to: null }]);
  await works([s1, s2]);
  expect((await seen(rina))?.excused).toEqual([{ from: second, to: null }]);
  // Moved there and back.
  const moved = await works([s2]);
  const back = await works([s1]);
  expect(await seen(rina)).toMatchObject({
    away: [{ from: moved, to: back }],
    excused: [{ from: second, to: back }],
  });
  // An app that does not know the key gets the bundle it can read.
  const older = (await fetchBundle(device.token)).users.find((user) => user.id === rina);
  expect(older).toMatchObject({ elsewhereUntil: back });
  expect(older).not.toHaveProperty('excused');

  // Someone who joined at a moment nobody recorded was always there, as far as anyone can say.
  const long = await seedUser(h, {
    tenantId,
    name: 'Lama',
    storeIds: [s1, s2],
    roleKeys: ['cashier'],
  });
  expect((await seen(long))?.excused).toEqual([{ from: 0, to: null }]);

  // Staff who left are judged up to then; an owner who left never is.
  const left = await send(`${rina}/deactivate`, 'POST');
  expect((await seen(rina))?.away?.at(-1)).toEqual({ from: left, to: null });
  expect((await seen(rina))?.excused).toEqual([{ from: second, to: back }]);
  const boss = await seed('Bos', ['store_owner']);
  await send(`${boss}/deactivate`, 'POST');
  expect((await seen(boss))?.excused).toEqual([{ from: 0, to: null }]);
});

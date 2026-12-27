// User management (§5.4): LAST_ADMIN_PROTECTED (crown jewel), create validation, and the
// pin-verifier door (§5.3 bounds + greatest-asOf merge). Auth is a control session (the acting
// user is the session user) except where a device + X-Acting-User is needed.
import { afterEach, beforeEach, expect, test, vi } from 'vitest';

import {
  asDecider,
  asPerson,
  makeIdentityHarness,
  provision,
  roleIdOf,
  seedControlSession,
  seedDevice,
  seedUser,
  type IdentityHarness,
} from '../helpers/identity-app.js';
import { uuidv7 } from '../../src/uuidv7.js';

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

async function tenant(login = `owner-${Date.now()}-${Math.random()}`) {
  const p = await provision(h, {
    tenantName: 'T',
    storeNames: ['Store One'],
    ownerName: 'Owner',
    ownerLogin: login,
  });
  return { tenantId: p.tenantId, s1: p.storeIds[0] as string, ownerId: p.ownerUserId };
}

function bearer(token: string): Record<string, string> {
  return { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` };
}

test('LAST_ADMIN_PROTECTED: deactivating the sole active tenant admin → 409, then succeeds with a second admin (I-3)', async () => {
  const { tenantId, ownerId } = await tenant();
  const control = await seedControlSession(h, { tenantId, userId: ownerId });

  const first = await h.app.request(`http://srv.test/v1/users/${ownerId}/deactivate`, {
    method: 'POST',
    headers: bearer(control),
  });
  expect(first.status).toBe(409);
  expect(((await first.json()) as { error: { code: string } }).error.code).toBe(
    'LAST_ADMIN_PROTECTED',
  );

  // Add a second active tenant admin (main_owner tenant-wide), then the same deactivation succeeds.
  await seedUser(h, { tenantId, name: 'Second', storeIds: [], roleKeys: ['main_owner'] });
  const second = await h.app.request(`http://srv.test/v1/users/${ownerId}/deactivate`, {
    method: 'POST',
    headers: bearer(control),
  });
  expect(second.status).toBe(200);
  expect(((await second.json()) as { status: string }).status).toBe('deactivated');
});

test('LAST_ADMIN_PROTECTED: two main owners deactivating each other at once leave one', async () => {
  const { tenantId, ownerId } = await tenant();
  const other = await seedUser(h, {
    tenantId,
    name: 'Second',
    storeIds: [],
    roleKeys: ['main_owner'],
  });
  const deactivate = async (actor: string, target: string) => {
    const control = await seedControlSession(h, { tenantId, userId: actor });
    return () =>
      h.app.request(`http://srv.test/v1/users/${target}/deactivate`, {
        method: 'POST',
        headers: bearer(control),
      });
  };
  const requests = [await deactivate(ownerId, other), await deactivate(other, ownerId)];

  await Promise.all(requests.map((send) => send()));

  const active = await h.idb.db
    .selectFrom('users')
    .select('id')
    .where('id', 'in', [ownerId, other])
    .where('status', '=', 'active')
    .execute();
  expect(active).toHaveLength(1);
});

test('create: password requires loginIdentifier (422); globally-unique login collision (409); scope must cover storeIds (403) (I-9: loginIdentifier is globally unique across tenants, enforced server-side at creation)', async () => {
  const { tenantId, s1, ownerId } = await tenant();
  const control = await seedControlSession(h, { tenantId, userId: ownerId });
  const staffRole = await roleIdOf(h, tenantId, 'staff');

  // password without loginIdentifier → 422 (Zod refine).
  const noLogin = await h.app.request('http://srv.test/v1/users', {
    method: 'POST',
    headers: bearer(control),
    body: JSON.stringify({
      name: 'X',
      loginIdentifier: null,
      password: 'password12345',
      storeIds: [s1],
      roleIds: [staffRole],
      pinVerifier: null,
    }),
  });
  expect(noLogin.status).toBe(422);

  // A second tenant with a login, then creating a user with the SAME login in tenant 1 → 409.
  const other = await provision(h, {
    tenantName: 'Other',
    storeNames: ['S'],
    ownerName: 'O',
    ownerLogin: 'shared-login',
  });
  expect(other.tenantId).toBeDefined();
  const collide = await h.app.request('http://srv.test/v1/users', {
    method: 'POST',
    headers: bearer(control),
    body: JSON.stringify({
      name: 'Dup',
      loginIdentifier: 'shared-login',
      password: null,
      storeIds: [s1],
      roleIds: [staffRole],
      pinVerifier: null,
    }),
  });
  expect(collide.status).toBe(409);
  expect(((await collide.json()) as { error: { code: string } }).error.code).toBe(
    'LOGIN_IDENTIFIER_TAKEN',
  );

  // A store_owner scoped to store 1 cannot create a user in a DIFFERENT store (scope 403).
  const s2 = uuidv7(h.clock.now());
  await h.idb.db
    .insertInto('stores')
    .values({ id: s2, tenantId, name: 'Store Two', createdAt: 1n })
    .execute();
  const storeOwner = await seedUser(h, {
    tenantId,
    name: 'SO',
    storeIds: [s1],
    roleKeys: ['store_owner'],
  });
  const soControl = await seedControlSession(h, { tenantId, userId: storeOwner });
  const outOfScope = await h.app.request('http://srv.test/v1/users', {
    method: 'POST',
    headers: bearer(soControl),
    body: JSON.stringify({
      name: 'Y',
      loginIdentifier: null,
      password: null,
      storeIds: [s2],
      roleIds: [staffRole],
      pinVerifier: null,
    }),
  });
  expect(outOfScope.status).toBe(403);
});

test('create: asked again after its answer was lost, it is still one person', async () => {
  const { tenantId, s1, ownerId } = await tenant();
  const control = await seedControlSession(h, { tenantId, userId: ownerId });
  const create = async (key: string) => {
    const res = await h.app.request('http://srv.test/v1/users', {
      method: 'POST',
      headers: bearer(control),
      body: JSON.stringify({
        name: 'Rina',
        loginIdentifier: null,
        password: null,
        storeIds: [s1],
        roleIds: [await roleIdOf(h, tenantId, 'staff')],
        pinVerifier: null,
        key,
      }),
    });
    expect(res.status).toBe(201);
    return ((await res.json()) as { userId: string }).userId;
  };

  const first = await create(uuidv7(1));
  expect(await create(uuidv7(2))).not.toBe(first);
  const key = uuidv7(3);
  expect(await create(key)).toBe(await create(key));
  const people = await h.idb.db
    .selectFrom('users')
    .select('id')
    .where('tenantId', '=', tenantId)
    .where('name', '=', 'Rina')
    .execute();
  expect(people).toHaveLength(3);
});

test('pin-verifier: out-of-bounds params → 422; stale asOf → applied:false; newer asOf → applied:true + etag flips', async () => {
  const { tenantId, s1, ownerId } = await tenant();
  const device = await seedDevice(h, { tenantId, storeId: s1, enrolledBy: ownerId });
  // The acting user (owner) sets THEIR OWN verifier (own change → auth.pin_change). The owner
  // is already in every store from provisioning, so they are usable on this device.
  const url = `http://srv.test/v1/users/${ownerId}/pin-verifier`;
  const hdr = {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${device.token}`,
    ...(await asPerson(h, device.token, ownerId)),
  };
  const verifier = (asOfTs: number, mKiB = 32768, t = 3) => ({
    algorithm: 'argon2id',
    saltB64: SALT_B64,
    mKiB,
    t,
    p: 1,
    hashB64: HASH_B64,
    asOf: { timestamp: asOfTs, deviceId: device.deviceId, seq: 0 },
  });

  // out-of-bounds mKiB → 422 (DoS guard).
  const oob = await h.app.request(url, {
    method: 'POST',
    headers: hdr,
    body: JSON.stringify({ verifierRef: uuidv7(h.clock.now()), verifier: verifier(1000, 1048576) }),
  });
  expect(oob.status).toBe(422);

  // out-of-bounds t=1 → 422.
  const oobT = await h.app.request(url, {
    method: 'POST',
    headers: hdr,
    body: JSON.stringify({
      verifierRef: uuidv7(h.clock.now()),
      verifier: verifier(1000, 32768, 1),
    }),
  });
  expect(oobT.status).toBe(422);

  // Apply a verifier at asOf ts=1000.
  const applied1 = await h.app.request(url, {
    method: 'POST',
    headers: hdr,
    body: JSON.stringify({ verifierRef: uuidv7(h.clock.now()), verifier: verifier(1000) }),
  });
  expect(applied1.status).toBe(200);
  expect(((await applied1.json()) as { applied: boolean }).applied).toBe(true);

  // A stale POST (asOf ts=500 < 1000) → applied:false, no change.
  const stale = await h.app.request(url, {
    method: 'POST',
    headers: hdr,
    body: JSON.stringify({ verifierRef: uuidv7(h.clock.now()), verifier: verifier(500) }),
  });
  expect(stale.status).toBe(200);
  expect(((await stale.json()) as { applied: boolean }).applied).toBe(false);

  const etagBefore = await bundleEtag(device.token);
  // A newer POST (asOf ts=2000 > 1000) → applied:true, and the bundle etag flips.
  const newer = await h.app.request(url, {
    method: 'POST',
    headers: hdr,
    body: JSON.stringify({
      verifierRef: uuidv7(h.clock.now()),
      verifier: { ...verifier(2000), hashB64: Buffer.alloc(32, 9).toString('base64') },
    }),
  });
  expect(newer.status).toBe(200);
  expect(((await newer.json()) as { applied: boolean }).applied).toBe(true);
  const etagAfter = await bundleEtag(device.token);
  expect(etagAfter).not.toBe(etagBefore);
});

test('pin-verifier reset of another user without auth.user_reset_pin → 403', async () => {
  const { tenantId, s1 } = await tenant();
  // A staff user (no user_reset_pin) acting on a device, resetting ANOTHER user's PIN.
  const staff = await seedUser(h, { tenantId, name: 'Staff', storeIds: [s1], roleKeys: ['staff'] });
  const victim = await seedUser(h, {
    tenantId,
    name: 'Victim',
    storeIds: [s1],
    roleKeys: ['staff'],
  });
  const device = await seedDevice(h, { tenantId, storeId: s1 });

  const res = await h.app.request(`http://srv.test/v1/users/${victim}/pin-verifier`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${device.token}`,
      ...(await asPerson(h, device.token, staff)),
    },
    body: JSON.stringify({
      verifierRef: uuidv7(h.clock.now()),
      verifier: {
        algorithm: 'argon2id',
        saltB64: SALT_B64,
        mKiB: 32768,
        t: 3,
        p: 1,
        hashB64: HASH_B64,
        asOf: { timestamp: 1, deviceId: NIL_DEVICE, seq: 0 },
      },
    }),
  });
  expect(res.status).toBe(403);
});

// The greatest-asOf merge trusts `asOf`, so an unbounded one let a single reset beat every later
// reset — a store owner could pin a cashier's PIN against even the main owner.
test('pin-verifier: an asOf ahead of the server clock or from another device is refused (422) and later resets still apply', async () => {
  const { tenantId, s1, ownerId } = await tenant();
  const storeOwner = await seedUser(h, {
    tenantId,
    name: 'SO',
    storeIds: [s1],
    roleKeys: ['store_owner'],
  });
  const cashier = await seedUser(h, {
    tenantId,
    name: 'Kasir',
    storeIds: [s1],
    roleKeys: ['cashier'],
  });
  const device = await seedDevice(h, { tenantId, storeId: s1 });
  const post = async (actor: string, asOf: { timestamp: number; deviceId: string; seq: number }) =>
    h.app.request(`http://srv.test/v1/users/${cashier}/pin-verifier`, {
      method: 'POST',
      headers: { ...bearer(device.token), ...(await asPerson(h, device.token, actor)) },
      body: JSON.stringify({
        verifierRef: uuidv7(h.clock.now()),
        verifier: {
          algorithm: 'argon2id',
          saltB64: SALT_B64,
          mKiB: 32768,
          t: 3,
          p: 1,
          hashB64: HASH_B64,
          asOf,
        },
      }),
    });
  const now = h.clock.now();

  const farFuture = await post(storeOwner, {
    timestamp: Number.MAX_SAFE_INTEGER,
    deviceId: device.deviceId,
    seq: 0,
  });
  expect(farFuture.status).toBe(422);
  const justAhead = await post(storeOwner, {
    timestamp: now + 10 * 60 * 1000 + 1,
    deviceId: device.deviceId,
    seq: 0,
  });
  expect(justAhead.status).toBe(422);
  const otherDevice = await post(storeOwner, { timestamp: now, deviceId: NIL_DEVICE, seq: 0 });
  expect(otherDevice.status).toBe(422);

  // Within the clock margin on the posting device: accepted, and a later reset still wins over it.
  const ahead = await post(storeOwner, {
    timestamp: now + 10 * 60 * 1000,
    deviceId: device.deviceId,
    seq: 0,
  });
  expect(((await ahead.json()) as { applied: boolean }).applied).toBe(true);
  h.clock.advance(10 * 60 * 1000 + 1);
  const later = await post(ownerId, {
    timestamp: h.clock.now(),
    deviceId: device.deviceId,
    seq: 1,
  });
  expect(later.status).toBe(200);
  expect(((await later.json()) as { applied: boolean }).applied).toBe(true);
});

test('create: a pinVerifier asOf ahead of the server clock is refused (422)', async () => {
  const { tenantId, s1, ownerId } = await tenant();
  const control = await seedControlSession(h, { tenantId, userId: ownerId });
  const res = await h.app.request('http://srv.test/v1/users', {
    method: 'POST',
    headers: bearer(control),
    body: JSON.stringify({
      name: 'Tech',
      loginIdentifier: null,
      password: null,
      storeIds: [s1],
      roleIds: [await roleIdOf(h, tenantId, 'technician')],
      pinVerifier: {
        algorithm: 'argon2id',
        saltB64: SALT_B64,
        mKiB: 32768,
        t: 3,
        p: 1,
        hashB64: HASH_B64,
        asOf: { timestamp: Number.MAX_SAFE_INTEGER, deviceId: NIL_DEVICE, seq: 0 },
      },
    }),
  });
  expect(res.status).toBe(422);
});

async function bundleEtag(token: string): Promise<string> {
  const res = await h.app.request('http://srv.test/v1/devices/me/bundle', {
    headers: { Authorization: `Bearer ${token}` },
  });
  return ((await res.json()) as { etag: string }).etag;
}

function verifierBody(deviceId: string) {
  return JSON.stringify({
    verifierRef: uuidv7(h.clock.now()),
    verifier: {
      algorithm: 'argon2id',
      saltB64: SALT_B64,
      mKiB: 32768,
      t: 3,
      p: 1,
      hashB64: HASH_B64,
      asOf: { timestamp: 1000, deviceId, seq: 0 },
    },
  });
}

test('a deactivated user cannot set their own PIN verifier on a device', async () => {
  // Falsification: the own-change path used to skip every check, so this returned 200.
  const { tenantId, s1 } = await tenant();
  const former = await seedUser(h, {
    tenantId,
    name: 'Former',
    status: 'deactivated',
    storeIds: [s1],
    roleKeys: ['staff'],
  });
  const active = await seedUser(h, {
    tenantId,
    name: 'Active',
    storeIds: [s1],
    roleKeys: ['staff'],
  });
  const device = await seedDevice(h, { tenantId, storeId: s1 });
  const post = async (userId: string) =>
    h.app.request(`http://srv.test/v1/users/${userId}/pin-verifier`, {
      method: 'POST',
      headers: { ...bearer(device.token), ...(await asPerson(h, device.token, userId)) },
      body: verifierBody(device.deviceId),
    });

  expect((await post(former)).status).toBe(403);
  // Positive control: an active staff member sets their own.
  expect((await post(active)).status).toBe(200);
});

test('a user with no store can only be edited or deactivated by a tenant-wide holder', async () => {
  // Falsification: the per-store loop ran zero times for a store-less target and allowed anyone.
  const { tenantId, s1, ownerId } = await tenant();
  const storeless = await seedUser(h, {
    tenantId,
    name: 'Second owner',
    storeIds: [],
    roleKeys: ['main_owner'],
  });
  const storeOwner = await seedUser(h, {
    tenantId,
    name: 'Store owner',
    storeIds: [s1],
    roleKeys: ['store_owner'],
  });
  const asStoreOwner = await seedControlSession(h, { tenantId, userId: storeOwner });
  const asMainOwner = await seedControlSession(h, { tenantId, userId: ownerId });

  const rename = (token: string) =>
    h.app.request(`http://srv.test/v1/users/${storeless}`, {
      method: 'PATCH',
      headers: bearer(token),
      body: JSON.stringify({ name: 'Renamed' }),
    });
  const deactivate = (token: string) =>
    h.app.request(`http://srv.test/v1/users/${storeless}/deactivate`, {
      method: 'POST',
      headers: bearer(token),
    });

  expect((await rename(asStoreOwner)).status).toBe(403);
  expect((await deactivate(asStoreOwner)).status).toBe(403);
  expect((await rename(asMainOwner)).status).toBe(200);
  expect((await deactivate(asMainOwner)).status).toBe(200);
});

// ── Owner powers (owner decision 2026-10-27, thread "Let owners add employees in the app") ────────
// A store owner adds and manages cashiers and technicians of their own store, from a store device;
// only the main owner may make, change or remove an owner.

async function storeWithOwners() {
  const { tenantId, s1, ownerId } = await tenant();
  const storeOwner = await seedUser(h, {
    tenantId,
    name: 'Store Owner',
    storeIds: [s1],
    roleKeys: ['store_owner'],
  });
  const device = await seedDevice(h, { tenantId, storeId: s1, enrolledBy: ownerId });
  // Owner powers are what these tests are about, so each person's approval PIN opened a decision
  // session here; the decision gate itself is tested apart (below).
  const as = async (userId: string) => ({
    ...bearer(device.token),
    ...(await asDecider(h, device.token, userId)),
  });
  const signedIn = async (userId: string) => ({
    ...bearer(device.token),
    ...(await asPerson(h, device.token, userId)),
  });
  return {
    tenantId,
    s1,
    ownerId,
    storeOwner,
    as,
    signedIn,
    deviceId: device.deviceId,
    cashier: await roleIdOf(h, tenantId, 'cashier'),
    technician: await roleIdOf(h, tenantId, 'technician'),
    storeOwnerRole: await roleIdOf(h, tenantId, 'store_owner'),
    mainOwnerRole: await roleIdOf(h, tenantId, 'main_owner'),
  };
}

async function grantsOf(userId: string) {
  const rows = await h.idb.db
    .selectFrom('userRoles')
    .innerJoin('roles', 'roles.id', 'userRoles.roleId')
    .select(['roles.name', 'userRoles.storeId'])
    .where('userRoles.userId', '=', userId)
    .execute();
  return rows.map((r) => `${r.name}@${r.storeId ?? 'tenant'}`).sort();
}

function newStaff(storeId: string, roleIds: string[]) {
  return JSON.stringify({
    name: 'Rina',
    loginIdentifier: null,
    password: null,
    storeIds: [storeId],
    roleIds,
    pinVerifier: null,
  });
}

test('a store owner adds a cashier-technician from a store device, but never another owner', async () => {
  const s = await storeWithOwners();

  const created = await h.app.request('http://srv.test/v1/users', {
    method: 'POST',
    headers: await s.as(s.storeOwner),
    body: newStaff(s.s1, [s.cashier, s.technician]),
  });
  expect(created.status).toBe(201);
  const { userId } = (await created.json()) as { userId: string };
  expect(await grantsOf(userId)).toEqual([`cashier@${s.s1}`, `technician@${s.s1}`]);

  for (const roleIds of [[s.storeOwnerRole], [s.cashier, s.storeOwnerRole], [s.mainOwnerRole]]) {
    const refused = await h.app.request('http://srv.test/v1/users', {
      method: 'POST',
      headers: await s.as(s.storeOwner),
      body: newStaff(s.s1, roleIds),
    });
    expect(refused.status).toBe(403);
  }

  // The main owner may add a store owner.
  const owner = await h.app.request('http://srv.test/v1/users', {
    method: 'POST',
    headers: await s.as(s.ownerId),
    body: newStaff(s.s1, [s.storeOwnerRole]),
  });
  expect(owner.status).toBe(201);
});

test('changing roles replaces every grant, and a store owner cannot promote anyone to owner', async () => {
  const s = await storeWithOwners();
  const rina = await seedUser(h, {
    tenantId: s.tenantId,
    name: 'Rina',
    storeIds: [s.s1],
    roleKeys: ['cashier'],
  });

  const changed = await h.app.request(`http://srv.test/v1/users/${rina}`, {
    method: 'PATCH',
    headers: await s.as(s.storeOwner),
    body: JSON.stringify({ name: 'Rina Wati', roleIds: [s.technician] }),
  });
  expect(changed.status).toBe(200);
  expect(await grantsOf(rina)).toEqual([`technician@${s.s1}`]);
  const row = await h.idb.db
    .selectFrom('users')
    .select('name')
    .where('id', '=', rina)
    .executeTakeFirstOrThrow();
  expect(row.name).toBe('Rina Wati');

  const promote = await h.app.request(`http://srv.test/v1/users/${rina}`, {
    method: 'PATCH',
    headers: await s.as(s.storeOwner),
    body: JSON.stringify({ roleIds: [s.storeOwnerRole] }),
  });
  expect(promote.status).toBe(403);
  expect(await grantsOf(rina)).toEqual([`technician@${s.s1}`]);

  // A role id from nowhere is a denial, not a silent drop.
  const unknown = await h.app.request(`http://srv.test/v1/users/${rina}`, {
    method: 'PATCH',
    headers: await s.as(s.storeOwner),
    body: JSON.stringify({ roleIds: [uuidv7(h.clock.now())] }),
  });
  expect(unknown.status).toBe(403);
});

test('a store owner cannot rename, re-role, deactivate or reactivate a peer owner; the main owner can', async () => {
  const s = await storeWithOwners();
  const peer = await seedUser(h, {
    tenantId: s.tenantId,
    name: 'Peer Owner',
    storeIds: [s.s1],
    roleKeys: ['store_owner'],
  });

  const attempts: [string, string, string | undefined][] = [
    ['PATCH', `/v1/users/${peer}`, JSON.stringify({ name: 'X' })],
    ['PATCH', `/v1/users/${peer}`, JSON.stringify({ roleIds: [s.cashier] })],
    ['POST', `/v1/users/${peer}/deactivate`, undefined],
    ['POST', `/v1/users/${peer}/reactivate`, undefined],
    ['POST', `/v1/users/${s.ownerId}/deactivate`, undefined],
  ];
  for (const [method, path, body] of attempts) {
    const res = await h.app.request(`http://srv.test${path}`, {
      method,
      headers: await s.as(s.storeOwner),
      ...(body === undefined ? {} : { body }),
    });
    expect(res.status, `${method} ${path}`).toBe(403);
  }

  const byMain = await h.app.request(`http://srv.test/v1/users/${peer}/deactivate`, {
    method: 'POST',
    headers: await s.as(s.ownerId),
  });
  expect(byMain.status).toBe(200);
});

test('a store owner deactivates and reactivates a cashier of their store', async () => {
  const s = await storeWithOwners();
  const rina = await seedUser(h, {
    tenantId: s.tenantId,
    name: 'Rina',
    storeIds: [s.s1],
    roleKeys: ['cashier'],
  });
  for (const [path, status] of [
    ['deactivate', 'deactivated'],
    ['reactivate', 'active'],
  ] as const) {
    const res = await h.app.request(`http://srv.test/v1/users/${rina}/${path}`, {
      method: 'POST',
      headers: await s.as(s.storeOwner),
    });
    expect(res.status).toBe(200);
    const row = await h.idb.db
      .selectFrom('users')
      .select('status')
      .where('id', '=', rina)
      .executeTakeFirstOrThrow();
    expect(row.status).toBe(status);
  }
});

// ── Decisions online need the approval PIN on a shared device (owner decision 2026-11-25) ───────
// A sign-in PIN's verifier sits on the device, so its session proves the person but not their
// decisions: deactivating someone or making an owner needs the decision session the approval PIN
// opens. Plain staff work (adding a cashier, a name) does not.
test('on a shared device, a decision needs the approval PIN; a sign-in session is refused for it alone', async () => {
  const s = await storeWithOwners();
  const rina = await seedUser(h, {
    tenantId: s.tenantId,
    name: 'Rina',
    storeIds: [s.s1],
    roleKeys: ['cashier'],
  });
  const code = async (res: Response) =>
    ((await res.json()) as { error: { code: string } }).error.code;

  const deactivate = (headers: Record<string, string>) =>
    h.app.request(`http://srv.test/v1/users/${rina}/deactivate`, { method: 'POST', headers });
  const refused = await deactivate(await s.signedIn(s.storeOwner));
  expect(refused.status).toBe(403);
  expect(await code(refused)).toBe('DECISION_PIN_REQUIRED');
  expect((await deactivate(await s.as(s.storeOwner))).status).toBe(200);

  // Making an owner is the main owner's decision too.
  const makeOwner = await h.app.request('http://srv.test/v1/users', {
    method: 'POST',
    headers: await s.signedIn(s.ownerId),
    body: newStaff(s.s1, [s.storeOwnerRole]),
  });
  expect(makeOwner.status).toBe(403);
  expect(await code(makeOwner)).toBe('DECISION_PIN_REQUIRED');

  // Adding a cashier is no decision: the sign-in session is enough.
  const cashier = await h.app.request('http://srv.test/v1/users', {
    method: 'POST',
    headers: await s.signedIn(s.storeOwner),
    body: newStaff(s.s1, [s.cashier]),
  });
  expect(cashier.status).toBe(201);
});

test('someone without the permission is refused as before, never asked for an approval PIN', async () => {
  const s = await storeWithOwners();
  const cashier = await seedUser(h, {
    tenantId: s.tenantId,
    name: 'Kasir',
    storeIds: [s.s1],
    roleKeys: ['cashier'],
  });
  const res = await h.app.request(`http://srv.test/v1/users/${s.storeOwner}/deactivate`, {
    method: 'POST',
    headers: await s.signedIn(cashier),
  });
  expect(res.status).toBe(403);
  expect(((await res.json()) as { error: { code: string } }).error.code).toBe('PERMISSION_DENIED');
});

test('LAST_ADMIN_PROTECTED: taking the last main owner role away is refused', async () => {
  const s = await storeWithOwners();
  const res = await h.app.request(`http://srv.test/v1/users/${s.ownerId}`, {
    method: 'PATCH',
    headers: await s.as(s.ownerId),
    body: JSON.stringify({ roleIds: [s.storeOwnerRole] }),
  });
  expect(res.status).toBe(409);
  expect(await grantsOf(s.ownerId)).toEqual(['main_owner@tenant']);
});

test('a custom role with any power over accounts counts as an owner role, not just user_create', async () => {
  const s = await storeWithOwners();
  const roleId = uuidv7(h.clock.now());
  await h.idb.db
    .insertInto('roles')
    .values({
      id: roleId,
      tenantId: s.tenantId,
      name: 'supervisor',
      scopeType: 'store',
      isSystemDefault: false,
      createdAt: 1n,
    })
    .execute();
  await h.idb.db
    .insertInto('rolePermissions')
    .values({ roleId, permissionId: 'auth.user_deactivate', tenantId: s.tenantId })
    .execute();

  const refused = await h.app.request('http://srv.test/v1/users', {
    method: 'POST',
    headers: await s.as(s.storeOwner),
    body: newStaff(s.s1, [s.cashier, roleId]),
  });
  expect(refused.status).toBe(403);
});

test('every staff change pokes the whole tenant so other phones pull it now; a refusal pokes nobody', async () => {
  const s = await storeWithOwners();
  const tenantPoke = { tenantId: s.tenantId, storeId: null };
  const pokesAfter = async (
    request: Response | Promise<Response>,
    status: number,
  ): Promise<number> => {
    const before = h.pokes.length;
    expect((await request).status).toBe(status);
    return h.pokes.length - before;
  };

  const created = await h.app.request('http://srv.test/v1/users', {
    method: 'POST',
    headers: await s.as(s.storeOwner),
    body: newStaff(s.s1, [s.cashier]),
  });
  expect(created.status).toBe(201);
  expect(h.pokes.at(-1)).toEqual(tenantPoke);
  const { userId } = (await created.json()) as { userId: string };

  const patch = async (body: object) =>
    h.app.request(`http://srv.test/v1/users/${userId}`, {
      method: 'PATCH',
      headers: await s.as(s.storeOwner),
      body: JSON.stringify(body),
    });
  const post = async (path: string) =>
    h.app.request(`http://srv.test/v1/users/${userId}/${path}`, {
      method: 'POST',
      headers: await s.as(s.storeOwner),
    });

  expect(await pokesAfter(patch({ roleIds: [s.technician] }), 200)).toBe(1);
  expect(await pokesAfter(post('deactivate'), 200)).toBe(1);
  expect(await pokesAfter(post('reactivate'), 200)).toBe(1);
  expect(h.pokes.at(-1)).toEqual(tenantPoke);

  // Refused: a store owner may not make an owner. Nothing changed, so nothing is announced.
  expect(await pokesAfter(patch({ roleIds: [s.storeOwnerRole] }), 403)).toBe(0);
});

async function twoStores() {
  const p = await provision(h, {
    tenantName: 'T',
    storeNames: ['A', 'B'],
    ownerName: 'O',
    ownerLogin: `o-${Math.random()}`,
  });
  const [storeA, storeB] = p.storeIds as [string, string];
  const storeOwner = await seedUser(h, {
    tenantId: p.tenantId,
    name: 'SO',
    storeIds: [storeA],
    roleKeys: ['store_owner'],
  });
  const addCashierAt = async (token: string, storeId: string) =>
    h.app.request('http://srv.test/v1/users', {
      method: 'POST',
      headers: bearer(token),
      body: JSON.stringify({
        name: 'Planted',
        loginIdentifier: null,
        password: null,
        pinVerifier: null,
        storeIds: [storeId],
        roleIds: [await roleIdOf(h, p.tenantId, 'cashier')],
      }),
    });
  return { ...p, storeA, storeB, storeOwner, addCashierAt };
}

test('moving a store owner to another store takes their owner powers at the old store away', async () => {
  const s = await twoStores();
  const mainOwner = await seedControlSession(h, { tenantId: s.tenantId, userId: s.ownerUserId });

  const moved = await h.app.request(`http://srv.test/v1/users/${s.storeOwner}`, {
    method: 'PATCH',
    headers: bearer(mainOwner),
    body: JSON.stringify({ storeIds: [s.storeB] }),
  });
  expect(moved.status).toBe(200);
  const grants = await h.idb.db
    .selectFrom('userRoles')
    .select(['roleId', 'storeId'])
    .where('userId', '=', s.storeOwner)
    .execute();
  expect(grants).toStrictEqual([
    { roleId: await roleIdOf(h, s.tenantId, 'store_owner'), storeId: s.storeB },
  ]);

  const token = await seedControlSession(h, { tenantId: s.tenantId, userId: s.storeOwner });
  const limits = await h.app.request('http://srv.test/v1/role-limits', {
    method: 'PUT',
    headers: bearer(token),
    body: JSON.stringify({
      storeId: s.storeA,
      roleId: await roleIdOf(h, s.tenantId, 'manager'),
      priceDrop: 9_000_000,
      refund: 9_000_000,
      credit: 9_000_000,
      stockLoss: 9_000_000,
      advance: 9_000_000,
    }),
  });
  expect(limits.status).toBe(403);
  expect((await s.addCashierAt(token, s.storeA)).status).toBe(403);
  expect((await s.addCashierAt(token, s.storeB)).status).toBe(201);
});

test('a grant left at a store the person no longer belongs to grants nothing there', async () => {
  const s = await twoStores();
  // Membership moved without its grant, as PATCH left it before grants followed store moves.
  await h.idb.db
    .updateTable('userStores')
    .set({ storeId: s.storeB })
    .where('userId', '=', s.storeOwner)
    .execute();
  const token = await seedControlSession(h, { tenantId: s.tenantId, userId: s.storeOwner });
  expect((await s.addCashierAt(token, s.storeA)).status).toBe(403);
});

test('moving someone back to a store where a stale grant remains keeps that one grant', async () => {
  const s = await twoStores();
  // Membership moved without its grant, as PATCH left it before grants followed store moves.
  await h.idb.db
    .updateTable('userStores')
    .set({ storeId: s.storeB })
    .where('userId', '=', s.storeOwner)
    .execute();
  const mainOwner = await seedControlSession(h, { tenantId: s.tenantId, userId: s.ownerUserId });

  const moved = await h.app.request(`http://srv.test/v1/users/${s.storeOwner}`, {
    method: 'PATCH',
    headers: bearer(mainOwner),
    body: JSON.stringify({ storeIds: [s.storeA] }),
  });
  expect(moved.status).toBe(200);
  const grants = await h.idb.db
    .selectFrom('userRoles')
    .select(['roleId', 'storeId'])
    .where('userId', '=', s.storeOwner)
    .execute();
  expect(grants).toStrictEqual([
    { roleId: await roleIdOf(h, s.tenantId, 'store_owner'), storeId: s.storeA },
  ]);
});

test("a store owner cannot reset a peer owner's PIN; they can reset a cashier's, and the main owner a store owner's", async () => {
  const s = await storeWithOwners();
  const peer = await seedUser(h, {
    tenantId: s.tenantId,
    name: 'Peer Owner',
    storeIds: [s.s1],
    roleKeys: ['store_owner'],
  });
  const cashier = await seedUser(h, {
    tenantId: s.tenantId,
    name: 'Cashier',
    storeIds: [s.s1],
    roleKeys: ['cashier'],
  });
  const reset = async (actor: string, target: string) =>
    h.app.request(`http://srv.test/v1/users/${target}/pin-verifier`, {
      method: 'POST',
      headers: await s.as(actor),
      body: verifierBody(s.deviceId),
    });

  expect((await reset(s.storeOwner, peer)).status).toBe(403);
  expect((await reset(s.storeOwner, s.ownerId)).status).toBe(403);
  expect((await reset(s.storeOwner, cashier)).status).toBe(200);
  expect((await reset(s.ownerId, peer)).status).toBe(200);
});

test('a new PIN ends the person sessions the old one opened, except where it was just changed', async () => {
  const { tenantId, s1, ownerId } = await tenant();
  const here = await seedDevice(h, { tenantId, storeId: s1, enrolledBy: ownerId });
  const there = await seedDevice(h, { tenantId, storeId: s1, enrolledBy: ownerId });
  const now = h.clock.now();
  for (const [device, hash] of [
    [here, 'b'],
    [there, 'c'],
  ] as const) {
    await h.idb.db
      .insertInto('personSessions')
      .values({
        id: uuidv7(now),
        tenantId,
        deviceId: device.deviceId,
        userId: ownerId,
        tokenHash: hash.repeat(64),
        createdAt: BigInt(now),
        expiresAt: BigInt(now + 3_600_000),
        revokedAt: null,
      })
      .execute();
  }
  const res = await h.app.request(`http://srv.test/v1/users/${ownerId}/pin-verifier`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${here.token}`,
      ...(await asPerson(h, here.token, ownerId)),
    },
    body: verifierBody(here.deviceId),
  });
  expect(res.status).toBe(200);
  const rows = await h.idb.db
    .selectFrom('personSessions')
    .select(['deviceId', 'revokedAt'])
    .where('userId', '=', ownerId)
    .execute();
  expect(rows.find((row) => row.deviceId === here.deviceId)?.revokedAt).toBeNull();
  expect(rows.find((row) => row.deviceId === there.deviceId)?.revokedAt).not.toBeNull();
});

// ── Deactivation blocks their own phone (owner decision 2026-11-25, thread "Wipe blocked devices") ─
test('deactivating someone blocks their personal phone, and only theirs, so it erases itself', async () => {
  const { tenantId, s1, ownerId } = await tenant();
  const control = await seedControlSession(h, { tenantId, userId: ownerId });
  const ani = await seedUser(h, { tenantId, name: 'Ani', storeIds: [s1], roleKeys: ['staff'] });
  const budi = await seedUser(h, { tenantId, name: 'Budi', storeIds: [s1], roleKeys: ['staff'] });
  const aniPhone = await seedDevice(h, { tenantId, storeId: s1 });
  const budiPhone = await seedDevice(h, { tenantId, storeId: s1 });
  const counter = await seedDevice(h, { tenantId, storeId: s1 });
  await h.idb.db
    .updateTable('devices')
    .set({ personalUserId: ani })
    .where('id', '=', aniPhone.deviceId)
    .execute();
  await h.idb.db
    .updateTable('devices')
    .set({ personalUserId: budi })
    .where('id', '=', budiPhone.deviceId)
    .execute();

  const fired: string[] = [];
  h.hooks.register(({ deviceId }) => {
    fired.push(deviceId);
  });

  const res = await h.app.request(`http://srv.test/v1/users/${ani}/deactivate`, {
    method: 'POST',
    headers: bearer(control),
  });
  expect(res.status).toBe(200);

  const status = async (id: string) =>
    await h.idb.db
      .selectFrom('devices')
      .select(['status', 'revokedBy'])
      .where('id', '=', id)
      .executeTakeFirstOrThrow();
  expect(await status(aniPhone.deviceId)).toEqual({ status: 'revoked', revokedBy: ownerId });
  expect((await status(budiPhone.deviceId)).status).toBe('active');
  expect((await status(counter.deviceId)).status).toBe('active');
  expect(fired).toEqual([aniPhone.deviceId]);

  // The blocked phone's next request is refused as blocked: its start then erases it.
  const me = await h.app.request('http://srv.test/v1/devices/me', {
    headers: { Authorization: `Bearer ${aniPhone.token}` },
  });
  expect(me.status).toBe(401);
  expect(((await me.json()) as { error: { code: string } }).error.code).toBe('DEVICE_REVOKED');
});

test('a store named twice on create or edit is refused as invalid, not a server error', async () => {
  const { tenantId, s1, ownerId } = await tenant();
  const control = await seedControlSession(h, { tenantId, userId: ownerId });
  const staffRole = await roleIdOf(h, tenantId, 'staff');

  const created = await h.app.request('http://srv.test/v1/users', {
    method: 'POST',
    headers: bearer(control),
    body: JSON.stringify({
      name: 'Twice',
      loginIdentifier: null,
      password: null,
      storeIds: [s1, s1],
      roleIds: [staffRole],
      pinVerifier: null,
    }),
  });
  expect(created.status).toBe(422);

  const staff = await seedUser(h, { tenantId, name: 'Staff', storeIds: [s1], roleKeys: ['staff'] });
  const edited = await h.app.request(`http://srv.test/v1/users/${staff}`, {
    method: 'PATCH',
    headers: bearer(control),
    body: JSON.stringify({ storeIds: [s1, s1] }),
  });
  expect(edited.status).toBe(422);
  const stores = await h.idb.db
    .selectFrom('userStores')
    .select('storeId')
    .where('userId', '=', staff)
    .execute();
  expect(stores).toStrictEqual([{ storeId: s1 }]);
});

test('where people work: only stores and people the asker may move, and never a peer owner', async () => {
  const s = await twoStores();
  const person = (name: string, storeIds: string[], roleKeys: string[]) =>
    seedUser(h, { tenantId: s.tenantId, name, storeIds, roleKeys });
  const here = await person('Ani', [s.storeA], ['cashier']);
  const both = await person('Budi', [s.storeA, s.storeB], ['technician']);
  const there = await person('Citra', [s.storeB], ['cashier']);
  const peer = await person('Dodi', [s.storeA], ['store_owner']);
  const gone = await person('Eka', [s.storeA], ['cashier']);
  await h.idb.db
    .updateTable('users')
    .set({ status: 'deactivated' })
    .where('id', '=', gone)
    .execute();
  const read = async (userId: string) => {
    const res = await h.app.request('http://srv.test/v1/users/workplaces', {
      headers: bearer(await seedControlSession(h, { tenantId: s.tenantId, userId })),
    });
    if (res.status !== 200) return res.status;
    const body = (await res.json()) as {
      stores: { id: string }[];
      people: { userId: string; storeIds: string[] }[];
    };
    return {
      stores: body.stores.map((store) => store.id).sort(),
      people: body.people.map((one) => one.userId),
      both: body.people.find((one) => one.userId === both)?.storeIds.sort(),
    };
  };

  // Budi also works at a store that is not this owner's, so he is not theirs to move.
  expect(await read(s.storeOwner)).toEqual({ stores: [s.storeA], people: [here], both: undefined });
  expect(await read(s.ownerUserId)).toEqual({
    stores: [s.storeA, s.storeB].sort(),
    people: [here, both, there, peer, s.storeOwner],
    both: [s.storeA, s.storeB].sort(),
  });
  expect(await read(here)).toBe(403);
});

test('a store owner cannot move their staff into a store that is not theirs, nor take from it', async () => {
  const s = await twoStores();
  const person = (name: string, storeId: string) =>
    seedUser(h, { tenantId: s.tenantId, name, storeIds: [storeId], roleKeys: ['cashier'] });
  const here = await person('Ani', s.storeA);
  const there = await person('Citra', s.storeB);
  const token = await seedControlSession(h, { tenantId: s.tenantId, userId: s.storeOwner });
  for (const userId of [here, there]) {
    const res = await h.app.request(`http://srv.test/v1/users/${userId}`, {
      method: 'PATCH',
      headers: bearer(token),
      body: JSON.stringify({ storeIds: [s.storeA, s.storeB] }),
    });
    expect(res.status).toBe(403);
  }
});

test('two changes of someone’s stores at once: the second starts from what the first left', async () => {
  const s = await twoStores();
  const token = await seedControlSession(h, { tenantId: s.tenantId, userId: s.ownerUserId });
  const userId = await seedUser(h, {
    tenantId: s.tenantId,
    name: 'Ani',
    storeIds: [s.storeA, s.storeB],
    roleKeys: ['cashier'],
  });
  const patch = (storeIds: string[]) =>
    h.app.request(`http://srv.test/v1/users/${userId}`, {
      method: 'PATCH',
      headers: bearer(token),
      body: JSON.stringify({ storeIds }),
    });

  // The quota is asked once a change has read where they work. Each change waits there for the
  // other, which cannot come while the person is held by the first.
  let arrived = 0;
  let meet = (): void => undefined;
  const met = new Promise<void>((resolve) => (meet = resolve));
  const hit = h.rateStore.hit.bind(h.rateStore);
  vi.spyOn(h.rateStore, 'hit').mockImplementation(async (key, ...rest) => {
    if (key.startsWith('users:')) {
      arrived += 1;
      if (arrived === 2) meet();
      await Promise.race([met, new Promise((resolve) => setTimeout(resolve, 500))]);
    }
    return hit(key, ...rest);
  });
  const answers = await Promise.all([patch([s.storeA]), patch([s.storeB])]);
  expect(answers.map((res) => res.status)).toEqual([200, 200]);

  const read = (table: 'userStores' | 'userRoles') =>
    h.idb.db.selectFrom(table).select('storeId').where('userId', '=', userId).execute();
  const stores = await read('userStores');
  expect(stores).toHaveLength(1);
  expect(await read('userRoles')).toEqual(stores);
});

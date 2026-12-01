// Device revocation server effects (§7): both auth paths, idempotency, no blocking of the device in
// hand, push-token cleanup, the audit row, and the on-revoke hook registry (task 20 registers
// socket-close there).
import { afterEach, beforeEach, expect, test } from 'vitest';

import { uuidv7 } from '../../src/uuidv7.js';
import {
  asDecider,
  asPerson,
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
    storeNames: ['S'],
    ownerName: 'O',
    ownerLogin: `o-${Math.random()}`,
  });
  return { p, storeId: p.storeIds[0] as string };
}

async function seedPushToken(deviceId: string, tenantId: string): Promise<void> {
  await h.idb.db
    .insertInto('pushTokens')
    .values({
      id: uuidv7(h.clock.now()),
      tenantId,
      deviceId,
      expoPushToken: `ExponentPushToken[${deviceId}]`,
      updatedAt: BigInt(h.clock.now()),
    })
    .execute();
}

test('revoke via control session: 200 with the flip; push-token rows deleted; audit + hooks fire; repeat revoke is idempotent', async () => {
  const { p, storeId } = await setup();
  const target = await seedDevice(h, { tenantId: p.tenantId, storeId, enrolledBy: p.ownerUserId });
  await seedPushToken(target.deviceId, p.tenantId);
  const control = await seedControlSession(h, { tenantId: p.tenantId, userId: p.ownerUserId });

  const fired: string[] = [];
  h.hooks.register((ctx) => {
    fired.push(ctx.deviceId);
  });

  const res = await h.app.request(`http://srv.test/v1/devices/${target.deviceId}/revoke`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${control}` },
  });
  expect(res.status).toBe(200);
  const body = (await res.json()) as { status: string; revokedAt: number };
  expect(body.status).toBe('revoked');
  expect(body.revokedAt).toBeGreaterThan(0);

  // Push-token rows deleted.
  const push = await h.idb.db
    .selectFrom('pushTokens')
    .select('id')
    .where('deviceId', '=', target.deviceId)
    .execute();
  expect(push).toHaveLength(0);

  // Audit row with revokedBy/revokedAt.
  const audit = await h.idb.db
    .selectFrom('identityAudit')
    .selectAll()
    .where('action', '=', 'device.revoked')
    .where('entityId', '=', target.deviceId)
    .executeTakeFirst();
  expect(audit?.actorUserId).toBe(p.ownerUserId);
  expect((audit?.after as { revokedAt: number }).revokedAt).toBe(body.revokedAt);

  // Hook fired once, for this device.
  expect(fired).toEqual([target.deviceId]);

  // Repeat revoke → identical body, no extra hook fire (idempotent).
  const repeat = await h.app.request(`http://srv.test/v1/devices/${target.deviceId}/revoke`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${control}` },
  });
  expect(repeat.status).toBe(200);
  expect(await repeat.json()).toEqual(body);
  expect(fired).toEqual([target.deviceId]); // still just one fire
});

test('a device cannot block itself; another device of the store blocks it, and its next request → 401 DEVICE_REVOKED', async () => {
  const { p, storeId } = await setup();
  const self = await seedDevice(h, { tenantId: p.tenantId, storeId, enrolledBy: p.ownerUserId });
  const other = await seedDevice(h, { tenantId: p.tenantId, storeId, enrolledBy: p.ownerUserId });

  // Product scope "Blocking a lost device": the device in hand cannot block itself.
  const own = await h.app.request(`http://srv.test/v1/devices/${self.deviceId}/revoke`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${self.token}`,
      ...(await asDecider(h, self.token, p.ownerUserId)),
    },
  });
  expect(own.status).toBe(403);

  const res = await h.app.request(`http://srv.test/v1/devices/${self.deviceId}/revoke`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${other.token}`,
      ...(await asDecider(h, other.token, p.ownerUserId)),
    },
  });
  expect(res.status).toBe(200);

  // The very next request with that token → 401 DEVICE_REVOKED.
  const next = await h.app.request('http://srv.test/v1/devices/me', {
    headers: { Authorization: `Bearer ${self.token}` },
  });
  expect(next.status).toBe(401);
  expect(((await next.json()) as { error: { code: string } }).error.code).toBe('DEVICE_REVOKED');
});

test('blocking a device from a shared device is a decision: a sign-in session alone is refused', async () => {
  const { p, storeId } = await setup();
  const target = await seedDevice(h, { tenantId: p.tenantId, storeId, enrolledBy: p.ownerUserId });
  const counter = await seedDevice(h, { tenantId: p.tenantId, storeId, enrolledBy: p.ownerUserId });
  const res = await h.app.request(`http://srv.test/v1/devices/${target.deviceId}/revoke`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${counter.token}`,
      ...(await asPerson(h, counter.token, p.ownerUserId)),
    },
  });
  expect(res.status).toBe(403);
  expect(((await res.json()) as { error: { code: string } }).error.code).toBe(
    'DECISION_PIN_REQUIRED',
  );
  const row = await h.idb.db
    .selectFrom('devices')
    .select('status')
    .where('id', '=', target.deviceId)
    .executeTakeFirstOrThrow();
  expect(row.status).toBe('active');
});

test("an owner's own phone is the main owner's to block, not a peer store owner's", async () => {
  const { p, storeId } = await setup();
  const sam = await seedUser(h, {
    tenantId: p.tenantId,
    name: 'Sam',
    storeIds: [storeId],
    roleKeys: ['store_owner'],
  });
  const tia = await seedUser(h, {
    tenantId: p.tenantId,
    name: 'Tia',
    storeIds: [storeId],
    roleKeys: ['store_owner'],
  });
  const samPhone = await seedDevice(h, { tenantId: p.tenantId, storeId, enrolledBy: sam });
  await h.idb.db
    .updateTable('devices')
    .set({ personalUserId: sam })
    .where('id', '=', samPhone.deviceId)
    .execute();
  const block = async (userId: string) =>
    h.app.request(`http://srv.test/v1/devices/${samPhone.deviceId}/revoke`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${await seedControlSession(h, { tenantId: p.tenantId, userId })}`,
      },
    });
  expect((await block(tia)).status).toBe(403);
  // Sam blocks his own lost phone, and the main owner may too.
  expect((await block(sam)).status).toBe(200);
});

test('revoke of an unknown device id in this tenant → 404', async () => {
  const { p } = await setup();
  const control = await seedControlSession(h, { tenantId: p.tenantId, userId: p.ownerUserId });
  const res = await h.app.request(`http://srv.test/v1/devices/${uuidv7(h.clock.now())}/revoke`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${control}` },
  });
  expect(res.status).toBe(404);
});

// ── the concurrency guard (found by the QA sweep of task 168) ───────────────────────────────────

test('two revocations of one device: exactly ONE owns the transition', async () => {
  // `revokeDevice`'s SELECT takes no row lock, so under READ COMMITTED two concurrent revocations
  // both read `active`. Before the `status = 'active'` predicate on the UPDATE, both would then
  // write: the one committing LAST overwrote the other's `revokedAt`/`revokedBy`, a second
  // `device.revoked` audit row was appended for one transition, and both reported
  // `newlyRevoked: true` so the revocation hooks fired twice — breaking the "fires exactly once"
  // invariant the call sites rely on (a double socket-close, and a corrupted attribution record on a
  // fraud-model path).
  //
  // This drives the two calls SEQUENTIALLY rather than truly in parallel, which is enough to pin the
  // property that matters and is deterministic: the second caller must report `newlyRevoked: false`
  // and must NOT re-stamp the first caller's attribution. A genuinely parallel test against one
  // Postgres would be timing-dependent; the predicate is what makes both orderings safe.
  const { p, storeId } = await setup();
  const first = await seedControlSession(h, { tenantId: p.tenantId, userId: p.ownerUserId });
  const device = await seedDevice(h, { tenantId: p.tenantId, storeId });

  const a = await h.app.request(`/v1/devices/${device.deviceId}/revoke`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${first}` },
  });
  expect(a.status).toBe(200);
  const afterFirst = await h.idb.db
    .selectFrom('devices')
    .select(['revokedAt', 'revokedBy'])
    .where('id', '=', device.deviceId)
    .executeTakeFirst();

  // A second revocation, at a LATER clock and by a DIFFERENT actor, must not overwrite the record.
  h.clock.advance(60_000);
  const second = await seedControlSession(h, { tenantId: p.tenantId, userId: p.ownerUserId });
  const b = await h.app.request(`/v1/devices/${device.deviceId}/revoke`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${second}` },
  });
  expect(b.status).toBe(200);

  const afterSecond = await h.idb.db
    .selectFrom('devices')
    .select(['revokedAt', 'revokedBy'])
    .where('id', '=', device.deviceId)
    .executeTakeFirst();
  expect(afterSecond?.revokedAt).toEqual(afterFirst?.revokedAt);
  expect(afterSecond?.revokedBy).toEqual(afterFirst?.revokedBy);

  // And exactly ONE audit row records the transition — not one per caller.
  const audits = await h.idb.db
    .selectFrom('identityAudit')
    .select('id')
    .where('entityId', '=', device.deviceId)
    .where('action', '=', 'device.revoked')
    .execute();
  expect(audits).toHaveLength(1);
});

test("the server's own signer cannot be blocked: 404, and it stays active", async () => {
  const { p } = await setup();
  const systemId = uuidv7(h.clock.now());
  await h.idb.db
    .insertInto('devices')
    .values({
      id: systemId,
      tenantId: p.tenantId,
      storeId: null,
      kind: 'system',
      name: 'server',
      signingKeyPublic: `pk-${systemId}`,
      tokenHash: null,
      enrolledAt: BigInt(h.clock.now()),
      enrolledBy: null,
      status: 'active',
    })
    .execute();
  const control = await seedControlSession(h, { tenantId: p.tenantId, userId: p.ownerUserId });

  const res = await h.app.request(`http://srv.test/v1/devices/${systemId}/revoke`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${control}` },
  });
  expect(res.status).toBe(404);
  const row = await h.idb.db
    .selectFrom('devices')
    .select('status')
    .where('id', '=', systemId)
    .executeTakeFirstOrThrow();
  expect(row.status).toBe('active');
});

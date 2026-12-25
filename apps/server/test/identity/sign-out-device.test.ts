// POST /v1/devices/me/sign-out: a personal device (the web app's browser) ends its own registration;
// a store's shared device may not, and an ended one is refused from then on.
import { afterEach, beforeEach, expect, test } from 'vitest';

import {
  makeIdentityHarness,
  provision,
  seedDevice,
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
  const storeId = p.storeIds[0] as string;
  const shared = await seedDevice(h, { tenantId: p.tenantId, storeId, enrolledBy: p.ownerUserId });
  const personal = await seedDevice(h, {
    tenantId: p.tenantId,
    storeId,
    enrolledBy: p.ownerUserId,
  });
  await h.idb.db
    .updateTable('devices')
    .set({ personalUserId: p.ownerUserId })
    .where('id', '=', personal.deviceId)
    .execute();
  return { p, shared, personal };
}

const signOut = async (token: string): Promise<Response> =>
  h.app.request('http://srv.test/v1/devices/me/sign-out', {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
  });

async function statusOf(deviceId: string) {
  return h.idb.db
    .selectFrom('devices')
    .select(['status', 'revokedBy'])
    .where('id', '=', deviceId)
    .executeTakeFirstOrThrow();
}

test('a personal device ends its own registration, in its person’s name', async () => {
  const { p, personal } = await setup();

  const res = await signOut(personal.token);
  expect(res.status).toBe(200);
  expect(await res.json()).toMatchObject({ deviceId: personal.deviceId, status: 'revoked' });
  expect(await statusOf(personal.deviceId)).toEqual({
    status: 'revoked',
    revokedBy: p.ownerUserId,
  });

  // The token is dead from then on.
  expect((await signOut(personal.token)).status).toBe(401);
});

test('signing out alarms nobody; blocking a device names who did it', async () => {
  const { p, shared, personal } = await setup();
  const ended: (string | null)[] = [];
  h.hooks.register((ctx) => {
    ended.push(ctx.blockedBy);
  });

  await signOut(personal.token);
  expect(ended).toEqual([null]);

  const other = await seedDevice(h, {
    tenantId: p.tenantId,
    storeId: p.storeIds[0] as string,
    enrolledBy: p.ownerUserId,
  });
  await h.idb.db
    .updateTable('devices')
    .set({ personalUserId: p.ownerUserId })
    .where('id', '=', other.deviceId)
    .execute();
  const res = await h.app.request(`http://srv.test/v1/devices/${shared.deviceId}/revoke`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${other.token}`, 'X-Acting-User': p.ownerUserId },
  });
  expect(res.status).toBe(200);
  expect(ended).toEqual([null, p.ownerUserId]);
});

test('a store’s shared device cannot end itself', async () => {
  const { shared } = await setup();

  expect((await signOut(shared.token)).status).toBe(403);
  expect((await statusOf(shared.deviceId)).status).toBe('active');
});

test('without a device token nothing happens', async () => {
  const res = await h.app.request('http://srv.test/v1/devices/me/sign-out', { method: 'POST' });
  expect(res.status).toBe(401);
});

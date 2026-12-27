// POST /v1/devices/me/leave: an owner takes the device in hand to another store. Its registration
// ends; whoever could not register it anywhere else, or may not block devices, cannot end it.
import { afterEach, beforeEach, expect, test } from 'vitest';

import {
  asDecider,
  asPerson,
  makeIdentityHarness,
  provision,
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

async function setup(storeNames: string[]) {
  const p = await provision(h, {
    tenantName: 'T',
    storeNames,
    ownerName: 'Obet',
    ownerLogin: `o-${Math.random()}`,
  });
  const device = await seedDevice(h, {
    tenantId: p.tenantId,
    storeId: p.storeIds[0]!,
    enrolledBy: p.ownerUserId,
  });
  return { ...p, device };
}

const call = async (method: string, path: string, token: string, userId: string) =>
  h.app.request(`http://srv.test/v1/devices${path}`, {
    method,
    headers: { Authorization: `Bearer ${token}`, ...(await asDecider(h, token, userId)) },
  });

const statusOf = async (deviceId: string) =>
  (
    await h.idb.db
      .selectFrom('devices')
      .select('status')
      .where('id', '=', deviceId)
      .executeTakeFirstOrThrow()
  ).status;

interface Listed {
  readonly deviceId: string;
  readonly mayMove: boolean;
  readonly storeName: string;
  readonly personalUserName: string | null;
}
const listed = async (token: string, userId: string) =>
  ((await (await call('GET', '', token, userId)).json()) as { devices: Listed[] }).devices;

test('an owner of two stores takes this device away, and the other owners hear who did it', async () => {
  const { device, ownerUserId, tenantId, storeIds } = await setup(['Waisai', 'Abepura']);
  const other = await seedDevice(h, { tenantId, storeId: storeIds[1]! });
  await h.idb.db
    .updateTable('devices')
    .set({ personalUserId: ownerUserId })
    .where('id', '=', other.deviceId)
    .execute();
  const rows = await listed(device.token, ownerUserId);
  expect(
    rows.map(({ deviceId, mayMove, storeName, personalUserName }) => ({
      deviceId,
      mayMove,
      storeName,
      personalUserName,
    })),
  ).toEqual(
    expect.arrayContaining([
      { deviceId: device.deviceId, mayMove: true, storeName: 'Waisai', personalUserName: null },
      { deviceId: other.deviceId, mayMove: false, storeName: 'Abepura', personalUserName: 'Obet' },
    ]),
  );
  // Offered to someone who only signed in; leaving itself asks for the approval PIN.
  const signedIn = {
    Authorization: `Bearer ${device.token}`,
    ...(await asPerson(h, device.token, ownerUserId)),
  };
  const seen = await h.app.request('http://srv.test/v1/devices', { headers: signedIn });
  expect(
    ((await seen.json()) as { devices: Listed[] }).devices.find(
      (row) => row.deviceId === device.deviceId,
    )?.mayMove,
  ).toBe(true);
  const unproven = await h.app.request('http://srv.test/v1/devices/me/leave', {
    method: 'POST',
    headers: signedIn,
  });
  expect(await unproven.json()).toMatchObject({ error: { code: 'DECISION_PIN_REQUIRED' } });
  expect(await statusOf(device.deviceId)).toBe('active');
  const ended: (string | null)[] = [];
  h.hooks.register((ctx) => {
    ended.push(ctx.blockedBy);
  });
  expect((await call('POST', '/me/leave', device.token, ownerUserId)).status).toBe(200);
  expect(await statusOf(device.deviceId)).toBe('revoked');
  expect(ended).toEqual([ownerUserId]);
  // The token is dead from then on.
  const again = await h.app.request('http://srv.test/v1/devices/me', {
    headers: { Authorization: `Bearer ${device.token}` },
  });
  expect(again.status).toBe(401);
});

test('with no other store to register it at, the device stays', async () => {
  const { device, ownerUserId } = await setup(['Waisai']);
  expect((await listed(device.token, ownerUserId))[0]?.mayMove).toBe(false);
  expect((await call('POST', '/me/leave', device.token, ownerUserId)).status).toBe(403);
  expect(await statusOf(device.deviceId)).toBe('active');
});

test('a store owner of one store cannot take its device to a store they do not own', async () => {
  const { device, tenantId, storeIds } = await setup(['Waisai', 'Abepura']);
  const storeOwner = await seedUser(h, {
    tenantId,
    name: 'Yosua',
    storeIds: [storeIds[0]!],
    roleKeys: ['store_owner'],
  });
  expect((await call('POST', '/me/leave', device.token, storeOwner)).status).toBe(403);
  expect(await statusOf(device.deviceId)).toBe('active');
});

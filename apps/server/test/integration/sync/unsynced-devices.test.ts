// Before deactivating someone, the owner is told which store devices may still hold their work not
// yet sent (owner decision 2026-12-09): the store's shared devices with no live connection now, and
// when each last reached the server. Real Postgres, real routes.
import type { SignedOperation } from '@bolusi/schemas';
import { afterEach, beforeEach, expect, test } from 'vitest';

import { nodeHubScheduler, RealtimeHub } from '../../../src/realtime/hub.js';
import { uuidv7 } from '../../../src/uuidv7.js';
import { makeSyncHarness, type SyncHarness } from './helpers.js';

let h: SyncHarness;
let hub: RealtimeHub;
beforeEach(async () => {
  hub = new RealtimeHub({ now: () => Date.now(), scheduler: nodeHubScheduler });
  h = await makeSyncHarness({ overrides: { realtimeHub: hub } });
});
afterEach(async () => {
  await h.close();
});

/** Hold a live connection for `deviceId`, as an online device does. */
function online(deviceId: string, tenantId: string, storeId: string): void {
  hub.register({
    deviceId,
    tenantId,
    storeId,
    emitPoke: () => undefined,
    probe: () => undefined,
    heartbeatIntervalMs: 3_600_000,
    tracksLiveness: false,
    close: () => undefined,
  });
}

async function staffOf(tenantId: string): Promise<string> {
  return (
    await h.db
      .selectFrom('users')
      .select('id')
      .where('tenantId', '=', tenantId)
      .where('name', '=', 'staff')
      .executeTakeFirstOrThrow()
  ).id;
}

const ask = (auth: string, userId: string) =>
  h.app.request(`http://srv.test/v1/users/${userId}/unsynced-devices`, {
    headers: { Authorization: auth },
  });

test('names the store’s shared devices that are not connected, with when they last sent', async () => {
  const pc = await h.seedDevice(9301);
  const { tenantId, storeId, userId: ownerId } = pc.world;
  const kasir = await staffOf(tenantId);
  const phone = await h.seedDeviceIn(tenantId, storeId, 9302);
  const own = await h.seedDeviceIn(tenantId, storeId, 9303);
  await h.db
    .updateTable('devices')
    .set({ personalUserId: own.world.userId })
    .where('id', '=', own.world.deviceId)
    .execute();
  const elsewhere = await h.seedDeviceIn(tenantId, await h.seedStore(tenantId, 9304), 9305);
  const pushed: SignedOperation[] = [pc.builder.genesis()];
  expect((await h.push(pc.auth, pc.world.deviceId, pushed)).status).toBe(200);
  online(phone.world.deviceId, tenantId, storeId);
  void elsewhere;

  const res = await ask(h.controlAuth(tenantId, ownerId), kasir);
  expect(res.status).toBe(200);
  const { devices } = (await res.json()) as {
    devices: { deviceId: string; name: string | null; lastContactAt: number | null }[];
  };
  expect(devices.map((d) => d.deviceId)).toEqual([pc.world.deviceId]);
  expect(devices[0]!.lastContactAt).toBe(h.clock.now());
});

test('is asked only by who may deactivate them', async () => {
  const pc = await h.seedDevice(9306);
  const { tenantId, storeId } = pc.world;
  const kasir = await staffOf(tenantId);
  const colleague = await h.seedDeviceIn(tenantId, storeId, 9307);
  await h.db.deleteFrom('userRoles').where('userId', '=', colleague.world.userId).execute();
  const res = await ask(h.controlAuth(tenantId, colleague.world.userId), kasir);
  expect(res.status).toBe(403);
  const stranger = await h.seedDevice(9308);
  const other = await ask(h.controlAuth(stranger.world.tenantId, stranger.world.userId), kasir);
  // Another business's person is not found, as deactivating them would be.
  expect(other.status).toBe(404);
});

test('says what they still hold at each store, and only to who may read it', async () => {
  const pc = await h.seedDevice(9309);
  const { tenantId, storeId, userId: ownerId } = pc.world;
  const kasir = await staffOf(tenantId);
  await h.db
    .insertInto('payAdvances')
    .values({
      tenantId,
      storeId,
      id: uuidv7(),
      userId: kasir,
      amount: '200000',
      account: 'cash',
      reason: 'Sekolah anak',
      installment: '0',
      createdAt: String(h.clock.now()),
      createdBy: ownerId,
    })
    .execute();
  const cashFor = (amount: string, voidedAt: string | null = null) => ({
    tenantId,
    storeId,
    id: uuidv7(),
    kind: 'cash_moved',
    subKind: 'withdrawal',
    amount,
    createdAt: String(h.clock.now()),
    createdBy: kasir,
    voidedAt,
  });
  await h.db
    .insertInto('moneyEntries')
    .values([cashFor('300000'), cashFor('50000'), cashFor('900000', String(h.clock.now()))])
    .execute();
  const holds = async () => {
    const res = await ask(h.controlAuth(tenantId, ownerId), kasir);
    return ((await res.json()) as { holds: unknown }).holds;
  };
  expect(await holds()).toEqual([
    { storeId, storeName: expect.any(String), servisan: 0, kasbon: 200_000, handedCash: 350_000 },
  ]);
  await h.db
    .deleteFrom('rolePermissions')
    .where('tenantId', '=', tenantId)
    .where('permissionId', '=', 'pay.advances')
    .execute();
  expect(await holds()).toEqual([
    { storeId, storeName: expect.any(String), servisan: 0, kasbon: 0, handedCash: 350_000 },
  ]);
  await h.db
    .deleteFrom('rolePermissions')
    .where('tenantId', '=', tenantId)
    .where('permissionId', '=', 'money.check_payments')
    .execute();
  expect(await holds()).toEqual([]);
});

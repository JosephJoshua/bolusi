// Tutup kas (money/late-devices.ts): the store's other devices that took cash lately and have been
// silent for over an hour, by name only, for whoever may count this store's drawer.
import type { LateDevicesRes } from '@bolusi/schemas';
import { afterEach, beforeEach, expect, test } from 'vitest';

import { uuidv7 } from '../../src/uuidv7.js';
import {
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

const MINUTE = 60_000;
const DAY = 86_400_000;

async function setup() {
  const p = await provision(h, {
    tenantName: 'T',
    storeNames: ['Sorong Kota', 'Sentani'],
    ownerName: 'O',
    ownerLogin: `o-${Math.random()}`,
  });
  const [here, there] = p.storeIds as [string, string];
  const now = h.clock.now();
  const counting = await seedDevice(h, { tenantId: p.tenantId, storeId: here });
  let seq = 0;
  const device = async (
    name: string,
    { silent, took, storeId = here }: { silent: number; took: number | null; storeId?: string },
  ) => {
    const { deviceId } = await seedDevice(h, { tenantId: p.tenantId, storeId });
    await h.idb.db
      .updateTable('devices')
      .set({ name, lastSeenAt: BigInt(now - silent), lastSyncAt: null })
      .where('id', '=', deviceId)
      .execute();
    if (took === null) return deviceId;
    const id = uuidv7(now);
    await h.idb.db
      .insertInto('moneyEntries')
      .values({
        id,
        tenantId: p.tenantId,
        storeId,
        kind: 'payment_received',
        account: 'cash',
        amount: 50_000,
        createdBy: p.ownerUserId,
        createdAt: BigInt(now - took),
      })
      .execute();
    seq += 1;
    await h.idb.db
      .insertInto('operations')
      .values({
        id: uuidv7(now),
        tenantId: p.tenantId,
        storeId,
        userId: p.ownerUserId,
        deviceId,
        seq: BigInt(seq),
        serverSeq: BigInt(seq),
        type: 'money.payment_received',
        entityType: 'money_entry',
        entityId: id,
        schemaVersion: 1,
        payload: '{}',
        timestampMs: BigInt(now - took),
        source: 'ui',
        previousHash: '0'.repeat(64),
        hash: `${String(seq)}`.padStart(64, '0'),
        signature: 'x',
        signedCoreJcs: '{}',
        receivedAt: BigInt(now - took),
      })
      .execute();
    return deviceId;
  };
  const ask = async (userId: string) => {
    const res = await h.app.request('http://srv.test/v1/ai/cash/late-devices', {
      headers: {
        Authorization: `Bearer ${counting.token}`,
        ...(await asPerson(h, counting.token, userId)),
      },
    });
    return { status: res.status, body: (await res.json()) as LateDevicesRes };
  };
  return { p, here, there, device, ask };
}

test('names only the devices of this store that took cash lately and went silent', async () => {
  const { p, there, device, ask } = await setup();
  await device('HP Kasir Depan', { silent: 3 * 60 * MINUTE, took: DAY });
  await device('HP di saku', { silent: 20 * MINUTE, took: DAY });
  await device('HP Teknisi', { silent: 3 * 60 * MINUTE, took: null });
  await device('HP lama', { silent: 20 * DAY, took: 20 * DAY });
  await device('HP Sentani', { silent: 3 * 60 * MINUTE, took: DAY, storeId: there });
  const blocked = await device('HP hilang', { silent: 3 * 60 * MINUTE, took: DAY });
  await h.idb.db
    .updateTable('devices')
    .set({ status: 'revoked', revokedAt: BigInt(h.clock.now()) })
    .where('id', '=', blocked)
    .execute();
  expect(await ask(p.ownerUserId)).toEqual({ status: 200, body: { names: ['HP Kasir Depan'] } });
});

test('someone who may not count this drawer is told nothing', async () => {
  const { p, here, there, device, ask } = await setup();
  await device('HP Kasir Depan', { silent: 3 * 60 * MINUTE, took: DAY });
  const technician = await seedUser(h, {
    tenantId: p.tenantId,
    name: 'Tono',
    storeIds: [here],
    roleKeys: ['technician'],
  });
  expect((await ask(technician)).status).toBe(403);
  const elsewhere = await seedUser(h, {
    tenantId: p.tenantId,
    name: 'Eka',
    storeIds: [there],
    roleKeys: ['store_owner'],
  });
  expect((await ask(elsewhere)).status).toBeGreaterThanOrEqual(401);
});

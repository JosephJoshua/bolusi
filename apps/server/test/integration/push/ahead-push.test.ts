// The push for each expected shortage (owner decision 2026-12-23): from 08:00 WIT, once a day,
// whoever may read the forecast of every store is told when the money is expected to run short; one
// shortage is told once. Real PG16 (RLS via appForTenant), FakePushPort (no real Expo).
import { AHEAD_PERMISSIONS } from '@bolusi/modules/repair';
import { storeTime } from '@bolusi/schemas';
import { afterAll, beforeAll, beforeEach, expect, test } from 'vitest';

import { isSameShortage, sendDueShortages } from '../../../src/push/ahead-push.js';
import { InMemorySyncCoalescer, NO_LIVE_CONNECTIONS } from '../../../src/push/fanout.js';
import { validateComposedPush } from '../../../src/push/payload.js';
import { FakePushPort } from '../../../src/push/port.js';
import {
  detUuid,
  expoToken,
  makePushHarness,
  type DeviceContext,
  type PushHarness,
} from '../../helpers/push.js';

const DAY = 86_400_000;
const MORNING = storeTime(2026, 12, 10, 8, 1);

let h: PushHarness;
let port: FakePushPort;
let clock = MORNING;

beforeAll(async () => {
  h = await makePushHarness();
});
afterAll(async () => {
  await h.close();
});
beforeEach(() => {
  port = new FakePushPort();
  clock = MORNING;
});

const sweep = (tenantId: string) =>
  sendDueShortages({
    authDirectory: { findEveningTenants: () => Promise.resolve([tenantId]) },
    forTenant: h.testDb.appForTenant,
    pushDelivery: {
      forTenant: h.testDb.appForTenant,
      pushPort: port,
      liveConnections: NO_LIVE_CONNECTIONS,
      coalescer: new InMemorySyncCoalescer(),
      receiptScheduler: { schedule: () => undefined },
      now: () => clock,
    },
    now: () => clock,
  });

async function phoneOf(device: DeviceContext): Promise<string> {
  const token = expoToken(`tok:${device.deviceId}`);
  await h.seedPushToken({
    tenantId: device.tenantId,
    deviceId: device.deviceId,
    userId: device.userId,
    token,
    personal: true,
  });
  return token;
}

let lines = 0;
/** One Kas record of the drawer: money in, or out below nothing. */
async function moved(device: DeviceContext, at: number, amount: number, other: string) {
  lines += 1;
  const entryId = detUuid(`entry:${String(lines)}`);
  await h.db
    .insertInto('moneyLines')
    .values(
      [
        { account: 'cash', value: amount },
        { account: other, value: -amount },
      ].map(({ account, value }) => ({
        id: detUuid(`line:${String(lines)}:${account}`),
        tenantId: device.tenantId,
        storeId: device.storeId!,
        entryId,
        at: String(at),
        account,
        debit: String(Math.max(0, value)),
        credit: String(Math.max(0, -value)),
      })),
    )
    .execute();
}

/** `days` days of 100.000 in and 200.000 out, ending with `left` in the drawer. */
async function losing(device: DeviceContext, days: number, left: number) {
  await moved(device, MORNING - days * DAY, left + days * 100_000, 'service_revenue');
  for (let back = days; back >= 1; back -= 1) {
    await moved(device, MORNING - back * DAY, 100_000, 'service_revenue');
    await moved(device, MORNING - back * DAY, -200_000, 'expense');
  }
}

test('one shortage: its day may move a little, and it may be gone for a few mornings', () => {
  const seen = { shortOn: '2026-12-20', seenOn: '2026-12-10' };
  expect(isSameShortage(null, seen)).toBe(false);
  expect(isSameShortage(seen, { shortOn: '2026-12-24', seenOn: '2026-12-13' })).toBe(true);
  // The next month's pay is another one, and so is one after the money was enough for long.
  expect(isSameShortage(seen, { shortOn: '2027-01-02', seenOn: '2026-12-11' })).toBe(false);
  expect(isSameShortage(seen, { shortOn: '2026-12-21', seenOn: '2026-12-21' })).toBe(false);
});

test('from 08:00 the owner is told once, with no figure; one who reads one store alone is not', async () => {
  const owner = await h.seedDevice('ah-owner');
  const { tenantId } = owner;
  const other = await h.seedStore(tenantId, 'ah-other');
  const partner = await h.seedDeviceInTenant('ah-partner', { tenantId, storeId: other });
  const cashier = await h.seedDeviceInTenant('ah-cashier', { tenantId, storeId: owner.storeId });
  const tOwner = await phoneOf(owner);
  await phoneOf(partner);
  await phoneOf(cashier);
  for (const storeId of [owner.storeId, other]) {
    await h.grantPermissions({ tenantId, userId: owner.userId, storeId }, AHEAD_PERMISSIONS);
  }
  await h.grantPermissions({ tenantId, userId: partner.userId, storeId: other }, AHEAD_PERMISSIONS);
  await losing(owner, 60, 1_000_000);

  clock = MORNING - 2 * 60_000;
  await sweep(tenantId);
  expect(port.allSent).toEqual([]);

  clock = MORNING;
  await sweep(tenantId);
  expect(port.allSent.map((m) => m.to)).toEqual([tOwner]);
  const { push } = port.allSent[0]!;
  expect(push).toMatchObject({
    data: { category: 'ahead', route: 'ahead', params: {} },
    channelId: 'bolusi.ahead',
  });
  expect(JSON.stringify(push)).not.toMatch(/Rp|\d{3}/);
  expect(validateComposedPush(push).success).toBe(true);

  // Later that morning, and the mornings after while it stands: nothing more.
  for (const later of [3_600_000, DAY, 2 * DAY]) {
    clock = MORNING + later;
    await sweep(tenantId);
  }
  expect(port.allSent).toHaveLength(1);
});

test('enough money, or too few records to estimate, tells nobody', async () => {
  for (const [seed, days, left] of [
    ['ah-enough', 60, 90_000_000],
    ['ah-early', 14, 0],
  ] as const) {
    const owner = await h.seedDevice(seed);
    await phoneOf(owner);
    await h.grantPermissions(
      { tenantId: owner.tenantId, userId: owner.userId, storeId: owner.storeId },
      AHEAD_PERMISSIONS,
    );
    await losing(owner, days, left);
    await sweep(owner.tenantId);
  }
  expect(port.allSent).toEqual([]);
});

// The push for each expected shortage (owner decision 2026-12-23): from 08:00 WIT, once a day,
// whoever may read the forecast of every store is told when the money is expected to run short; one
// shortage is told once. Real PG16 (RLS via appForTenant), FakePushPort (no real Expo).
import { AHEAD_PERMISSIONS } from '@bolusi/modules/repair';
import { PAY_APPROVAL_KIND, PAY_PERMISSION } from '@bolusi/modules/pay';
import { ALL_BOOKS_PERMISSIONS } from '../../../src/reports/tax.js';
import { storeTime } from '@bolusi/schemas';
import { afterAll, beforeAll, beforeEach, expect, test } from 'vitest';

import { isSameShortage, sendDueMornings } from '../../../src/push/ahead-push.js';
import { InMemorySyncCoalescer, NO_LIVE_CONNECTIONS } from '../../../src/push/fanout.js';
import { ChatPacer } from '../../../src/push/chat-pace.js';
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
  sendDueMornings({
    authDirectory: { findEveningTenants: () => Promise.resolve([tenantId]) },
    forTenant: h.testDb.appForTenant,
    pushDelivery: {
      forTenant: h.testDb.appForTenant,
      pushPort: port,
      liveConnections: NO_LIVE_CONNECTIONS,
      coalescer: new InMemorySyncCoalescer(),
      chatPacer: new ChatPacer(),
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

test('PPh final not recorded as paid is told five days before it is due and on the day', async () => {
  const owner = await h.seedDevice('tx-owner');
  const { tenantId } = owner;
  const cashier = await h.seedDeviceInTenant('tx-cashier', { tenantId, storeId: owner.storeId });
  const token = await phoneOf(owner);
  await phoneOf(cashier);
  await h.grantPermissions(
    { tenantId, userId: owner.userId, storeId: owner.storeId },
    ALL_BOOKS_PERMISSIONS,
  );
  await h.db
    .insertInto('taxSettings')
    .values({
      tenantId,
      form: 'personalPt',
      pkp: false,
      finalUntil: null,
      updatedAt: String(MORNING),
      updatedBy: owner.userId,
    })
    .execute();
  await moved(owner, storeTime(2026, 11, 20, 10, 0), 40_000_000, 'service_revenue');
  const morning = async (month: number, date: number) => {
    port = new FakePushPort();
    clock = storeTime(month === 1 ? 2027 : 2026, month, date, 8, 1);
    await sweep(tenantId);
    return port.allSent.map(({ to, push }) => [to, 'body' in push ? push.body : null]);
  };
  const soon = 'Batas bayar PPh bulan lalu tanggal 15. Ketuk untuk melihat jumlahnya.';
  const today = 'Hari ini batas setor PPh bulan lalu. Ketuk untuk melihat jumlahnya.';
  expect(await morning(12, 9)).toEqual([]);
  expect(await morning(12, 10)).toEqual([[token, soon]]);
  const { push } = port.allSent[0]!;
  expect(push.data).toEqual({ category: 'ahead', route: 'tax', params: {} });
  expect(validateComposedPush(push).success).toBe(true);
  expect(await morning(12, 11)).toEqual([]);
  expect(await morning(12, 15)).toEqual([[token, today]]);
  // December's, once recorded as paid, is not told; nor is a month with nothing to pay.
  await moved(owner, storeTime(2026, 12, 20, 10, 0), 10_000_000, 'service_revenue');
  await h.db
    .insertInto('moneyOwnerEntries')
    .values({
      id: detUuid('tax-paid'),
      tenantId,
      storeId: owner.storeId!,
      kind: 'tax_paid',
      account: 'owner_capital',
      amount: '50000',
      taxMonth: '2026-12',
      createdAt: String(storeTime(2027, 1, 5, 9, 0)),
      createdBy: owner.userId,
    })
    .execute();
  expect(await morning(1, 10)).toEqual([]);
});

test('whoever did not clock out yesterday is asked once the morning after', async () => {
  const clocked = async (
    device: DeviceContext,
    kind: 'in' | 'out',
    at: number,
    seed: string,
  ): Promise<void> => {
    const { tenantId, userId } = device;
    await h.db
      .insertInto('payAttendance')
      .values({
        id: detUuid(`clock:${seed}`),
        tenantId,
        storeId: device.storeId!,
        userId,
        kind,
        at: String(at),
        photoJson: '{}',
      })
      .execute();
  };
  const forgot = await h.seedDevice('co-forgot');
  const { tenantId, storeId } = forgot;
  const at = { tenantId, storeId };
  const went = await h.seedDeviceInTenant('co-went', at);
  const late = await h.seedDeviceInTenant('co-late', at);
  const sent = await h.seedDeviceInTenant('co-sent', at);
  const owner = await h.seedDeviceInTenant('co-owner', at);
  const told = await phoneOf(forgot);
  for (const device of [went, late, sent, owner]) await phoneOf(device);
  for (const { userId } of [forgot, went, late, sent]) {
    await h.grantPermissions({ ...at, userId }, [PAY_PERMISSION.clock]);
  }
  await h.grantPermissions({ ...at, userId: owner.userId }, [
    PAY_PERMISSION.clock,
    PAY_PERMISSION.manage,
  ]);
  const morning = storeTime(2026, 12, 9, 9);
  for (const device of [forgot, went, late, sent, owner]) {
    await clocked(device, 'in', morning, `in:${device.userId}`);
  }
  await clocked(went, 'out', storeTime(2026, 12, 9, 18), 'out:went');
  // Past midnight is still that day.
  await clocked(late, 'out', storeTime(2026, 12, 10, 0, 30), 'out:late');
  // Left open two days before: that day's own morning asked about it.
  await clocked(went, 'in', storeTime(2026, 12, 8, 9), 'in:before');
  await h.db
    .insertInto('approvalRequests')
    .values({
      id: detUuid('co-ask'),
      tenantId,
      storeId: storeId!,
      kind: PAY_APPROVAL_KIND.clockCorrection,
      status: 'waiting',
      requestedBy: sent.userId,
      requestedAt: String(MORNING - 3_600_000),
      inputJson: JSON.stringify({ kind: 'out', at: storeTime(2026, 12, 9, 18) }),
      amount: 0,
      basis: '',
      reason: 'Lupa',
      targetId: sent.userId,
      targetType: 'user',
    })
    .execute();

  clock = MORNING;
  await sweep(tenantId);
  expect(port.allSent.map((one) => one.to)).toEqual([told]);
  const { push } = port.allSent[0]!;
  expect(push.data).toEqual({ category: 'work', route: 'clock', params: { storeId } });
  expect(validateComposedPush(push).success).toBe(true);
  for (const later of [3_600_000, DAY]) {
    clock = MORNING + later;
    await sweep(tenantId);
  }
  expect(port.allSent).toHaveLength(1);
});

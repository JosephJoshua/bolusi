// The morning run-out push (smart reordering, owner decision 2026-12-16): from 08:00 WIT, once a
// day, whoever buys for a store is told when one of its parts will run out before a new order could
// arrive; nobody else is. A part is told once while it stays at risk, and again only after it was
// out of risk. Real PG16 (RLS via appForTenant), FakePushPort (no real Expo).
import { PURCHASING_PERMISSION } from '@bolusi/modules/purchasing';
import { REPAIR_PERMISSION } from '@bolusi/modules/repair';
import { SALES_PERMISSION } from '@bolusi/modules/sales';
import { storeTime } from '@bolusi/schemas';
import { afterAll, beforeAll, beforeEach, expect, test } from 'vitest';

import {
  InMemorySyncCoalescer,
  NO_LIVE_CONNECTIONS,
  sendBookingRequested,
  sendLinkOrder,
  sendMessageLimit,
  sendReorderNeeded,
  type PushDeliveryDeps,
} from '../../../src/push/fanout.js';
import { ChatPacer } from '../../../src/push/chat-pace.js';
import { validateComposedPush } from '../../../src/push/payload.js';
import { FakePushPort } from '../../../src/push/port.js';
import { runoutDueDay, sendDueRunouts } from '../../../src/push/runout-push.js';
import {
  detUuid,
  expoToken,
  makePushHarness,
  type DeviceContext,
  type PushHarness,
} from '../../helpers/push.js';

const DAY = 86_400_000;

let h: PushHarness;
let port: FakePushPort;
let clock = 0;

function deps(): PushDeliveryDeps {
  return {
    forTenant: h.testDb.appForTenant,
    pushPort: port,
    liveConnections: NO_LIVE_CONNECTIONS,
    coalescer: new InMemorySyncCoalescer(),
    chatPacer: new ChatPacer(),
    receiptScheduler: { schedule: () => undefined },
    now: () => clock,
  };
}

beforeAll(async () => {
  h = await makePushHarness();
});
afterAll(async () => {
  await h.close();
});
beforeEach(() => {
  port = new FakePushPort();
});

/** The person's own phone at their store, with a push token. */
async function phoneOf(device: DeviceContext): Promise<string> {
  await h.db
    .updateTable('devices')
    .set({ personalUserId: device.userId })
    .where('id', '=', device.deviceId)
    .execute();
  await h.db
    .insertInto('userStores')
    .values({ tenantId: device.tenantId, userId: device.userId, storeId: device.storeId! })
    .onConflict((oc) => oc.doNothing())
    .execute();
  const value = expoToken(`tok:${device.deviceId}`);
  await h.seedPushToken({
    tenantId: device.tenantId,
    deviceId: device.deviceId,
    userId: device.userId,
    token: value,
  });
  return value;
}

/** A part counted at `stock` 20 days before `now`, then taken one a day: about one a day. */
async function partInUse(device: DeviceContext, seed: string, stock: number, now: number) {
  const itemId = detUuid(`item:${seed}`);
  const base = { tenantId: device.tenantId, storeId: device.storeId!, userId: device.userId };
  await h.db
    .insertInto('inventoryItems')
    .values({
      id: itemId,
      tenantId: device.tenantId,
      name: `LCD ${seed}`,
      archived: 0,
      nameAuto: 0,
      fieldValues: '{}',
      createdAt: 1,
      createdBy: device.userId,
      updatedAt: 1,
      updatedBy: device.userId,
    })
    .execute();
  const start = now - 20 * DAY;
  await h.db
    .insertInto('inventoryMovements')
    .values({
      ...base,
      id: detUuid(`count:${seed}`),
      itemId,
      kind: 'counted',
      qty: stock,
      counted: stock,
      at: start,
    })
    .execute();
  for (let day = 1; day <= 20; day += 1) {
    await h.db
      .insertInto('inventoryMovements')
      .values({
        ...base,
        id: detUuid(`take:${seed}:${String(day)}`),
        itemId,
        kind: 'taken',
        qty: -1,
        at: start + day * DAY - 3_600_000,
      })
      .execute();
  }
  return itemId;
}

test('whoever buys for the store is told, on their phone there, and nobody else', async () => {
  const owner = await h.seedDevice('ro-owner');
  const at = { tenantId: owner.tenantId, storeId: owner.storeId };
  const cashier = await h.seedDeviceInTenant('ro-cashier', at);
  const tOwner = await phoneOf(owner);
  await phoneOf(cashier);
  await h.grantPermissions({ ...at, userId: owner.userId }, [PURCHASING_PERMISSION.buy]);

  await sendReorderNeeded(deps(), { tenantId: owner.tenantId, storeId: owner.storeId! });

  expect(port.allSent.map((m) => m.to)).toEqual([tOwner]);
  const push = port.allSent[0]!.push;
  expect(push).toMatchObject({
    data: { category: 'reorder', route: 'reorder', params: { storeId: owner.storeId } },
    title: 'Barang perlu dipesan',
    channelId: 'bolusi.reorder',
  });
  expect(validateComposedPush(push).success).toBe(true);
});

test('whoever buys for several stores hears of each on their own phone, never on another store’s PC', async () => {
  const owner = await h.seedDevice('ro2-owner');
  const { tenantId, userId } = owner;
  const tOwner = await phoneOf(owner);
  const away = await h.seedStore(tenantId, 'ro2-away');
  for (const storeId of [owner.storeId!, away]) {
    await h.db
      .insertInto('userStores')
      .values({ tenantId, userId, storeId })
      .onConflict((oc) => oc.doNothing())
      .execute();
  }
  await h.grantPermissions({ tenantId, userId, storeId: away }, [
    PURCHASING_PERMISSION.buy,
    SALES_PERMISSION.sell,
    REPAIR_PERMISSION.intake,
    REPAIR_PERMISSION.setUncollectedDays,
  ]);
  // They are signed in on their own store's shared PC too: what happens at the other store is not
  // that PC's.
  const counter = await h.seedDeviceInTenant('ro2-counter', { tenantId, storeId: owner.storeId });
  await h.seedPushToken({ tenantId, deviceId: counter.deviceId, userId });
  await h.db
    .insertInto('personSessions')
    .values({
      id: detUuid('ro2:session'),
      tenantId,
      deviceId: counter.deviceId,
      userId,
      tokenHash: detUuid('ro2:hash'),
      createdAt: BigInt(clock - 1_000),
      expiresAt: BigInt(clock + 3_600_000),
      revokedAt: null,
    })
    .execute();
  // Someone who left the store keeps their rights row, but does not work there.
  const left = await h.seedDeviceInTenant('ro2-left', { tenantId, storeId: owner.storeId });
  await phoneOf(left);
  await h.grantPermissions({ tenantId, userId: left.userId, storeId: away }, [
    PURCHASING_PERMISSION.buy,
  ]);
  await h.db
    .deleteFrom('userStores')
    .where('userId', '=', left.userId)
    .where('storeId', '=', away)
    .execute();

  const at = { tenantId, storeId: away };
  const quoteId = detUuid('ro2:quote');
  const bookingId = detUuid('ro2:booking');
  await sendReorderNeeded(deps(), at);
  await sendLinkOrder(deps(), { ...at, quoteId, kind: 'ordered' });
  await sendBookingRequested(deps(), { ...at, bookingId });
  await sendMessageLimit(deps(), { ...at, usedUp: false });

  expect(port.allSent.map((m) => [m.to, m.push.data])).toEqual([
    [tOwner, { category: 'reorder', route: 'reorder', params: { storeId: away } }],
    [tOwner, { category: 'order', route: 'quotes', params: { quoteId, storeId: away } }],
    [tOwner, { category: 'booking', route: 'bookings', params: { bookingId, storeId: away } }],
    [tOwner, { category: 'messages', route: 'messages', params: { storeId: away } }],
  ]);
  for (const { push } of port.allSent) expect(validateComposedPush(push).success).toBe(true);
});

test('from 08:00 once a day, a part is told when it becomes at risk and not again while it stays', async () => {
  const owner = await h.seedDevice('ro-sweep');
  const at = { tenantId: owner.tenantId, storeId: owner.storeId };
  const tOwner = await phoneOf(owner);
  await h.grantPermissions({ ...at, userId: owner.userId }, [PURCHASING_PERMISSION.buy]);
  const morning = storeTime(2026, 12, 10, 8, 1);
  // 25 counted, 20 taken: 5 left at one a day, fewer days than the 14 a supply takes.
  const lcd = await partInUse(owner, 'ro-lcd', 25, morning);
  // Plenty left: lasts longer than any supply takes.
  await partInUse(owner, 'ro-glass', 200, morning);
  const sweep = {
    authDirectory: { findEveningTenants: () => Promise.resolve([owner.tenantId]) },
    forTenant: h.testDb.appForTenant,
    pushDelivery: deps(),
    now: () => clock,
  };

  clock = morning - 2 * 60_000;
  expect(runoutDueDay(clock)).toBeNull();
  await sendDueRunouts(sweep);
  expect(port.allSent).toEqual([]);

  clock = morning;
  await sendDueRunouts(sweep);
  expect(port.allSent.map((m) => m.to)).toEqual([tOwner]);
  const told = await h.db
    .selectFrom('inventoryRunoutParts')
    .select('itemId')
    .where('storeId', '=', owner.storeId!)
    .execute();
  expect(told.map((row) => row.itemId)).toEqual([lcd]);

  // Later the same morning: the day is claimed, nothing is told twice.
  clock = morning + 3_600_000;
  await sendDueRunouts(sweep);
  expect(port.allSent).toHaveLength(1);

  // The next morning the part is still at risk: already told.
  clock = morning + DAY;
  await sendDueRunouts(sweep);
  expect(port.allSent).toHaveLength(1);

  // Restocked, it leaves the told list; when it is at risk again, it is told again.
  await h.db
    .insertInto('inventoryMovements')
    .values({
      tenantId: owner.tenantId,
      storeId: owner.storeId!,
      userId: owner.userId,
      id: detUuid('recount:ro-lcd'),
      itemId: lcd,
      kind: 'counted',
      qty: 100,
      counted: 100,
      at: morning + DAY + 3_600_000,
    })
    .execute();
  clock = morning + 2 * DAY;
  await sendDueRunouts(sweep);
  expect(port.allSent).toHaveLength(1);
  expect(
    await h.db
      .selectFrom('inventoryRunoutParts')
      .select('itemId')
      .where('storeId', '=', owner.storeId!)
      .execute(),
  ).toEqual([]);
  await h.db
    .insertInto('inventoryMovements')
    .values({
      tenantId: owner.tenantId,
      storeId: owner.storeId!,
      userId: owner.userId,
      id: detUuid('recount2:ro-lcd'),
      itemId: lcd,
      kind: 'counted',
      qty: 2,
      counted: 2,
      at: morning + 2 * DAY + 3_600_000,
    })
    .execute();
  clock = morning + 3 * DAY;
  await sendDueRunouts(sweep);
  expect(port.allSent.map((m) => m.to)).toEqual([tOwner, tOwner]);
});

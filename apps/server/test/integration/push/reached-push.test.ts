// Work that reached someone (product-scope.md, "Work that reaches someone"): a colleague's servisan
// and goods from another store are told to the one they are for, by what they may do in that store.
// Real PG16 (RLS via appForTenant), FakePushPort (no real Expo).
import { INVENTORY_PERMISSION } from '@bolusi/modules/inventory';
import { REPAIR_PERMISSION } from '@bolusi/modules/repair';
import { afterAll, beforeAll, beforeEach, expect, test } from 'vitest';

import {
  InMemorySyncCoalescer,
  NO_LIVE_CONNECTIONS,
  sendReached,
  type PushDeliveryDeps,
} from '../../../src/push/fanout.js';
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

let h: PushHarness;
let port: FakePushPort;

const deps = (): PushDeliveryDeps => ({
  forTenant: h.testDb.appForTenant,
  pushPort: port,
  liveConnections: NO_LIVE_CONNECTIONS,
  coalescer: new InMemorySyncCoalescer(),
  chatPacer: new ChatPacer(),
  receiptScheduler: { schedule: () => undefined },
  now: () => h.clock.now(),
});

beforeAll(async () => {
  h = await makePushHarness();
});
afterAll(async () => {
  await h.close();
});
beforeEach(() => {
  port = new FakePushPort();
});

/** The person's own phone, at a store they work in with these permissions. */
async function phoneOf(device: DeviceContext, permissions: readonly string[]): Promise<string> {
  const { tenantId, userId, deviceId } = device;
  const storeId = device.storeId!;
  await h.db
    .updateTable('devices')
    .set({ personalUserId: userId })
    .where('id', '=', deviceId)
    .execute();
  await h.db
    .insertInto('userStores')
    .values({ tenantId, userId, storeId })
    .onConflict((oc) => oc.doNothing())
    .execute();
  if (permissions.length > 0) await h.grantPermissions({ tenantId, userId, storeId }, permissions);
  const token = expoToken(`tok:${deviceId}`);
  await h.seedPushToken({ tenantId, deviceId, userId, token });
  return token;
}

/** A servisan `cashier` gave to `technicianId`. */
async function assigned(cashier: DeviceContext, technicianId: string): Promise<string> {
  const base = { tenantId: cashier.tenantId, storeId: cashier.storeId! };
  const customerId = detUuid(`customer:${technicianId}`);
  const ticketId = detUuid(`ticket:${technicianId}`);
  const by = cashier.userId;
  await h.db
    .insertInto('repairCustomers')
    .values({
      ...base,
      id: customerId,
      name: 'Yohanis',
      phone: null,
      createdAt: 1n,
      createdBy: by,
      updatedAt: 1n,
      updatedBy: by,
    })
    .execute();
  await h.db
    .insertInto('repairTickets')
    .values({
      ...base,
      id: ticketId,
      ticketNumber: 'K7Q-0001',
      customerId,
      deviceBrand: 'Xiaomi',
      deviceModel: 'Redmi Note 12',
      deviceColor: '',
      complaint: 'Mati total',
      intakeNotes: '',
      checklistJson: '[]',
      peripheralsJson: '[]',
      outcome: 'received',
      location: 'in_store',
      technicianId,
      quoteTotal: 0n,
      createdAt: 1n,
      createdBy: by,
      updatedAt: 2n,
    })
    .execute();
  await h.db
    .insertInto('repairTicketEvents')
    .values({
      ...base,
      id: detUuid(`assigned:${ticketId}`),
      ticketId,
      kind: 'repair.technician_assigned',
      actorId: by,
      at: 2n,
      detailJson: JSON.stringify({ technicianId }),
    })
    .execute();
  return ticketId;
}

const ASSIGNED = 'repair.technician_assigned';

test('a technician given a servisan is told, and neither a colleague nor whoever gave it', async () => {
  const cashier = await h.seedDevice('rp-cashier');
  const at = { tenantId: cashier.tenantId, storeId: cashier.storeId };
  const tech = await h.seedDeviceInTenant('rp-tech', at);
  const other = await h.seedDeviceInTenant('rp-other', at);
  const all = [REPAIR_PERMISSION.read, REPAIR_PERMISSION.work, REPAIR_PERMISSION.intake];
  await phoneOf(cashier, all);
  const told = await phoneOf(tech, all);
  await phoneOf(other, all);
  const ticketId = await assigned(cashier, tech.userId);
  const ops = [{ id: detUuid(`assigned:${ticketId}`), type: ASSIGNED, entityId: ticketId }];

  await sendReached(deps(), { tenantId: cashier.tenantId, ops });
  expect(port.allSent.map((m) => m.to)).toEqual([told]);
  const push = port.allSent[0]!.push;
  expect(push).toMatchObject({
    data: { category: 'work', route: 'servisan', params: { ticketId, storeId: cashier.storeId } },
    channelId: 'bolusi.work',
  });
  expect(() => validateComposedPush(push)).not.toThrow();
  // A lock screen shows neither the customer nor the number.
  expect(JSON.stringify(push)).not.toMatch(/Yohanis|K7Q|Redmi/);

  // Another business naming the same servisan reads nothing.
  port = new FakePushPort();
  const stranger = await h.seedDevice('rp-stranger');
  await sendReached(deps(), { tenantId: stranger.tenantId, ops });
  expect(port.allSent).toEqual([]);
});

test('someone who may no longer do the work is not told of it', async () => {
  const cashier = await h.seedDevice('rq-cashier');
  const tech = await h.seedDeviceInTenant('rq-tech', {
    tenantId: cashier.tenantId,
    storeId: cashier.storeId,
  });
  await phoneOf(tech, [REPAIR_PERMISSION.read]);
  const ticketId = await assigned(cashier, tech.userId);
  await sendReached(deps(), {
    tenantId: cashier.tenantId,
    ops: [{ id: detUuid(`assigned:${ticketId}`), type: ASSIGNED, entityId: ticketId }],
  });
  expect(port.allSent).toEqual([]);
});

test('a Kiriman tells those who count goods in at the store it goes to, never its sender’s', async () => {
  const sender = await h.seedDevice('rk-sender');
  const { tenantId } = sender;
  const toStoreId = await h.seedStore(tenantId, 'rk-to');
  const receiver = await h.seedDeviceInTenant('rk-receiver', { tenantId, storeId: toStoreId });
  const looker = await h.seedDeviceInTenant('rk-looker', { tenantId, storeId: toStoreId });
  const beside = await h.seedDeviceInTenant('rk-beside', { tenantId, storeId: sender.storeId });
  const may = [INVENTORY_PERMISSION.read, INVENTORY_PERMISSION.receive];
  await phoneOf(sender, may);
  await phoneOf(beside, may);
  await phoneOf(looker, [INVENTORY_PERMISSION.read]);
  const told = await phoneOf(receiver, may);
  const transferId = detUuid('transfer:rk');
  await h.db
    .insertInto('inventoryTransfers')
    .values({
      id: transferId,
      tenantId,
      storeId: sender.storeId!,
      toStoreId,
      transferNumber: 'TR-K7Q-0001',
      place: 'baik',
      sentBy: sender.userId,
      sentAt: 5n,
    })
    .execute();
  await h.db
    .insertInto('inventoryTransferLines')
    .values({
      transferId,
      position: 0,
      tenantId,
      itemId: detUuid('item:rk'),
      itemName: 'LCD',
      qty: 2,
    })
    .execute();

  await sendReached(deps(), {
    tenantId,
    ops: [{ id: transferId, type: 'inventory.transfer_sent', entityId: transferId }],
  });
  expect(port.allSent.map((m) => [m.to, m.push.data])).toEqual([
    [told, { category: 'goods', route: 'transfers', params: { transferId, storeId: toStoreId } }],
  ]);
});

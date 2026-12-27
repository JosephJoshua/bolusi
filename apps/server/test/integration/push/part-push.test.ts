// The part a servisan waits for came in (owner decision 2026-12-09): its technician is told, on the
// phones of that store where they are the person now and on their own phone wherever it is kept, once
// per servisan; nobody else is, and a part
// nobody waits for, or a servisan back at work, tells nobody. Real PG16 (RLS via appForTenant),
// FakePushPort (no real Expo).
import { arrivedPart } from '@bolusi/modules/repair';
import { afterAll, beforeAll, beforeEach, expect, test } from 'vitest';

import {
  InMemorySyncCoalescer,
  NO_LIVE_CONNECTIONS,
  sendPartArrived,
  sendPriceAnswered,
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

function deps(): PushDeliveryDeps {
  return {
    forTenant: h.testDb.appForTenant,
    pushPort: port,
    liveConnections: NO_LIVE_CONNECTIONS,
    coalescer: new InMemorySyncCoalescer(),
    chatPacer: new ChatPacer(),
    receiptScheduler: { schedule: () => undefined },
    now: () => h.clock.now(),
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

/** A servisan held by `technician`, waiting for `itemId` (or for nothing named) since its pause. */
async function waiting(
  technician: DeviceContext,
  seed: string,
  part: string | null,
  outcome = 'waiting_for_parts',
): Promise<string> {
  const base = { tenantId: technician.tenantId, storeId: technician.storeId! };
  const customerId = detUuid(`customer:${seed}`);
  const ticketId = detUuid(`ticket:${seed}`);
  await h.db
    .insertInto('repairCustomers')
    .values({
      ...base,
      id: customerId,
      name: 'Yohanis',
      phone: null,
      createdAt: 1n,
      createdBy: technician.userId,
      updatedAt: 1n,
      updatedBy: technician.userId,
    })
    .execute();
  await h.db
    .insertInto('repairTickets')
    .values({
      ...base,
      id: ticketId,
      ticketNumber: `K7Q-${seed}`,
      customerId,
      deviceBrand: 'Xiaomi',
      deviceModel: 'Redmi Note 12',
      deviceColor: '',
      complaint: 'Mati total',
      intakeNotes: '',
      checklistJson: '[]',
      peripheralsJson: '[]',
      outcome,
      location: 'in_store',
      technicianId: technician.userId,
      quoteTotal: 0n,
      createdAt: 1n,
      createdBy: technician.userId,
      updatedAt: 1n,
    })
    .execute();
  await h.db
    .insertInto('repairTicketEvents')
    .values({
      ...base,
      id: detUuid(`pause:${seed}`),
      ticketId,
      kind: 'repair.work_paused',
      actorId: technician.userId,
      at: 2n,
      detailJson: JSON.stringify(
        part === null ? { note: 'IC' } : { note: 'IC', part: { itemId: part, name: 'IC power' } },
      ),
    })
    .execute();
  return ticketId;
}

test('the technician of a servisan waiting for the part is told, and nobody else', async () => {
  const tech = await h.seedDevice('pp-tech');
  const at = { tenantId: tech.tenantId, storeId: tech.storeId };
  const other = await h.seedDeviceInTenant('pp-other', at);
  const tTech = await phoneOf(tech);
  await phoneOf(other);
  const ic = detUuid('item:ic');
  const ticketId = await waiting(tech, '0001', ic);
  await waiting(other, '0002', null);
  await waiting(other, '0003', detUuid('item:lcd'));
  await waiting(other, '0004', ic, 'in_repair');

  await sendPartArrived(deps(), { tenantId: tech.tenantId, storeId: tech.storeId!, itemIds: [ic] });

  expect(port.allSent.map((m) => m.to)).toEqual([tTech]);
  const push = port.allSent[0]!.push;
  expect(push).toMatchObject({
    data: { category: 'part', route: 'servisan', params: { ticketId, storeId: tech.storeId } },
    title: 'Sparepart sudah datang',
    channelId: 'bolusi.part',
  });
  expect(() => validateComposedPush(push)).not.toThrow();
});

test('another store receiving the same part tells nobody here', async () => {
  const tech = await h.seedDevice('pp-store');
  await phoneOf(tech);
  const ic = detUuid('item:ic2');
  await waiting(tech, '0101', ic);
  const elsewhere = await h.seedStore(tech.tenantId, 'pp-elsewhere');
  await sendPartArrived(deps(), { tenantId: tech.tenantId, storeId: elsewhere, itemIds: [ic] });
  expect(port.allSent).toEqual([]);
});

test('a technician of two stores is told on their own phone, kept at the other store', async () => {
  const tech = await h.seedDevice('pp2-tech');
  const own = await phoneOf(tech);
  const away = { ...tech, storeId: await h.seedStore(tech.tenantId, 'pp2-away') };
  await h.db
    .insertInto('userStores')
    .values({ tenantId: tech.tenantId, userId: tech.userId, storeId: away.storeId })
    .execute();
  const ic = detUuid('item:ic3');
  const ticketId = await waiting(away, '0201', ic);
  const at = { tenantId: tech.tenantId, storeId: away.storeId };

  await sendPartArrived(deps(), { ...at, itemIds: [ic] });
  await sendPriceAnswered(deps(), { ...at, ticketId, userIds: [tech.userId] });

  expect(port.allSent.map((m) => [m.to, m.push.data])).toEqual([
    [own, { category: 'part', route: 'servisan', params: { ticketId, storeId: away.storeId } }],
    [own, { category: 'price', route: 'servisan', params: { ticketId, storeId: away.storeId } }],
  ]);
});

test('a customer’s price answer tells who asked for it and the technician, each once', async () => {
  const tech = await h.seedDevice('pa-tech');
  const at = { tenantId: tech.tenantId, storeId: tech.storeId };
  const cashier = await h.seedDeviceInTenant('pa-cashier', at);
  const other = await h.seedDeviceInTenant('pa-other', at);
  const tTech = await phoneOf(tech);
  const tCashier = await phoneOf(cashier);
  await phoneOf(other);
  const ticketId = detUuid('ticket:pa');

  await sendPriceAnswered(deps(), {
    tenantId: tech.tenantId,
    storeId: tech.storeId!,
    ticketId,
    userIds: [cashier.userId, tech.userId, tech.userId],
  });

  expect(port.allSent.map((m) => m.to).sort()).toEqual([tTech, tCashier].sort());
  const push = port.allSent[0]!.push;
  expect(push).toMatchObject({
    data: { category: 'price', route: 'servisan', params: { ticketId, storeId: tech.storeId } },
    title: 'Pelanggan menjawab perubahan harga',
    channelId: 'bolusi.price',
  });
  expect(() => validateComposedPush(push)).not.toThrow();
});

test('only parts from a supplier or a Kiriman arriving into stock count as the part coming in', () => {
  const op = (kind: string, place?: 'rusak') => ({
    type: 'inventory.stock_received',
    payload: {
      itemId: 'i',
      qty: 1,
      source: { kind, id: 'x', label: 'x' },
      ...(place ? { place } : {}),
    },
  });
  expect(arrivedPart(op('purchase_receipt'))).toBe('i');
  expect(arrivedPart(op('transfer_arrival'))).toBe('i');
  expect(arrivedPart(op('consignment_receipt'))).toBe('i');
  expect(arrivedPart(op('return_replacement'))).toBe('i');
  expect(arrivedPart(op('transfer_cancel'))).toBeNull();
  expect(arrivedPart(op('return_refused', 'rusak'))).toBeNull();
  expect(arrivedPart({ type: 'inventory.stock_taken', payload: { itemId: 'i' } })).toBeNull();
});

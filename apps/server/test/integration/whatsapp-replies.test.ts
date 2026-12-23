// What a servisan's customer wrote back (whatsapp/replies.ts) over PostgreSQL and the real route:
// only this customer's own messages to the store's number, while the servisan was theirs to talk
// about, and only for people who take in customers at its store.
import type { CustomerReply } from '@bolusi/schemas';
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

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const CUSTOMER = '6281234567890';

let h: IdentityHarness;
let tenantId: string;
let storeA: string;
let storeB: string;
let ownerId: string;
let counterId: string;
let token: string;
let connectionId: string;
let takenIn: number;
let ids = 0;
const nextId = () => uuidv7(h.clock.now() + (ids += 1));

async function connect(owner: { storeId: string } | { userId: string }, disconnected = false) {
  const id = nextId();
  await h.idb.db
    .insertInto('whatsappConnections')
    .values({
      id,
      tenantId,
      ...owner,
      phoneNumber: `62811000${String(ids).padStart(4, '0')}`,
      healthy: true,
      connectedBy: ownerId,
      connectedAt: h.clock.now(),
      ...(disconnected ? { disconnectedAt: h.clock.now() } : {}),
    })
    .execute();
  return id;
}

async function ticket(
  over: { storeId?: string; phone?: string | null; returnedAt?: number } = {},
): Promise<string> {
  const storeId = over.storeId ?? storeA;
  const customerId = nextId();
  const id = nextId();
  await h.idb.db
    .insertInto('repairCustomers')
    .values({
      id: customerId,
      tenantId,
      storeId,
      name: 'Yohanis',
      phone: over.phone === undefined ? '0812-3456-7890' : over.phone,
      createdBy: ownerId,
      createdAt: takenIn,
      updatedBy: ownerId,
      updatedAt: takenIn,
    })
    .execute();
  await h.idb.db
    .insertInto('repairTickets')
    .values({
      id,
      tenantId,
      storeId,
      ticketNumber: `TH0-${String(ids).padStart(4, '0')}`,
      customerId,
      deviceBrand: 'Oppo',
      deviceModel: 'A5',
      deviceColor: 'Biru',
      complaint: 'Baterai',
      intakeNotes: '',
      checklistJson: '[]',
      peripheralsJson: '[]',
      location: over.returnedAt === undefined ? 'in_store' : 'returned',
      outcome: 'repaired',
      quoteTotal: 90_000,
      createdBy: ownerId,
      createdAt: takenIn,
      updatedAt: takenIn,
      returnedAt: over.returnedAt ?? null,
    })
    .execute();
  return id;
}

async function wrote(
  words: string,
  sentAt: number,
  over: {
    connectionId?: string;
    customer?: string;
    fromCustomer?: boolean;
    kind?: string;
    deletedAt?: number;
  } = {},
): Promise<void> {
  const id = nextId();
  await h.idb.db
    .insertInto('whatsappMessages')
    .values({
      id,
      tenantId,
      connectionId,
      providerMessageId: id,
      customer: CUSTOMER,
      fromCustomer: true,
      kind: 'text',
      words,
      searchText: words,
      sentAt,
      receivedAt: sentAt,
      ...over,
    })
    .execute();
}

async function read(ticketId: string, userId = counterId, device = token) {
  return h.app.request(`http://srv.test/v1/whatsapp/replies?ticketId=${ticketId}`, {
    headers: { Authorization: `Bearer ${device}`, ...(await asPerson(h, device, userId)) },
  });
}
async function replies(ticketId: string): Promise<CustomerReply[]> {
  const res = await read(ticketId);
  expect(res.status).toBe(200);
  return ((await res.json()) as { replies: CustomerReply[] }).replies;
}
const words = async (ticketId: string) => (await replies(ticketId)).map((one) => one.words);

beforeEach(async () => {
  h = await makeIdentityHarness();
  const made = await provision(h, {
    tenantName: 'Toko Uji',
    storeNames: ['Sorong', 'Manokwari'],
    ownerName: 'Pemilik',
    ownerLogin: 'pemilik',
  });
  tenantId = made.tenantId;
  [storeA, storeB] = made.storeIds as [string, string];
  ownerId = made.ownerUserId;
  takenIn = h.clock.now() - 10 * DAY;
  counterId = await seedUser(h, {
    tenantId,
    name: 'Siti',
    storeIds: [storeA],
    roleKeys: ['cashier'],
  });
  token = (await seedDevice(h, { tenantId, storeId: storeA })).token;
  connectionId = await connect({ storeId: storeA });
}, 120_000);

afterEach(async () => {
  await h.close();
});

test('the customer’s own messages come oldest first, whichever way the number was typed', async () => {
  const id = await ticket();
  await wrote('Jadi berapa kak?', takenIn + 2 * HOUR);
  await wrote('', takenIn + HOUR, { kind: 'audio' });
  await wrote('Rp 90.000', takenIn + 3 * HOUR, { fromCustomer: false });
  await wrote('Bukan saya', takenIn + 3 * HOUR, { customer: '6281299999999' });
  expect((await replies(id)).map(({ kind, words, sentAt }) => [kind, words, sentAt])).toEqual([
    ['audio', '', takenIn + HOUR],
    ['text', 'Jadi berapa kak?', takenIn + 2 * HOUR],
  ]);
});

test('messages from before the intake, or long after pickup, belong to no servisan here', async () => {
  const returnedAt = takenIn + DAY;
  const id = await ticket({ returnedAt });
  await wrote('Bulan lalu', takenIn - HOUR);
  await wrote('Terima kasih', returnedAt + HOUR);
  await wrote('HP lain rusak', returnedAt + 8 * DAY);
  expect(await words(id)).toEqual(['Terima kasih']);
});

test('a deleted message is not shown', async () => {
  const id = await ticket();
  // It is kept without its words (whatsapp/incoming.ts).
  await wrote('', takenIn + HOUR, { deletedAt: takenIn + 2 * HOUR });
  expect(await words(id)).toEqual([]);
});

test('only the store’s linked number is read: never a person’s, another store’s or an old one', async () => {
  const id = await ticket();
  await wrote('Kepada Siti sendiri', takenIn + HOUR, {
    connectionId: await connect({ userId: counterId }),
  });
  await wrote('Kepada toko lain', takenIn + HOUR, {
    connectionId: await connect({ storeId: storeB }),
  });
  await wrote('Nomor lama', takenIn + HOUR, {
    connectionId: await connect({ storeId: storeA }, true),
  });
  expect(await words(id)).toEqual([]);
});

test('an owner’s own WhatsApp the store sends from is read by that owner alone', async () => {
  const id = await ticket();
  await h.idb.db.updateTable('whatsappConnections').set({ disconnectedAt: 1 }).execute();
  const own = await connect({ userId: ownerId });
  await h.idb.db
    .insertInto('whatsappPersonalStores')
    .values({ storeId: storeA, tenantId, connectionId: own })
    .execute();
  await wrote('Kapan selesai?', takenIn + HOUR, { connectionId: own });
  expect(await words(id)).toEqual([]);
  const theirs = (await (await read(id, ownerId)).json()) as { replies: CustomerReply[] };
  expect(theirs.replies.map((one) => one.words)).toEqual(['Kapan selesai?']);
});

test('a customer without a WhatsApp number has no replies', async () => {
  await wrote('Siapa ini', takenIn + HOUR);
  expect(await words(await ticket({ phone: null }))).toEqual([]);
});

test('the latest fifty are sent, and a very long one is cut', async () => {
  const id = await ticket();
  for (let n = 0; n < 51; n += 1) await wrote(`pesan ${String(n)}`, takenIn + n * 60_000);
  await wrote('a'.repeat(4_000), takenIn + DAY);
  const got = await replies(id);
  expect(got).toHaveLength(50);
  expect(got[0]!.words).toBe('pesan 2');
  expect(got.at(-1)!.words).toHaveLength(1_001);
});

test('only people who take in customers at the servisan’s store read them', async () => {
  const id = await ticket();
  await wrote('Rahasia', takenIn + HOUR);
  const technician = await seedUser(h, {
    tenantId,
    name: 'Budi',
    storeIds: [storeA],
    roleKeys: ['technician'],
  });
  const refused = await read(id, technician);
  expect(refused.status).toBe(403);
  expect(await refused.text()).not.toContain('Rahasia');
  // Siti works at Sorong only.
  expect((await read(await ticket({ storeId: storeB }))).status).toBe(403);
  // The device alone proves nobody.
  const unproven = await h.app.request(`http://srv.test/v1/whatsapp/replies?ticketId=${id}`, {
    headers: { Authorization: `Bearer ${token}`, 'X-Acting-User': counterId },
  });
  expect(unproven.status).toBe(403);
  expect((await read(ownerId)).status).toBe(404);
  expect((await read('bukan-id')).status).toBe(422);
});

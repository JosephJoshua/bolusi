// A new chat message tells the people it is for, on their own phones, without a word of it: once
// per conversation until they open it, always when it names them, and never in a conversation they
// muted unless it names them. Real PG16 (RLS via appForTenant), FakePushPort (no real Expo).
import { afterAll, beforeAll, beforeEach, expect, test } from 'vitest';

import {
  InMemorySyncCoalescer,
  NO_LIVE_CONNECTIONS,
  sendChatMessage,
  type PushDeliveryDeps,
} from '../../../src/push/fanout.js';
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
  const value = expoToken(`tok:${device.deviceId}`);
  await h.seedPushToken({
    tenantId: device.tenantId,
    deviceId: device.deviceId,
    userId: device.userId,
    token: value,
  });
  return value;
}

/** A group of these people, the first one having made it. */
async function group(seed: string, people: readonly DeviceContext[]): Promise<string> {
  const id = detUuid(`chat:${seed}`);
  const tenantId = people[0]!.tenantId;
  await h.db
    .insertInto('chatConversations')
    .values({
      id,
      tenantId,
      kind: 'group',
      storeId: null,
      title: 'Teknisi',
      createdAt: 1n,
      createdBy: people[0]!.userId,
      changeSeq: 1n,
    })
    .execute();
  await h.db
    .insertInto('chatMembers')
    .values(people.map((p) => ({ conversationId: id, tenantId, userId: p.userId, joinedAt: 1n })))
    .execute();
  return id;
}

let seq = 10;
/** A message by `author`, as the chat's own sync would have written it. */
async function said(
  conversationId: string,
  author: DeviceContext,
  names: readonly DeviceContext[] = [],
): Promise<{ messageId: string; seq: number }> {
  seq += 1;
  const messageId = detUuid(`message:${seq}`);
  await h.db
    .insertInto('chatMessages')
    .values({
      id: messageId,
      tenantId: author.tenantId,
      conversationId,
      seq: BigInt(seq),
      authorId: author.userId,
      deviceId: null,
      body: 'Uang kas kurang dua ratus ribu',
      event: null,
      replyTo: null,
      sentAt: 5n,
      receivedAt: 5n,
      changeSeq: BigInt(seq),
    })
    .execute();
  if (names.length > 0) {
    await h.db
      .insertInto('chatMessageMentions')
      .values(names.map((p) => ({ messageId, userId: p.userId, tenantId: author.tenantId })))
      .execute();
  }
  await h.db
    .insertInto('chatReads')
    .values({
      conversationId,
      tenantId: author.tenantId,
      userId: author.userId,
      readSeq: BigInt(seq),
    })
    .onConflict((oc) =>
      oc.columns(['conversationId', 'userId']).doUpdateSet({ readSeq: BigInt(seq) }),
    )
    .execute();
  return { messageId, seq };
}

const tell = (tenantId: string, conversationId: string, messageId: string): Promise<void> =>
  sendChatMessage(deps(), { tenantId, conversationId, messageId });

test('the others in the chat are told once, without its words, until they open it', async () => {
  const budi = await h.seedDevice('cp-budi');
  const at = { tenantId: budi.tenantId, storeId: budi.storeId };
  const ani = await h.seedDeviceInTenant('cp-ani', at);
  const outsider = await h.seedDeviceInTenant('cp-out', at);
  const tBudi = await phoneOf(budi);
  const tAni = await phoneOf(ani);
  await phoneOf(outsider);
  const room = await group('one', [budi, ani]);

  const first = await said(room, budi);
  await tell(budi.tenantId, room, first.messageId);
  expect(port.allSent.map((m) => m.to)).toEqual([tAni]);
  const push = port.allSent[0]!.push;
  expect(push).toMatchObject({
    data: { category: 'chat', route: 'chat', params: { conversationId: room } },
    title: 'Pesan baru di Chat',
    channelId: 'bolusi.chat',
  });
  expect(JSON.stringify(push)).not.toContain('Uang kas');
  expect(JSON.stringify(push)).not.toContain('Teknisi');
  expect(() => validateComposedPush(push)).not.toThrow();

  // More while she has not opened it: nothing new to say.
  const second = await said(room, budi);
  await tell(budi.tenantId, room, second.messageId);
  expect(port.allSent).toHaveLength(1);

  // Once she has read that far, the next one tells her again; her own answer tells only him.
  const answer = await said(room, ani);
  await tell(budi.tenantId, room, answer.messageId);
  expect(port.allSent.map((m) => m.to)).toEqual([tAni, tBudi]);
  const third = await said(room, budi);
  await tell(budi.tenantId, room, third.messageId);
  expect(port.allSent.map((m) => m.to)).toEqual([tAni, tBudi, tAni]);
});

test('a muted chat tells nothing, except to someone the message names', async () => {
  const budi = await h.seedDevice('cm-budi');
  const at = { tenantId: budi.tenantId, storeId: budi.storeId };
  const ani = await h.seedDeviceInTenant('cm-ani', at);
  const citra = await h.seedDeviceInTenant('cm-citra', at);
  await phoneOf(budi);
  const tAni = await phoneOf(ani);
  const tCitra = await phoneOf(citra);
  const room = await group('muted', [budi, ani, citra]);
  await h.db
    .insertInto('chatMutes')
    .values({ conversationId: room, userId: ani.userId, tenantId: ani.tenantId, mutedAt: 1n })
    .execute();

  const plain = await said(room, budi);
  await tell(budi.tenantId, room, plain.messageId);
  expect(port.allSent.map((m) => m.to)).toEqual([tCitra]);

  // Named: told even though she muted it, and even though earlier messages still wait unread.
  const named = await said(room, budi, [ani]);
  await tell(budi.tenantId, room, named.messageId);
  expect(port.allSent.map((m) => m.to)).toEqual([tCitra, tAni]);
  expect(port.allSent[1]!.push).toMatchObject({
    data: { category: 'chat', route: 'chat', params: { conversationId: room } },
    title: 'Anda disebut di Chat',
  });

  // An announcement tells everyone, muted or with earlier messages still unread.
  const announced = await said(room, budi);
  await h.db
    .updateTable('chatMessages')
    .set({ announcement: true })
    .where('id', '=', announced.messageId)
    .execute();
  await tell(budi.tenantId, room, announced.messageId);
  expect(port.allSent.slice(2).map((m) => m.to)).toEqual(expect.arrayContaining([tAni, tCitra]));
  expect(port.allSent).toHaveLength(4);
  expect(port.allSent[2]!.push).toMatchObject({ title: 'Pengumuman baru di Chat' });
});

test("a message made a task tells only the person it is for, in a task's words", async () => {
  const budi = await h.seedDevice('ct-budi');
  const at = { tenantId: budi.tenantId, storeId: budi.storeId };
  const ani = await h.seedDeviceInTenant('ct-ani', at);
  const citra = await h.seedDeviceInTenant('ct-citra', at);
  await phoneOf(budi);
  const tAni = await phoneOf(ani);
  await phoneOf(citra);
  const room = await group('task', [budi, ani, citra]);
  const asked = await said(room, budi);

  await sendChatMessage(deps(), {
    tenantId: budi.tenantId,
    conversationId: room,
    messageId: asked.messageId,
    taskFor: ani.userId,
  });
  expect(port.allSent.map((m) => m.to)).toEqual([tAni]);
  const push = port.allSent[0]!.push;
  expect(push).toMatchObject({
    data: { category: 'chat', route: 'chat', params: { conversationId: room } },
    title: 'Tugas baru untuk Anda',
  });
  expect(() => validateComposedPush(push)).not.toThrow();
});

test('people added to a group are told so, without its name, and nobody else is', async () => {
  const budi = await h.seedDevice('ca-budi');
  const at = { tenantId: budi.tenantId, storeId: budi.storeId };
  const ani = await h.seedDeviceInTenant('ca-ani', at);
  const citra = await h.seedDeviceInTenant('ca-citra', at);
  await phoneOf(budi);
  await phoneOf(ani);
  const tCitra = await phoneOf(citra);
  const room = await group('added', [budi, ani, citra]);
  const note = await said(room, budi);

  await sendChatMessage(deps(), {
    tenantId: budi.tenantId,
    conversationId: room,
    messageId: note.messageId,
    added: [citra.userId],
  });
  expect(port.allSent.map((m) => m.to)).toEqual([tCitra]);
  const push = port.allSent[0]!.push;
  expect(push).toMatchObject({
    data: { category: 'chat', route: 'chat', params: { conversationId: room } },
    title: 'Anda ditambahkan ke grup',
  });
  expect(JSON.stringify(push)).not.toContain('Teknisi');
  expect(() => validateComposedPush(push)).not.toThrow();
});

test('someone who left, a deleted message and a device nobody is signed in on are told nothing', async () => {
  const budi = await h.seedDevice('cl-budi');
  const at = { tenantId: budi.tenantId, storeId: budi.storeId };
  const ani = await h.seedDeviceInTenant('cl-ani', at);
  const citra = await h.seedDeviceInTenant('cl-citra', at);
  await phoneOf(ani);
  // Citra's device is a shared one with a token and nobody signed in.
  await h.seedPushToken({
    tenantId: citra.tenantId,
    deviceId: citra.deviceId,
    userId: citra.userId,
    token: expoToken(`tok:${citra.deviceId}`),
  });
  const room = await group('left', [budi, ani, citra]);
  await h.db
    .updateTable('chatMembers')
    .set({ leftAt: 2n })
    .where('conversationId', '=', room)
    .where('userId', '=', ani.userId)
    .execute();

  const one = await said(room, budi);
  await tell(budi.tenantId, room, one.messageId);
  expect(port.allSent).toEqual([]);

  await h.db
    .updateTable('chatMembers')
    .set({ leftAt: null })
    .where('conversationId', '=', room)
    .where('userId', '=', ani.userId)
    .execute();
  await h.db
    .updateTable('chatMessages')
    .set({ deletedAt: 9n })
    .where('id', '=', one.messageId)
    .execute();
  await tell(budi.tenantId, room, one.messageId);
  expect(port.allSent).toEqual([]);
});

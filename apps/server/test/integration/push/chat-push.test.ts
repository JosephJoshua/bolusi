// A new chat message tells the people it is for. Their own phone, registered as them by an app that
// says what it is, shows who wrote and what, for every message; any other device says only that one
// waits, once until the chat is opened. Muted chats, names and announcements. Real PG16 (RLS via appForTenant), FakePushPort (no real Expo).
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest';

import {
  InMemorySyncCoalescer,
  NO_LIVE_CONNECTIONS,
  sendChatCleared,
  sendChatMessage,
  sendSyncWake,
  type PushDeliveryDeps,
} from '../../../src/push/fanout.js';
import { CHAT_WINDOW_MS, ChatPacer } from '../../../src/push/chat-pace.js';
import { RECEIPT_POLL_DELAY_MS } from '../../../src/push/receipts.js';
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

const logged: unknown[] = [];

function deps(): PushDeliveryDeps {
  return {
    logger: (event) => logged.push(event),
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

/** The words `said` writes, and everything else a discreet push may not say. */
const SECRETS = ['Uang kas', 'Teknisi', 'user-'];

function expectDiscreet(push: unknown): void {
  for (const secret of SECRETS) expect(JSON.stringify(push)).not.toContain(secret);
}

/** Someone's own phone whose app reported itself, registered as them. */
async function ownPhoneOf(
  device: DeviceContext,
  platform: 'android' | 'ios' = 'android',
  chatTone = 'ting',
): Promise<string> {
  const token = await phoneOf(device);
  await h.db
    .updateTable('pushTokens')
    .set({ platform, chatTone })
    .where('deviceId', '=', device.deviceId)
    .execute();
  await h.db
    .insertInto('userStores')
    .values({ tenantId: device.tenantId, userId: device.userId, storeId: device.storeId! })
    .onConflict((oc) => oc.doNothing())
    .execute();
  return token;
}

/** What was shown, leaving out what is for the app alone. */
const shown = () => port.allSent.filter((m) => 'title' in m.push);

/** Someone's own phone with an app from before it reported itself. */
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

/** Two colleagues in a group, the second with their own phone. */
async function pair(seed: string, platform: 'android' | 'ios' = 'android') {
  const budi = await h.seedDevice(`${seed}-budi`);
  const at = { tenantId: budi.tenantId, storeId: budi.storeId };
  const ani = await h.seedDeviceInTenant(`${seed}-ani`, at);
  const token = await ownPhoneOf(ani, platform);
  const room = await group(seed, [budi, ani]);
  return { budi, ani, token, room, at, tell: (id: string) => tell(budi.tenantId, room, id) };
}

test("someone's own phone shows who wrote and what, for every message, on one notification", async () => {
  const { budi, token, room, tell: say } = await pair('own');
  const first = await said(room, budi);
  await say(first.messageId);
  await say((await said(room, budi)).messageId);
  expect(shown().map((m) => m.to)).toEqual([token, token]);
  const sent = shown()[0]!;
  expect(sent.push).toMatchObject({
    data: { category: 'chat', params: { conversationId: room, seq: first.seq } },
    title: 'user-own-budi, Teknisi',
    body: 'Uang kas kurang dua ratus ribu',
  });
  expect(sent.show).toMatchObject({
    channelId: 'bolusi.chat.ting',
    urgent: true,
    tag: `chat.${room}`,
  });
  // A second try, minutes later, says nothing of it.
  expectDiscreet(sent.retry);
  // The app is told where to put its buttons, without a word.
  const wakes = port.allSent.filter((m) => !('title' in m.push));
  expect(wakes.map((m) => m.push.data)[0]).toEqual({
    category: 'chatWake',
    want: 'actions',
    params: { conversationId: room, seq: first.seq },
  });
  expect(JSON.stringify(logged)).not.toContain('Uang kas');
});

test('an iPhone gets the buttons, its tone and the number the Chat place counts', async () => {
  const { budi, ani, room, tell: say } = await pair('ios', 'ios');
  const muted = await group('ios-muted', [budi, ani]);
  await h.db
    .insertInto('chatMutes')
    .values({ conversationId: muted, userId: ani.userId, tenantId: ani.tenantId, mutedAt: 1n })
    .execute();
  await said(muted, budi);
  await said(muted, budi, [ani]);
  await said(room, budi);
  await say((await said(room, budi)).messageId);
  expect(port.allSent).toHaveLength(1);
  // Two here, and the one in the muted chat that names her.
  expect(port.allSent[0]!.show).toMatchObject({
    badge: 3,
    sound: 'chat_ting.wav',
    actions: 'chat_message',
  });
});

test.each([
  ['a phone registered as nobody proven', { userId: null }, {}],
  ['an app that does not say what it is', { chatTone: null }, {}],
  ['a kind of phone it does not know', { platform: null }, {}],
  ["a store's shared device she is signed in on", {}, { personalUserId: null }],
])('%s is told without a word, once', async (name, token, device) => {
  const { budi, ani, room, tell: say } = await pair(name);
  if ('platform' in token) {
    await h.db
      .updateTable('pushTokens')
      .set({ chatTone: null })
      .where('deviceId', '=', ani.deviceId)
      .execute();
  } else if (Object.keys(token).length > 0) {
    await h.db.updateTable('pushTokens').set(token).where('deviceId', '=', ani.deviceId).execute();
  }
  if ('personalUserId' in device) {
    await h.db.updateTable('devices').set(device).where('id', '=', ani.deviceId).execute();
    await h.db
      .insertInto('personSessions')
      .values({
        id: detUuid(`session:${name}`),
        tenantId: ani.tenantId,
        deviceId: ani.deviceId,
        userId: ani.userId,
        tokenHash: detUuid(`hash:${name}`),
        createdAt: 1n,
        expiresAt: BigInt(h.clock.now() + 60_000),
      })
      .execute();
  }
  await say((await said(room, budi)).messageId);
  await say((await said(room, budi)).messageId);
  expect(port.allSent).toHaveLength(1);
  expectDiscreet(port.allSent[0]);
});

test("a phone now another person's says nothing of the first one's chats", async () => {
  const { budi, ani, at, room, tell: say } = await pair('handed');
  const citra = await h.seedDeviceInTenant('handed-citra', at);
  // The phone is Citra's by the server's records, its registration still from Ani.
  await h.db
    .updateTable('devices')
    .set({ personalUserId: citra.userId })
    .where('id', '=', ani.deviceId)
    .execute();
  await say((await said(room, budi)).messageId);
  expect(port.allSent).toEqual([]);
  // In a chat of Citra's, that registration is not hers yet: no words.
  const hers = await group('handed-two', [budi, citra]);
  await tell(budi.tenantId, hers, (await said(hers, budi)).messageId);
  expect(port.allSent).toHaveLength(1);
  expectDiscreet(port.allSent[0]);
});

test('a revoked phone, a closed account, a lost store and a deleted message get nothing', async () => {
  const gone = async (
    seed: string,
    change: (at: Awaited<ReturnType<typeof pair>>) => Promise<unknown>,
  ) => {
    const one = await pair(seed);
    const { messageId } = await said(one.room, one.budi);
    await change({ ...one });
    await one.tell(messageId);
    expect(port.allSent, seed).toEqual([]);
  };
  await gone('revoked', ({ ani }) => h.revokeDevice(ani.deviceId));
  await gone('closed', ({ ani }) =>
    h.db.updateTable('users').set({ status: 'deactivated' }).where('id', '=', ani.userId).execute(),
  );
  await gone('deleted', ({ room }) =>
    h.db
      .updateTable('chatMessages')
      .set({ deletedAt: 9n })
      .where('conversationId', '=', room)
      .execute(),
  );
  await gone('moved', async ({ ani, budi, room }) => {
    // The store's own chat, read by its staff alone: she worked there and no longer does.
    await h.db.deleteFrom('chatMembers').where('conversationId', '=', room).execute();
    await h.db
      .updateTable('chatConversations')
      .set({ kind: 'store', storeId: budi.storeId, title: null })
      .where('id', '=', room)
      .execute();
    expect(ani.storeId).toBe(budi.storeId);
    await h.db.deleteFrom('userStores').where('userId', '=', ani.userId).execute();
  });
  // A task for someone who left the chat, and an addition undone before it was told.
  const left = await pair('left-task');
  const task = await said(left.room, left.budi);
  await h.db
    .updateTable('chatMembers')
    .set({ leftAt: 2n })
    .where('userId', '=', left.ani.userId)
    .execute();
  const about = { tenantId: left.budi.tenantId, conversationId: left.room, ...task };
  await sendChatMessage(deps(), { ...about, taskFor: left.ani.userId });
  await sendChatMessage(deps(), { ...about, added: [left.ani.userId] });
  expect(port.allSent).toEqual([]);
});

test('another business tells nothing of a message that is not its own', async () => {
  const { budi, room } = await pair('tenant');
  const other = await h.seedDevice('tenant-other');
  const { messageId } = await said(room, budi);
  await tell(other.tenantId, room, messageId);
  expect(port.allSent).toEqual([]);
});

test("a card shows its public face, and a customer's only that it is one", async () => {
  const { budi, room, tell: say } = await pair('card');
  const customerId = detUuid('card:customer');
  await h.db
    .insertInto('repairCustomers')
    .values({
      id: customerId,
      tenantId: budi.tenantId,
      storeId: budi.storeId!,
      name: 'Pak Yohanis',
      createdAt: 1n,
      createdBy: budi.userId,
      updatedAt: 1n,
      updatedBy: budi.userId,
    })
    .execute();
  const { messageId } = await said(room, budi);
  await h.db
    .updateTable('chatMessages')
    .set({ body: '', cardKind: 'repair.customer', cardId: customerId })
    .where('id', '=', messageId)
    .execute();
  await say(messageId);
  expect(shown()[0]!.push).toMatchObject({ body: 'Pelanggan' });
  expect(JSON.stringify(port.allSent)).not.toContain('Yohanis');
});

test('a long message is cut, and being added to a group names it', async () => {
  const { budi, ani, room, tell: say } = await pair('long');
  const { messageId } = await said(room, budi);
  await h.db
    .updateTable('chatMessages')
    .set({ body: `${'kata '.repeat(100)}akhir` })
    .where('id', '=', messageId)
    .execute();
  await say(messageId);
  const { body } = shown()[0]!.push as { body: string };
  expect(body.length).toBeLessThanOrEqual(180);
  expect(body.endsWith('…')).toBe(true);
  await sendChatMessage(deps(), {
    tenantId: budi.tenantId,
    conversationId: room,
    messageId,
    added: [ani.userId],
  });
  expect(shown()[1]!.push).toMatchObject({ title: 'Anda ditambahkan ke grup Teknisi' });
});

test('a chat read on another device, or its newest message deleted, takes the notification away', async () => {
  const { budi, ani, token, room } = await pair('clear');
  const old = await said(room, budi);
  const { seq: last } = await said(room, budi);
  const clear = (
    change:
      | { readBy: string; conversationId: string; deviceId: string | null }
      | { deletedMessageId: string },
  ) => sendChatCleared(deps(), { tenantId: budi.tenantId, ...change });
  const read = { readBy: ani.userId, conversationId: room, deviceId: null };
  const has = (readSeq: number) =>
    h.db
      .insertInto('chatReads')
      .values({
        conversationId: room,
        userId: ani.userId,
        tenantId: ani.tenantId,
        readSeq: BigInt(readSeq),
      })
      .onConflict((oc) =>
        oc.columns(['conversationId', 'userId']).doUpdateSet({ readSeq: BigInt(readSeq) }),
      )
      .execute();
  await has(old.seq);
  // The phone it was read on took it away itself.
  await clear({ ...read, deviceId: ani.deviceId });
  expect(port.allSent).toEqual([]);
  // It says how far, so the phone keeps the newer one that still waits.
  await clear(read);
  await has(last);
  await clear(read);
  const about = (want: string, at: number) => [
    token,
    { category: 'chatWake', want, params: { conversationId: room, seq: at } },
  ];
  const sent = () => port.allSent.map((m) => [m.to, m.push.data]);
  expect(sent()).toEqual([about('clear', old.seq), about('clear', last)]);
  // Deleted with a newer one after it: a muted chat may still show the one that named her.
  await h.db
    .updateTable('chatMessages')
    .set({ deletedAt: 9n })
    .where('id', '=', old.messageId)
    .execute();
  await clear({ deletedMessageId: old.messageId });
  expect(sent().slice(2)).toEqual([about('gone', old.seq)]);
});

describe('a busy chat', () => {
  /** One server's pace over many messages, its timers run by hand. */
  function paced() {
    const timers: { at: number; task: () => Promise<void> }[] = [];
    const one: PushDeliveryDeps = {
      ...deps(),
      receiptScheduler: {
        schedule: (ms, task) => {
          // The receipts' own polls are not what is looked at here.
          if (ms < RECEIPT_POLL_DELAY_MS) timers.push({ at: h.clock.now() + ms, task });
        },
      },
    };
    const pass = async (ms: number) => {
      const until = h.clock.now() + ms;
      for (;;) {
        timers.sort((a, b) => a.at - b.at);
        if (timers[0] === undefined || timers[0].at > until) break;
        const next = timers.shift()!;
        h.clock.set(next.at);
        await next.task();
      }
      h.clock.set(until);
    };
    return { one, pass };
  }

  test('many messages at once are two notifications, the second with the newest', async () => {
    const { budi, room } = await pair('burst');
    const { one, pass } = paced();
    const ids: string[] = [];
    const seqs: number[] = [];
    for (let i = 0; i < 12; i += 1) {
      const message = await said(room, budi);
      ids.push(message.messageId);
      seqs.push(message.seq);
      await sendChatMessage(one, {
        tenantId: budi.tenantId,
        conversationId: room,
        messageId: message.messageId,
      });
    }
    const told = () => shown().map((m) => (m.push.data as { params: { seq: number } }).params.seq);
    expect(told()).toEqual([seqs[0]]);
    // Deleted before its turn: the one before it is still new to her.
    await h.db
      .updateTable('chatMessages')
      .set({ deletedAt: 9n })
      .where('id', '=', ids[11]!)
      .execute();
    await pass(CHAT_WINDOW_MS);
    expect(told()).toEqual([seqs[0], seqs[10]]);
    await pass(60 * 60_000);
    expect(shown()).toHaveLength(2);
  });

  test('read before its turn, it is not told; naming her, it does not wait', async () => {
    const { budi, ani, room } = await pair('burst-read');
    const { one, pass } = paced();
    const say = async (names: readonly DeviceContext[] = []) => {
      const message = await said(room, budi, names);
      const about = { tenantId: budi.tenantId, conversationId: room };
      await sendChatMessage(one, { ...about, messageId: message.messageId });
      return message;
    };
    await say();
    await say([ani]);
    expect(shown()).toHaveLength(2);
    const { seq: last } = await say();
    await h.db
      .insertInto('chatReads')
      .values({
        conversationId: room,
        userId: ani.userId,
        tenantId: ani.tenantId,
        readSeq: BigInt(last),
      })
      .execute();
    await pass(CHAT_WINDOW_MS);
    expect(shown()).toHaveLength(2);
  });

  test('blocked before its turn, the phone gets none of it', async () => {
    const { budi, ani, room } = await pair('burst-blocked');
    const { one, pass } = paced();
    for (let i = 0; i < 2; i += 1) {
      const { messageId } = await said(room, budi);
      await sendChatMessage(one, { tenantId: budi.tenantId, conversationId: room, messageId });
    }
    await h.revokeDevice(ani.deviceId);
    await pass(CHAT_WINDOW_MS);
    expect(shown()).toHaveLength(1);
  });
});

test('a phone of a store she has left tells her without a word', async () => {
  const { budi, ani, room, tell: say } = await pair('left-store');
  await h.db.deleteFrom('userStores').where('userId', '=', ani.userId).execute();
  await say((await said(room, budi)).messageId);
  expect(port.allSent).toHaveLength(1);
  expectDiscreet(port.allSent[0]);
});

test('a phone whose app starts for every silent push is not woken for a sync', async () => {
  const { budi, ani } = await pair('wake');
  const old = await phoneOf(budi);
  await sendSyncWake(deps(), { tenantId: ani.tenantId, opStoreId: null });
  expect(port.allSent.map((m) => m.to)).toEqual([old]);
});

// Internal chat (product-scope.md, "Internal chat") over real Postgres and the real routes: who
// reads which conversation, what each person may change, that nothing sent is ever lost to an edit
// or a delete, and that a device names nobody the server has not proven.
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { OFFICE_PARTS, oleOf, textBytes, xlsBook, zipOf } from '@bolusi/test-support';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';

import {
  CHAT_ACTIVE_EVERY_MS,
  CHAT_EDIT_WINDOW_MS,
  CHAT_LEVEL,
  CHAT_LEVEL_HEADER,
  CHAT_ONLINE_MS,
  CHAT_OPENING_PAGE,
  CHAT_PRESENCE_HOLD_MS,
  CHAT_TYPING_MS,
  directConversationId,
  storeConversationId,
  type ChatAttachment,
  type ChatSentCard,
  type ChatSearchRequest,
  type ChatSearchResponse,
  type ChatChange,
  type ChatHistoryResponse,
  type ChatLocation,
  type ChatOverseeResponse,
  type ChatOverseenHistoryResponse,
  type ChatPeopleResponse,
  type ChatPresence,
  type ChatSyncResponse,
  type DocumentMime,
} from '@bolusi/schemas';

import { READ_WAKE_MS } from '../../src/chat/read-wakes.js';
import { syncChat } from '../../src/chat/service.js';
import { FakePushPort } from '../../src/push/port.js';
import { InProcessPokeHub, type PokeScope } from '../../src/realtime/poke-hub.js';
import { uuidv7 } from '../../src/uuidv7.js';
import {
  buildImage,
  chunkReq,
  completeReq,
  downloadReq,
  initReq,
  sha256Hex,
} from '../helpers/media.js';
import {
  asDecider,
  asPerson,
  makeIdentityHarness,
  provision,
  seedControlSession,
  seedDevice,
  seedUser,
  type IdentityHarness,
} from '../helpers/identity-app.js';

let h: IdentityHarness;
let pushes: FakePushPort;
/** What was told to devices, and what waits to be told. */
let pokes: PokeScope[];
let timers: { readonly delayMs: number; readonly fn: () => void }[];
beforeEach(async () => {
  pokes = [];
  timers = [];
  const pokeHub = new InProcessPokeHub();
  pokeHub.subscribe((scope) => pokes.push(scope));
  const realtimeScheduler = {
    setTimer: (delayMs: number, fn: () => void) => {
      timers.push({ delayMs, fn });
      return { cancel: () => undefined };
    },
  };
  // Where the media routes keep uploaded files, read when the app is made.
  process.env['MEDIA_STORAGE_DIR'] = await mkdtemp(path.join(tmpdir(), 'bolusi-chat-test-'));
  pushes = new FakePushPort();
  h = await makeIdentityHarness({ deps: () => ({ pushPort: pushes, pokeHub, realtimeScheduler }) });
});
afterEach(async () => {
  await h.close();
});

/** One person on one device, with the proof the server asks for. */
interface Seat {
  readonly userId: string;
  readonly token: string;
  readonly headers: Record<string, string>;
}

async function setup() {
  const p = await provision(h, {
    tenantName: 'T',
    storeNames: ['A', 'B'],
    ownerName: 'O',
    ownerLogin: `o-${Math.random()}`,
  });
  const [storeA, storeB] = p.storeIds as [string, string];
  const deviceA = await seedDevice(h, { tenantId: p.tenantId, storeId: storeA });
  const deviceB = await seedDevice(h, { tenantId: p.tenantId, storeId: storeB });
  const seat = async (name: string, storeId: string, device: { token: string }): Promise<Seat> => {
    const userId = await seedUser(h, {
      tenantId: p.tenantId,
      name,
      storeIds: [storeId],
      roleKeys: ['technician'],
    });
    return { userId, token: device.token, headers: await asPerson(h, device.token, userId) };
  };
  const budi = await seat('Budi', storeA, deviceA);
  const ani = await seat('Ani', storeA, deviceA);
  const citra = await seat('Citra', storeB, deviceB);
  return { p, storeA, storeB, deviceA, deviceB, budi, ani, citra };
}

const id = () => uuidv7(h.clock.now());

type Draft = ChatChange extends infer C
  ? C extends ChatChange
    ? Omit<C, 'changeId'>
    : never
  : never;

async function sync(
  seat: Seat,
  changes: readonly Draft[] = [],
  more: { cursor?: number; want?: string[]; level?: number } = {},
): Promise<ChatSyncResponse> {
  const res = await h.app.request('http://srv.test/v1/chat/sync', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${seat.token}`,
      'Content-Type': 'application/json',
      [CHAT_LEVEL_HEADER]: String(more.level ?? CHAT_LEVEL),
      ...seat.headers,
    },
    body: JSON.stringify({
      cursor: more.cursor ?? 0,
      want: more.want ?? [],
      changes: changes.map((change) => ({ ...change, changeId: id() })),
    }),
  });
  expect(res.status).toBe(200);
  return (await res.json()) as ChatSyncResponse;
}

function send(
  conversationId: string,
  body: string,
  messageId = id(),
  media: ChatAttachment[] = [],
  card: ChatSentCard | null = null,
  mentions: string[] = [],
  announcement = false,
  location: ChatLocation | null = null,
): Draft {
  return {
    type: 'message.send',
    messageId,
    conversationId,
    body,
    media,
    card,
    location,
    replyTo: null,
    mentions,
    announcement,
    forwardOf: null,
    sentAt: h.clock.now(),
  };
}

/** Upload a small photo from a device, as its media queue would, and name it for a message. */
async function photo(
  seat: Seat,
  device: { deviceId: string; token: string },
  seed: string,
  /** What happens while the last of it is still on its way. */
  beforeLast: (file: ChatAttachment) => Promise<void> = () => Promise.resolve(),
  mediaId = id(),
): Promise<ChatAttachment> {
  const bytes = buildImage(900, 'image/jpeg', seed);
  const auth = `Bearer ${device.token}`;
  const init = {
    sizeBytes: bytes.length,
    sha256: sha256Hex(bytes),
    mime: 'image/jpeg',
    type: 'image',
    metadata: {
      capturedAt: h.clock.now(),
      location: null,
      userId: seat.userId,
      deviceId: device.deviceId,
    },
  };
  expect((await h.app.request(initReq(mediaId, init, auth))).status).toBe(200);
  expect((await h.app.request(chunkReq(mediaId, 0, bytes, auth))).status).toBe(200);
  const file: ChatAttachment = {
    kind: 'image',
    mediaId,
    sha256: init.sha256,
    mime: 'image/jpeg',
    sizeBytes: bytes.length,
  };
  await beforeLast(file);
  expect((await h.app.request(completeReq(mediaId, auth))).status).toBe(200);
  return file;
}

const open = (seat: Seat, mediaId: string) =>
  h.app.request(downloadReq(mediaId, `Bearer ${seat.token}`, seat.headers));

const statuses = (res: ChatSyncResponse) => res.results.map((r) => r.reason ?? r.status);

function get(seat: Seat, path: string) {
  return h.app.request(`http://srv.test/v1/chat${path}`, {
    headers: {
      Authorization: `Bearer ${seat.token}`,
      [CHAT_LEVEL_HEADER]: String(CHAT_LEVEL),
      ...seat.headers,
    },
  });
}

test('many people changing messages of one conversation at once are all taken', async () => {
  const { storeA, budi, ani } = await setup();
  const room = storeConversationId(storeA);
  const lines = await Promise.all(
    [budi, ani, budi, ani].map(async (seat, n) => {
      const messageId = id();
      await sync(seat, [send(room, `baris ${String(n)}`, messageId)]);
      return { seat, messageId };
    }),
  );
  // Each call changes a message first and the conversation after, in its own order.
  const answers = await Promise.all(
    Array.from({ length: 12 }, (_, n) => {
      const order = n % 2 === 0 ? lines : [...lines].reverse();
      const seat = n % 4 < 2 ? budi : ani;
      return sync(
        seat,
        order.map(({ messageId }) => ({ type: 'message.react', messageId, emoji: '👍' })),
      );
    }),
  );
  expect(answers.flatMap((answer) => answer.results).every((one) => one.status === 'ok')).toBe(
    true,
  );
});

test('a store has its conversation for the people who work there, and for nobody else', async () => {
  const { storeA, budi, ani, citra } = await setup();
  const room = storeConversationId(storeA);

  const first = await sync(budi, [send(room, 'LCD iPhone 11 masih ada?')]);
  expect(statuses(first)).toEqual(['ok']);
  expect(first.conversationIds).toEqual([room]);

  const hers = await sync(ani, [], { want: [room] });
  expect(hers.messages.map((m) => m.body)).toEqual(['LCD iPhone 11 masih ada?']);
  const conversation = hers.conversations.find((c) => c.id === room);
  expect(conversation).toMatchObject({ kind: 'store', storeId: storeA, unread: 1 });
  expect(conversation?.members.map((m) => m.userId)).toEqual(
    expect.arrayContaining([budi.userId, ani.userId]),
  );
  expect(conversation?.members.map((m) => m.userId)).not.toContain(citra.userId);

  // Someone at another store neither sees it nor writes into it, nor reads its history.
  const other = await sync(citra, [send(room, 'halo')], { want: [room] });
  expect(statuses(other)).toEqual(['notMember']);
  expect(other.conversationIds).not.toContain(room);
  expect(other.messages).toEqual([]);
  expect((await get(citra, `/conversations/${room}/messages?before=99`)).status).toBe(404);
});

test('reading moves the ticks: the writer sees who has read how far', async () => {
  const { storeA, budi, ani } = await setup();
  const room = storeConversationId(storeA);
  await sync(budi, [send(room, 'satu'), send(room, 'dua')]);
  const before = await sync(ani, [], { want: [room] });
  const last = Math.max(...before.messages.map((m) => m.seq));

  const read = await sync(ani, [{ type: 'read', conversationId: room, throughSeq: last }]);
  expect(read.conversations.find((c) => c.id === room)?.unread).toBe(0);
  // A read mark alone wakes no other device.
  const pokes = h.pokes.length;
  await sync(ani, [{ type: 'read', conversationId: room, throughSeq: last }]);
  expect(h.pokes.length).toBe(pokes);

  const seen = await sync(budi, [], { cursor: before.cursor });
  const members = seen.conversations.find((c) => c.id === room)?.members ?? [];
  expect(members.find((m) => m.userId === ani.userId)?.readSeq).toBe(last);
  // What Budi wrote he has read himself.
  expect(members.find((m) => m.userId === budi.userId)?.readSeq).toBe(last);
});

test('writing reads nothing: what others wrote before it stays unread', async () => {
  const { storeA, budi, ani } = await setup();
  const room = storeConversationId(storeA);
  await sync(budi, [send(room, 'Kunci etalase di mana?')]);
  // Ani wrote hers offline, before Budi's reached her phone.
  const mine = await sync(ani, [send(room, 'Saya datang jam 9')], { want: [room] });
  expect(mine.conversations.find((c) => c.id === room)?.unread).toBe(1);
  const seen = await sync(budi, [], { want: [room] });
  const members = seen.conversations.find((c) => c.id === room)?.members ?? [];
  const first = Math.min(...seen.messages.map((m) => m.seq));
  expect(members.find((m) => m.userId === ani.userId)?.readSeq ?? 0).toBeLessThan(first);

  // Deleted before she read it, it holds nothing back.
  const question = seen.messages.find((m) => m.seq === first)!.id;
  await sync(budi, [{ type: 'message.delete', messageId: question }]);
  const next = await sync(ani, [send(room, 'Sudah di toko')], { want: [room] });
  expect(next.conversations.find((c) => c.id === room)?.unread).toBe(0);
});

test('two people who each open their one-to-one chat offline write into one conversation', async () => {
  const { budi, ani, citra } = await setup();
  const room = directConversationId(budi.userId, citra.userId);
  expect(directConversationId(citra.userId, budi.userId)).toBe(room);

  const a = await sync(budi, [
    { type: 'direct.open', peerId: citra.userId },
    send(room, 'Bu, stok?'),
  ]);
  const b = await sync(citra, [{ type: 'direct.open', peerId: budi.userId }, send(room, 'Ada 3')]);
  expect(statuses(a)).toEqual(['ok', 'ok']);
  expect(statuses(b)).toEqual(['ok', 'ok']);

  const both = await sync(budi, [], { want: [room] });
  expect(both.messages.map((m) => m.body).sort()).toEqual(['Ada 3', 'Bu, stok?']);
  expect(
    both.conversations
      .find((c) => c.id === room)
      ?.members.map((m) => m.userId)
      .sort(),
  ).toEqual([budi.userId, citra.userId].sort());

  // A third person is not in it, whatever id they name.
  const third = await sync(ani, [send(room, 'ikut')], { want: [room] });
  expect(statuses(third)).toEqual(['notMember']);
  expect(third.conversationIds).not.toContain(room);
  expect(third.messages).toEqual([]);
});

test('a group: anyone creates one, members add people, only an admin renames or removes', async () => {
  const { budi, ani, citra } = await setup();
  const room = id();
  const made = await sync(budi, [
    { type: 'group.create', conversationId: room, title: 'Teknisi', memberIds: [ani.userId] },
    send(room, 'Selamat datang'),
  ]);
  expect(statuses(made)).toEqual(['ok', 'ok']);

  const refused = await sync(ani, [
    { type: 'group.rename', conversationId: room, title: 'Punya Ani' },
    { type: 'members.remove', conversationId: room, userId: budi.userId },
    { type: 'members.add', conversationId: room, userIds: [citra.userId] },
  ]);
  expect(statuses(refused)).toEqual(['notAllowed', 'notAllowed', 'ok']);

  const joined = await sync(citra, [], { want: [room] });
  expect(joined.conversationIds).toContain(room);
  expect(joined.conversations.find((c) => c.id === room)?.title).toBe('Teknisi');
  expect(joined.messages.flatMap((m) => (m.event === null ? [] : [m.event.event]))).toEqual(
    expect.arrayContaining(['created', 'added']),
  );

  // Removed: the conversation is gone for her, and she can no longer write or read it.
  await sync(budi, [{ type: 'members.remove', conversationId: room, userId: citra.userId }]);
  const gone = await sync(citra, [send(room, 'masih di sini?')], { cursor: joined.cursor });
  expect(statuses(gone)).toEqual(['notMember']);
  expect(gone.conversationIds).not.toContain(room);
  expect(gone.messages).toEqual([]);
  expect((await get(citra, `/conversations/${room}/messages?before=999`)).status).toBe(404);

  // The admin leaves: the longest-standing member can manage the group.
  await sync(budi, [{ type: 'members.remove', conversationId: room, userId: budi.userId }]);
  const heir = await sync(ani, [
    { type: 'group.rename', conversationId: room, title: 'Teknisi A' },
  ]);
  expect(statuses(heir)).toEqual(['ok']);
});

test('an admin names another and takes it back, and one always remains', async () => {
  const { storeA, budi, ani, citra } = await setup();
  const room = id();
  const admin = (userId: string, on: boolean) =>
    ({ type: 'members.admin', conversationId: room, userId, admin: on }) as const;
  await sync(budi, [
    { type: 'group.create', conversationId: room, title: 'Teknisi', memberIds: [ani.userId] },
  ]);
  const admins = async (seat = budi) =>
    (await sync(seat, [], { want: [room] })).conversations
      .find((one) => one.id === room)
      ?.members.filter((one) => one.admin)
      .map((one) => one.userId)
      .sort();

  // A plain member names nobody, themselves least; someone outside is refused, and so is naming one.
  expect(statuses(await sync(ani, [admin(ani.userId, true)]))).toEqual(['notAllowed']);
  expect(statuses(await sync(citra, [admin(citra.userId, true)]))).toEqual(['notMember']);
  expect(statuses(await sync(budi, [admin(citra.userId, true)]))).toEqual(['unknownPerson']);
  // The last admin stays one.
  expect(statuses(await sync(budi, [admin(budi.userId, false)]))).toEqual(['notAllowed']);
  expect(await admins()).toEqual([budi.userId]);

  // Named once, however often it is sent; the other is told, and may now do the same.
  expect(statuses(await sync(budi, [admin(ani.userId, true), admin(ani.userId, true)]))).toEqual([
    'ok',
    'ok',
  ]);
  const told = await sync(ani, [], { want: [room] });
  const lines = (res: ChatSyncResponse) =>
    res.messages.flatMap((one) => (one.event?.event === 'admin' ? [one.event] : []));
  expect(lines(told)).toEqual([{ event: 'admin', userId: ani.userId, admin: true }]);
  // An app that cannot read the line is not sent it, and still lists who runs the group.
  const older = await sync(ani, [], { want: [room], level: 1 });
  expect(lines(older)).toEqual([]);
  expect(older.messages.length).toBe(told.messages.length - 1);
  expect(await admins(ani)).toEqual([budi.userId, ani.userId].sort());

  // Two admins taking it from each other at once: the server takes them one after the other.
  const both = await Promise.all([
    sync(ani, [admin(budi.userId, false)]),
    sync(budi, [admin(ani.userId, false)]),
  ]);
  expect(both.flatMap(statuses).sort()).toEqual(['notAllowed', 'ok']);
  expect(await admins()).toHaveLength(1);

  // A one-to-one chat and a store's have no admins.
  expect(
    statuses(
      await sync(budi, [
        {
          type: 'members.admin',
          conversationId: storeConversationId(storeA),
          userId: ani.userId,
          admin: true,
        },
      ]),
    ),
  ).toEqual(['notAllowed']);
});

test('an edit keeps the earlier text, only its author edits, and only for a while', async () => {
  const { storeA, budi, ani } = await setup();
  const room = storeConversationId(storeA);
  const messageId = id();
  await sync(budi, [send(room, 'Harga 150', messageId)]);

  expect(statuses(await sync(ani, [{ type: 'message.edit', messageId, body: 'Harga 1' }]))).toEqual(
    ['notAllowed'],
  );
  h.clock.advance(60_000);
  const edited = await sync(budi, [{ type: 'message.edit', messageId, body: 'Harga 250' }]);
  expect(statuses(edited)).toEqual(['ok']);

  const seen = await sync(ani, [], { want: [room] });
  expect(seen.messages.find((m) => m.id === messageId)).toMatchObject({ body: 'Harga 250' });
  expect(seen.messages.find((m) => m.id === messageId)?.editedAt).not.toBeNull();
  const versions = (await (await get(ani, `/messages/${messageId}/versions`)).json()) as {
    versions: { body: string }[];
  };
  expect(versions.versions.map((v) => v.body)).toEqual(['Harga 150']);

  h.clock.advance(CHAT_EDIT_WINDOW_MS);
  // His sign-in session ran out meanwhile; he signs in again.
  const later = { ...budi, headers: await asPerson(h, budi.token, budi.userId) };
  const late = await sync(later, [{ type: 'message.edit', messageId, body: 'Harga 999' }]);
  expect(statuses(late)).toEqual(['editWindowClosed']);

  // Rewritten in time on a phone with no connection, it stands when it arrives.
  const writtenAt = h.clock.now() - CHAT_EDIT_WINDOW_MS;
  const waited = await sync(later, [
    { type: 'message.edit', messageId, body: 'Harga 300', writtenAt },
  ]);
  expect(statuses(waited)).toEqual(['ok']);
});

test('a deleted message leaves its mark and its text stays on the server', async () => {
  const { p, storeA, budi, ani } = await setup();
  const room = storeConversationId(storeA);
  const messageId = id();
  await sync(budi, [send(room, 'Uang kas saya pinjam dulu', messageId)]);

  expect(statuses(await sync(ani, [{ type: 'message.delete', messageId }]))).toEqual([
    'notAllowed',
  ]);
  const deleted = await sync(budi, [
    { type: 'message.delete', messageId },
    { type: 'message.delete', messageId },
    { type: 'message.edit', messageId, body: 'bukan apa-apa' },
  ]);
  expect(statuses(deleted)).toEqual(['ok', 'ok', 'deleted']);

  const seen = await sync(ani, [], { want: [room] });
  const mark = seen.messages.find((m) => m.id === messageId);
  expect(mark?.body).toBe('');
  expect(mark?.deletedAt).not.toBeNull();
  // The people in the conversation no longer read it anywhere.
  expect((await get(ani, `/messages/${messageId}/versions`)).status).toBe(404);
  const kept = await h.idb.db
    .selectFrom('chatMessageVersions')
    .select('body')
    .where('tenantId', '=', p.tenantId)
    .where('messageId', '=', messageId)
    .execute();
  expect(kept.map((row) => row.body)).toEqual(['Uang kas saya pinjam dulu']);
});

test('a member mutes a conversation for themselves only, and their other devices hear of it', async () => {
  const { storeA, budi, ani, citra } = await setup();
  const room = storeConversationId(storeA);
  await sync(budi, [send(room, 'LCD sudah datang', id())]);
  const before = await sync(ani, [], { want: [room] });
  expect(before.conversations.find((c) => c.id === room)?.muted).toBe(false);

  expect(
    statuses(await sync(citra, [{ type: 'mute', conversationId: room, muted: true }])),
  ).toEqual(['notMember']);
  expect(
    statuses(
      await sync(ani, [
        { type: 'mute', conversationId: room, muted: true },
        { type: 'mute', conversationId: room, muted: true },
      ]),
    ),
  ).toEqual(['ok', 'ok']);

  // Her other device hears of it from its cursor on; nobody else's copy is muted.
  const heard = await sync(ani, [], { cursor: before.cursor });
  expect(heard.conversations.find((c) => c.id === room)?.muted).toBe(true);
  const other = await sync(budi, [], { want: [room] });
  expect(other.conversations.find((c) => c.id === room)?.muted).toBe(false);
  // A muted chat still counts what is unread: muting hides nothing.
  await sync(budi, [send(room, 'Tolong dicek', id())]);
  const still = await sync(ani, [], { want: [room] });
  expect(still.conversations.find((c) => c.id === room)?.unread).toBe(2);

  expect(
    statuses(
      await sync(ani, [
        { type: 'mute', conversationId: room, muted: false },
        { type: 'mute', conversationId: room, muted: false },
      ]),
    ),
  ).toEqual(['ok', 'ok']);
  const now = await sync(ani, [], { want: [room] });
  expect(now.conversations.find((c) => c.id === room)?.muted).toBe(false);
});

test('a message names only people in its conversation, and a named person hears of it apart from the rest', async () => {
  const { storeA, budi, ani, citra } = await setup();
  const room = storeConversationId(storeA);
  const messageId = id();
  // Citra is not in this store's chat, the writer is not named to themselves, a name twice is once.
  await sync(budi, [
    send(room, '@Ani tolong cek kas', messageId, [], null, [
      ani.userId,
      ani.userId,
      citra.userId,
      budi.userId,
    ]),
  ]);
  await sync(budi, [send(room, 'Yang lain lanjut saja', id())]);
  const heard = await sync(ani, [], { want: [room] });
  expect(heard.messages.find((m) => m.id === messageId)?.mentions).toEqual([ani.userId]);
  const hers = heard.conversations.find((c) => c.id === room);
  expect(hers?.unread).toBe(2);
  expect(hers?.mentioned).toBe(1);
  const his = (await sync(budi, [], { want: [room] })).conversations.find((c) => c.id === room);
  expect(his?.mentioned).toBe(0);

  // Once she has read that far it no longer waits for her.
  const through = heard.messages.find((m) => m.id === messageId)?.seq ?? 0;
  await sync(ani, [{ type: 'read', conversationId: room, throughSeq: through }]);
  const read = (await sync(ani, [], { want: [room] })).conversations.find((c) => c.id === room);
  expect(read?.mentioned).toBe(0);
  expect(read?.unread).toBe(1);

  // A deleted message names nobody.
  const second = id();
  await sync(budi, [send(room, '@Ani satu lagi', second, [], null, [ani.userId])]);
  await sync(budi, [{ type: 'message.delete', messageId: second }]);
  const after = await sync(ani, [], { want: [room] });
  expect(after.messages.find((m) => m.id === second)?.mentions).toEqual([]);
  expect(after.conversations.find((c) => c.id === room)?.mentioned).toBe(0);
});

test('only a role that may announce sends an announcement, and each reader confirms it once', async () => {
  const { p, storeA, storeB, deviceA, budi, ani, citra } = await setup();
  const room = storeConversationId(storeA);
  const mariaId = await seedUser(h, {
    tenantId: p.tenantId,
    name: 'Maria',
    storeIds: [storeA],
    roleKeys: ['manager'],
  });
  const maria: Seat = {
    userId: mariaId,
    token: deviceA.token,
    headers: await asPerson(h, deviceA.token, mariaId),
  };
  const announce = (conversationId: string, body: string, messageId: string): Draft =>
    send(conversationId, body, messageId, [], null, [], true);

  // A technician may not, in the store's chat or in a group; nobody may in a one-to-one chat.
  expect(statuses(await sync(budi, [announce(room, 'Besok libur', id())]))).toEqual(['notAllowed']);
  const direct = directConversationId(maria.userId, budi.userId);
  expect(
    statuses(
      await sync(maria, [
        { type: 'direct.open', peerId: budi.userId },
        announce(direct, 'Besok libur', id()),
      ]),
    ),
  ).toEqual(['ok', 'notAllowed']);
  // A Manajer of this store may not announce in another store's chat.
  expect(
    statuses(await sync(maria, [announce(storeConversationId(storeB), 'Besok libur', id())])),
  ).toEqual(['notMember']);

  const messageId = id();
  const ordinary = id();
  expect(
    statuses(
      await sync(maria, [
        announce(room, 'Mulai Senin toko buka pukul 08.00', messageId),
        send(room, 'Terima kasih', ordinary),
      ]),
    ),
  ).toEqual(['ok', 'ok']);
  const before = await sync(ani, [], { want: [room] });
  expect(before.messages.find((m) => m.id === messageId)).toMatchObject({
    announcement: true,
    acks: [],
  });
  expect(before.messages.find((m) => m.id === ordinary)?.announcement).toBe(false);

  // Its writer confirms nothing, an ordinary message is not confirmed, a stranger reads nothing.
  const ack = (id_: string): Draft => ({ type: 'message.ack', messageId: id_ });
  expect(statuses(await sync(maria, [ack(messageId)]))).toEqual(['notAllowed']);
  expect(statuses(await sync(ani, [ack(ordinary)]))).toEqual(['notAllowed']);
  expect(statuses(await sync(citra, [ack(messageId)]))).toEqual(['notMember']);

  // A press twice counts once, and the writer hears of it from her cursor on.
  expect(statuses(await sync(ani, [ack(messageId), ack(messageId)]))).toEqual(['ok', 'ok']);
  const heard = await sync(maria, [], { cursor: before.cursor });
  expect(heard.messages.find((m) => m.id === messageId)?.acks).toEqual([ani.userId]);
  await sync(budi, [ack(messageId)]);
  const both = await sync(maria, [], { want: [room] });
  expect(both.messages.find((m) => m.id === messageId)?.acks).toEqual(
    expect.arrayContaining([ani.userId, budi.userId]),
  );

  // Deleted, it shows no readers and takes no more.
  const second = id();
  await sync(maria, [announce(room, 'Salah kirim', second)]);
  await sync(ani, [ack(second)]);
  await sync(maria, [{ type: 'message.delete', messageId: second }]);
  expect(statuses(await sync(budi, [ack(second)]))).toEqual(['deleted']);
  const after = await sync(maria, [], { want: [room] });
  expect(after.messages.find((m) => m.id === second)?.acks).toEqual([]);
});

test('a message becomes a task for someone in its chat, who marks it done; only its asker changes it', async () => {
  const { storeA, budi, ani, citra } = await setup();
  const room = storeConversationId(storeA);
  const messageId = id();
  await sync(budi, [send(room, 'Tolong pesan LCD iPhone 11 dua buah', messageId)]);
  const set = (assigneeId: string, dueDay: string | null = null): Draft => ({
    type: 'task.set',
    messageId,
    assigneeId,
    dueDay,
  });
  const done = (value: boolean): Draft => ({ type: 'task.done', messageId, done: value });

  // Not for someone outside the chat, not by someone outside it, and nothing to finish yet.
  expect(statuses(await sync(budi, [set(citra.userId)]))).toEqual(['unknownPerson']);
  expect(statuses(await sync(citra, [set(citra.userId)]))).toEqual(['notMember']);
  expect(statuses(await sync(ani, [done(true)]))).toEqual(['notFound']);

  const before = await sync(ani, [], { want: [room] });
  expect(
    statuses(await sync(budi, [set(ani.userId, '2026-12-20'), set(ani.userId, '2026-12-20')])),
  ).toEqual(['ok', 'ok']);
  // She hears of it on the message and on her list; so does he, as the one who asked.
  const heard = await sync(ani, [], { cursor: before.cursor });
  expect(heard.messages.find((m) => m.id === messageId)?.task).toEqual({
    assigneeId: ani.userId,
    createdBy: budi.userId,
    dueDay: '2026-12-20',
    doneAt: null,
  });
  expect(heard.tasks).toMatchObject([
    { messageId, conversationId: room, text: 'Tolong pesan LCD iPhone 11 dua buah' },
  ]);
  expect((await sync(budi)).tasks.map((task) => task.messageId)).toEqual([messageId]);
  expect((await sync(citra)).tasks).toEqual([]);

  // Only the asker changes or removes it; the one it is for finishes it and takes that back.
  expect(statuses(await sync(ani, [set(budi.userId)]))).toEqual(['notAllowed']);
  expect(statuses(await sync(ani, [{ type: 'task.remove', messageId }]))).toEqual(['notAllowed']);
  expect(statuses(await sync(ani, [done(true), done(true)]))).toEqual(['ok', 'ok']);
  const finished = await sync(budi, [], { want: [room] });
  expect(finished.messages.find((m) => m.id === messageId)?.task?.doneAt).toBe(h.clock.now());
  expect(finished.tasks[0]?.doneAt).toBe(h.clock.now());
  // Finished, it is not changed; reopened, it is.
  expect(statuses(await sync(budi, [set(budi.userId)]))).toEqual(['notAllowed']);
  expect(statuses(await sync(ani, [done(false)]))).toEqual(['ok']);
  expect(statuses(await sync(budi, [set(budi.userId)]))).toEqual(['ok']);
  expect((await sync(ani)).tasks).toEqual([]);

  // Removed, the message stays and the task is gone; a deleted message takes no task.
  expect(
    statuses(
      await sync(budi, [
        { type: 'task.remove', messageId },
        { type: 'task.remove', messageId },
      ]),
    ),
  ).toEqual(['ok', 'ok']);
  const after = await sync(budi, [], { want: [room] });
  expect(after.messages.find((m) => m.id === messageId)).toMatchObject({
    body: 'Tolong pesan LCD iPhone 11 dua buah',
    task: null,
  });
  expect(after.tasks).toEqual([]);
  await sync(budi, [set(ani.userId), { type: 'message.delete', messageId }]);
  expect(statuses(await sync(ani, [done(true)]))).toEqual(['deleted']);
  expect((await sync(ani)).tasks).toEqual([]);
  expect(
    (await sync(ani, [], { want: [room] })).messages.find((m) => m.id === messageId)?.task,
  ).toBeNull();
});

test('a sent message tells the other person on their phone once, and a repeat of the call tells nobody again', async () => {
  const { p, storeA, budi, ani } = await setup();
  const room = storeConversationId(storeA);
  // Ani's own phone, with a token to reach it.
  const phone = await seedDevice(h, { tenantId: p.tenantId, storeId: storeA });
  await h.idb.db
    .updateTable('devices')
    .set({ personalUserId: ani.userId })
    .where('id', '=', phone.deviceId)
    .execute();
  await h.idb.db
    .insertInto('pushTokens')
    .values({
      id: id(),
      tenantId: p.tenantId,
      deviceId: phone.deviceId,
      userId: ani.userId,
      expoPushToken: 'ExponentPushToken[chat-test]',
      updatedAt: 1,
    })
    .execute();

  const change = { ...send(room, 'Uang kas sudah saya hitung', id()), changeId: id() };
  const call = () =>
    h.app.request('http://srv.test/v1/chat/sync', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${budi.token}`,
        'Content-Type': 'application/json',
        ...budi.headers,
      },
      body: JSON.stringify({ cursor: 0, changes: [change] }),
    });
  expect((await call()).status).toBe(200);
  await h.deliveries.flush();
  // Beside the silent wake every change sends, one visible notification about the chat.
  const told = () => pushes.allSent.filter((m) => m.push.data.category === 'chat');
  expect(told().map((m) => m.push.data)).toEqual([
    { category: 'chat', route: 'chat', params: { conversationId: room } },
  ]);
  expect(JSON.stringify(pushes.allSent)).not.toContain('Uang kas');

  // The same change again (its answer was lost): taken as done, and nobody is told twice.
  expect((await call()).status).toBe(200);
  await h.deliveries.flush();
  expect(told()).toHaveLength(1);
});

test('a member reacts once to a message, changes it or takes it back, and everyone hears of it', async () => {
  const { storeA, budi, ani, citra } = await setup();
  const room = storeConversationId(storeA);
  const messageId = id();
  await sync(budi, [send(room, 'LCD sudah datang', messageId)]);
  const before = await sync(budi, [], { want: [room] });

  // Someone outside the conversation reacts to nothing in it.
  expect(statuses(await sync(citra, [{ type: 'message.react', messageId, emoji: '👍' }]))).toEqual([
    'notMember',
  ]);
  expect(
    statuses(
      await sync(ani, [
        { type: 'message.react', messageId, emoji: '👍' },
        { type: 'message.react', messageId, emoji: '👍' },
      ]),
    ),
  ).toEqual(['ok', 'ok']);
  h.clock.advance(1000);
  await sync(budi, [{ type: 'message.react', messageId, emoji: '🙏' }]);

  // The writer's device hears of it from its cursor on, as it hears of an edit.
  const heard = await sync(budi, [], { cursor: before.cursor });
  expect(heard.messages.find((m) => m.id === messageId)?.reactions).toEqual([
    { userId: ani.userId, emoji: '👍' },
    { userId: budi.userId, emoji: '🙏' },
  ]);

  // One reaction per person: another replaces it, null takes it back.
  await sync(ani, [{ type: 'message.react', messageId, emoji: '❤️' }]);
  await sync(budi, [{ type: 'message.react', messageId, emoji: null }]);
  const now = await sync(ani, [], { want: [room] });
  expect(now.messages.find((m) => m.id === messageId)?.reactions).toEqual([
    { userId: ani.userId, emoji: '❤️' },
  ]);

  // An emoji outside the set is not a reaction, and a deleted message takes none and shows none.
  const odd = await h.app.request('http://srv.test/v1/chat/sync', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${ani.token}`,
      'Content-Type': 'application/json',
      ...ani.headers,
    },
    body: JSON.stringify({
      cursor: 0,
      changes: [{ changeId: id(), type: 'message.react', messageId, emoji: '💩' }],
    }),
  });
  expect(odd.status).toBe(422);
  await sync(budi, [{ type: 'message.delete', messageId }]);
  expect(statuses(await sync(ani, [{ type: 'message.react', messageId, emoji: '👍' }]))).toEqual([
    'deleted',
  ]);
  const gone = await sync(ani, [], { want: [room] });
  expect(gone.messages.find((m) => m.id === messageId)?.reactions).toEqual([]);
});

test('sending twice writes once, and nobody takes over another person’s message', async () => {
  const { storeA, budi, ani } = await setup();
  const room = storeConversationId(storeA);
  const messageId = id();
  await sync(budi, [send(room, 'sekali', messageId)]);
  expect(statuses(await sync(budi, [send(room, 'sekali', messageId)]))).toEqual(['ok']);
  expect(statuses(await sync(ani, [send(room, 'punya saya', messageId)]))).toEqual(['notAllowed']);
  const all = await sync(ani, [], { want: [room] });
  expect(all.messages.map((m) => m.body)).toEqual(['sekali']);
});

test('a cursor brings only what changed since, and older pages come on request', async () => {
  const { storeA, budi, ani } = await setup();
  const room = storeConversationId(storeA);
  const total = CHAT_OPENING_PAGE + 5;
  await sync(
    budi,
    Array.from({ length: total }, (_, i) => send(room, `pesan ${i + 1}`)),
  );

  // A device with no cache takes no backlog, only the newest page of what it asks for.
  const opened = await sync(ani, [], { want: [room] });
  expect(opened.opened).toEqual([room]);
  expect(opened.messages).toHaveLength(CHAT_OPENING_PAGE);
  const oldest = Math.min(...opened.messages.map((m) => m.seq));

  const res = await get(ani, `/conversations/${room}/messages?before=${oldest}&limit=50`);
  const older = (await res.json()) as ChatHistoryResponse;
  expect(older.messages.map((m) => m.body)).toEqual([
    'pesan 5',
    'pesan 4',
    'pesan 3',
    'pesan 2',
    'pesan 1',
  ]);
  expect(older.hasMore).toBe(false);

  await sync(budi, [send(room, 'baru')]);
  const next = await sync(ani, [], { cursor: opened.cursor });
  expect(next.messages.map((m) => m.body)).toEqual(['baru']);
  expect((await sync(ani, [], { cursor: next.cursor })).messages).toEqual([]);
});

test('a reply names a message of the same conversation', async () => {
  const { storeA, budi, ani, citra } = await setup();
  const room = storeConversationId(storeA);
  const original = id();
  await sync(budi, [send(room, 'Siapa ambil obeng?', original)]);
  const reply = await sync(ani, [{ ...send(room, 'Saya'), replyTo: original } as Draft]);
  expect(statuses(reply)).toEqual(['ok']);

  const elsewhere = directConversationId(ani.userId, citra.userId);
  const crossed = await sync(ani, [
    { type: 'direct.open', peerId: citra.userId },
    { ...send(elsewhere, 'lihat ini'), replyTo: original } as Draft,
  ]);
  expect(statuses(crossed)).toEqual(['ok', 'notFound']);
});

test('a device names nobody it has not proven', async () => {
  const { storeA, budi, citra, deviceB } = await setup();
  const room = storeConversationId(storeA);
  const body = JSON.stringify({ cursor: 0, want: [room], changes: [] });
  const post = (token: string, headers: Record<string, string>) =>
    h.app.request('http://srv.test/v1/chat/sync', {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', ...headers },
      body,
    });
  // The device token alone, naming Budi without his session.
  expect((await post(budi.token, { 'X-Acting-User': budi.userId })).status).toBe(403);
  // A device of another store cannot act as him either, even with someone else's session.
  expect(
    (await post(deviceB.token, { ...citra.headers, 'X-Acting-User': budi.userId })).status,
  ).toBe(403);
});

test('an owner chats from a browser session, and someone deactivated reads nothing', async () => {
  const { p, storeA, budi, ani } = await setup();
  const room = storeConversationId(storeA);
  await sync(budi, [send(room, 'pagi')]);
  const owner: Seat = {
    userId: p.ownerUserId,
    token: await seedControlSession(h, { tenantId: p.tenantId, userId: p.ownerUserId }),
    headers: {},
  };
  const direct = directConversationId(p.ownerUserId, budi.userId);
  const sent = await sync(owner, [
    { type: 'direct.open', peerId: budi.userId },
    send(direct, 'Budi'),
  ]);
  expect(statuses(sent)).toEqual(['ok', 'ok']);

  await h.idb.db
    .updateTable('users')
    .set({ status: 'deactivated' })
    .where('id', '=', ani.userId)
    .execute();
  const res = await h.app.request('http://srv.test/v1/chat/sync', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${ani.token}`,
      'Content-Type': 'application/json',
      ...ani.headers,
    },
    body: JSON.stringify({ cursor: 0, want: [room], changes: [] }),
  });
  if (res.status === 200) {
    const body = (await res.json()) as ChatSyncResponse;
    expect(body.conversationIds).toEqual([]);
    expect(body.messages).toEqual([]);
  } else {
    expect(res.status).toBe(403);
  }
  // Nobody opens a chat with someone who has left.
  expect(statuses(await sync(budi, [{ type: 'direct.open', peerId: ani.userId }]))).toEqual([
    'unknownPerson',
  ]);
});

test('everyone in the business is listed by name with their stores; a stranger gets nothing', async () => {
  const { storeA, storeB, budi, ani, citra } = await setup();
  await h.idb.db
    .updateTable('users')
    .set({ status: 'deactivated' })
    .where('id', '=', ani.userId)
    .execute();

  const res = await get(budi, '/people');
  expect(res.status).toBe(200);
  const body = (await res.json()) as ChatPeopleResponse;
  expect(body.stores.map((store) => store.name)).toEqual(['A', 'B']);
  const named = new Map(body.people.map((person) => [person.name, person]));
  expect(named.get('Budi')).toEqual({
    userId: budi.userId,
    name: 'Budi',
    storeIds: [storeA],
    active: true,
    roles: ['technician'],
  });
  // Someone who left stays listed, so their earlier messages keep their name.
  expect(named.get('Ani')?.active).toBe(false);
  expect(named.get('Citra')?.storeIds).toEqual([storeB]);
  expect(named.has('O')).toBe(true);

  const bare = await h.app.request('http://srv.test/v1/chat/people', {
    headers: { Authorization: `Bearer ${citra.token}` },
  });
  expect(bare.status).toBeGreaterThanOrEqual(400);
});

test('a photo sent in a chat opens for the people of that chat only, until it is deleted', async () => {
  const { p, storeA, deviceA, budi, citra } = await setup();
  // A third person on a third device, in neither store B nor the one-to-one chat.
  const deviceC = await seedDevice(h, { tenantId: p.tenantId, storeId: storeA });
  const dediId = await seedUser(h, {
    tenantId: p.tenantId,
    name: 'Dedi',
    storeIds: [storeA],
    roleKeys: ['technician'],
  });
  const dedi: Seat = {
    userId: dediId,
    token: deviceC.token,
    headers: await asPerson(h, deviceC.token, dediId),
  };
  const room = directConversationId(budi.userId, citra.userId);
  const shot = await photo(budi, deviceA, 'lcd');
  const messageId = id();

  const sent = await sync(budi, [
    { type: 'direct.open', peerId: citra.userId },
    send(room, '', messageId, [shot]),
  ]);
  expect(statuses(sent)).toEqual(['ok', 'ok']);

  const hers = await sync(citra, [], { want: [room] });
  expect(hers.messages.find((m) => m.id === messageId)?.media).toEqual([shot]);
  const page = (await (
    await get(citra, `/conversations/${room}/messages?before=99`)
  ).json()) as ChatHistoryResponse;
  expect(page.messages.find((m) => m.id === messageId)?.media).toEqual([shot]);

  // Citra opens it at another store with her own session; the device may not keep it.
  const opened = await open(citra, shot.mediaId);
  expect(opened.status).toBe(200);
  expect(opened.headers.get('Cache-Control')).toBe('no-store');
  // Not without her session, and not for someone outside the chat.
  expect((await h.app.request(downloadReq(shot.mediaId, `Bearer ${citra.token}`))).status).toBe(
    404,
  );
  expect((await open(dedi, shot.mediaId)).status).toBe(404);

  await sync(budi, [{ type: 'message.delete', messageId }]);
  expect((await open(citra, shot.mediaId)).status).toBe(404);
  const after = await sync(citra, [], { want: [room] });
  expect(after.messages.find((m) => m.id === messageId)?.media).toEqual([]);
});

test('naming a photo another device took opens nothing, and a message must say something', async () => {
  const { storeA, storeB, deviceA, deviceB, budi, ani, citra } = await setup();
  const roomA = storeConversationId(storeA);
  const roomB = storeConversationId(storeB);
  // Budi's photo, sent nowhere: his device's alone.
  const shot = await photo(budi, deviceA, 'nota');
  expect((await open(citra, shot.mediaId)).status).toBe(404);

  // Citra names it in her own store's chat from her device: taken, and it opens nothing.
  const claimed = await sync(citra, [send(roomB, 'lihat', id(), [shot])]);
  expect(statuses(claimed)).toEqual(['ok']);
  expect((await open(citra, shot.mediaId)).status).toBe(404);
  expect(deviceB.deviceId).not.toBe(deviceA.deviceId);

  const empty = await sync(ani, [send(roomA, '   '), send(roomA, 'dua kali', id(), [shot, shot])]);
  expect(statuses(empty)).toEqual(['notAllowed', 'notAllowed']);
});

/** A recorded voice note (WebM by its first bytes), uploaded whole from this device. */
async function voiceNote(
  seat: Seat,
  device: { deviceId: string; token: string },
  seed: string,
  declared: { mime: string; type: string } = { mime: 'audio/webm', type: 'audio' },
  head: readonly number[] = [0x1a, 0x45, 0xdf, 0xa3],
): Promise<{ status: number; note: ChatAttachment }> {
  const bytes = buildImage(900, 'image/jpeg', seed);
  bytes.set(head);
  const mediaId = id();
  const auth = `Bearer ${device.token}`;
  const init = {
    sizeBytes: bytes.length,
    sha256: sha256Hex(bytes),
    ...declared,
    metadata: {
      capturedAt: h.clock.now(),
      location: null,
      userId: seat.userId,
      deviceId: device.deviceId,
    },
  };
  const started = await h.app.request(initReq(mediaId, init, auth));
  if (started.status === 200) {
    expect((await h.app.request(chunkReq(mediaId, 0, bytes, auth))).status).toBe(200);
    expect((await h.app.request(completeReq(mediaId, auth))).status).toBe(200);
  }
  return {
    status: started.status,
    note: {
      kind: 'audio',
      mediaId,
      sha256: init.sha256,
      mime: 'audio/webm',
      sizeBytes: bytes.length,
      durationMs: 7000,
    },
  };
}

test('a voice note is a message of its own: heard by the chat, never edited, gone once deleted', async () => {
  const { deviceA, budi, citra } = await setup();
  const room = directConversationId(budi.userId, citra.userId);
  const { status, note } = await voiceNote(budi, deviceA, 'suara');
  expect(status).toBe(200);
  const shot = await photo(budi, deviceA, 'foto');
  const second = (await voiceNote(budi, deviceA, 'suara-2')).note;
  const messageId = id();

  // Words, a photo or a second note beside it are refused; alone it is taken.
  const tried = await sync(budi, [
    { type: 'direct.open', peerId: citra.userId },
    send(room, 'dengar ini', id(), [note]),
    send(room, '', id(), [note, shot]),
    send(room, '', id(), [note, second]),
    send(room, '', messageId, [note]),
  ]);
  expect(statuses(tried)).toEqual(['ok', 'notAllowed', 'notAllowed', 'notAllowed', 'ok']);

  // The other person gets it with its length and may fetch the file from her own store's device.
  const hers = await sync(citra, [], { want: [room] });
  expect(hers.messages.find((m) => m.id === messageId)?.media).toEqual([note]);
  expect((await open(citra, note.mediaId)).status).toBe(200);
  // The refused messages named the other note, and nothing opens it.
  expect((await open(citra, second.mediaId)).status).toBe(404);

  // Said, not written: there is no text to change.
  const edited = await sync(budi, [{ type: 'message.edit', messageId, body: 'ralat' }]);
  expect(statuses(edited)).toEqual(['notAllowed']);

  await sync(budi, [{ type: 'message.delete', messageId }]);
  expect((await open(citra, note.mediaId)).status).toBe(404);
  const after = await sync(citra, [], { want: [room] });
  expect(after.messages.find((m) => m.id === messageId)?.media).toEqual([]);
});

test('a recording is uploaded only as audio, and audio only as a recording', async () => {
  const { deviceA, budi } = await setup();
  // A sound file declared as a photo, and a photo's type given a sound file's kind.
  expect((await voiceNote(budi, deviceA, 'a', { mime: 'audio/webm', type: 'image' })).status).toBe(
    422,
  );
  expect((await voiceNote(budi, deviceA, 'b', { mime: 'image/jpeg', type: 'audio' })).status).toBe(
    422,
  );
  expect((await voiceNote(budi, deviceA, 'c', { mime: 'audio/ogg', type: 'audio' })).status).toBe(
    422,
  );
});

test('a short video stands alone in its message, with words or none, and the chat may open it', async () => {
  const { deviceA, budi, citra } = await setup();
  const room = directConversationId(budi.userId, citra.userId);
  const clip = async (seed: string): Promise<ChatAttachment> => {
    const { status, note } = await voiceNote(budi, deviceA, seed, {
      mime: 'video/webm',
      type: 'video',
    });
    expect(status).toBe(200);
    return {
      kind: 'video',
      mediaId: note.mediaId,
      sha256: note.sha256,
      mime: 'video/webm',
      sizeBytes: note.sizeBytes,
      durationMs: seed === 'video' ? 12_000 : null,
    };
  };
  const video = await clip('video');
  const second = await clip('video-2');
  const shot = await photo(budi, deviceA, 'foto');
  const messageId = id();

  // A photo or a second video beside it is refused; alone it is taken, with words or without.
  const tried = await sync(budi, [
    { type: 'direct.open', peerId: citra.userId },
    send(room, '', id(), [video, shot]),
    send(room, '', id(), [video, second]),
    send(room, 'Layarnya berkedip', messageId, [video]),
    send(room, '', id(), [second]),
  ]);
  expect(statuses(tried)).toEqual(['ok', 'notAllowed', 'notAllowed', 'ok', 'ok']);

  const hers = await sync(citra, [], { want: [room] });
  expect(hers.messages.find((m) => m.id === messageId)?.media).toEqual([video]);
  expect((await open(citra, video.mediaId)).status).toBe(200);

  // Its words may be rewritten; the video stays.
  const edited = await sync(budi, [{ type: 'message.edit', messageId, body: 'Layarnya mati' }]);
  expect(statuses(edited)).toEqual(['ok']);
  const after = await sync(citra, [], { want: [room] });
  expect(after.messages.find((m) => m.id === messageId)?.media).toEqual([video]);

  await sync(budi, [{ type: 'message.delete', messageId }]);
  expect((await open(citra, video.mediaId)).status).toBe(404);
});

const PDF_HEAD = [...'%PDF-1.7'].map((letter) => letter.charCodeAt(0));

test('a PDF stands alone in its message under its name, with words or none, and the chat may open it', async () => {
  const { deviceA, budi, citra } = await setup();
  const room = directConversationId(budi.userId, citra.userId);
  const pdf = async (seed: string, name: string): Promise<ChatAttachment> => {
    const { status, note } = await voiceNote(
      budi,
      deviceA,
      seed,
      { mime: 'application/pdf', type: 'document' },
      PDF_HEAD,
    );
    expect(status).toBe(200);
    return {
      kind: 'file',
      mediaId: note.mediaId,
      sha256: note.sha256,
      mime: 'application/pdf',
      sizeBytes: note.sizeBytes,
      name,
    };
  };
  const list = await pdf('pdf', 'Daftar harga LCD Desember.pdf');
  const second = await pdf('pdf-2', 'Nota supplier.pdf');
  const shot = await photo(budi, deviceA, 'foto');
  const messageId = id();

  // A photo or a second document beside it is refused; alone it is taken, with words or without.
  const tried = await sync(budi, [
    { type: 'direct.open', peerId: citra.userId },
    send(room, '', id(), [list, shot]),
    send(room, '', id(), [list, second]),
    send(room, 'Harga baru mulai besok', messageId, [list]),
    send(room, '', id(), [second]),
  ]);
  expect(statuses(tried)).toEqual(['ok', 'notAllowed', 'notAllowed', 'ok', 'ok']);

  // The other person gets it with its name and may fetch the file.
  const hers = await sync(citra, [], { want: [room] });
  expect(hers.messages.find((m) => m.id === messageId)?.media).toEqual([list]);
  expect((await open(citra, list.mediaId)).status).toBe(200);

  // Its words may be rewritten; the document and its name stay.
  const edited = await sync(budi, [{ type: 'message.edit', messageId, body: 'Harga baru' }]);
  expect(statuses(edited)).toEqual(['ok']);
  const after = await sync(citra, [], { want: [room] });
  expect(after.messages.find((m) => m.id === messageId)?.media).toEqual([list]);

  await sync(budi, [{ type: 'message.delete', messageId }]);
  expect((await open(citra, list.mediaId)).status).toBe(404);
});

test('a document is uploaded only as a PDF that begins as one, and a PDF only as a document', async () => {
  const { deviceA, budi } = await setup();
  const as = (seed: string, mime: string, type: string, head = PDF_HEAD) =>
    voiceNote(budi, deviceA, seed, { mime, type }, head);
  expect((await as('a', 'application/pdf', 'image')).status).toBe(422);
  expect((await as('b', 'image/jpeg', 'document')).status).toBe(422);
  expect((await as('c', 'application/vnd.ms-excel.sheet.macroEnabled.12', 'document')).status).toBe(
    422,
  );
  // Declared a PDF, but the file's first bytes say otherwise: refused when the upload is closed.
  const bytes = buildImage(900, 'image/jpeg', 'not-a-pdf');
  const mediaId = id();
  const auth = `Bearer ${deviceA.token}`;
  const init = {
    sizeBytes: bytes.length,
    sha256: sha256Hex(bytes),
    mime: 'application/pdf',
    type: 'document',
    metadata: {
      capturedAt: h.clock.now(),
      location: null,
      userId: budi.userId,
      deviceId: deviceA.deviceId,
    },
  };
  expect((await h.app.request(initReq(mediaId, init, auth))).status).toBe(200);
  expect((await h.app.request(chunkReq(mediaId, 0, bytes, auth))).status).toBe(200);
  expect((await h.app.request(completeReq(mediaId, auth))).status).toBe(422);
});

/** Uploads a document of a kind; the status says whether the server took what is in it. */
async function sentDocument(
  seat: Seat,
  device: { deviceId: string; token: string },
  mime: DocumentMime,
  bytes: Uint8Array,
  name: string,
): Promise<{ status: number; file: ChatAttachment }> {
  const mediaId = id();
  const auth = `Bearer ${device.token}`;
  const sha256 = sha256Hex(bytes);
  const init = {
    sizeBytes: bytes.length,
    sha256,
    mime,
    type: 'document',
    metadata: {
      capturedAt: h.clock.now(),
      location: null,
      userId: seat.userId,
      deviceId: device.deviceId,
    },
  };
  expect((await h.app.request(initReq(mediaId, init, auth))).status).toBe(200);
  expect((await h.app.request(chunkReq(mediaId, 0, bytes, auth))).status).toBe(200);
  const { status } = await h.app.request(completeReq(mediaId, auth));
  return { status, file: { kind: 'file', mediaId, sha256, mime, sizeBytes: bytes.length, name } };
}

const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
const PPTX = 'application/vnd.openxmlformats-officedocument.presentationml.presentation';

test('an Office file, a list and a note are stored only when their bytes are one, and hold no macros', async () => {
  const { deviceA, budi } = await setup();
  const as = async (mime: DocumentMime, bytes: Uint8Array) =>
    (await sentDocument(budi, deviceA, mime, bytes, 'a')).status;
  const xlsx = zipOf(OFFICE_PARTS.xlsx);
  expect(await as(XLSX, xlsx)).toBe(200);
  expect(await as(DOCX, zipOf(OFFICE_PARTS.docx))).toBe(200);
  expect(await as(PPTX, zipOf(OFFICE_PARTS.pptx))).toBe(200);
  expect(await as('application/vnd.ms-excel', oleOf(['Workbook']))).toBe(200);
  expect(await as('application/msword', oleOf(['WordDocument']))).toBe(200);
  expect(await as('text/csv', textBytes('nama;harga'))).toBe(200);
  expect(await as('text/plain', textBytes('Kunci di laci.'))).toBe(200);

  const macros = zipOf({ ...OFFICE_PARTS.xlsx, 'xl/vbaProject.bin': 'x' });
  expect(await as(XLSX, macros)).toBe(422);
  expect(await as(DOCX, xlsx)).toBe(422);
  expect(await as(XLSX, zipOf({ 'AndroidManifest.xml': 'x' }))).toBe(422);
  const macroSheet = oleOf([['Workbook', xlsBook(['sheet', 'macro'])]]);
  expect(await as('application/vnd.ms-excel', macroSheet)).toBe(422);
  expect(await as('application/msword', textBytes('MZ'))).toBe(422);
  expect(await as('text/plain', textBytes('<html><script>'))).toBe(422);
});

test('a sent Excel file is named by the server, opened only by its readers, and forwarded and found by its name', async () => {
  const { storeA, deviceA, budi, ani, citra } = await setup();
  const room = directConversationId(budi.userId, ani.userId);
  const { file } = await sentDocument(
    budi,
    deviceA,
    XLSX,
    zipOf(OFFICE_PARTS.xlsx),
    'stok\u202e.exe',
  );
  const messageId = id();
  await sync(budi, [
    { type: 'direct.open', peerId: ani.userId },
    send(room, '', messageId, [file]),
  ]);
  const hers = await sync(ani, [], { want: [room] });
  expect(hers.messages.find((one) => one.id === messageId)?.media).toEqual([
    { ...file, name: 'stok.exe.xlsx' },
  ]);
  expect((await open(ani, file.mediaId)).status).toBe(200);
  expect((await open(citra, file.mediaId)).status).toBe(404);

  // Sent on, it opens for whoever reads it there; and it is found by its name.
  const store = storeConversationId(storeA);
  const on = id();
  await sync(ani, [{ ...send(store, 'x', on), forwardOf: messageId } as Draft]);
  expect(await found(budi, { text: 'stok', conversationId: store })).toEqual(['stok.exe.xlsx']);

  // An app from before these kinds is told the name in words, and is sent no file it cannot read.
  const older = await sync(ani, [], { want: [room], level: 1 });
  expect(older.messages.find((one) => one.id === messageId)).toMatchObject({
    body: 'stok.exe.xlsx',
    media: [],
    arriving: [],
  });
  // What it was given in words is not written back as the person's own.
  const edit = (body: string): Draft => ({ type: 'message.edit', messageId, body });
  const words = async () =>
    (await sync(ani, [], { want: [room] })).messages.find((one) => one.id === messageId)?.body;
  await sync(budi, [edit('Stok baru\nstok.exe.xlsx')], { level: 1 });
  expect(await words()).toBe('Stok baru');
  await sync(budi, [edit('stok.exe.xlsx')], { level: 1 });
  expect(await words()).toBe('');
  await sync(budi, [edit('Stok baru\nstok.exe.xlsx')]);
  expect(await words()).toBe('Stok baru\nstok.exe.xlsx');
});

test('a message that calls a file something it is not is refused, or opens for nobody', async () => {
  const { deviceA, budi, citra } = await setup();
  const room = directConversationId(budi.userId, citra.userId);
  await sync(budi, [{ type: 'direct.open', peerId: citra.userId }]);
  const shot = await photo(budi, deviceA, 'foto');
  const asPdf = { ...shot, kind: 'file', mime: 'application/pdf', name: 'Nota.pdf' } as const;
  const wrong: ChatAttachment[] = [
    asPdf,
    { ...shot, sha256: 'f'.repeat(64) },
    { ...shot, sizeBytes: shot.sizeBytes + 1 },
  ];
  const answer = await sync(
    budi,
    wrong.map((item) => send(room, '', id(), [item])),
  );
  expect(statuses(answer)).toEqual(['notAllowed', 'notAllowed', 'notAllowed']);

  // The message first, and its file after it.
  const messageId = id();
  const late = id();
  await sync(budi, [send(room, '', messageId, [{ ...asPdf, mediaId: late }])]);
  await photo(budi, deviceA, 'foto', undefined, late);
  expect((await open(citra, late)).status).toBe(404);
  const seen = await sync(citra, [], { want: [room] });
  expect(seen.messages.find((one) => one.id === messageId)?.arriving).toEqual([late]);
});

test('a place goes alone in its message, to its readers only, and is gone once deleted', async () => {
  const { p, storeA, deviceA, budi, ani, citra } = await setup();
  const room = storeConversationId(storeA);
  const place = { lat: -0.8761234, lng: 131.2478, accuracyMeters: 12.4 };
  const at = (
    body: string,
    messageId = id(),
    location: ChatLocation = place,
    media: ChatAttachment[] = [],
  ) => send(room, body, messageId, media, null, [], false, location);
  const messageId = id();
  const shot = await photo(budi, deviceA, 'foto');
  expect(statuses(await sync(budi, [at('', messageId), at('', id(), place, [shot])]))).toEqual([
    'ok',
    'notAllowed',
  ]);
  const of = async (seat: Seat, level?: number) =>
    (
      await sync(seat, [], { want: [room], ...(level === undefined ? {} : { level }) })
    ).messages.find((one) => one.id === messageId);
  expect((await of(ani))?.location).toEqual(place);
  expect(await of(citra)).toBeUndefined();
  // An older app gets a link in words, which it opens as any link.
  expect(await of(ani, 1)).toMatchObject({
    body: 'https://www.google.com/maps/search/?api=1&query=-0.876123,131.247800',
    location: null,
  });

  // A place off the earth is no place: the whole call is refused as unreadable.
  for (const wrong of [
    { ...place, lat: 91 },
    { ...place, lng: -181 },
    { ...place, accuracyMeters: -1 },
  ]) {
    const res = await h.app.request('http://srv.test/v1/chat/sync', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${budi.token}`,
        'Content-Type': 'application/json',
        ...budi.headers,
      },
      body: JSON.stringify({ cursor: 0, changes: [{ ...at('', id(), wrong), changeId: id() }] }),
    });
    expect(res.status).toBe(422);
  }

  // Answered, found and sent on, it is a place there too; the place comes from the original.
  const direct = directConversationId(budi.userId, ani.userId);
  const answer = id();
  const on = id();
  await sync(ani, [
    { ...send(room, 'Saya ke sana', answer), replyTo: messageId } as Draft,
    { type: 'direct.open', peerId: budi.userId },
    { ...send(direct, 'x', on), forwardOf: messageId, location: { ...place, lat: 1 } } as Draft,
  ]);
  const after = await sync(budi, [], { want: [room, direct] });
  expect(after.messages.find((one) => one.id === answer)?.quote).toMatchObject({
    location: true,
    body: '',
  });
  expect(after.messages.find((one) => one.id === on)).toMatchObject({
    location: place,
    forwarded: true,
    body: '',
  });
  expect(await found(ani, { text: 'lokasi', conversationId: room })).toEqual([
    'https://www.google.com/maps/search/?api=1&query=-0.876123,131.247800',
  ]);

  // Deleted, it is gone for the chat; an owner looking over the chats still reads what was sent.
  await sync(budi, [{ type: 'message.delete', messageId }]);
  expect((await of(ani))?.location).toBeNull();
  expect(await found(ani, { text: 'lokasi', conversationId: room })).toEqual([]);
  const owner: Seat = {
    userId: p.ownerUserId,
    token: deviceA.token,
    headers: await asPerson(h, deviceA.token, p.ownerUserId),
  };
  const all = (await (
    await get(owner, `/all/${room}/messages?before=999999`)
  ).json()) as ChatOverseenHistoryResponse;
  expect(all.messages.find((one) => one.id === messageId)?.location).toEqual(place);
});

/** A servisan of one store and an item of the business, as the server keeps them. */
async function records(tenantId: string, storeId: string, by: string) {
  const customerId = id();
  const ticketId = id();
  const itemId = id();
  const base = { tenantId, storeId };
  await h.idb.db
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
  await h.idb.db
    .insertInto('repairTickets')
    .values({
      ...base,
      id: ticketId,
      ticketNumber: 'K7Q-0012',
      customerId,
      deviceBrand: 'Samsung',
      deviceModel: 'Galaxy A14',
      deviceColor: '',
      complaint: 'Layar retak',
      intakeNotes: '',
      checklistJson: '[]',
      peripheralsJson: '[]',
      outcome: 'received',
      location: 'in_store',
      technicianId: null,
      quoteTotal: 750_000n,
      createdAt: 1n,
      createdBy: by,
      updatedAt: 1n,
    })
    .execute();
  await h.idb.db
    .insertInto('inventoryItems')
    .values({
      id: itemId,
      tenantId,
      name: 'LCD Samsung Galaxy A12',
      archived: 0,
      nameAuto: 0,
      fieldValues: '{}',
      createdAt: 1,
      createdBy: by,
      updatedAt: 1,
      updatedBy: by,
    })
    .execute();
  return { ticketId, itemId };
}

test('a record goes as a card only from someone who may read it, and reads as its number or name', async () => {
  const { p, storeA, storeB, deviceA, budi, citra } = await setup();
  const { ticketId, itemId } = await records(p.tenantId, storeB, citra.userId);
  // Someone who works at store A with no role: they chat, and read no servisan and no Barang.
  const dediId = await seedUser(h, {
    tenantId: p.tenantId,
    name: 'Dedi',
    storeIds: [storeA],
    roleKeys: [],
  });
  const dedi: Seat = {
    userId: dediId,
    token: deviceA.token,
    headers: await asPerson(h, deviceA.token, dediId),
  };
  const room = directConversationId(budi.userId, citra.userId);
  const ticket = { kind: 'repair.ticket' as const, id: ticketId, title: 'apa saja' };
  const item = { kind: 'inventory.item' as const, id: itemId, title: '' };
  const card = (conversationId: string, messageId: string, sent: ChatSentCard, body = '') =>
    send(conversationId, body, messageId, [], sent);

  // Budi reads servisan at his own store only: store B's servisan is not his to send, and an id
  // that names nothing is refused the same way. An item belongs to every store, so he may.
  const mine = id();
  const tried = await sync(budi, [
    { type: 'direct.open', peerId: citra.userId },
    card(room, id(), ticket),
    card(room, id(), { ...ticket, id: id() }),
    card(room, mine, item),
    // A card stands alone: no photo beside it.
    send(room, '', id(), [await photo(budi, deviceA, 'foto')], item),
  ]);
  expect(statuses(tried)).toEqual(['ok', 'notAllowed', 'notAllowed', 'ok', 'notAllowed']);
  const theirs = id();
  expect(statuses(await sync(citra, [card(room, theirs, ticket, 'Tolong dicek')]))).toEqual(['ok']);
  // Who reads neither sends neither.
  const dediRoom = directConversationId(dedi.userId, citra.userId);
  const refused = await sync(dedi, [
    { type: 'direct.open', peerId: citra.userId },
    card(dediRoom, id(), item),
    card(dediRoom, id(), ticket),
  ]);
  expect(statuses(refused)).toEqual(['ok', 'notAllowed', 'notAllowed']);

  // Every reader gets the number or the name the server keeps, never what the sender wrote, and
  // nothing else of the record.
  const got = await sync(budi, [], { want: [room] });
  expect(got.messages.find((m) => m.id === theirs)?.card).toEqual({
    kind: 'repair.ticket',
    id: ticketId,
    title: 'K7Q-0012',
    storeId: storeB,
  });
  expect(got.messages.find((m) => m.id === mine)?.card).toEqual({
    kind: 'inventory.item',
    id: itemId,
    title: 'LCD Samsung Galaxy A12',
    storeId: null,
  });

  // Its words may be rewritten and the card stays; once deleted it carries none.
  expect(
    statuses(await sync(citra, [{ type: 'message.edit', messageId: theirs, body: 'Sudah dicek' }])),
  ).toEqual(['ok']);
  await sync(budi, [{ type: 'message.delete', messageId: mine }]);
  const after = await sync(citra, [], { want: [room] });
  expect(after.messages.find((m) => m.id === theirs)?.card?.title).toBe('K7Q-0012');
  expect(after.messages.find((m) => m.id === mine)?.card).toBeNull();
});

test('an owner looks over every conversation and reads what was deleted; nobody else may', async () => {
  const { p, storeA, storeB, deviceA, budi, ani, citra } = await setup();
  // Another device than the one the photo below is uploaded from, which holds its own uploads.
  const office = await seedDevice(h, { tenantId: p.tenantId, storeId: storeA });
  const owner: Seat = {
    userId: p.ownerUserId,
    token: office.token,
    headers: await asPerson(h, office.token, p.ownerUserId),
  };
  const direct = directConversationId(budi.userId, ani.userId);
  const shot = await photo(budi, deviceA, 'hidden');
  const textId = id();
  const photoId = id();
  await sync(budi, [
    { type: 'direct.open', peerId: ani.userId },
    send(direct, 'Uang kas saya pinjam 200', textId),
    send(direct, 'ini buktinya', photoId, [shot]),
    send(direct, 'besok saya ganti'),
  ]);
  h.clock.advance(60_000);
  await sync(budi, [{ type: 'message.edit', messageId: textId, body: 'Uang kas saya pinjam 500' }]);
  h.clock.advance(60_000);
  await sync(budi, [
    { type: 'message.delete', messageId: textId },
    { type: 'message.delete', messageId: photoId },
  ]);
  await sync(citra, [send(storeConversationId(storeB), 'Toko B buka')]);

  // The owner is in none of these, and still lists them all, the last written first.
  const list = (await (await get(owner, '/all')).json()) as ChatOverseeResponse;
  expect(list.conversations.map((c) => c.id)).toEqual([storeConversationId(storeB), direct]);
  expect(list.conversations[1]).toMatchObject({
    kind: 'direct',
    messages: 3,
    deleted: 2,
  });
  expect([...list.conversations[1]!.memberIds].sort()).toEqual([budi.userId, ani.userId].sort());

  const page = (await (
    await get(owner, `/all/${direct}/messages?before=99`)
  ).json()) as ChatOverseenHistoryResponse;
  const text = page.messages.find((m) => m.id === textId)!;
  // What it said when it was deleted, and what it said before the edit.
  expect(text.body).toBe('Uang kas saya pinjam 500');
  expect(text.deletedAt).not.toBeNull();
  expect(text.versions.map((v) => v.body)).toEqual(['Uang kas saya pinjam 200']);
  const held = page.messages.find((m) => m.id === photoId)!;
  expect(held.body).toBe('ini buktinya');
  expect(held.media).toEqual([shot]);
  expect(page.messages.find((m) => m.body === 'besok saya ganti')).toMatchObject({
    deletedAt: null,
    versions: [],
  });
  // The deleted photo opens for the owner alone, and never stays on the device.
  const opened = await open(owner, shot.mediaId);
  expect(opened.status).toBe(200);
  expect(opened.headers.get('Cache-Control')).toBe('no-store');
  expect((await open(citra, shot.mediaId)).status).toBe(404);

  // The people in the chat still read only the mark, and nobody without the right looks over.
  const hers = await sync(ani, [], { want: [direct] });
  expect(hers.messages.find((m) => m.id === textId)?.body).toBe('');
  expect((await get(ani, '/all')).status).toBe(403);
  expect((await get(ani, `/all/${direct}/messages?before=99`)).status).toBe(404);

  // Words find what a message says, said before an edit, and said when it was deleted.
  const seek = (seat: Seat, ask: object) =>
    h.app.request('http://srv.test/v1/chat/all/search', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${seat.token}`,
        'Content-Type': 'application/json',
        [CHAT_LEVEL_HEADER]: String(CHAT_LEVEL),
        ...seat.headers,
      },
      body: JSON.stringify(ask),
    });
  const finds = async (seat: Seat, ask: object) =>
    ((await (await seek(seat, ask)).json()) as ChatOverseenHistoryResponse).messages.map(
      (message) => message.body,
    );
  expect(await finds(owner, { text: 'pinjam' })).toEqual(['Uang kas saya pinjam 500']);
  expect(await finds(owner, { text: 'kas 200' })).toEqual(['Uang kas saya pinjam 500']);
  expect(await finds(owner, { text: 'pinjm' })).toEqual(['Uang kas saya pinjam 500']);
  expect(await finds(owner, { text: 'toko buka' })).toEqual(['Toko B buka']);
  expect(await finds(owner, { deleted: true })).toEqual([
    'ini buktinya',
    'Uang kas saya pinjam 500',
  ]);
  expect(await finds(owner, { text: 'ganti', deleted: true })).toEqual([]);
  expect(await finds(owner, { text: '?', deleted: true })).toEqual([]);
  const first = (await (
    await seek(owner, { deleted: true, limit: 1 })
  ).json()) as ChatOverseenHistoryResponse;
  expect([first.messages.length, first.hasMore]).toEqual([1, true]);
  expect(await finds(owner, { deleted: true, limit: 1, before: first.messages[0]!.seq })).toEqual([
    'Uang kas saya pinjam 500',
  ]);
  expect((await seek(owner, { text: ' ' })).status).toBe(422);
  expect((await seek(ani, { text: 'pinjam' })).status).toBe(403);

  // A store's owner reaches the chats of that store's people, not another store's.
  const ownerB = await seedUser(h, {
    tenantId: p.tenantId,
    name: 'Pemilik B',
    storeIds: [storeB],
    roleKeys: ['store_owner'],
  });
  const deviceB = await seedDevice(h, { tenantId: p.tenantId, storeId: storeB });
  const seatB: Seat = {
    userId: ownerB,
    token: deviceB.token,
    headers: await asPerson(h, deviceB.token, ownerB),
  };
  const theirs = (await (await get(seatB, '/all')).json()) as ChatOverseeResponse;
  expect(theirs.conversations.map((c) => c.id)).toEqual([storeConversationId(storeB)]);
  expect((await get(seatB, `/all/${direct}/messages?before=99`)).status).toBe(404);
  expect((await open(seatB, shot.mediaId)).status).toBe(404);
  expect(await finds(seatB, { deleted: true })).toEqual([]);
  expect(await finds(seatB, { text: 'buka' })).toEqual(['Toko B buka']);
  // Once someone of that store is in a conversation, its owner reaches it.
  await sync(citra, [
    { type: 'direct.open', peerId: budi.userId },
    send(directConversationId(citra.userId, budi.userId), 'Halo Budi'),
  ]);
  const wider = (await (await get(seatB, '/all')).json()) as ChatOverseeResponse;
  expect(wider.conversations.map((c) => c.id)).toContain(
    directConversationId(citra.userId, budi.userId),
  );
  expect(wider.conversations.map((c) => c.id)).not.toContain(direct);
});

test('an owner in a browser, with no device to upload from, sends text only', async () => {
  const { p, deviceA, budi } = await setup();
  const shot = await photo(budi, deviceA, 'web');
  const owner: Seat = {
    userId: p.ownerUserId,
    token: await seedControlSession(h, { tenantId: p.tenantId, userId: p.ownerUserId }),
    headers: {},
  };
  const direct = directConversationId(p.ownerUserId, budi.userId);
  const sent = await sync(owner, [
    { type: 'direct.open', peerId: budi.userId },
    send(direct, 'foto', id(), [shot]),
    send(direct, 'tanpa foto'),
  ]);
  expect(statuses(sent)).toEqual(['ok', 'notAllowed', 'ok']);
});

test('a customer, a sale, a bill and a Kiriman go as cards from those who may read them', async () => {
  const { p, storeA, storeB, deviceA, budi, citra } = await setup();
  const [customerId, saleId, billId, transferId] = [id(), id(), id(), id()];
  await h.idb.db
    .insertInto('repairCustomers')
    .values({
      id: customerId,
      tenantId: p.tenantId,
      storeId: storeB,
      name: 'Yance Wanggai',
      phone: null,
      createdAt: 1n,
      createdBy: citra.userId,
      updatedAt: 1n,
      updatedBy: citra.userId,
    })
    .execute();
  await h.idb.db
    .insertInto('salesSales')
    .values({
      id: saleId,
      tenantId: p.tenantId,
      storeId: storeA,
      saleNumber: 'J-A1-0007',
      customerId: null,
      categoryId: id(),
      total: 50_000n,
      pieces: 1,
      soldBy: budi.userId,
      soldAt: 1n,
    })
    .execute();
  await h.idb.db
    .insertInto('purchasingBills')
    .values({
      id: billId,
      tenantId: p.tenantId,
      storeId: storeA,
      billNumber: 'TG-A1-0003',
      supplierId: id(),
      billedOn: 1n,
      charges: 0n,
      status: 'open',
      createdBy: p.ownerUserId,
      createdAt: 1n,
      updatedBy: p.ownerUserId,
      updatedAt: 1n,
    })
    .execute();
  await h.idb.db
    .insertInto('inventoryTransfers')
    .values({
      id: transferId,
      tenantId: p.tenantId,
      storeId: storeA,
      toStoreId: storeB,
      transferNumber: 'KR-B9-4471',
      sentBy: budi.userId,
      sentAt: 1n,
    })
    .execute();
  const kasirId = await seedUser(h, {
    tenantId: p.tenantId,
    name: 'Kiki',
    storeIds: [storeA],
    roleKeys: ['cashier'],
  });
  const kasir: Seat = {
    userId: kasirId,
    token: deviceA.token,
    headers: await asPerson(h, deviceA.token, kasirId),
  };
  const owner: Seat = {
    userId: p.ownerUserId,
    token: await seedControlSession(h, { tenantId: p.tenantId, userId: p.ownerUserId }),
    headers: {},
  };
  const card = (room: string, messageId: string, kind: ChatSentCard['kind'], recordId: string) =>
    send(room, '', messageId, [], { kind, id: recordId, title: 'apa saja' });

  // A customer is a store's: its own staff send it, another store's do not. A Kiriman is read at
  // the store it left and the store it goes to.
  const room = directConversationId(budi.userId, citra.userId);
  const [customer, transfer] = [id(), id()];
  expect(
    statuses(
      await sync(budi, [
        { type: 'direct.open', peerId: citra.userId },
        card(room, id(), 'repair.customer', customerId),
        card(room, id(), 'inventory.transfer', transferId),
        // A technician reads no sale and no supplier's bill.
        card(room, id(), 'sales.sale', saleId),
        card(room, id(), 'purchasing.bill', billId),
      ]),
    ),
  ).toEqual(['ok', 'notAllowed', 'ok', 'notAllowed', 'notAllowed']);
  expect(
    statuses(
      await sync(citra, [
        card(room, customer, 'repair.customer', customerId),
        card(room, transfer, 'inventory.transfer', transferId),
      ]),
    ),
  ).toEqual(['ok', 'ok']);

  // A sale goes from the counter of its store; a bill from someone who reads bills.
  const kasirRoom = directConversationId(kasir.userId, budi.userId);
  const sale = id();
  expect(
    statuses(
      await sync(kasir, [
        { type: 'direct.open', peerId: budi.userId },
        card(kasirRoom, sale, 'sales.sale', saleId),
        card(kasirRoom, id(), 'purchasing.bill', billId),
      ]),
    ),
  ).toEqual(['ok', 'ok', 'notAllowed']);
  const ownerRoom = directConversationId(owner.userId, budi.userId);
  const bill = id();
  expect(
    statuses(
      await sync(owner, [
        { type: 'direct.open', peerId: budi.userId },
        card(ownerRoom, bill, 'purchasing.bill', billId),
      ]),
    ),
  ).toEqual(['ok', 'ok']);

  // Every reader gets the number and the store. A customer's name is not among what everyone
  // reads: the card says whose store's customer it is and no more.
  const got = await sync(budi, [], { want: [room, kasirRoom, ownerRoom] });
  const cardOf = (messageId: string) => got.messages.find((m) => m.id === messageId)?.card;
  expect(cardOf(customer)).toEqual({
    kind: 'repair.customer',
    id: customerId,
    title: '',
    storeId: storeB,
  });
  expect(cardOf(transfer)).toEqual({
    kind: 'inventory.transfer',
    id: transferId,
    title: 'KR-B9-4471',
    storeId: storeA,
  });
  expect(cardOf(sale)).toMatchObject({ title: 'J-A1-0007', storeId: storeA });
  expect(cardOf(bill)).toMatchObject({ title: 'TG-A1-0003', storeId: storeA });

  // A card is found by its number, and never by a name its readers may not read.
  // Budi and Citra each sent the Kiriman: both messages are found.
  const byNumber = (await search(budi, { text: 'kr-b9-4471' })).messages;
  expect(byNumber).toHaveLength(2);
  expect(byNumber.map((m) => m.card?.id)).toEqual([transferId, transferId]);
  expect((await search(budi, { text: 'yance' })).messages).toEqual([]);
});

async function search(seat: Seat, request: Partial<ChatSearchRequest>) {
  const res = await h.app.request('http://srv.test/v1/chat/search', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${seat.token}`,
      'Content-Type': 'application/json',
      ...seat.headers,
    },
    body: JSON.stringify(request),
  });
  expect(res.status).toBe(200);
  return (await res.json()) as ChatSearchResponse;
}

const found = async (seat: Seat, request: Partial<ChatSearchRequest>) =>
  (await search(seat, request)).messages.map((message) => message.body);

test('what one chat holds is read a page at a time, by kind, by the people in it only', async () => {
  const { deviceA, budi, ani, citra } = await setup();
  const room = directConversationId(budi.userId, ani.userId);
  const lines = [
    send(room, 'Katalog: https://sumberjaya.example/a12'),
    send(room, 'lihat tokopedia.com/xyz'),
    send(room, 'Harga Rp 85.000.Baik'),
    send(room, '', id(), [await photo(budi, deviceA, 'satu')]),
    send(room, '', id(), [await photo(budi, deviceA, 'dua')]),
  ];
  await sync(budi, [{ type: 'direct.open', peerId: ani.userId }, ...lines]);
  const links = { kinds: ['link' as const], conversationId: room };
  expect(await found(ani, links)).toEqual([
    'lihat tokopedia.com/xyz',
    'Katalog: https://sumberjaya.example/a12',
  ]);
  const first = await search(ani, { kinds: ['image', 'video'], conversationId: room, limit: 1 });
  expect(first).toMatchObject({ hasMore: true, messages: [{ media: [{ kind: 'image' }] }] });
  const next = await search(ani, {
    kinds: ['image', 'video'],
    conversationId: room,
    limit: 1,
    before: first.messages[0]!.seq,
  });
  expect(next.hasMore).toBe(false);
  expect(next.messages).toHaveLength(1);
  // Whoever is not in it finds nothing of it, whatever they name.
  expect(await found(citra, links)).toEqual([]);
  expect(await found(citra, { kinds: ['image'], conversationId: room })).toEqual([]);
});

test('a search finds every message the person may read: with a slip, by what it carries, page by page', async () => {
  const { p, storeA, storeB, deviceA, budi, ani, citra } = await setup();
  const { ticketId } = await records(p.tenantId, storeA, budi.userId);
  const room = storeConversationId(storeA);
  const withAni = directConversationId(budi.userId, ani.userId);
  const edited = id();
  const deleted = id();
  expect(
    statuses(
      await sync(budi, [
        send(room, 'LCD Samsung Galaxy A14 sudah datang'),
        send(room, 'Pak Djoko menanyakan baterai iPhone 11'),
        { type: 'direct.open', peerId: ani.userId },
        send(withAni, 'Rahasia: kode brankas diganti'),
        send(withAni, '', id(), [await photo(budi, deviceA, 'satu')]),
        send(withAni, 'Mohon didahulukan', id(), [], {
          kind: 'repair.ticket',
          id: ticketId,
          title: '',
        }),
        send(room, 'Konektor salah ketik', edited),
        send(room, 'Pesan yang akan dihapus samsung', deleted),
      ]),
    ),
  ).toEqual(['ok', 'ok', 'ok', 'ok', 'ok', 'ok', 'ok', 'ok']);
  h.clock.advance(1000);
  expect(
    statuses(
      await sync(budi, [
        { type: 'message.edit', messageId: edited, body: 'Konektor cas Oppo A5s' },
        { type: 'message.delete', messageId: deleted },
      ]),
    ),
  ).toEqual(['ok', 'ok']);

  // A slip in a word, a part of a word, and the old and new spelling of a name all find it.
  expect(await found(budi, { text: 'samsng' })).toEqual(['LCD Samsung Galaxy A14 sudah datang']);
  expect(await found(budi, { text: 'bater iphon' })).toEqual([
    'Pak Djoko menanyakan baterai iPhone 11',
  ]);
  expect(await found(budi, { text: 'joko' })).toEqual(['Pak Djoko menanyakan baterai iPhone 11']);
  // A message is found by what it says now, and a deleted one by nothing.
  expect(await found(budi, { text: 'oppo' })).toEqual(['Konektor cas Oppo A5s']);
  expect(await found(budi, { text: 'salah ketik' })).toEqual([]);
  expect(await found(budi, { text: 'dihapus' })).toEqual([]);
  // A card is found by its servisan's number, and by being a card; a photo by being a photo.
  expect(await found(budi, { text: '0012' })).toEqual(['Mohon didahulukan']);
  expect(await found(budi, { kinds: ['card'] })).toEqual(['Mohon didahulukan']);
  expect((await search(budi, { kinds: ['image'] })).messages.map((m) => m.media.length)).toEqual([
    1,
  ]);
  expect(await found(budi, { text: 'didahulukan', kinds: ['image'] })).toEqual([]);

  // Only the conversations the person is in: Ani reads the store's and her own, Citra neither.
  expect(await found(ani, { text: 'brankas' })).toEqual(['Rahasia: kode brankas diganti']);
  expect(await found(citra, { text: 'brankas' })).toEqual([]);
  expect(await found(citra, { text: 'samsung' })).toEqual([]);
  expect(await found(citra, { text: 'samsung', conversationId: room })).toEqual([]);
  expect(await found(budi, { text: 'samsung', conversationId: withAni })).toEqual([]);
  expect(storeB).not.toBe(storeA);

  // Newest first, and the older finds follow: none is left out.
  const many = Array.from({ length: 7 }, (_, n) => send(room, `Stok kabel data nomor ${n}`));
  await sync(budi, many);
  const first = await search(budi, { text: 'kabel', limit: 3 });
  expect(first.messages.map((m) => m.body)).toEqual([
    'Stok kabel data nomor 6',
    'Stok kabel data nomor 5',
    'Stok kabel data nomor 4',
  ]);
  expect(first.hasMore).toBe(true);
  const all = [...first.messages];
  let page = first;
  while (page.hasMore) {
    page = await search(budi, { text: 'kabel', limit: 3, before: all[all.length - 1]!.seq });
    all.push(...page.messages);
  }
  expect(all).toHaveLength(7);

  // Marks alone name no word: they find nothing, not the newest messages.
  expect(await search(budi, { text: '?!' })).toEqual({ messages: [], hasMore: false });

  // Nothing asked for is not a search.
  const empty = await h.app.request('http://srv.test/v1/chat/search', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${budi.token}`,
      'Content-Type': 'application/json',
      ...budi.headers,
    },
    body: JSON.stringify({ text: '  ' }),
  });
  expect(empty.status).toBe(422);
});

/** An owner's own changes to their staff, from a browser session. */
async function staffChange(
  p: Awaited<ReturnType<typeof setup>>['p'],
  path: string,
  body?: Record<string, unknown>,
): Promise<void> {
  const token = await seedControlSession(h, { tenantId: p.tenantId, userId: p.ownerUserId });
  const res = await h.app.request(`http://srv.test/v1/users/${path}`, {
    method: body === undefined ? 'POST' : 'PATCH',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  expect(res.status).toBe(200);
}

test('someone moved to a store gets its chat with nothing unread, and its people hear who came', async () => {
  const { p, storeA, storeB, budi, ani, citra } = await setup();
  const room = storeConversationId(storeA);
  await sync(budi, [send(room, 'satu')]);
  await sync(ani, [send(room, 'dua')]);
  await sync(budi, [{ type: 'read', conversationId: room, throughSeq: 1_000 }]);
  const theirs = await sync(citra);
  const colleague = await sync(budi);

  await staffChange(p, citra.userId, { storeIds: [storeA, storeB] });

  // The device that already holds a cursor is sent the store's chat it may newly read.
  const moved = await sync(citra, [], { cursor: theirs.cursor });
  const mine = moved.conversations.find((one) => one.id === room);
  expect(mine).toMatchObject({ unread: 0 });
  // What was read by everyone stays read: someone new holds back nobody's ticks.
  const seen = mine?.members.find((member) => member.userId === citra.userId)?.readSeq ?? 0;
  expect(seen).toBe(mine?.lastSeq);
  const told = await sync(budi, [], { cursor: colleague.cursor });
  expect(told.conversations.find((one) => one.id === room)?.members.map((m) => m.userId)).toContain(
    citra.userId,
  );

  // The next message is new to them, and tells them on their phone.
  await sync(budi, [send(room, 'tiga')]);
  const after = await sync(citra, [], { cursor: moved.cursor });
  expect(after.conversations.find((one) => one.id === room)?.unread).toBe(1);
});

test('someone added to a group starts there from now', async () => {
  const { budi, ani, citra } = await setup();
  const group = id();
  await sync(budi, [
    { type: 'group.create', conversationId: group, title: 'Kunci', memberIds: [ani.userId] },
    send(group, 'satu'),
    { type: 'members.add', conversationId: group, userIds: [citra.userId] },
  ]);
  const first = await sync(citra);
  expect(first.conversations.find((one) => one.id === group)?.unread).toBe(0);
  await sync(budi, [send(group, 'dua')]);
  const next = await sync(citra, [], { cursor: first.cursor });
  expect(next.conversations.find((one) => one.id === group)?.unread).toBe(1);
});

test('a deactivated admin hands the group on, and leaves its list of people', async () => {
  const { p, budi, ani, citra } = await setup();
  const group = id();
  await sync(budi, [
    {
      type: 'group.create',
      conversationId: group,
      title: 'Kunci',
      memberIds: [ani.userId, citra.userId],
    },
  ]);
  const held = await sync(ani);
  await staffChange(p, `${budi.userId}/deactivate`);
  const told = (await sync(ani, [], { cursor: held.cursor })).conversations.find(
    (one) => one.id === group,
  );
  expect(told?.members.map((member) => member.userId).sort()).toEqual(
    [ani.userId, citra.userId].sort(),
  );
  expect(told?.members.filter((member) => member.admin)).toHaveLength(1);
});

test('a change that commits while a call is being answered comes with the next call', async () => {
  const { p, storeA, budi, ani } = await setup();
  const room = storeConversationId(storeA);
  await sync(budi, [send(room, 'satu')]);
  const held = await sync(ani);
  const actor = { tenantId: p.tenantId, userId: ani.userId, deviceId: null };
  const request = { cursor: held.cursor, changes: [], want: [] };

  // Budi's message commits just before Ani's call reads how far the chat has come.
  const answer = await h.idb.forTenant(p.tenantId, (db) => {
    const between = new Proxy(db, {
      get(target, key) {
        const value: unknown = Reflect.get(target, key, target);
        if (typeof value !== 'function') return value;
        return (...args: unknown[]) => {
          if (key !== 'selectFrom' || args[0] !== 'chatFeeds') {
            return Reflect.apply(value, target, args) as unknown;
          }
          const head = target
            .selectFrom('chatFeeds')
            .select('seq')
            .where('tenantId', '=', p.tenantId);
          const late = {
            select: () => late,
            where: () => late,
            executeTakeFirst: async () => {
              await sync(budi, [send(room, 'dua')]);
              return head.executeTakeFirst();
            },
          };
          return late;
        };
      },
    });
    return syncChat(between, actor, request, h.clock.now(), CHAT_LEVEL);
  });
  const next = await sync(ani, [], { cursor: answer.cursor });
  const unread = [...answer.conversations, ...next.conversations]
    .filter((one) => one.id === room)
    .map((one) => one.unread);
  expect(unread.at(-1)).toBe(2);
});

test('text the database cannot hold refuses its own change, never the ones after it', async () => {
  const { storeA, budi } = await setup();
  const room = storeConversationId(storeA);
  const group = id();
  const res = await sync(budi, [
    send(room, 'a\u0000b'),
    { type: 'group.create', conversationId: group, title: 'Kunci', memberIds: [] },
    { type: 'group.rename', conversationId: group, title: 'Kunci \ud83d' },
    send(room, 'sesudahnya'),
  ]);
  expect(statuses(res)).toEqual(['notAllowed', 'ok', 'notAllowed', 'ok']);
});

/** The devices told of something only some may know, once what runs after a request is done. */
async function toldDevices(): Promise<(readonly string[])[]> {
  await h.deliveries.flush();
  return pokes.flatMap((scope) => (scope.deviceIds === undefined ? [] : [scope.deviceIds]));
}

/** A one-to-one chat between people of two stores, and someone of a third device outside it. */
async function pair() {
  const all = await setup();
  const outside = await seedDevice(h, { tenantId: all.p.tenantId, storeId: all.storeB });
  await asPerson(
    h,
    outside.token,
    await seedUser(h, {
      tenantId: all.p.tenantId,
      name: 'Dewi',
      storeIds: [all.storeB],
      roleKeys: ['technician'],
    }),
  );
  const chat = directConversationId(all.budi.userId, all.citra.userId);
  await sync(all.budi, [{ type: 'direct.open', peerId: all.citra.userId }]);
  pokes = [];
  return { ...all, outside, chat };
}

test('a photo that arrives after its message reaches its readers, and nobody else is told', async () => {
  const { budi, citra, deviceA, deviceB, chat } = await pair();
  const messageId = id();
  let held = 0;
  const file = await photo(budi, deviceA, 'terlambat', async (sending) => {
    const sent = await sync(budi, [send(chat, '', messageId, [sending])]);
    expect(sent.results[0]?.status).toBe('ok');
    const opened = await sync(citra, [], { want: [chat] });
    held = opened.cursor;
    expect(opened.messages[0]?.arriving).toEqual([sending.mediaId]);
    expect((await open(citra, sending.mediaId)).status).toBe(404);
  });
  expect((await toldDevices()).map((ids) => [...ids].sort())).toEqual([
    [deviceA.deviceId, deviceB.deviceId].sort(),
  ]);
  const next = await sync(citra, [], { cursor: held });
  expect(next.messages.map((message) => [message.id, message.arriving])).toEqual([[messageId, []]]);
  expect((await open(citra, file.mediaId)).status).toBe(200);
});

test('a file is known to have arrived though the server stops right after taking it', async () => {
  const { budi, citra, deviceA, chat } = await pair();
  const messageId = id();
  let held = 0;
  await photo(budi, deviceA, 'berhenti', async (sending) => {
    await sync(budi, [send(chat, '', messageId, [sending])]);
    held = (await sync(citra, [], { want: [chat] })).cursor;
    // Nothing left for after the answer is done.
    vi.spyOn(h.deliveries, 'dispatch').mockImplementation(() => undefined);
  });
  const next = await sync(citra, [], { cursor: held });
  expect(next.messages.map((message) => [message.id, message.arriving])).toEqual([[messageId, []]]);
});

test('a file its phone gave up on is said to be lost to everyone, until it arrives after all', async () => {
  const { budi, citra, deviceA, deviceB, outside, chat } = await pair();
  const messageId = id();
  const giveUp = (token: string, mediaId: string) =>
    h.app.request(`/v1/media/${mediaId}/given-up`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
    });
  const seen = async (cursor: number) => {
    const next = await sync(citra, [], { cursor });
    return next.messages.map((message) => [message.id, message.arriving, message.lost]);
  };
  let before = 0;
  const file = await photo(budi, deviceA, 'rusak', async (sending) => {
    await sync(budi, [send(chat, '', messageId, [sending])]);
    before = (await sync(citra, [], { want: [chat] })).cursor;
    pokes = [];
    // Said by another device, it is not that file.
    expect((await giveUp(outside.token, sending.mediaId)).status).toBe(200);
    expect(await seen(before)).toEqual([]);
    expect(await toldDevices()).toEqual([]);

    expect((await giveUp(deviceA.token, sending.mediaId)).status).toBe(200);
    expect(await seen(before)).toEqual([[messageId, [sending.mediaId], [sending.mediaId]]]);
    expect((await toldDevices()).map((ids) => [...ids].sort())).toEqual([
      [deviceA.deviceId, deviceB.deviceId].sort(),
    ]);
    // Said again, it is no news.
    const known = (await sync(citra, [])).cursor;
    await giveUp(deviceA.token, sending.mediaId);
    expect(await seen(known)).toEqual([]);
  });
  expect(await seen(before)).toEqual([[messageId, [], []]]);

  // Given up before the message naming it was taken in: said from the start.
  const early = id();
  await giveUp(deviceA.token, early);
  const later = id();
  await sync(budi, [send(chat, '', later, [{ ...file, mediaId: early }])]);
  expect((await seen(before)).at(-1)).toEqual([later, [early], [early]]);
});

test('reads are told together a moment later, to the people of that chat only', async () => {
  const { budi, citra, deviceA, deviceB, chat } = await pair();
  await sync(budi, [send(chat, 'satu'), send(chat, 'dua')]);
  const opened = await sync(citra, [], { want: [chat] });
  const [first, second] = opened.messages.map((message) => message.seq).sort((a, b) => a - b);
  await sync(citra, [{ type: 'read', conversationId: chat, throughSeq: first! }]);
  await sync(citra, [{ type: 'read', conversationId: chat, throughSeq: second! }]);
  const waiting = timers.filter((timer) => timer.delayMs === READ_WAKE_MS);
  expect(waiting).toHaveLength(1);
  expect(await toldDevices()).toEqual([]);
  waiting[0]?.fn();
  // The device that read it is not told of its own reading.
  expect(await toldDevices()).toEqual([[deviceA.deviceId]]);
  // Someone who read on two devices: each hears of the other's.
  timers = [];
  await sync(budi, [send(chat, 'tiga')]);
  const later = await sync(citra, [], { want: [chat] });
  const throughSeq = Math.max(...later.messages.map((message) => message.seq));
  await sync(citra, [{ type: 'read', conversationId: chat, throughSeq }]);
  await sync(budi, [{ type: 'read', conversationId: chat, throughSeq }]);
  timers.find((timer) => timer.delayMs === READ_WAKE_MS)?.fn();
  expect([...((await toldDevices())[1] ?? [])].sort()).toEqual(
    [deviceA.deviceId, deviceB.deviceId].sort(),
  );
});

test('an answer carries the start of what it answers, as that stands now', async () => {
  const { budi, citra, chat } = await pair();
  const original = id();
  const answer = id();
  const words = `LCD ${'panjang '.repeat(60)}`;
  await sync(budi, [send(chat, words, original)]);
  await sync(citra, [{ ...send(chat, 'Ada.', answer), replyTo: original } as Draft]);
  const quoteOf = async (cursor: number, want: string[] = []) => {
    const got = await sync(citra, [], { cursor, want });
    return {
      cursor: got.cursor,
      quote: got.messages.find((message) => message.id === answer)?.quote,
    };
  };
  const first = await quoteOf(0, [chat]);
  expect(first.quote).toMatchObject({ id: original, authorId: budi.userId, deleted: false });
  expect(first.quote?.body).toBe(words.slice(0, 200));
  // The answer comes again once what it answers changed, and says nothing of a deleted one.
  await sync(budi, [{ type: 'message.edit', messageId: original, body: 'LCD iPhone 11' }]);
  const edited = await quoteOf(first.cursor);
  expect(edited.quote?.body).toBe('LCD iPhone 11');
  await sync(budi, [{ type: 'message.delete', messageId: original }]);
  const deleted = await quoteOf(edited.cursor);
  expect(deleted.quote).toMatchObject({ body: '', deleted: true });
});

test('nothing more goes into a one-to-one chat with a closed account, and its history stays', async () => {
  const { p, budi, citra, chat } = await pair();
  await sync(budi, [send(chat, 'Halo')]);
  const held = await sync(budi, [], { want: [chat] });
  await staffChange(p, `${citra.userId}/deactivate`);
  const told = await sync(budi, [], { cursor: held.cursor });
  expect(
    told.conversations
      .find((one) => one.id === chat)
      ?.members.find((member) => member.userId === citra.userId)?.active,
  ).toBe(false);
  expect(statuses(await sync(budi, [send(chat, 'Masih di sana?')]))).toEqual(['unknownPerson']);
  const again = await sync(budi, [], { want: [chat] });
  expect(again.messages.map((message) => message.body)).toEqual(['Halo']);
});

test('a phone clock that cannot be right does not date a message', async () => {
  const { storeA, budi, ani } = await setup();
  const room = storeConversationId(storeA);
  const now = h.clock.now();
  const hour = 60 * 60 * 1000;
  const at = (body: string, sentAt: number) => ({ ...send(room, body), sentAt }) as Draft;
  await sync(budi, [at('1970', 1_000), at('kemarin', now - 20 * hour), at('besok', now + hour)]);
  const got = await sync(ani, [], { want: [room] });
  const times = new Map(got.messages.map((m) => [m.body, [m.sentAt, m.receivedAt]]));
  expect(times.get('1970')).toEqual([now, now]);
  expect(times.get('kemarin')).toEqual([now - 20 * hour, now]);
  expect(times.get('besok')).toEqual([now, now]);
});

const sendOn = (conversationId: string, forwardOf: string, messageId = id()): Draft => ({
  ...(send(conversationId, 'bukan ini', messageId) as Extract<Draft, { type: 'message.send' }>),
  forwardOf,
});

test('a message is sent on with its own words and photo, and the new readers can open the photo', async () => {
  const { storeA, deviceA, budi, ani, citra } = await setup();
  const room = storeConversationId(storeA);
  const other = directConversationId(ani.userId, citra.userId);
  const file = await photo(budi, deviceA, 'diteruskan');
  const original = id();
  await sync(budi, [send(room, 'Kondisi saat diterima', original, [file])]);
  expect((await open(citra, file.mediaId)).status).not.toBe(200);

  const change = sendOn(other, original);
  // Sent twice, as after an answer lost on the way, it is one message.
  expect(
    statuses(await sync(ani, [{ type: 'direct.open', peerId: citra.userId }, change, change])),
  ).toEqual(['ok', 'ok', 'ok']);
  const hers = await sync(citra, [], { want: [other] });
  expect(hers.messages).toMatchObject([
    {
      authorId: ani.userId,
      body: 'Kondisi saat diterima',
      forwarded: true,
      media: [{ mediaId: file.mediaId }],
      arriving: [],
      replyTo: null,
    },
  ]);
  expect((await open(citra, file.mediaId)).status).toBe(200);

  // What it says is its first author's: whoever sent it on does not rewrite it.
  const sentOn = hers.messages[0]!.id;
  expect(
    statuses(await sync(ani, [{ type: 'message.edit', messageId: sentOn, body: 'Bukan itu' }])),
  ).toEqual(['notAllowed']);

  // The original goes; what was sent on stays, photo and all.
  await sync(budi, [{ type: 'message.delete', messageId: original }]);
  expect((await sync(citra, [], { want: [other] })).messages[0]?.body).toBe(
    'Kondisi saat diterima',
  );
  expect((await open(citra, file.mediaId)).status).toBe(200);
  expect(statuses(await sync(ani, [sendOn(other, original)]))).toEqual(['deleted']);
});

test('only someone who may read the original and write in the other chat sends it on', async () => {
  const { p, storeA, storeB, budi, ani, citra } = await setup();
  const room = storeConversationId(storeA);
  const original = id();
  await sync(budi, [send(room, 'Harga modal 310 ribu', original)]);
  const hers = storeConversationId(storeB);
  // Someone at another store, who knows its id, learns nothing of it.
  const tried = await sync(citra, [sendOn(hers, original)], { want: [hers] });
  expect(statuses(tried)).toEqual(['notFound']);
  expect(JSON.stringify(tried)).not.toContain('310 ribu');
  // A reader does not write where they are not.
  expect(statuses(await sync(ani, [sendOn(hers, original)]))).toEqual(['notMember']);

  // Out of the group, its messages are not theirs to send on any more.
  const group = id();
  const said = id();
  await sync(budi, [
    { type: 'group.create', conversationId: group, title: 'Teknisi', memberIds: [ani.userId] },
    send(group, 'rahasia grup', said),
  ]);
  await sync(budi, [{ type: 'members.remove', conversationId: group, userId: ani.userId }]);
  expect(statuses(await sync(ani, [sendOn(room, said)]))).toEqual(['notFound']);

  // Nor does anyone of another business reach it.
  const q = await provision(h, {
    tenantName: 'U',
    storeNames: ['C'],
    ownerName: 'P',
    ownerLogin: `p-${Math.random()}`,
  });
  expect(q.tenantId).not.toBe(p.tenantId);
  const storeC = q.storeIds[0]!;
  const device = await seedDevice(h, { tenantId: q.tenantId, storeId: storeC });
  const userId = await seedUser(h, {
    tenantId: q.tenantId,
    name: 'Eko',
    storeIds: [storeC],
    roleKeys: ['technician'],
  });
  const eko: Seat = {
    userId,
    token: device.token,
    headers: await asPerson(h, device.token, userId),
  };
  expect(statuses(await sync(eko, [sendOn(storeConversationId(storeC), original)]))).toEqual([
    'notFound',
  ]);
  expect(
    statuses(await sync(eko, [{ type: 'message.pin', messageId: original, pinned: true }])),
  ).toEqual(['notFound']);

  // It carries nothing the original does not: no answer, names or confirming.
  const more = sendOn(room, original) as Extract<Draft, { type: 'message.send' }>;
  expect(statuses(await sync(ani, [{ ...more, mentions: [budi.userId] }]))).toEqual(['notAllowed']);
});

test('a chat keeps three pinned messages, anyone in it pins, and a deleted one goes', async () => {
  const { storeA, budi, ani, citra } = await setup();
  const room = storeConversationId(storeA);
  const lines = [id(), id(), id(), id()];
  await sync(
    budi,
    lines.map((messageId, n) => send(room, `baris ${String(n)}`, messageId)),
  );
  const pin = (messageId: string, pinned = true): Draft => ({
    type: 'message.pin',
    messageId,
    pinned,
  });
  const pins = async (seat = budi) =>
    (await sync(seat, [], { want: [room] })).conversations
      .find((one) => one.id === room)
      ?.pins.map((one) => one.message.body);
  expect(statuses(await sync(ani, [pin(lines[0]!), pin(lines[0]!), pin(lines[1]!)]))).toEqual([
    'ok',
    'ok',
    'ok',
  ]);
  await sync(budi, [pin(lines[2]!)]);
  expect(await pins(ani)).toEqual(['baris 2', 'baris 1', 'baris 0']);
  await sync(budi, [pin(lines[3]!)]);
  expect(await pins()).toEqual(['baris 3', 'baris 2', 'baris 1']);
  await sync(budi, [{ type: 'message.delete', messageId: lines[3]! }]);
  await sync(ani, [pin(lines[2]!, false)]);
  expect(await pins()).toEqual(['baris 1']);

  // The chat says who pinned, once for each; an app that cannot read that line is not sent it.
  const notes = (res: ChatSyncResponse) =>
    res.messages.filter((one) => one.event?.event === 'pinned').length;
  expect(notes(await sync(budi, [], { want: [room] }))).toBe(4);
  await sync(ani, [
    { type: 'message.react', messageId: lines[0]!, emoji: '🔥' },
    { type: 'message.react', messageId: lines[1]!, emoji: '👍' },
  ]);
  const older = await sync(budi, [], { want: [room], level: 0 });
  expect(notes(older)).toBe(0);
  expect(older.messages.flatMap((one) => one.reactions.map(({ emoji }) => emoji))).toEqual(['👍']);

  // Someone not in it, a line the app wrote and a deleted message are refused.
  expect(statuses(await sync(citra, [pin(lines[0]!)]))).toEqual(['notMember']);
  const note = (await sync(budi, [], { want: [room] })).messages.find((one) => one.event !== null);
  expect(statuses(await sync(budi, [pin(note!.id), pin(lines[3]!)]))).toEqual([
    'notAllowed',
    'deleted',
  ]);
});

test('a chat marked unread stays so on every device until it is opened, and moves no ticks', async () => {
  const { storeA, budi, ani, citra } = await setup();
  const room = storeConversationId(storeA);
  await sync(budi, [send(room, 'satu')]);
  const seen = await sync(ani, [], { want: [room] });
  const last = Math.max(...seen.messages.map((one) => one.seq));
  const mark = (marked: boolean): Draft => ({ type: 'unread', conversationId: room, marked });
  const read: Draft = { type: 'read', conversationId: room, throughSeq: last };
  await sync(ani, [read, mark(true)]);
  const of = async (seat: Seat) =>
    (await sync(seat, [], { want: [room] })).conversations.find((one) => one.id === room);
  expect(await of(ani)).toMatchObject({ marked: true, unread: 0 });
  const his = await of(budi);
  expect(his?.marked).toBe(false);
  expect(his?.members.find((one) => one.userId === ani.userId)?.readSeq).toBe(last);
  // Opening it, though nothing in it is new, takes the mark away; so does taking it back.
  await sync(ani, [read]);
  expect(await of(ani)).toMatchObject({ marked: false });
  await sync(ani, [mark(true), mark(false)]);
  expect(await of(ani)).toMatchObject({ marked: false });
  await sync(ani, [mark(true), send(room, 'dua')]);
  expect(await of(ani)).toMatchObject({ marked: false });
  expect(statuses(await sync(citra, [mark(true)]))).toEqual(['notMember']);
});

test('people added to a group see it unread, and are not among those who had yet to read', async () => {
  const { budi, ani, citra } = await setup();
  const room = id();
  await sync(budi, [
    { type: 'group.create', conversationId: room, title: 'Teknisi', memberIds: [ani.userId] },
    send(room, 'sebelum Citra'),
    { type: 'members.add', conversationId: room, userIds: [citra.userId] },
  ]);
  const of = async (seat: Seat) => {
    const res = await sync(seat, [], { want: [room] });
    return {
      conversation: res.conversations.find((one) => one.id === room),
      message: res.messages.find((one) => one.event === null),
    };
  };
  expect((await of(budi)).conversation?.marked).toBe(false);
  expect((await of(ani)).conversation?.marked).toBe(true);
  const { conversation, message } = await of(citra);
  expect(conversation).toMatchObject({ marked: true, unread: 0 });
  const start = (seat: Seat) =>
    conversation?.members.find((one) => one.userId === seat.userId)?.startSeq ?? -1;
  expect(start(citra)).toBeGreaterThanOrEqual(message!.seq);
  expect(start(ani)).toBeLessThan(message!.seq);
});

const tell = (seat: Seat, path: string, body: unknown) =>
  h.app.request(`http://srv.test/v1/chat${path}`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${seat.token}`,
      'Content-Type': 'application/json',
      ...seat.headers,
    },
    body: JSON.stringify(body),
  });
const there = async (seat: Seat, conversationId: string | null, known: string | null = null) => {
  const res = await tell(seat, '/presence', { conversationId, known });
  expect(res.status).toBe(200);
  return (await res.json()) as ChatPresence;
};
/** Runs the waits of this length that were set, as their time comes. */
const due = (delayMs: number): void => {
  const now = timers.filter((timer) => timer.delayMs === delayMs);
  timers = timers.filter((timer) => timer.delayMs !== delayMs);
  for (const timer of now) timer.fn();
};
const held = (count: number) =>
  vi.waitFor(() =>
    expect(timers.filter((timer) => timer.delayMs === CHAT_PRESENCE_HOLD_MS)).toHaveLength(count),
  );

test('typing reaches who has the chat open, ends by itself, and is told to nobody else', async () => {
  const { storeA, budi, ani, citra } = await setup();
  const room = storeConversationId(storeA);
  await sync(budi, [send(room, 'halo')]);
  const quiet = await there(ani, room);
  expect(quiet).toMatchObject({ typing: [], peer: null });

  const pokesBefore = pokes.length;
  const waiting = there(ani, room, quiet.mark);
  await held(1);
  expect((await tell(budi, '/typing', { conversationId: room, typing: true })).status).toBe(200);
  const typing = await waiting;
  expect(typing.typing).toEqual([budi.userId]);
  // One's own typing is no news to oneself.
  expect((await there(budi, room)).typing).toEqual([]);

  // Nothing more is heard from him: it ends.
  timers = timers.filter((timer) => timer.delayMs !== CHAT_PRESENCE_HOLD_MS);
  const ended = there(ani, room, typing.mark);
  await held(1);
  due(CHAT_TYPING_MS);
  expect((await ended).typing).toEqual([]);

  // Sending ends it at once.
  await tell(budi, '/typing', { conversationId: room, typing: true });
  expect((await there(ani, room)).typing).toEqual([budi.userId]);
  await sync(budi, [send(room, 'LCD ada')]);
  expect((await there(ani, room)).typing).toEqual([]);

  // No device was woken by any of it but for the message.
  expect(pushes.allSent).toEqual([]);
  expect(pokes.length - pokesBefore).toBe(1);
  // Someone not in the chat neither types there nor asks who does.
  expect((await tell(citra, '/typing', { conversationId: room, typing: true })).status).toBe(404);
  expect((await tell(citra, '/presence', { conversationId: room })).status).toBe(404);
  expect((await there(ani, room)).typing).toEqual([]);
});

test("the list hears who types in the person's own conversations, and in no other", async () => {
  const { storeA, budi, ani, citra } = await setup();
  const store = storeConversationId(storeA);
  const group = id();
  await sync(budi, [
    { type: 'group.create', conversationId: group, title: 'Teknisi', memberIds: [ani.userId] },
  ]);
  const quiet = await there(ani, null);
  expect(quiet).toMatchObject({ typing: [], peer: null, rooms: [] });
  expect((await there(citra, null)).rooms).toEqual([]);

  // Held until someone types in any of them.
  const waiting = there(ani, null, quiet.mark);
  await held(1);
  await tell(budi, '/typing', { conversationId: group, typing: true });
  const heard = await waiting;
  expect(heard.rooms).toEqual([{ conversationId: group, typing: [budi.userId] }]);
  await tell(budi, '/typing', { conversationId: store, typing: true });
  expect((await there(ani, null, heard.mark)).rooms).toHaveLength(2);
  // Not to the one who types, nor to someone in neither.
  expect((await there(budi, null)).rooms).toEqual([]);
  expect((await there(citra, null)).rooms).toEqual([]);

  // Out of the group, its typing is no longer told.
  await sync(budi, [{ type: 'members.remove', conversationId: group, userId: ani.userId }]);
  await tell(budi, '/typing', { conversationId: group, typing: true });
  expect((await there(ani, null)).rooms.map((one) => one.conversationId)).toEqual([store]);
});

test('a question held while the person is taken out of the group is answered with nothing', async () => {
  const { budi, ani } = await setup();
  const room = id();
  await sync(budi, [
    { type: 'group.create', conversationId: room, title: 'Teknisi', memberIds: [ani.userId] },
  ]);
  const { mark } = await there(ani, room);
  const waiting = tell(ani, '/presence', { conversationId: room, known: mark });
  await held(1);
  await sync(budi, [{ type: 'members.remove', conversationId: room, userId: ani.userId }]);
  await tell(budi, '/typing', { conversationId: room, typing: true });
  expect((await waiting).status).toBe(404);
});

test('a question held while the person is no longer let in is answered with a refusal', async () => {
  const { storeA, deviceA, budi, ani } = await setup();
  const room = storeConversationId(storeA);
  await sync(budi, [send(room, 'halo')]);
  const { mark } = await there(ani, room);
  const waiting = tell(ani, '/presence', { conversationId: room, known: mark });
  await held(1);
  await h.idb.db
    .updateTable('devices')
    .set({ status: 'revoked', revokedAt: BigInt(h.clock.now()) })
    .where('id', '=', deviceA.deviceId)
    .execute();
  due(CHAT_PRESENCE_HOLD_MS);
  expect((await waiting).status).toBe(401);
});

test('someone deactivated is told nothing of who is there, and is not there themselves', async () => {
  const { storeA, budi, ani } = await setup();
  const room = storeConversationId(storeA);
  const direct = directConversationId(budi.userId, ani.userId);
  await sync(budi, [send(room, 'halo'), { type: 'direct.open', peerId: ani.userId }]);
  await h.idb.db
    .updateTable('users')
    .set({ status: 'deactivated' })
    .where('id', '=', ani.userId)
    .execute();
  await tell(budi, '/typing', { conversationId: room, typing: true });
  for (const conversationId of [room, direct]) {
    expect((await tell(ani, '/presence', { conversationId })).status).not.toBe(200);
  }
  const list = await tell(ani, '/presence', { conversationId: null });
  if (list.status === 200) expect(((await list.json()) as ChatPresence).rooms).toEqual([]);
  await tell(ani, '/active', { active: true });
  expect(
    await h.idb.db
      .selectFrom('chatPresence')
      .select('userId')
      .where('userId', '=', ani.userId)
      .execute(),
  ).toEqual([]);
});

test('leaving one device leaves the person online on the other', async () => {
  const { p, budi, ani } = await setup();
  const room = directConversationId(budi.userId, ani.userId);
  await sync(budi, [{ type: 'direct.open', peerId: ani.userId }]);
  const browser: Seat = {
    userId: ani.userId,
    token: await seedControlSession(h, { tenantId: p.tenantId, userId: ani.userId }),
    headers: {},
  };
  await tell(ani, '/active', { active: true });
  expect((await tell(browser, '/active', { active: true })).status).toBe(200);
  await tell(ani, '/active', { active: false });
  expect((await there(budi, room)).peer?.online).toBe(true);
  await tell(browser, '/active', { active: false });
  expect((await there(budi, room)).peer?.online).toBe(false);
});

test('an app that says it is open again and again wakes nobody for it', async () => {
  const { budi, ani } = await setup();
  const room = directConversationId(budi.userId, ani.userId);
  await sync(budi, [{ type: 'direct.open', peerId: ani.userId }]);
  await tell(ani, '/active', { active: true });
  const { mark } = await there(budi, room);
  let answered = false;
  const waiting = there(budi, room, mark).then((one) => {
    answered = true;
    return one;
  });
  await held(1);
  for (let n = 0; n < 30; n += 1) await tell(ani, '/active', { active: true });
  expect(answered).toBe(false);
  // More than a few in one minute are not heard at all.
  await tell(ani, '/active', { active: false });
  expect(answered).toBe(false);
  due(CHAT_PRESENCE_HOLD_MS);
  expect((await waiting).mark).toBe(mark);
});

test('the other person of a one-to-one chat is online while they use the app, then was', async () => {
  const { budi, citra, ani } = await setup();
  const room = directConversationId(budi.userId, citra.userId);
  await sync(budi, [{ type: 'direct.open', peerId: citra.userId }, send(room, 'Bu?')]);
  // Never seen: nothing is said. Syncing alone does not count as being there.
  await sync(citra);
  const unknown = await there(budi, room);
  expect(unknown.peer).toBeNull();

  const waiting = there(budi, room, unknown.mark);
  await held(1);
  const seenAt = h.clock.now();
  await tell(citra, '/active', { active: true });
  expect((await waiting).peer).toEqual({ online: true, seenAt });
  // Renewed while she stays, and away at once when she leaves.
  h.clock.advance(CHAT_ACTIVE_EVERY_MS);
  await tell(citra, '/active', { active: true });
  const here = await there(budi, room);
  expect(here.peer?.online).toBe(true);
  const leaving = there(budi, room, here.mark);
  await held(1 + timers.filter((timer) => timer.delayMs === CHAT_PRESENCE_HOLD_MS).length);
  h.clock.advance(5_000);
  await tell(citra, '/active', { active: false });
  expect((await leaving).peer).toEqual({ online: false, seenAt: h.clock.now() });
  // An app that went away without a word is not online for long.
  await tell(citra, '/active', { active: true });
  h.clock.advance(CHAT_ONLINE_MS);
  expect((await there(budi, room)).peer?.online).toBe(false);

  // Said of nobody in a store's or a group's chat, nor to anyone else.
  expect((await tell(ani, '/presence', { conversationId: room })).status).toBe(404);
});

test('a pin taken off by mistake goes back to its place, and the chat says nothing', async () => {
  const { storeA, budi, ani } = await setup();
  const room = storeConversationId(storeA);
  const lines = [id(), id(), id(), id()];
  await sync(
    budi,
    lines.map((messageId, n) => send(room, `baris ${String(n)}`, messageId)),
  );
  const pin = (n: number, pinned = true, undo?: boolean): Draft => ({
    type: 'message.pin',
    messageId: lines[n]!,
    pinned,
    undo,
  });
  const seen = async () => {
    const res = await sync(budi, [], { want: [room] });
    return {
      pins: res.conversations.find((one) => one.id === room)?.pins.map((one) => one.message.body),
      notes: res.messages.filter((one) => one.event?.event === 'pinned').length,
    };
  };
  await sync(budi, [pin(0), pin(1), pin(2)]);
  await sync(ani, [pin(0, false)]);
  await sync(ani, [pin(1, false)]);
  expect(statuses(await sync(ani, [pin(1, true, true), pin(0, true, true)]))).toEqual(['ok', 'ok']);
  expect(await seen()).toEqual({ pins: ['baris 2', 'baris 1', 'baris 0'], notes: 3 });
  // The next one pinned takes the place of the oldest, not of the one put back.
  await sync(ani, [pin(3)]);
  expect(await seen()).toEqual({ pins: ['baris 3', 'baris 2', 'baris 1'], notes: 4 });
  // Three newer ones stand by now: nothing is pushed out for it. One never pinned stays so.
  await sync(ani, [pin(0, true, true)]);
  expect(await seen()).toEqual({ pins: ['baris 3', 'baris 2', 'baris 1'], notes: 4 });

  // Only the person who took it off puts it back quietly, and only soon after.
  await sync(ani, [pin(2, false)]);
  await sync(budi, [pin(2, true, true)]);
  expect(await seen()).toEqual({ pins: ['baris 2', 'baris 3', 'baris 1'], notes: 5 });
  await sync(ani, [pin(3, false)]);
  h.clock.advance(6 * 60_000);
  await sync(ani, [pin(3, true, true)]);
  expect(await seen()).toEqual({ pins: ['baris 3', 'baris 2', 'baris 1'], notes: 6 });
});

test('a chat read offline before it was marked unread elsewhere stays marked', async () => {
  const { storeA, budi, ani } = await setup();
  const room = storeConversationId(storeA);
  await sync(budi, [send(room, 'satu')]);
  const of = async () =>
    (await sync(ani, [], { want: [room] })).conversations.find((one) => one.id === room)!;
  const throughSeq = (await of()).lastSeq;
  const read = (mark?: number | null): Draft => ({
    type: 'read',
    conversationId: room,
    throughSeq,
    mark,
  });
  const unread: Draft = { type: 'unread', conversationId: room, marked: true };
  await sync(ani, [unread]);
  // Opened offline on a device that knew of no mark.
  await sync(ani, [read(null)]);
  expect(await of()).toMatchObject({ marked: true, unread: 0 });
  // Opened offline while an earlier mark stood, which another device has since replaced.
  const first = (await of()).markedAt!;
  await sync(ani, [read(first)]);
  expect(await of()).toMatchObject({ marked: false, markedAt: null });
  h.clock.advance(1_000);
  await sync(ani, [unread]);
  await sync(ani, [read(first)]);
  const second = await of();
  expect(second.marked).toBe(true);
  // Opened where the mark is seen, and by an app that does not say which it saw.
  await sync(ani, [read(second.markedAt)]);
  expect((await of()).marked).toBe(false);
  await sync(ani, [unread, read()]);
  expect((await of()).marked).toBe(false);
});

test('an app that cannot read the line about a pin still gets whole pages', async () => {
  const { storeA, budi } = await setup();
  const room = storeConversationId(storeA);
  const lines = Array.from({ length: 40 }, () => id());
  await sync(
    budi,
    lines.map((messageId, n) => send(room, `baris ${String(n)}`, messageId)),
  );
  await sync(
    budi,
    lines.slice(0, 10).map((messageId) => ({ type: 'message.pin', messageId, pinned: true })),
  );
  // The device takes a short first page for the whole chat.
  const opening = await sync(budi, [], { want: [room], level: 0 });
  expect(opening.messages).toHaveLength(CHAT_OPENING_PAGE);
  expect(opening.messages.every((one) => one.event === null)).toBe(true);
  const older = (await (
    await get(budi, `/conversations/${room}/messages?before=999999&limit=5`)
  ).json()) as { messages: unknown[]; hasMore: boolean };
  expect(older).toMatchObject({ hasMore: true });
  expect(older.messages).toHaveLength(5);
});

test('locking a shared device tells the others at once that the person left', async () => {
  const { budi, ani, deviceA } = await setup();
  const room = directConversationId(budi.userId, ani.userId);
  await sync(budi, [{ type: 'direct.open', peerId: ani.userId }]);
  const end = (headers: Record<string, string>) =>
    h.app.request('http://srv.test/v1/sync/person-session', {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${ani.token}`, ...headers },
    });
  await tell(ani, '/active', { active: true });
  const here = await there(budi, room);
  expect(here.peer?.online).toBe(true);
  // An owner's PIN for one decision ends without anyone leaving, and so does an earlier sign-in.
  await end(await asDecider(h, deviceA.token, ani.userId));
  await end(await asPerson(h, deviceA.token, ani.userId));
  expect((await there(budi, room)).peer?.online).toBe(true);

  const waiting = there(budi, room, here.mark);
  await held(1);
  expect((await end(ani.headers)).status).toBe(204);
  expect((await waiting).peer).toEqual({ online: false, seenAt: h.clock.now() });
});

test('someone coming or going does not end the wait of the list for who types', async () => {
  const { budi, ani } = await setup();
  const room = directConversationId(budi.userId, ani.userId);
  await sync(budi, [{ type: 'direct.open', peerId: ani.userId }]);
  const { mark } = await there(budi, null);
  let answered = false;
  const waiting = there(budi, null, mark).then((one) => {
    answered = true;
    return one;
  });
  await held(1);
  await tell(ani, '/active', { active: true });
  // It asks again and waits on.
  await held(2);
  expect(answered).toBe(false);
  await tell(ani, '/typing', { conversationId: room, typing: true });
  expect((await waiting).rooms).toEqual([{ conversationId: room, typing: [ani.userId] }]);
});

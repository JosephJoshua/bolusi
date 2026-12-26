// What a person keeps for themselves in chat (product-scope.md, "Internal chat") over real Postgres
// and the real routes: chats at the top of their list, starred messages, and where a day begins.
import { afterEach, beforeEach, expect, test } from 'vitest';

import {
  CHAT_LEVEL,
  CHAT_LEVEL_HEADER,
  CHAT_TOPS_MAX,
  directConversationId,
  storeConversationId,
  storeDayOf,
  type ChatChange,
  type ChatDayResponse,
  type ChatHistoryResponse,
  type ChatSearchAsk,
  type ChatSearchResponse,
  type ChatSyncResponse,
} from '@bolusi/schemas';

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

const DAY = 86_400_000;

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
  const seat = async (name: string, storeId: string): Promise<Seat> => {
    const device = await seedDevice(h, { tenantId: p.tenantId, storeId });
    const userId = await seedUser(h, {
      tenantId: p.tenantId,
      name,
      storeIds: [storeId],
      roleKeys: ['technician'],
    });
    return {
      userId,
      token: device.token,
      headers: {
        Authorization: `Bearer ${device.token}`,
        ...(await asPerson(h, device.token, userId)),
      },
    };
  };
  return {
    room: storeConversationId(storeA),
    budi: await seat('Budi', storeA),
    ani: await seat('Ani', storeA),
    citra: await seat('Citra', storeB),
  };
}

const id = () => uuidv7(h.clock.now());

type Draft = ChatChange extends infer C
  ? C extends ChatChange
    ? Omit<C, 'changeId'>
    : never
  : never;

function call(seat: Seat, path: string, body?: unknown) {
  return h.app.request(`http://srv.test/v1/chat${path}`, {
    method: body === undefined ? 'GET' : 'POST',
    headers: {
      'Content-Type': 'application/json',
      [CHAT_LEVEL_HEADER]: String(CHAT_LEVEL),
      ...seat.headers,
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
}

async function sync(
  seat: Seat,
  changes: readonly Draft[] = [],
  more: { cursor?: number; want?: string[] } = {},
): Promise<ChatSyncResponse> {
  const res = await call(seat, '/sync', {
    cursor: more.cursor ?? 0,
    want: more.want ?? [],
    changes: changes.map((change) => ({ ...change, changeId: id() })),
  });
  expect(res.status).toBe(200);
  return (await res.json()) as ChatSyncResponse;
}

const said = (conversationId: string, body: string, messageId = id()): Draft => ({
  type: 'message.send',
  messageId,
  conversationId,
  body,
  media: [],
  card: null,
  location: null,
  replyTo: null,
  mentions: [],
  announcement: false,
  forwardOf: null,
  sentAt: h.clock.now(),
});

const statuses = (res: ChatSyncResponse) => res.results.map((r) => r.reason ?? r.status);
const top = (conversationId: string, on: boolean): Draft => ({
  type: 'top',
  conversationId,
  top: on,
});
const star = (messageId: string, starred: boolean): Draft => ({
  type: 'message.star',
  messageId,
  starred,
});
const topsOf = (res: ChatSyncResponse) =>
  res.conversations.filter((one) => one.top === true).map((one) => one.id);

async function starred(
  seat: Seat,
  ask: ChatSearchAsk = { starred: true },
): Promise<ChatSearchResponse> {
  const res = await call(seat, '/search', ask);
  expect(res.status).toBe(200);
  return (await res.json()) as ChatSearchResponse;
}

async function group(seat: Seat, title: string, memberIds: string[]): Promise<string> {
  const conversationId = id();
  await sync(seat, [{ type: 'group.create', conversationId, title, memberIds }]);
  return conversationId;
}

test('a person keeps at most three chats at the top, for themselves alone', async () => {
  const { room, budi, ani } = await setup();
  const groups = [
    await group(budi, 'Satu', [ani.userId]),
    await group(budi, 'Dua', [ani.userId]),
    await group(budi, 'Tiga', [ani.userId]),
  ];
  const all = [room, ...groups];
  const before = await sync(budi);
  const put = await sync(
    budi,
    [room, groups[0]!, groups[1]!].map((one) => top(one, true)),
    {
      cursor: before.cursor,
    },
  );
  expect(statuses(put)).toEqual(['ok', 'ok', 'ok']);
  // His other device hears of it with the conversations.
  expect(topsOf(put).sort()).toEqual([room, groups[0]!, groups[1]!].sort());

  // Sent twice it is no change, and a fourth has no room until one is let go.
  const more = await sync(budi, [top(room, true), top(groups[2]!, true)]);
  expect(statuses(more)).toEqual(['ok', 'notAllowed']);
  expect(CHAT_TOPS_MAX).toBe(3);
  expect(statuses(await sync(budi, [top(room, false), top(groups[2]!, true)]))).toEqual([
    'ok',
    'ok',
  ]);
  expect(topsOf(await sync(budi, [], { want: all })).sort()).toEqual([...groups].sort());
  // Nobody else sees any of it.
  expect(topsOf(await sync(ani, [], { want: all }))).toEqual([]);
});

test('a chat the person is no longer in takes no place at the top, and none they never were in', async () => {
  const { room, budi, ani, citra } = await setup();
  const groups = [
    await group(ani, 'Satu', [budi.userId]),
    await group(ani, 'Dua', [budi.userId]),
    await group(ani, 'Tiga', [budi.userId]),
  ];
  await sync(
    budi,
    groups.map((one) => top(one, true)),
  );
  await sync(ani, [{ type: 'members.remove', conversationId: groups[0]!, userId: budi.userId }]);
  expect(statuses(await sync(budi, [top(room, true)]))).toEqual(['ok']);
  // Back in it, it is an ordinary chat again rather than a fourth at the top.
  await sync(ani, [{ type: 'members.add', conversationId: groups[0]!, userIds: [budi.userId] }]);
  expect(topsOf(await sync(budi, [], { want: [room, ...groups] })).sort()).toEqual(
    [room, groups[1]!, groups[2]!].sort(),
  );
  expect(statuses(await sync(citra, [top(room, true)]))).toEqual(['notMember']);
});

test('a star is the person’s own: their devices read it, nobody else does', async () => {
  const { room, budi, ani, citra } = await setup();
  const [one, two] = [id(), id()];
  await sync(budi, [said(room, 'Harga LCD A12 450 ribu', one), said(room, 'Oke', two)]);
  const before = await sync(ani, [], { want: [room] });
  expect(before.messages.every((message) => message.starred === false)).toBe(true);

  const given = await sync(ani, [star(one, true), star(one, true)], { cursor: before.cursor });
  expect(statuses(given)).toEqual(['ok', 'ok']);
  expect(given.messages.map(({ id: of, starred: on }) => [of, on])).toEqual([[one, true]]);
  // Budi's phone is sent the message again, with nothing about a star of someone else's.
  const his = await sync(budi, [], { cursor: before.cursor });
  expect(his.messages.map((message) => message.starred)).toEqual([false]);
  expect((await starred(budi)).messages).toEqual([]);

  expect((await starred(ani)).messages.map((message) => message.id)).toEqual([one]);
  const history = (await (
    await call(ani, `/conversations/${room}/messages?before=999999`)
  ).json()) as ChatHistoryResponse;
  expect(history.messages.find((message) => message.id === one)?.starred).toBe(true);

  await sync(ani, [star(one, false)]);
  expect((await starred(ani)).messages).toEqual([]);
  // Someone outside the chat stars nothing in it.
  expect(statuses(await sync(citra, [star(one, true)]))).toEqual(['notMember']);
  expect(statuses(await sync(ani, [star(id(), true)]))).toEqual(['notFound']);
});

test('the starred list is paged, kept to one chat or a word, and loses what is deleted or out of reach', async () => {
  const { room, budi, ani } = await setup();
  const direct = directConversationId(budi.userId, ani.userId);
  const team = await group(ani, 'Tim', [budi.userId]);
  const ids = [id(), id(), id(), id()] as const;
  await sync(ani, [
    { type: 'direct.open', peerId: budi.userId },
    said(room, 'Kode lemari 12', ids[0]),
    said(direct, 'Nomor resi JP1', ids[1]),
    said(room, 'Jadwal piket', ids[2]),
    said(team, 'Rapat Senin', ids[3]),
  ]);
  await sync(
    budi,
    ids.map((one) => star(one, true)),
  );
  const found = async (ask: ChatSearchAsk) =>
    (await starred(budi, ask)).messages.map((message) => message.id);
  expect(await found({ starred: true })).toEqual([ids[3], ids[2], ids[1], ids[0]]);
  expect(await found({ starred: true, conversationId: room })).toEqual([ids[2], ids[0]]);
  expect(await found({ starred: true, text: 'piket' })).toEqual([ids[2]]);
  expect(await found({ starred: true, kinds: ['image'] })).toEqual([]);
  const page = await starred(budi, { starred: true, limit: 2 });
  expect(page.hasMore).toBe(true);
  expect(await found({ starred: true, limit: 2, before: page.messages[1]!.seq })).toEqual([
    ids[1],
    ids[0],
  ]);

  // Deleted by its writer, it is gone from the list and can be starred no more.
  await sync(ani, [{ type: 'message.delete', messageId: ids[2] }]);
  expect(await found({ starred: true })).toEqual([ids[3], ids[1], ids[0]]);
  expect(statuses(await sync(budi, [star(ids[2], true)]))).toEqual(['deleted']);
  // Out of the group, its messages are out of the list.
  await sync(ani, [{ type: 'members.remove', conversationId: team, userId: budi.userId }]);
  expect(await found({ starred: true })).toEqual([ids[1], ids[0]]);
  expect(await found({ starred: true, conversationId: team })).toEqual([]);
});

/** The seat signed in at this hour: a sign-in does not outlast the days a test goes through. */
const fresh = async (seat: Seat): Promise<Seat> => ({
  ...seat,
  headers: { ...seat.headers, ...(await asPerson(h, seat.token, seat.userId)) },
});

test('a day opens at its first message by the store’s clock, else at the next day that has one', async () => {
  const { room, budi, citra } = await setup();
  const day = async (seat: Seat, on: string) => {
    const res = await call(await fresh(seat), `/conversations/${room}/day?day=${on}`);
    return res.status === 200 ? ((await res.json()) as ChatDayResponse).message : res.status;
  };
  const writes = async (at: number, body: string): Promise<string> => {
    h.clock.set(at);
    const messageId = id();
    expect(statuses(await sync(await fresh(budi), [said(room, body, messageId)]))).toEqual(['ok']);
    return messageId;
  };
  // 23.30 and 00.30 in Papua fall on two days, though on one in UTC.
  const midnight = Date.parse(`${storeDayOf(h.clock.now() + DAY)}T00:00:00+09:00`);
  const late = await writes(midnight - 30 * 60_000, 'Tutup toko');
  const early = await writes(midnight + 30 * 60_000, 'Lewat tengah malam');
  await writes(midnight + 40 * 60_000, 'Lagi');
  const later = await writes(midnight + 3 * DAY, 'Tiga hari kemudian');

  expect(await day(budi, storeDayOf(midnight - DAY))).toMatchObject({ id: late });
  expect(await day(budi, storeDayOf(midnight))).toMatchObject({ id: early });
  // Nothing was said that day: the next one that has a message, and its own time.
  expect(await day(budi, storeDayOf(midnight + DAY))).toEqual({
    id: later,
    seq: expect.any(Number) as number,
    receivedAt: midnight + 3 * DAY,
  });
  expect(await day(budi, storeDayOf(midnight + 4 * DAY))).toBeNull();
  // A deleted message still has its line there.
  await sync(await fresh(budi), [{ type: 'message.delete', messageId: early }]);
  expect(await day(budi, storeDayOf(midnight))).toMatchObject({ id: early });

  expect(await day(citra, storeDayOf(midnight))).toBe(404);
  expect(await day(budi, '2026-13-40')).toBe(422);
});

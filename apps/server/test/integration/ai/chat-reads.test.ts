// Tanya AI reading Chat (docs/ai.md, "What it can look up"): it finds what Chat itself lets the
// person read and nothing else, and what it read is shown again only while that still holds.
import { CHAT_LEVEL } from '@bolusi/schemas';
import { sql } from 'kysely';
import { afterEach, beforeEach, expect, test } from 'vitest';

import { seedChats } from '../../../eval/chats.js';
import { syncChat } from '../../../src/chat/service.js';
import { uuidv7 } from '../../../src/uuidv7.js';
import { makeIdentityHarness, seedUser, type IdentityHarness } from '../../helpers/identity-app.js';
import {
  askIn,
  askShop,
  conversations,
  NOV30,
  scriptedAi,
  toolResults,
  type Conversation,
  type ScriptedAi,
} from './asking.js';

let h: IdentityHarness;
let model: ScriptedAi;
let shop: Awaited<ReturnType<typeof askShop>>;
let andi: string;
let beni: string;
let citra: string;
let chats: Awaited<ReturnType<typeof seedChats>>;

beforeEach(async () => {
  model = scriptedAi();
  h = await makeIdentityHarness({ deps: () => ({ ai: model.ai }) });
  h.clock.set(NOV30);
  shop = await askShop(h);
  andi = await shop.person('Andi', 'technician');
  beni = await shop.person('Beni', 'technician');
  citra = await seedUser(h, {
    tenantId: shop.tenantId,
    name: 'Citra',
    storeIds: [shop.storeB],
    roleKeys: ['manager'],
  });
  chats = await seedChats((work) => h.idb.forTenant(shop.tenantId, work), {
    tenantId: shop.tenantId,
    owner: shop.owner,
    manager: shop.manager,
    andi,
    beni,
    citra,
    stores: [shop.storeA, shop.storeB],
    now: NOV30,
  });
});
afterEach(async () => {
  await h.close();
});

interface Message {
  readonly no: number;
  readonly at: string;
  readonly from: string;
  readonly chat?: string;
  readonly text?: string;
  readonly task?: object;
}
interface Read {
  readonly error?: string;
  readonly found: number;
  readonly rows: readonly Message[];
  readonly messages: readonly Message[];
  readonly olderNotRead?: number;
}

/** What one tool answers the model when this person asks. */
async function reads(userId: string, tool: string, args: object): Promise<Read> {
  model.script.push([[tool, args]]);
  const { status } = await askIn(h, shop.device.token, userId, 'x');
  expect(status).toBe(200);
  return toolResults(model.calls.at(-1)!).at(-1) as Read;
}
const find = (userId: string, args: object) => reads(userId, 'find_messages', args);
const texts = (read: Read) => read.rows.map((one) => one.text);

const change = (userId: string, one: object) =>
  h.idb.forTenant(shop.tenantId, (db) =>
    syncChat(
      db,
      { tenantId: shop.tenantId, userId, deviceId: null },
      { cursor: 0, want: [], changes: [{ ...one, changeId: uuidv7(NOV30) } as never] },
      NOV30,
      CHAT_LEVEL,
    ),
  );

const say = (userId: string, conversationId: string, body: string) =>
  change(userId, {
    type: 'message.send',
    messageId: uuidv7(NOV30),
    conversationId,
    body,
    media: [],
    card: null,
    location: null,
    replyTo: null,
    mentions: [],
    announcement: false,
    forwardOf: null,
    sentAt: NOV30,
  });

test('an owner searches every chat, others only the ones they are in', async () => {
  const slip = { searches: ['pinjam laci'] };
  const seen = await find(shop.owner, slip);
  expect(seen).toMatchObject({
    found: 1,
    rows: [
      {
        from: 'Andi',
        chat: expect.stringMatching(/^(Andi dan Beni|Beni dan Andi)$/),
        at: '2026-11-28 12:40',
      },
    ],
  });
  expect((await find(shop.manager, slip)).found).toBe(0);
  // The number of a message elsewhere says nothing either.
  expect((await reads(shop.manager, 'read_chat', { around: seen.rows[0]!.no })).error).toMatch(
    /no such message/,
  );
  expect((await reads(shop.manager, 'read_chat', { chat: 'Andi' })).error).toMatch(
    /no chat by that name/,
  );
  // Another store's chat is not theirs, and its name is not told.
  const sentani = await reads(shop.manager, 'read_chat', { chat: 'Sentani' });
  expect(sentani.error).not.toContain('Citra');
  expect(sentani.error).not.toMatch(/they can read:.*Sentani/);
  expect((await find(shop.manager, { searches: ['internet putus'] })).found).toBe(0);
});

test("a store's owner reads the chats of that store's people", async () => {
  const theirs = await seedUser(h, {
    tenantId: shop.tenantId,
    name: 'Pemilik Sorong',
    storeIds: [shop.storeA],
    roleKeys: ['store_owner'],
  });
  expect((await find(theirs, { searches: ['pinjam laci'] })).found).toBe(1);
  expect((await find(theirs, { searches: ['internet putus'] })).found).toBe(0);
});

test('searches say the same in other words, and slips still find it', async () => {
  const read = await find(shop.manager, {
    searches: ['lcd a15 rusak', 'layar a15 cacat', 'layar garis'],
  });
  expect(texts(read)).toEqual(['layar a15 yg baru dtg kemarin 2 biji cacat, ada garis']);
  expect(texts(await find(shop.manager, { searches: ['etalse depan'] }))).toEqual([
    'Bersihkan etalase depan dan rapikan casing',
  ]);
  expect((await find(shop.manager, { searches: ['?!'] })).error).toMatch(/letters or digits/);
});

test('words as they were written come before words that are only alike', async () => {
  // Newer, and one letter away.
  await say(shop.manager, chats.sorong, 'etalasi');
  expect(texts(await find(shop.manager, { searches: ['etalase'] }))).toEqual([
    'Bersihkan etalase depan dan rapikan casing',
    'etalasi',
  ]);
});

test('a search keeps to a person, a chat, days, and what was not read', async () => {
  expect(
    texts(await find(shop.owner, { from_person: 'Citra', chat: 'belanja', from: '2026-11-27' })),
  ).toEqual(['sentani jg butuh 5 ya']);
  expect((await find(shop.owner, { from_person: 'Zakarias' })).error).toMatch(/Nobody/);
  const mine = await find(shop.manager, { from_person: 'me', from: '2026-11-30' });
  expect(mine.rows.map((one) => one.from)).toEqual(['M (the person asking)']);

  for (const conversationId of [chats.sorong, chats.belanja, chats.pair]) {
    await change(shop.manager, { type: 'read', conversationId, throughSeq: 1_000 });
  }
  expect((await find(shop.manager, { unread: true, chat: 'sorong' })).found).toBe(0);
  await say(andi, chats.sorong, 'sudah sampai pak');
  expect(texts(await find(shop.manager, { unread: true }))).toEqual(['sudah sampai pak']);
  // A chat an owner only looks over is never theirs to have read.
  const owners = await find(shop.owner, { unread: true });
  expect(owners.found).toBeGreaterThan(0);
  expect(texts(owners)).not.toContain('iya deh nanti sy bilang');
});

test('a chat is read in order, around a message or by its days', async () => {
  const [slip] = (await find(shop.owner, { searches: ['pinjam laci'] })).rows;
  const around = await reads(shop.owner, 'read_chat', { around: slip!.no });
  expect(around.messages.map((one) => one.text)).toEqual([
    'ben sy pinjam 50rb dari laci tadi, bsk sy ganti',
    'jgn lah di, minta kasbon aja ke pak marten',
    'iya deh nanti sy bilang',
  ]);
  const day = await reads(shop.manager, 'read_chat', {
    chat: 'sorong',
    from: '2026-11-30',
    to: '2026-11-30',
  });
  expect(day.messages.map((one) => one.text)).toEqual([
    'pak sy ijin telat, ban bocor di jln',
    'Ya, hati-hati',
  ]);
});

test('tasks are found by whose they are and whether they are done', async () => {
  const open = await reads(shop.manager, 'find_chat_tasks', { which: 'open' });
  expect(open.rows.map((one) => one.task)).toEqual([
    { for: 'Andi', by: '2026-11-29', done: false },
    { for: 'Beni', by: '2026-12-01', done: false },
  ]);
  await change(andi, { type: 'task.done', messageId: chats.messages.lapor, done: true });
  expect(
    (await reads(shop.manager, 'find_chat_tasks', { which: 'done', for_person: 'andi' })).found,
  ).toBe(1);
  expect(
    (await reads(shop.manager, 'find_chat_tasks', { which: 'open', for_person: 'andi' })).found,
  ).toBe(0);
});

test('a deleted message is found by nobody, and hides the answers that quoted it', async () => {
  model.script.push([['find_messages', { searches: ['ban bocor'] }]]);
  const { body } = await askIn(h, shop.device.token, shop.manager, 'siapa telat?');
  model.script.push([['find_messages', { searches: ['ban bocor'] }]]);
  const { body: owners } = await askIn(h, shop.device.token, shop.owner, 'siapa telat?');
  const kept = async (who: string, id: string) =>
    ((await conversations(h, shop.device.token, who, `/${id}`)).body as Conversation).turns[0];
  expect(await kept(shop.manager, body.conversationId!)).toMatchObject({ answer: 'Jawaban.' });
  const { id } = await h.idb.db
    .selectFrom('chatMessages')
    .select('id')
    .where('body', 'like', '%ban bocor%')
    .executeTakeFirstOrThrow();
  await change(andi, { type: 'message.delete', messageId: id });
  expect(await kept(shop.manager, body.conversationId!)).toMatchObject({
    hidden: true,
    answer: null,
    sources: [],
  });
  // An owner still reads it in Chat.
  expect(await kept(shop.owner, owners.conversationId!)).toMatchObject({ answer: 'Jawaban.' });
  expect((await find(shop.owner, { searches: ['ban bocor'] })).found).toBe(0);
});

test('an answer from a chat hides once the person left it, and is not told to the model', async () => {
  model.script.push([['find_messages', { searches: ['papua cellular'] }]]);
  const { body } = await askIn(h, shop.device.token, shop.manager, 'jadi beli di mana?');
  expect(body.sources[0]).toMatchObject({
    kind: 'messages',
    rows: [{ chat: 'Belanja Barang' }, { chat: 'Belanja Barang' }],
  });
  // Every model that reads a chat is on a paid key, in the follow-up too.
  await askIn(h, shop.device.token, shop.manager, 'berapa?', body.conversationId!);
  expect(model.calls.at(-1)!.paidOnly).toBe(true);
  await change(shop.manager, {
    type: 'members.remove',
    conversationId: chats.belanja,
    userId: shop.manager,
  });
  const { turns } = (
    await conversations(h, shop.device.token, shop.manager, `/${body.conversationId}`)
  ).body as Conversation;
  expect(turns.map((turn) => turn.answer)).toEqual([null, null]);
  await askIn(h, shop.device.token, shop.manager, 'lalu?', body.conversationId!);
  expect(JSON.stringify(model.calls.at(-1)!.messages)).not.toContain('Papua Cellular');
});

test('an owner whose reach is taken away loses the answers it gave', async () => {
  model.script.push([['find_messages', { searches: ['pinjam laci'] }]]);
  const { body } = await askIn(h, shop.device.token, shop.owner, 'siapa ambil uang laci?');
  expect(body.sources[0]).toMatchObject({ rows: [{ sender: 'Andi' }] });
  await h.idb.db
    .deleteFrom('rolePermissions')
    .where('permissionId', '=', 'platform.chat_read_all')
    .execute();
  const { turns } = (
    await conversations(h, shop.device.token, shop.owner, `/${body.conversationId}`)
  ).body as Conversation;
  expect(turns[0]).toMatchObject({ hidden: true, answer: null });
});

test('with no paid key no chat is read, and reading marks nothing as read', async () => {
  const marks = () => h.idb.db.selectFrom('chatReads').selectAll().orderBy('userId').execute();
  const before = await marks();
  await reads(shop.manager, 'read_chat', { chat: 'sorong' });
  expect(await marks()).toEqual(before);
  model.paid = false;
  expect((await find(shop.owner, { searches: ['laci'] })).error).toMatch(/cannot be read/);
});

test('a customer the model knows by a mark is looked for by name and stays a mark', async () => {
  const { body } = await askIn(h, shop.device.token, shop.manager, 'x');
  await h.idb.db
    .updateTable('aiTurns')
    .set({ trace: JSON.stringify({ rounds: [], names: { P1: 'Yakobus' } }) })
    .where('conversationId', '=', body.conversationId!)
    .execute();
  model.script.push([['find_messages', { searches: ['[[P1]] marah'] }]]);
  await askIn(h, shop.device.token, shop.manager, 'kenapa dia marah?', body.conversationId!);
  const read = toolResults(model.calls.at(-1)!).at(-1) as Read;
  expect(texts(read)).toEqual(['bpk [[P1]] dtg marah2 hpnya blm jadi, sy bilang besok']);
});

test('a name means the one named so before the ones that only hold it', async () => {
  const rani = await shop.person('Rani', 'technician');
  const ani = await shop.person('Ani', 'technician');
  await say(rani, chats.sorong, 'casing bening habis');
  await say(ani, chats.sorong, 'casing bening ada di gudang');
  const from = async (name: string) =>
    texts(await find(shop.manager, { searches: ['casing bening'], from_person: name }));
  expect(await from('ani')).toEqual(['casing bening ada di gudang']);
  expect(await from('Bu Ran')).toEqual(['casing bening habis']);
});

test('several chats of one name are told apart by their ids', async () => {
  await change(citra, { type: 'direct.open', peerId: andi });
  const several = await reads(shop.owner, 'read_chat', { chat: 'Andi' });
  expect(several.error).toMatch(/Several chats/);
  const [id] = /[0-9a-f-]{36}/.exec(several.error!)!;
  expect((await reads(shop.owner, 'read_chat', { chat: id })).error).toBeUndefined();
});

test('an answer worded from chat names or an empty search hides like any other', async () => {
  for (const [tool, args] of [
    ['read_chat', { chat: 'tidak ada' }],
    ['find_messages', { chat: 'belanja', searches: ['kapal selam'] }],
  ] as const) {
    model.script.push([[tool, args]]);
    const { body } = await askIn(h, shop.device.token, shop.manager, 'chat apa saja?');
    await askIn(h, shop.device.token, shop.manager, 'lalu?', body.conversationId!);
    expect(model.calls.at(-1)!.paidOnly).toBe(true);
    const shown = async () =>
      (
        (await conversations(h, shop.device.token, shop.manager, `/${body.conversationId}`))
          .body as Conversation
      ).turns[0]!.answer;
    expect(await shown()).toBe('Jawaban.');
    await change(shop.manager, {
      type: 'members.remove',
      conversationId: chats.belanja,
      userId: shop.manager,
    });
    expect(await shown()).toBeNull();
    await change(shop.owner, {
      type: 'members.add',
      conversationId: chats.belanja,
      userIds: [shop.manager],
    });
  }
});

test('a search that takes too long is given up, and the question goes on', async () => {
  let release = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  let locked = () => {};
  const ready = new Promise<void>((resolve) => (locked = resolve));
  const lock = h.idb.db.transaction().execute(async (trx) => {
    await sql`LOCK TABLE chat_messages IN ACCESS EXCLUSIVE MODE`.execute(trx);
    locked();
    await held;
  });
  await ready;
  try {
    expect((await find(shop.manager, { searches: ['etalase'] })).error).toMatch(/too long/);
  } finally {
    release();
    await lock;
  }
  expect((await find(shop.manager, { searches: ['etalase'] })).found).toBe(1);
}, 30_000);

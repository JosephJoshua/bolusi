// Tanya AI reading the WhatsApp of linked numbers (docs/ai.md, "What it can look up"): a person's own
// number is theirs alone, a store's is for whoever receives its customers, and what was read is
// shown again only while that still holds.
import { normalizeText } from '@bolusi/core';
import { afterEach, beforeEach, expect, test } from 'vitest';

import { uuidv7 } from '../../../src/uuidv7.js';
import { makeIdentityHarness, type IdentityHarness } from '../../helpers/identity-app.js';
import {
  askIn,
  askShop,
  conversations,
  NOV30,
  scriptedAi,
  seedServisan,
  toolResults,
  type Conversation,
  type ScriptedAi,
} from './asking.js';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const MARIA = '6281298765432';
const YOHANIS = '6281234567890';
const HIDDEN = 'ID.13491208655302741918';

let h: IdentityHarness;
let model: ScriptedAi;
let shop: Awaited<ReturnType<typeof askShop>>;
let store: string;
let other: string;
let owners: string;
let ids = 0;
const nextId = () => uuidv7(NOV30 + (ids += 1));

async function link(owner: { storeId: string } | { userId: string }, phoneNumber: string) {
  const id = nextId();
  await h.idb.db
    .insertInto('whatsappConnections')
    .values({
      id,
      tenantId: shop.tenantId,
      ...owner,
      phoneNumber,
      healthy: true,
      connectedBy: shop.owner,
      connectedAt: NOV30 + ids,
    })
    .execute();
  return id;
}

async function wrote(
  connectionId: string,
  customer: string,
  back: number,
  words: string,
  more: { readonly us?: true; readonly kind?: string } = {},
): Promise<string> {
  const id = nextId();
  await h.idb.db
    .insertInto('whatsappMessages')
    .values({
      id,
      tenantId: shop.tenantId,
      connectionId,
      providerMessageId: id,
      customer,
      fromCustomer: more.us !== true,
      kind: more.kind ?? 'text',
      words,
      searchText: normalizeText(words),
      sentAt: NOV30 - back,
      receivedAt: NOV30,
    })
    .execute();
  return id;
}

const contact = (connectionId: string, customer: string, savedName: string | null, own?: string) =>
  h.idb.db
    .insertInto('whatsappContacts')
    .values({
      tenantId: shop.tenantId,
      connectionId,
      customer,
      savedName,
      savedAt: 1,
      ownName: own ?? null,
      ownAt: 1,
    })
    .execute();

interface Message {
  readonly id: string;
  readonly number: string;
  readonly customer: string;
  readonly at: string;
  readonly from: string;
  readonly text?: string;
  readonly sent?: string;
}
interface Read {
  readonly error?: string;
  readonly found: number;
  readonly rows: readonly Message[];
  readonly customer: string;
  readonly messages: readonly Message[];
  readonly onlyLastDays?: number;
}

async function reads(userId: string, tool: string, args: object): Promise<Read> {
  model.script.push([[tool, args]]);
  const { status } = await askIn(h, shop.device.token, userId, 'x');
  expect(status).toBe(200);
  return toolResults(model.calls.at(-1)!).at(-1) as Read;
}
const find = (userId: string, args: object = {}) => reads(userId, 'find_whatsapp', args);
const texts = (read: Read) => (read.rows ?? read.messages).map((one) => one.text ?? one.sent);

beforeEach(async () => {
  model = scriptedAi();
  h = await makeIdentityHarness({ deps: () => ({ ai: model.ai }) });
  h.clock.set(NOV30);
  shop = await askShop(h);
  store = await link({ storeId: shop.storeA }, '628111000001');
  other = await link({ storeId: shop.storeB }, '628111000002');
  owners = await link({ userId: shop.owner }, '628111000003');
  await contact(store, MARIA, 'Maria Kambu', 'maria cantik');
  await wrote(store, MARIA, 2 * DAY, 'Kak baterai iphone 11 ada?');
  await wrote(store, MARIA, 2 * DAY - HOUR, 'Ada kak, 350 ribu', { us: true });
  await wrote(store, MARIA, DAY, 'Oke kak, maria ke sana besok, wa 0812 9876 5432 ya');
  await wrote(store, YOHANIS, 5 * HOUR, 'layar redmi note 12 brp');
  await wrote(store, YOHANIS, 4 * HOUR, '450 ribu kak', { us: true });
  await wrote(store, YOHANIS, 3 * HOUR, '👍', { kind: 'reaction' });
  await wrote(other, YOHANIS, 2 * HOUR, 'toko Sentani buka?');
  await wrote(owners, '6281377778888', HOUR, 'nanti malam makan di rumah');
});
afterEach(async () => {
  await h.close();
});

test('a store number is read by who receives its customers, an own number by nobody else', async () => {
  expect(texts(await find(shop.owner))).toEqual([
    'nanti malam makan di rumah',
    'toko Sentani buka?',
    '450 ribu kak',
    'layar redmi note 12 brp',
    expect.stringContaining('ke sana besok'),
    'Ada kak, 350 ribu',
    'Kak baterai iphone 11 ada?',
  ]);
  const manager = await find(shop.manager);
  expect(manager.found).toBe(5);
  expect(new Set(manager.rows.map((one) => one.number))).toEqual(new Set(['Sorong Kota']));

  // A Manajer's own number: theirs, and not the owner's.
  const mine = await link({ userId: shop.manager }, '628111000004');
  const secret = await wrote(mine, '6281366667777', HOUR, 'lamaran kerja saya di tempat lain');
  expect(texts(await find(shop.manager, { number: 'mine' }))).toEqual([
    'lamaran kerja saya di tempat lain',
  ]);
  expect((await find(shop.owner, { searches: ['lamaran kerja'] })).found).toBe(0);
  expect((await reads(shop.owner, 'read_whatsapp', { around: secret })).error).toMatch(
    /no such message/,
  );
  expect((await reads(shop.owner, 'read_whatsapp', { customer: '081366667777' })).error).toMatch(
    /Nobody/,
  );
  // Another store's number is not theirs, and neither its name nor the owner's number is told.
  const refused = await find(shop.manager, { number: 'Sentani' });
  expect(refused.error).toMatch(/no such number/);
  expect(refused.error).not.toContain('Sentani');
});

test('who does not receive customers reads no store number, and is told none is linked', async () => {
  await h.idb.db
    .deleteFrom('rolePermissions')
    .where('permissionId', '=', 'repair.intake')
    .execute();
  expect((await find(shop.manager)).error).toMatch(/No WhatsApp number/);
});

test('an unlinked number keeps its chats readable', async () => {
  await h.idb.db
    .updateTable('whatsappConnections')
    .set({ disconnectedAt: NOV30 })
    .where('id', '=', store)
    .execute();
  expect((await find(shop.manager)).found).toBe(5);
});

test('customers are marks to the model and names to the person', async () => {
  await seedServisan(h, {
    tenantId: shop.tenantId,
    storeId: shop.storeA,
    by: shop.owner,
    number: 'S1A-0001',
    customer: 'Yohanis Rumbewas',
    phone: '0812-3456-7890',
  });
  await wrote(store, HIDDEN, HOUR, 'halo');
  model.script.push([['find_whatsapp', {}]], 'Dari [[P1]].');
  const { body } = await askIn(h, shop.device.token, shop.manager, 'WA terbaru?');
  // A record's own id may hold any digits.
  const sent = JSON.stringify(toolResults(model.calls.at(-1)!), (key, value: unknown) =>
    key === 'id' ? undefined : value,
  );
  for (const name of [
    'Maria',
    'Yohanis',
    'Rumbewas',
    '81234567890',
    '3456',
    '9876',
    'maria',
    HIDDEN,
  ]) {
    expect(sent).not.toContain(name);
  }
  expect(sent).toContain('hides their number');
  const [source] = body.sources as { kind: string; rows: { customerName: string | null }[] }[];
  expect(source!.kind).toBe('whatsApp');
  expect(source!.rows.map((one) => one.customerName)).toEqual([
    null,
    'Yohanis Rumbewas',
    'Yohanis Rumbewas',
    'Maria Kambu',
    'Maria Kambu',
    'Maria Kambu',
  ]);
  expect(JSON.stringify(body)).not.toContain(HIDDEN);
  expect(body.answer).toMatch(/Yohanis|Maria/);
  expect(model.calls.at(-1)!.paidOnly).toBe(true);
});

test('a chat is found by the customer’s name, mark or number, and read in order', async () => {
  for (const customer of ['bu maria', 'cantik', '0812-9876-5432', '+62 812 9876 5432', '5432']) {
    const read = await reads(shop.manager, 'read_whatsapp', { customer });
    expect(texts(read), customer).toEqual([
      'Kak baterai iphone 11 ada?',
      'Ada kak, 350 ribu',
      expect.stringContaining('ke sana besok'),
    ]);
    expect(read.messages.map((one) => one.from)).toEqual(['customer', 'us', 'customer']);
  }
  // By the mark it was given in the answer before.
  model.script.push([['find_whatsapp', { searches: ['baterai'] }]], 'x', [
    ['read_whatsapp', { customer: '[[P1]]' }],
  ]);
  const first = await askIn(h, shop.device.token, shop.manager, 'siapa tanya baterai?');
  await askIn(h, shop.device.token, shop.manager, 'lalu?', first.body.conversationId!);
  expect((toolResults(model.calls.at(-1)!).at(-1) as Read).messages).toHaveLength(3);
  // The owner reads two chats with one number: told apart by whose number they are on.
  const both = await reads(shop.owner, 'read_whatsapp', { customer: '081234567890' });
  expect(both.error).toMatch(/Several chats fit.*(Sorong Kota|Sentani).*(Sorong Kota|Sentani)/);
  expect(both.error).not.toContain('3456');
  const [chat] = /[0-9a-f-]{36}/.exec(both.error!)!;
  expect((await reads(shop.owner, 'read_whatsapp', { chat })).error).toBeUndefined();
  expect(
    texts(
      await reads(shop.owner, 'read_whatsapp', { customer: '081234567890', number: 'sentani' }),
    ),
  ).toEqual(['toko Sentani buka?']);
});

test('customers who share a name are told apart, and a customer’s odd name spoils nothing', async () => {
  await contact(store, '6281311110001', 'Andi');
  await contact(store, '6281311110002', 'Andi');
  await contact(store, '6281311110003', 'Ibu');
  await contact(store, '6281311110004', null, '1');
  await wrote(store, '6281311110001', HOUR, 'casing ada?');
  await wrote(store, '6281311110002', HOUR, 'charger ada?');
  await wrote(store, '6281311110003', HOUR, 'jam 1 buka? harga 150.000 ya');
  await wrote(store, '6281311110004', HOUR, 'p');
  const andis = await find(shop.manager, { customer: 'andi' });
  expect(new Set(andis.rows.map((one) => one.customer)).size).toBe(2);
  expect(texts(await reads(shop.manager, 'read_whatsapp', { customer: 'Ibu' }))).toEqual([
    'jam 1 buka? harga 150.000 ya',
  ]);
  expect(texts(await find(shop.manager, { searches: ['150'] }))).toEqual([
    'jam 1 buka? harga 150.000 ya',
  ]);
  // Digits in a name are no number to look for.
  expect((await find(shop.manager, { customer: 'Rina 1111' })).error).toMatch(/Nobody/);
});

test('Pelanggan of another store do not name a customer', async () => {
  for (const [storeId, customer, number] of [
    [shop.storeA, 'Pak Yan', 'S1A-0001'],
    [shop.storeB, 'Yohanis Wenda', 'S2A-0001'],
  ] as const) {
    await seedServisan(h, {
      tenantId: shop.tenantId,
      storeId,
      by: shop.owner,
      number,
      customer,
      phone: '081234567890',
    });
  }
  const names = async (args: object) => {
    model.script.push([['find_whatsapp', args]]);
    const { body } = await askIn(h, shop.device.token, shop.owner, 'WA?');
    const [source] = body.sources as { rows: { customerName: string }[] }[];
    return new Set(source?.rows.map((one) => one.customerName));
  };
  expect(await names({ number: 'Sorong', customer: '081234567890' })).toEqual(new Set(['Pak Yan']));
  expect(await names({ number: 'Sentani' })).toEqual(new Set(['Yohanis Wenda']));
});

test('messages are searched by words, slips included, by writer and by day', async () => {
  expect(texts(await find(shop.manager, { searches: ['lcd redmi', 'layar redmi'] }))).toEqual([
    'layar redmi note 12 brp',
  ]);
  expect(texts(await find(shop.manager, { searches: ['batere iphone'] }))).toEqual([
    'Kak baterai iphone 11 ada?',
  ]);
  expect((await find(shop.manager, { written_by: 'us' })).found).toBe(2);
  expect((await find(shop.manager, { from: '2026-11-30' })).found).toBe(2);
  const [hit] = (await find(shop.manager, { searches: ['350 ribu'] })).rows;
  const around = await reads(shop.manager, 'read_whatsapp', { around: hit!.id });
  expect(texts(around)).toHaveLength(3);
});

test('a chat waits when the customer wrote last; a reaction neither waits nor answers', async () => {
  const waiting = async () => texts(await find(shop.manager, { unanswered: true }));
  expect(await waiting()).toEqual([expect.stringContaining('ke sana besok')]);
  await wrote(store, MARIA, HOUR, '', { kind: 'system' });
  await wrote(store, YOHANIS, HOUR, '', { kind: 'audio' });
  await wrote(store, MARIA, HOUR, '👍', { us: true, kind: 'reaction' });
  expect(await waiting()).toEqual(['audio', expect.stringContaining('ke sana besok')]);
  await wrote(store, MARIA, HOUR / 2, 'Baik kak', { us: true });
  expect(await waiting()).toEqual(['audio']);
  // Written in the same second as the answer to it: answered.
  await wrote(store, '6281355556666', HOUR, 'jam brp buka?', {});
  await wrote(store, '6281355556666', HOUR, 'jam 9', { us: true });
  await wrote(store, '6281355557777', HOUR, 'jam 8', { us: true });
  await wrote(store, '6281355557777', HOUR, 'jam brp buka?', {});
  expect(await waiting()).toEqual(['audio']);
  // Long finished, unless asked for.
  await wrote(store, '6281311112222', 40 * DAY, 'ok makasih');
  expect(await find(shop.manager, { unanswered: true })).toMatchObject({
    found: 1,
    onlyLastDays: 14,
  });
  expect((await find(shop.manager, { unanswered: true, from: '2026-10-01' })).found).toBe(2);
  // What was answered since the number was unlinked is not known.
  await h.idb.db
    .updateTable('whatsappConnections')
    .set({ disconnectedAt: NOV30 })
    .where('id', '=', store)
    .execute();
  expect((await find(shop.manager, { unanswered: true })).found).toBe(0);
});

test('an answer hides once the number may no longer be read or a message was deleted', async () => {
  const mine = await link({ userId: shop.manager }, '628111000004');
  const id = await wrote(mine, '6281366667777', HOUR, 'transfer sudah masuk');
  const ask = async (args: object) => {
    model.script.push([['find_whatsapp', args]]);
    const { body } = await askIn(h, shop.device.token, shop.manager, 'WA?');
    return async () =>
      (
        (await conversations(h, shop.device.token, shop.manager, `/${body.conversationId}`))
          .body as Conversation
      ).turns[0]!.answer;
  };
  const own = await ask({ number: 'mine' });
  const stores = await ask({ number: 'Sorong', searches: ['kapal selam'] });
  expect(await own()).toBe('Jawaban.');
  expect(await stores()).toBe('Jawaban.');
  await h.idb.db
    .updateTable('whatsappMessages')
    .set({ deletedAt: NOV30, words: '', searchText: '' })
    .where('id', '=', id)
    .execute();
  expect(await own()).toBeNull();
  expect(await stores()).toBe('Jawaban.');
  await h.idb.db
    .deleteFrom('rolePermissions')
    .where('permissionId', '=', 'repair.intake')
    .execute();
  expect(await stores()).toBeNull();
});

test('without a paid key no WhatsApp message is read', async () => {
  model.paid = false;
  const read = await find(shop.owner);
  expect(read.error).toBeDefined();
  expect(JSON.stringify(model.calls)).not.toContain('Sentani buka');
});

test("an owner's own number knows the Pelanggan of the stores it serves, and stays theirs", async () => {
  await seedServisan(h, {
    tenantId: shop.tenantId,
    storeId: shop.storeA,
    by: shop.owner,
    number: 'A-1',
    customer: 'Demas Yoku',
    phone: '081377778888',
  });
  const asked = { customer: 'Demas' };
  expect((await find(shop.owner, { ...asked, number: 'mine' })).error).toContain('Nobody');
  await h.idb.db
    .insertInto('whatsappPersonalStores')
    .values({ storeId: shop.storeA, tenantId: shop.tenantId, connectionId: owners })
    .execute();
  expect(texts(await find(shop.owner, { ...asked, number: 'mine' }))).toEqual([
    'nanti malam makan di rumah',
  ]);
  expect((await find(shop.manager, asked)).error).toContain('Nobody');
});

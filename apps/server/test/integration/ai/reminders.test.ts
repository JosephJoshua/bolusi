// Reminders of Tanya AI (docs/ai.md, "Reminders"): filled in by an answer, on once the person says
// so, told to them alone on time or when something happens, and only what they may still read.
import type { Reminder, RemindersRes } from '@bolusi/schemas';
import { afterEach, beforeEach, expect, test } from 'vitest';

import { tellDueReminders } from '../../../src/ai/reminder-run.js';
import { InMemorySyncCoalescer, NO_LIVE_CONNECTIONS } from '../../../src/push/fanout.js';
import { ChatPacer } from '../../../src/push/chat-pace.js';
import { FakePushPort } from '../../../src/push/port.js';
import { uuidv7 } from '../../../src/uuidv7.js';
import { asPerson, makeIdentityHarness, type IdentityHarness } from '../../helpers/identity-app.js';
import {
  askIn,
  askShop,
  conversations,
  NOV30,
  scriptedAi,
  seedGoods,
  seedServisan,
  toolResults,
  type Conversation,
  type ScriptedAi,
} from './asking.js';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

let h: IdentityHarness;
let model: ScriptedAi;
let port: FakePushPort;
let shop: Awaited<ReturnType<typeof askShop>>;
beforeEach(async () => {
  model = scriptedAi();
  port = new FakePushPort();
  h = await makeIdentityHarness({ deps: () => ({ ai: model.ai }) });
  // Monday 30 November 2026, 10.00 WIT.
  h.clock.set(NOV30);
  shop = await askShop(h);
});
afterEach(async () => {
  await h.close();
});

/** The server's own look at what is due, at the clock's time. */
const look = async () => {
  const deps = {
    ai: model.ai,
    forTenant: h.idb.forTenant,
    authDirectory: { findEveningTenants: () => Promise.resolve([shop.tenantId]) },
    now: () => h.clock.now(),
    pushDelivery: {
      forTenant: h.idb.forTenant,
      pushPort: port,
      liveConnections: NO_LIVE_CONNECTIONS,
      coalescer: new InMemorySyncCoalescer(),
      chatPacer: new ChatPacer(),
      receiptScheduler: { schedule: () => undefined },
      now: () => h.clock.now(),
    },
  };
  await tellDueReminders(deps, 'clock');
  await tellDueReminders(deps, 'news');
};

async function call(
  userId: string,
  path = '',
  method = 'GET',
  body?: unknown,
): Promise<{ status: number; code?: string; list: readonly Reminder[] }> {
  const { token } = shop.device;
  const res = await h.app.request(`http://srv.test/v1/ai/reminders${path}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
      ...(await asPerson(h, token, userId)),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  if (res.status === 204) return { status: 204, list: [] };
  const read = (await res.json()) as RemindersRes & { error?: { code: string } };
  return {
    status: res.status,
    ...(read.error === undefined ? {} : { code: read.error.code }),
    list: read.reminders ?? [],
  };
}

const WEEKLY = {
  title: 'Omset minggu lalu',
  when: 'weekly',
  weekdays: ['monday'],
  question: 'Berapa omset minggu lalu?',
  corrects: false,
};
const REFUNDS = {
  title: 'Pengembalian dana besar',
  when: 'record',
  record: 'refund',
  corrects: false,
};

/** Asks for it, and presses the card's button. */
async function setUp(userId: string, args: Record<string, unknown>, conversationId?: string) {
  model.script.push([['draft_reminder', args]]);
  const said = await askIn(h, shop.device.token, userId, 'ingatkan saya', conversationId);
  expect(said.body.drafts).toHaveLength(1);
  const on = await call(userId, '', 'POST', { turnId: said.body.turnId });
  return { said: said.body, on };
}

/** What the reminder's own conversation holds, as its person reads it. */
async function told(userId: string): Promise<Conversation['turns']> {
  const { list } = await call(userId);
  const at = list[0]?.last?.conversationId;
  if (at === undefined) return [];
  const read = await conversations(h, shop.device.token, userId, `/${at}`);
  return (read.body as Conversation).turns;
}

async function entry(values: {
  kind: string;
  amount: number;
  at?: number;
  storeId?: string;
  subKind?: string;
  account?: string;
  drawer?: string;
  expectedSeen?: number;
  relatedEntryId?: string;
  recordedAt?: number;
}): Promise<string> {
  const {
    at = h.clock.now(),
    storeId = shop.storeA,
    amount,
    expectedSeen,
    recordedAt,
    ...rest
  } = values;
  const id = uuidv7();
  await h.idb.db
    .insertInto('moneyEntries')
    .values({
      id,
      tenantId: shop.tenantId,
      storeId,
      amount: String(amount),
      createdAt: String(at),
      createdBy: shop.owner,
      ...(recordedAt === undefined ? {} : { recordedAt: String(recordedAt) }),
      ...(expectedSeen === undefined ? {} : { expectedSeen: String(expectedSeen) }),
      ...rest,
    })
    .execute();
  return id;
}
const refund = (
  amount: number,
  more: { at?: number; storeId?: string; recordedAt?: number } = {},
) => entry({ kind: 'refund_paid', account: 'cash', amount, ...more });

test('nothing is on until the person says so; pressed twice it is one', async () => {
  model.script.push([['draft_reminder', WEEKLY]]);
  const said = await askIn(h, shop.device.token, shop.owner, 'tiap senin pagi kirim omset');
  expect(said.body.drafts).toEqual([
    {
      kind: 'assistant.reminder',
      title: 'Omset minggu lalu',
      when: { on: 'week', days: [1], at: '08:00' },
      ask: 'Berapa omset minggu lalu?',
      stores: null,
    },
  ]);
  expect((await call(shop.owner)).list).toEqual([]);

  const press = () => call(shop.owner, '', 'POST', { turnId: said.body.turnId });
  // Someone else cannot press it, and a turn that filled in nothing is none.
  expect((await call(shop.manager, '', 'POST', { turnId: said.body.turnId })).status).toBe(404);
  expect((await press()).status).toBe(204);
  expect((await press()).status).toBe(204);
  const { list } = await call(shop.owner);
  expect(list).toHaveLength(1);
  expect(list[0]).toMatchObject({ active: true, last: null, nextAt: NOV30 + 7 * DAY - 2 * HOUR });
  expect((await call(shop.manager)).list).toEqual([]);
  expect((await call(shop.cashier)).status).toBe(403);
});

test('on time it asks as the person, keeps the answer in one conversation and tells their device', async () => {
  await h.idb.db
    .insertInto('pushTokens')
    .values({
      id: uuidv7(),
      tenantId: shop.tenantId,
      deviceId: shop.device.deviceId,
      userId: null,
      expoPushToken: 'ExponentPushToken[owner]',
      updatedAt: String(NOV30),
    })
    .execute();
  await setUp(shop.owner, WEEKLY);
  model.calls.length = 0;
  h.clock.set(NOV30 + 7 * DAY - 2 * HOUR - MINUTE);
  await look();
  expect(model.calls).toHaveLength(0);

  h.clock.set(NOV30 + 7 * DAY - 2 * HOUR);
  model.script.push(
    [['count', { measure: 'money.payments', from: '2026-11-30', to: '2026-12-06', by: 'total' }]],
    'Omset minggu lalu **Rp 0**.',
  );
  // The owner is the device's current person.
  await call(shop.owner);
  await look();
  await look();
  const tools = model.calls[0]!.tools!.list.map((one) => one.name);
  expect(tools).toContain('count');
  for (const closed of ['ask_back', 'draft_cost', 'draft_reminder', 'remember']) {
    expect(tools).not.toContain(closed);
  }
  expect(model.calls).toHaveLength(2);
  expect(port.allSent.map((one) => one.push.data)).toEqual([
    {
      category: 'reminder',
      route: 'assistant',
      params: { conversationId: (await call(shop.owner)).list[0]!.last!.conversationId },
    },
  ]);
  const { list } = await call(shop.owner);
  expect(list[0]!.last).toMatchObject({ unseen: true });
  expect(list[0]!.nextAt).toBe(NOV30 + 14 * DAY - 2 * HOUR);
  expect(await told(shop.owner)).toMatchObject([
    { question: 'Omset minggu lalu', answer: 'Omset minggu lalu **Rp 0**.', reminded: true },
  ]);
  expect((await call(shop.owner)).list[0]!.last).toMatchObject({ unseen: false });

  h.clock.set(NOV30 + 14 * DAY - 2 * HOUR);
  model.script.push('Lagi.');
  await look();
  expect(await told(shop.owner)).toHaveLength(2);
});

test('one said once is told in its own words, without a model, and is over', async () => {
  await setUp(shop.manager, {
    title: 'Bayar listrik',
    when: 'once',
    day: '2026-12-01',
    at: '9.30',
    corrects: false,
  });
  model.calls.length = 0;
  h.clock.set(NOV30 + DAY);
  await look();
  await look();
  expect(model.calls).toHaveLength(0);
  expect(await told(shop.manager)).toMatchObject([{ answer: 'Bayar listrik' }]);
  expect((await call(shop.manager)).list[0]).toMatchObject({ active: false, nextAt: null });
  // It cannot be on again: its day is over.
  const { id } = (await call(shop.manager)).list[0]!;
  expect(await call(shop.manager, `/${id}`, 'PUT', { active: true })).toMatchObject({
    status: 409,
    code: 'REMINDER_OVER',
  });
});

test('one let go of on its card is not put on, and only its own person lets go of it', async () => {
  model.script.push([['draft_reminder', WEEKLY]]);
  const { body } = await askIn(h, shop.device.token, shop.owner, 'tiap senin pagi kirim omset');
  const letGo = async (userId: string) => {
    const { token } = shop.device;
    const path = `${body.conversationId}/turns/${body.turnId}/draft`;
    const res = await h.app.request(`http://srv.test/v1/ai/conversations/${path}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${token}`, ...(await asPerson(h, token, userId)) },
    });
    return res.status;
  };
  expect(await letGo(shop.manager)).toBe(404);
  expect(await letGo(shop.owner)).toBe(204);
  const pressed = await call(shop.owner, '', 'POST', { turnId: body.turnId });
  expect(pressed.status).toBe(404);
  expect((await call(shop.owner)).list).toEqual([]);
});

test('a phone that could not be repaired is not told as cancelled', async () => {
  await setUp(shop.owner, {
    title: 'Batal',
    when: 'record',
    record: 'repairCancelled',
    corrects: false,
  });
  h.clock.set(NOV30 + 6 * MINUTE);
  for (const [number, unrepairableReason] of [
    ['A1-0001', null],
    ['A1-0002', 'board_dead'],
  ] as const) {
    const { ticketId } = await seedServisan(h, {
      tenantId: shop.tenantId,
      storeId: shop.storeA,
      by: shop.owner,
      number,
      customer: 'Yohana',
    });
    await h.idb.db
      .updateTable('repairTickets')
      .set({ cancelledAt: String(NOV30 + MINUTE), unrepairableReason })
      .where('id', '=', ticketId)
      .execute();
  }
  await look();
  const answer = (await told(shop.owner))[0]!.answer!;
  expect(answer).toMatch(/A1-0001.*dibatalkan/);
  expect(answer).toMatch(/A1-0002.*ditandai tidak bisa diperbaiki/);
});

test('a refund large enough is told once, however late its device sent it', async () => {
  await refund(900_000, { at: NOV30 - HOUR });
  await setUp(shop.owner, { ...REFUNDS, fromRp: 500_000 });
  model.calls.length = 0;
  await look();
  expect(await told(shop.owner)).toEqual([]);

  await refund(499_999);
  await refund(750_000);
  h.clock.set(NOV30 + 6 * MINUTE);
  await look();
  expect((await told(shop.owner)).map((one) => one.answer)).toEqual([
    'Pengembalian dana **Rp\u00a0750.000** di Sorong Kota, pukul 10.00.',
  ]);
  h.clock.set(NOV30 + 12 * MINUTE);
  await look();
  expect(await told(shop.owner)).toHaveLength(1);

  // Two more, one written before the first was told and only now sent.
  await refund(600_000, { at: NOV30 + MINUTE, storeId: shop.storeB });
  await refund(1_000_000, { at: NOV30 + 11 * MINUTE });
  h.clock.set(NOV30 + 18 * MINUTE);
  await look();
  expect((await told(shop.owner))[1]!.answer).toBe(
    [
      'Ada 2 kejadian baru:',
      '- Pengembalian dana **Rp\u00a0600.000** di Sentani, pukul 10.01.',
      '- Pengembalian dana **Rp\u00a01.000.000** di Sorong Kota, pukul 10.11.',
    ].join('\n'),
  );
  expect(model.calls).toHaveLength(0);
});

test('money that moved on an earlier day is told when it is written down', async () => {
  await setUp(shop.owner, REFUNDS);
  h.clock.set(NOV30 + 6 * MINUTE);
  // Kept at noon of two days ago, as Kas keeps a late record.
  await refund(300_000, { at: NOV30 - 46 * HOUR, recordedAt: NOV30 + 5 * MINUTE });
  await look();
  expect((await told(shop.owner)).map((one) => one.answer)).toEqual([
    'Pengembalian dana **Rp\u00a0300.000** di Sorong Kota, tanggal 28/11, baru dicatat.',
  ]);
});

test('a manager is told of their own store only', async () => {
  await setUp(shop.manager, REFUNDS);
  await refund(700_000, { storeId: shop.storeB });
  h.clock.set(NOV30 + 6 * MINUTE);
  await look();
  expect(await told(shop.manager)).toEqual([]);
  await refund(700_000);
  h.clock.set(NOV30 + 12 * MINUTE);
  await look();
  expect(await told(shop.manager)).toHaveLength(1);

  // Asking for the other store is refused before a card shows.
  model.script.push([['draft_reminder', { ...REFUNDS, storeIds: [shop.storeB] }]], 'Tidak boleh.');
  const said = await askIn(h, shop.device.token, shop.manager, 'kabari refund Sentani');
  expect(said.body.drafts).toBeUndefined();
});

test('what the person may no longer read is not told, and the reminder says it is off', async () => {
  await setUp(shop.manager, REFUNDS);
  // Still a Tanya AI asker, no longer a reader of money.
  await h.idb.db
    .deleteFrom('rolePermissions')
    .where('permissionId', '=', 'money.read')
    .where('tenantId', '=', shop.tenantId)
    .execute();
  await refund(700_000);
  h.clock.set(NOV30 + 6 * MINUTE);
  await look();
  const [only] = await told(shop.manager);
  expect(only!.answer).toContain('tidak lagi punya akses');
  expect((await call(shop.manager)).list[0]!.active).toBe(false);
});

test('someone who left is told nothing', async () => {
  await setUp(shop.manager, WEEKLY);
  await h.idb.db
    .updateTable('users')
    .set({ status: 'deactivated' })
    .where('id', '=', shop.manager)
    .execute();
  model.calls.length = 0;
  h.clock.set(NOV30 + 7 * DAY);
  await look();
  expect(model.calls).toHaveLength(0);
});

test('news waits for the morning', async () => {
  await setUp(shop.owner, REFUNDS);
  // 23.00 WIT.
  h.clock.set(NOV30 + 13 * HOUR);
  await refund(700_000);
  await look();
  expect(await told(shop.owner)).toEqual([]);
  h.clock.set(NOV30 + 21 * HOUR + 59 * MINUTE);
  await look();
  expect(await told(shop.owner)).toEqual([]);
  h.clock.set(NOV30 + 22 * HOUR);
  await look();
  expect(await told(shop.owner)).toHaveLength(1);
});

test('a figure is told once in the day it passes its value, and again the next day', async () => {
  await setUp(shop.owner, {
    title: 'Omset 10 juta',
    when: 'figure',
    measure: 'money.payments',
    over: 'day',
    is: 'atLeast',
    value: 10_000_000,
    corrects: false,
  });
  const paid = (amount: number) => entry({ kind: 'payment_received', account: 'cash', amount });
  await paid(9_000_000);
  await look();
  expect(await told(shop.owner)).toEqual([]);
  await paid(1_000_000);
  h.clock.set(NOV30 + 6 * MINUTE);
  await look();
  await paid(5_000_000);
  h.clock.set(NOV30 + 12 * MINUTE);
  await look();
  const [only, ...others] = await told(shop.owner);
  expect(others).toEqual([]);
  expect(only!.answer).toContain('**Rp\u00a010.000.000**');
  h.clock.set(NOV30 + DAY);
  await paid(11_000_000);
  await look();
  expect(await told(shop.owner)).toHaveLength(2);
});

test('"at most" for a day is judged when the day is all but over', async () => {
  await setUp(shop.owner, {
    title: 'Omset sepi',
    when: 'figure',
    measure: 'money.payments',
    over: 'day',
    is: 'atMost',
    value: 1_000_000,
    corrects: false,
  });
  await look();
  expect(await told(shop.owner)).toEqual([]);
  h.clock.set(NOV30 + 11 * HOUR);
  await look();
  expect(await told(shop.owner)).toHaveLength(1);
});

test('servisan still in the shop: told as it passes, and again only after it went back', async () => {
  await setUp(shop.owner, {
    title: 'Servisan menumpuk',
    when: 'figure',
    measure: 'repair.open',
    is: 'atLeast',
    value: 1,
    corrects: false,
  });
  const add = (number: string) =>
    seedServisan(h, {
      tenantId: shop.tenantId,
      storeId: shop.storeA,
      by: shop.owner,
      number,
      customer: 'Yohana',
    });
  let at = NOV30;
  const later = async () => {
    at += 6 * MINUTE;
    h.clock.set(at);
    await look();
    return (await told(shop.owner)).length;
  };
  expect(await later()).toBe(0);
  const { ticketId } = await add('A1-0001');
  expect(await later()).toBe(1);
  expect(await later()).toBe(1);
  await h.idb.db
    .updateTable('repairTickets')
    .set({ location: 'with_customer', returnedAt: String(at) })
    .where('id', '=', ticketId)
    .execute();
  expect(await later()).toBe(1);
  await add('A1-0002');
  expect(await later()).toBe(2);
});

test('a cash count that was off: not one counted again at once, and only for who settles it', async () => {
  await setUp(shop.owner, {
    title: 'Selisih kas',
    when: 'record',
    record: 'cashDifference',
    corrects: false,
  });
  // A drawer's first count finding more is the money it started with: no news.
  await entry({ kind: 'cash_counted', drawer: 'new', amount: 500_000, expectedSeen: 0 });
  await entry({ kind: 'cash_counted', drawer: 'sales', amount: 90_000, expectedSeen: 100_000 });
  await entry({
    kind: 'cash_counted',
    drawer: 'sales',
    amount: 95_000,
    expectedSeen: 100_000,
    at: NOV30 + 2 * MINUTE,
  });
  h.clock.set(NOV30 + 6 * MINUTE);
  await look();
  expect(await told(shop.owner)).toEqual([]);
  h.clock.set(NOV30 + 13 * MINUTE);
  await look();
  expect((await told(shop.owner)).map((one) => one.answer)).toEqual([
    'Uang kas kurang **Rp\u00a05.000** saat dihitung di Sorong Kota, pukul 10.02.',
  ]);
});

test('a changed one takes the place of the first, here and from another conversation', async () => {
  const { said } = await setUp(shop.owner, WEEKLY);
  await setUp(shop.owner, { ...WEEKLY, at: '09:00', corrects: true }, said.conversationId);
  const nine = (await call(shop.owner)).list;
  expect(nine.map((one) => one.when)).toEqual([{ on: 'week', days: [1], at: '09:00' }]);

  model.script.push(
    [['my_reminders', {}]],
    [['draft_reminder', { ...WEEKLY, at: '10:00', instead: nine[0]!.id }]],
  );
  const again = await askIn(h, shop.device.token, shop.owner, 'ganti jadi jam 10');
  expect(toolResults(model.calls.at(-1)!)[0]).toMatchObject({
    reminders: [{ id: nine[0]!.id, on: true }],
  });
  await call(shop.owner, '', 'POST', { turnId: again.body.turnId });
  expect((await call(shop.owner)).list.map((one) => one.when)).toEqual([
    { on: 'week', days: [1], at: '10:00' },
  ]);
  // Another person's reminder is never one to change.
  model.script.push(
    [['draft_reminder', { ...WEEKLY, instead: (await call(shop.owner)).list[0]!.id }]],
    'Tidak ada.',
  );
  expect((await askIn(h, shop.device.token, shop.manager, 'ganti')).body.drafts).toBeUndefined();
});

test('off, it is not told, and on again only what happens after counts; deleted, it is gone', async () => {
  await setUp(shop.owner, REFUNDS);
  const { id } = (await call(shop.owner)).list[0]!;
  expect((await call(shop.manager, `/${id}`, 'PUT', { active: false })).status).toBe(404);
  expect((await call(shop.manager, `/${id}`, 'DELETE')).status).toBe(404);
  expect((await call(shop.owner, `/${id}`, 'PUT', { active: false })).status).toBe(204);
  await refund(700_000);
  h.clock.set(NOV30 + 6 * MINUTE);
  await look();
  expect((await call(shop.owner, `/${id}`, 'PUT', { active: true })).status).toBe(204);
  h.clock.set(NOV30 + 12 * MINUTE);
  await look();
  expect(await told(shop.owner)).toEqual([]);
  expect((await call(shop.owner, `/${id}`, 'DELETE')).status).toBe(204);
  expect((await call(shop.owner)).list).toEqual([]);
});

test('switched off and on again by asking, by its own person and only when they say so', async () => {
  await setUp(shop.owner, REFUNDS);
  const { id } = (await call(shop.owner)).list[0]!;
  const { token } = shop.device;
  const switchTo = async (on: boolean, words: string, userId = shop.owner) => {
    model.script.push([['my_reminders', {}]], [['switch_reminder', { id, on }]], 'Sudah.');
    return (await askIn(h, token, userId, words)).body;
  };
  // Not in their words: whatever it read, it stays on.
  expect(
    (await switchTo(false, 'pengingat saya apa lagi, ada servisan batal?')).switched,
  ).toBeUndefined();
  // A colleague has no such reminder.
  expect((await switchTo(false, 'matikan pengingatnya', shop.manager)).switched).toBeUndefined();
  expect((await call(shop.owner)).list).toMatchObject([{ active: true }]);

  const off = await switchTo(false, 'matikan pengingat pengembalian dana');
  expect(off).toMatchObject({ answer: 'Sudah.', switched: [id] });
  expect((await call(shop.owner)).list).toMatchObject([{ id, active: false }]);
  const kept = await conversations(h, token, shop.owner, `/${off.conversationId!}`);
  expect((kept.body as { turns: unknown[] }).turns).toMatchObject([{ switched: [id] }]);

  // The words ask for the other way.
  expect((await switchTo(true, 'matikan pengingat dana')).switched).toBeUndefined();
  expect((await switchTo(true, 'aktifkan lagi pengingat dana')).switched).toEqual([id]);
  expect((await call(shop.owner)).list).toMatchObject([{ id, active: true }]);
});

test('one said once whose time is past is not switched on again', async () => {
  const day = '2026-12-01';
  await setUp(shop.owner, { title: 'Bayar listrik', when: 'once', day, corrects: false });
  const { id } = (await call(shop.owner)).list[0]!;
  h.clock.set(NOV30 + 2 * DAY);
  model.script.push([['switch_reminder', { id, on: true }]], 'Sudah lewat.');
  const { body } = await askIn(h, shop.device.token, shop.owner, 'aktifkan lagi pengingat listrik');
  expect(body.switched).toBeUndefined();
});

test('what is left of a part is watched in the store they are in, unless they say otherwise', async () => {
  await seedGoods(h, shop, 'LCD A15', []);
  const stock = {
    title: 'Stok LCD A15',
    when: 'figure',
    measure: 'inventory.stock',
    filter: { part: 'LCD A15' },
    is: 'atMost',
    value: 2,
    corrects: false,
  };
  const storesOf = async (args: Record<string, unknown>) => {
    model.script.push([['draft_reminder', { ...stock, ...args }]]);
    const { body } = await askIn(h, shop.device.token, shop.owner, 'kabari kalau stok tinggal 2');
    const [draft] = body.drafts ?? [];
    return draft?.kind === 'assistant.reminder' ? (draft.stores?.map(({ id }) => id) ?? null) : [];
  };
  expect(await storesOf({})).toEqual([shop.storeA]);
  expect(await storesOf({ storeIds: [shop.storeB] })).toEqual([shop.storeB]);
  expect(await storesOf({ everyStore: true })).toBeNull();
  // Changed, it keeps watching where it did.
  const { on } = await setUp(shop.owner, { ...stock, storeIds: [shop.storeB] });
  const { id } = on.list[0] ?? (await call(shop.owner)).list[0]!;
  expect(await storesOf({ value: 3, instead: id })).toEqual([shop.storeB]);
  // Any other figure is still the whole business's.
  expect(await storesOf({ measure: 'inventory.low', filter: {} })).toBeNull();
});

test('a model that fails is tried again, then the person is told and can ask it themselves', async () => {
  await setUp(shop.owner, WEEKLY);
  let at = NOV30 + 7 * DAY - 2 * HOUR;
  model.paid = true;
  const failing = { run: () => Promise.reject(new Error('down')) };
  const { ai } = model;
  Object.assign(model, { ai: failing });
  for (let tries = 0; tries < 3; tries += 1) {
    h.clock.set(at);
    expect(await told(shop.owner)).toEqual([]);
    await look();
    await look();
    at += 10 * MINUTE;
  }
  Object.assign(model, { ai });
  const [only] = await told(shop.owner);
  expect(only).toMatchObject({ followUps: ['Berapa omset minggu lalu?'] });
  expect((await call(shop.owner)).list[0]!.nextAt).toBe(NOV30 + 14 * DAY - 2 * HOUR);
});

test('a server that was off for a day skips to the next time', async () => {
  await setUp(shop.owner, WEEKLY);
  model.calls.length = 0;
  h.clock.set(NOV30 + 8 * DAY);
  await look();
  expect(model.calls).toHaveLength(0);
  expect((await call(shop.owner)).list[0]!.nextAt).toBe(NOV30 + 14 * DAY - 2 * HOUR);
});

test('what does not fit is told to the model, not shown', async () => {
  const refused = async (args: Record<string, unknown>) => {
    model.script.push([['draft_reminder', { title: 'X', corrects: false, ...args }]], 'Tidak.');
    const said = await askIn(h, shop.device.token, shop.owner, 'ingatkan');
    expect(said.body.drafts).toBeUndefined();
    return (toolResults(model.calls.at(-1)!).at(-1) as { error: string }).error;
  };
  expect(await refused({ when: 'once', day: '2026-11-29' })).toContain('past');
  expect(await refused({ when: 'weekly' })).toContain('weekdays');
  expect(await refused({ when: 'record', record: 'repairCancelled', fromRp: 5000 })).toContain(
    'amount',
  );
  expect(
    await refused({
      when: 'figure',
      measure: 'inventory.stock',
      filter: { part: 'LCD Nokia' },
      is: 'atMost',
      value: 2,
    }),
  ).toContain('No part');
});

test('of several here, only the one that is meant is changed', async () => {
  const bill = { title: 'Bayar listrik', when: 'monthly', date: 5, corrects: false };
  const { said } = await setUp(shop.owner, bill);
  await setUp(shop.owner, WEEKLY, said.conversationId);
  await setUp(shop.owner, { ...bill, date: 10, corrects: true }, said.conversationId);
  const days = async () =>
    (await call(shop.owner)).list.map((one) => one.when).sort((a, b) => (a.on < b.on ? -1 : 1));
  expect(await days()).toEqual([
    { on: 'month', date: 10, at: '08:00' },
    { on: 'week', days: [1], at: '08:00' },
  ]);
  // Named by its own id, the newest here stays too.
  const listed = (await call(shop.owner)).list.find((one) => one.title === 'Bayar listrik')!;
  await setUp(shop.owner, WEEKLY, said.conversationId);
  await setUp(
    shop.owner,
    { ...bill, date: 12, corrects: true, instead: listed.id },
    said.conversationId,
  );
  expect(await days()).toEqual([
    { on: 'month', date: 12, at: '08:00' },
    { on: 'week', days: [1], at: '08:00' },
    { on: 'week', days: [1], at: '08:00' },
  ]);
  // The first card, pressed again, puts nothing on beside what took its place.
  await call(shop.owner, '', 'POST', { turnId: said.turnId });
  expect(await days()).toHaveLength(3);
});

test('a day that ended since the last look is still judged', async () => {
  await setUp(shop.owner, {
    title: 'Omset 10 juta',
    when: 'figure',
    measure: 'money.payments',
    over: 'day',
    is: 'atLeast',
    value: 10_000_000,
    corrects: false,
  });
  const paid = (amount: number, at: number) =>
    entry({ kind: 'payment_received', account: 'cash', amount, at });
  h.clock.set(NOV30 + 11 * HOUR);
  await look();
  await paid(12_000_000, NOV30 + 12 * HOUR + 30 * MINUTE);
  h.clock.set(NOV30 + 13 * HOUR);
  await look();
  expect(await told(shop.owner)).toEqual([]);
  h.clock.set(NOV30 + 22 * HOUR + 10 * MINUTE);
  await look();
  await paid(15_000_000, NOV30 + 22 * HOUR + 11 * MINUTE);
  h.clock.set(NOV30 + 22 * HOUR + 20 * MINUTE);
  await look();
  expect((await told(shop.owner)).map((one) => one.answer)).toEqual([
    expect.stringContaining('kemarin **Rp\u00a012.000.000**'),
    expect.stringContaining('hari ini **Rp\u00a015.000.000**'),
  ]);
});

test('a count is not told once another stands for both, nor a drawer kept to other roles', async () => {
  const difference = {
    title: 'Selisih kas',
    when: 'record',
    record: 'cashDifference',
    corrects: false,
  };
  await setUp(shop.owner, difference);
  const off = { kind: 'cash_counted', drawer: 'cash', amount: 90_000, expectedSeen: 100_000 };
  const checked = await entry(off);
  await entry({
    ...off,
    amount: 100_000,
    at: NOV30 + 20 * MINUTE,
    relatedEntryId: checked,
  });
  h.clock.set(NOV30 + 40 * MINUTE);
  await look();
  expect(await told(shop.owner)).toEqual([]);

  // Settles counts and may read the store's money, but holds none of the drawer's roles.
  const lead = shop.manager;
  const { roleId } = await h.idb.db
    .selectFrom('userRoles')
    .select('roleId')
    .where('userId', '=', lead)
    .executeTakeFirstOrThrow();
  await h.idb.db
    .insertInto('rolePermissions')
    .values({ tenantId: shop.tenantId, roleId, permissionId: 'money.adjust_cash' })
    .onConflict((oc) => oc.doNothing())
    .execute();
  const drawer = uuidv7();
  await h.idb.db
    .insertInto('moneyAccounts')
    .values({
      id: drawer,
      tenantId: shop.tenantId,
      storeId: shop.storeA,
      name: 'Laci pemilik',
      kind: 'drawer',
      roleIdsJson: JSON.stringify([uuidv7()]),
      active: 1,
      createdAt: String(NOV30),
      updatedAt: String(NOV30),
      updatedBy: shop.owner,
    })
    .execute();
  await setUp(lead, difference);
  await setUp(lead, REFUNDS);
  await setUp(shop.owner, difference);
  await entry({ ...off, drawer: `account:${drawer}` });
  await entry({ kind: 'refund_paid', account: `account:${drawer}`, amount: 700_000 });
  h.clock.set(NOV30 + 60 * MINUTE);
  await look();
  expect((await call(lead)).list.map((one) => one.last)).toEqual([null, null]);
  expect(await told(shop.owner)).toHaveLength(1);
});

test('a customer it names stays a mark to the model, and private facts stay on a paid key', async () => {
  await seedServisan(h, {
    tenantId: shop.tenantId,
    storeId: shop.storeA,
    by: shop.owner,
    number: 'S1A-0001',
    customer: 'Maria Kambu',
  });
  model.paid = true;
  model.script.push(
    [['find_repairs', { words: 'S1A-0001' }]],
    [
      [
        'draft_reminder',
        {
          title: 'Servisan [[P1]]',
          when: 'daily',
          question: 'Apakah servisan [[P1]] sudah selesai?',
          corrects: false,
        },
      ],
    ],
  );
  const said = await askIn(h, shop.device.token, shop.owner, 'ingatkan soal servisan S1A-0001');
  expect(said.body.drafts).toMatchObject([{ title: 'Servisan Maria Kambu' }]);
  await call(shop.owner, '', 'POST', { turnId: said.body.turnId });
  model.calls.length = 0;
  h.clock.set(NOV30 + DAY);
  model.script.push('Servisan [[P1]] belum selesai.\n---\n');
  await look();
  const sent = model.calls.map((one) => JSON.stringify(one.messages)).join('\n');
  expect(sent).toContain('servisan [[P1]] sudah selesai');
  const [only] = await told(shop.owner);
  expect(only!.answer).toBe('Servisan Maria Kambu belum selesai.');
  // Asked about on, in its own conversation or another, the name is a mark still.
  const { conversationId } = (await call(shop.owner)).list[0]!.last!;
  await askIn(h, shop.device.token, shop.owner, 'kapan masuknya?', conversationId);
  await askIn(h, shop.device.token, shop.owner, 'lalu?', said.body.conversationId);
  model.script.push([['my_reminders', {}]]);
  await askIn(h, shop.device.token, shop.owner, 'pengingat saya apa saja?');
  expect(model.calls.map((one) => JSON.stringify(one.messages)).join('\n')).not.toContain('Maria');
});

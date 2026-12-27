// What Tanya AI reads as the app's own screens do (docs/ai.md, "What it can look up"): the same
// figures on the server's tables, and never past what the person may open themselves.
import { afterEach, beforeEach, expect, test } from 'vitest';

import { PAY, seedAppRecords } from '../../../eval/app-records.js';
import { uuidv7 } from '../../../src/uuidv7.js';
import { grantRole } from '../oplog/helpers.js';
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

const LCD = 'LCD Samsung A15';

let h: IdentityHarness;
let model: ScriptedAi;
let shop: Awaited<ReturnType<typeof askShop>>;
let staff: [string, string];

beforeEach(async () => {
  model = scriptedAi();
  h = await makeIdentityHarness({ deps: () => ({ ai: model.ai }) });
  h.clock.set(NOV30);
  shop = await askShop(h);
  staff = [await shop.person('Andi', 'technician'), await shop.person('Beni', 'technician')];
  const [item, supplier] = [uuidv7(), uuidv7()];
  const long = String(NOV30 - 60 * 86_400_000);
  const kept = { createdBy: shop.owner, createdAt: long, updatedBy: shop.owner, updatedAt: long };
  await h.idb.db
    .insertInto('inventoryItems')
    .values({
      id: item,
      tenantId: shop.tenantId,
      name: LCD,
      nameAuto: 0,
      archived: 0,
      fieldValues: '{}',
      ...kept,
    })
    .execute();
  await h.idb.db
    .insertInto('purchasingSuppliers')
    .values({ id: supplier, tenantId: shop.tenantId, name: 'Sumber Jaya', archived: 0, ...kept })
    .execute();
  await h.idb.db
    .insertInto('inventoryMovements')
    .values({
      id: uuidv7(),
      tenantId: shop.tenantId,
      storeId: shop.storeA,
      itemId: item,
      kind: 'received',
      qty: 20,
      at: long,
      userId: shop.owner,
      place: 'stock',
    })
    .execute();
  await seedAppRecords(h.idb.db, shop.tenantId, {
    stores: [shop.storeA, shop.storeB],
    owner: shop.owner,
    asker: shop.manager,
    staff,
    item: { id: item, name: LCD },
    supplier,
    now: NOV30,
  });
});
afterEach(async () => {
  await h.close();
});

interface Read {
  readonly error?: string;
  readonly found: number;
  readonly rows: Record<string, unknown>[];
  readonly [more: string]: unknown;
}

/** What one tool answers the model when this person asks. */
async function reads(userId: string, tool: string, args: object): Promise<Read> {
  model.script.push([[tool, args]]);
  const { status } = await askIn(h, shop.device.token, userId, 'x');
  expect(status).toBe(200);
  return toolResults(model.calls.at(-1)!).at(-1) as Read;
}

test("an owner reads everyone's pay and kasbon as Gaji counts them", async () => {
  const now = await reads(shop.owner, 'staff_pay', { whose: 'staff' });
  expect(now).toMatchObject({
    month: '2026-11',
    totalSalaryRp: PAY.salaries[0] + PAY.salaries[1],
    totalKasbonRp: PAY.kasbon,
  });
  expect(now.rows.map((row) => row['title'])).toEqual(['Andi', 'Beni']);
  expect(now.rows[0]).toMatchObject({
    store: 'Sorong Kota',
    status: 'Belum dibayar',
    'Gaji per bulan': PAY.salaries[0],
    'Sisa kasbon': PAY.kasbon,
  });
  const before = await reads(shop.owner, 'staff_pay', {
    whose: 'staff',
    name: 'pak andi',
    month: '2026-10',
  });
  expect(before.rows).toEqual([
    expect.objectContaining({
      title: 'Andi',
      'Total dibayar': PAY.paidLastMonth,
      status: 'Sudah dibayar',
      'Dipotong kasbon': PAY.installment,
    }),
  ]);
  // What is owed is as of now, so a month gone by does not say it.
  expect(before.rows[0]).not.toHaveProperty('Sisa kasbon');
});

test('a Manajer reads kasbon and never a salary', async () => {
  const pay = await reads(shop.manager, 'staff_pay', { whose: 'staff' });
  expect(pay.rows).toEqual([
    {
      title: 'Andi',
      store: 'Sorong Kota',
      'Sisa kasbon': PAY.kasbon,
      'Cicilan per bulan': PAY.installment,
    },
  ]);
  expect(pay['salaryAndCommissionNotAllowedIn']).toEqual(['Sorong Kota']);
  expect(pay).not.toHaveProperty('totalSalaryRp');
  expect(JSON.stringify(pay)).not.toContain(String(PAY.salaries[0]));
  expect(
    (await reads(shop.manager, 'staff_pay', { whose: 'staff', month: '2026-10' })).error,
  ).toMatch(/only as it stands now/);
  // Their own pay is theirs to read, and says nothing of anyone else's.
  const own = await reads(shop.manager, 'staff_pay', { whose: 'mine' });
  expect(own.rows).toEqual([
    expect.objectContaining({ title: 'Gaji Anda', facts: ['Gaji belum diatur'] }),
  ]);
});

const DAY = 86_400_000;
const terms = (userId: string, salary: number, setAt: number) =>
  h.idb.db
    .insertInto('payTerms')
    .values({
      tenantId: shop.tenantId,
      storeId: shop.storeA,
      id: uuidv7(),
      userId,
      salary: String(salary),
      commissionTenths: null,
      setAt: String(setAt),
      setBy: shop.owner,
    })
    .execute();

test('someone who left still owes their kasbon, and a month they were paid stays theirs', async () => {
  await h.idb.db
    .updateTable('users')
    .set({ status: 'deactivated' })
    .where('id', '=', staff[0])
    .execute();
  const now = await reads(shop.owner, 'staff_pay', { whose: 'staff', name: 'andi' });
  expect(now['totalKasbonRp']).toBe(PAY.kasbon);
  expect(now.rows[0]!['facts']).toEqual(['Sudah tidak bekerja']);
  const before = await reads(shop.owner, 'staff_pay', { whose: 'staff', month: '2026-10' });
  expect(before['totalPaidRp']).toBe(PAY.paidLastMonth);
  // Whoever keeps only kasbon is told of it too.
  const kasbon = await reads(shop.manager, 'staff_pay', { whose: 'staff' });
  expect(kasbon['totalKasbonRp']).toBe(PAY.kasbon);
});

test('a month gone by has the salaries of that month', async () => {
  await terms(staff[1], 4_500_000, NOV30 - 5 * DAY);
  await terms(shop.cashier, 2_000_000, NOV30 - 5 * DAY);
  const before = await reads(shop.owner, 'staff_pay', { whose: 'staff', month: '2026-10' });
  // The cashier had no salary yet.
  expect(before.rows.map((row) => [row['title'], row['Gaji per bulan']])).toEqual([
    ['Andi', PAY.salaries[0]],
    ['Beni', PAY.salaries[1]],
  ]);
  const now = await reads(shop.owner, 'staff_pay', { whose: 'staff' });
  expect(now['totalSalaryRp']).toBe(PAY.salaries[0] + 4_500_000 + 2_000_000);
});

test('kasbon a reader of pay may not see is said to be closed to them, never nothing', async () => {
  const reader = await seedUser(h, {
    tenantId: shop.tenantId,
    name: 'P',
    storeIds: [shop.storeA],
    roleKeys: ['technician'],
  });
  await grantRole(h.idb.db, {
    tenantId: shop.tenantId,
    userId: reader,
    roleId: uuidv7(),
    roleName: 'Pembaca gaji',
    permissionIds: ['pay.read', 'platform.ai_ask'],
  });
  const seen = await reads(reader, 'staff_pay', { whose: 'staff' });
  expect(seen).toMatchObject({ kasbonNotAllowedIn: ['Sorong Kota', 'Sentani'] });
  expect(seen).not.toHaveProperty('totalKasbonRp');
  expect(seen.rows[0]).not.toHaveProperty('Sisa kasbon');
});

test('someone at work in one store is not missing in another', async () => {
  const both = await seedUser(h, {
    tenantId: shop.tenantId,
    name: 'Dua',
    storeIds: [shop.storeA, shop.storeB],
    roleKeys: ['technician'],
  });
  const clock = (storeId: string, userId: string, at: number) => ({
    id: uuidv7(),
    tenantId: shop.tenantId,
    storeId,
    userId,
    kind: 'in' as const,
    at: String(at),
    photoJson: '{}',
  });
  await h.idb.db
    .insertInto('payAttendance')
    .values([
      clock(shop.storeB, both, NOV30 - 3 * DAY),
      clock(shop.storeA, both, NOV30 - DAY),
      clock(shop.storeB, staff[0], NOV30 - DAY),
      clock(shop.storeA, both, NOV30),
    ])
    .execute();
  const day = async (date: string) =>
    (await reads(shop.owner, 'attendance', { from: date, to: date })).rows
      .filter((row) => row['title'] === 'Dua')
      .map((row) => [row['store'], row['status']]);
  expect(await day('2026-11-30')).toEqual([['Sorong Kota', expect.anything()]]);
  expect(await day('2026-11-29')).toEqual([['Sorong Kota', expect.anything()]]);
  const there = await reads(shop.owner, 'attendance', {
    from: '2026-11-30',
    to: '2026-11-30',
    storeIds: [shop.storeB],
  });
  expect(there['atAnotherStoreThatDay']).toEqual(['Dua']);
  const month = await reads(shop.owner, 'attendance', { from: '2026-11-01', to: '2026-11-30' });
  expect(month.rows.filter((row) => row['title'] === 'Dua')).toEqual([
    expect.objectContaining({ 'Hari tidak masuk': 0 }),
    expect.objectContaining({ 'Hari tidak masuk': 0 }),
  ]);
});

test('a long stock history is added up whole, and its older days are found', async () => {
  const item = await h.idb.db.selectFrom('inventoryItems').select('id').executeTakeFirstOrThrow();
  await h.idb.db
    .insertInto('inventoryMovements')
    .values(
      Array.from({ length: 130 }, (_, i) => ({
        id: uuidv7(),
        tenantId: shop.tenantId,
        storeId: shop.storeA,
        itemId: item.id,
        kind: 'sold',
        qty: -1,
        at: String(NOV30 - i * 60_000),
        userId: shop.owner,
        place: 'stock',
      })),
    )
    .execute();
  const all = await reads(shop.owner, 'stock_moves', { words: 'lcd a15' });
  expect(all['changes']).toMatchObject({ sold: { times: 130, pieces: -130 } });
  const before = await reads(shop.owner, 'stock_moves', {
    words: 'lcd a15',
    from: '2026-10-01',
    to: '2026-10-31',
  });
  expect(before['changes']).toEqual({ received: { times: 1, pieces: 20 } });
});

test('attendance: one day says who is late or not in yet, several add up each person', async () => {
  const cashier = 'K';
  const day = await reads(shop.manager, 'attendance', { from: '2026-11-30', to: '2026-11-30' });
  const of = (read: Read, name: string) => read.rows.find((row) => row['title'] === name);
  expect(of(day, 'Andi')).toEqual({
    title: 'Andi',
    store: 'Sorong Kota',
    facts: [expect.stringContaining('07.55')],
  });
  expect(of(day, 'Beni')).toMatchObject({ status: expect.stringContaining('Terlambat') as string });
  expect(of(day, cashier)).toMatchObject({ status: 'Belum absen' });
  // Owners are not on the list.
  expect(of(day, 'O')).toBeUndefined();
  // Those with something to look at first, and how many there are of each.
  expect(day.rows.at(-1)!['title']).toBe('Andi');
  expect(day['counts']).toEqual({
    'Sorong Kota': { came: 2, late: 1, onLeave: 0, dayOff: 0, missing: 0, notInYet: 2 },
  });

  const yesterday = await reads(shop.manager, 'attendance', {
    from: '2026-11-29',
    to: '2026-11-29',
  });
  expect(of(yesterday, 'Beni')).toMatchObject({ status: 'Tidak masuk' });

  const days = await reads(shop.manager, 'attendance', { from: '2026-11-01', to: '2026-11-30' });
  expect(of(days, 'Beni')).toMatchObject({
    'Hari masuk': 2,
    'Kali terlambat': 2,
    'Hari tidak masuk': 1,
  });
  expect(of(days, 'Andi')).toEqual({
    title: 'Andi',
    store: 'Sorong Kota',
    'Hari masuk': 3,
    'Kali terlambat': 0,
    'Hari tidak masuk': 0,
    'Menit kerja': 1084,
  });
  expect(
    (await reads(shop.manager, 'attendance', { from: '2026-01-01', to: '2026-11-30' })).error,
  ).toMatch(/at most/i);
});

test('attendance: a weekly day off is not a missed day, and a clock added afterwards counts', async () => {
  // The 29th is a Sunday: Beni is off on Sundays, and the cashier forgot to clock in on it.
  const cashier = await h.idb.db
    .selectFrom('users')
    .select('id')
    .where('name', '=', 'K')
    .executeTakeFirstOrThrow();
  await h.idb.db
    .insertInto('paySchedules')
    .values({
      id: uuidv7(),
      tenantId: shop.tenantId,
      storeId: shop.storeA,
      userId: staff[1],
      weekJson: JSON.stringify([null, null, null, null, null, null, 'off']),
      setBy: shop.owner,
      setAt: String(NOV30 - 20 * DAY),
    })
    .execute();
  await h.idb.db
    .insertInto('payClockCorrections')
    .values({
      id: uuidv7(),
      tenantId: shop.tenantId,
      storeId: shop.storeA,
      userId: cashier.id,
      kind: 'in',
      at: String(NOV30 - DAY),
      note: 'Lupa absen',
      createdBy: shop.owner,
      createdAt: String(NOV30),
    })
    .execute();
  const day = await reads(shop.manager, 'attendance', { from: '2026-11-29', to: '2026-11-29' });
  const of = (read: Read, name: string) => read.rows.find((row) => row['title'] === name);
  expect(of(day, 'Beni')).toMatchObject({ status: 'Hari libur' });
  expect(of(day, 'K')?.['status']).not.toBe('Tidak masuk');
  expect(day['counts']).toMatchObject({ 'Sorong Kota': { dayOff: 1 } });
  const month = await reads(shop.manager, 'attendance', { from: '2026-11-01', to: '2026-11-30' });
  expect(of(month, 'Beni')).toMatchObject({ 'Hari masuk': 2, 'Hari tidak masuk': 0 });
});

test('attendance: nobody is waited for on a closed date, and a late night is no next day at work', async () => {
  const cashier = await h.idb.db
    .selectFrom('users')
    .select('id')
    .where('name', '=', 'K')
    .executeTakeFirstOrThrow();
  const clock = (storeId: string, kind: 'in' | 'out', at: number) => ({
    id: uuidv7(),
    tenantId: shop.tenantId,
    storeId,
    userId: cashier.id,
    kind,
    at: String(at),
    photoJson: '{}',
  });
  // In at 15.00 on the 28th, home at 00.30 on the 29th.
  const start = Date.parse('2026-11-28T00:00:00+09:00');
  const HOUR = 3_600_000;
  await h.idb.db
    .insertInto('payAttendance')
    .values([
      clock(shop.storeA, 'in', start + 15 * HOUR),
      clock(shop.storeA, 'out', start + 24.5 * HOUR),
    ])
    .execute();
  const of = (read: Read, name: string) => read.rows.find((row) => row['title'] === name);
  const day = async (date: string) => reads(shop.manager, 'attendance', { from: date, to: date });
  expect(of(await day('2026-11-28'), 'K')?.['facts']).toEqual([expect.stringContaining('00.30')]);
  expect(of(await day('2026-11-29'), 'K')).toMatchObject({ status: 'Tidak masuk' });

  await h.idb.db
    .insertInto('repairStoreClosures')
    .values({
      id: uuidv7(),
      tenantId: shop.tenantId,
      storeId: shop.storeA,
      fromDay: '2026-11-30',
      toDay: '2026-11-30',
      note: null,
      createdBy: shop.owner,
      createdAt: String(NOV30),
    })
    .execute();
  const today = await day('2026-11-30');
  expect(of(today, 'K')).toMatchObject({ status: 'Toko tutup' });
  expect(today['counts']).toMatchObject({ 'Sorong Kota': { notInYet: 0 } });
});

test('attendance: who left is counted up to that day, and who joined another store from then on', async () => {
  // Beni came on the 28th and today, and not on the 29th.
  const month = async () =>
    (await reads(shop.manager, 'attendance', { from: '2026-11-01', to: '2026-11-30' })).rows.find(
      (row) => row['title'] === 'Beni',
    )?.['Hari tidak masuk'];
  const elsewhere = (joinedAt: number) =>
    h.idb.db
      .insertInto('userStores')
      .values({
        userId: staff[1],
        storeId: shop.storeB,
        tenantId: shop.tenantId,
        joinedAt: String(joinedAt),
      })
      .onConflict((row) =>
        row.columns(['userId', 'storeId']).doUpdateSet({ joinedAt: String(joinedAt) }),
      )
      .execute();
  expect(await month()).toBe(1);
  await elsewhere(NOV30);
  expect(await month()).toBe(1);
  // At both stores on the 29th: missing when they came in at neither, as on Absensi.
  await elsewhere(NOV30 - 2 * DAY);
  expect(await month()).toBe(1);
  await h.idb.db
    .insertInto('payAttendance')
    .values({
      id: uuidv7(),
      tenantId: shop.tenantId,
      storeId: shop.storeB,
      userId: staff[1]!,
      kind: 'in',
      at: String(Date.parse('2026-11-29T08:00:00+09:00')),
      photoJson: '{}',
    })
    .execute();
  expect(await month()).toBe(0);
  await h.idb.db.deleteFrom('userStores').where('storeId', '=', shop.storeB).execute();

  await h.idb.db
    .updateTable('users')
    .set({ status: 'deactivated' })
    .where('id', '=', staff[1])
    .execute();
  const role = await h.idb.db
    .selectFrom('userRoles')
    .select('roleId')
    .where('userId', '=', staff[1])
    .executeTakeFirstOrThrow();
  await h.idb.db
    .insertInto('staffDepartures')
    .values({
      tenantId: shop.tenantId,
      userId: staff[1],
      storeId: shop.storeA,
      leftAt: String(NOV30),
      roleIds: [role.roleId],
    })
    .execute();
  expect(await month()).toBe(1);
  // Nobody waits for them any more.
  const today = await reads(shop.manager, 'attendance', { from: '2026-11-30', to: '2026-11-30' });
  expect(today['counts']).toMatchObject({ 'Sorong Kota': { notInYet: 2 } });
});

test('attendance: a day never closed says so, and after midnight the evening shift is still on', async () => {
  const cashier = await h.idb.db
    .selectFrom('users')
    .select('id')
    .where('name', '=', 'K')
    .executeTakeFirstOrThrow();
  const clock = (kind: 'in' | 'out', at: string) => ({
    id: uuidv7(),
    tenantId: shop.tenantId,
    storeId: shop.storeA,
    userId: cashier.id,
    kind,
    at: String(Date.parse(at)),
    photoJson: '{}',
  });
  await h.idb.db
    .insertInto('payAttendance')
    .values([clock('in', '2026-11-28T08:05:00+09:00'), clock('in', '2026-11-30T17:00:00+09:00')])
    .execute();
  const day = async (date: string) => {
    const read = await reads(shop.manager, 'attendance', { from: date, to: date });
    return { k: read.rows.find((row) => row['title'] === 'K'), counts: read['counts'] };
  };
  expect((await day('2026-11-28')).k).toMatchObject({ status: 'Belum absen pulang' });
  h.clock.set(Date.parse('2026-12-01T01:00:00+09:00'));
  const night = await day('2026-12-01');
  expect(night.k?.['facts']).toEqual([expect.stringContaining('17.00')]);
  // Whoever else did not clock out is no longer here.
  expect(night.counts).toMatchObject({ 'Sorong Kota': { missing: 0 } });
  h.clock.set(Date.parse('2026-12-01T09:00:00+09:00'));
  expect((await day('2026-12-01')).k).toMatchObject({ status: 'Belum absen' });
});

test('a request to approve shows to who may answer it and who asked', async () => {
  const waiting = await reads(shop.owner, 'find_approvals', { which: 'waiting' });
  expect(waiting.rows).toEqual([
    {
      title: 'Kasbon',
      store: 'Sorong Kota',
      day: '2026-11-30',
      Rp: PAY.asked,
      status: 'Menunggu',
      facts: ['Beni', 'Diminta oleh M', '30 Nov', 'Alasan: Biaya berobat'],
    },
  ]);
  expect(waiting).toMatchObject({ forThisPersonToAnswer: 1, theirOwn: 0 });
  // Whoever asked cannot answer it: it is said to be their own.
  const own = await reads(shop.manager, 'find_approvals', { which: 'waiting' });
  expect(own).toMatchObject({ found: 1, forThisPersonToAnswer: 0, theirOwn: 1 });
  expect(own.rows[0]!['facts']).toContain('Anda yang meminta');
  expect((await reads(shop.owner, 'find_approvals', { which: 'mine' })).found).toBe(0);
  expect((await reads(shop.manager, 'find_approvals', { which: 'mine' })).found).toBe(1);
});

test('goods: the stock history, a Kiriman, an order, a return and a count', async () => {
  const moves = await reads(shop.owner, 'stock_moves', { words: 'lcd a15' });
  expect(moves).toMatchObject({ item: LCD, stockNow: { 'Sorong Kota': 15, Sentani: 3 }, found: 3 });
  expect(moves.rows.map((row) => row['change'])).toEqual([3, -5, 20]);
  expect(moves.rows[1]!['title']).toContain('KR-A1-0001');

  const [transfer, ...more] = (await reads(shop.owner, 'find_transfers', { which: 'open' })).rows;
  // On both stores' lists, it is one Kiriman.
  expect(more).toEqual([]);
  expect(transfer).toMatchObject({
    title: 'Sorong Kota ke Sentani',
    pieces: 5,
    status: '2 dari 5 buah belum sampai',
    facts: ['KR-A1-0001', 'Dikirim 27 Nov', 'Pengirim O'],
    lines: [`5 buah ${LCD}`],
  });

  const orders = await reads(shop.owner, 'find_orders', { which: 'open', words: 'sumber' });
  expect(orders.rows).toEqual([
    expect.objectContaining({ title: 'Sumber Jaya', pieces: 10, lines: [`10 buah ${LCD}`] }),
  ]);
  // Once some of it came, it is still told, with what may yet be undone looked up on the way.
  const order = await h.idb.db.selectFrom('purchasingOrders').selectAll().executeTakeFirstOrThrow();
  const ordered = await h.idb.db
    .selectFrom('inventoryItems')
    .select('id')
    .where('name', '=', LCD)
    .executeTakeFirstOrThrow();
  const receiptId = uuidv7();
  const received = { tenantId: shop.tenantId, orderId: order.id };
  await h.idb.db
    .insertInto('purchasingReceipts')
    .values({
      ...received,
      id: receiptId,
      storeId: order.storeId,
      userId: shop.owner,
      at: String(NOV30),
    })
    .execute();
  await h.idb.db
    .insertInto('purchasingReceiptLines')
    .values({ ...received, receiptId, position: 0, itemId: ordered.id, qty: 4 })
    .execute();
  const came = await reads(shop.owner, 'find_orders', { which: 'open', words: 'sumber' });
  expect(came.rows).toEqual([expect.objectContaining({ title: 'Sumber Jaya', pieces: 10 })]);
  const returns = await reads(shop.owner, 'find_returns', { which: 'open' });
  expect(returns.rows).toEqual([
    expect.objectContaining({
      pieces: 2,
      status: 'Di supplier',
      facts: ['RT-A1-0001', 'Dikirim 24 Nov', 'Layar bergaris'],
    }),
  ]);
  const opnames = await reads(shop.owner, 'find_opnames', {});
  expect(opnames.rows).toEqual([
    expect.objectContaining({
      title: 'SO-A1-0001',
      status: 'Menunggu persetujuan',
      lines: [`${LCD}, kurang 2`],
      Kurang: 2,
    }),
  ]);
});

test('a Kiriman with only broken pieces open says so, not that nothing is missing', async () => {
  const { id: transferId, toStoreId } = await h.idb.db
    .selectFrom('inventoryTransfers')
    .select(['id', 'toStoreId'])
    .executeTakeFirstOrThrow();
  const { itemId } = await h.idb.db
    .selectFrom('inventoryTransferLines')
    .select('itemId')
    .where('transferId', '=', transferId)
    .executeTakeFirstOrThrow();
  const damageId = uuidv7();
  await h.idb.db
    .insertInto('inventoryTransferDamages')
    .values({
      id: damageId,
      tenantId: shop.tenantId,
      storeId: toStoreId,
      transferId,
      photo: '{}',
      at: String(NOV30),
      userId: shop.owner,
    })
    .execute();
  await h.idb.db
    .insertInto('inventoryTransferDamageLines')
    .values({ damageId, tenantId: shop.tenantId, transferId, itemId, position: 0, qty: 2 })
    .execute();
  const [transfer] = (await reads(shop.owner, 'find_transfers', { which: 'open' })).rows;
  expect(transfer).toMatchObject({ status: 'Ada yang rusak' });
});

test('a store or a tool outside what they hold is refused, not answered with nothing', async () => {
  const ask = (tool: string, args: object) => reads(shop.manager, tool, args);
  for (const [tool, args] of [
    ['staff_pay', { whose: 'staff' }],
    ['attendance', { from: '2026-11-30', to: '2026-11-30' }],
    ['find_approvals', { which: 'waiting' }],
    ['stock_moves', { words: 'lcd' }],
    ['find_transfers', { which: 'all' }],
    ['find_opnames', {}],
    ['find_orders', { which: 'open' }],
  ] as const) {
    expect((await ask(tool, { ...args, storeIds: [shop.storeB] })).error, tool).toMatch(
      /not allowed/,
    );
  }
  // Belanja's returns are read by whoever buys: a Manajer does not.
  expect((await ask('find_returns', { which: 'open' })).error).toMatch(/not allowed/);
});

test("another business's people and goods are never found", async () => {
  const other = await askShop(h);
  const pay = async (tool: string, args: object) => {
    model.script.push([[tool, args]]);
    await askIn(h, other.device.token, other.owner, 'x');
    return toolResults(model.calls.at(-1)!).at(-1) as Read;
  };
  expect((await pay('staff_pay', { whose: 'staff' })).found).toBe(0);
  expect((await pay('stock_moves', { words: LCD })).found).toBe(0);
  expect((await pay('find_transfers', { which: 'all' })).found).toBe(0);
  expect((await pay('find_approvals', { which: 'waiting' })).found).toBe(0);
  const seen = await pay('attendance', { from: '2026-11-30', to: '2026-11-30' });
  expect(seen.rows.map((row) => row['title'])).not.toContain('Andi');
});

test('pay goes only to a model on a paid key, for the rest of the conversation too', async () => {
  model.script.push([['staff_pay', { whose: 'staff' }]]);
  const { body } = await askIn(h, shop.device.token, shop.owner, 'gaji?');
  expect(model.calls.map((call) => call.paidOnly)).toEqual([undefined, true]);
  await askIn(h, shop.device.token, shop.owner, 'yang tertinggi?', body.conversationId);
  expect(model.calls.at(-1)!.paidOnly).toBe(true);
  // Past the questions the model is told of, what was worded from pay still is.
  for (let i = 0; i < 7; i += 1) {
    await askIn(h, shop.device.token, shop.owner, 'lalu?', body.conversationId);
    expect(model.calls.at(-1)!.paidOnly).toBe(true);
  }
  // Another conversation starts without it.
  await askIn(h, shop.device.token, shop.owner, 'halo');
  expect(model.calls.at(-1)!.paidOnly).toBeUndefined();
});

test('with no paid key, pay is not read at all', async () => {
  model.paid = false;
  expect((await reads(shop.owner, 'staff_pay', { whose: 'staff' })).error).toMatch(
    /cannot be read/,
  );
  expect((await reads(shop.owner, 'find_transfers', { which: 'open' })).found).toBe(1);
});

test('an answer from pay hides once the person may no longer read pay', async () => {
  const second = await seedUser(h, {
    tenantId: shop.tenantId,
    name: 'P',
    storeIds: [shop.storeA],
    roleKeys: ['manager'],
  });
  await grantRole(h.idb.db, {
    tenantId: shop.tenantId,
    userId: second,
    roleId: uuidv7(),
    roleName: 'Pembaca gaji',
    permissionIds: ['pay.read'],
  });
  model.script.push([['staff_pay', { whose: 'staff' }]]);
  const { body } = await askIn(h, shop.device.token, second, 'gaji?');
  const kept = async () =>
    (await conversations(h, shop.device.token, second, `/${body.conversationId}`))
      .body as Conversation;
  await askIn(h, shop.device.token, second, 'siapa tertinggi?', body.conversationId);
  expect((await kept()).turns.map((turn) => turn.answer)).toEqual(['Jawaban.', 'Jawaban.']);
  await h.idb.db.deleteFrom('rolePermissions').where('permissionId', '=', 'pay.read').execute();
  // The follow-up looked nothing up, and was worded from the same pay.
  expect((await kept()).turns).toEqual([
    expect.objectContaining({ hidden: true, answer: null }),
    expect.objectContaining({ hidden: true, answer: null }),
  ]);
  // Nor is either told to the model again, which still is one on a paid key.
  await askIn(h, shop.device.token, second, 'lalu?', body.conversationId);
  expect(JSON.stringify(model.calls.at(-1)!.messages)).not.toContain('Jawaban.');
  expect(model.calls.at(-1)!.paidOnly).toBe(true);
});

// Perkiraan uang over HTTP (reports/ahead.ts): what each module knows of money to come and go lands on
// its day, only whoever keeps the books reads it, and the settings are the whole business's.
import { NO_EXTRAS, payModule, payoutFigures } from '@bolusi/modules/pay';
import {
  storeDayOf,
  type AheadRes,
  type AheadSettings,
  type AheadSpendReq,
  type AheadSpendRes,
} from '@bolusi/schemas';
import { afterEach, beforeEach, expect, test } from 'vitest';

import { uuidv7 } from '../../../src/uuidv7.js';
import {
  asPerson,
  makeIdentityHarness,
  provision,
  seedDevice,
  seedUser,
  type IdentityHarness,
} from '../../helpers/identity-app.js';

let h: IdentityHarness;
beforeEach(async () => {
  h = await makeIdentityHarness();
});
afterEach(async () => {
  await h.close();
});

const DAY = 86_400_000;
/** 23 Dec 2026, 10.00 WIT, a Wednesday. */
const NOW = Date.UTC(2026, 11, 23, 1);

async function setup() {
  h.clock.set(NOW);
  const p = await provision(h, {
    tenantName: 'T',
    storeNames: ['Sorong Kota', 'Sentani'],
    ownerName: 'O',
    ownerLogin: `o-${Math.random()}`,
  });
  const [storeA, storeB] = p.storeIds as [string, string];
  const device = await seedDevice(h, { tenantId: p.tenantId, storeId: storeA });
  const { tenantId, ownerUserId } = p;
  let n = 0;
  const id = () => uuidv7(NOW - 100 * DAY + (n += 1));
  /** One Kas record: money in (or out, below nothing) against what it was for. */
  const moved = async (
    storeId: string,
    at: number,
    amount: number,
    other: string,
    account = 'cash',
  ) => {
    const entryId = id();
    const side = (value: number) => ({
      debit: String(Math.max(0, value)),
      credit: String(Math.max(0, -value)),
    });
    await h.idb.db
      .insertInto('moneyLines')
      .values(
        [
          { account, ...side(amount) },
          { account: other, ...side(-amount) },
        ].map((line) => ({ id: id(), tenantId, storeId, entryId, at: String(at), ...line })),
      )
      .execute();
    return entryId;
  };
  const by = (at: number) => ({
    createdAt: String(at),
    createdBy: ownerUserId,
    updatedAt: String(at),
    updatedBy: ownerUserId,
  });
  const call = async (
    method: string,
    path: string,
    userId: string,
    body: unknown,
    decides = false,
  ) => {
    const res = await h.app.request(`http://srv.test/v1/ai${path}`, {
      method,
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${device.token}`,
        ...(await asPerson(h, device.token, userId, { decides })),
      },
      body: JSON.stringify(body),
    });
    return { status: res.status, body: (await res.json()) as unknown };
  };
  const ahead = async (userId = ownerUserId, storeId?: string) => {
    const res = await call('POST', '/ahead', userId, storeId === undefined ? {} : { storeId });
    return { status: res.status, body: res.body as AheadRes };
  };
  const set = (userId: string, settings: AheadSettings, decides = true) =>
    call('PUT', '/ahead/settings', userId, settings, decides);
  const spend = async (asked: AheadSpendReq, userId = ownerUserId) => {
    const res = await call('POST', '/ahead/spend', userId, asked);
    return { status: res.status, body: res.body as AheadSpendRes };
  };
  return { p, tenantId, storeA, storeB, id, moved, by, ahead, set, spend };
}

type Shop = Awaited<ReturnType<typeof setup>>;

/** Eight weeks of money in and costs at a store, the same every day, ending with nothing in hand. */
async function usualWeeks(shop: Shop, storeId: string, income: number, costs: number) {
  for (let back = 60; back >= 1; back -= 1) {
    await shop.moved(storeId, NOW - back * DAY, income, 'service_revenue');
    await shop.moved(storeId, NOW - back * DAY, -costs, 'expense');
  }
}

async function employee(shop: Shop, salary: number): Promise<string> {
  const userId = await seedUser(h, {
    tenantId: shop.tenantId,
    name: 'Andi',
    storeIds: [shop.storeA],
    roleKeys: ['technician'],
  });
  await h.idb.db
    .insertInto('payTerms')
    .values({
      id: shop.id(),
      tenantId: shop.tenantId,
      storeId: shop.storeA,
      userId,
      salary: String(salary),
      commissionPercent: null,
      setAt: String(NOW - 90 * DAY),
      setBy: shop.p.ownerUserId,
    })
    .execute();
  return userId;
}

const leftOn = (body: AheadRes, day: string) => body.days.find((one) => one.day === day)?.left;

test('bills, pay and Biaya rutin land on their days, and are not counted again as usual costs', async () => {
  const shop = await setup();
  const { tenantId, storeA, id, by, p } = shop;
  await usualWeeks(shop, storeA, 300_000, 100_000);
  // Rent of 2.000.000 was paid on 5 December as a Biaya rutin; the next falls on 5 January.
  const rent = id();
  await h.idb.db
    .insertInto('moneyRecurringCosts')
    .values({
      id: rent,
      tenantId,
      storeId: storeA,
      name: 'Sewa toko',
      category: null,
      amount: '2000000',
      dueDay: 5,
      active: 1,
      createdAt: String(NOW - 40 * DAY),
      updatedAt: String(NOW - 40 * DAY),
      updatedBy: p.ownerUserId,
    })
    .execute();
  const paidRent = await shop.moved(storeA, NOW - 18 * DAY, -2_000_000, 'expense');
  await h.idb.db
    .insertInto('moneyEntries')
    .values({
      id: paidRent,
      tenantId,
      storeId: storeA,
      kind: 'cash_moved',
      subKind: 'expense',
      amount: '2000000',
      createdAt: String(NOW - 18 * DAY),
      createdBy: p.ownerUserId,
    })
    .execute();
  await h.idb.db
    .insertInto('moneyRecurringSettled')
    .values({
      id: id(),
      tenantId,
      storeId: storeA,
      recurringId: rent,
      month: '2026-12',
      entryId: paidRent,
      settledAt: String(NOW - 18 * DAY),
      settledBy: p.ownerUserId,
    })
    .execute();
  await employee(shop, 3_000_000);
  // One bill overdue, one due on 28 December.
  const supplierId = id();
  await h.idb.db
    .insertInto('purchasingSuppliers')
    .values({ id: supplierId, tenantId, name: 'Jaya Cell', archived: 0, ...by(NOW - 50 * DAY) })
    .execute();
  for (const [billNumber, charges, dueOn] of [
    ['B-1', '500000', NOW - 5 * DAY],
    ['B-2', '4000000', NOW + 5 * DAY],
  ] as const) {
    await h.idb.db
      .insertInto('purchasingBills')
      .values({
        id: id(),
        tenantId,
        storeId: storeA,
        supplierId,
        billNumber,
        billedOn: String(NOW - 30 * DAY),
        dueOn: String(dueOn),
        charges,
        status: 'open',
        ...by(NOW - 30 * DAY),
      })
      .execute();
  }

  const { status, body } = await shop.ahead();
  expect(status).toBe(200);
  // 60 days of 200.000 left over, less the rent.
  expect(body.money).toEqual({ drawers: 10_000_000, accounts: 0 });
  expect(body).toMatchObject({ ready: true, weeks: 8, whole: true, canChange: true });
  expect(body.week).toEqual({ income: 2_100_000, costs: 700_000, stock: 0, owner: 0 });
  expect(body.coming).toEqual([
    {
      kind: 'bill',
      dueOn: '2026-12-18',
      amount: 500_000,
      name: 'Jaya Cell',
      count: 1,
      storeId: storeA,
    },
    {
      kind: 'bill',
      dueOn: '2026-12-28',
      amount: 4_000_000,
      name: 'Jaya Cell',
      count: 1,
      storeId: storeA,
    },
    {
      kind: 'salary',
      dueOn: '2026-12-31',
      amount: 3_000_000,
      name: null,
      count: 1,
      storeId: storeA,
    },
    {
      kind: 'recurring',
      dueOn: '2027-01-05',
      amount: 2_000_000,
      name: 'Sewa toko',
      count: 1,
      storeId: storeA,
    },
  ]);
  expect(leftOn(body, '2026-12-23')).toBe(9_500_000);
  expect(leftOn(body, '2026-12-28')).toBe(6_500_000);
  expect(leftOn(body, '2026-12-31')).toBe(4_100_000);
  expect(body.lowest).toEqual({ day: '2027-01-05', left: 3_100_000 });
  expect(body.short).toBeNull();
  expect(body.spare).toBe(3_100_000);
});

test('Batas aman and the payday change what is short, and only for the whole business', async () => {
  const shop = await setup();
  const { p, storeA, storeB } = shop;
  await usualWeeks(shop, storeA, 100_000, 50_000);
  const paid = await employee(shop, 2_500_000);
  const cashier = await seedUser(h, {
    tenantId: shop.tenantId,
    name: 'K',
    storeIds: [storeA],
    roleKeys: ['cashier'],
  });
  const manager = await seedUser(h, {
    tenantId: shop.tenantId,
    name: 'M',
    storeIds: [storeA],
    roleKeys: ['manager'],
  });
  // Owners only, and set with the approval PIN on a shared device.
  expect((await shop.ahead(cashier)).status).toBe(403);
  expect((await shop.ahead(manager)).status).toBe(403);
  expect((await shop.set(manager, { payday: 1, safe: null })).status).toBe(403);
  expect((await shop.set(p.ownerUserId, { payday: 1, safe: null }, false)).status).toBe(403);

  // Not set: the last day of the month, held to nothing.
  const before = (await shop.ahead()).body;
  expect(before.settings).toEqual({ payday: null, safe: null });
  expect(before.coming.map((one) => one.dueOn)).toEqual(['2026-12-31']);
  expect(before.short).toBeNull();
  expect(before.suggestedSafe).toBe(1_000_000);

  expect((await shop.set(p.ownerUserId, { payday: 1, safe: 2_000_000 })).status).toBe(200);
  const after = (await shop.ahead()).body;
  expect(after.coming.map((one) => one.dueOn)).toEqual(['2027-01-01']);
  // 3.000.000 now, 50.000 more a day, 2.500.000 of pay on the ninth day.
  expect(after.lowest).toEqual({ day: '2027-01-01', left: 950_000 });
  expect(after.short).toEqual({ day: '2027-01-01', gap: 1_050_000 });

  // One store alone is held to no Batas aman; another store holds nothing of this one's.
  const one = (await shop.ahead(p.ownerUserId, storeA)).body;
  expect(one).toMatchObject({ whole: false, short: null, suggestedSafe: null });
  const other = (await shop.ahead(p.ownerUserId, storeB)).body;
  expect(other).toMatchObject({ ready: false, coming: [], money: { drawers: 0, accounts: 0 } });

  const audit = await h.idb.db
    .selectFrom('identityAudit')
    .select(['action', 'after'])
    .where('entityType', '=', 'ahead_settings')
    .execute();
  expect(audit).toEqual([{ action: 'ahead.changed', after: { payday: 1, safe: 2_000_000 } }]);

  // Paid a few days early: nothing more until February.
  await h.idb.db
    .insertInto('payPayouts')
    .values({
      id: shop.id(),
      tenantId: shop.tenantId,
      storeId: storeA,
      userId: paid,
      month: '2026-12',
      salary: '2500000',
      commission: '0',
      deduction: '0',
      paid: '2500000',
      repaymentId: null,
      account: 'cash',
      note: null,
      createdAt: String(NOW - DAY / 4),
      createdBy: p.ownerUserId,
    })
    .execute();
  expect((await shop.ahead()).body.coming).toEqual([]);
});

test('phones to collect and what customers owe are said apart, and never counted as money', async () => {
  const shop = await setup();
  const { tenantId, storeA, storeB, id, p } = shop;
  await usualWeeks(shop, storeA, 100_000, 100_000);
  const owed = async (storeId: string, documentId: string, amount: number) => {
    const entryId = id();
    const line = {
      tenantId,
      storeId,
      entryId,
      at: String(NOW - DAY),
      documentId,
      documentKind: 'repair_ticket',
    };
    await h.idb.db
      .insertInto('moneyLines')
      .values([
        { ...line, id: id(), account: 'receivable', debit: String(amount), credit: '0' },
        { ...line, id: id(), account: 'service_revenue', debit: '0', credit: String(amount) },
      ])
      .execute();
  };
  const ticket = async (storeId: string, outcome: string, location: string) => {
    const ticketId = id();
    await h.idb.db
      .insertInto('repairTickets')
      .values({
        id: ticketId,
        tenantId,
        storeId,
        ticketNumber: `K-${ticketId.slice(-5)}`,
        customerId: id(),
        deviceBrand: 'Samsung',
        deviceModel: 'A55',
        deviceColor: 'Hitam',
        complaint: 'LCD',
        intakeNotes: '',
        checklistJson: '[]',
        peripheralsJson: '[]',
        repairTypesJson: '[]',
        location,
        outcome,
        quoteTotal: '0',
        createdAt: String(NOW - 2 * DAY),
        createdBy: p.ownerUserId,
        updatedAt: String(NOW - 2 * DAY),
      })
      .execute();
    return ticketId;
  };
  await owed(storeA, await ticket(storeA, 'repaired', 'in_store'), 700_000);
  await owed(storeB, await ticket(storeB, 'repaired', 'in_store'), 900_000);
  await owed(storeA, await ticket(storeA, 'in_repair', 'in_store'), 5_000_000);
  await owed(storeA, await ticket(storeA, 'repaired', 'returned'), 400_000);
  await owed(storeA, id(), 200_000);

  const { body } = await shop.ahead();
  expect(body.money.drawers).toBe(0);
  expect(leftOn(body, '2027-01-22')).toBe(0);
  expect(body.owing).toEqual({ amount: 600_000, count: 2 });
  expect(body.steps).toEqual([
    { kind: 'pickup', amount: 1_600_000, count: 2, closes: false, storeIds: [storeB, storeA] },
    { kind: 'owing', amount: 600_000, count: 2, closes: false, storeIds: [storeA] },
  ]);
});

test('an account recorded below nothing is named, and takes nothing from the money there is', async () => {
  const shop = await setup();
  const { tenantId, storeA, id, p } = shop;
  await shop.moved(storeA, NOW - DAY, 1_000_000, 'service_revenue');
  const bank = id();
  await h.idb.db
    .insertInto('moneyAccounts')
    .values({
      id: bank,
      tenantId,
      kind: 'bank',
      name: 'BCA',
      active: 1,
      createdAt: String(NOW - DAY),
      updatedAt: String(NOW - DAY),
      updatedBy: p.ownerUserId,
    })
    .execute();
  await shop.moved(storeA, NOW - DAY, -5_000_000, 'payable', `account:${bank}`);
  const { body } = await shop.ahead();
  expect(body.money).toEqual({ drawers: 1_000_000, accounts: 0 });
  expect(body.unset).toEqual([{ id: `account:${bank}`, name: 'BCA' }]);
  expect(body).toMatchObject({ ready: false, short: null, steps: [] });
});

test("December's pay still to come early in January is what Bayar gaji pays, its year's tax with it", async () => {
  const shop = await setup();
  const { p, tenantId, storeA } = shop;
  const userId = await employee(shop, 20_000_000);
  await usualWeeks(shop, storeA, 100_000, 50_000);
  const january = Date.parse('2027-01-02T03:00:00Z');
  await h.idb.db
    .insertInto('payTaxSettings')
    .values({
      id: shop.id(),
      tenantId,
      enabled: 1,
      setAt: String(NOW - 90 * DAY),
      setBy: p.ownerUserId,
    })
    .execute();
  h.clock.set(january);
  const coming = (await shop.ahead()).body.coming.filter((one) => one.kind === 'salary');
  const reader = {
    tenantId,
    storeId: storeA,
    userId: p.ownerUserId,
    hasPermission: () => true,
    limitOf: () => null,
    rolesHeld: () => [],
    paidElsewhere: () => Promise.resolve(null),
  };
  const read = async (month: string) => {
    const statement = (
      await payModule.queries.payPerson.handler(
        { userId, at: january, month },
        { ...reader, db: h.idb.db as never },
      )
    ).rows[0]!;
    return payoutFigures({
      salary: 20_000_000,
      owed: 0,
      deduction: 0,
      kasbon: 0,
      bpjs: statement.bpjs,
      tax: statement.tax,
      extras: NO_EXTRAS,
    }).paid;
  };
  const [december, next] = [await read('2026-12'), await read('2027-01')];
  expect(december).not.toBe(next);
  expect(coming.map(({ dueOn, amount }) => [dueOn, amount])).toEqual([
    ['2026-12-31', december],
    ['2027-01-31', next],
  ]);
  // Looked at before December ends, January is held back as January all the same.
  h.clock.set(Date.parse('2026-12-29T03:00:00Z'));
  expect((await shop.set(p.ownerUserId, { payday: 28, safe: null })).status).toBe(200);
  const early = (await shop.ahead()).body.coming.filter((one) => one.kind === 'salary');
  expect(early.map(({ dueOn, amount }) => [dueOn, amount])).toEqual([
    ['2026-12-28', december],
    ['2027-01-28', next],
  ]);
});

test('a THR is counted on its last day and a waiting bonus with the next pay', async () => {
  const shop = await setup();
  const { p, tenantId, storeA } = shop;
  const userId = await employee(shop, 3_000_000);
  await usualWeeks(shop, storeA, 100_000, 50_000);
  const now = Date.parse('2027-02-15T03:00:00Z');
  h.clock.set(now);
  const at = { tenantId, storeId: storeA, userId };
  await h.idb.db
    .insertInto('payThrTerms')
    .values({
      ...at,
      id: shop.id(),
      holiday: 'idulFitri',
      startDay: '2026-09-10',
      setAt: String(NOW - 30 * DAY),
      setBy: p.ownerUserId,
    })
    .execute();
  await h.idb.db
    .insertInto('payExtras')
    .values({
      ...at,
      id: shop.id(),
      kind: 'bonus',
      amount: '250000',
      account: null,
      note: 'Rajin',
      createdAt: String(now - DAY),
      createdBy: p.ownerUserId,
    })
    .execute();
  const { coming } = (await shop.ahead()).body;
  // Idul Fitri is 10 March 2027: six months worked by then, due seven days before.
  expect(
    coming.filter((one) => one.kind !== 'bill').map((one) => [one.kind, one.dueOn, one.amount]),
  ).toEqual([
    ['salary', '2027-02-28', 3_250_000],
    ['thr', '2027-03-03', 1_500_000],
  ]);
});

test('spending that would leave too little is warned of, for owners only', async () => {
  const shop = await setup();
  const { p, storeA, tenantId, id, by } = shop;
  await usualWeeks(shop, storeA, 100_000, 50_000);
  await employee(shop, 2_500_000);
  const manager = await seedUser(h, {
    tenantId,
    name: 'M',
    storeIds: [storeA],
    roleKeys: ['manager'],
  });
  await shop.set(p.ownerUserId, { payday: 1, safe: 500_000 });
  expect((await shop.spend({ kind: 'owner', amount: 1_000_000 }, manager)).status).toBe(403);

  // 950.000 left on payday: 400.000 may go, 1.000.000 runs it out.
  const small = await shop.spend({ kind: 'owner', amount: 400_000 });
  expect(small).toEqual({ status: 200, body: { amount: 400_000, unpriced: 0, warning: null } });
  expect((await shop.spend({ kind: 'owner', amount: 600_000 })).body.warning).toMatchObject({
    kind: 'safe',
    left: 350_000,
    safe: 500_000,
    spare: 450_000,
  });
  expect((await shop.spend({ kind: 'owner', amount: 1_000_000 })).body.warning).toEqual({
    kind: 'empty',
    day: '2027-01-01',
    left: -50_000,
    safe: 500_000,
    spare: 450_000,
    next: { kind: 'salary', dueOn: '2027-01-01', amount: 2_500_000, name: null },
  });
  // A store cost takes the place of the usual costs of the days ahead: nine days of 50.000.
  expect((await shop.spend({ kind: 'costs', amount: 450_000 })).body.warning).toBeNull();

  // An order is priced at what its parts last cost, and paid when this supplier's bills are.
  const [supplierId, bought, never] = [id(), id(), id()];
  await h.idb.db
    .insertInto('purchasingSuppliers')
    .values({ id: supplierId, tenantId, name: 'Jaya Cell', archived: 0, ...by(NOW - 50 * DAY) })
    .execute();
  for (const [unitCost, at] of [
    [80_000, NOW - 40 * DAY],
    [100_000, NOW - 20 * DAY],
  ] as const) {
    await h.idb.db
      .insertInto('inventoryCosts')
      .values({
        movementId: id(),
        tenantId,
        storeId: storeA,
        itemId: bought,
        unitCost: String(unitCost),
        userId: p.ownerUserId,
        at: String(at),
      })
      .execute();
  }
  const order: AheadSpendReq = {
    kind: 'order',
    orders: [
      {
        supplierId,
        lines: [
          { itemId: bought, qty: 10 },
          { itemId: never, qty: 5 },
        ],
      },
    ],
  };
  expect((await shop.spend(order)).body).toMatchObject({
    amount: 1_000_000,
    unpriced: 1,
    warning: { kind: 'empty', left: -50_000 },
  });
  // Its last bill gave 60 days, past what is looked at.
  await h.idb.db
    .insertInto('purchasingBills')
    .values({
      id: id(),
      tenantId,
      storeId: storeA,
      supplierId,
      billNumber: 'B-1',
      billedOn: String(NOW - 20 * DAY),
      dueOn: String(NOW + 40 * DAY),
      charges: '0',
      status: 'open',
      ...by(NOW - 20 * DAY),
    })
    .execute();
  expect((await shop.spend(order)).body).toMatchObject({ amount: 1_000_000, warning: null });
});

test('what an outside technician is still owed is due now, less what was paid', async () => {
  const shop = await setup();
  const { tenantId, storeA, id, p, moved } = shop;
  await usualWeeks(shop, storeA, 300_000, 100_000);
  const usually = (await shop.ahead()).body.week;
  const ticketId = id();
  await h.idb.db
    .insertInto('repairTickets')
    .values({
      id: ticketId,
      tenantId,
      storeId: storeA,
      ticketNumber: 'K-1',
      customerId: id(),
      deviceBrand: 'Samsung',
      deviceModel: 'A55',
      deviceColor: 'Hitam',
      complaint: 'IC',
      intakeNotes: '',
      checklistJson: '[]',
      peripheralsJson: '[]',
      location: 'in_store',
      outcome: 'in_repair',
      quoteTotal: '0',
      createdAt: String(NOW - DAY),
      createdBy: p.ownerUserId,
      updatedAt: String(NOW - DAY),
    })
    .execute();
  const back = async (price: number | null) => {
    const jobId = id();
    await h.idb.db
      .insertInto('repairOutsideJobs')
      .values({
        id: jobId,
        tenantId,
        storeId: storeA,
        ticketId,
        technician: 'Pak Budi',
        backBy: p.ownerUserId,
        backAt: String(NOW - DAY),
        price: price === null ? null : String(price),
      })
      .execute();
    return jobId;
  };
  const jobId = await back(200_000);
  await back(null);
  await back(0);
  await h.idb.db
    .insertInto('moneyEntries')
    .values({
      id: id(),
      tenantId,
      storeId: storeA,
      kind: 'cash_moved',
      subKind: 'expense',
      amount: '50000',
      relatedEntryId: jobId,
      createdAt: String(NOW),
      createdBy: p.ownerUserId,
    })
    .execute();
  expect((await shop.ahead()).body.coming).toEqual([
    {
      kind: 'outside',
      dueOn: '2026-12-23',
      amount: 150_000,
      name: 'Pak Budi',
      count: 1,
      storeId: storeA,
    },
  ]);

  // Paid last week, it was known ahead: no part of what a usual week costs.
  const paid = await moved(storeA, NOW - 7 * DAY, -3_000_000, 'expense');
  await h.idb.db
    .insertInto('moneyEntries')
    .values({
      id: paid,
      tenantId,
      storeId: storeA,
      kind: 'cash_moved',
      subKind: 'expense',
      amount: '3000000',
      relatedEntryId: jobId,
      createdAt: String(NOW - 7 * DAY),
      createdBy: p.ownerUserId,
    })
    .execute();
  expect((await shop.ahead()).body.week).toEqual(usually);
});

test('what one store owes another for a repair leaves that store, not the business', async () => {
  const shop = await setup();
  const { tenantId, storeA, storeB, id, p } = shop;
  const ticket = async (storeId: string) => {
    const ticketId = id();
    await h.idb.db
      .insertInto('repairTickets')
      .values({
        id: ticketId,
        tenantId,
        storeId,
        ticketNumber: `K-${ticketId.slice(-5)}`,
        customerId: id(),
        deviceBrand: 'Samsung',
        deviceModel: 'A55',
        deviceColor: 'Hitam',
        complaint: 'IC',
        intakeNotes: '',
        checklistJson: '[]',
        peripheralsJson: '[]',
        location: 'returned',
        outcome: 'repaired',
        quoteTotal: '0',
        createdAt: String(NOW - DAY),
        createdBy: p.ownerUserId,
        updatedAt: String(NOW - DAY),
      })
      .execute();
    return ticketId;
  };
  const [asked, done] = [await ticket(storeA), await ticket(storeB)];
  const storeJobId = id();
  await h.idb.db
    .insertInto('repairStoreJobs')
    .values({
      id: storeJobId,
      tenantId,
      storeId: storeA,
      toStoreId: storeB,
      ticketId: asked,
      takenTicketId: done,
      price: '350000',
    })
    .execute();
  await h.idb.db
    .insertInto('repairOutsideJobs')
    .values({
      id: id(),
      tenantId,
      storeId: storeA,
      ticketId: asked,
      technician: 'Sentani',
      backBy: p.ownerUserId,
      backAt: String(NOW - DAY),
      price: '350000',
      storeJobId,
    })
    .execute();
  const line = {
    tenantId,
    storeId: storeB,
    entryId: id(),
    at: String(NOW - DAY),
    documentId: done,
    documentKind: 'repair_ticket',
  };
  await h.idb.db
    .insertInto('moneyLines')
    .values([
      { ...line, id: id(), account: 'receivable', debit: '350000', credit: '0' },
      { ...line, id: id(), account: 'service_revenue', debit: '0', credit: '350000' },
    ])
    .execute();

  const together = (await shop.ahead()).body;
  expect(together.coming).toEqual([]);
  expect(together.owing).toEqual({ amount: 0, count: 0 });
  // Each store by itself still pays, and is still owed.
  expect((await shop.ahead(undefined, storeA)).body.coming).toMatchObject([
    { kind: 'outside', amount: 350_000, name: 'Sentani' },
  ]);
  expect((await shop.ahead(undefined, storeB)).body.owing).toEqual({ amount: 350_000, count: 1 });
});

test("a loan's instalments land on their days, and paying one is no usual cost", async () => {
  const shop = await setup();
  const { tenantId, storeA, id, p } = shop;
  await usualWeeks(shop, storeA, 300_000, 100_000);
  const usually = (await shop.ahead()).body.week;
  const loan = id();
  const entry = (fields: { id: string; kind: string; amount: string; at: number }) => ({
    id: fields.id,
    kind: fields.kind,
    amount: fields.amount,
    tenantId,
    storeId: storeA,
    account: 'owner_capital',
    createdAt: String(fields.at),
    createdBy: p.ownerUserId,
  });
  const lines = (entryId: string, at: number, paid: number, other: string) =>
    [
      { account: 'loan_payable', debit: String(paid), credit: '0' },
      { account: other, debit: '0', credit: String(paid) },
    ].map((line) => ({
      id: id(),
      tenantId,
      storeId: storeA,
      entryId,
      at: String(at),
      ...line,
      ...(line.account === 'loan_payable' ? { documentKind: 'loan', documentId: loan } : {}),
    }));
  const taken = NOW - 90 * DAY;
  await h.idb.db
    .insertInto('moneyOwnerEntries')
    .values({
      ...entry({ id: loan, kind: 'loan_received', amount: '10000000', at: taken }),
      name: 'KUR BRI',
      dueDay: 5,
      installment: '1200000',
      dueFrom: '2026-11-01',
    })
    .execute();
  await h.idb.db
    .insertInto('moneyOwnerLines')
    .values(
      lines(loan, taken, 10_000_000, 'opening_balance').map((line) => ({
        ...line,
        debit: line.credit,
        credit: line.debit,
      })),
    )
    .execute();
  // November's is the last one paid: December's is late.
  const paidAt = NOW - 48 * DAY;
  const paid = id();
  await h.idb.db
    .insertInto('moneyOwnerEntries')
    .values({
      ...entry({ id: paid, kind: 'loan_paid', amount: '1200000', at: paidAt }),
      loanId: loan,
      interest: '0',
    })
    .execute();
  await h.idb.db
    .insertInto('moneyOwnerLines')
    .values(lines(paid, paidAt, 1_200_000, 'cash'))
    .execute();

  const { body } = await shop.ahead();
  expect(body.week).toEqual(usually);
  const line = { kind: 'loan', amount: 1_200_000, name: 'KUR BRI', count: 1, storeId: storeA };
  expect(body.coming).toEqual([
    { ...line, dueOn: '2026-12-05' },
    { ...line, dueOn: '2027-01-05' },
  ]);
  expect(body.days[0]).toMatchObject({ out: 1_200_000 });
});

test('one record written down late does not make a new store old enough to look ahead', async () => {
  const shop = await setup();
  const late = async (table: 'moneyEntries' | 'moneyOwnerEntries') => {
    const at = NOW - 70 * DAY;
    const entryId = await shop.moved(shop.storeA, at, -50_000, 'expense');
    await h.idb.db
      .insertInto(table)
      .values({
        id: entryId,
        tenantId: shop.tenantId,
        storeId: shop.storeA,
        kind: 'cash_out',
        account: 'cash',
        amount: '50000',
        createdAt: String(at),
        createdBy: shop.p.ownerUserId,
        recordedAt: String(NOW),
      } as never)
      .execute();
  };
  await shop.moved(shop.storeA, NOW - 2 * DAY, 100_000, 'service_revenue');
  const before = (await shop.ahead()).body;
  await late('moneyEntries');
  await late('moneyOwnerEntries');
  expect(before.ready).toBe(false);
  expect((await shop.ahead()).body).toMatchObject({ ready: false, weeks: before.weeks });
});

test('PPh final still to pay is counted on its day, for the whole business alone', async () => {
  const shop = await setup();
  const { tenantId, storeA, storeB, by, id } = shop;
  // Rp 1.000.000 a day at one store: November is Rp 30 juta, and December counts so far.
  await usualWeeks(shop, storeA, 1_000_000, 200_000);
  await usualWeeks(shop, storeB, 1_000, 1_000);
  await h.idb.db
    .insertInto('taxSettings')
    .values({
      tenantId,
      form: 'personalPt',
      pkp: false,
      finalUntil: null,
      updatedAt: String(NOW),
      updatedBy: shop.p.ownerUserId,
    })
    .execute();
  const taxes = async (storeId?: string) =>
    (await shop.ahead(undefined, storeId)).body.coming.filter((one) => one.kind === 'tax');
  const today = storeDayOf(NOW);
  const soFar = Math.floor(((Number(today.slice(8)) - 1) * 1_001_000 * 5) / 1000);
  const november = { kind: 'tax', name: null, count: 1, storeId: null, amount: 150_150 };
  const december = { ...november, amount: soFar, dueOn: '2027-01-15' };
  expect(await taxes()).toEqual([{ ...november, dueOn: '2026-12-15' }, december]);
  // One store alone does not pay the business's tax.
  expect(await taxes(storeA)).toEqual([]);

  // Paid for November at either store: only December's is left.
  const { createdAt, createdBy } = by(NOW - DAY);
  await h.idb.db
    .insertInto('moneyOwnerEntries')
    .values({
      id: id(),
      tenantId,
      storeId: storeB,
      kind: 'tax_paid',
      account: 'owner_capital',
      amount: '150150',
      taxMonth: '2026-11',
      createdAt,
      createdBy,
    })
    .execute();
  expect(await taxes()).toEqual([december]);
});

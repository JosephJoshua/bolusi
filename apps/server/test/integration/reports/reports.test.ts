// Laporan over HTTP: fixed reports for a period beside the one before, counted as the person, each
// column read only in the stores where they hold its permission.
import { readableReports } from '@bolusi/modules/repair';
import { permissionsFor, PRESET_ROLE_ABILITIES } from '@bolusi/modules';
import type { TenantDb } from '@bolusi/db-server';
import {
  BOOK_REPORTS,
  isBookReport,
  REPORT_DRILLS,
  REPORTS,
  type MeasureRes,
  type ReportId,
  type ReportJournal,
  type ReportRes,
  type ReportRow,
} from '@bolusi/schemas';
import { afterEach, beforeEach, expect, test } from 'vitest';

import { findOwing, findRepairs } from '../../../src/ai/records.js';
import { uuidv7 } from '../../../src/uuidv7.js';
import { payInCosts } from '../../../src/reports/profit.js';
import {
  asPerson,
  makeIdentityHarness,
  provision,
  roleIdOf,
  seedDevice,
  seedUser,
  setRefundLimit,
  type IdentityHarness,
} from '../../helpers/identity-app.js';

let h: IdentityHarness;
beforeEach(async () => {
  h = await makeIdentityHarness();
});
afterEach(async () => {
  await h.close();
});

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
/** 15 Nov 2026, 10.00 WIT. */
const NOV15 = Date.UTC(2026, 10, 15, 1);
/** 15 Oct 2026, 10.00 WIT: in the period before November. */
const OCT15 = NOV15 - 31 * DAY;

/** The Neraca saldo rows the jurnal keeps as one account. */
const NET_OF: Readonly<Record<string, string>> = {
  'acct.receivable': 'acct.customerNet',
  'acct.deposits': 'acct.customerNet',
  'acct.suppliers': 'acct.supplierNet',
  'acct.unbilled': 'acct.supplierNet',
  'acct.supplierCredit': 'acct.supplierNet',
  'acct.awaited': 'acct.supplierNet',
  'acct.gudang': 'acct.gudangNet',
  'acct.gudangOwed': 'acct.gudangNet',
  'acct.transfers': 'acct.gudangNet',
  'acct.stock': 'acct.shelf',
  'acct.rusak': 'acct.shelf',
};

/** Each account's opening and entries come to its Neraca saldo row, and every entry has two sides. */
function expectSameBooks(trial: readonly ReportRow[], journal: ReportJournal): void {
  const named = (row: { readonly term?: string | undefined; readonly label: string }) =>
    row.term ?? row.label;
  const sums = (rows: readonly (readonly [string, number])[]) => {
    const all = new Map<string, number>();
    for (const [name, amount] of rows) all.set(name, (all.get(name) ?? 0) + amount);
    return Object.fromEntries([...all].filter(([, amount]) => amount !== 0).sort());
  };
  const closing = journal.accounts.map((account) => account.opening);
  for (const entry of journal.entries) {
    expect(entry.lines.reduce((sum, [, amount]) => sum + amount, 0)).toBe(0);
    for (const [at, amount] of entry.lines) closing[at]! += amount;
  }
  expect(sums(journal.accounts.map((account, at) => [named(account), closing[at]!]))).toStrictEqual(
    sums(trial.map((row) => [NET_OF[named(row)] ?? named(row), row.values[0]! - row.values[1]!])),
  );
}

async function setup() {
  const p = await provision(h, {
    tenantName: 'T',
    storeNames: ['Sorong Kota', 'Sentani'],
    ownerName: 'O',
    ownerLogin: `o-${Math.random()}`,
  });
  const [storeA, storeB] = p.storeIds as [string, string];
  const device = await seedDevice(h, { tenantId: p.tenantId, storeId: storeA });
  const manager = await seedUser(h, {
    tenantId: p.tenantId,
    name: 'M',
    storeIds: [storeA],
    roleKeys: ['manager'],
  });
  let n = 0;
  const line = (
    storeId: string,
    account: string,
    at: number,
    debit: number,
    credit = 0,
    documentId: string | null = null,
    entryId?: string,
    documentKind = 'repair_ticket',
  ) =>
    h.idb.db
      .insertInto('moneyLines')
      .values({
        id: uuidv7(at + (n += 1)),
        tenantId: p.tenantId,
        storeId,
        entryId: entryId ?? uuidv7(at + n),
        account,
        at: String(at),
        debit: String(debit),
        credit: String(credit),
        documentId,
        documentKind: documentId === null ? null : documentKind,
      })
      .execute();
  const payment = (storeId: string, at: number, amount: number, account: string | null = null) =>
    h.idb.db
      .insertInto('moneyEntries')
      .values({
        id: uuidv7(at + (n += 1)),
        tenantId: p.tenantId,
        storeId,
        kind: 'payment_received',
        amount: String(amount),
        account,
        createdAt: String(at),
        createdBy: p.ownerUserId,
      })
      .execute();
  const report = async (
    userId: string,
    body: Record<string, unknown>,
  ): Promise<{ status: number; body: ReportRes }> => {
    const res = await h.app.request('http://srv.test/v1/ai/reports', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${device.token}`,
        ...(await asPerson(h, device.token, userId)),
      },
      body: JSON.stringify(body),
    });
    const answer = { status: res.status, body: (await res.json()) as ReportRes };
    // Whoever may take the jurnal gets one that comes to the Neraca saldo they were shown.
    if (body['report'] === 'accountant' && body['journal'] !== true && answer.body.readsJournal) {
      const { body: asked } = await report(userId, { ...body, journal: true });
      expectSameBooks(answer.body.tables[0]?.rows ?? [], asked.journal!);
    }
    return answer;
  };
  /** One figure as Tanya AI and Beranda count it. */
  const measure = async (userId: string, body: Record<string, unknown>) => {
    const res = await h.app.request('http://srv.test/v1/ai/measure', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${device.token}`,
        ...(await asPerson(h, device.token, userId)),
      },
      body: JSON.stringify(body),
    });
    return (await res.json()) as MeasureRes;
  };
  return { p, storeA, storeB, manager, line, payment, report, measure };
}

/** A part at storeA, ten bought on 1 Oct at 100.000 each. */
async function stockedPart(
  tenantId: string,
  storeId: string,
  by: string,
  name: string,
  unitCost: number | null = 100_000,
): Promise<string> {
  const itemId = uuidv7(OCT15 - 14 * DAY + Math.floor(Math.random() * 1000));
  await h.idb.db
    .insertInto('inventoryItems')
    .values({
      id: itemId,
      tenantId,
      name,
      nameAuto: 0,
      archived: 0,
      fieldValues: '{}',
      createdAt: String(OCT15 - 14 * DAY),
      createdBy: by,
      updatedAt: String(OCT15 - 14 * DAY),
      updatedBy: by,
    })
    .execute();
  const movementId = uuidv7(OCT15 - 14 * DAY + 1);
  await h.idb.db
    .insertInto('inventoryMovements')
    .values({
      id: movementId,
      tenantId,
      storeId,
      itemId,
      // Counted onto the shelf as Bolusi started, at its Modal awal: owed to nobody.
      kind: 'counted',
      qty: 10,
      counted: 10,
      at: String(OCT15 - 14 * DAY),
      userId: by,
    })
    .execute();
  if (unitCost === null) return itemId;
  await h.idb.db
    .insertInto('inventoryCosts')
    .values({
      movementId,
      tenantId,
      storeId,
      itemId,
      unitCost: String(unitCost),
      userId: by,
      at: String(OCT15 - 14 * DAY),
    })
    .execute();
  return itemId;
}

/** A stock movement out of storeA, filed under a sale or a servisan. */
async function moved(
  tenantId: string,
  storeId: string,
  by: string,
  itemId: string,
  kind: 'sold' | 'taken',
  qty: number,
  at: number,
  useKind: string,
  useId: string,
): Promise<void> {
  await h.idb.db
    .insertInto('inventoryMovements')
    .values({
      id: uuidv7(at + Math.floor(Math.random() * 1000)),
      tenantId,
      storeId,
      itemId,
      kind,
      qty: -qty,
      at: String(at),
      userId: by,
      useKind,
      useId,
    })
    .execute();
}

test('the tabs a Manajer is not offered are the reports with nothing for them to read', async () => {
  const { p, storeA, manager, line, report } = await setup();
  await line(storeA, 'income:repair', NOV15, 0, 500_000);
  await line(storeA, 'cash', NOV15, 500_000);
  await h.idb.db
    .insertInto('taxSettings')
    .values({
      tenantId: p.tenantId,
      form: 'person',
      pkp: false,
      finalUntil: null,
      updatedAt: String(NOV15),
      updatedBy: p.ownerUserId,
    })
    .execute();
  const held = permissionsFor(new Set(PRESET_ROLE_ABILITIES.manager));
  const offered = readableReports({ hasPermission: (id) => held.includes(id) }, false);
  for (const id of REPORTS) {
    // The whole of a past year, as Untuk akuntan and Pajak ask for it.
    const asked = { report: id, from: '2026-01-01', to: '2026-12-31' };
    const theirs = await report(manager, asked);
    expect(theirs.status, id).toBe(200);
    expect(theirs.body.tables.length > 0, id).toBe(offered.includes(id));
    expect((await report(p.ownerUserId, asked)).body.tables.length, id).toBeGreaterThan(0);
  }
});

test('rent paid for months ahead is a cost of each month, and until then the store’s own', async () => {
  h.clock.set(Date.UTC(2026, 11, 5));
  const { p, storeA, line, report } = await setup();
  const rent = uuidv7(NOV15);
  await h.idb.db
    .insertInto('moneyEntries')
    .values({
      id: rent,
      tenantId: p.tenantId,
      storeId: storeA,
      kind: 'cash_moved',
      subKind: 'expense',
      amount: '1200000',
      reason: 'Sewa ruko',
      drawer: 'cash',
      costFrom: '2026-12',
      costMonths: 12,
      createdAt: String(NOV15),
      createdBy: p.ownerUserId,
    })
    .execute();
  const on = (account: string, at: number, debit: number, credit: number) =>
    line(storeA, account, at, debit, credit, null, rent);
  await on('prepaid_costs', NOV15, 1_200_000, 0);
  await on('cash', NOV15, 0, 1_200_000);
  for (let month = 0; month < 12; month += 1) {
    const at = Date.parse('2026-12-01T00:00:00+09:00');
    const first = new Date(at + 9 * HOUR);
    const start = Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + month, 1) - 9 * HOUR;
    await on('expense', start, 100_000, 0);
    await on('prepaid_costs', start, 0, 100_000);
  }
  const read = async (id: string, from: string, to: string, open?: object) => {
    const asked = {
      report: id,
      from,
      to,
      storeId: storeA,
      ...(open === undefined ? {} : { open }),
    };
    const res = await report(p.ownerUserId, asked);
    expect(res.status).toBe(200);
    return res.body;
  };
  const value = (tables: ReportRes['tables'], term: string) =>
    tables.flatMap((table) => table.rows).find((row) => row.term === term)?.values[0] ?? 0;
  for (const [from, to, cost, ahead, flow] of [
    ['2026-11-01', '2026-11-30', 0, 1_200_000, -1_200_000],
    ['2026-12-01', '2026-12-31', -100_000, 1_100_000, 0],
    // Days still to come count the months that begin in them, in every report alike.
    ['2026-11-01', '2027-02-28', -300_000, 900_000, -1_200_000],
  ] as const) {
    expect(value((await read('profit', from, to)).tables, 'line.costs'), to).toBe(cost);
    expect(value((await read('balance', from, to)).tables, 'asset.prepaid'), to).toBe(ahead);
    expect(value((await read('cashflow', from, to)).tables, 'flow.costs'), to).toBe(flow);
    // `report` checks its jurnal against it.
    const trial = (await read('accountant', from, to)).tables;
    expect(value(trial, 'acct.prepaid'), to).toBe(ahead);
    expect(value(trial, 'acct.unexplained'), to).toBe(0);
  }
  const opened = await read('profit', '2026-12-01', '2026-12-31', {
    table: 'profit',
    column: 'amount',
    row: 'costs',
  });
  expect(JSON.stringify(opened)).toContain('Sewa ruko');
  expect(JSON.stringify(opened)).toContain('-100000');
});

test('BPJS and PPh 21 held back of pay are a cost when paid and a debt until paid over', async () => {
  h.clock.set(Date.UTC(2026, 11, 5));
  const { p, storeA, line, report } = await setup();
  const staff = await seedUser(h, {
    tenantId: p.tenantId,
    name: 'Budi',
    storeIds: [storeA],
    roleKeys: ['technician'],
  });
  const by = { tenantId: p.tenantId, storeId: storeA, createdBy: p.ownerUserId };
  const entry = async (id: string, at: number, amount: number, more: object) => {
    await h.idb.db
      .insertInto('moneyEntries')
      .values({
        ...by,
        id,
        amount: String(amount),
        createdAt: String(at),
        kind: 'cash_moved',
        ...more,
      })
      .execute();
  };
  const payout = async (at: number, paid: number, voidedAt: number | null, held: object) => {
    const id = uuidv7(at);
    await h.idb.db
      .insertInto('payPayouts')
      .values({
        ...by,
        id,
        userId: staff,
        month: '2026-11',
        salary: '3000000',
        commission: '0',
        deduction: '0',
        paid: String(paid),
        account: 'cash',
        createdAt: String(at),
        voidedAt: voidedAt === null ? null : String(voidedAt),
        voidedBy: voidedAt === null ? null : p.ownerUserId,
        ...held,
      })
      .execute();
    await entry(id, at, paid, { kind: 'salary_paid', account: 'cash' });
    await line(storeA, 'salaries', at, paid, 0, null, id);
    await line(storeA, 'cash', at, 0, paid, null, id);
    if (voidedAt !== null) {
      await line(storeA, 'salaries', at, 0, paid, null, id);
      await line(storeA, 'cash', at, paid, 0, null, id);
    }
  };
  await payout(NOV15, 2_800_000, null, { bpjs: '120000', bpjsStore: '300000', pph21: '80000' });
  // Cancelled: owes nothing.
  await payout(NOV15 + DAY, 2_800_000, NOV15 + 2 * DAY, { bpjs: '120000', pph21: '80000' });
  // Nothing held back: only what was paid.
  await payout(NOV15 + 3 * DAY, 1_500_000, null, {});
  const DEC2 = NOV15 + 17 * DAY;
  const paidOver = uuidv7(DEC2);
  await entry(paidOver, DEC2, 420_000, {
    subKind: 'expense',
    reason: 'Setor BPJS',
    drawer: 'cash',
    category: 'bpjs',
  });
  await line(storeA, 'expense', DEC2, 420_000, 0, null, paidOver);
  await line(storeA, 'cash', DEC2, 0, 420_000, null, paidOver);

  const read = async (id: string, from: string, to: string, open?: object) => {
    const res = await report(p.ownerUserId, {
      report: id,
      from,
      to,
      storeId: storeA,
      ...(open === undefined ? {} : { open }),
    });
    expect(res.status).toBe(200);
    return res.body;
  };
  const value = (tables: ReportRes['tables'], term: string) =>
    tables.flatMap((table) => table.rows).find((row) => row.term === term)?.values[0] ?? 0;
  for (const [from, to, pay, owed, costs, wages] of [
    ['2026-11-01', '2026-11-30', -4_800_000, 500_000, 0, -4_300_000],
    ['2026-12-01', '2026-12-31', 0, 80_000, -420_000, 0],
  ] as const) {
    const profit = (await read('profit', from, to)).tables;
    expect(value(profit, 'line.salaries'), to).toBe(pay);
    expect(value(profit, 'line.costs'), to).toBe(0);
    expect(value((await read('balance', from, to)).tables, 'debt.staffDues'), to).toBe(owed);
    const flows = (await read('cashflow', from, to)).tables;
    expect(value(flows, 'flow.costs'), to).toBe(costs);
    expect(value(flows, 'flow.salaries'), to).toBe(wages);
    // `report` checks its jurnal against it.
    const trial = (await read('accountant', from, to)).tables;
    expect(value(trial, 'acct.unexplained'), to).toBe(0);
  }
  // The records behind the figure come to it, each with what it held back.
  const opened = await read('profit', '2026-11-01', '2026-11-30', {
    table: 'profit',
    column: 'amount',
    row: 'salaries',
  });
  expect(opened.tables[0]!.rows.map((row) => row.values.at(-1))).toStrictEqual([
    -1_500_000, -3_300_000,
  ]);

  // Paid over more than was held back: theirs to set off, never a debt below nothing.
  const DEC3 = DEC2 + DAY;
  const extra = uuidv7(DEC3);
  await entry(extra, DEC3, 100_000, { subKind: 'expense', drawer: 'cash', category: 'bpjs' });
  await line(storeA, 'expense', DEC3, 100_000, 0, null, extra);
  await line(storeA, 'cash', DEC3, 0, 100_000, null, extra);
  const { tables } = await read('balance', '2026-12-01', '2026-12-31');
  expect(value(tables, 'debt.staffDues')).toBe(0);
  expect(value(tables, 'asset.staffDues')).toBe(20_000);
  // Whoever does not see pay reads the same Harta, without what it is for.
  const unnamed = payInCosts(tables);
  expect(value(unnamed, 'asset.other')).toBe(20_000);
  expect(JSON.stringify(unnamed)).not.toContain('staffDues');
  expect(unnamed.map((table) => table.total)).toEqual(tables.map((table) => table.total));
});

test('Perbandingan toko sets each store beside the period before; a Manajer sees no profit', async () => {
  const { p, storeA, storeB, manager, line, payment, report } = await setup();
  // Sorong Kota charged 1.000.000 in November and spent 200.000; 500.000 in October.
  await line(storeA, 'receivable', NOV15, 1_000_000);
  await line(storeA, 'service_revenue', NOV15, 0, 1_000_000);
  await line(storeA, 'expense', NOV15, 200_000);
  await line(storeA, 'cash', NOV15, 0, 200_000);
  await line(storeA, 'service_revenue', OCT15, 0, 500_000);
  await line(storeA, 'cash', OCT15, 500_000);
  // 10.000 short at a count.
  await line(storeA, 'cash_over_short', NOV15, 10_000);
  await line(storeA, 'cash', NOV15, 0, 10_000);
  await payment(storeA, NOV15, 1_000_000);
  await payment(storeA, OCT15, 500_000);
  await payment(storeB, NOV15, 300_000);
  await line(storeB, 'service_revenue', NOV15, 0, 300_000);
  await line(storeB, 'cash', NOV15, 300_000);

  const owner = await report(p.ownerUserId, {
    report: 'stores',
    from: '2026-11-01',
    to: '2026-11-30',
  });
  expect(owner.status).toBe(200);
  // November beside all of October.
  expect(owner.body).toMatchObject({ beforeFrom: '2026-10-01', beforeTo: '2026-10-31' });
  const [table] = owner.body.tables;
  expect(table!.columns.map((column) => column.id)).toStrictEqual([
    'store',
    'payments',
    'income',
    'profit',
    'margin',
    'returned',
    'cashDifference',
  ]);
  // Stores by name: Sentani, then Sorong Kota.
  expect(table!.rows.map((row) => [row.label, row.values])).toStrictEqual([
    ['Sentani', [300_000, 300_000, 300_000, 1000, 0, 0]],
    ['Sorong Kota', [1_000_000, 1_000_000, 790_000, 790, 0, -10_000]],
  ]);
  expect(table!.rows[1]!.before).toStrictEqual([500_000, 500_000, 500_000, 1000, 0, 0]);
  expect(table!.total!.values).toStrictEqual([1_300_000, 1_300_000, 1_090_000, 838, 0, -10_000]);

  // A Manajer reads only their store, and nothing that shows what parts cost; while they may cancel
  // no payment they count the drawer blind, so its differences are not shown either.
  const storesOf = () =>
    report(manager, { report: 'stores', from: '2026-11-01', to: '2026-11-30' });
  const openCash = () =>
    report(manager, {
      report: 'stores',
      from: '2026-11-01',
      to: '2026-11-30',
      open: { table: 'stores', column: 'cashDifference', row: '' },
    });
  expect((await storesOf()).body.tables[0]!.columns.map((column) => column.id)).toStrictEqual([
    'store',
    'payments',
    'returned',
  ]);
  expect((await openCash()).status).toBe(403);
  await setRefundLimit(
    h,
    { tenantId: p.tenantId, storeId: storeA, roleKey: 'manager', by: p.ownerUserId },
    100_000,
  );
  expect((await openCash()).status).toBe(200);
  const theirs = await storesOf();
  expect(theirs.status).toBe(200);
  expect(theirs.body.stores.map((store) => store.name)).toStrictEqual(['Sorong Kota']);
  expect(theirs.body.tables[0]!.columns.map((column) => column.id)).toStrictEqual([
    'store',
    'payments',
    'returned',
    'cashDifference',
  ]);
  expect(theirs.body.tables[0]!.total).toBeNull();
  // Another store's report is not theirs to open.
  const other = await report(manager, {
    report: 'stores',
    from: '2026-11-01',
    to: '2026-11-30',
    storeId: storeB,
  });
  expect(other.status).toBe(403);
});

test('Perbandingan toko counts the harga kirim margin in profit, not income', async () => {
  const { p, storeA, storeB, report } = await setup();
  const by = p.ownerUserId;
  const part = await stockedPart(p.tenantId, storeA, by, 'LCD Oppo A5s');
  // Sorong Kota sends 2 at 100.000 to Sentani, who takes them in at 110.000: a 20.000 margin.
  const transferId = uuidv7(NOV15 - 10);
  const arrivalId = uuidv7(NOV15 - 9);
  const receivedId = uuidv7(NOV15 - 8);
  await h.idb.db
    .insertInto('inventoryTransfers')
    .values({
      id: transferId,
      tenantId: p.tenantId,
      storeId: storeA,
      toStoreId: storeB,
      transferNumber: 'TR-1',
      sentBy: by,
      sentAt: String(NOV15 - DAY),
    })
    .execute();
  await h.idb.db
    .insertInto('inventoryMovements')
    .values({
      id: uuidv7(NOV15 - 11),
      tenantId: p.tenantId,
      storeId: storeA,
      itemId: part,
      kind: 'sent',
      qty: -2,
      at: String(NOV15 - DAY),
      userId: by,
      useKind: 'transfer',
      useId: transferId,
    })
    .execute();
  await h.idb.db
    .insertInto('inventoryTransferArrivals')
    .values({
      id: arrivalId,
      tenantId: p.tenantId,
      storeId: storeB,
      transferId,
      userId: by,
      at: String(NOV15),
      voidedAt: null,
      voidedBy: null,
    })
    .execute();
  await h.idb.db
    .insertInto('inventoryMovements')
    .values({
      id: receivedId,
      tenantId: p.tenantId,
      storeId: storeB,
      itemId: part,
      kind: 'received',
      qty: 2,
      at: String(NOV15),
      userId: by,
      useKind: 'transfer_arrival',
      useId: arrivalId,
    })
    .execute();
  await h.idb.db
    .insertInto('inventoryCosts')
    .values({
      movementId: receivedId,
      tenantId: p.tenantId,
      storeId: storeB,
      itemId: part,
      unitCost: '110000',
      userId: by,
      at: String(NOV15),
    })
    .execute();

  const owner = await report(by, { report: 'stores', from: '2026-11-01', to: '2026-11-30' });
  const [table] = owner.body.tables;
  const column = (id: string) => table!.columns.findIndex((one) => one.id === id) - 1;
  const sorong = table!.rows.find((row) => row.key === storeA)!;
  // Moving stock to another store of the business sells nothing: income stays 0, profit has it.
  expect(sorong.values[column('income')]).toBe(0);
  expect(sorong.values[column('profit')]).toBe(20_000);
});

test('Perbandingan toko totals no margin when a store’s profit is hidden, as with income and profit', async () => {
  const { p, storeA, storeB, line, payment, report } = await setup();
  await line(storeA, 'service_revenue', NOV15, 0, 1_000_000);
  await line(storeA, 'cash', NOV15, 1_000_000);
  await payment(storeA, NOV15, 1_000_000);
  await line(storeB, 'service_revenue', NOV15, 0, 300_000);
  await line(storeB, 'expense', NOV15, 100_000);
  await line(storeB, 'cash', NOV15, 200_000);
  await payment(storeB, NOV15, 300_000);
  // Owner of Sorong Kota, Manajer at Sentani: what parts cost is read at Sorong Kota only.
  const both = await seedUser(h, {
    tenantId: p.tenantId,
    name: 'B',
    storeIds: [storeA, storeB],
    roleKeys: ['manager'],
  });
  await h.idb.db
    .insertInto('userRoles')
    .values({
      tenantId: p.tenantId,
      userId: both,
      roleId: await roleIdOf(h, p.tenantId, 'store_owner'),
      storeId: storeA,
    })
    .execute();
  const res = await report(both, { report: 'stores', from: '2026-11-01', to: '2026-11-30' });
  expect(res.status).toBe(200);
  const [table] = res.body.tables;
  const at = (id: string) => table!.columns.findIndex((column) => column.id === id) - 1;
  const sentani = table!.rows.find((row) => row.label === 'Sentani')!;
  expect(sentani.values[at('margin')]).toBeNull();
  expect(table!.total!.values[at('income')]).toBeNull();
  expect(table!.total!.values[at('profit')]).toBeNull();
  expect(table!.total!.values[at('margin')]).toBeNull();
  expect(table!.total!.values[at('payments')]).toBe(1_300_000);
});

test('Uang splits payments by method, ages what customers and stores still owe', async () => {
  h.clock.set(Date.UTC(2026, 11, 9));
  const { p, storeA, manager, line, payment, report } = await setup();
  const qris = uuidv7(NOV15);
  await h.idb.db
    .insertInto('moneyAccounts')
    .values({
      id: qris,
      tenantId: p.tenantId,
      storeId: storeA,
      kind: 'qris',
      name: 'QRIS BRI',
      active: 1,
      roleIdsJson: '[]',
      createdAt: String(NOV15),
      updatedAt: String(NOV15),
      updatedBy: p.ownerUserId,
    })
    .execute();
  await payment(storeA, NOV15, 600_000);
  await payment(storeA, NOV15, 400_000, `account:${qris}`);
  // Paid from a customer's Titipan: counted when it was left with the store, not again.
  await payment(storeA, NOV15, 70_000, 'customer_deposits');
  await payment(storeA, OCT15, 100_000);
  // Bayar nanti: one servisan charged 300.000 on 15 Oct, 100.000 paid since; one fully paid.
  const owing = uuidv7(OCT15);
  const paid = uuidv7(NOV15);
  await line(storeA, 'receivable', OCT15, 300_000, 0, owing);
  await line(storeA, 'receivable', NOV15, 0, 100_000, owing);
  await line(storeA, 'receivable', NOV15, 250_000, 0, paid);
  await line(storeA, 'receivable', NOV15, 0, 250_000, paid);
  // A supplier bill of 500.000 due 10 Nov, 200.000 paid.
  const supplierId = uuidv7(OCT15);
  await h.idb.db
    .insertInto('purchasingSuppliers')
    .values({
      id: supplierId,
      tenantId: p.tenantId,
      name: 'Jaya Cell',
      archived: 0,
      createdAt: String(OCT15),
      createdBy: p.ownerUserId,
      updatedAt: String(OCT15),
      updatedBy: p.ownerUserId,
    })
    .execute();
  const billId = uuidv7(OCT15 + 1);
  await h.idb.db
    .insertInto('purchasingBills')
    .values({
      id: billId,
      tenantId: p.tenantId,
      storeId: storeA,
      supplierId,
      billNumber: 'B-1',
      billedOn: String(OCT15),
      dueOn: String(NOV15 - 5 * DAY),
      charges: '500000',
      status: 'open',
      createdAt: String(OCT15),
      createdBy: p.ownerUserId,
      updatedAt: String(OCT15),
      updatedBy: p.ownerUserId,
    })
    .execute();
  await h.idb.db
    .insertInto('purchasingPayments')
    .values({
      id: uuidv7(NOV15),
      tenantId: p.tenantId,
      storeId: storeA,
      supplierId,
      billId,
      amount: '200000',
      source: 'cash',
      createdBy: p.ownerUserId,
      createdAt: String(NOV15),
    })
    .execute();

  const owner = await report(p.ownerUserId, {
    report: 'money',
    from: '2026-11-01',
    to: '2026-11-30',
    storeId: storeA,
  });
  expect(owner.status).toBe(200);
  const [methods, , , owed, suppliers] = owner.body.tables;
  expect(methods!.rows.map((row) => [row.term, row.values, row.before])).toStrictEqual([
    ['method.cash', [600_000, 600], [100_000, 1000]],
    ['method.qris', [400_000, 400], [0, 0]],
    ['method.edc', [0, 0], [0, 0]],
    ['method.transfer', [0, 0], [0, 0]],
  ]);
  expect(methods!.total!.values).toStrictEqual([1_000_000, 1000]);
  // At 30 Nov the servisan's 200.000 has been owed 46 days.
  expect(owed!.snapshot).toBe(true);
  expect(owed!.rows.map((row) => [row.term, row.values])).toStrictEqual([
    ['age.upTo30', [0, 0]],
    ['age.upTo60', [200_000, 1]],
    ['age.upTo90', [0, 0]],
    ['age.over90', [0, 0]],
  ]);
  // Due 10 Nov, 20 days late at the end of November.
  expect(suppliers!.columns.map((column) => column.id)).toStrictEqual([
    'supplier',
    'owed',
    'notDue',
    'late30',
    'late60',
    'lateMore',
  ]);
  expect(suppliers!.rows.map((row) => [row.label, row.values])).toStrictEqual([
    ['Jaya Cell', [300_000, 0, 300_000, 0, 0]],
  ]);

  // Each figure opens what it adds up: the servisan still owed, and the late bill.
  const open = async (table: string, column: string, row: string) =>
    (
      await report(p.ownerUserId, {
        report: 'money',
        from: '2026-11-01',
        to: '2026-11-30',
        storeId: storeA,
        open: { table, column, row },
      })
    ).body.tables[0]!;
  const owedRecords = await open('owed', 'unpaid', 'age.upTo60');
  expect(owedRecords.rows.map((row) => [row.key, row.values])).toStrictEqual([
    [owing, [OCT15, 200_000]],
  ]);
  const lateBills = await open('suppliers', 'late30', supplierId);
  expect(lateBills.rows.map((row) => [row.label, row.values])).toStrictEqual([
    ['B-1', [OCT15, 300_000]],
  ]);
  expect((await open('suppliers', 'notDue', supplierId)).rows).toStrictEqual([]);

  // Supplier bills show buy prices: a Manajer gets no supplier table.
  const theirs = await report(manager, { report: 'money', from: '2026-11-01', to: '2026-11-30' });
  expect(theirs.body.tables.map((table) => table.id)).toStrictEqual([
    'methods',
    'storeCredit',
    'owed',
  ]);
});

test('Uang splits each store by payment method and says where its cash went', async () => {
  const { p, storeA, storeB, manager, line, payment, report } = await setup();
  const scope = { tenantId: p.tenantId, updatedBy: p.ownerUserId, active: 1 };
  const made = { createdAt: String(OCT15), updatedAt: String(OCT15) };
  const [qris, bank, second] = [uuidv7(OCT15), uuidv7(OCT15 + 1), uuidv7(OCT15 + 2)];
  const account = (id: string, kind: string, name: string, roleIdsJson = '[]') =>
    h.idb.db
      .insertInto('moneyAccounts')
      .values({ ...scope, ...made, id, storeId: storeA, kind, name, roleIdsJson })
      .execute();
  await account(qris, 'qris', 'QRIS BRI');
  await account(bank, 'transfer', 'BRI');
  await account(second, 'drawer', 'Laci aksesoris');
  const DRAWER = `account:${second}`;
  const BANK = `account:${bank}`;
  let n = 0;
  /** Cash out of a drawer, with the lines Kas posts for it. */
  const moved = async (
    subKind: 'withdrawal' | 'deposit' | 'expense',
    amount: number,
    by: string,
    more: Record<string, unknown> & { drawer?: string } = {},
  ): Promise<string> => {
    const at = NOV15 + (n += 1);
    const id = uuidv7(at);
    await h.idb.db
      .insertInto('moneyEntries')
      .values({
        id,
        tenantId: p.tenantId,
        storeId: storeA,
        kind: 'cash_moved',
        subKind,
        amount: String(amount),
        account: subKind === 'deposit' ? BANK : null,
        drawer: 'cash',
        createdAt: String(at),
        createdBy: by,
        ...more,
      })
      .execute();
    await line(storeA, more.drawer ?? 'cash', at, 0, amount, null, id);
    return id;
  };
  const paid = async (storeId: string, at: number, amount: number, into: string | null = null) => {
    await payment(storeId, at, amount, into);
    await line(storeId, into ?? 'cash', at, amount);
  };
  await paid(storeA, OCT15, 50_000);
  await paid(storeA, NOV15, 600_000);
  await paid(storeA, NOV15, 200_000, DRAWER);
  await paid(storeA, NOV15, 400_000, `account:${qris}`);
  await paid(storeB, NOV15, 70_000);
  await moved('deposit', 100_000, manager);
  await moved('expense', 30_000, manager);
  // Handed over: one still to confirm, one confirmed, one the owner took, one "Belum" since a loss.
  const waiting = await moved('withdrawal', 150_000, manager);
  await moved('withdrawal', 80_000, manager, { checkedOutcome: 'matched' });
  await moved('withdrawal', 40_000, p.ownerUserId);
  const lost = await moved('withdrawal', 20_000, manager, { checkedOutcome: 'missing' });
  await h.idb.db
    .insertInto('moneyEntries')
    .values({
      id: uuidv7(NOV15 + 50),
      tenantId: p.tenantId,
      storeId: storeA,
      kind: 'deposit_loss_recorded',
      relatedEntryId: lost,
      amount: '20000',
      account: 'owner_draw',
      createdAt: String(NOV15 + 50),
      createdBy: p.ownerUserId,
    })
    .execute();
  // Out of a bank account the owner took their own money: no cash of the store.
  await moved('withdrawal', 999_000, p.ownerUserId, { drawer: BANK });

  const november = { report: 'money', from: '2026-11-01', to: '2026-11-30' };
  const tableIn = (body: ReportRes, id: string) => body.tables.find((table) => table.id === id);
  const figures = (body: ReportRes, id: string) => {
    const table = tableIn(body, id)!;
    const ids = table.columns.slice(1).map((column) => column.id);
    const named = (values: readonly (number | null)[]) =>
      Object.fromEntries(ids.map((column, at) => [column, values[at]]));
    return {
      rows: Object.fromEntries(table.rows.map((row) => [row.key, named(row.values)])),
      total: table.total === null ? null : named(table.total.values),
    };
  };
  const owner = (await report(p.ownerUserId, november)).body;
  const split = figures(owner, 'methodStores');
  expect(split.rows[storeA]).toStrictEqual({
    payments: 1_200_000,
    methodCash: 800_000,
    methodQris: 400_000,
    methodEdc: 0,
    methodTransfer: 0,
  });
  expect(split.rows[storeB]).toMatchObject({ payments: 70_000, methodCash: 70_000 });
  expect(split.total).toMatchObject({ payments: 1_270_000, methodCash: 870_000 });
  const cash = figures(owner, 'storeCash');
  expect(cash.rows[storeA]).toStrictEqual({
    cashLeft: 430_000,
    cashUnconfirmed: 150_000,
    cashOpening: 50_000,
    cashIn: 800_000,
    cashBanked: -100_000,
    cashToOwner: -270_000,
    // The cost, and what became a loss.
    cashOther: -50_000,
  });
  expect(cash.total).toMatchObject({ cashLeft: 500_000, cashUnconfirmed: 150_000 });

  // The figure opens the one handover no owner has answered.
  const open = (table: string, column: string, row: string, userId = p.ownerUserId) =>
    report(userId, { ...november, open: { table, column, row } });
  const asked = (await open('storeCash', 'cashUnconfirmed', storeA)).body.tables[0]!;
  expect(asked.rows.map((row) => [row.key, row.term, row.values[1]])).toStrictEqual([
    [waiting, 'record.toOwner', 150_000],
  ]);
  const byQris = (await open('methodStores', 'methodQris', '')).body.tables[0]!;
  expect(byQris.rows.map((row) => row.values[1])).toStrictEqual([400_000]);

  // One store: its split is the table of methods.
  const alone = (await report(p.ownerUserId, { ...november, storeId: storeA })).body;
  expect(tableIn(alone, 'methodStores')).toBeUndefined();
  expect(tableIn(alone, 'storeCash')!.total).toBeNull();

  // A Manajer who sees a drawer's cash reads only their store, without a drawer kept to others.
  await h.idb.db
    .updateTable('moneyAccounts')
    .set({ roleIdsJson: JSON.stringify([uuidv7(OCT15)]) })
    .where('id', '=', second)
    .execute();
  // Counting blind, they are not told it at all.
  expect(tableIn((await report(manager, november)).body, 'storeCash')).toBeUndefined();
  expect((await open('storeCash', 'cashIn', '', manager)).status).toBe(403);
  const role = await h.idb.db
    .selectFrom('userRoles')
    .select('roleId')
    .where('userId', '=', manager)
    .executeTakeFirstOrThrow();
  await h.idb.db
    .insertInto('rolePermissions')
    .values({ tenantId: p.tenantId, roleId: role.roleId, permissionId: 'money.adjust_cash' })
    .execute();
  const theirs = (await report(manager, november)).body;
  expect(figures(theirs, 'storeCash').rows).toStrictEqual({
    [storeA]: { ...cash.rows[storeA], cashIn: 600_000, cashLeft: 230_000 },
  });
  const paidIn = (await open('storeCash', 'cashIn', '', manager)).body.tables[0]!;
  expect(paidIn.rows.map((row) => row.values[1])).toStrictEqual([600_000]);
  // Another store's cash opens nothing for them.
  expect((await open('storeCash', 'cashIn', storeB, manager)).body.tables[0]!.rows).toStrictEqual(
    [],
  );
});

test('Uang says what each store sold unpaid, was paid back and is still owed', async () => {
  const { p, storeA, storeB, manager, line, report } = await setup();
  const SALE = 'sales_sale';
  const [old, part, sameDay, dp, other] = [1, 2, 3, 4, 5].map((i) => uuidv7(OCT15 + i)) as [
    string,
    string,
    string,
    string,
    string,
  ];
  const charge = (storeId: string, sale: string, at: number, amount: number) =>
    line(storeId, 'receivable', at, amount, 0, sale, undefined, SALE);
  const paid = async (storeId: string, sale: string, at: number, amount: number) => {
    const id = uuidv7(at);
    await h.idb.db
      .insertInto('moneyEntries')
      .values({
        id,
        tenantId: p.tenantId,
        storeId,
        kind: 'payment_received',
        amount: String(amount),
        documentKind: SALE,
        documentId: sale,
        createdAt: String(at),
        createdBy: p.ownerUserId,
      })
      .execute();
    await line(storeId, 'receivable', at, 0, amount, sale, id, SALE);
    return id;
  };
  await charge(storeA, old, OCT15, 500_000);
  const back = await paid(storeA, old, NOV15, 200_000);
  // Lowered by the owner: neither newly taken nor paid.
  await line(storeA, 'receivable', NOV15 + DAY, 0, 30_000, old, undefined, SALE);
  // A third paid at the counter, and some more days later.
  await charge(storeA, part, NOV15, 300_000);
  await paid(storeA, part, NOV15, 100_000);
  const later = await paid(storeA, part, NOV15 + 5 * DAY, 50_000);
  // Paid off the same store day, and money paid ahead: never owed.
  await charge(storeA, sameDay, NOV15, 80_000);
  await paid(storeA, sameDay, NOV15 + 3 * HOUR, 80_000);
  await paid(storeA, dp, NOV15, 100_000);
  await charge(storeB, other, NOV15, 70_000);

  const november = { report: 'money', from: '2026-11-01', to: '2026-11-30' };
  const credit = async (userId: string, body: Record<string, unknown> = november) => {
    const { tables } = (await report(userId, body)).body;
    const table = tables.find((one) => one.id === 'storeCredit')!;
    expect(table.columns.slice(1).map((column) => column.id)).toStrictEqual([
      'creditLeft',
      'creditOpening',
      'creditNew',
      'creditPaid',
      'creditOther',
    ]);
    return {
      rows: Object.fromEntries(table.rows.map((row) => [row.key, row.values])),
      total: table.total?.values ?? null,
      owed: tables.find((one) => one.id === 'owed')!.total!.values[0],
    };
  };
  const A = [420_000, 500_000, 200_000, -250_000, -30_000];
  const B = [70_000, 0, 70_000, 0, 0];
  const owner = await credit(p.ownerUserId);
  expect(owner.rows).toStrictEqual({ [storeA]: A, [storeB]: B });
  expect(owner.total).toStrictEqual(A.map((value, i) => value + B[i]!));
  expect(owner.owed).toBe(490_000);
  // A Manajer reads their own store alone.
  expect((await credit(manager)).rows).toStrictEqual({ [storeA]: A });

  const open = async (column: string, row: string, userId = p.ownerUserId) =>
    (
      await report(userId, { ...november, open: { table: 'storeCredit', column, row } })
    ).body.tables[0]!.rows.map((one) => [one.key, one.values[1]]);
  expect(await open('creditNew', storeA)).toStrictEqual([[part, 200_000]]);
  expect(await open('creditPaid', storeA)).toStrictEqual([
    [later, -50_000],
    [back, -200_000],
  ]);
  expect(await open('creditLeft', storeA)).toStrictEqual([
    [old, 270_000],
    [part, 150_000],
  ]);
  expect(await open('creditLeft', '')).toHaveLength(3);
  for (const column of ['creditLeft', 'creditNew', 'creditPaid']) {
    expect(await open(column, storeB, manager)).toStrictEqual([]);
  }
});

test('a servisan whose handover was taken back is no debt until it goes home again, then from that day', async () => {
  h.clock.set(Date.UTC(2026, 11, 9));
  const { p, storeA, line, report } = await setup();
  const ticket = uuidv7(OCT15);
  const customer = uuidv7(OCT15 - 1);
  const scope = { tenantId: p.tenantId, storeId: storeA };
  await h.idb.db
    .insertInto('repairCustomers')
    .values({
      ...scope,
      id: customer,
      name: 'Yohana Wenda',
      createdBy: p.ownerUserId,
      createdAt: String(OCT15),
      updatedBy: p.ownerUserId,
      updatedAt: String(OCT15),
    })
    .execute();
  await h.idb.db
    .insertInto('repairTickets')
    .values({
      ...scope,
      id: ticket,
      ticketNumber: 'K-0001',
      customerId: customer,
      deviceBrand: 'Samsung',
      deviceModel: 'A55',
      deviceColor: '',
      complaint: 'LCD',
      intakeNotes: '',
      checklistJson: '[]',
      peripheralsJson: '[]',
      location: 'in_store',
      outcome: 'repaired',
      quoteTotal: '300000',
      createdAt: String(OCT15),
      createdBy: p.ownerUserId,
      updatedAt: String(OCT15),
    })
    .execute();
  const event = (kind: string, at: number) =>
    h.idb.db
      .insertInto('repairTicketEvents')
      .values({
        ...scope,
        id: uuidv7(at),
        ticketId: ticket,
        kind,
        actorId: p.ownerUserId,
        at: String(at),
        detailJson: '{}',
      })
      .execute();
  await line(storeA, 'receivable', OCT15, 300_000, 0, ticket);
  await event('repair.device_returned', OCT15);
  await event('repair.handover_reversed', NOV15);
  const days = (from: string, to: string) => ({ report: 'money', from, to, storeId: storeA });
  const owed = async (from: string, to: string) =>
    (await report(p.ownerUserId, days(from, to))).body.tables
      .find((table) => table.id === 'owed')!
      .rows.flatMap((row) => (row.values[0] === 0 ? [] : [[row.term, ...row.values]]));
  const asked = async () => {
    const db = h.idb.db as unknown as TenantDb;
    const where = {
      storeIds: [storeA],
      storeNames: new Map([[storeA, 'Sorong Kota']]),
      now: h.clock.now(),
    };
    const repairs = await findRepairs(db, { ...where, moneyIds: [storeA] });
    return [(await findOwing(db, where)).totalRp, repairs.rows[0]?.owed];
  };
  const credit = async (from: string, to: string) =>
    (await report(p.ownerUserId, days(from, to))).body.tables.find(
      (table) => table.id === 'storeCredit',
    )!.rows[0]!.values;
  // Left, as the days began, newly taken, paid back, the rest.
  expect(await credit('2026-10-01', '2026-10-31')).toStrictEqual([300_000, 0, 300_000, 0, 0]);
  expect(await credit('2026-11-01', '2026-11-30')).toStrictEqual([0, 300_000, 0, 0, -300_000]);
  // Owed at the end of October; back in the store in November.
  expect(await owed('2026-10-01', '2026-10-31')).toStrictEqual([['age.upTo30', 300_000, 1]]);
  expect(await owed('2026-11-01', '2026-11-30')).toStrictEqual([]);
  expect(await asked()).toStrictEqual([0, 0]);
  const listed = await report(p.ownerUserId, {
    ...days('2026-11-01', '2026-11-30'),
    open: { table: 'owed', column: 'unpaid', row: '' },
  });
  expect(listed.body.tables[0]!.rows).toStrictEqual([]);
  // Neraca is the ledger's, which holds the charge all along.
  const [assets] = (
    await report(p.ownerUserId, { ...days('2026-11-01', '2026-11-30'), report: 'balance' })
  ).body.tables;
  expect(assets!.rows.find((row) => row.term === 'asset.receivable')!.values).toStrictEqual([
    300_000,
  ]);

  await event('repair.device_returned', NOV15 + 20 * DAY);
  await h.idb.db
    .updateTable('repairTickets')
    .set({ location: 'returned' })
    .where('id', '=', ticket)
    .execute();
  expect(await owed('2026-12-01', '2026-12-09')).toStrictEqual([['age.upTo30', 300_000, 1]]);
  expect(await credit('2026-12-01', '2026-12-09')).toStrictEqual([300_000, 0, 300_000, 0, 0]);
  // Each list says who owes it.
  for (const [table, column] of [
    ['owed', 'unpaid'],
    ['storeCredit', 'creditNew'],
  ]) {
    const { rows } = (
      await report(p.ownerUserId, {
        ...days('2026-12-01', '2026-12-09'),
        open: { table, column, row: '' },
      })
    ).body.tables[0]!;
    expect(rows.map((row) => [row.label, row.detail, row.record?.id])).toStrictEqual([
      ['K-0001', 'Yohana Wenda', ticket],
    ]);
  }
  expect(await owed('2026-11-01', '2026-11-30')).toStrictEqual([]);
  expect(await asked()).toStrictEqual([300_000, 300_000]);
});

test('a period longer than the limit, or ending before it starts, is refused', async () => {
  const { p, report } = await setup();
  expect(
    (await report(p.ownerUserId, { report: 'stores', from: '2025-01-01', to: '2026-11-30' }))
      .status,
  ).toBe(422);
  expect(
    (await report(p.ownerUserId, { report: 'stores', from: '2026-11-30', to: '2026-11-01' }))
      .status,
  ).toBe(422);
});

test('Penjualan names each part sold with its cost at the moving average; a Manajer sees no cost', async () => {
  const { p, storeA, manager, report } = await setup();
  const itemId = await stockedPart(p.tenantId, storeA, p.ownerUserId, 'Tempered glass A55');
  // Two sold on 15 Nov at 250.000 each; one in October at 200.000.
  const sale = async (
    at: number,
    qty: number,
    price: number,
    item = itemId,
    cancelledAt?: number,
  ) => {
    const saleId = uuidv7(at + Math.floor(Math.random() * 1000));
    await h.idb.db
      .insertInto('salesSales')
      .values({
        id: saleId,
        tenantId: p.tenantId,
        storeId: storeA,
        saleNumber: `J-${saleId.slice(-4)}`,
        customerId: null,
        categoryId: uuidv7(at),
        total: String(qty * price),
        pieces: qty,
        soldBy: p.ownerUserId,
        soldAt: String(at),
        ...(cancelledAt === undefined
          ? {}
          : { cancelledBy: p.ownerUserId, cancelledAt: String(cancelledAt) }),
      })
      .execute();
    await h.idb.db
      .insertInto('salesSaleLines')
      .values({
        saleId,
        tenantId: p.tenantId,
        storeId: storeA,
        position: 0,
        itemId: item,
        name: 'Tempered glass A55',
        qty,
        unitPrice: String(price),
      })
      .execute();
    await moved(p.tenantId, storeA, p.ownerUserId, item, 'sold', qty, at, 'sale', saleId);
    // Batalkan penjualan puts the pieces back under the same sale.
    if (cancelledAt !== undefined) {
      await moved(
        p.tenantId,
        storeA,
        p.ownerUserId,
        item,
        'sold',
        -qty,
        cancelledAt,
        'sale',
        saleId,
      );
    }
  };
  await sale(NOV15, 2, 250_000);
  await sale(OCT15, 1, 200_000);
  // Sold and taken back the same day: neither pieces, income nor cost count.
  await sale(NOV15, 3, 250_000, itemId, NOV15 + 1);
  // Sold in October and taken back in November: it leaves both months, its cost with it.
  await sale(OCT15, 4, 250_000, itemId, NOV15);

  const owner = await report(p.ownerUserId, {
    report: 'sales',
    from: '2026-11-01',
    to: '2026-11-30',
    storeId: storeA,
  });
  expect(owner.status).toBe(200);
  const [items, categories] = owner.body.tables;
  expect(items!.columns.map((column) => column.id)).toStrictEqual([
    'item',
    'sold',
    'income',
    'cost',
    'profit',
    'margin',
  ]);
  expect(items!.rows).toStrictEqual([
    {
      key: itemId,
      label: 'Tempered glass A55',
      values: [2, 500_000, 200_000, 300_000, 600],
      before: [1, 200_000, 100_000, 100_000, 500],
    },
  ]);
  // A part with no category is filed under the app's own words.
  expect(categories!.rows.map((row) => [row.term, row.values])).toStrictEqual([
    ['noCategory', [2, 500_000, 200_000, 300_000, 600]],
  ]);

  // A part sold before its buy price was filled in: its row and the total show no cost or profit.
  const unpriced = await stockedPart(p.tenantId, storeA, p.ownerUserId, 'Kabel data', null);
  await sale(NOV15, 1, 50_000, unpriced);
  const after = await report(p.ownerUserId, {
    report: 'sales',
    from: '2026-11-01',
    to: '2026-11-30',
    storeId: storeA,
  });
  const [withUnpriced] = after.body.tables;
  expect(withUnpriced!.rows.find((row) => row.key === unpriced)!.values).toStrictEqual([
    1,
    50_000,
    null,
    null,
    null,
  ]);
  expect(withUnpriced!.total!.values).toStrictEqual([3, 550_000, null, null, null]);

  const theirs = await report(manager, { report: 'sales', from: '2026-11-01', to: '2026-11-30' });
  expect(theirs.status).toBe(200);
  expect(theirs.body.tables[0]!.columns.map((column) => column.id)).toStrictEqual([
    'item',
    'sold',
    'income',
  ]);
});

test('Penjualan takes a sale’s discount off its parts by their value, as Laba rugi does', async () => {
  const { p, storeA, report } = await setup();
  const glass = await stockedPart(p.tenantId, storeA, p.ownerUserId, 'Tempered glass A15');
  const cable = await stockedPart(p.tenantId, storeA, p.ownerUserId, 'Kabel data');
  const saleId = uuidv7(NOV15);
  // 4 glasses at 25.000 and a cable at 50.000, with 20.000 off the sale: 130.000 taken.
  await h.idb.db
    .insertInto('salesSales')
    .values({
      id: saleId,
      tenantId: p.tenantId,
      storeId: storeA,
      saleNumber: 'J-0001',
      customerId: null,
      categoryId: uuidv7(NOV15 + 1),
      total: '130000',
      discount: '20000',
      pieces: 5,
      soldBy: p.ownerUserId,
      soldAt: String(NOV15),
    })
    .execute();
  for (const [position, itemId, qty, price] of [
    [0, glass, 4, 25_000],
    [1, cable, 1, 50_000],
  ] as const) {
    await h.idb.db
      .insertInto('salesSaleLines')
      .values({
        saleId,
        tenantId: p.tenantId,
        storeId: storeA,
        position,
        itemId,
        name: '',
        qty,
        unitPrice: String(price),
      })
      .execute();
  }
  const sales = await report(p.ownerUserId, {
    report: 'sales',
    from: '2026-11-01',
    to: '2026-11-30',
    storeId: storeA,
  });
  const [items] = sales.body.tables;
  const income = items!.columns.findIndex((column) => column.id === 'income') - 1;
  // Two thirds of the discount on the glasses, one third on the cable, whole rupiah that add up.
  expect(Object.fromEntries(items!.rows.map((row) => [row.key, row.values[income]]))).toStrictEqual(
    {
      [glass]: 86_667,
      [cable]: 43_333,
    },
  );
  expect(items!.total!.values[income]).toBe(130_000);
});

test('Penjualan counts sales by customer, cashier and hour, each tying to its records', async () => {
  const { p, storeA, manager, report } = await setup();
  const glass = await stockedPart(p.tenantId, storeA, p.ownerUserId, 'Tempered glass A15');
  const buyer = uuidv7(OCT15);
  await h.idb.db
    .insertInto('repairCustomers')
    .values({
      id: buyer,
      tenantId: p.tenantId,
      storeId: storeA,
      name: 'Konter Berkah',
      createdAt: String(OCT15),
      createdBy: p.ownerUserId,
      updatedAt: String(OCT15),
      updatedBy: p.ownerUserId,
    })
    .execute();
  let n = 0;
  // Two lines of 25.000 a piece, 5.000 off the whole sale.
  const sale = async (at: number, by: string, customerId: string | null) => {
    n += 1;
    const saleId = uuidv7(at + n);
    await h.idb.db
      .insertInto('salesSales')
      .values({
        id: saleId,
        tenantId: p.tenantId,
        storeId: storeA,
        saleNumber: `J-000${String(n)}`,
        customerId,
        categoryId: uuidv7(NOV15 + 1),
        total: '45000',
        discount: '5000',
        pieces: 2,
        soldBy: by,
        soldAt: String(at),
      })
      .execute();
    await h.idb.db
      .insertInto('salesSaleLines')
      .values({
        saleId,
        tenantId: p.tenantId,
        storeId: storeA,
        position: 0,
        itemId: glass,
        name: 'Tempered glass A15',
        qty: 2,
        unitPrice: '25000',
      })
      .execute();
    await moved(p.tenantId, storeA, by, glass, 'sold', 2, at, 'sale', saleId);
    return saleId;
  };
  const morning = Date.parse('2026-11-10T08:59:59+09:00');
  const noon = Date.parse('2026-11-10T11:00:00+09:00');
  const bought = await sale(morning, p.ownerUserId, buyer);
  await sale(noon, manager, buyer);
  await sale(noon, manager, null);
  // A warranty swap costs a piece to the customer and the cashier of the sale it is claimed on.
  const claimId = uuidv7(noon + 50);
  await h.idb.db
    .insertInto('salesWarrantyClaims')
    .values({
      id: claimId,
      tenantId: p.tenantId,
      storeId: storeA,
      saleId: bought,
      itemId: glass,
      qty: 1,
      reason: 'Retak',
      claimedAt: String(noon),
      claimedBy: manager,
    })
    .execute();
  await moved(p.tenantId, storeA, manager, glass, 'sold', 1, noon, 'warranty', claimId);
  // One of the morning's two pieces came back at 11: off the buyer and the morning's cashier, in
  // the hour it came back.
  const returnId = uuidv7(noon + 60);
  await h.idb.db
    .insertInto('salesReturns')
    .values({
      id: returnId,
      tenantId: p.tenantId,
      storeId: storeA,
      saleId: bought,
      amount: '22500',
      reason: 'Salah tipe',
      returnedAt: String(noon + 60),
      returnedBy: manager,
    })
    .execute();
  await h.idb.db
    .insertInto('salesReturnLines')
    .values({
      returnId,
      tenantId: p.tenantId,
      storeId: storeA,
      saleId: bought,
      itemId: glass,
      qty: 1,
      damaged: 0,
    })
    .execute();

  const asked = { report: 'sales', from: '2026-11-01', to: '2026-11-30', storeId: storeA };
  const sales = await report(p.ownerUserId, asked);
  expect(sales.status).toBe(200);
  const table = (id: string) => sales.body.tables.find((one) => one.id === id)!;
  const rowsOf = (id: string) => table(id).rows.map((row) => [row.term ?? row.key, row.values]);
  expect(table('customers').columns.map((column) => column.id)).toStrictEqual([
    'customer',
    'sales',
    'income',
    'cost',
    'profit',
  ]);
  expect(rowsOf('customers')).toStrictEqual([
    [buyer, [2, 67_500, 500_000, -432_500]],
    ['noCustomer', [1, 45_000, 200_000, -155_000]],
  ]);
  expect(table('customers').rows[0]!.label).toBe('Konter Berkah');
  expect(rowsOf('cashiers')).toStrictEqual([
    [manager, [2, 90_000, 400_000, -310_000]],
    [p.ownerUserId, [1, 22_500, 300_000, -277_500]],
  ]);
  // Every hour between the first and the last shows, the quiet ones at nothing.
  expect(table('hours').rows.map((row) => [row.key, row.values])).toStrictEqual([
    ['08', [1, 45_000]],
    ['09', [0, 0]],
    ['10', [0, 0]],
    ['11', [2, 67_500]],
  ]);
  const taken = (id: string) =>
    table(id).total!.values[table(id).columns.findIndex((column) => column.id === 'income') - 1];
  for (const id of ['customers', 'cashiers', 'hours']) expect(taken(id)).toBe(taken('items'));

  // Each row opens the sale lines it counts, at what was charged: they add up to it.
  for (const id of ['customers', 'cashiers', 'hours'] as const) {
    for (const row of table(id).rows) {
      if (row.values[1] === 0) continue;
      const open = { table: id, column: 'income', row: row.key };
      const records = (await report(p.ownerUserId, { ...asked, open })).body.tables[0]!;
      expect(records.rows.reduce((sum, one) => sum + one.values[2]!, 0)).toBe(row.values[1]);
    }
  }
  const bad = { table: 'hours', column: 'income', row: '24' };
  expect((await report(p.ownerUserId, { ...asked, open: bad })).status).toBe(422);

  // A Manajer reads what was taken, never what it cost.
  const theirs = await report(manager, asked);
  expect(
    theirs.body.tables.find((one) => one.id === 'cashiers')!.columns.map((column) => column.id),
  ).toStrictEqual(['person', 'sales', 'income']);
});

test('Penjualan lists a part only swapped under warranty, so its costs add up to the total', async () => {
  const { p, storeA, report } = await setup();
  const glass = await stockedPart(p.tenantId, storeA, p.ownerUserId, 'Tempered glass A15');
  const saleId = uuidv7(OCT15);
  await h.idb.db
    .insertInto('salesSales')
    .values({
      id: saleId,
      tenantId: p.tenantId,
      storeId: storeA,
      saleNumber: 'J-0001',
      customerId: null,
      categoryId: uuidv7(NOV15 + 1),
      total: '25000',
      discount: '0',
      pieces: 1,
      soldBy: p.ownerUserId,
      soldAt: String(OCT15),
    })
    .execute();
  const claimId = uuidv7(NOV15);
  await h.idb.db
    .insertInto('salesWarrantyClaims')
    .values({
      id: claimId,
      tenantId: p.tenantId,
      storeId: storeA,
      saleId,
      itemId: glass,
      qty: 1,
      reason: 'Retak',
      claimedAt: String(NOV15),
      claimedBy: p.ownerUserId,
    })
    .execute();
  await moved(p.tenantId, storeA, p.ownerUserId, glass, 'sold', 1, NOV15, 'warranty', claimId);
  const sales = await report(p.ownerUserId, {
    report: 'sales',
    from: '2026-11-01',
    to: '2026-11-30',
    storeId: storeA,
  });
  for (const id of ['items', 'categories', 'cashiers']) {
    const table = sales.body.tables.find((one) => one.id === id)!;
    const cost = table.columns.findIndex((column) => column.id === 'cost') - 1;
    expect(table.rows.map((row) => row.values[cost])).toStrictEqual([100_000]);
  }
});

test('Penjualan takes a paket’s saving and the cash rounding off its parts too', async () => {
  const { p, storeA, report } = await setup();
  const glass = await stockedPart(p.tenantId, storeA, p.ownerUserId, 'Tempered glass A15');
  const cable = await stockedPart(p.tenantId, storeA, p.ownerUserId, 'Kabel data');
  const saleId = uuidv7(NOV15);
  // 150.000 of lines, 20.000 off, a paket saving 10.000, rounded up by 30: 120.030 taken.
  await h.idb.db
    .insertInto('salesSales')
    .values({
      id: saleId,
      tenantId: p.tenantId,
      storeId: storeA,
      saleNumber: 'J-0001',
      customerId: null,
      categoryId: uuidv7(NOV15 + 1),
      total: '120030',
      discount: '20000',
      rounding: 30,
      pieces: 5,
      soldBy: p.ownerUserId,
      soldAt: String(NOV15),
    })
    .execute();
  for (const [position, itemId, qty, price] of [
    [0, glass, 4, 25_000],
    [1, cable, 1, 50_000],
  ] as const) {
    await h.idb.db
      .insertInto('salesSaleLines')
      .values({
        saleId,
        tenantId: p.tenantId,
        storeId: storeA,
        position,
        itemId,
        name: '',
        qty,
        unitPrice: String(price),
      })
      .execute();
  }
  const sales = await report(p.ownerUserId, {
    report: 'sales',
    from: '2026-11-01',
    to: '2026-11-30',
    storeId: storeA,
  });
  const [items] = sales.body.tables;
  const income = items!.columns.findIndex((column) => column.id === 'income') - 1;
  // All 29.970 taken off is shared by value: what the parts count adds up to what was charged.
  expect(Object.fromEntries(items!.rows.map((row) => [row.key, row.values[income]]))).toStrictEqual(
    {
      [glass]: 80_020,
      [cable]: 40_010,
    },
  );
  expect(items!.total!.values[income]).toBe(120_030);
});

test("Servisan counts each technician's work, income and parts at cost, and each repair type", async () => {
  const { p, storeA, manager, line, report } = await setup();
  const itemId = await stockedPart(p.tenantId, storeA, p.ownerUserId, 'LCD Samsung A55');
  const ticket = async (
    at: number,
    over: { technicianId?: string; returnedAt?: number; cancelledAt?: number; types?: unknown[] },
  ) => {
    const id = uuidv7(at + Math.floor(Math.random() * 1000));
    await h.idb.db
      .insertInto('repairTickets')
      .values({
        id,
        tenantId: p.tenantId,
        storeId: storeA,
        ticketNumber: `K-${id.slice(-5)}`,
        customerId: uuidv7(at),
        deviceBrand: 'Samsung',
        deviceModel: 'A55',
        deviceColor: 'Hitam',
        complaint: 'LCD',
        intakeNotes: '',
        checklistJson: '[]',
        peripheralsJson: '[]',
        location: 'in_store',
        outcome: 'in_progress',
        quoteTotal: '0',
        createdAt: String(at - DAY),
        createdBy: p.ownerUserId,
        updatedAt: String(at),
        technicianId: over.technicianId ?? null,
        returnedAt: over.returnedAt === undefined ? null : String(over.returnedAt),
        cancelledAt: over.cancelledAt === undefined ? null : String(over.cancelledAt),
        repairTypesJson: JSON.stringify(over.types ?? []),
      })
      .execute();
    return id;
  };
  const lcd = { item: 'lcd-custom', label: 'Ganti LCD', warrantyDays: 30, needsVideo: false };
  const done = await ticket(NOV15, {
    technicianId: manager,
    returnedAt: NOV15,
    types: [lcd, { item: 'cleaning', label: null, warrantyDays: 0, needsVideo: false }],
  });
  await line(storeA, 'service_revenue', NOV15, 0, 400_000, done);
  await line(storeA, 'receivable', NOV15, 400_000, 0, done);
  await moved(p.tenantId, storeA, p.ownerUserId, itemId, 'taken', 1, NOV15, 'repair_ticket', done);
  await ticket(NOV15, { cancelledAt: NOV15 });
  await ticket(OCT15, { technicianId: manager, returnedAt: OCT15, types: [lcd] });

  const owner = await report(p.ownerUserId, {
    report: 'repairs',
    from: '2026-11-01',
    to: '2026-11-30',
    storeId: storeA,
  });
  expect(owner.status).toBe(200);
  const [technicians, types] = owner.body.tables;
  expect(technicians!.columns.map((column) => column.id)).toStrictEqual([
    'technician',
    'returned',
    'income',
    'cost',
    'profit',
    'margin',
    'cancelled',
  ]);
  expect(
    technicians!.rows.map((row) => [row.label, row.term, row.values, row.before]),
  ).toStrictEqual([
    ['M', undefined, [1, 400_000, 100_000, 300_000, 750, 0], [1, 0, 0, 0, null, 0]],
    ['none', 'noTechnician', [0, 0, 0, 0, null, 1], [null, null, null, null, null, null]],
  ]);
  expect(technicians!.total!.values).toStrictEqual([1, 400_000, 100_000, 300_000, 750, 1]);
  // A built-in type recorded no name; the device words it. Shares are of servisan handed back.
  expect(types!.rows.map((row) => [row.key, row.label, row.values, row.before])).toStrictEqual([
    ['cleaning', '', [1, 1000], [null, null]],
    ['lcd-custom', 'Ganti LCD', [1, 1000], [1, 1000]],
  ]);

  const theirs = await report(manager, { report: 'repairs', from: '2026-11-01', to: '2026-11-30' });
  expect(theirs.body.tables[0]!.columns.map((column) => column.id)).toStrictEqual([
    'technician',
    'returned',
    'income',
    'cancelled',
  ]);

  // What an outside technician asked has a column of its own, from the day the phone came back, and
  // comes off the profit; until someone says the price, neither is known.
  const job = uuidv7(NOV15);
  await h.idb.db
    .insertInto('repairOutsideJobs')
    .values({
      id: job,
      tenantId: p.tenantId,
      storeId: storeA,
      ticketId: done,
      technician: 'Pak Budi',
      backBy: p.ownerUserId,
      backAt: String(NOV15),
      price: '60000',
    })
    .execute();
  const costs = async () => {
    const [table] = (
      await report(p.ownerUserId, {
        report: 'repairs',
        from: '2026-11-01',
        to: '2026-11-30',
        storeId: storeA,
      })
    ).body.tables;
    return [...table!.rows[0]!.values.slice(2, 5), table!.outsideUnpriced];
  };
  expect(await costs()).toStrictEqual([100_000, 60_000, 240_000, undefined]);
  await h.idb.db
    .updateTable('repairOutsideJobs')
    .set({ price: null })
    .where('id', '=', job)
    .execute();
  // The table says how many prices are missing.
  expect(await costs()).toStrictEqual([100_000, null, null, 1]);
});

test('Servisan lists what each technician took and bought for work, as Laba rugi counts it', async () => {
  const { p, storeA, manager, line, report } = await setup();
  const owner = p.ownerUserId;
  const glue = await stockedPart(p.tenantId, storeA, owner, 'Lem T-7000', 5_000);
  const unpriced = await stockedPart(p.tenantId, storeA, owner, 'Obeng', null);
  const technician = await seedUser(h, {
    tenantId: p.tenantId,
    name: 'Teknisi',
    storeIds: [storeA],
    roleKeys: ['technician'],
  });
  let n = 0;
  const work = async (itemId: string, qty: number, by: string, takeId?: string, at = NOV15) => {
    const id = uuidv7(at + (n += 1));
    await h.idb.db
      .insertInto('inventoryMovements')
      .values({
        id,
        tenantId: p.tenantId,
        storeId: storeA,
        itemId,
        kind: takeId === undefined ? 'taken' : 'put_back',
        qty,
        at: String(at + n),
        userId: by,
        useKind: 'shop_work',
        useId: takeId ?? id,
      })
      .execute();
    return id;
  };
  const bought = async (amount: number, takenBy: string | null, reason: string) => {
    const id = uuidv7(NOV15 + (n += 1));
    await h.idb.db
      .insertInto('moneyEntries')
      .values({
        id,
        tenantId: p.tenantId,
        storeId: storeA,
        kind: 'cash_moved',
        subKind: 'expense',
        category: 'repair-supplies',
        amount: String(amount),
        reason,
        takenBy,
        createdAt: String(NOV15),
        createdBy: owner,
      })
      .execute();
    await line(storeA, 'repair_supplies', NOV15, amount, 0, null, id);
    await line(storeA, 'cash', NOV15, 0, amount, null, id);
  };
  // Three taken, one of them put back by the owner: two still count for the technician.
  const take = await work(glue, -3, technician);
  await work(glue, 1, owner, take);
  await work(glue, -1, manager);
  await bought(30_000, technician, 'Lem UV');
  await bought(12_000, null, 'Dari mutasi bank');

  const period = { from: '2026-11-01', to: '2026-11-30', storeId: storeA };
  const supplies = async (by: string, open?: { column: string; row: string }) => {
    const { body } = await report(by, {
      report: 'repairs',
      ...period,
      ...(open && { open: { table: 'repairSupplies', ...open } }),
    });
    return open ? body.tables[0]! : body.tables.find((table) => table.id === 'repairSupplies');
  };
  const table = (await supplies(owner))!;
  expect(table.columns.map((column) => column.id)).toStrictEqual([
    'technician',
    'amount',
    'fromStock',
    'bought',
  ]);
  expect(table.rows.map((row) => [row.key, row.values])).toStrictEqual([
    [technician, [40_000, 10_000, 30_000]],
    [manager, [5_000, 5_000, 0]],
    ['none', [12_000, 0, 12_000]],
  ]);
  expect(table.total!.values).toStrictEqual([57_000, 15_000, 42_000]);

  // Laba rugi takes off the same.
  const profit = (await report(owner, { report: 'profit', ...period })).body.tables[0]!;
  const row = profit.rows.find((one) => one.key === 'supplies')!;
  expect(row.values[0]).toBe(-57_000);

  // Each figure opens what it adds up, newest first.
  const from = await supplies(owner, { column: 'fromStock', row: technician });
  expect(from!.rows.map((one) => one.label)).toStrictEqual(['Lem T-7000', 'Lem T-7000']);
  const cash = await supplies(owner, { column: 'bought', row: technician });
  expect(cash!.rows.map((one) => one.label)).toStrictEqual(['Lem UV']);

  // What things cost is not a Manajer's to read, by the table or by asking for its records.
  expect(await supplies(manager)).toBeUndefined();
  const asked = await report(manager, {
    report: 'repairs',
    ...period,
    open: { table: 'repairSupplies', column: 'fromStock', row: '' },
  });
  expect(asked.status).toBe(403);

  // A tool with no buy price leaves the sum unknown, never short.
  await work(unpriced, -1, technician);
  const after = (await supplies(owner))!.rows.find((one) => one.key === technician)!;
  expect(after.values).toStrictEqual([null, null, 30_000]);
});

test('Kontrol staf counts what each person did that an owner checks; a Manajer sees their store', async () => {
  const { p, storeA, storeB, manager, line, report } = await setup();
  let n = 0;
  const entry = (
    at: number,
    kind: string,
    amount: number,
    by: string,
    over: { relatedEntryId?: string; voidedAt?: number; storeId?: string; account?: string } = {},
  ) => {
    const id = uuidv7(at + (n += 1));
    return h.idb.db
      .insertInto('moneyEntries')
      .values({
        id,
        tenantId: p.tenantId,
        storeId: over.storeId ?? storeA,
        kind,
        amount: String(amount),
        createdAt: String(at),
        createdBy: by,
        relatedEntryId: over.relatedEntryId ?? null,
        account: over.account ?? null,
        voidedAt: over.voidedAt === undefined ? null : String(over.voidedAt),
      })
      .execute()
      .then(() => id);
  };
  // The Manajer counted the drawer 50.000 short; the owner booked it.
  const count = await entry(NOV15, 'cash_counted', 950_000, manager);
  await entry(NOV15 + HOUR, 'cash_adjusted', -50_000, p.ownerUserId, { relatedEntryId: count });
  // The first count of a second drawer found the 300.000 it started with: nobody's difference.
  const first = await entry(NOV15, 'cash_counted', 300_000, manager);
  const opened = await entry(NOV15, 'cash_adjusted', 300_000, manager, { relatedEntryId: first });
  await line(storeA, 'opening_balance', NOV15, 0, 300_000, null, opened);
  // Counted on October's last evening and booked in November: October's difference, as in Laba rugi.
  const october = await entry(NOV15 - 15 * DAY, 'cash_counted', 990_000, manager);
  await entry(NOV15, 'cash_adjusted', -7_000, p.ownerUserId, { relatedEntryId: october });
  // Taking back a sale, or a bon from before Bolusi entered by mistake, gives nothing away.
  await entry(NOV15, 'charge_reduced', 600_000, manager, { account: 'sales_revenue' });
  await entry(NOV15, 'charge_reduced', 700_000, manager, { account: 'opening_balance' });
  // They took 20.000 off a bill, and voided one of their own records.
  await entry(NOV15, 'charge_reduced', 20_000, manager);
  await entry(NOV15 - DAY, 'cash_moved', 10_000, manager, { voidedAt: NOV15 });
  // In October they took 5.000 off a bill.
  await entry(OCT15, 'charge_reduced', 5_000, manager);
  // At Sentani, which a Manajer of Sorong Kota does not read, the owner took 30.000 off.
  await entry(NOV15, 'charge_reduced', 30_000, p.ownerUserId, { storeId: storeB });
  // They emptied two carts, one with an item that has no price; the owner emptied one at Sentani.
  const emptied = (at: number, by: string, storeId: string, prices: readonly (number | null)[]) =>
    h.idb.db
      .insertInto('salesEmptiedCarts')
      .values({
        id: uuidv7(at + (n += 1)),
        tenantId: p.tenantId,
        storeId,
        lines: JSON.stringify(
          prices.map((unitPrice, i) => ({
            itemId: uuidv7(at),
            name: `Barang ${String(i + 1)}`,
            qty: i + 1,
            unitPrice,
          })),
        ),
        total: prices.includes(null) ? null : '100000',
        emptiedBy: by,
        emptiedAt: String(at),
      })
      .execute();
  await emptied(NOV15, manager, storeA, [100_000]);
  await emptied(NOV15 + HOUR, manager, storeA, [1000, null, 1000, 1000, 1000, 1000, 1000]);
  await emptied(NOV15, p.ownerUserId, storeB, [100_000]);
  // They put one part into Rusak, and their count found one fewer than the phone showed.
  const itemId = await stockedPart(p.tenantId, storeA, p.ownerUserId, 'LCD Oppo A3s');
  for (const [kind, qty, place, fromPlace] of [
    ['moved', 1, 'rusak', 'stock'],
    ['counted', -1, 'stock', null],
  ] as const) {
    await h.idb.db
      .insertInto('inventoryMovements')
      .values({
        id: uuidv7(NOV15 + (n += 1)),
        tenantId: p.tenantId,
        storeId: storeA,
        itemId,
        kind,
        qty,
        place,
        fromPlace,
        counted: kind === 'counted' ? 8 : null,
        at: String(NOV15 + n),
        userId: manager,
      })
      .execute();
  }

  const owner = await report(p.ownerUserId, {
    report: 'staff',
    from: '2026-11-01',
    to: '2026-11-30',
  });
  expect(owner.status).toBe(200);
  const [staff] = owner.body.tables;
  expect(staff!.columns.map((column) => column.id)).toStrictEqual([
    'person',
    'cashDifference',
    'discounts',
    'discountCount',
    'voided',
    'emptiedCarts',
    'salesCancelled',
    'salesReturned',
    'cancelled',
    'damaged',
    'countedShort',
    'refused',
  ]);
  // Most to look at first.
  expect(staff!.rows.map((row) => [row.label, row.values, row.before])).toStrictEqual([
    ['M', [-50_000, 20_000, 1, 1, 2, 0, 0, 0, 1, 1, 0], [-7_000, 5_000, 1, 0, 0, 0, 0, 0, 0, 0, 0]],
    ['O', [0, 30_000, 1, 0, 1, 0, 0, 0, 0, 0, 0], [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]],
  ]);
  expect(staff!.total!.values).toStrictEqual([-50_000, 50_000, 2, 1, 3, 0, 0, 0, 1, 1, 0]);

  // Behind each figure stand the records it counts, and no other.
  for (const [column, values] of [
    ['cashDifference', [[NOV15, -50_000]]],
    ['discounts', [[NOV15, 20_000]]],
  ] as const) {
    const behind = await report(p.ownerUserId, {
      report: 'staff',
      from: '2026-11-01',
      to: '2026-11-30',
      open: { table: 'staff', column, row: manager },
    });
    expect(behind.body.tables[0]!.rows.map((row) => row.values)).toStrictEqual(values);
  }

  // The Manajer reads Sorong Kota only: the owner's discount at Sentani is not theirs to see.
  const theirs = await report(manager, { report: 'staff', from: '2026-11-01', to: '2026-11-30' });
  expect(theirs.status).toBe(200);
  // They count the drawer blind while they may cancel no payment: its differences are not shown.
  expect(theirs.body.tables[0]!.columns.map((column) => column.id)).not.toContain('cashDifference');
  expect(theirs.body.tables[0]!.rows.map((row) => row.label)).toStrictEqual(['M']);

  // Opened, each emptied cart says what it held and came to, only in the stores they read.
  const carts = await report(manager, {
    report: 'staff',
    from: '2026-11-01',
    to: '2026-11-30',
    open: { table: 'staff', column: 'emptiedCarts', row: '' },
  });
  expect(carts.status).toBe(200);
  expect(
    carts.body.tables[0]!.rows.map((row) => [row.label, row.detail, row.values]),
  ).toStrictEqual([
    [
      '1\u00a0×\u00a0Barang 1, 2\u00a0×\u00a0Barang 2, 3\u00a0×\u00a0Barang 3, 4\u00a0×\u00a0Barang 4, 5\u00a0×\u00a0Barang 5, +2',
      'M',
      [NOV15 + HOUR, null],
    ],
    ['1\u00a0×\u00a0Barang 1', 'M', [NOV15, 100_000]],
  ]);
});

test('a cash difference is on the shift it happened in, not on whoever counted it', async () => {
  const { p, storeA, manager, report } = await setup();
  const { tenantId, ownerUserId: owner } = p;
  let n = 0;
  const count = async (
    at: number,
    shift: string,
    by: string,
    counted: number,
    seen: number,
    drawer: string | null = null,
  ) => {
    const id = uuidv7(at + (n += 1));
    await h.idb.db
      .insertInto('moneyEntries')
      .values({
        id,
        tenantId,
        storeId: storeA,
        kind: 'cash_counted',
        amount: String(counted),
        createdAt: String(at),
        createdBy: by,
        countShift: shift,
        expectedSeen: String(seen),
        drawer,
      })
      .execute();
    return id;
  };
  await count(NOV15 - 12 * HOUR, 'close', owner, 100_000, 100_000);
  // The Manajer opened 10.000 short; the owner counted at closing, 50.000 short in all.
  await count(NOV15, 'open', manager, 90_000, 100_000);
  // Another drawer's shift is no part of it.
  await count(NOV15 + HOUR, 'open', owner, 0, 0, uuidv7(NOV15));
  const closed = await count(NOV15 + 8 * HOUR, 'close', owner, 150_000, 200_000);
  await h.idb.db
    .insertInto('moneyEntries')
    .values({
      id: uuidv7(NOV15 + 9 * HOUR),
      tenantId,
      storeId: storeA,
      kind: 'cash_adjusted',
      amount: '-50000',
      createdAt: String(NOV15 + 9 * HOUR),
      createdBy: owner,
      relatedEntryId: closed,
    })
    .execute();
  const period = { from: '2026-11-01', to: '2026-11-30' };
  const { body } = await report(owner, { report: 'staff', ...period });
  expect(body.tables[0]!.rows.map((row) => [row.label, row.values[0]])).toStrictEqual([
    ['M', -40_000],
    ['O', -10_000],
  ]);
  // Behind each person's figure stands their own part; behind the total and the store's, all of it.
  const behind = async (table: 'staff' | 'stores', row: string) =>
    (
      await report(owner, {
        report: table,
        ...period,
        open: { table, column: 'cashDifference', row },
      })
    ).body.tables[0]!.rows.map((one) => one.values.at(-1));
  expect(await behind('staff', manager)).toStrictEqual([-40_000]);
  expect(await behind('staff', owner)).toStrictEqual([-10_000]);
  expect((await behind('stores', storeA)).sort()).toStrictEqual([-10_000, -40_000]);
});

test('Kontrol staf counts sale discounts, cancelled sales and returns under who asked for them', async () => {
  const { p, storeA, storeB, manager, report } = await setup();
  const { tenantId, ownerUserId: owner } = p;
  let n = 0;
  const sale = async (
    soldBy: string,
    over: { discount?: number; cancelledBy?: string; storeId?: string } = {},
  ) => {
    n += 1;
    const id = uuidv7(NOV15 + n);
    const discount = over.discount ?? 0;
    await h.idb.db
      .insertInto('salesSales')
      .values({
        id,
        tenantId,
        storeId: over.storeId ?? storeA,
        saleNumber: `J-000${String(n)}`,
        customerId: null,
        categoryId: uuidv7(NOV15),
        total: String(50_000 - discount),
        discount: String(discount),
        pieces: 2,
        soldBy,
        soldAt: String(NOV15 + n),
        ...(over.cancelledBy === undefined
          ? {}
          : { cancelledBy: over.cancelledBy, cancelledAt: String(NOV15 + HOUR + n) }),
      })
      .execute();
    return id;
  };
  const back = async (saleId: string, returnedBy: string, exchangeSaleId: string | null = null) => {
    n += 1;
    const id = uuidv7(NOV15 + n);
    await h.idb.db
      .insertInto('salesReturns')
      .values({
        id,
        tenantId,
        storeId: storeA,
        saleId,
        amount: '25000',
        reason: 'Salah tipe',
        returnedAt: String(NOV15 + HOUR + n),
        returnedBy,
        exchangeSaleId,
      })
      .execute();
    return id;
  };
  const asked = (id: string, kind: string, targetId: string, status = 'approved') =>
    h.idb.db
      .insertInto('approvalRequests')
      .values({
        id,
        tenantId,
        storeId: storeA,
        kind,
        targetType: 'sale',
        targetId,
        inputJson: '{}',
        amount: '25000',
        reason: 'Salah tipe',
        basis: '-',
        requestedBy: manager,
        requestedAt: String(NOV15),
        status,
        decidedBy: owner,
        decidedAt: String(NOV15 + HOUR),
      })
      .execute();
  // They gave 1.000 and 3.000 off; a discount on a sale cancelled after gave nothing away.
  const sold = await sale(manager, { discount: 1_000 });
  await sale(manager, { discount: 3_000 });
  // They asked the owner twice, turned down once: one sale cancelled, under them.
  const cancelled = await sale(manager, { discount: 9_000, cancelledBy: owner });
  await asked(uuidv7(NOV15 + 501), 'sales.cancel', cancelled, 'rejected');
  await asked(uuidv7(NOV15 + 502), 'sales.cancel', cancelled);
  // One return they took, one the owner took for them; a swap is no return.
  await back(sold, manager);
  await asked(await back(sold, owner), 'sales.return', sold);
  await back(sold, manager, await sale(manager));
  // The owner's own returns, whatever request's id they were given: one turned down, one for
  // something else, one for another sale.
  await asked(await back(sold, owner), 'sales.return', sold, 'rejected');
  await asked(await back(sold, owner), 'sales.discount', sold);
  await asked(await back(sold, owner), 'sales.return', cancelled);
  // The owner cancelled one of their own accord, and gave a discount at Sentani.
  await sale(manager, { cancelledBy: owner });
  await sale(owner, { discount: 7_000, storeId: storeB });
  // They took 20.000 off a bill as well.
  await h.idb.db
    .insertInto('moneyEntries')
    .values({
      id: uuidv7(NOV15 + 600),
      tenantId,
      storeId: storeA,
      kind: 'charge_reduced',
      amount: '20000',
      createdAt: String(NOV15),
      createdBy: manager,
    })
    .execute();

  const period = { report: 'staff', from: '2026-11-01', to: '2026-11-30' };
  const [staff] = (await report(owner, period)).body.tables;
  const figures = ['discounts', 'discountCount', 'salesCancelled', 'salesReturned'] as const;
  const at = figures.map((id) => staff!.columns.findIndex((column) => column.id === id) - 1);
  expect(staff!.rows.map((row) => [row.key, at.map((i) => row.values[i])])).toStrictEqual([
    [manager, [24_000, 3, 1, 2]],
    [owner, [7_000, 1, 1, 3]],
  ]);

  // Each figure opens the records it counts, newest first.
  const records = async (by: string, column: string, row: string) =>
    (await report(by, { ...period, open: { table: 'staff', column, row } })).body.tables[0]!.rows;
  const amounts = async (column: string) =>
    (await records(owner, column, manager)).map((row) => row.values[1]);
  expect(await amounts('discounts')).toStrictEqual([3_000, 1_000, 20_000]);
  expect(await amounts('discountCount')).toStrictEqual([3_000, 1_000, 20_000]);
  expect(await amounts('salesCancelled')).toStrictEqual([41_000]);
  expect(await amounts('salesReturned')).toStrictEqual([25_000, 25_000]);
  // A Manajer of Sorong Kota never reads the discount at Sentani.
  expect(await records(manager, 'discounts', '')).toHaveLength(3);
});

test('Stok holds each store at its moving average, counts what went missing, and names slow parts', async () => {
  h.clock.set(Date.UTC(2027, 1, 5));
  const { p, storeA, manager, report } = await setup();
  const used = await stockedPart(p.tenantId, storeA, p.ownerUserId, 'LCD Samsung A55');
  const idle = await stockedPart(p.tenantId, storeA, p.ownerUserId, 'Baterai iPhone 7', 50_000);
  let n = 0;
  const movement = (
    kind: string,
    qty: number,
    place: string,
    fromPlace: string | null,
    counted: number | null = null,
  ) =>
    h.idb.db
      .insertInto('inventoryMovements')
      .values({
        id: uuidv7(NOV15 + (n += 1)),
        tenantId: p.tenantId,
        storeId: storeA,
        itemId: used,
        kind,
        qty,
        place,
        fromPlace,
        counted,
        at: String(NOV15 + n),
        userId: p.ownerUserId,
      })
      .execute();
  // In November: two taken, one into Rusak, then a count finds 6 where 7 were expected.
  await movement('taken', -2, 'stock', null);
  await movement('moved', 1, 'rusak', 'stock');
  await movement('counted', -1, 'stock', null, 6);

  const owner = await report(p.ownerUserId, {
    report: 'stock',
    from: '2026-11-01',
    to: '2026-11-30',
    storeId: storeA,
  });
  expect(owner.status).toBe(200);
  const [stores, losses] = owner.body.tables;
  expect(stores!.snapshot).toBe(true);
  expect(stores!.columns.map((column) => column.id)).toStrictEqual([
    'store',
    'pieces',
    'stockValue',
    'rusakPieces',
  ]);
  // 6 + 10 left, at 100.000 and 50.000; at the end of October 10 + 10.
  expect(stores!.rows.map((row) => [row.values, row.before])).toStrictEqual([
    [
      [16, 1_100_000, 1],
      [20, 1_500_000, 0],
    ],
  ]);
  // The count wrote one LCD off.
  expect(losses!.rows.map((row) => row.values)).toStrictEqual([[-100_000]]);
  // Opened, the loss is that count, of that part.
  const counted = await report(p.ownerUserId, {
    report: 'stock',
    from: '2026-11-01',
    to: '2026-11-30',
    storeId: storeA,
    open: { table: 'stockLosses', column: 'stockLoss', row: storeA },
  });
  expect(
    counted.body.tables[0]!.rows.map((row) => [row.term, row.values, row.detail]),
  ).toStrictEqual([['record.count', [NOV15 + 3, -100_000], 'LCD Samsung A55']]);

  // At the end of January the battery has sat since it came on 1 Oct; the LCD left in November.
  const january = await report(p.ownerUserId, {
    report: 'stock',
    from: '2027-01-01',
    to: '2027-01-31',
    storeId: storeA,
  });
  const slow = january.body.tables.find((table) => table.id === 'slowItems')!;
  expect(slow.rows.map((row) => [row.key, row.label, row.values])).toStrictEqual([
    [idle, 'Baterai iPhone 7', [10, 500_000, 122]],
  ]);
  // A part restocked lately is not slow, as Barang and Tanya AI count it (slow-items.ts).
  await h.idb.db
    .insertInto('inventoryMovements')
    .values({
      id: uuidv7(Date.UTC(2027, 0, 20)),
      tenantId: p.tenantId,
      storeId: storeA,
      itemId: idle,
      kind: 'received',
      qty: 2,
      place: 'stock',
      fromPlace: null,
      counted: null,
      at: String(Date.UTC(2027, 0, 20)),
      userId: p.ownerUserId,
    })
    .execute();
  const restocked = await report(p.ownerUserId, {
    report: 'stock',
    from: '2027-01-01',
    to: '2027-01-31',
    storeId: storeA,
  });
  expect(restocked.body.tables.find((table) => table.id === 'slowItems')!.rows).toStrictEqual([]);

  // A Manajer sees pieces, never what they are worth.
  const theirs = await report(manager, { report: 'stock', from: '2026-11-01', to: '2026-11-30' });
  expect(
    (
      await report(manager, {
        report: 'stock',
        from: '2026-11-01',
        to: '2026-11-30',
        open: { table: 'stockLosses', column: 'stockLoss', row: '' },
      })
    ).status,
  ).toBe(403);
  expect(theirs.body.tables.map((table) => table.id)).toStrictEqual([
    'stockStores',
    'stockCard',
    'slowItems',
  ]);
  expect(theirs.body.tables[0]!.columns.map((column) => column.id)).toStrictEqual([
    'store',
    'pieces',
    'rusakPieces',
  ]);
});

test('Kartu stok adds up per part: before the days, in, out, corrected by counts, and left', async () => {
  h.clock.set(Date.UTC(2026, 11, 5));
  const { p, storeA, storeB, manager, report } = await setup();
  const lcd = await stockedPart(p.tenantId, storeA, p.ownerUserId, 'LCD Samsung A55');
  const idle = await stockedPart(p.tenantId, storeA, p.ownerUserId, 'Baterai iPhone 7');
  const there = await stockedPart(p.tenantId, storeB, p.ownerUserId, 'Kaca kamera Vivo Y12');
  let n = 0;
  const change = async (
    kind: string,
    qty: number,
    at: number,
    more: Partial<{
      place: string;
      fromPlace: string;
      counted: number;
      useKind: string;
      useId: string;
      useLabel: string;
    }> = {},
  ) => {
    n += 1;
    const id = uuidv7(at + n);
    await h.idb.db
      .insertInto('inventoryMovements')
      .values({
        id,
        tenantId: p.tenantId,
        storeId: storeA,
        itemId: lcd,
        kind,
        qty,
        at: String(at),
        userId: manager,
        ...more,
      })
      .execute();
    return id;
  };
  // One used in October, before the days asked.
  await change('taken', -1, OCT15);
  const day = (d: number) => Date.UTC(2026, 10, d, 1);
  await change('received', 5, day(3), {
    useKind: 'transfer_arrival',
    useId: uuidv7(1),
    useLabel: 'KRM-7',
  });
  const sold = await change('sold', -3, day(4), {
    useKind: 'sale',
    useId: uuidv7(2),
    useLabel: 'J-12',
  });
  // Back from that sale; one set aside as Rusak; another found broken inside Rusak's own count.
  await change('sold', 1, day(5), { useKind: 'sale', useId: uuidv7(2), useLabel: 'J-12' });
  await change('moved', 1, day(6), { place: 'rusak', fromPlace: 'stock' });
  await change('counted', 1, day(6), { place: 'rusak', counted: 2 });
  // The shelf holds 9 + 5 - 3 + 1 - 1 = 11. The counting phone thought 12, so its own difference
  // says 3 gone; against what was really there, 2 are.
  await change('counted', -3, day(7), { place: 'stock', counted: 9 });
  // After the days asked: not counted.
  await change('taken', -4, day(20));

  const days = { report: 'stock', from: '2026-11-01', to: '2026-11-10', storeId: storeA } as const;
  const card = (body: ReportRes) => body.tables.find((table) => table.id === 'stockCard')!;
  const read = card((await report(p.ownerUserId, days)).body);
  expect(read.columns.map((column) => column.id)).toStrictEqual([
    'item',
    'opening',
    'cameIn',
    'wentOut',
    'recounted',
    'closing',
  ]);
  // What moved most first; a part that never moved is still held, so it is listed too.
  expect(read.rows.map((row) => [row.key, row.label, row.values])).toStrictEqual([
    [lcd, 'LCD Samsung A55', [9, 6, 4, -2, 9]],
    [idle, 'Baterai iPhone 7', [10, 0, 0, 0, 10]],
  ]);
  expect(read.total!.values).toStrictEqual([19, 6, 4, -2, 19]);
  // What is left is what Stok per toko says the store held then.
  const stores = (await report(p.ownerUserId, days)).body.tables[0]!;
  expect(stores.rows[0]!.values[0]).toBe(19);

  // Out, opened: each change with what it was, its paper and who; in and corrected likewise.
  const opened = async (column: string, row: string) =>
    (await report(manager, { ...days, open: { table: 'stockCard', column, row } })).body.tables[0]!;
  const out = await opened('wentOut', lcd);
  expect(out.rows.map((row) => [row.term, row.values, row.detail])).toStrictEqual([
    ['record.toRusak', [day(6), 1], 'M'],
    ['record.sold', [day(4), 3], 'J-12 · M'],
  ]);
  expect(out.rows[1]!.key).toBe(sold);
  expect((await opened('cameIn', '')).rows.map((row) => [row.term, row.detail])).toStrictEqual([
    ['record.unsold', 'LCD Samsung A55 · J-12 · M'],
    ['record.transferIn', 'LCD Samsung A55 · KRM-7 · M'],
  ]);
  expect((await opened('recounted', lcd)).rows.map((row) => [row.term, row.values])).toStrictEqual([
    ['record.count', [day(7), -2]],
  ]);

  // Every store together: a row each, and a store's figure opens its own changes only.
  const all = { report: 'stock', from: '2026-11-01', to: '2026-11-10' } as const;
  const both = card((await report(p.ownerUserId, all)).body);
  expect(both.columns[0]!.id).toBe('store');
  expect(new Map(both.rows.map((row) => [row.key, row.values]))).toStrictEqual(
    new Map([
      [storeA, [19, 6, 4, -2, 19]],
      [storeB, [10, 0, 0, 0, 10]],
    ]),
  );
  const theirOut = await report(p.ownerUserId, {
    ...all,
    open: { table: 'stockCard', column: 'wentOut', row: storeB },
  });
  expect(theirOut.body.tables[0]!.rows).toStrictEqual([]);

  // A Manajer of one store never reads the other's, asked for outright or by a part's id.
  expect((await report(manager, { ...days, storeId: storeB })).status).toBe(403);
  expect(card((await report(manager, all)).body).rows.map((row) => row.key)).not.toContain(there);
  expect((await opened('wentOut', there)).rows).toStrictEqual([]);
});

test('what a bank took for a transfer is a bank cost, opened by its account', async () => {
  const { p, storeA, report } = await setup();
  const own = { tenantId: p.tenantId, storeId: storeA };
  const [bank, entryId] = [uuidv7(NOV15 + 1), uuidv7(NOV15 + 2)];
  await h.idb.db
    .insertInto('moneyAccounts')
    .values({
      id: bank,
      ...own,
      kind: 'transfer',
      name: 'BCA toko',
      active: 1,
      roleIdsJson: '[]',
      createdAt: String(NOV15),
      updatedAt: String(NOV15),
      updatedBy: p.ownerUserId,
    })
    .execute();
  await h.idb.db
    .insertInto('moneyOwnerEntries')
    .values({
      id: entryId,
      ...own,
      kind: 'bank_charged',
      account: `account:${bank}`,
      amount: '6500',
      moveId: uuidv7(NOV15 + 3),
      createdBy: p.ownerUserId,
      createdAt: String(NOV15),
    })
    .execute();
  for (const [n, account, debit, credit] of [
    [4, 'bank_fees', '6500', '0'],
    [5, `account:${bank}`, '0', '6500'],
  ] as const) {
    await h.idb.db
      .insertInto('moneyOwnerLines')
      .values({ id: uuidv7(NOV15 + n), ...own, entryId, account, at: String(NOV15), debit, credit })
      .execute();
  }
  const asked = {
    report: 'profit',
    from: '2026-11-01',
    to: '2026-11-30',
    storeId: storeA,
  } as const;
  const row = (await report(p.ownerUserId, asked)).body.tables[0]!.rows.find(
    (one) => one.term === 'line.bankFees',
  );
  expect(row?.values[0]).toBe(-6_500);
  const open = { table: 'profit', column: 'amount', row: 'bankFees' };
  const opened = (await report(p.ownerUserId, { ...asked, open })).body.tables[0]!.rows;
  expect(opened.map((one) => [one.label, one.term])).toStrictEqual([['BCA toko', undefined]]);

  expect(opened[0]).not.toHaveProperty('automatic');

  // Counted by Bolusi itself, it says so, never the name of the account behind it.
  const system = await h.idb.db
    .insertInto('users')
    .values({
      id: uuidv7(NOV15 + 8),
      tenantId: p.tenantId,
      name: 'system',
      status: 'active',
      isSystem: true,
      createdAt: String(NOV15),
    } as never)
    .returning('id')
    .executeTakeFirstOrThrow();
  await h.idb.db
    .updateTable('moneyOwnerEntries')
    .set({ createdBy: system.id })
    .where('id', '=', entryId)
    .execute();
  const itself = await report(p.ownerUserId, { ...asked, open });
  expect(itself.body.tables[0]!.rows[0]).toMatchObject({ label: 'BCA toko', automatic: true });
  expect(JSON.stringify(itself.body)).not.toContain('system');
});

test('a figure opens the records it counts, newest first, as the person may read them', async () => {
  const { p, storeA, storeB, manager, payment, report } = await setup();
  await payment(storeA, NOV15, 600_000);
  await payment(storeA, NOV15 + HOUR, 400_000);
  await payment(storeB, NOV15, 300_000);
  await payment(storeA, OCT15, 100_000);
  const nov = { report: 'stores', from: '2026-11-01', to: '2026-11-30' } as const;

  // Sorong Kota's Uang masuk: its two payments in November, the latest first.
  const one = await report(p.ownerUserId, {
    ...nov,
    open: { table: 'stores', column: 'payments', row: storeA },
  });
  expect(one.status).toBe(200);
  const [records] = one.body.tables;
  expect(records!.id).toBe('records');
  expect(records!.columns.map((column) => column.id)).toStrictEqual(['record', 'when', 'payments']);
  // Added up, they give back the figure.
  expect(records!.total!.values).toStrictEqual([null, 1_000_000]);
  expect(records!.rows.map((row) => [row.term, row.values, row.detail])).toStrictEqual([
    ['record.payment', [NOV15 + HOUR, 400_000], 'O'],
    ['record.payment', [NOV15, 600_000], 'O'],
  ]);
  expect(one.body.cut).toBe(false);
  // The total's figure lists every store's.
  const all = await report(p.ownerUserId, {
    ...nov,
    open: { table: 'stores', column: 'payments', row: '' },
  });
  expect(all.body.tables[0]!.rows).toHaveLength(3);

  // Rusak by person, from Kontrol staf.
  const itemId = await stockedPart(p.tenantId, storeA, p.ownerUserId, 'LCD Oppo A3s');
  await h.idb.db
    .insertInto('inventoryMovements')
    .values({
      id: uuidv7(NOV15 + 7),
      tenantId: p.tenantId,
      storeId: storeA,
      itemId,
      kind: 'moved',
      qty: 2,
      place: 'rusak',
      fromPlace: 'stock',
      at: String(NOV15),
      userId: manager,
    })
    .execute();
  const damaged = await report(p.ownerUserId, {
    ...nov,
    report: 'staff',
    open: { table: 'staff', column: 'damaged', row: manager },
  });
  expect(damaged.body.tables[0]!.rows.map((row) => [row.label, row.values])).toStrictEqual([
    ['LCD Oppo A3s', [NOV15, 2]],
  ]);

  // Every figure that opens reads, for the total and for a row, and its records add up to it: what
  // the owner taps to check never says another number.
  const shown = new Map<string, { report: ReportId; body: ReportRes }>();
  for (const id of REPORTS) {
    const read = await report(p.ownerUserId, { ...nov, report: id });
    for (const table of read.body.tables) shown.set(table.id, { report: id, body: read.body });
  }
  let checked = 0;
  for (const [table, columns] of Object.entries(REPORT_DRILLS)) {
    for (const column of columns) {
      const named = {
        repairTypes: 'lcd',
        methods: 'cash',
        categories: 'none',
        customers: 'none',
        hours: '10',
        technicians: 'none',
        owed: 'age.upTo30',
        profit: 'parts',
        cashflow: 'flow.customers',
      };
      const where = shown.get(table);
      for (const row of ['', named[table as keyof typeof named] ?? storeA]) {
        // Asked at a person's pace, within what one device may ask a minute.
        h.clock.advance(1000);
        const listed = await report(p.ownerUserId, {
          ...nov,
          report: where?.report ?? 'stores',
          open: { table, column, row },
        });
        expect(listed.status, `${table}.${column} ${row}`).toBe(200);
        const shownTable = where?.body.tables.find((one) => one.id === table);
        if (shownTable === undefined || listed.body.cut) continue;
        const index = shownTable.columns.findIndex((one) => one.id === column) - 1;
        const figureRow =
          row === '' ? shownTable.total : shownTable.rows.find((one) => one.key === row);
        const figure = figureRow?.values[index];
        if (figure === undefined || figure === null) continue;
        const records = listed.body.tables[0]!;
        const at = records.columns.findIndex((one) => one.id === column) - 1;
        const sum =
          at < 0
            ? records.rows.length
            : records.rows.reduce((total, one) => total + (one.values[at] ?? 0), 0);
        expect(sum, `${table}.${column} ${row || 'total'}`).toBe(figure);
        checked += 1;
      }
    }
  }
  expect(checked).toBeGreaterThan(10);
  // Every figure asked at once is near what one device may ask in a minute: the next one starts.
  h.clock.advance(60_000);

  // A row that is no record's id is refused, as is a figure with no records (a margin), and a
  // store not the person's.
  expect(
    (await report(p.ownerUserId, { ...nov, open: { table: 'items', column: 'sold', row: 'x' } }))
      .status,
  ).toBe(422);
  expect(
    (await report(p.ownerUserId, { ...nov, open: { table: 'stores', column: 'margin', row: '' } }))
      .status,
  ).toBe(422);
  const theirs = await report(manager, {
    ...nov,
    open: { table: 'stores', column: 'payments', row: '' },
  });
  expect(theirs.body.tables[0]!.rows.map((row) => row.values[1])).toStrictEqual([400_000, 600_000]);
  expect(
    (
      await report(manager, {
        ...nov,
        storeId: storeB,
        open: { table: 'stores', column: 'payments', row: storeB },
      })
    ).status,
  ).toBe(403);
});

test('Neraca counts a store paying a Gudang ahead of its goods as Harta', async () => {
  h.clock.set(Date.UTC(2026, 11, 5));
  const { p, storeA, report } = await setup();
  const gudang = uuidv7(OCT15 + 7);
  await h.idb.db
    .insertInto('stores')
    .values({
      id: gudang,
      tenantId: p.tenantId,
      name: 'Gudang Jayapura',
      kind: 'warehouse_only',
      createdAt: String(OCT15),
    })
    .execute();
  // Paid 70.000 before any Kiriman came: the Gudang owes the store goods, not the other way round.
  await h.idb.db
    .insertInto('purchasingGudangPayments')
    .values({
      id: uuidv7(NOV15 + 9),
      tenantId: p.tenantId,
      storeId: storeA,
      gudangId: gudang,
      amount: '70000',
      source: 'owner',
      createdBy: p.ownerUserId,
      createdAt: String(NOV15),
      voidedAt: null,
      voidedBy: null,
    })
    .execute();
  const owner = await report(p.ownerUserId, {
    report: 'balance',
    from: '2026-11-01',
    to: '2026-11-30',
    storeId: storeA,
  });
  const [assets, debts] = owner.body.tables;
  expect(assets!.rows.find((row) => row.term === 'asset.gudang')?.values[0]).toBe(70_000);
  expect(debts!.rows.find((row) => row.term === 'debt.gudang')?.values[0] ?? 0).toBe(0);
});

/** A Kiriman from `from` to `to`: `sent` pieces leave at `sentAt`, `came` of them are counted in at `price` each. */
async function kiriman(
  tenantId: string,
  by: string,
  itemId: string,
  from: string,
  to: string,
  sent: number,
  sentAt: number,
  arrival: { readonly came: number; readonly at: number; readonly price: number } | null,
): Promise<string> {
  const transferId = uuidv7(sentAt + Math.floor(Math.random() * 1000));
  await h.idb.db
    .insertInto('inventoryTransfers')
    .values({
      id: transferId,
      tenantId,
      storeId: from,
      toStoreId: to,
      transferNumber: `TR-${transferId.slice(-6)}`,
      sentBy: by,
      sentAt: String(sentAt),
    })
    .execute();
  await h.idb.db
    .insertInto('inventoryMovements')
    .values({
      id: uuidv7(sentAt + 1 + Math.floor(Math.random() * 1000)),
      tenantId,
      storeId: from,
      itemId,
      kind: 'sent',
      qty: -sent,
      at: String(sentAt),
      userId: by,
      useKind: 'transfer',
      useId: transferId,
    })
    .execute();
  if (arrival === null) return transferId;
  const arrivalId = uuidv7(arrival.at + Math.floor(Math.random() * 1000));
  const receivedId = uuidv7(arrival.at + 1 + Math.floor(Math.random() * 1000));
  await h.idb.db
    .insertInto('inventoryTransferArrivals')
    .values({
      id: arrivalId,
      tenantId,
      storeId: to,
      transferId,
      userId: by,
      at: String(arrival.at),
      voidedAt: null,
      voidedBy: null,
    })
    .execute();
  await h.idb.db
    .insertInto('inventoryTransferArrivalLines')
    .values({ arrivalId, position: 0, tenantId, transferId, itemId, qty: arrival.came })
    .execute();
  await h.idb.db
    .insertInto('inventoryMovements')
    .values({
      id: receivedId,
      tenantId,
      storeId: to,
      itemId,
      kind: 'received',
      qty: arrival.came,
      at: String(arrival.at),
      userId: by,
      useKind: 'transfer_arrival',
      useId: arrivalId,
    })
    .execute();
  await h.idb.db
    .insertInto('inventoryCosts')
    .values({
      movementId: receivedId,
      tenantId,
      storeId: to,
      itemId,
      unitCost: String(arrival.price),
      userId: by,
      at: String(arrival.at),
    })
    .execute();
  return transferId;
}

test('Neraca of the whole business holds a Gudang’s parts at its cost, on the road too, as Laba rugi counts them', async () => {
  h.clock.set(Date.UTC(2026, 11, 5));
  const { p, storeA, line, report, measure } = await setup();
  const by = p.ownerUserId;
  const gudang = uuidv7(OCT15 + 7);
  await h.idb.db
    .insertInto('stores')
    .values({
      id: gudang,
      tenantId: p.tenantId,
      name: 'Gudang Jayapura',
      kind: 'warehouse_only',
      createdAt: String(OCT15),
    })
    .execute();
  // The Gudang bought ten at 100.000 in October and sends Sorong Kota three at a harga kirim of
  // 110.000; Sorong Kota uses one on a servisan and sets one aside as Rusak. Two more leave the
  // Gudang on 25 November and are still on the road at the end of the month.
  const part = await stockedPart(p.tenantId, gudang, by, 'LCD Oppo A5s');
  await kiriman(p.tenantId, by, part, gudang, storeA, 3, NOV15 - 5 * DAY, {
    came: 3,
    at: NOV15 - 3 * DAY,
    price: 110_000,
  });
  await moved(p.tenantId, storeA, by, part, 'taken', 1, NOV15, 'repair_ticket', uuidv7(NOV15));
  await h.idb.db
    .insertInto('inventoryMovements')
    .values({
      id: uuidv7(NOV15 + HOUR),
      tenantId: p.tenantId,
      storeId: storeA,
      itemId: part,
      kind: 'moved',
      qty: 1,
      place: 'rusak',
      fromPlace: 'stock',
      at: String(NOV15 + HOUR),
      userId: by,
    })
    .execute();
  await kiriman(p.tenantId, by, part, gudang, storeA, 2, NOV15 + 10 * DAY, null);
  // The owner put 100.000 in Sorong Kota's drawer in October; it pays the Gudang that in November.
  await line(storeA, 'cash', OCT15, 100_000);
  await line(storeA, 'owner_capital', OCT15, 0, 100_000);
  const paymentId = uuidv7(NOV15 + 5 * DAY);
  await h.idb.db
    .insertInto('purchasingGudangPayments')
    .values({
      id: paymentId,
      tenantId: p.tenantId,
      storeId: storeA,
      gudangId: gudang,
      amount: '100000',
      source: 'cash',
      createdBy: by,
      createdAt: String(NOV15 + 5 * DAY),
      voidedAt: null,
      voidedBy: null,
    })
    .execute();
  await line(storeA, 'gudang_payable', NOV15 + 5 * DAY, 100_000, 0, null, paymentId);
  await line(storeA, 'cash', NOV15 + 5 * DAY, 0, 100_000, null, paymentId);

  const november = { from: '2026-11-01', to: '2026-11-30' } as const;
  const terms = (table: ReportRes['tables'][number] | undefined) =>
    Object.fromEntries(table!.rows.map((row) => [row.term, row.values[0]]));
  const profitOf = async (storeId?: string) =>
    (await report(by, { report: 'profit', ...november, ...(storeId ? { storeId } : {}) })).body
      .tables[0]?.total?.values[0] ?? 0;

  // As one business: the parts are worth what the Gudang paid, wherever they are, and the owner has
  // what they had less the part used and the money that went to the Gudang (to the owner).
  const whole = (await report(by, { report: 'balance', ...november })).body.tables;
  expect(terms(whole[0])).toMatchObject({
    'asset.stock': 600_000,
    'asset.rusak': 100_000,
    'asset.transit': 200_000,
  });
  expect(terms(whole[0])['asset.gudang'] ?? 0).toBe(0);
  expect(terms(whole[1])['debt.gudang'] ?? 0).toBe(0);
  expect(whole[2]!.total).toMatchObject({ values: [900_000], before: [1_100_000] });
  expect(await profitOf()).toBe(-100_000);
  // Tanya AI and Beranda say the same: the whole as one business, each store at what it paid.
  const asked = { measure: 'money.profit', ...november };
  expect((await measure(by, { ...asked, by: 'total' })).total).toBe(-100_000);
  expect((await measure(by, { ...asked, by: 'line' })).total).toBe(-100_000);
  const byStore = await measure(by, { ...asked, by: 'store' });
  expect(byStore.total).toBe(-100_000);
  expect(byStore.rows).toContainEqual(
    expect.objectContaining({ key: storeA, value: await profitOf(storeA) }),
  );
  const trialOf = async (storeId?: string) => {
    const [trial] = (
      await report(by, { report: 'accountant', ...november, ...(storeId ? { storeId } : {}) })
    ).body.tables;
    return Object.fromEntries(trial!.rows.map((row) => [row.term ?? row.label, row.values]));
  };
  // The neraca saldo starts where the books started: the Gudang's stock and the owner's 100.000.
  expect(await trialOf()).toMatchObject({
    'acct.transit': [200_000, 0],
    'acct.capital': [0, 100_000],
    'acct.draw': [100_000, 0],
    'acct.opening': [0, 1_000_000],
  });

  // Laporan Stok: each store at its own cost, the total at the business's, as Neraca holds it.
  const [stores] = (await report(by, { report: 'stock', ...november })).body.tables;
  const valueAt = stores!.columns.findIndex((column) => column.id === 'stockValue') - 1;
  expect(stores!.rows.find((row) => row.key === storeA)!.values[valueAt]).toBe(110_000);
  expect(stores!.rows.find((row) => row.key === gudang)!.values[valueAt]).toBe(500_000);
  expect(stores!.total!.values[valueAt]).toBe(600_000);

  // Each on its own: the Gudang earned its harga kirim margin and holds what the store owes it; the
  // store's parts cost it the harga kirim.
  const own = async (storeId: string) =>
    (await report(by, { report: 'balance', ...november, storeId })).body.tables;
  const theGudang = await own(gudang);
  expect(terms(theGudang[0])).toMatchObject({
    'asset.stock': 500_000,
    'asset.transit': 200_000,
    'asset.gudang': 230_000,
  });
  expect(theGudang[2]!.total).toMatchObject({ values: [930_000], before: [1_000_000] });
  expect(await profitOf(gudang)).toBe(30_000);
  expect(await trialOf(gudang)).toMatchObject({
    'acct.draw': [100_000, 0],
    'acct.opening': [0, 1_000_000],
  });
  const theStore = await own(storeA);
  expect(terms(theStore[0])).toMatchObject({ 'asset.stock': 110_000, 'asset.rusak': 110_000 });
  expect(terms(theStore[1])).toMatchObject({ 'debt.gudang': 230_000 });
  expect(theStore[2]!.total).toMatchObject({ values: [-10_000], before: [100_000] });
  expect(await profitOf(storeA)).toBe(-110_000);
  expect((await trialOf(storeA))['acct.opening']).toBeUndefined();
});

test('the business as one leaves the harga kirim out of parts sent on to a third store', async () => {
  h.clock.set(Date.UTC(2026, 11, 5));
  const { p, storeA, storeB, line, report } = await setup();
  const by = p.ownerUserId;
  const gudang = uuidv7(OCT15 + 7);
  await h.idb.db
    .insertInto('stores')
    .values({
      id: gudang,
      tenantId: p.tenantId,
      name: 'Gudang Jayapura',
      kind: 'warehouse_only',
      createdAt: String(OCT15),
    })
    .execute();
  // Three LCDs that cost the Gudang 100.000 reach Sorong Kota at 115.000, which sends two on to
  // Sentani at what they cost it; Sentani sells one for 200.000.
  const part = await stockedPart(p.tenantId, gudang, by, 'LCD Oppo A5s');
  await kiriman(p.tenantId, by, part, gudang, storeA, 3, NOV15 - 9 * DAY, {
    came: 3,
    at: NOV15 - 8 * DAY,
    price: 115_000,
  });
  const onward = await kiriman(p.tenantId, by, part, storeA, storeB, 2, NOV15 - 7 * DAY, {
    came: 2,
    at: NOV15 - 6 * DAY,
    price: 115_000,
  });
  // The server froze what they left Sorong Kota at.
  const sent = await h.idb.db
    .selectFrom('inventoryMovements')
    .select('id')
    .where('useId', '=', onward)
    .executeTakeFirstOrThrow();
  await h.idb.db
    .insertInto('inventoryCosts')
    .values({
      movementId: sent.id,
      tenantId: p.tenantId,
      storeId: storeA,
      itemId: part,
      unitCost: '115000',
      userId: by,
      at: String(NOV15 - 7 * DAY),
    })
    .execute();
  await moved(p.tenantId, storeB, by, part, 'sold', 1, NOV15, 'sale', uuidv7(NOV15));
  await line(storeB, 'sales_revenue', NOV15, 0, 200_000);
  await line(storeB, 'cash', NOV15, 200_000);

  const november = { from: '2026-11-01', to: '2026-11-30' } as const;
  const [profit] = (await report(by, { report: 'profit', ...november })).body.tables;
  expect(profit!.total!.values[0]).toBe(100_000);
  const [assets] = (await report(by, { report: 'balance', ...november })).body.tables;
  expect(assets!.rows.find((row) => row.term === 'asset.stock')!.values[0]).toBe(900_000);

  // Penjualan counts what was sold at the same cost.
  const sold = (await report(by, { report: 'sales', ...november })).body.tables.flatMap((table) => {
    const cost = table.columns.findIndex((column) => column.id === 'cost') - 1;
    return cost < 0 ? [] : table.rows.map((row) => row.values[cost]);
  });
  expect(new Set(sold)).toEqual(new Set([100_000]));

  // Perbandingan toko: each store on its own earns its margin, and the total is the business's.
  const [stores] = (await report(by, { report: 'stores', ...november })).body.tables;
  const at = (id: string) => stores!.columns.findIndex((column) => column.id === id) - 1;
  const of = (storeId: string) =>
    stores!.rows.find((row) => row.key === storeId)!.values[at('profit')];
  expect([of(gudang), of(storeA), of(storeB)]).toEqual([45_000, 0, 85_000]);
  expect(stores!.total!.values[at('profit')]).toBe(100_000);
  expect(stores!.total!.values[at('margin')]).toBe(500);
});

test('parts sent between two stores and back settle at one cost, whatever the phones’ clocks said', async () => {
  h.clock.set(Date.UTC(2026, 11, 5));
  const { p, storeA, storeB, report } = await setup();
  const by = p.ownerUserId;
  // Sorong Kota's ten cost 100.000. The phones' clocks were wrong, so each Kiriman is dated after
  // it came in, and each store seems to send on what the other has yet to send it.
  const part = await stockedPart(p.tenantId, storeA, by, 'LCD Oppo A5s');
  await kiriman(p.tenantId, by, part, storeA, storeB, 4, NOV15 - 5 * DAY, {
    came: 4,
    at: NOV15 - 8 * DAY,
    price: 160_000,
  });
  await kiriman(p.tenantId, by, part, storeB, storeA, 3, NOV15 - 6 * DAY, {
    came: 3,
    at: NOV15 - 7 * DAY,
    price: 190_000,
  });

  const november = { from: '2026-11-01', to: '2026-11-30' } as const;
  const [assets] = (await report(by, { report: 'balance', ...november })).body.tables;
  expect(assets!.rows.find((row) => row.term === 'asset.stock')!.values[0]).toBe(1_000_000);
});

test('parts sent on through a third store keep their cost when the middle store’s clock is behind', async () => {
  h.clock.set(Date.UTC(2026, 11, 5));
  const { p, storeA, storeB, report } = await setup();
  const by = p.ownerUserId;
  const last = uuidv7(OCT15 + 9);
  await h.idb.db
    .insertInto('stores')
    .values({
      id: last,
      tenantId: p.tenantId,
      name: 'Gudang',
      kind: 'warehouse_only',
      createdAt: String(OCT15),
    })
    .execute();
  const part = await stockedPart(p.tenantId, storeA, by, 'LCD Oppo A5s');
  await kiriman(p.tenantId, by, part, storeA, storeB, 4, NOV15, {
    came: 4,
    at: NOV15 - 3 * DAY,
    price: 160_000,
  });
  // The middle store sent them on a day before the first store sent them, by its own clock.
  await kiriman(p.tenantId, by, part, storeB, last, 4, NOV15 - DAY, {
    came: 4,
    at: NOV15 + DAY,
    price: 190_000,
  });

  const november = { from: '2026-11-01', to: '2026-11-30' } as const;
  const [assets] = (await report(by, { report: 'balance', ...november })).body.tables;
  expect(assets!.rows.find((row) => row.term === 'asset.stock')!.values[0]).toBe(1_000_000);
});

test('a Gudang alone counts what another Gudang owes it for a Kiriman once', async () => {
  h.clock.set(Date.UTC(2026, 11, 5));
  const { p, report } = await setup();
  const by = p.ownerUserId;
  const [sender, taker] = [uuidv7(OCT15 + 7), uuidv7(OCT15 + 8)] as const;
  await h.idb.db
    .insertInto('stores')
    .values(
      [sender, taker].map((id, n) => ({
        id,
        tenantId: p.tenantId,
        name: `Gudang ${String(n + 1)}`,
        kind: 'warehouse_only',
        createdAt: String(OCT15),
      })),
    )
    .execute();
  const part = await stockedPart(p.tenantId, sender, by, 'LCD Oppo A5s');
  const transferId = await kiriman(p.tenantId, by, part, sender, taker, 3, NOV15, {
    came: 3,
    at: NOV15 + DAY,
    price: 100_000,
  });
  // What the pieces cost, frozen as they left.
  const sent = await h.idb.db
    .selectFrom('inventoryMovements')
    .select('id')
    .where('useId', '=', transferId)
    .where('kind', '=', 'sent')
    .executeTakeFirstOrThrow();
  await h.idb.db
    .insertInto('inventoryCosts')
    .values({
      movementId: sent.id,
      tenantId: p.tenantId,
      storeId: sender,
      itemId: part,
      unitCost: '100000',
      userId: by,
      at: String(NOV15),
    })
    .execute();
  const november = { from: '2026-11-01', to: '2026-11-30' } as const;
  const own = async (storeId: string) =>
    (await report(by, { report: 'balance', ...november, storeId })).body.tables[2]!.total!
      .values[0];
  expect(await own(sender)).toBe(1_000_000);
  expect(await own(taker)).toBe(0);
});

test('a Kiriman cancelled after the buy price moved keeps Neraca and Laba rugi together', async () => {
  h.clock.set(Date.UTC(2026, 11, 5));
  const { p, storeA, storeB, report } = await setup();
  const by = p.ownerUserId;
  // Ten held at 100.000; two leave for the other store, and then eight more come in at 200.000.
  const itemId = await stockedPart(p.tenantId, storeA, by, 'LCD Oppo A3s');
  const transferId = await kiriman(p.tenantId, by, itemId, storeA, storeB, 2, NOV15, null);
  const receiptId = uuidv7(NOV15 + DAY);
  await h.idb.db
    .insertInto('purchasingReceipts')
    .values({
      id: receiptId,
      tenantId: p.tenantId,
      storeId: storeA,
      orderId: uuidv7(NOV15),
      at: String(NOV15 + DAY),
      userId: by,
    })
    .execute();
  const receivedId = uuidv7(NOV15 + DAY + 1);
  const received = { tenantId: p.tenantId, storeId: storeA, itemId, kind: 'received', userId: by };
  await h.idb.db
    .insertInto('inventoryMovements')
    .values([
      {
        ...received,
        id: receivedId,
        qty: 8,
        at: String(NOV15 + DAY),
        useKind: 'purchase_receipt',
        useId: receiptId,
      },
      // Taken back whole: the two are on the shelf at the average by then, 150.000.
      {
        ...received,
        id: uuidv7(NOV15 + 2 * DAY + 1),
        qty: 2,
        at: String(NOV15 + 2 * DAY),
        useKind: 'transfer_cancel',
        useId: transferId,
      },
    ])
    .execute();
  await h.idb.db
    .insertInto('inventoryCosts')
    .values({
      movementId: receivedId,
      tenantId: p.tenantId,
      storeId: storeA,
      itemId,
      unitCost: '200000',
      userId: by,
      at: String(NOV15 + DAY),
    })
    .execute();
  await h.idb.db
    .updateTable('inventoryTransfers')
    .set({ cancelledAt: String(NOV15 + 2 * DAY), cancelledBy: by })
    .where('id', '=', transferId)
    .execute();
  const november = { from: '2026-11-01', to: '2026-11-30', storeId: storeA } as const;
  const [assets, debts, equity] = (await report(by, { report: 'balance', ...november })).body
    .tables;
  expect(assets!.rows.map((row) => [row.term, row.values[0]])).toStrictEqual([
    ['asset.money', 0],
    ['asset.stock', 2_700_000],
  ]);
  expect(debts!.total!.values).toStrictEqual([1_600_000]);
  expect(equity!.total).toMatchObject({ values: [1_100_000], before: [1_000_000] });
  // They left worth 200.000 and are back worth 300.000: Laba rugi counts what Neraca gained.
  const [profit] = (await report(by, { report: 'profit', ...november })).body.tables;
  expect(profit!.rows.map((row) => [row.key, row.values[0]])).toStrictEqual([['stock', 100_000]]);
  const opened = await report(by, {
    report: 'profit',
    ...november,
    open: { table: 'profit', column: 'amount', row: 'stock' },
  });
  expect(opened.body.tables[0]!.rows.map((row) => [row.term, row.values.at(-1)])).toStrictEqual([
    ['record.repriced', 100_000],
  ]);
});

test('Neraca holds money, what customers owe, kasbon and stock against bills, DP and deposits', async () => {
  h.clock.set(Date.UTC(2026, 11, 5));
  const { p, storeA, manager, line, report } = await setup();
  const ticket = uuidv7(NOV15 - 3);
  const deposit = uuidv7(NOV15 - 2);
  // A servisan charged 500.000 and paid 200.000 in cash: 300.000 still owed.
  await line(storeA, 'receivable', NOV15, 500_000, 0, ticket);
  await line(storeA, 'service_revenue', NOV15, 0, 500_000, ticket);
  await line(storeA, 'cash', NOV15, 200_000);
  await line(storeA, 'receivable', NOV15, 0, 200_000, ticket);
  // A DP of 100.000 on a servisan not charged yet: the store owes it back until then.
  await line(storeA, 'cash', NOV15, 100_000);
  await line(storeA, 'receivable', NOV15, 0, 100_000, deposit);
  // A regular leaves 75.000 to buy from later (Titipan): the store holds it for them.
  const regular = uuidv7(NOV15 - 1);
  await line(storeA, 'cash', NOV15, 75_000);
  await line(storeA, 'receivable', NOV15, 0, 75_000, regular, undefined, 'customer_deposit');
  // Kasbon of 50.000 from the drawer.
  await line(storeA, 'staff_advances', NOV15, 50_000);
  await line(storeA, 'cash', NOV15, 0, 50_000);
  await stockedPart(p.tenantId, storeA, p.ownerUserId, 'LCD Oppo A3s');

  const owner = await report(p.ownerUserId, {
    report: 'balance',
    from: '2026-11-01',
    to: '2026-11-30',
    storeId: storeA,
  });
  expect(owner.status).toBe(200);
  const [assets, debts, equity] = owner.body.tables;
  expect(assets!.snapshot).toBe(true);
  expect(assets!.rows.map((row) => [row.term, row.values[0], row.before[0]])).toStrictEqual([
    ['asset.money', 325_000, 0],
    ['asset.receivable', 300_000, 0],
    ['asset.advances', 50_000, 0],
    // Ten at 100.000, bought in October.
    ['asset.stock', 1_000_000, 1_000_000],
  ]);
  expect(assets!.total).toMatchObject({ term: 'assetsTotal', values: [1_675_000] });
  expect(debts!.rows.map((row) => [row.term, row.values[0]])).toStrictEqual([
    ['debt.suppliers', 0],
    ['debt.deposits', 100_000],
    ['debt.customerDeposits', 75_000],
  ]);
  expect(equity!.rows.map((row) => [row.term, row.values[0]])).toStrictEqual([
    ['assetsTotal', 1_675_000],
    ['debtsTotal', -175_000],
  ]);
  expect(equity!.total).toMatchObject({
    term: 'equity.owner',
    values: [1_500_000],
    before: [1_000_000],
  });

  // Untuk akuntan: the same, account by account, income of the month, balanced by what came before.
  const trial = await report(p.ownerUserId, {
    report: 'accountant',
    from: '2026-11-01',
    to: '2026-11-30',
    storeId: storeA,
  });
  const [accounts] = trial.body.tables;
  expect(accounts!.rows.map((row) => [row.term ?? row.label, row.values])).toStrictEqual([
    ['acct.cash', [325_000, 0]],
    ['acct.receivable', [300_000, 0]],
    ['acct.advances', [50_000, 0]],
    ['acct.stock', [1_000_000, 0]],
    ['acct.deposits', [0, 100_000]],
    ['acct.customerDeposits', [0, 75_000]],
    ['acct.opening', [0, 1_000_000]],
    ['line.revenue', [0, 500_000]],
  ]);
  expect(accounts!.total!.values).toStrictEqual([1_675_000, 1_675_000]);

  // The reports agree where they meet: Arus kas ends with the money Neraca holds, and Perbandingan
  // toko's profit is Laba rugi's laba bersih.
  const november = { from: '2026-11-01', to: '2026-11-30', storeId: storeA } as const;
  const flows = (await report(p.ownerUserId, { report: 'cashflow', ...november })).body.tables[0];
  expect(flows!.total!.values[0]).toBe(325_000);
  const profit = (await report(p.ownerUserId, { report: 'profit', ...november })).body.tables[0];
  const stores = (await report(p.ownerUserId, { report: 'stores', ...november })).body.tables[0]!;
  const profitAt = stores.columns.findIndex((column) => column.id === 'profit') - 1;
  expect(stores.rows[0]!.values[profitAt]).toBe(profit!.total!.values[0]);
  expect(stores.total?.values[profitAt] ?? stores.rows[0]!.values[profitAt]).toBe(
    profit!.total!.values[0],
  );

  // Worth needs the buy prices: a Manajer reads no Neraca.
  const theirs = await report(manager, { report: 'balance', from: '2026-11-01', to: '2026-11-30' });
  expect(theirs.body.tables).toStrictEqual([]);
});

test('Neraca holds Rusak parts at their cost beside the usable stock', async () => {
  h.clock.set(Date.UTC(2026, 11, 5));
  const { p, storeA, report } = await setup();
  const itemId = await stockedPart(p.tenantId, storeA, p.ownerUserId, 'LCD Oppo A3s');
  // Two of the ten set aside as Rusak in November: still the store's, at what they cost, until a
  // count writes them off or a supplier takes them back.
  await h.idb.db
    .insertInto('inventoryMovements')
    .values({
      id: uuidv7(NOV15),
      tenantId: p.tenantId,
      storeId: storeA,
      itemId,
      kind: 'moved',
      qty: 2,
      place: 'rusak',
      fromPlace: 'stock',
      at: String(NOV15),
      userId: p.ownerUserId,
    })
    .execute();
  const november = { from: '2026-11-01', to: '2026-11-30', storeId: storeA } as const;
  const [assets, , equity] = (await report(p.ownerUserId, { report: 'balance', ...november })).body
    .tables;
  expect(assets!.rows.map((row) => [row.term, row.values[0], row.before[0]])).toStrictEqual([
    ['asset.money', 0, 0],
    ['asset.stock', 800_000, 1_000_000],
    ['asset.rusak', 200_000, 0],
  ]);
  // Setting parts aside earns and loses nothing: what the owner has is as it was.
  expect(equity!.total).toMatchObject({ values: [1_000_000], before: [1_000_000] });
  const profit = (await report(p.ownerUserId, { report: 'profit', ...november })).body.tables[0];
  expect(profit?.total?.values[0] ?? 0).toBe(0);
  const [trial] = (await report(p.ownerUserId, { report: 'accountant', ...november })).body.tables;
  expect(trial!.rows.map((row) => [row.term ?? row.label, row.values])).toStrictEqual([
    ['acct.stock', [800_000, 0]],
    ['acct.rusak', [200_000, 0]],
    ['acct.opening', [0, 1_000_000]],
  ]);
});

test('Neraca holds parts sent back to a supplier at their cost until the return is settled', async () => {
  h.clock.set(Date.UTC(2026, 11, 5));
  const { p, storeA, report } = await setup();
  const itemId = await stockedPart(p.tenantId, storeA, p.ownerUserId, 'LCD Oppo A3s');
  // Three of the ten go back to the supplier in November; the supplier answers for one of them
  // before the month ends, the other two are still with them.
  const returnId = uuidv7(NOV15);
  await h.idb.db
    .insertInto('purchasingReturns')
    .values({
      id: returnId,
      tenantId: p.tenantId,
      storeId: storeA,
      returnNumber: 'RT-0001',
      supplierId: uuidv7(OCT15),
      orderId: null,
      reason: 'Rusak dari pabrik',
      sentBy: p.ownerUserId,
      sentAt: String(NOV15),
    })
    .execute();
  await h.idb.db
    .insertInto('inventoryMovements')
    .values({
      id: uuidv7(NOV15 + 1),
      tenantId: p.tenantId,
      storeId: storeA,
      itemId,
      kind: 'sent',
      qty: -3,
      place: 'stock',
      at: String(NOV15),
      userId: p.ownerUserId,
      useKind: 'supplier_return',
      useId: returnId,
    })
    .execute();
  const settlementId = uuidv7(NOV15 + DAY);
  await h.idb.db
    .insertInto('purchasingReturnSettlements')
    .values({
      id: settlementId,
      tenantId: p.tenantId,
      storeId: storeA,
      returnId,
      outcome: 'refused',
      note: null,
      userId: p.ownerUserId,
      at: String(NOV15 + DAY),
    })
    .execute();
  await h.idb.db
    .insertInto('purchasingReturnSettlementLines')
    .values({ settlementId, tenantId: p.tenantId, itemId, qty: 1 })
    .execute();
  await h.idb.db
    .insertInto('inventoryMovements')
    .values({
      id: uuidv7(NOV15 + DAY + 1),
      tenantId: p.tenantId,
      storeId: storeA,
      itemId,
      kind: 'received',
      qty: 1,
      place: 'rusak',
      at: String(NOV15 + DAY),
      userId: p.ownerUserId,
      useKind: 'return_refused',
      useId: settlementId,
    })
    .execute();
  const november = { from: '2026-11-01', to: '2026-11-30', storeId: storeA } as const;
  const [assets, , equity] = (await report(p.ownerUserId, { report: 'balance', ...november })).body
    .tables;
  expect(assets!.rows.map((row) => [row.term, row.values[0], row.before[0]])).toStrictEqual([
    ['asset.money', 0, 0],
    ['asset.stock', 700_000, 1_000_000],
    ['asset.rusak', 100_000, 0],
    ['asset.returns', 200_000, 0],
  ]);
  // Parts out with the supplier are still the owner's: nothing earned or lost yet.
  expect(equity!.total).toMatchObject({ values: [1_000_000], before: [1_000_000] });
  const [trial] = (await report(p.ownerUserId, { report: 'accountant', ...november })).body.tables;
  expect(trial!.rows.map((row) => [row.term ?? row.label, row.values])).toStrictEqual([
    ['acct.stock', [700_000, 0]],
    ['acct.rusak', [100_000, 0]],
    ['acct.returns', [200_000, 0]],
    ['acct.opening', [0, 1_000_000]],
  ]);

  // In December an owner undoes that answer: the part leaves Rusak and is out again from then on,
  // November stays as it was, and nothing is earned or lost.
  const undoneAt = Date.UTC(2026, 11, 2);
  await h.idb.db.deleteFrom('purchasingReturnSettlements').where('id', '=', settlementId).execute();
  await h.idb.db
    .insertInto('purchasingReturnUndone')
    .values({
      id: settlementId,
      tenantId: p.tenantId,
      storeId: storeA,
      returnId,
      outcome: 'refused',
      note: null,
      settledBy: p.ownerUserId,
      settledAt: String(NOV15 + DAY),
      undoneBy: p.ownerUserId,
      undoneAt: String(undoneAt),
      reason: 'Salah pilih',
    })
    .execute();
  await h.idb.db
    .insertInto('inventoryMovements')
    .values({
      id: uuidv7(undoneAt),
      tenantId: p.tenantId,
      storeId: storeA,
      itemId,
      kind: 'reversed',
      qty: -1,
      place: 'rusak',
      at: String(undoneAt),
      userId: p.ownerUserId,
      useKind: 'return_refused',
      useId: settlementId,
    })
    .execute();
  const december = { from: '2026-12-01', to: '2026-12-31', storeId: storeA } as const;
  const [later, , ownersLater] = (await report(p.ownerUserId, { report: 'balance', ...december }))
    .body.tables;
  expect(later!.rows.map((row) => [row.term, row.values[0], row.before[0]])).toStrictEqual([
    ['asset.money', 0, 0],
    ['asset.stock', 700_000, 700_000],
    ['asset.rusak', 0, 100_000],
    ['asset.returns', 300_000, 200_000],
  ]);
  expect(ownersLater!.total).toMatchObject({ values: [1_000_000], before: [1_000_000] });
});

test('credits taken a few pieces at a time cost what the return held them at, to the rupiah', async () => {
  h.clock.set(Date.UTC(2026, 11, 5));
  const { p, storeA, report } = await setup();
  // Ten parts that cost Rp 333.335 in all, all sent back in November.
  const itemId = await stockedPart(p.tenantId, storeA, p.ownerUserId, 'LCD Vivo Y12', 33_334);
  await h.idb.db
    .updateTable('inventoryMovements')
    .set({ kind: 'received', counted: null })
    .where('itemId', '=', itemId)
    .execute();
  await h.idb.db
    .updateTable('inventoryCosts')
    .set({ totalCost: '333335' })
    .where('itemId', '=', itemId)
    .execute();
  const returnId = uuidv7(NOV15);
  const supplierId = uuidv7(OCT15);
  await h.idb.db
    .insertInto('purchasingReturns')
    .values({
      id: returnId,
      tenantId: p.tenantId,
      storeId: storeA,
      returnNumber: 'RT-0002',
      supplierId,
      orderId: null,
      reason: 'Rusak dari pabrik',
      sentBy: p.ownerUserId,
      sentAt: String(NOV15),
    })
    .execute();
  await h.idb.db
    .insertInto('inventoryMovements')
    .values({
      id: uuidv7(NOV15 + 1),
      tenantId: p.tenantId,
      storeId: storeA,
      itemId,
      kind: 'sent',
      qty: -10,
      place: 'stock',
      at: String(NOV15),
      userId: p.ownerUserId,
      useKind: 'supplier_return',
      useId: returnId,
    })
    .execute();
  // The supplier credits three pieces, then three more; four are still out.
  for (const [n, amount] of [
    [1, 90_000],
    [2, 110_000],
  ] as const) {
    const id = uuidv7(NOV15 + n * DAY);
    await h.idb.db
      .insertInto('purchasingReturnSettlements')
      .values({
        id,
        tenantId: p.tenantId,
        storeId: storeA,
        returnId,
        outcome: 'credited',
        note: null,
        userId: p.ownerUserId,
        at: String(NOV15 + n * DAY),
      })
      .execute();
    await h.idb.db
      .insertInto('purchasingReturnSettlementLines')
      .values({ settlementId: id, tenantId: p.tenantId, itemId, qty: 3 })
      .execute();
    await h.idb.db
      .insertInto('purchasingCredits')
      .values({
        id,
        tenantId: p.tenantId,
        storeId: storeA,
        supplierId,
        billId: null,
        returnId,
        amount: String(amount),
        reference: null,
        note: null,
        createdBy: p.ownerUserId,
        createdAt: String(NOV15 + n * DAY),
      })
      .execute();
  }
  const november = { from: '2026-11-01', to: '2026-11-30', storeId: storeA } as const;
  const [assets, , equity] = (await report(p.ownerUserId, { report: 'balance', ...november })).body
    .tables;
  const asset = new Map(assets!.rows.map((row) => [row.term, row.values[0]]));
  expect(asset.get('asset.returns')).toBe(133_334);
  // The six credited held 200.001 between them: credits of 200.000 lose exactly Rp 1.
  const profit = (await report(p.ownerUserId, { report: 'profit', ...november })).body.tables[0];
  expect(profit?.total?.values[0]).toBe(-1);
  expect(equity!.total).toMatchObject({ values: [333_334], before: [333_335] });
});

test('Neraca holds money paid to a supplier ahead of their bills as Harta', async () => {
  h.clock.set(Date.UTC(2026, 11, 5));
  const { p, storeA, line, report } = await setup();
  const supplierId = uuidv7(OCT15);
  await h.idb.db
    .insertInto('purchasingSuppliers')
    .values({
      id: supplierId,
      tenantId: p.tenantId,
      name: 'Jaya Cell',
      archived: 0,
      createdAt: String(OCT15),
      createdBy: p.ownerUserId,
      updatedAt: String(OCT15),
      updatedBy: p.ownerUserId,
    })
    .execute();
  // 300.000 paid from the drawer in November before any bill; a bill of 120.000 comes the same month.
  const paymentId = uuidv7(NOV15);
  await h.idb.db
    .insertInto('purchasingPayments')
    .values({
      id: paymentId,
      tenantId: p.tenantId,
      storeId: storeA,
      supplierId,
      billId: null,
      amount: '300000',
      source: 'cash',
      createdBy: p.ownerUserId,
      createdAt: String(NOV15),
    })
    .execute();
  await line(storeA, 'cash', OCT15, 1_000_000);
  await line(storeA, 'owner_capital', OCT15, 0, 1_000_000);
  await line(storeA, 'payable', NOV15, 300_000, 0, null, paymentId);
  await line(storeA, 'cash', NOV15, 0, 300_000, null, paymentId);
  await h.idb.db
    .insertInto('purchasingBills')
    .values({
      id: uuidv7(NOV15 + 1),
      tenantId: p.tenantId,
      storeId: storeA,
      supplierId,
      billNumber: 'B-1',
      billedOn: String(NOV15 + DAY),
      dueOn: null,
      charges: '120000',
      status: 'open',
      createdAt: String(NOV15 + DAY),
      createdBy: p.ownerUserId,
      updatedAt: String(NOV15 + DAY),
      updatedBy: p.ownerUserId,
    })
    .execute();
  const november = { from: '2026-11-01', to: '2026-11-30', storeId: storeA } as const;
  const [assets, debts, equity] = (await report(p.ownerUserId, { report: 'balance', ...november }))
    .body.tables;
  expect(assets!.rows.map((row) => [row.term, row.values[0], row.before[0]])).toStrictEqual([
    ['asset.money', 700_000, 1_000_000],
    // What is left once the bill is paid from it: the supplier still owes the store goods for it.
    ['asset.suppliers', 180_000, 0],
  ]);
  expect(debts!.rows.map((row) => [row.term, row.values[0]])).toStrictEqual([
    ['debt.suppliers', 0],
  ]);
  // No parts came in here, so only the bill's 120.000 lowers what is the owner's.
  expect(equity!.total).toMatchObject({ values: [880_000], before: [1_000_000] });
  const [trial] = (await report(p.ownerUserId, { report: 'accountant', ...november })).body.tables;
  expect(trial!.rows.find((row) => row.term === 'acct.supplierCredit')?.values).toStrictEqual([
    180_000, 0,
  ]);
});

test('parts used below zero cost what the next delivery cost, in Laba rugi and in what it owes', async () => {
  h.clock.set(Date.UTC(2026, 11, 5));
  const { p, storeA, report } = await setup();
  const itemId = await stockedPart(p.tenantId, storeA, p.ownerUserId, 'Baterai Oppo A58');
  const by = p.ownerUserId;
  // Twelve used from ten on the shelf: two below zero, at the average then, 100.000.
  await moved(
    p.tenantId,
    storeA,
    by,
    itemId,
    'taken',
    12,
    NOV15 - DAY,
    'repair_ticket',
    uuidv7(NOV15),
  );
  // Then three come in at 103.000 each, their bill not entered yet.
  const supplierId = uuidv7(OCT15 + 7);
  await h.idb.db
    .insertInto('purchasingSuppliers')
    .values({
      id: supplierId,
      tenantId: p.tenantId,
      name: 'Jaya Cell',
      archived: 0,
      createdAt: String(OCT15),
      createdBy: by,
      updatedAt: String(OCT15),
      updatedBy: by,
    })
    .execute();
  const orderId = uuidv7(NOV15 - 2 * DAY);
  await h.idb.db
    .insertInto('purchasingOrders')
    .values({
      id: orderId,
      tenantId: p.tenantId,
      storeId: storeA,
      supplierId,
      orderNumber: 'PO-1',
      status: 'ordered',
      createdAt: String(NOV15 - 2 * DAY),
      createdBy: by,
      updatedAt: String(NOV15 - 2 * DAY),
    })
    .execute();
  const receiptId = uuidv7(NOV15);
  await h.idb.db
    .insertInto('purchasingReceipts')
    .values({
      id: receiptId,
      tenantId: p.tenantId,
      storeId: storeA,
      orderId,
      at: String(NOV15),
      userId: by,
    })
    .execute();
  const movementId = uuidv7(NOV15 + 1);
  await h.idb.db
    .insertInto('inventoryMovements')
    .values({
      id: movementId,
      tenantId: p.tenantId,
      storeId: storeA,
      itemId,
      kind: 'received',
      qty: 3,
      at: String(NOV15),
      userId: by,
      useKind: 'purchase_receipt',
      useId: receiptId,
    })
    .execute();
  await h.idb.db
    .insertInto('inventoryCosts')
    .values({
      movementId,
      tenantId: p.tenantId,
      storeId: storeA,
      itemId,
      unitCost: '103000',
      userId: by,
      at: String(NOV15),
    })
    .execute();
  const november = { from: '2026-11-01', to: '2026-11-30', storeId: storeA } as const;
  const [assets, debts, equity] = (await report(by, { report: 'balance', ...november })).body
    .tables;
  expect(assets!.rows.find((row) => row.term === 'asset.stock')?.values[0]).toBe(103_000);
  // The store owes the delivery's price, not what it added to a shelf that was below zero.
  expect(debts!.rows.find((row) => row.term === 'debt.unbilled')?.values[0]).toBe(309_000);
  // The two used below zero cost 3.000 more each than they were counted at.
  const profit = (await report(by, { report: 'profit', ...november })).body.tables[0];
  expect(profit?.total?.values[0]).toBe(-1_206_000);
  expect(equity!.total).toMatchObject({ values: [-206_000], before: [1_000_000] });
});

test('Neraca owes parts counted in before their bill at what they added, then the bill, and holds what it still awaits', async () => {
  h.clock.set(Date.UTC(2026, 11, 5));
  const { p, storeA, report } = await setup();
  const itemId = await stockedPart(p.tenantId, storeA, p.ownerUserId, 'LCD Oppo A3s');
  const by = p.ownerUserId;
  const supplierId = uuidv7(OCT15 + 7);
  await h.idb.db
    .insertInto('purchasingSuppliers')
    .values({
      id: supplierId,
      tenantId: p.tenantId,
      name: 'Jaya Cell',
      archived: 0,
      createdAt: String(OCT15),
      createdBy: by,
      updatedAt: String(OCT15),
      updatedBy: by,
    })
    .execute();
  const orderId = uuidv7(NOV15 - 2 * DAY);
  await h.idb.db
    .insertInto('purchasingOrders')
    .values({
      id: orderId,
      tenantId: p.tenantId,
      storeId: storeA,
      supplierId,
      orderNumber: 'PO-1',
      status: 'ordered',
      createdAt: String(NOV15 - 2 * DAY),
      createdBy: by,
      updatedAt: String(NOV15 - 2 * DAY),
    })
    .execute();
  // Five more counted in on 15 Nov with no price yet: they come in at the average, 100.000.
  const receiptId = uuidv7(NOV15);
  await h.idb.db
    .insertInto('purchasingReceipts')
    .values({
      id: receiptId,
      tenantId: p.tenantId,
      storeId: storeA,
      orderId,
      at: String(NOV15),
      userId: by,
    })
    .execute();
  await h.idb.db
    .insertInto('inventoryMovements')
    .values({
      id: uuidv7(NOV15 + 1),
      tenantId: p.tenantId,
      storeId: storeA,
      itemId,
      kind: 'received',
      qty: 5,
      at: String(NOV15),
      userId: by,
      useKind: 'purchase_receipt',
      useId: receiptId,
    })
    .execute();
  const november = { from: '2026-11-01', to: '2026-11-30', storeId: storeA } as const;
  const standing = async () => {
    const [assets, debts, equity] = (await report(by, { report: 'balance', ...november })).body
      .tables;
    return {
      stock: assets!.rows.find((row) => row.term === 'asset.stock')?.values[0],
      debts: debts!.rows.map((row) => [row.term, row.values[0]]),
      equity: equity!.total!.values[0],
    };
  };
  // Bought, not given: the owner has what they had before the delivery.
  expect(await standing()).toStrictEqual({
    stock: 1_500_000,
    debts: [
      ['debt.suppliers', 0],
      ['debt.unbilled', 500_000],
    ],
    equity: 1_000_000,
  });
  // Two go back, and the supplier never bills them: neither here nor owed, nothing gained or lost.
  const returnId = uuidv7(NOV15 + DAY);
  const settlementId = uuidv7(NOV15 + 2 * DAY);
  const at = { tenantId: p.tenantId, storeId: storeA };
  const goneBack = uuidv7(NOV15 + DAY + 1);
  await h.idb.db
    .insertInto('purchasingReturns')
    .values({
      ...at,
      id: returnId,
      returnNumber: 'RT-1',
      supplierId,
      orderId,
      reason: 'Tidak dipesan',
      sentBy: by,
      sentAt: String(NOV15 + DAY),
    })
    .execute();
  await h.idb.db
    .insertInto('inventoryMovements')
    .values({
      ...at,
      id: goneBack,
      itemId,
      kind: 'sent',
      qty: -2,
      at: String(NOV15 + DAY),
      userId: by,
      useKind: 'supplier_return',
      useId: returnId,
    })
    .execute();
  await h.idb.db
    .insertInto('purchasingReturnSettlements')
    .values({
      ...at,
      id: settlementId,
      returnId,
      outcome: 'unbilled',
      userId: by,
      at: String(NOV15 + 2 * DAY),
    })
    .execute();
  await h.idb.db
    .insertInto('purchasingReturnSettlementLines')
    .values({ settlementId, tenantId: p.tenantId, itemId, qty: 2 })
    .execute();
  expect(await standing()).toStrictEqual({
    stock: 1_300_000,
    debts: [
      ['debt.suppliers', 0],
      ['debt.unbilled', 300_000],
    ],
    equity: 1_000_000,
  });
  // Without that return again, for what follows.
  await h.idb.db
    .deleteFrom('purchasingReturnSettlementLines')
    .where('settlementId', '=', settlementId)
    .execute();
  await h.idb.db.deleteFrom('purchasingReturnSettlements').where('id', '=', settlementId).execute();
  await h.idb.db.deleteFrom('inventoryMovements').where('id', '=', goneBack).execute();
  // The nota comes on 20 Nov at 90.000 a piece: owed on the bill now, and the parts are worth it.
  const billId = uuidv7(NOV15 + 5 * DAY);
  await h.idb.db
    .insertInto('purchasingBills')
    .values({
      id: billId,
      tenantId: p.tenantId,
      storeId: storeA,
      supplierId,
      orderId,
      billNumber: 'B-1',
      billedOn: String(NOV15 + 5 * DAY),
      dueOn: null,
      charges: '0',
      status: 'open',
      createdAt: String(NOV15 + 5 * DAY),
      createdBy: by,
      updatedAt: String(NOV15 + 5 * DAY),
      updatedBy: by,
    })
    .execute();
  await h.idb.db
    .insertInto('purchasingBillLines')
    .values({
      billId,
      tenantId: p.tenantId,
      itemId,
      itemName: 'LCD Oppo A3s',
      position: 0,
      qty: 5,
      unitPrice: '90000',
    })
    .execute();
  const movement = await h.idb.db
    .selectFrom('inventoryMovements')
    .select('id')
    .where('useId', '=', receiptId)
    .executeTakeFirstOrThrow();
  await h.idb.db
    .insertInto('inventoryCosts')
    .values({
      movementId: movement.id,
      tenantId: p.tenantId,
      storeId: storeA,
      itemId,
      unitCost: '90000',
      userId: by,
      at: String(NOV15 + 5 * DAY),
    })
    .execute();
  expect(await standing()).toStrictEqual({
    stock: 1_450_000,
    debts: [['debt.suppliers', 450_000]],
    equity: 1_000_000,
  });
  // The nota was for eight: three are owed for and still to come, which costs the owner nothing.
  await h.idb.db
    .updateTable('purchasingBillLines')
    .set({ qty: 8 })
    .where('billId', '=', billId)
    .execute();
  expect(await standing()).toStrictEqual({
    stock: 1_450_000,
    debts: [['debt.suppliers', 720_000]],
    equity: 1_000_000,
  });
  // The neraca saldo opens with the stock counted at the start, and nothing is left over.
  const sides = async () => {
    const [trial] = (await report(by, { report: 'accountant', ...november })).body.tables;
    return Object.fromEntries(trial!.rows.map((row) => [row.term, row.values]));
  };
  expect(await sides()).toStrictEqual({
    'acct.stock': [1_450_000, 0],
    'acct.awaited': [270_000, 0],
    'acct.suppliers': [0, 720_000],
    'acct.opening': [0, 1_000_000],
  });
  // A nota for no order has no delivery to stand against: what it costs is said, not hidden.
  await h.idb.db
    .updateTable('purchasingBills')
    .set({ orderId: null })
    .where('id', '=', billId)
    .execute();
  expect(await sides()).toMatchObject({
    'acct.opening': [0, 1_000_000],
    'acct.noOrder': [720_000, 0],
  });
  await h.idb.db.updateTable('purchasingBills').set({ orderId }).where('id', '=', billId).execute();
  // The delivery is voided on 4 December: what it was before that day stays as it was.
  const voidedAt = String(Date.UTC(2026, 11, 4));
  await h.idb.db
    .updateTable('purchasingReceipts')
    .set({ voidedAt, voidedBy: by })
    .where('id', '=', receiptId)
    .execute();
  await h.idb.db
    .insertInto('inventoryMovements')
    .values({
      id: uuidv7(Date.UTC(2026, 11, 4)),
      tenantId: p.tenantId,
      storeId: storeA,
      itemId,
      kind: 'reversed',
      qty: -5,
      at: voidedAt,
      userId: by,
      useKind: 'purchase_receipt',
      useId: receiptId,
    })
    .execute();
  const [assets] = (
    await report(by, { report: 'balance', from: '2026-12-04', to: '2026-12-05', storeId: storeA })
  ).body.tables;
  const awaited = assets!.rows.find((row) => row.term === 'asset.awaited')!;
  expect(awaited.values).toStrictEqual([720_000]);
  expect(awaited.before[0]).toBeLessThan(720_000);
});

test('Pembukuan reads the owners’ equipment, loans and starting balances in every report', async () => {
  h.clock.set(Date.UTC(2026, 11, 5));
  const { p, storeA, manager, report } = await setup();
  let n = 0;
  /** One guided entry in the owners' book, with its lines as the money module posts them. */
  const book = async (
    at: number,
    kind: string,
    fields: {
      account: string;
      amount: number;
      name?: string;
      lifeMonths?: number;
      taxMonth?: string;
    },
    lines: readonly (readonly [string, number, number])[],
    loanId: string | null = null,
  ) => {
    const id = uuidv7(at + 700 + (n += 1));
    await h.idb.db
      .insertInto('moneyOwnerEntries')
      .values({
        id,
        tenantId: p.tenantId,
        storeId: storeA,
        kind,
        account: fields.account,
        amount: String(fields.amount),
        name: fields.name ?? null,
        lifeMonths: fields.lifeMonths ?? null,
        taxMonth: fields.taxMonth ?? null,
        loanId,
        createdBy: p.ownerUserId,
        createdAt: String(at),
      })
      .execute();
    for (const [account, debit, credit] of lines) {
      await h.idb.db
        .insertInto('moneyOwnerLines')
        .values({
          id: uuidv7(at + 900 + (n += 1)),
          tenantId: p.tenantId,
          storeId: storeA,
          entryId: id,
          account,
          at: String(at),
          debit: String(debit),
          credit: String(credit),
          documentId: account === 'loan_payable' ? (loanId ?? id) : null,
          documentKind: account === 'loan_payable' ? 'loan' : null,
        })
        .execute();
    }
    return id;
  };
  const bank = 'account:b';
  await book(OCT15 - DAY, 'opening_balance', { account: bank, amount: 10_000_000 }, [
    [bank, 10_000_000, 0],
    ['opening_balance', 0, 10_000_000],
  ]);
  const solder = { account: bank, amount: 3_600_000, name: 'Mesin solder', lifeMonths: 36 };
  await book(OCT15, 'equipment_bought', solder, [
    ['equipment', 3_600_000, 0],
    [bank, 0, 3_600_000],
  ]);
  const loan = await book(
    OCT15,
    'loan_received',
    { account: 'opening_balance', amount: 6_000_000, name: 'KUR BRI' },
    [
      ['opening_balance', 6_000_000, 0],
      ['loan_payable', 0, 6_000_000],
    ],
  );
  await book(
    NOV15,
    'loan_paid',
    { account: bank, amount: 500_000 },
    [
      ['loan_payable', 500_000, 0],
      ['interest', 50_000, 0],
      [bank, 0, 550_000],
    ],
    loan,
  );
  await book(NOV15, 'tax_paid', { account: bank, amount: 40_000, taxMonth: '2026-10' }, [
    ['income_tax', 40_000, 0],
    [bank, 0, 40_000],
  ]);
  const november = { from: '2026-11-01', to: '2026-11-30', storeId: storeA };
  /** 30 days of 36 average months, from a cost of 3.600.000. */
  const month = 98_565;
  const near = (value: number | null | undefined, expected: number) =>
    expect(Math.abs((value ?? 0) - expected)).toBeLessThanOrEqual(1);

  const profit = await report(p.ownerUserId, { report: 'profit', ...november });
  const [lines] = profit.body.tables;
  const lineOf = (term: string) => lines!.rows.find((row) => row.term === term)?.values[0];
  near(lineOf('line.depreciation'), -month);
  expect(lineOf('line.interest')).toBe(-50_000);
  expect(lineOf('line.tax')).toBe(-40_000);
  // Each figure opens what it counts: the equipment by name, the interest by its loan.
  const drillRows = async (row: string) =>
    (
      await report(p.ownerUserId, {
        report: 'profit',
        ...november,
        open: { table: 'profit', column: 'amount', row },
      })
    ).body.tables[0]!.rows;
  const drill = async (row: string) => (await drillRows(row)).map((one) => one.label);
  expect(await drill('depreciation')).toStrictEqual(['Mesin solder']);
  expect(await drill('interest')).toStrictEqual(['KUR BRI']);
  expect((await drillRows('tax')).map((one) => [one.term, one.detail])).toStrictEqual([
    ['line.tax', 'Oktober 2026 · O'],
  ]);
  // The jurnal says which month's tax was paid. A loan's name is the owners' book's own: someone
  // with pay and buy prices only takes the jurnal without it.
  const about = async (userId: string) =>
    (
      await report(userId, { report: 'accountant', ...november, from: '2026-10-01', journal: true })
    ).body.journal!.entries.flatMap((entry) => (entry.about === null ? [] : [entry.about]));
  expect(await about(p.ownerUserId)).toEqual(
    expect.arrayContaining(['Mesin solder', 'KUR BRI', 'Oktober 2026']),
  );
  await h.idb.db
    .insertInto('rolePermissions')
    .values(
      await Promise.all(
        ['inventory.read_cost', 'pay.read'].map(async (permissionId) => ({
          tenantId: p.tenantId,
          roleId: await roleIdOf(h, p.tenantId, 'manager'),
          permissionId,
        })),
      ),
    )
    .onConflict((oc) => oc.doNothing())
    .execute();
  expect(await about(manager)).toEqual(['Oktober 2026']);

  const balance = await report(p.ownerUserId, { report: 'balance', ...november });
  const [assets, debts] = balance.body.tables;
  const termOf = (table: typeof assets, term: string) =>
    table!.rows.find((row) => row.term === term)?.values[0];
  expect(termOf(assets, 'asset.money')).toBe(10_000_000 - 3_600_000 - 550_000 - 40_000);
  // Bought 15 Oct: worn down until the end of November, about a month and a half.
  const worn = Math.round(
    (3_600_000 * (Date.UTC(2026, 10, 30, 15) - OCT15)) / (36 * 2_629_746_000),
  );
  near(termOf(assets, 'asset.equipment'), 3_600_000 - worn);
  expect(termOf(debts, 'debt.loans')).toBe(5_500_000);

  const cash = await report(p.ownerUserId, { report: 'cashflow', ...november });
  const [flows] = cash.body.tables;
  expect(flows!.rows.map((row) => [row.term, row.values[0], row.before[0]])).toStrictEqual([
    ['flow.opening', 6_400_000, 0],
    ['flow.equipment', 0, -3_600_000],
    ['flow.loans', -550_000, 0],
    ['flow.tax', -40_000, 0],
    ['flow.started', 0, 10_000_000],
  ]);

  const trial = await report(p.ownerUserId, { report: 'accountant', ...november });
  const [accounts] = trial.body.tables;
  const [debit, credit] = accounts!.total!.values;
  expect(debit).toBe(credit);
  expect(accounts!.rows.map((row) => row.term ?? row.label)).toEqual(
    expect.arrayContaining(['acct.equipment', 'acct.loans', 'line.depreciation', 'line.interest']),
  );
});

/** Every line of an Arus kas shown, and what was left, opens records that add up to it. */
async function expectFlowsOpen(
  report: (body: Record<string, unknown>) => Promise<{ status: number; body: ReportRes }>,
  asked: Record<string, unknown>,
): Promise<void> {
  const [flows] = (await report(asked)).body.tables;
  const lines = flows!.rows.filter(
    (row) => row.term !== 'flow.opening' && row.term !== 'flow.correction',
  );
  for (const row of [...lines, flows!.total!]) {
    const key = row === flows!.total ? '' : row.key;
    const opened = await report({
      ...asked,
      open: { table: 'cashflow', column: 'amount', row: key },
    });
    expect(opened.status, key).toBe(200);
    const sum = opened.body.tables[0]!.rows.reduce((all, one) => all + (one.values[1] ?? 0), 0);
    expect(sum, key || 'left').toBe(row.values[0]);
  }
}

test('Arus kas starts from the money there was, puts each record to its flow, and ends with what was left', async () => {
  h.clock.set(Date.UTC(2026, 11, 5));
  const { p, storeA, report } = await setup();
  let n = 0;
  /** One Kas record: `amount` into `to`, out of `from`. */
  const entry = async (
    at: number,
    to: string,
    from: string,
    amount: number,
    book: 'moneyLines' | 'moneyOwnerLines' = 'moneyLines',
  ) => {
    const entryId = uuidv7(at + 500 + (n += 1));
    for (const [account, debit, credit] of [
      [to, amount, 0],
      [from, 0, amount],
    ] as const) {
      await h.idb.db
        .insertInto(book)
        .values({
          id: uuidv7(at + 900 + (n += 1)),
          tenantId: p.tenantId,
          storeId: storeA,
          entryId,
          account,
          at: String(at),
          debit: String(debit),
          credit: String(credit),
          documentId: null,
          documentKind: null,
        })
        .execute();
    }
  };
  await entry(OCT15, 'cash', 'receivable', 300_000);
  await entry(NOV15, 'cash', 'receivable', 200_000);
  await entry(NOV15, 'staff_advances', 'cash', 50_000);
  await entry(NOV15, 'expense', 'cash', 80_000);
  // Cash put in the bank is no flow.
  await entry(NOV15, 'account:b', 'cash', 100_000);
  // An owner paid a supplier from that bank, in the owners' book.
  await entry(NOV15, 'payable', 'account:b', 70_000, 'moneyOwnerLines');

  const owner = await report(p.ownerUserId, {
    report: 'cashflow',
    from: '2026-11-01',
    to: '2026-11-30',
    storeId: storeA,
  });
  expect(owner.status).toBe(200);
  const [flows] = owner.body.tables;
  expect(flows!.rows.map((row) => [row.term, row.values[0], row.before[0]])).toStrictEqual([
    ['flow.opening', 300_000, 0],
    ['flow.customers', 200_000, 300_000],
    ['flow.costs', -80_000, 0],
    ['flow.advances', -50_000, 0],
    ['flow.suppliers', -70_000, 0],
  ]);
  expect(flows!.total).toMatchObject({ term: 'flow.closing', values: [300_000] });
  await expectFlowsOpen((body) => report(p.ownerUserId, body), {
    report: 'cashflow',
    from: '2026-11-01',
    to: '2026-11-30',
  });
});

test('Tutup bulan keeps a month as it was closed, and the first open month shows what changed since', async () => {
  // The business started in October.
  h.clock.set(Date.UTC(2026, 9, 1, 1));
  const { p, storeA, manager, line, report } = await setup();
  const sold = async (at: number, amount: number) => {
    const entryId = uuidv7(at + 7);
    await line(storeA, 'cash', at, amount, 0, null, entryId);
    await line(storeA, 'service_revenue', at, 0, amount, null, entryId);
  };
  await sold(OCT15, 300_000);
  await sold(NOV15, 500_000);
  const october = { from: '2026-10-01', to: '2026-10-31', storeId: storeA } as const;
  const november = { from: '2026-11-01', to: '2026-11-30', storeId: storeA } as const;
  const device = await seedDevice(h, { tenantId: p.tenantId, storeId: storeA });
  /** Asked from the shared store device, proven with the approval PIN (a decision session). */
  const month = async (body: Record<string, unknown>, decides = true) => {
    const res = await h.app.request('http://srv.test/v1/ai/reports/month', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${device.token}`,
        ...(await asPerson(h, device.token, p.ownerUserId, { decides })),
      },
      body: JSON.stringify(body),
    });
    return res.status;
  };
  const netProfit = async (body: Record<string, unknown>) =>
    (await report(p.ownerUserId, { report: 'profit', ...body })).body.tables[0]!.total!.values[0];

  // 3 December: October may close, November not before the 5th.
  h.clock.set(Date.UTC(2026, 11, 3, 1));
  expect((await report(p.ownerUserId, { report: 'profit', ...october })).body.month).toEqual({
    month: '2026-10',
    can: 'close',
  });
  expect((await report(p.ownerUserId, { report: 'profit', ...november })).body.month).toEqual({
    month: '2026-11',
    cannot: 'tooEarly',
  });
  // September is before the business: nothing to close, and no earlier month to close first.
  const september = { from: '2026-09-01', to: '2026-09-30', storeId: storeA } as const;
  expect((await report(p.ownerUserId, { report: 'profit', ...september })).body.month).toEqual({
    month: '2026-09',
    cannot: 'beforeStart',
  });
  expect(await month({ month: '2026-09', action: 'close' })).toBe(422);
  // Only someone who keeps every store's books closes a month.
  expect((await report(manager, { report: 'profit', ...october })).body.month).toEqual({
    month: '2026-10',
    cannot: 'notOwner',
  });
  // Signed in with the PIN this shared device checks is no proof: the app asks for the approval PIN.
  expect(await month({ month: '2026-10', action: 'close' }, false)).toBe(403);
  expect(await month({ month: '2026-10', action: 'close' })).toBe(200);
  // The reports a close does not keep say nothing of it.
  expect(
    (await report(p.ownerUserId, { report: 'stores', ...october })).body.month,
  ).toBeUndefined();
  const closed = (await report(p.ownerUserId, { report: 'profit', ...october })).body.month;
  expect(closed).toMatchObject({ month: '2026-10', closed: { by: 'O' }, can: 'reopen' });

  // A servisan paid in October reaches the server late: October stays as it was closed, and
  // November, the first open month, carries it as Koreksi bulan lalu.
  await sold(OCT15 + HOUR, 50_000);
  expect(await netProfit(october)).toBe(300_000);
  const nov = (await report(p.ownerUserId, { report: 'profit', ...november })).body.tables[0]!;
  expect(nov.rows.find((row) => row.term === 'line.correction')!.values).toEqual([50_000]);
  expect(nov.total!.values[0]).toBe(550_000);
  // Arus kas starts November with the money October closed with, then the correction.
  const flows = (await report(p.ownerUserId, { report: 'cashflow', ...november })).body.tables[0]!;
  expect(flows.rows.slice(0, 2).map((row) => [row.term, row.values[0]])).toEqual([
    ['flow.opening', 300_000],
    ['flow.correction', 50_000],
  ]);
  expect(flows.total!.values[0]).toBe(850_000);
  // Every store together is kept too.
  expect(await netProfit({ from: '2026-10-01', to: '2026-10-31' })).toBe(300_000);
  // The kept figures were counted with the owner's reads: a Manajer, who reads no buy prices,
  // gets the live report counted as them, not the owner's profit, stock value and debts.
  for (const kind of ['profit', 'balance', 'cashflow'] as const) {
    const theirs = (await report(manager, { report: kind, ...october })).body.tables;
    const owners = (await report(p.ownerUserId, { report: kind, ...october })).body.tables;
    expect(theirs).not.toEqual(owners);
  }

  // December stands beside November as November's own report shows it, correction and all.
  const besideOpen = await report(p.ownerUserId, {
    report: 'profit',
    from: '2026-12-01',
    to: '2026-12-31',
    storeId: storeA,
  });
  expect(besideOpen.body.tables[0]!.total!.before[0]).toBe(550_000);

  // 10 December: November closes with its correction; October can no longer open, November can.
  h.clock.set(Date.UTC(2026, 11, 10, 1));
  expect(await month({ month: '2026-11', action: 'close' })).toBe(200);
  expect(await netProfit(november)).toBe(550_000);
  // December has nothing new to correct: no Koreksi bulan lalu row.
  const december = await report(p.ownerUserId, {
    report: 'profit',
    from: '2026-12-01',
    to: '2026-12-10',
    storeId: storeA,
  });
  expect(december.body.tables[0]!.rows.map((row) => row.term)).not.toContain('line.correction');
  expect(await month({ month: '2026-10', action: 'reopen', reason: 'Salah' })).toBe(422);
  expect(await month({ month: '2026-11', action: 'reopen' })).toBe(422);
  expect(
    await month({
      month: '2026-11',
      action: 'reopen',
      reason: 'Nota telat',
    }),
  ).toBe(200);
  expect((await report(p.ownerUserId, { report: 'profit', ...november })).body.month).toEqual({
    month: '2026-11',
    can: 'close',
  });
  const audit = await h.idb.db
    .selectFrom('identityAudit')
    .select(['action', 'after'])
    .where('entityType', '=', 'report_month')
    .orderBy('at')
    .execute();
  expect(audit.map((row) => row.action)).toEqual([
    'month.closed',
    'month.closed',
    'month.reopened',
  ]);
});

test('Pajak counts each month’s omzet and its PPh final once tax is on, for the whole business', async () => {
  // The business started in January.
  h.clock.set(Date.UTC(2026, 0, 1, 1));
  const { p, storeA, storeB, manager, line, report } = await setup();
  h.clock.set(Date.UTC(2026, 2, 3, 1));
  const sold = async (storeId: string, at: number, amount: number) => {
    const entryId = uuidv7(at + 11);
    await line(storeId, 'cash', at, amount, 0, null, entryId);
    await line(storeId, 'service_revenue', at, 0, amount, null, entryId);
  };
  await sold(storeA, Date.UTC(2026, 0, 15, 2), 300_000_000);
  await sold(storeB, Date.UTC(2026, 1, 10, 2), 250_000_000);
  await sold(storeA, Date.UTC(2026, 1, 20, 2), 50_000_000);
  // Sentani repaired a phone of Sorong Kota's: what it bills Sorong Kota is not the business's omzet.
  const theirs = uuidv7(Date.UTC(2026, 1, 12, 2));
  await h.idb.db
    .insertInto('repairStoreJobs')
    .values({
      id: uuidv7(Date.UTC(2026, 1, 11, 2)),
      tenantId: p.tenantId,
      storeId: storeA,
      toStoreId: storeB,
      ticketId: uuidv7(Date.UTC(2026, 1, 11, 3)),
      ticketNumber: 'K-1',
      deviceBrand: 'Samsung',
      deviceModel: 'A55',
      deviceColor: 'Hitam',
      note: '',
      sentAt: String(Date.UTC(2026, 1, 11, 2)),
      sentBy: p.ownerUserId,
      takenTicketId: theirs,
    } as never)
    .execute();
  await line(storeB, 'receivable', Date.UTC(2026, 1, 13, 2), 900_000, 0, theirs);
  await line(storeB, 'service_revenue', Date.UTC(2026, 1, 13, 2), 0, 900_000, theirs);
  const device = await seedDevice(h, { tenantId: p.tenantId, storeId: storeA });
  /** Changed from the shared store device, proven with the approval PIN (a decision session). */
  const set = async (userId: string, settings: unknown, decides = true) =>
    (
      await h.app.request('http://srv.test/v1/ai/reports/tax', {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${device.token}`,
          ...(await asPerson(h, device.token, userId, { decides })),
        },
        body: JSON.stringify({ settings }),
      })
    ).status;
  const year = { report: 'tax', from: '2026-01-01', to: '2026-02-28' } as const;

  // Off by default: nothing counted, and the owner may turn it on.
  const off = await report(p.ownerUserId, year);
  expect(off.body.tables).toEqual([]);
  expect(off.body.tax).toEqual({ settings: null, canChange: true, payments: [] });
  // A Manajer does not keep every store's books.
  expect(await set(manager, { form: 'person', pkp: false })).toBe(403);
  expect((await report(manager, year)).body.tax).toMatchObject({ canChange: false, payments: [] });

  // Signed in with the PIN this shared device checks is no proof: the app asks for the approval PIN.
  expect(await set(p.ownerUserId, { form: 'person', pkp: false }, false)).toBe(403);
  // An individual: the year's first Rp 500 juta is free, counted from January, every store together.
  expect(await set(p.ownerUserId, { form: 'person', pkp: false })).toBe(200);
  const person = await report(p.ownerUserId, { ...year, storeId: storeA });
  const [table] = person.body.tables;
  expect(table!.columns.map((column) => column.id)).toEqual(['month', 'omzet', 'taxable', 'pph']);
  expect(table!.rows.map((row) => [row.key, ...row.values])).toEqual([
    ['2026-01', 300_000_000, 0, 0],
    ['2026-02', 300_000_000, 100_000_000, 500_000],
  ]);
  expect(table!.total!.values).toEqual([600_000_000, 100_000_000, 500_000]);
  // February is to be paid by 15 March, January owes nothing; paid at either store, it is paid.
  const february = { month: '2026-02', amount: 500_000, dueOn: '2026-03-15' };
  expect(person.body.tax?.payments).toEqual([{ ...february, paid: null }]);
  const paidAt = Date.UTC(2026, 2, 2, 2);
  const payment = uuidv7(paidAt);
  await h.idb.db
    .insertInto('moneyOwnerEntries')
    .values({
      id: payment,
      tenantId: p.tenantId,
      storeId: storeB,
      kind: 'tax_paid',
      account: 'owner_capital',
      amount: '490000',
      taxMonth: '2026-02',
      createdBy: p.ownerUserId,
      createdAt: String(paidAt),
    })
    .execute();
  const paid = { id: payment, amount: 490_000, on: '2026-03-02', store: 'Sentani' };
  expect((await report(p.ownerUserId, year)).body.tax?.payments).toEqual([{ ...february, paid }]);
  // The Manajer reads neither the amounts nor what was paid.
  expect((await report(manager, year)).body.tax?.payments).toEqual([]);

  // A CV whose PPh final ended in 2025 pays the general rate: its omzet only.
  expect(await set(p.ownerUserId, { form: 'cv', pkp: false, finalUntil: 2025 })).toBe(200);
  const cv = (await report(p.ownerUserId, year)).body;
  expect(cv.tables[0]!.columns.map((column) => column.id)).toEqual(['month', 'omzet']);
  // A PT perorangan pays on all of it.
  expect(await set(p.ownerUserId, { form: 'personalPt', pkp: true, finalUntil: 2030 })).toBe(200);
  const pt = (await report(p.ownerUserId, year)).body;
  expect(pt.tax?.settings).toEqual({ form: 'personalPt', pkp: true });
  expect(pt.tables[0]!.total!.values).toEqual([600_000_000, 600_000_000, 3_000_000]);

  // January closed as an individual's keeps its tax when the settings change after.
  expect(await set(p.ownerUserId, { form: 'person', pkp: false })).toBe(200);
  const closing = await h.app.request('http://srv.test/v1/ai/reports/month', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${device.token}`,
      ...(await asPerson(h, device.token, p.ownerUserId, { decides: true })),
    },
    body: JSON.stringify({ month: '2026-01', action: 'close' }),
  });
  expect(closing.status).toBe(200);
  expect(await set(p.ownerUserId, { form: 'personalPt', pkp: true, finalUntil: 2030 })).toBe(200);
  const kept = (await report(p.ownerUserId, year)).body.tables[0]!;
  expect(kept.rows.map((row) => [row.key, ...row.values])).toEqual([
    ['2026-01', 300_000_000, 0, 0],
    ['2026-02', 300_000_000, 300_000_000, 1_500_000],
  ]);
  // A January sale that reaches the server after January closed is omzet all the same: February,
  // the first open month, carries it, so the year's PPh misses nothing.
  await sold(storeB, Date.UTC(2026, 0, 20, 2), 10_000_000);
  const late = (await report(p.ownerUserId, year)).body.tables[0]!;
  expect(late.rows.map((row) => [row.key, ...row.values])).toEqual([
    ['2026-01', 300_000_000, 0, 0],
    ['2026-02', 310_000_000, 310_000_000, 1_550_000],
  ]);

  // Off again: nothing counted; every change is in the audit.
  expect(await set(p.ownerUserId, null)).toBe(200);
  const stopped = (await report(p.ownerUserId, year)).body;
  expect(stopped.tables).toEqual([]);
  // What was paid while it was on stays listed, so it can still be cancelled.
  expect(stopped.tax?.payments).toEqual([{ ...february, amount: 490_000, paid }]);
  const audit = await h.idb.db
    .selectFrom('identityAudit')
    .select('action')
    .where('entityType', '=', 'tax_settings')
    .execute();
  expect(audit).toHaveLength(6);
});

test('PPh final of last year left unpaid stays on Pajak after January', async () => {
  h.clock.set(Date.UTC(2026, 10, 1, 1));
  const { p, storeA, line, report } = await setup();
  await h.idb.db
    .insertInto('taxSettings')
    .values({
      tenantId: p.tenantId,
      form: 'personalPt',
      pkp: false,
      finalUntil: null,
      updatedAt: '0',
      updatedBy: p.ownerUserId,
    })
    .execute();
  for (const month of [10, 11]) {
    const at = Date.UTC(2026, month, 10, 2);
    const entryId = uuidv7(at);
    await line(storeA, 'cash', at, 10_000_000, 0, null, entryId);
    await line(storeA, 'service_revenue', at, 0, 10_000_000, null, entryId);
  }
  const pay = async (taxMonth: string, at: number) =>
    h.idb.db
      .insertInto('moneyOwnerEntries')
      .values({
        id: uuidv7(at),
        tenantId: p.tenantId,
        storeId: storeA,
        kind: 'tax_paid',
        account: 'owner_capital',
        amount: '50000',
        taxMonth,
        createdBy: p.ownerUserId,
        createdAt: String(at),
      })
      .execute();
  const listed = async (day: string) =>
    (
      await report(p.ownerUserId, { report: 'tax', from: `${day.slice(0, 7)}-01`, to: day })
    ).body.tax!.payments.map((one) => [one.month, one.paid !== null]);
  await pay('2026-11', Date.UTC(2026, 11, 12, 2));
  h.clock.set(Date.UTC(2027, 0, 20, 1));
  expect(await listed('2027-01-20')).toEqual([['2026-12', false]]);
  h.clock.set(Date.UTC(2027, 1, 3, 1));
  expect(await listed('2027-02-03')).toEqual([['2026-12', false]]);
  // Paid, it is done: last year's list keeps it.
  await pay('2026-12', Date.UTC(2027, 1, 3, 2));
  expect(await listed('2027-02-03')).toEqual([]);
  expect(await listed('2026-12-31')).toEqual([
    ['2026-11', true],
    ['2026-12', true],
  ]);
});

test('Pajak counts omzet before discounts, and nothing that was returned, cancelled or given back', async () => {
  h.clock.set(Date.UTC(2026, 0, 1, 1));
  const { p, storeA, line, report } = await setup();
  h.clock.set(Date.UTC(2026, 2, 3, 1));
  await h.idb.db
    .insertInto('taxSettings')
    .values({
      tenantId: p.tenantId,
      form: 'personalPt',
      pkp: false,
      finalUntil: null,
      updatedAt: '0',
      updatedBy: p.ownerUserId,
    })
    .execute();
  const scope = { tenantId: p.tenantId, storeId: storeA };
  const day = (month: number, date: number) => Date.UTC(2026, month - 1, date, 2);
  let n = 100;
  /** A money record on a document with its two lines: the debit and the credit account. */
  const entry = async (
    kind: string,
    document: { kind: string; id: string },
    at: number,
    amount: number,
    [debit, credit]: readonly [string, string],
  ) => {
    const id = uuidv7(at + (n += 1));
    await h.idb.db
      .insertInto('moneyEntries')
      .values({
        ...scope,
        id,
        kind,
        documentKind: document.kind,
        documentId: document.id,
        account: kind === 'charge_recorded' ? credit : null,
        amount: String(amount),
        createdAt: String(at),
        createdBy: p.ownerUserId,
      })
      .execute();
    await line(storeA, debit, at, amount, 0, document.id, id);
    await line(storeA, credit, at, 0, amount, document.id, id);
  };
  const SOLD = ['receivable', 'sales_revenue'] as const;
  const OFF_SALE = ['sales_revenue', 'receivable'] as const;
  const BILLED = ['receivable', 'service_revenue'] as const;
  const OFF_BILL = ['revenue_adjustment', 'receivable'] as const;
  const REFUND = ['receivable', 'cash'] as const;

  /** Four of one item at 25.000 with 10.000 off and a paket saving 10.000: 80.000 to pay. */
  const item = uuidv7(day(1, 1));
  const sale = async (at: number, cancelledAt?: number) => {
    const id = uuidv7(at + (n += 1));
    await h.idb.db
      .insertInto('salesSales')
      .values({
        ...scope,
        id,
        saleNumber: `J-${String(n)}`,
        customerId: null,
        categoryId: p.tenantId,
        total: '80000',
        discount: '10000',
        pieces: 4,
        soldBy: p.ownerUserId,
        soldAt: String(at),
        ...(cancelledAt === undefined
          ? {}
          : { cancelledBy: p.ownerUserId, cancelledAt: String(cancelledAt) }),
      })
      .execute();
    await h.idb.db
      .insertInto('salesSaleLines')
      .values({
        ...scope,
        saleId: id,
        position: 0,
        itemId: item,
        name: '',
        qty: 4,
        unitPrice: '25000',
      })
      .execute();
    await h.idb.db
      .insertInto('salesSalePakets')
      .values({
        ...scope,
        saleId: id,
        position: 0,
        paketId: uuidv7(at),
        name: 'Paket',
        count: 2,
        saving: '5000',
      })
      .execute();
    const document = { kind: 'sales.sale', id };
    await entry('charge_recorded', document, at, 80_000, SOLD);
    return document;
  };
  const ticket = async (at: number, outcome: 'repaired' | 'cancelled', discount: number) => {
    const id = uuidv7(at + (n += 1));
    await h.idb.db
      .insertInto('repairTickets')
      .values({
        ...scope,
        id,
        ticketNumber: `K-${String(n)}`,
        customerId: uuidv7(at),
        deviceBrand: 'Samsung',
        deviceModel: 'A55',
        deviceColor: '',
        complaint: 'LCD',
        intakeNotes: '',
        checklistJson: '[]',
        peripheralsJson: '[]',
        location: 'returned',
        outcome,
        quoteTotal: String(300_000 - discount),
        createdAt: String(at),
        createdBy: p.ownerUserId,
        updatedAt: String(at),
      })
      .execute();
    for (const [kind, amount, status] of [
      ['labour', 300_000, 'intake'],
      ['discount', -discount, 'applied'],
      ['discount', -7_000, 'declined'],
    ] as const) {
      await h.idb.db
        .insertInto('repairQuoteLines')
        .values({
          ...scope,
          id: uuidv7(at + (n += 1)),
          ticketId: id,
          kind,
          description: '',
          amount: String(amount),
          status,
          createdBy: p.ownerUserId,
          createdAt: String(at),
        })
        .execute();
    }
    return { kind: 'repair.ticket', id };
  };
  const omzet = async () => {
    const { body } = await report(p.ownerUserId, {
      report: 'tax',
      from: '2026-01-01',
      to: '2026-02-28',
    });
    return body.tables[0]!.rows.map((row) => row.values[0]);
  };

  // January: a sale of 100.000 before what was taken off it, and a servisan of 300.000.
  const sold = await sale(day(1, 10));
  const repaired = await ticket(day(1, 11), 'repaired', 40_000);
  await entry('charge_recorded', repaired, day(1, 11), 260_000, BILLED);
  expect(await omzet()).toEqual([400_000, 0]);

  // One of the four comes back in February: 25.000 less omzet, though 20.000 of it was charged.
  const back = uuidv7(day(2, 2));
  await h.idb.db
    .insertInto('salesReturns')
    .values({
      ...scope,
      id: back,
      saleId: sold.id,
      amount: '20000',
      reason: 'Salah tipe',
      returnedBy: p.ownerUserId,
      returnedAt: String(day(2, 2)),
    })
    .execute();
  await h.idb.db
    .insertInto('salesReturnLines')
    .values({ ...scope, returnId: back, saleId: sold.id, itemId: item, qty: 1, damaged: 0 })
    .execute();
  await entry('charge_reduced', sold, day(2, 2), 20_000, OFF_SALE);
  expect(await omzet()).toEqual([400_000, -25_000]);

  // Taken off a bill later is a discount too; money given back with it is not.
  await entry('charge_reduced', repaired, day(2, 3), 15_000, OFF_BILL);
  await entry('charge_reduced', sold, day(2, 4), 5_000, OFF_SALE);
  expect(await omzet()).toEqual([400_000, -25_000]);
  await entry('charge_reduced', repaired, day(2, 5), 30_000, OFF_BILL);
  await entry('refund_paid', repaired, day(2, 5), 30_000, REFUND);
  expect(await omzet()).toEqual([400_000, -55_000]);

  // A sale cancelled the month after is omzet of neither month in the end, and a cancelled
  // servisan counts its fee only.
  const cancelled = await sale(day(1, 20), day(2, 6));
  await entry('charge_reduced', cancelled, day(2, 6), 80_000, OFF_SALE);
  expect(await omzet()).toEqual([500_000, -155_000]);
  const stopped = await ticket(day(2, 7), 'cancelled', 40_000);
  await entry('charge_recorded', stopped, day(2, 7), 50_000, ['receivable', 'cancel_fee_revenue']);
  await entry('charge_reduced', stopped, day(2, 8), 20_000, OFF_BILL);
  expect(await omzet()).toEqual([500_000, -125_000]);
});

/** The op that made (or with `voided` cancelled) a record, as the server took it at `receivedAt`. */
let opSeq = 0;
async function took(
  at: { tenantId: string; storeId: string; deviceId: string; userId: string },
  entityId: string,
  receivedAt: number,
  type = 'money.cash_moved',
): Promise<void> {
  opSeq += 1;
  await h.idb.db
    .insertInto('operations')
    .values({
      id: uuidv7(receivedAt + opSeq),
      ...at,
      seq: BigInt(opSeq),
      type,
      entityType: 'money_entry',
      entityId,
      schemaVersion: 1,
      payload: '{}',
      timestampMs: BigInt(receivedAt),
      source: 'ui',
      previousHash: '0'.repeat(64),
      hash: String(opSeq).padStart(64, '0'),
      signature: 'sig',
      signedCoreJcs: '{}',
      serverSeq: BigInt(10_000 + opSeq),
      receivedAt: BigInt(receivedAt),
    })
    .execute();
}

test('a closed month opens what it closed with, and Koreksi bulan lalu what came after', async () => {
  h.clock.set(Date.UTC(2026, 9, 1, 1));
  const { p, storeA, manager, line, report } = await setup();
  const device = await seedDevice(h, { tenantId: p.tenantId, storeId: storeA });
  const maker = {
    tenantId: p.tenantId,
    storeId: storeA,
    deviceId: device.deviceId,
    userId: p.ownerUserId,
  };
  const october = { report: 'profit', from: '2026-10-01', to: '2026-10-31', storeId: storeA };
  const november = { report: 'profit', from: '2026-11-01', to: '2026-11-30', storeId: storeA };
  const december = { report: 'profit', from: '2026-12-01', to: '2026-12-31', storeId: storeA };
  /** Income of `amount` dated `at`, or a cost below nothing, taken by the server at `received`. */
  const booked = async (at: number, amount: number, received: number) => {
    const entryId = uuidv7(at + 7 + Math.floor(Math.random() * 1000));
    const account = amount > 0 ? 'service_revenue' : 'expense';
    await line(storeA, account, at, Math.max(0, -amount), Math.max(0, amount), null, entryId);
    await took(maker, entryId, received);
    return entryId;
  };
  const close = async (month: string) => {
    const res = await h.app.request('http://srv.test/v1/ai/reports/month', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${device.token}`,
        ...(await asPerson(h, device.token, p.ownerUserId, { decides: true })),
      },
      body: JSON.stringify({ month, action: 'close' }),
    });
    expect(res.status).toBe(200);
  };
  const opened = async (asked: Record<string, unknown>, row: string) => {
    const open = { table: 'profit', column: 'amount', row };
    const res = await report(p.ownerUserId, { ...asked, open });
    expect(res.status).toBe(200);
    return res.body.tables[0]!;
  };
  const read = async (asked: Record<string, unknown>) =>
    (await report(p.ownerUserId, asked)).body.tables[0]!;
  /** Every row's records, and the total's, come to the figure they open from. */
  const adds = async (asked: Record<string, unknown>) => {
    const table = await read(asked);
    for (const { key, values } of [...table.rows, { ...table.total!, key: '' }]) {
      const records = await opened(asked, key);
      expect([key, records.rows.reduce((sum, row) => sum + (row.values[1] ?? 0), 0)]).toEqual([
        key,
        values[0],
      ]);
    }
    return table;
  };

  /** A Manajer who reads buy prices as well, but not Gaji. */
  const grantCosts = async () => {
    const roleId = await roleIdOf(h, p.tenantId, 'manager');
    await h.idb.db
      .insertInto('rolePermissions')
      .values({ tenantId: p.tenantId, roleId, permissionId: 'inventory.read_cost' })
      .execute();
    return manager;
  };

  const sale = await booked(OCT15, 300_000, OCT15);
  const cost = await booked(OCT15 + HOUR, -40_000, OCT15 + HOUR);
  await booked(NOV15, 500_000, NOV15);
  const closedOct = Date.UTC(2026, 11, 3, 1);
  h.clock.set(closedOct);
  await close('2026-10');

  // After the close: an October bill arrives, and October's cost is cancelled, dated with it.
  const late = await booked(OCT15 + 2 * HOUR, 50_000, closedOct + HOUR);
  await h.idb.db
    .insertInto('moneyLines')
    .values({
      id: `${cost}:void:0`,
      tenantId: p.tenantId,
      storeId: storeA,
      entryId: cost,
      account: 'expense',
      at: String(OCT15 + HOUR),
      debit: '0',
      credit: '40000',
    })
    .execute();
  await took(maker, cost, closedOct + 2 * HOUR, 'money.entry_voided');

  expect((await adds(october)).total!.values).toEqual([260_000]);
  expect((await opened(october, '')).rows.map((row) => row.key).sort()).toEqual(
    [sale, cost].sort(),
  );
  const nov = await adds(november);
  expect(nov.rows.find((row) => row.key === 'correction')!.values).toEqual([90_000]);
  expect((await opened(november, 'correction')).rows.map((row) => row.values[1])).toEqual([
    50_000, 40_000,
  ]);
  // November beside October as October closed, not as its records say now.
  expect(nov.total!.before).toEqual([260_000]);
  expect(nov.rows.map((row) => [row.key, row.before[0]])).toEqual([
    ['revenue', 300_000],
    ['costs', -40_000],
    ['correction', 0],
  ]);

  // Pay of October that arrives late, too: someone who reads buy prices but not Gaji sees it in
  // Biaya toko, never as what is missing from Koreksi bulan lalu's records.
  const payEntry = uuidv7(OCT15 + 9);
  await line(storeA, 'salaries', OCT15, 25_000, 0, null, payEntry);
  await took(maker, payEntry, closedOct + 3 * HOUR);
  const store = await grantCosts();
  const theirs = (await report(store, november)).body.tables[0]!;
  expect(theirs.rows.map((row) => [row.key, row.values[0]])).toEqual([
    ['revenue', 500_000],
    ['costs', -25_000],
    ['correction', 90_000],
  ]);
  expect(theirs.total!.values).toEqual([565_000]);
  for (const row of ['correction', '']) {
    const res = await report(store, {
      ...november,
      open: { table: 'profit', column: 'amount', row },
    });
    const records = res.body.tables[0]!.rows;
    expect(records.map((one) => one.term)).not.toContain('record.sinceClose');
    if (row === 'correction') expect(records.map((one) => one.values[1])).toEqual([50_000, 40_000]);
  }
  await h.idb.db.deleteFrom('moneyLines').where('entryId', '=', payEntry).execute();

  // November closes with that correction; a second late October bill is December's to correct.
  h.clock.set(Date.UTC(2026, 11, 10, 1));
  await close('2026-11');
  await booked(OCT15 + 3 * HOUR, 7_000, Date.UTC(2026, 11, 10, 3));
  await adds(october);
  expect((await adds(november)).total!.values).toEqual([590_000]);
  expect((await opened(november, 'correction')).rows.map((row) => row.key)).toContain(
    `late:${late}`,
  );
  expect((await adds(december)).total!.before).toEqual([590_000]);
  expect((await opened(december, 'correction')).rows.map((row) => row.values[1])).toEqual([7_000]);

  // A closed month's record changed with no op to tell when: said on a line of its own.
  await line(storeA, 'service_revenue', OCT15, 0, 1_000);
  await adds(october);
  const rest = await opened(october, 'revenue');
  expect(rest.rows[0]).toMatchObject({ term: 'record.sinceClose', values: [null, -1_000] });
});

test('Neraca and Arus kas stand beside the closed month as it closed', async () => {
  h.clock.set(Date.UTC(2026, 9, 1, 1));
  const { p, storeA, line, report } = await setup();
  const device = await seedDevice(h, { tenantId: p.tenantId, storeId: storeA });
  const sold = async (at: number, amount: number) => {
    const entryId = uuidv7(at + 7);
    await line(storeA, 'cash', at, amount, 0, null, entryId);
    await line(storeA, 'service_revenue', at, 0, amount, null, entryId);
  };
  await sold(OCT15, 300_000);
  h.clock.set(Date.UTC(2026, 11, 3, 1));
  const res = await h.app.request('http://srv.test/v1/ai/reports/month', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${device.token}`,
      ...(await asPerson(h, device.token, p.ownerUserId, { decides: true })),
    },
    body: JSON.stringify({ month: '2026-10', action: 'close' }),
  });
  expect(res.status).toBe(200);
  await sold(OCT15 + HOUR, 50_000);
  const asked = { from: '2026-11-01', to: '2026-11-30', storeId: storeA };
  const flows = (await report(p.ownerUserId, { report: 'cashflow', ...asked })).body.tables[0]!;
  expect(flows.total!.before).toEqual([300_000]);
  expect(flows.rows.find((row) => row.term === 'flow.customers')!.before).toEqual([300_000]);
  const assets = (await report(p.ownerUserId, { report: 'balance', ...asked })).body.tables[0]!;
  expect(assets.total!.before).toEqual([300_000]);
  // A closed month's lines open what they closed with, and what was left what it comes to.
  for (const days of [asked, { ...asked, from: '2026-10-01', to: '2026-10-31' }]) {
    await expectFlowsOpen((body) => report(p.ownerUserId, body), { report: 'cashflow', ...days });
  }
});

test('a total stands beside everything the period before counted, gone from this one or not', async () => {
  const { p, storeA, manager, report } = await setup();
  const reduced = async (at: number, by: string, amount: number) =>
    h.idb.db
      .insertInto('moneyEntries')
      .values({
        id: uuidv7(at + Math.floor(Math.random() * 1000)),
        tenantId: p.tenantId,
        storeId: storeA,
        kind: 'charge_reduced',
        amount: String(amount),
        createdAt: String(at),
        createdBy: by,
      })
      .execute();
  const gone = await seedUser(h, {
    tenantId: p.tenantId,
    name: 'Pergi',
    storeIds: [storeA],
    roleKeys: ['manager'],
  });
  await reduced(OCT15, gone, 70_000);
  await reduced(OCT15, p.ownerUserId, 5_000);
  await reduced(NOV15, p.ownerUserId, 20_000);
  await reduced(NOV15, manager, 1_000);
  const asked = { report: 'staff', from: '2026-11-01', to: '2026-11-30' };
  const [staff] = (await report(p.ownerUserId, asked)).body.tables;
  expect(staff!.rows.map((row) => row.label)).toEqual(['M', 'O']);
  expect(staff!.total!.values[1]).toBe(21_000);
  expect(staff!.total!.before[1]).toBe(75_000);
});

test('Kontrol staf counts sales sold below price, cancelled or returned, and not what nobody could repair', async () => {
  const { p, storeA, manager, report } = await setup();
  const sale = async (over: Record<string, unknown>) => {
    const id = uuidv7(NOV15 + Math.floor(Math.random() * 1000));
    await h.idb.db
      .insertInto('salesSales')
      .values({
        id,
        tenantId: p.tenantId,
        storeId: storeA,
        saleNumber: `J-${id.slice(-4)}`,
        customerId: null,
        categoryId: uuidv7(NOV15),
        total: '80000',
        pieces: 1,
        soldBy: manager,
        soldAt: String(NOV15),
        ...over,
      })
      .execute();
    return id;
  };
  const cut = await sale({ discount: '20000', discountReason: 'Langganan' });
  // Cancelled by the owner: its discount gave nothing away.
  const undone = await sale({
    discount: '5000',
    discountReason: 'Lecet',
    cancelledBy: p.ownerUserId,
    cancelledAt: String(NOV15 + HOUR),
    cancelReason: 'Salah barang',
  });
  await h.idb.db
    .insertInto('salesReturns')
    .values({
      id: uuidv7(NOV15 + 5000),
      tenantId: p.tenantId,
      storeId: storeA,
      saleId: cut,
      amount: '30000',
      reason: 'Rusak',
      returnedBy: manager,
      returnedAt: String(NOV15 + 2 * HOUR),
    })
    .execute();
  const taken = async (number: string, unrepairableReason: string | null) =>
    h.idb.db
      .insertInto('repairTickets')
      .values({
        id: uuidv7(NOV15 + Math.floor(Math.random() * 1000)),
        tenantId: p.tenantId,
        storeId: storeA,
        ticketNumber: number,
        customerId: uuidv7(NOV15),
        deviceBrand: 'Oppo',
        deviceModel: 'A5s',
        deviceColor: 'Hitam',
        complaint: 'Mati',
        intakeNotes: '',
        checklistJson: '[]',
        peripheralsJson: '[]',
        location: 'in_store',
        outcome: 'in_progress',
        quoteTotal: '0',
        createdAt: String(NOV15),
        createdBy: manager,
        updatedAt: String(NOV15),
        cancelledAt: String(NOV15),
        cancelledBy: manager,
        unrepairableReason,
      })
      .execute();
  await taken('K-1', null);
  await taken('K-2', 'IC mati');

  const asked = { report: 'staff', from: '2026-11-01', to: '2026-11-30' };
  const [staff] = (await report(p.ownerUserId, asked)).body.tables;
  const of = (key: string) => {
    const row = staff!.rows.find((one) => one.key === key)!;
    return Object.fromEntries(staff!.columns.slice(1).map((one, i) => [one.id, row.values[i]]));
  };
  expect(of(manager)).toMatchObject({
    discounts: 20_000,
    salesCancelled: 0,
    salesReturned: 1,
    cancelled: 1,
  });
  expect(of(p.ownerUserId)).toMatchObject({ discounts: 0, salesCancelled: 1, salesReturned: 0 });

  const opened = async (column: string, row: string) =>
    (
      await report(p.ownerUserId, { ...asked, open: { table: 'staff', column, row } })
    ).body.tables[0]!.rows.map((one) => [one.label, one.detail, one.values[1]]);
  expect(await opened('discounts', manager)).toEqual([
    [`J-${cut.slice(-4)}`, expect.stringContaining('Langganan'), 20_000],
  ]);
  expect(await opened('salesCancelled', p.ownerUserId)).toEqual([
    [`J-${undone.slice(-4)}`, expect.stringContaining('Salah barang'), 80_000],
  ]);
  expect(await opened('salesReturned', manager)).toEqual([
    [`J-${cut.slice(-4)}`, expect.stringContaining('Rusak'), 30_000],
  ]);
  const cancelled = await report(p.ownerUserId, {
    ...asked,
    open: { table: 'staff', column: 'cancelled', row: manager },
  });
  expect(cancelled.body.tables[0]!.rows.map((row) => row.label)).toEqual(['K-1']);
});

test('pay opened from Laba rugi names whom it paid and what for, to those who read pay only', async () => {
  const { p, storeA, manager, line, report } = await setup();
  const andi = await seedUser(h, {
    tenantId: p.tenantId,
    name: 'Andi',
    storeIds: [storeA],
    roleKeys: ['technician'],
  });
  const own = { tenantId: p.tenantId, storeId: storeA };
  const paidOut = async (at: number, amount: number) => {
    const id = uuidv7(at);
    await h.idb.db
      .insertInto('moneyEntries')
      .values({
        id,
        ...own,
        kind: 'salary_paid',
        amount: String(amount),
        createdAt: String(at),
        createdBy: p.ownerUserId,
      })
      .execute();
    await line(storeA, 'salaries', at, amount, 0, null, id);
    return id;
  };
  const by = (at: number) => ({ createdAt: String(at), createdBy: p.ownerUserId });
  await h.idb.db
    .insertInto('payPayouts')
    .values({
      id: await paidOut(NOV15, 2_300_000),
      ...own,
      userId: andi,
      month: '2026-11',
      salary: '2000000',
      commission: '300000',
      deduction: '0',
      paid: '2300000',
      account: 'cash',
      ...by(NOV15),
    })
    .execute();
  for (const [kind, at] of [
    ['bonus', NOV15 + HOUR],
    ['thr', NOV15 + 2 * HOUR],
  ] as const) {
    await h.idb.db
      .insertInto('payExtras')
      .values({
        id: await paidOut(at, 500_000),
        ...own,
        userId: andi,
        kind,
        amount: '500000',
        account: 'cash',
        ...by(at),
      })
      .execute();
  }
  const asked = {
    report: 'profit',
    from: '2026-11-01',
    to: '2026-11-30',
    storeId: storeA,
    open: { table: 'profit', column: 'amount', row: 'salaries' },
  };
  const rows = (await report(p.ownerUserId, asked)).body.tables[0]!.rows;
  expect(rows.map((row) => [row.term, row.detail, row.values[1]])).toEqual([
    ['record.thr', 'Andi', -500_000],
    ['record.bonus', 'Andi', -500_000],
    ['record.salaryCommission', 'Andi', -2_300_000],
  ]);
  const theirs = await report(manager, asked);
  expect(theirs.status).toBe(403);
  expect(JSON.stringify(theirs.body)).not.toContain('Andi');
});

test('a repair one store bills another is not omzet twice', async () => {
  h.clock.set(Date.UTC(2026, 10, 1, 1));
  const { p, storeA, storeB, line, report } = await setup();
  h.clock.set(Date.UTC(2026, 10, 20, 1));
  const [ticket, taken] = [uuidv7(NOV15), uuidv7(NOV15 + 1)];
  await h.idb.db
    .insertInto('repairStoreJobs')
    .values({
      id: uuidv7(NOV15 + 2),
      tenantId: p.tenantId,
      storeId: storeA,
      toStoreId: storeB,
      ticketId: ticket,
      takenTicketId: taken,
    })
    .execute();
  // The customer pays Sorong Kota 500.000; Sentani bills Sorong Kota 200.000 for the work.
  await line(storeA, 'service_revenue', NOV15, 0, 500_000, ticket);
  await line(storeB, 'service_revenue', NOV15, 0, 200_000, taken);
  const device = await seedDevice(h, { tenantId: p.tenantId, storeId: storeA });
  const set = await h.app.request('http://srv.test/v1/ai/reports/tax', {
    method: 'PUT',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${device.token}`,
      ...(await asPerson(h, device.token, p.ownerUserId, { decides: true })),
    },
    body: JSON.stringify({ settings: { form: 'personalPt', pkp: false } }),
  });
  expect(set.status).toBe(200);
  const tax = await report(p.ownerUserId, { report: 'tax', from: '2026-11-01', to: '2026-11-30' });
  expect(tax.body.tables[0]!.total!.values).toEqual([500_000, 500_000, 2_500]);
});

test('money a store paid its own Gudang is Ambilan pemilik once both are read together', async () => {
  h.clock.set(Date.UTC(2026, 11, 5));
  const { p, storeA, line, report } = await setup();
  const gudang = uuidv7(OCT15 + 7);
  await h.idb.db
    .insertInto('stores')
    .values({
      id: gudang,
      tenantId: p.tenantId,
      name: 'Gudang Jayapura',
      kind: 'warehouse_only',
      createdAt: String(OCT15),
    })
    .execute();
  const paid = uuidv7(NOV15 + 3);
  await line(storeA, 'cash', NOV15, 1_000_000);
  await line(storeA, 'service_revenue', NOV15, 0, 1_000_000);
  await line(storeA, 'cash', NOV15, 0, 400_000, null, paid);
  await line(storeA, 'gudang_payable', NOV15, 400_000, 0, null, paid);
  await h.idb.db
    .insertInto('purchasingGudangPayments')
    .values({
      id: paid,
      tenantId: p.tenantId,
      storeId: storeA,
      gudangId: gudang,
      amount: '400000',
      source: 'cash',
      createdBy: p.ownerUserId,
      createdAt: String(NOV15),
      voidedAt: null,
      voidedBy: null,
    })
    .execute();
  const asked = { report: 'cashflow', from: '2026-11-01', to: '2026-11-30' };
  const flows = async (body: Record<string, unknown>) =>
    Object.fromEntries(
      (await report(p.ownerUserId, body)).body.tables[0]!.rows.map((row) => [
        row.term,
        row.values[0],
      ]),
    );
  const all = await flows(asked);
  expect(all['flow.ownerOut']).toBe(-400_000);
  expect(all['flow.gudang'] ?? 0).toBe(0);
  expect((await flows({ ...asked, storeId: storeA }))['flow.gudang']).toBe(-400_000);
  await expectFlowsOpen((body) => report(p.ownerUserId, body), asked);
  await expectFlowsOpen((body) => report(p.ownerUserId, body), { ...asked, storeId: storeA });
});

test('cash that never reached the owner is a kasbon or a cost in Arus kas, not Ambilan pemilik', async () => {
  h.clock.set(Date.UTC(2026, 11, 5));
  const { p, storeA, line, report } = await setup();
  const entry = async (at: number, debit: string, credit: string, amount: number) => {
    const id = uuidv7(at);
    await line(storeA, debit, at, amount, 0, null, id);
    await line(storeA, credit, at, 0, amount, null, id);
  };
  await entry(NOV15, 'cash', 'service_revenue', 1_000_000);
  // Setor ke pemilik three times: one reached them, one became a kasbon, one was written off.
  await entry(NOV15 + 1, 'owner_draw', 'cash', 300_000);
  await entry(NOV15 + 2, 'owner_draw', 'cash', 150_000);
  await entry(NOV15 + 3, 'owner_draw', 'cash', 50_000);
  await entry(NOV15 + 4, 'staff_advances', 'owner_draw', 150_000);
  await entry(NOV15 + 5, 'expense', 'owner_draw', 50_000);
  const { body } = await report(p.ownerUserId, {
    report: 'cashflow',
    from: '2026-11-01',
    to: '2026-11-30',
  });
  const flows = Object.fromEntries(body.tables[0]!.rows.map((row) => [row.term, row.values[0]]));
  expect(flows).toEqual({
    'flow.opening': 0,
    'flow.customers': 1_000_000,
    'flow.ownerOut': -300_000,
    'flow.costs': -50_000,
    'flow.advances': -150_000,
  });
  expect(body.tables[0]!.total!.values).toEqual([500_000]);

  // Settled a month later, November stays as it was read and December puts it right.
  await entry(Date.UTC(2026, 11, 3), 'staff_advances', 'owner_draw', 300_000);
  const december = await report(p.ownerUserId, {
    report: 'cashflow',
    from: '2026-12-01',
    to: '2026-12-31',
  });
  const [later] = december.body.tables;
  const amountOf = (term: string) => later!.rows.find((row) => row.term === term)!;
  expect(amountOf('flow.ownerOut').values).toEqual([300_000]);
  expect(amountOf('flow.ownerOut').before).toEqual([-300_000]);
  expect(amountOf('flow.advances').values).toEqual([-300_000]);
  expect(later!.total!.values).toEqual([500_000]);
  for (const month of ['2026-11-01', '2026-12-01']) {
    await expectFlowsOpen((body) => report(p.ownerUserId, body), {
      report: 'cashflow',
      from: month,
      to: month.replace(/01$/, '30'),
    });
  }
});

test('Kartu stok starts a part at its first count, and depreciation is dated in its own month', async () => {
  h.clock.set(Date.UTC(2026, 11, 5));
  const { p, storeA, report } = await setup();
  await stockedPart(p.tenantId, storeA, p.ownerUserId, 'LCD Vivo Y12');
  await h.idb.db
    .insertInto('moneyOwnerEntries')
    .values({
      id: uuidv7(OCT15),
      tenantId: p.tenantId,
      storeId: storeA,
      kind: 'equipment_bought',
      account: 'cash',
      amount: '1200000',
      name: 'Solder',
      lifeMonths: 12,
      createdBy: p.ownerUserId,
      createdAt: String(OCT15),
    })
    .execute();
  const october = { from: '2026-10-01', to: '2026-10-31', storeId: storeA };
  const stock = (await report(p.ownerUserId, { report: 'stock', ...october })).body.tables;
  const card = stock.find((table) => table.id === 'stockCard')!;
  expect(card.rows.map((row) => row.values)).toEqual([[10, 0, 0, 0, 10]]);

  const worn = await report(p.ownerUserId, {
    report: 'profit',
    from: '2026-11-01',
    to: '2026-11-30',
    storeId: storeA,
    open: { table: 'profit', column: 'amount', row: 'depreciation' },
  });
  const [record] = worn.body.tables[0]!.rows;
  expect(record!.values).toEqual([Date.UTC(2026, 10, 30, 15) - 1, expect.any(Number)]);
});

test('Untung rugi lists store costs by category beside the month before, adding up to Biaya toko', async () => {
  const { p, storeA, line, report } = await setup();
  const costOf = async (
    at: number,
    amount: number,
    category: string | null,
    account = 'expense',
  ) => {
    const id = uuidv7(at + amount);
    await h.idb.db
      .insertInto('moneyEntries')
      .values({
        id,
        tenantId: p.tenantId,
        storeId: storeA,
        kind: account === 'expense' ? 'cash_moved' : 'salary_paid',
        subKind: account === 'expense' ? 'expense' : null,
        amount: String(amount),
        category,
        reason: 'Nota',
        createdAt: String(at),
        createdBy: p.ownerUserId,
      })
      .execute();
    await line(storeA, account, at, amount, 0, null, id);
    await line(storeA, 'cash', at, 0, amount, null, id);
  };
  await costOf(OCT15, 900_000, 'rent');
  await costOf(NOV15, 1_000_000, 'rent');
  await costOf(NOV15 + HOUR, 250_000, 'utilities');
  await costOf(NOV15 + 2 * HOUR, 40_000, null);
  await costOf(NOV15 + 3 * HOUR, 2_000_000, null, 'salaries');
  const november = { from: '2026-11-01', to: '2026-11-30', storeId: storeA };
  const costsOf = async (userId: string) => {
    const { tables } = (await report(userId, { report: 'profit', ...november })).body;
    const costs = tables.find((table) => table.id === 'costs')!;
    return {
      line: tables[0]!.rows.find((row) => row.term === 'line.costs')!.values[0],
      total: costs.total!.values[0],
      rows: costs.rows.map((row) => [row.key, row.term ?? null, row.values[0], row.before[0]]),
    };
  };
  expect(await costsOf(p.ownerUserId)).toEqual({
    line: -1_290_000,
    total: -1_290_000,
    rows: [
      ['rent', null, -1_000_000, -900_000],
      ['utilities', null, -250_000, 0],
      ['none', 'cost.other', -40_000, 0],
    ],
  });
  // A category opens its own records.
  const opened = await report(p.ownerUserId, {
    report: 'profit',
    ...november,
    open: { table: 'costs', column: 'amount', row: 'utilities' },
  });
  expect(opened.body.tables[0]!.rows.map((row) => row.values[1])).toEqual([-250_000]);
  // Someone who reads profit but not pay finds pay in the last row, never apart.
  const reader = await seedUser(h, {
    tenantId: p.tenantId,
    name: 'R',
    storeIds: [storeA],
    roleKeys: ['manager'],
  });
  await h.idb.db
    .insertInto('rolePermissions')
    .values({
      tenantId: p.tenantId,
      roleId: await roleIdOf(h, p.tenantId, 'manager'),
      permissionId: 'inventory.read_cost',
    } as never)
    .onConflict((oc) => oc.doNothing())
    .execute();
  const theirs = await costsOf(reader);
  expect(theirs).toEqual({
    line: -3_290_000,
    total: -3_290_000,
    rows: [
      ['rent', null, -1_000_000, -900_000],
      ['utilities', null, -250_000, 0],
      ['none', 'cost.otherAndPay', -2_040_000, 0],
    ],
  });
  // Opened, it says pay is in there, never how much or whose.
  const lists = await report(reader, {
    report: 'profit',
    ...november,
    open: { table: 'costs', column: 'amount', row: 'none' },
  });
  expect(lists.body.tables[0]!.rows.map((row) => [row.key === 'pay', row.values[1]])).toEqual([
    [true, null],
    [false, -40_000],
  ]);
  // Arus kas says the same: pay left the drawer inside Biaya toko, and its own line is refused.
  const flow = (userId: string, row: string) =>
    report(userId, {
      report: 'cashflow',
      ...november,
      open: { table: 'cashflow', column: 'amount', row },
    });
  const flows = (await report(reader, { report: 'cashflow', ...november })).body.tables[0]!;
  expect(flows.rows.find((row) => row.key === 'flow.costs')!.values).toEqual([-3_290_000]);
  expect(
    (await flow(reader, 'flow.costs')).body.tables[0]!.rows.map((row) => row.values[1]),
  ).toEqual([null, -40_000, -250_000, -1_000_000]);
  expect((await flow(reader, 'flow.salaries')).status).toBe(403);
  expect(
    (await flow(p.ownerUserId, 'flow.salaries')).body.tables[0]!.rows.map((row) => row.values[1]),
  ).toEqual([-2_000_000]);
});

test('Untung per bulan sets each month as Laba rugi shows it, late records in the first open one', async () => {
  h.clock.set(Date.UTC(2026, 9, 1, 1));
  const { p, storeA, line, report } = await setup();
  const sold = async (at: number, amount: number) => {
    const entryId = uuidv7(at + amount);
    await line(storeA, 'cash', at, amount, 0, null, entryId);
    await line(storeA, 'service_revenue', at, 0, amount, null, entryId);
  };
  await sold(OCT15, 300_000);
  await sold(NOV15, 500_000);
  h.clock.set(Date.UTC(2026, 11, 3, 1));
  const device = await seedDevice(h, { tenantId: p.tenantId, storeId: storeA });
  const closed = await h.app.request('http://srv.test/v1/ai/reports/month', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${device.token}`,
      ...(await asPerson(h, device.token, p.ownerUserId, { decides: true })),
    },
    body: JSON.stringify({ month: '2026-10', action: 'close' }),
  });
  expect(closed.status).toBe(200);
  await sold(OCT15 + HOUR, 50_000);
  const { tables } = (
    await report(p.ownerUserId, { report: 'months', from: '2026-01-01', to: '2026-12-03' })
  ).body;
  expect(tables).toHaveLength(1);
  // From the business's first month on, then the year.
  expect(tables[0]!.columns.map((column) => column.month ?? column.id)).toEqual([
    'line',
    '2026-10',
    '2026-11',
    '2026-12',
    'amount',
  ]);
  expect(tables[0]!.rows.map((row) => [row.term, ...row.values])).toEqual([
    ['line.revenue', 300_000, 500_000, 0, 800_000],
    ['line.correction', 0, 50_000, 0, 50_000],
  ]);
  expect(tables[0]!.total!.values).toEqual([300_000, 550_000, 0, 850_000]);
});

test('the jurnal enters each record with its two sides, by day over a year, for whoever reads pay', async () => {
  h.clock.set(Date.UTC(2026, 11, 3, 1));
  const { p, storeA, manager, line, report } = await setup();
  const bankId = uuidv7(OCT15 + 77);
  await h.idb.db
    .insertInto('moneyAccounts')
    .values({
      id: bankId,
      tenantId: p.tenantId,
      kind: 'transfer',
      name: 'BCA Toko',
      active: 1,
      createdAt: String(OCT15),
      updatedAt: String(OCT15),
      updatedBy: p.ownerUserId,
    })
    .execute();
  const bank = `account:${bankId}`;
  const entry = async (
    at: number,
    values: { kind: string; amount: number; [column: string]: unknown },
    debit: string,
    credit: string,
  ): Promise<string> => {
    const id = uuidv7(at + values.amount);
    await h.idb.db
      .insertInto('moneyEntries')
      .values({
        id,
        tenantId: p.tenantId,
        storeId: storeA,
        createdAt: String(at),
        createdBy: p.ownerUserId,
        ...values,
        amount: String(values.amount),
      } as never)
      .execute();
    await line(storeA, debit, at, values.amount, 0, null, id);
    await line(storeA, credit, at, 0, values.amount, null, id);
    return id;
  };
  // October's sale is what November opens with; its income is the owner's by then.
  await entry(OCT15, { kind: 'charge_recorded', amount: 400_000 }, 'receivable', 'sales_revenue');
  await entry(OCT15, { kind: 'payment_received', amount: 400_000 }, 'cash', 'receivable');
  await entry(
    NOV15,
    { kind: 'cash_moved', subKind: 'expense', category: 'rent', reason: 'Ruko', amount: 90_000 },
    'expense',
    'cash',
  );
  await entry(
    NOV15 + 1,
    { kind: 'cash_moved', subKind: 'float', drawer: bank, amount: 70_000 },
    bank,
    'owner_capital',
  );
  // Two payments on one day, the first cancelled two days later.
  const wrong = await entry(
    NOV15 + 2,
    {
      kind: 'payment_received',
      documentLabel: 'K-0123',
      amount: 60_000,
      voidedAt: String(NOV15 + 2 * DAY),
      voidedBy: p.ownerUserId,
      voidReason: 'Salah',
    },
    'cash',
    'receivable',
  );
  await line(storeA, 'receivable', NOV15 + 2 * DAY, 60_000, 0, null, wrong);
  await line(storeA, 'cash', NOV15 + 2 * DAY, 0, 60_000, null, wrong);
  await entry(
    NOV15 + 3,
    { kind: 'payment_received', documentLabel: 'K-0124', amount: 50_000 },
    'cash',
    'receivable',
  );
  const read = async (from: string, to: string) => {
    const { journal } = (
      await report(p.ownerUserId, { report: 'accountant', from, to, journal: true })
    ).body;
    const names = journal!.accounts.map((account) => account.term ?? account.label);
    return {
      daily: journal!.daily,
      opening: Object.fromEntries(
        journal!.accounts.flatMap((account, at) =>
          account.opening === 0 ? [] : [[names[at], account.opening]],
        ),
      ),
      entries: journal!.entries.map(
        ({ day, kind, subKind, throughBank, reversed, about, lines }) => [
          day.slice(5),
          [kind, subKind, throughBank ? 'bank' : null, reversed ? 'reversed' : null]
            .filter(Boolean)
            .join(' '),
          about,
          ...lines.map(([at, amount]) => `${names[at]!} ${String(amount)}`),
        ],
      ),
    };
  };
  expect(await read('2026-11-01', '2026-11-30')).toStrictEqual({
    daily: false,
    opening: { 'acct.cash': 400_000, 'acct.opening': -400_000 },
    entries: [
      ['11-15', 'cash_moved expense', 'Sewa toko · Ruko', 'line.costs 90000', 'acct.cash -90000'],
      ['11-15', 'cash_moved float bank', null, 'BCA Toko 70000', 'acct.capital -70000'],
      ['11-15', 'payment_received', 'K-0123', 'acct.cash 60000', 'acct.customerNet -60000'],
      ['11-15', 'payment_received', 'K-0124', 'acct.cash 50000', 'acct.customerNet -50000'],
      [
        '11-17',
        'payment_received reversed',
        'K-0123',
        'acct.customerNet 60000',
        'acct.cash -60000',
      ],
    ],
  });
  const year = await read('2026-01-01', '2026-12-03');
  expect(year).toMatchObject({ daily: true, opening: {} });
  expect(year.entries.filter(([day]) => day === '11-15')).toStrictEqual([
    ['11-15', 'cash_moved expense', 'Sewa toko · Ruko', 'line.costs 90000', 'acct.cash -90000'],
    ['11-15', 'cash_moved float bank', null, 'BCA Toko 70000', 'acct.capital -70000'],
    ['11-15', 'payment_received', null, 'acct.cash 110000', 'acct.customerNet -110000'],
  ]);

  // It shows each payment of pay, so someone who reads the books but not pay is not given it.
  await h.idb.db
    .insertInto('rolePermissions')
    .values({
      tenantId: p.tenantId,
      roleId: await roleIdOf(h, p.tenantId, 'manager'),
      permissionId: 'inventory.read_cost',
    } as never)
    .onConflict((oc) => oc.doNothing())
    .execute();
  const november = { report: 'accountant', from: '2026-11-01', to: '2026-11-30' };
  const theirs = await report(manager, november);
  expect(theirs.body.tables).toHaveLength(1);
  expect(theirs.body.readsJournal).toBe(false);
  expect((await report(manager, { ...november, journal: true })).status).toBe(403);
});

test('an accountant reads every book of their stores, pay as one total and nothing behind a figure', async () => {
  const { p, storeA, storeB, manager, line, report } = await setup();
  const accountant = await seedUser(h, {
    tenantId: p.tenantId,
    name: 'Rut',
    storeIds: [storeA, storeB],
    roleKeys: ['accountant'],
  });
  const paid = async (at: number, amount: number, kind: string, debit: string, label: string) => {
    const id = uuidv7(at + amount);
    await h.idb.db
      .insertInto('moneyEntries')
      .values({
        id,
        tenantId: p.tenantId,
        storeId: storeA,
        kind,
        amount: String(amount),
        documentLabel: label,
        reason: label,
        createdAt: String(at),
        createdBy: p.ownerUserId,
      })
      .execute();
    await line(storeA, debit, at, amount, 0, null, id);
    await line(storeA, 'cash', at, 0, amount, null, id);
  };
  await paid(NOV15, 2_300_000, 'salary_paid', 'salaries', 'Andi');
  await paid(NOV15 + 5 * DAY, 1_700_000, 'salary_paid', 'salaries', 'Budi');
  await paid(NOV15 + 6 * DAY, 400_000, 'kasbon_granted', 'staff_advances', 'Budi');
  await paid(NOV15 + DAY, 90_000, 'cash_moved', 'expense', 'Lampu');
  h.clock.set(Date.UTC(2026, 11, 3, 1));

  const november = { from: '2026-11-01', to: '2026-11-30' };
  for (const id of BOOK_REPORTS) {
    const { status, body } = await report(accountant, { report: id, ...november });
    expect([id, status, body.opens]).toEqual([id, 200, false]);
    expect(body.stores).toHaveLength(2);
    expect(JSON.stringify(body)).not.toMatch(/Andi|Budi/);
  }
  const salaries = (body: ReportRes) =>
    body.tables[0]!.rows.find((row) => row.key === 'salaries')?.values[0];
  const profit = await report(accountant, { report: 'profit', ...november });
  expect(salaries(profit.body)).toBe(-4_000_000);
  // The day one person was paid is counted as its whole month: no days single out a payment.
  const day = await report(accountant, { report: 'profit', from: '2026-11-15', to: '2026-11-15' });
  expect([day.body.from, day.body.to, salaries(day.body)]).toEqual([
    '2026-11-01',
    '2026-11-30',
    -4_000_000,
  ]);
  const owners = await report(p.ownerUserId, {
    report: 'profit',
    from: '2026-11-15',
    to: '2026-11-15',
  });
  expect([owners.body.from, salaries(owners.body), owners.body.opens]).toEqual([
    '2026-11-15',
    -2_300_000,
    true,
  ]);

  // The jurnal holds pay as one entry a month, and every other record on its own.
  const { journal } = (
    await report(accountant, { report: 'accountant', ...november, journal: true })
  ).body;
  const entries = journal!.entries.map(({ kind, about, lines }) => [
    kind,
    about,
    Math.max(...lines.map(([, amount]) => amount)),
  ]);
  expect(entries).toHaveLength(3);
  expect(entries).toContainEqual(['salary_paid', null, 4_000_000]);
  expect(entries).toContainEqual(['kasbon_granted', null, 400_000]);
  expect(entries).toContainEqual(['cash_moved', expect.stringContaining('Lampu'), 90_000]);

  // Nothing behind a figure, no other report, no other page of the business's.
  const open = { table: 'profit', column: 'amount', row: 'salaries' };
  expect((await report(accountant, { report: 'profit', ...november, open })).status).toBe(403);
  for (const id of REPORTS.filter((one) => !isBookReport(one))) {
    expect([id, (await report(accountant, { report: id, ...november })).status]).toEqual([id, 403]);
  }
  // Pajak is read, never changed; closing the month stays the owner's.
  const tax = await report(accountant, { report: 'tax', ...november });
  expect(tax.body.tax).toMatchObject({ canChange: false });
  expect(profit.body.month).toMatchObject({ cannot: 'notOwner' });

  // A Manajer gains nothing: no pay apart and no jurnal, as before.
  expect((await report(manager, { report: 'accountant', ...november })).body.readsJournal).not.toBe(
    true,
  );
  // At one store alone, the accountant reads that store and not the whole business's tax.
  const local = await seedUser(h, {
    tenantId: p.tenantId,
    name: 'Lena',
    storeIds: [storeA],
    roleKeys: ['accountant'],
  });
  expect(
    (await report(local, { report: 'profit', ...november })).body.stores.map((one) => one.id),
  ).toEqual([storeA]);
  expect((await report(local, { report: 'profit', ...november, storeId: storeB })).status).toBe(
    403,
  );
  expect((await report(local, { report: 'tax', ...november })).body.tables).toEqual([]);
});

test('Kontrol staf shows orders nobody paid by who sent them, and what the cashier took off', async () => {
  h.clock.set(NOV15 + 5 * HOUR);
  const { p, storeA, manager, report } = await setup();
  const seller = p.ownerUserId;
  const [itemId, other] = [uuidv7(NOV15 + 901), uuidv7(NOV15 + 902)];
  const categoryId = uuidv7(NOV15 + 903);
  let n = 0;
  const line = (id: string, name: string, qty: number) => ({
    itemId: id,
    name,
    qty,
    unitPrice: 10_000,
  });
  const order = async (
    sentAt: number,
    more: { takenBy?: string; releasedAt?: string; closeWhy?: string; closedAt?: number } = {},
  ): Promise<string> => {
    const id = uuidv7(sentAt + (n += 1));
    const { takenBy = null, releasedAt = null, closeWhy = null } = more;
    await h.idb.db
      .insertInto('salesCounterOrders')
      .values({
        id,
        tenantId: p.tenantId,
        storeId: storeA,
        customerId: null,
        categoryId,
        lines: JSON.stringify([line(itemId, 'Kaca A15', 2), line(other, 'Kabel', 1)]),
        total: '30000',
        sentBy: seller,
        sentAt: String(sentAt),
        takenBy,
        takenAt: takenBy === null ? null : String(sentAt + 1),
        releasedAt,
        closedBy: closeWhy === null ? null : seller,
        closedAt: closeWhy === null ? null : String(more.closedAt ?? sentAt + 2),
        closeWhy,
      })
      .execute();
    return id;
  };
  const sale = async (
    orderId: string,
    lines: readonly (readonly [string, number])[],
    more: { cancelledAt?: string; discount?: string } = {},
  ) => {
    const id = uuidv7(NOV15 + 500 + (n += 1));
    await h.idb.db
      .insertInto('salesSales')
      .values({
        id,
        tenantId: p.tenantId,
        storeId: storeA,
        saleNumber: `J-${String(n)}`,
        customerId: null,
        categoryId,
        total: '20000',
        pieces: 2,
        soldBy: seller,
        cashierId: manager,
        orderId,
        soldAt: String(NOV15 + HOUR + n),
        ...(more.cancelledAt === undefined ? {} : { cancelledBy: seller }),
        ...more,
      })
      .execute();
    for (const [position, [item, qty]] of lines.entries()) {
      await h.idb.db
        .insertInto('salesSaleLines')
        .values({
          saleId: id,
          tenantId: p.tenantId,
          storeId: storeA,
          position,
          itemId: item,
          name: 'Kaca A15',
          qty,
          unitPrice: '10000',
        })
        .execute();
    }
  };
  // Still waiting today; left at the end of its day; and called off once a cashier had opened it: nobody paid.
  await order(NOV15);
  await order(NOV15 - DAY);
  await order(NOV15 + 10, { takenBy: manager, closeWhy: 'cancelled' });
  // Taken back to change, or typed in by hand, before a cashier saw it: nothing to look at. After
  // one had, it is.
  await order(NOV15 + 20, { closeWhy: 'changed' });
  await order(NOV15 + 30, { closeWhy: 'typed' });
  await order(NOV15 + 40, { takenBy: manager, closeWhy: 'typed' });
  // Put back first, it was the sender's to change again.
  await order(NOV15 + 45, {
    takenBy: manager,
    releasedAt: String(NOV15 + 46),
    closeWhy: 'changed',
  });
  // Said the day after to have been typed in, or named by another day's sale: nobody paid that day.
  await order(NOV15 - DAY + 1, { closeWhy: 'typed', closedAt: NOV15 });
  await sale(await order(NOV15 - DAY + 2), [
    [itemId, 2],
    [other, 1],
  ]);
  // Paid whole; less a piece and the cable; and one whose sale was cancelled, which was paid.
  await sale(await order(NOV15 + 50), [
    [itemId, 2],
    [other, 1],
  ]);
  await sale(await order(NOV15 + 60), [[itemId, 1]], { discount: '5000' });
  await sale(await order(NOV15 + 70), [[itemId, 1]], { cancelledAt: String(NOV15 + 2 * HOUR) });

  const range = { report: 'staff', from: '2026-11-01', to: '2026-11-30' } as const;
  const [staff] = (await report(p.ownerUserId, range)).body.tables;
  const at = (id: string) => staff!.columns.findIndex((column) => column.id === id) - 1;
  const of = (key: string) => staff!.rows.find((row) => row.key === key)!.values;
  expect(of(seller)[at('unpaidOrders')]).toBe(5);
  expect(of(seller)[at('takenOffOrders')]).toBe(0);
  expect(of(manager)[at('unpaidOrders')]).toBe(0);
  expect(of(manager)[at('takenOffOrders')]).toBe(1);
  // Whoever gave the discount answers for it, not the salesperson the sale counts for.
  expect(of(manager)[at('discounts')]).toBe(5_000);
  expect(of(seller)[at('discounts')]).toBe(0);

  const behind = async (column: 'unpaidOrders' | 'takenOffOrders' | 'discounts', row: string) =>
    (
      await report(p.ownerUserId, { ...range, open: { table: 'staff', column, row } })
    ).body.tables[0]!.rows.map((one) => [one.label, one.detail, one.values.slice(1)]);
  const held = '2\u00a0×\u00a0Kaca A15, 1\u00a0×\u00a0Kabel';
  expect(await behind('unpaidOrders', seller)).toStrictEqual([
    [held, 'M · Sorong Kota', [30_000]],
    [held, 'M · Sorong Kota', [30_000]],
    [held, 'Sorong Kota', [30_000]],
    [held, 'Sorong Kota', [30_000]],
    [held, 'Sorong Kota', [30_000]],
  ]);
  const [taken] = await behind('takenOffOrders', manager);
  expect(taken!.slice(1)).toStrictEqual([
    'O · 1\u00a0×\u00a0Kabel, 1\u00a0×\u00a0Kaca A15 · Sorong Kota',
    [2],
  ]);
  expect(await behind('discounts', manager)).toHaveLength(1);
});

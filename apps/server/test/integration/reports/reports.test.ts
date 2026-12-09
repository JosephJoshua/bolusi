// Laporan over HTTP: fixed reports for a period beside the one before, counted as the person, each
// column read only in the stores where they hold its permission.
import type { ReportRes } from '@bolusi/schemas';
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

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
/** 15 Nov 2026, 10.00 WIT. */
const NOV15 = Date.UTC(2026, 10, 15, 1);
/** 15 Oct 2026, 10.00 WIT: in the period before November. */
const OCT15 = NOV15 - 31 * DAY;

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
  ) =>
    h.idb.db
      .insertInto('moneyLines')
      .values({
        id: uuidv7(at + (n += 1)),
        tenantId: p.tenantId,
        storeId,
        entryId: uuidv7(at + n),
        account,
        at: String(at),
        debit: String(debit),
        credit: String(credit),
        documentId,
        documentKind: documentId === null ? null : 'repair_ticket',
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
  const report = async (userId: string, body: Record<string, unknown>) => {
    const res = await h.app.request('http://srv.test/v1/ai/reports', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${device.token}`,
        ...(await asPerson(h, device.token, userId)),
      },
      body: JSON.stringify(body),
    });
    return { status: res.status, body: (await res.json()) as ReportRes };
  };
  return { p, storeA, storeB, manager, line, payment, report };
}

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

  // A Manajer reads only their store, and nothing that shows what parts cost.
  const theirs = await report(manager, { report: 'stores', from: '2026-11-01', to: '2026-11-30' });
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
  const [methods, owed, suppliers] = owner.body.tables;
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

  // Supplier bills show buy prices: a Manajer gets no supplier table.
  const theirs = await report(manager, { report: 'money', from: '2026-11-01', to: '2026-11-30' });
  expect(theirs.body.tables.map((table) => table.id)).toStrictEqual(['methods', 'owed']);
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

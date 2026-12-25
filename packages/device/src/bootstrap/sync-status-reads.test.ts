// The refused-changes list names what each change was about ("Servisan K7Q-0042") through the
// module's subject reader, read against a REAL client DB with real migrations.
import { insertOpLogRow, markSyncResult } from '@bolusi/core';
import { closeClientDb, openClientDb, runClientMigrations, type ClientDb } from '@bolusi/db-client';
import { ChainBuilder, makeWorld, noblePort, nodeColumnAead, opRowOf } from '@bolusi/test-support';
import idCatalog from '@bolusi/modules/repair/i18n/id.json' with { type: 'json' };
import enCatalog from '@bolusi/modules/repair/i18n/en.json' with { type: 'json' };
import { registerRepairCatalog } from '@bolusi/modules/repair';
import { registerSalesCatalog } from '@bolusi/modules/sales';
import idSales from '@bolusi/modules/sales/i18n/id.json' with { type: 'json' };
import enSales from '@bolusi/modules/sales/i18n/en.json' with { type: 'json' };
import { afterEach, beforeAll, beforeEach, expect, test } from 'vitest';

import { openBetterSqlite3Driver } from '../../test/better-sqlite3-driver.js';

import { readTicketSyncStatuses } from '../models/repair/runtime-adapter.js';
import { REPAIR_REJECTED_SUBJECTS } from './repair.js';
import { HELD_FOR_OWNER_REASON } from '@bolusi/schemas';

import { heldForOwner, refusedOpIds, refusedOps } from '../models/sync-status/model.js';
import { readEntitySyncStatuses } from './entity-sync-statuses.js';

import {
  markRejectionsHandled,
  readSyncStatusRows,
  type RejectedSubjectReaders,
} from './sync-status-reads.js';

const keyStore = { getDatabaseEncryptionKey: () => Promise.resolve('a'.repeat(64)) };
let db: ClientDb;

beforeAll(() => {
  registerRepairCatalog({ id: idCatalog, en: enCatalog });
  registerSalesCatalog({ id: idSales, en: enSales });
});

beforeEach(async () => {
  await closeClientDb();
  db = await openClientDb({
    driverFactory: openBetterSqlite3Driver,
    keyStore,
    aead: nodeColumnAead,
    location: ':memory:',
  });
  await runClientMigrations(db.driver, { now: () => 1 });
});

afterEach(async () => {
  await closeClientDb();
});

/** Who made an op, as the op log stores it. */
async function makerOf(opId: string): Promise<string> {
  const row = await db.db
    .selectFrom('operations')
    .select('userId')
    .where('id', '=', opId)
    .executeTakeFirstOrThrow();
  return row.userId;
}

const NAMED = '01920000-0000-7000-8000-0000000d0a01';
const GONE = '01920000-0000-7000-8000-0000000d0a02';

test('a refused change shows the subject its module names, and none when the record is gone', async () => {
  const builder = new ChainBuilder(makeWorld(4401, noblePort), noblePort);
  builder.genesis();
  const ops = [NAMED, GONE].map((entityId) =>
    builder.append({
      type: 'repair.ticket_cancelled',
      entityType: 'repair_ticket',
      entityId,
      payload: { reason: 'x' },
    }),
  );
  for (const op of ops) {
    await insertOpLogRow(db.db, opRowOf(op), {
      syncStatus: 'local',
      syncedAt: null,
      arrivalSeq: null,
    });
    await markSyncResult(db.db as unknown as Parameters<typeof markSyncResult>[0], {
      id: op.id,
      currentStatus: 'local',
      event: { kind: 'rejected', rejectionCode: 'RULE_VIOLATED', rejectionReason: 'x' },
    });
  }
  const asked: string[][] = [];
  const subjects: RejectedSubjectReaders = {
    repair_ticket: (_db, ids) => {
      asked.push([...ids]);
      return Promise.resolve(new Map([[NAMED, 'Servisan K7Q-0042']]));
    },
  };

  const reads = await readSyncStatusRows(db.db, subjects, await makerOf(ops[0]!.id));

  const byOp = new Map(reads.rejected.map((row) => [row.opId, row.subject]));
  expect(byOp.get(ops[0]!.id)).toBe('Servisan K7Q-0042');
  expect(byOp.get(ops[1]!.id)).toBeNull();
  // One read for every refused op of the type, not one per op.
  expect(asked).toHaveLength(1);
  expect(new Set(asked[0])).toEqual(new Set([NAMED, GONE]));
});

/** Two refused changes by the builder's user, as `markSyncResult` leaves them. */
async function refuseTwo(
  seed: number,
  rejection: { code: string; reason: string } = { code: 'RULE_VIOLATED', reason: 'x' },
): Promise<{ userId: string; ids: string[] }> {
  const builder = new ChainBuilder(makeWorld(seed, noblePort), noblePort);
  builder.genesis();
  const ops = [NAMED, GONE].map((entityId) =>
    builder.append({
      type: 'repair.ticket_cancelled',
      entityType: 'repair_ticket',
      entityId,
      payload: { reason: 'x' },
    }),
  );
  for (const op of ops) {
    await insertOpLogRow(db.db, opRowOf(op), {
      syncStatus: 'local',
      syncedAt: null,
      arrivalSeq: null,
    });
    await markSyncResult(db.db as unknown as Parameters<typeof markSyncResult>[0], {
      id: op.id,
      currentStatus: 'local',
      event: {
        kind: 'rejected',
        rejectionCode: rejection.code,
        rejectionReason: rejection.reason,
      },
    });
  }
  return { userId: await makerOf(ops[0]!.id), ids: ops.map((op) => op.id) };
}

test('only the person whose change was refused is asked about it, and nobody while locked', async () => {
  const { userId, ids } = await refuseTwo(4402);

  expect(
    (await readSyncStatusRows(db.db, {}, userId)).rejected.map((row) => row.opId).sort(),
  ).toEqual([...ids].sort());
  expect((await readSyncStatusRows(db.db, {}, 'someone-else')).rejected).toEqual([]);
  expect((await readSyncStatusRows(db.db, {}, null)).rejected).toEqual([]);
});

test('a refusal marked handled stops asking, and only its maker can mark it', async () => {
  const { userId, ids } = await refuseTwo(4403);

  // A colleague's mark changes nothing.
  await markRejectionsHandled(db, 'someone-else', ids, 10);
  expect((await readSyncStatusRows(db.db, {}, userId)).rejected).toHaveLength(2);

  // Only the rows the person was shown: one handled, the other still listed.
  await markRejectionsHandled(db, userId, [ids[0]!], 10);
  expect((await readSyncStatusRows(db.db, {}, userId)).rejected.map((row) => row.opId)).toEqual([
    ids[1],
  ]);

  await markRejectionsHandled(db, userId, ids, 11);
  expect((await readSyncStatusRows(db.db, {}, userId)).rejected).toEqual([]);
  // The refusal itself stays on record.
  const rows = await db.db
    .selectFrom('operations')
    .select(['syncStatus', 'rejectionHandledAt'])
    .where('id', 'in', ids)
    .execute();
  expect(rows.map((row) => row.syncStatus)).toEqual(['rejected', 'rejected']);
  expect(new Set(rows.map((row) => row.rejectionHandledAt))).toEqual(new Set([10, 11]));
});

test('a servisan shows a refusal only to its maker, until they mark it checked', async () => {
  const { userId, ids } = await refuseTwo(4404);
  const statuses = (viewer: string) =>
    readEntitySyncStatuses(db.db, 'repair_ticket', [NAMED, GONE], viewer);

  expect(await statuses(userId)).toEqual({ [NAMED]: ['rejected'], [GONE]: ['rejected'] });
  // A colleague signed in here has nothing to redo: the servisan reads as sent.
  expect(await statuses('someone-else')).toEqual({});

  await markRejectionsHandled(db, userId, [ids[0]!], 10);
  expect(await statuses(userId)).toEqual({ [GONE]: ['rejected'] });
});

test('work held for the owner is no refusal on its servisan, and still listed for its maker', async () => {
  const { userId, ids } = await refuseTwo(4406, {
    code: 'PERMISSION_DENIED',
    reason: HELD_FOR_OWNER_REASON,
  });
  expect(await readEntitySyncStatuses(db.db, 'repair_ticket', [NAMED, GONE], userId)).toEqual({});
  const listed = (await readSyncStatusRows(db.db, {}, userId)).rejected;
  expect(listed.map((row) => row.opId).sort()).toEqual([...ids].sort());
  expect(heldForOwner({ rejected: listed })).toHaveLength(2);
  expect(refusedOps({ rejected: listed })).toEqual([]);
});

test('a refused charge shows on its servisan for the person who recorded it', async () => {
  const builder = new ChainBuilder(makeWorld(4405, noblePort), noblePort);
  builder.genesis();
  const charge = builder.append({
    type: 'money.charge_recorded',
    entityType: 'money_entry',
    entityId: '01920000-0000-7000-8000-0000000d0a09',
    payload: {
      document: { kind: 'repair.ticket', id: NAMED, label: 'K7Q-0042' },
      amount: 100_000,
      account: 'repair',
    },
  });
  await insertOpLogRow(db.db, opRowOf(charge), {
    syncStatus: 'local',
    syncedAt: null,
    arrivalSeq: null,
  });
  await markSyncResult(db.db as unknown as Parameters<typeof markSyncResult>[0], {
    id: charge.id,
    currentStatus: 'local',
    event: { kind: 'rejected', rejectionCode: 'RULE_VIOLATED', rejectionReason: 'x' },
  });
  const maker = await makerOf(charge.id);

  expect(await readTicketSyncStatuses(db.db, [NAMED, GONE], maker)).toEqual({
    [NAMED]: ['rejected'],
  });
  expect(await readTicketSyncStatuses(db.db, [NAMED], 'someone-else')).toEqual({});
  // The Status data list names the servisan the refused charge was on.
  const [row] = (await readSyncStatusRows(db.db, REPAIR_REJECTED_SUBJECTS, maker)).rejected;
  expect(row?.subject).toBe('Servisan K7Q-0042');

  await markRejectionsHandled(db, maker, [charge.id], 10);
  expect(await readTicketSyncStatuses(db.db, [NAMED], maker)).toEqual({});
});

test('a refused sale and its money are named by the sale, its total and the deposit', async () => {
  const builder = new ChainBuilder(makeWorld(4406, noblePort), noblePort);
  builder.genesis();
  const saleId = '01920000-0000-7000-8000-0000000e0a01';
  const customerId = '01920000-0000-7000-8000-0000000e0a02';
  const sale = builder.append({
    type: 'sales.sale_recorded',
    entityType: 'sales_sale',
    entityId: saleId,
    payload: { saleNumber: 'J-FFN-0001', customerId, total: 85_000 },
  });
  const paid = builder.append({
    type: 'money.payment_received',
    entityType: 'money_entry',
    entityId: '01920000-0000-7000-8000-0000000e0a03',
    payload: { document: { kind: 'sales.sale', id: saleId, label: 'J-FFN-0001' }, amount: 85_000 },
  });
  const taken = builder.append({
    type: 'money.payment_received',
    entityType: 'money_entry',
    entityId: '01920000-0000-7000-8000-0000000e0a04',
    payload: {
      document: { kind: 'customer_deposit', id: customerId, label: 'Titipan' },
      amount: 1,
    },
  });
  for (const op of [sale, paid, taken]) {
    await insertOpLogRow(db.db, opRowOf(op), {
      syncStatus: 'local',
      syncedAt: null,
      arrivalSeq: null,
    });
    await markSyncResult(db.db as unknown as Parameters<typeof markSyncResult>[0], {
      id: op.id,
      currentStatus: 'local',
      event: { kind: 'rejected', rejectionCode: 'RULE_VIOLATED', rejectionReason: 'x' },
    });
  }
  const maker = await makerOf(sale.id);
  const rows = (await readSyncStatusRows(db.db, REPAIR_REJECTED_SUBJECTS, maker)).rejected;
  const subjectOf = (id: string) => rows.find((row) => row.opId === id)?.subject;
  expect(subjectOf(sale.id)).toBe('Penjualan J-FFN-0001 · Rp 85.000');
  expect(subjectOf(paid.id)).toBe('Penjualan J-FFN-0001 · Rp 85.000');
  expect(subjectOf(taken.id)).toBe('Titipan pelanggan');
});

test('a refused intake is one row that says whose it was, with the reason of its first refusal', async () => {
  const builder = new ChainBuilder(makeWorld(4407, noblePort), noblePort);
  builder.genesis();
  const customerId = '01920000-0000-7000-8000-0000000f0a01';
  const ticketId = '01920000-0000-7000-8000-0000000f0a02';
  const ticket = { entityType: 'repair_ticket', entityId: ticketId };
  const document = { kind: 'repair.ticket', id: ticketId, label: 'XC9-0007' };
  const registered = builder.append({
    type: 'repair.customer_registered',
    entityType: 'repair_customer',
    entityId: customerId,
    payload: { name: 'Kembar Satu', phone: null },
  });
  const at = { timestamp: registered.timestamp };
  const opened = builder.append({
    type: 'repair.ticket_opened',
    ...ticket,
    ...at,
    payload: { ticketNumber: 'XC9-0007', customerId },
  });
  const paid = (entityId: string, when: object) =>
    builder.append({
      type: 'money.payment_received',
      entityType: 'money_entry',
      entityId,
      ...when,
      payload: { document, amount: 50_000 },
    });
  const link = builder.append({
    type: 'repair.status_link_made',
    ...ticket,
    ...at,
    payload: { code: 'x' },
  });
  const downPayment = paid('01920000-0000-7000-8000-0000000f0a03', at);
  const later = paid('01920000-0000-7000-8000-0000000f0a04', {});
  const reasons = new Map([[registered.id, 'TIMESTAMP_AHEAD']]);
  for (const op of [registered, opened, link, downPayment, later]) {
    await insertOpLogRow(db.db, opRowOf(op), {
      syncStatus: 'local',
      syncedAt: null,
      arrivalSeq: null,
    });
    await markSyncResult(db.db as unknown as Parameters<typeof markSyncResult>[0], {
      id: op.id,
      currentStatus: 'local',
      event: {
        kind: 'rejected',
        rejectionCode: 'RULE_VIOLATED',
        rejectionReason: reasons.get(op.id) ?? 'notFound',
      },
    });
  }
  const maker = await makerOf(opened.id);
  const reads = await readSyncStatusRows(db.db, REPAIR_REJECTED_SUBJECTS, maker);
  // Cash taken in a later step is its own matter, so it keeps its row.
  expect(reads.rejected.map(({ opId, subject }) => [opId, subject])).toEqual([
    [later.id, 'Servisan XC9-0007'],
    [opened.id, 'Servisan XC9-0007 · Kembar Satu'],
  ]);
  expect(reads.rejected[1]!.rejectionReason).toBe('TIMESTAMP_AHEAD');

  await markRejectionsHandled(db, maker, refusedOpIds(reads), 10);
  expect((await readSyncStatusRows(db.db, REPAIR_REJECTED_SUBJECTS, maker)).rejected).toEqual([]);
});

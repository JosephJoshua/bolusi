// The refused-changes list names what each change was about ("Servisan K7Q-0042") through the
// module's subject reader, read against a REAL client DB with real migrations.
import {
  AUTH_PERMISSION,
  insertOpLogRow,
  markSyncResult,
  replaceRolesDirectory,
  replaceUserRolesDirectory,
  replaceUsersDirectory,
} from '@bolusi/core';
import { closeClientDb, openClientDb, runClientMigrations, type ClientDb } from '@bolusi/db-client';
import { ChainBuilder, makeWorld, noblePort, nodeColumnAead, opRowOf } from '@bolusi/test-support';
import idCatalog from '@bolusi/modules/repair/i18n/id.json' with { type: 'json' };
import enCatalog from '@bolusi/modules/repair/i18n/en.json' with { type: 'json' };
import { registerRepairCatalog } from '@bolusi/modules/repair';
import { registerInventoryCatalog } from '@bolusi/modules/inventory';
import enInventory from '@bolusi/modules/inventory/i18n/en.json' with { type: 'json' };
import idInventory from '@bolusi/modules/inventory/i18n/id.json' with { type: 'json' };
import { registerPurchasingCatalog } from '@bolusi/modules/purchasing';
import enPurchasing from '@bolusi/modules/purchasing/i18n/en.json' with { type: 'json' };
import idPurchasing from '@bolusi/modules/purchasing/i18n/id.json' with { type: 'json' };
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
  registerInventoryCatalog({ id: idInventory, en: enInventory });
  registerPurchasingCatalog({ id: idPurchasing, en: enPurchasing });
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
  // Only a servisan that is here can be opened.
  const opens = new Map(reads.rejected.map((row) => [row.opId, row.ticketId]));
  expect(opens.get(ops[0]!.id)).toBe(NAMED);
  expect(opens.get(ops[1]!.id)).toBeUndefined();
  // One read for every refused op of the type, not one per op.
  expect(asked).toHaveLength(1);
  expect(new Set(asked[0])).toEqual(new Set([NAMED, GONE]));
});

/** Two refused changes by the builder's user, as `markSyncResult` leaves them. */
async function refuseTwo(
  seed: number,
  rejection: { code: string; reason: string } = { code: 'RULE_VIOLATED', reason: 'x' },
  firstType = 'repair.ticket_cancelled',
  /** Where the second was made, when not at this store. */
  secondStore?: string,
): Promise<{ userId: string; ids: string[] }> {
  const builder = new ChainBuilder(makeWorld(seed, noblePort), noblePort);
  builder.genesis();
  const ops = [NAMED, GONE].map((entityId, index) =>
    builder.append({
      type: index === 0 ? firstType : 'repair.ticket_cancelled',
      entityType: 'repair_ticket',
      entityId,
      payload: { reason: 'x' },
    }),
  );
  for (const op of ops) {
    await insertOpLogRow(
      db.db,
      opRowOf(secondStore !== undefined && op === ops[1] ? { ...op, storeId: secondStore } : op),
      {
        syncStatus: 'local',
        syncedAt: null,
        arrivalSeq: null,
      },
    );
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

test('a colleague reads whose work was refused and how much, until its maker marks it checked', async () => {
  const { userId, ids } = await refuseTwo(4409);
  // Sealed at rest, as a device holds names.
  await replaceUsersDirectory(db.db, [
    { id: userId, name: 'Rina', photoMediaId: null, status: 'deactivated' },
  ]);
  const others = async (viewer: string | null) =>
    (await readSyncStatusRows(db.db, {}, viewer)).colleagueRefusals;

  // Who and how much, and nothing of what it was.
  expect(await others('someone-else')).toEqual([{ userId, name: 'Rina', count: 2, toCheck: null }]);
  // Its maker has the list itself, and a locked device says nothing.
  expect(await others(userId)).toEqual([]);
  expect(await others(null)).toEqual([]);

  await markRejectionsHandled(db, userId, [ids[0]!], 10);
  expect(await others('someone-else')).toEqual([{ userId, name: 'Rina', count: 1, toCheck: null }]);
  await markRejectionsHandled(db, userId, ids, 11);
  expect(await others('someone-else')).toEqual([]);
});

/** Rina (`maker`) and the people who might check her refused changes, as this store's device holds them. */
async function storePeople(maker: string, status: 'active' | 'deactivated'): Promise<void> {
  const { storeId } = await db.db
    .selectFrom('operations')
    .select('storeId')
    .where('userId', '=', maker)
    .orderBy('seq')
    .executeTakeFirstOrThrow();
  const active = ['u-owner', 'u-main', 'u-elsewhere', 'u-cashier'];
  await replaceUsersDirectory(db.db, [
    { id: maker, name: 'Rina', photoMediaId: null, status },
    ...active.map((id) => ({ id, name: id, photoMediaId: null, status: 'active' as const })),
  ]);
  const role = (id: string, scopeType: 'tenant' | 'store', permissionIds: string[]) => ({
    id,
    name: id,
    scopeType,
    isSystemDefault: true,
    permissionIds,
  });
  await replaceRolesDirectory(db.db, [
    role('main_owner', 'tenant', []),
    role('store_owner', 'store', [AUTH_PERMISSION.userCreate]),
    role('cashier', 'store', []),
  ]);
  await replaceUserRolesDirectory(db.db, [
    { userId: 'u-main', roleId: 'main_owner', storeId: null },
    { userId: 'u-owner', roleId: 'store_owner', storeId },
    { userId: 'u-elsewhere', roleId: 'store_owner', storeId: 'store-other' },
    { userId: 'u-cashier', roleId: 'cashier', storeId },
  ]);
}

test('an owner of the store reads and marks checked what was refused of someone who left', async () => {
  const { userId, ids } = await refuseTwo(4411);
  await storePeople(userId, 'deactivated');
  const seenBy = async (viewer: string) =>
    (await readSyncStatusRows(db.db, {}, viewer)).colleagueRefusals[0];

  for (const owner of ['u-owner', 'u-main']) {
    const seen = await seenBy(owner);
    expect(seen?.toCheck?.map(({ opId }) => opId).sort()).toEqual([...ids].sort());
  }
  // Nobody else reads what it was, or marks it checked by naming its ids.
  for (const other of ['u-cashier', 'u-elsewhere']) {
    expect(await seenBy(other)).toEqual({ userId, name: 'Rina', count: 2, toCheck: null });
    await markRejectionsHandled(db, other, ids, 10);
    expect((await seenBy(other))?.count).toBe(2);
  }

  await markRejectionsHandled(db, 'u-owner', [ids[0]!], 10);
  expect((await seenBy('u-owner'))?.toCheck?.map(({ opId }) => opId)).toEqual([ids[1]]);
  await markRejectionsHandled(db, 'u-main', ids, 11);
  expect(await seenBy('u-owner')).toBeUndefined();
});

test('work made while visiting another store is not for this store’s owner alone to read or clear', async () => {
  const { userId, ids } = await refuseTwo(4414, undefined, undefined, 'store-other');
  await storePeople(userId, 'deactivated');
  await markRejectionsHandled(db, 'u-owner', ids, 10);
  expect((await readSyncStatusRows(db.db, {}, 'u-owner')).colleagueRefusals).toEqual([
    { userId, name: 'Rina', count: 2, toCheck: null },
  ]);
  // The owner of the whole business still can.
  await markRejectionsHandled(db, 'u-main', ids, 11);
  expect((await readSyncStatusRows(db.db, {}, 'u-main')).colleagueRefusals).toEqual([]);
});

test('while its maker still works here, not even an owner reads or clears it', async () => {
  const { userId, ids } = await refuseTwo(4412);
  await storePeople(userId, 'active');
  await markRejectionsHandled(db, 'u-owner', ids, 10);
  expect((await readSyncStatusRows(db.db, {}, 'u-owner')).colleagueRefusals).toEqual([
    { userId, name: 'Rina', count: 2, toCheck: null },
  ]);
});

test('a maker this device no longer knows still counts, without a name', async () => {
  const { userId } = await refuseTwo(4410);
  expect((await readSyncStatusRows(db.db, {}, 'someone-else')).colleagueRefusals).toEqual([
    { userId, name: null, count: 2, toCheck: null },
  ]);
});

test('a refused sign-in is no change to redo, so it is not listed', async () => {
  const { userId, ids } = await refuseTwo(4408, undefined, 'auth.user_switched');
  expect((await readSyncStatusRows(db.db, {}, userId)).rejected.map((row) => row.opId)).toEqual([
    ids[1],
  ]);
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
  // The owner decides it, so to a colleague it is not refused either.
  expect((await readSyncStatusRows(db.db, {}, 'someone-else')).colleagueRefusals).toEqual([]);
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
  // A colleague is told the number its maker sees listed, not the number of refused records.
  const seen = await readSyncStatusRows(db.db, REPAIR_REJECTED_SUBJECTS, 'someone-else');
  expect(seen.colleagueRefusals.map(({ count }) => count)).toEqual([2]);

  await markRejectionsHandled(db, maker, refusedOpIds(refusedOps(reads)), 10);
  expect((await readSyncStatusRows(db.db, REPAIR_REJECTED_SUBJECTS, maker)).rejected).toEqual([]);
});

test('a refused stock or supplier change names its document and its parts', async () => {
  const builder = new ChainBuilder(makeWorld(4407, noblePort), noblePort);
  builder.genesis();
  const id = (tail: string) => `01920000-0000-7000-8000-0000000f0a${tail}`;
  const [lcd, transfer, retur] = [id('01'), id('02'), id('03')];
  await db.db
    .insertInto('inventoryItems')
    .values({
      id: lcd,
      tenantId: 't',
      name: 'LCD Redmi 9',
      nameAuto: 0,
      fieldValues: '{}',
      archived: 0,
      createdAt: 1,
      createdBy: 'u',
      updatedAt: 1,
      updatedBy: 'u',
    })
    .execute();
  const op = (type: string, entityType: string, entityId: string, payload: object) =>
    builder.append({ type, entityType, entityId, payload } as never);
  const sent = op('inventory.transfer_sent', 'inventory_transfer', transfer, {
    transferNumber: 'TR-K7Q-0018',
    lines: [{ itemId: lcd, name: 'LCD Redmi 9', qty: 1 }],
  });
  const refused = {
    // A send that stands: its answer to a withdrawn request is what the server refused.
    answered: op('inventory.stock_request_answered', 'inventory_stock_request', id('04'), {
      transferId: transfer,
    }),
    priced: op('inventory.transfer_priced', 'inventory_transfer_price', transfer, {
      itemId: lcd,
      unitPrice: 1000,
    }),
    returned: op('purchasing.return_sent', 'purchasing_return', retur, {
      returnNumber: 'RT-K7Q-0007',
      lines: [
        { itemId: lcd, name: 'LCD Redmi 9', qty: 1 },
        { itemId: id('05'), name: 'Baterai', qty: 1 },
      ],
    }),
    settled: op('purchasing.return_settled', 'purchasing_return_settlement', id('06'), {
      returnId: retur,
      lines: [{ itemId: lcd, qty: 1 }],
    }),
    moved: op('inventory.stock_received', 'inventory_movement', id('07'), {
      itemId: lcd,
      qty: 1,
      source: { kind: 'purchase', id: id('08'), label: 'PO-K7Q-0002' },
    }),
  };
  for (const one of [sent, ...Object.values(refused)]) {
    await insertOpLogRow(db.db, opRowOf(one), {
      syncStatus: 'local',
      syncedAt: null,
      arrivalSeq: null,
    });
    if (one === sent) continue;
    await markSyncResult(db.db as unknown as Parameters<typeof markSyncResult>[0], {
      id: one.id,
      currentStatus: 'local',
      event: { kind: 'rejected', rejectionCode: 'RULE_VIOLATED', rejectionReason: 'x' },
    });
  }
  const maker = await makerOf(sent.id);
  const rows = (await readSyncStatusRows(db.db, REPAIR_REJECTED_SUBJECTS, maker)).rejected;
  const subjects = Object.fromEntries(
    Object.entries(refused).map(([key, one]) => [
      key,
      rows.find((row) => row.opId === one.id)?.subject,
    ]),
  );
  expect(subjects).toEqual({
    answered: 'Kiriman TR-K7Q-0018',
    priced: 'Kiriman TR-K7Q-0018 · LCD Redmi 9',
    returned: 'Retur RT-K7Q-0007 · LCD Redmi 9 + 1 lainnya',
    settled: 'Retur RT-K7Q-0007 · LCD Redmi 9',
    moved: 'PO-K7Q-0002 · LCD Redmi 9',
  });
});

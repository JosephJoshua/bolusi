// A kasbon, a repayment, a supplier payment and their cancels are recorded only after their money in
// Kas (money payouts.ts). The server judges each pushed change alone, so a modified app that pushes
// the record without its money is refused: a repayment that brought no cash in would clear a kasbon
// for free. The money side stands on its own, held to who may move it. Real Postgres, the
// production modules.
import { type DB, type ForTenant, type TenantDb } from '@bolusi/db-server';
import { createTestDatabase } from '@bolusi/db-server/testing';
import { MONEY_PERMISSION } from '@bolusi/modules/money';
import { ChainBuilder, makeWorld, type ChainWorld, type OpSpec } from '@bolusi/test-support';
import { sql, type Kysely } from 'kysely';
import { afterEach, beforeEach, expect, inject, test } from 'vitest';

import { supplierCreditAt } from '../../../src/ai/catalog.js';
import { resolveDeps } from '../../../src/deps.js';
import { serverCryptoPort } from '../../../src/oplog/crypto.js';
import { processPushBatch, UNIT_REFUSED_REASON } from '../../../src/oplog/pipeline.js';
import type { OplogPipelineDeps } from '../../../src/oplog/types.js';
import { grantRole, provenIdentity, seedUser, seedWorld } from '../oplog/helpers.js';

let db: Kysely<DB>;
let closeDb: (() => Promise<void>) | undefined;

const NOW = 1_726_100_000_000;

function forTenantOn(handle: Kysely<DB>): ForTenant {
  return <T>(tenantId: string, fn: (tdb: TenantDb) => Promise<T>) =>
    handle.transaction().execute(async (trx) => {
      await sql`SET LOCAL ROLE bolusi_app`.execute(trx);
      await sql`SELECT set_config('app.tenant_id', ${tenantId}, true)`.execute(trx);
      return fn(trx);
    });
}

beforeEach(async () => {
  const handle = await createTestDatabase(
    {
      maintenanceUri: inject('pgMaintenanceUri'),
      baseUri: inject('pgBaseUri'),
      owner: inject('pgOwner'),
    },
    expect.getState().testPath,
  );
  db = handle.db;
  closeDb = handle.close;
}, 120_000);

afterEach(async () => {
  await closeDb?.();
  closeDb = undefined;
});

const id = (n: number): string =>
  `01920000-0000-7000-8000-0000000e${n.toString(16).padStart(4, '0')}`;

const STAFF = id(0x1ff);
const SUPPLIER = id(0x100);

/** An owner's device, and a technician working at the store who may be given a kasbon. */
async function store(seed: number) {
  const world = makeWorld(seed, serverCryptoPort);
  const builder = new ChainBuilder(world, serverCryptoPort, NOW - 600_000);
  await seedWorld(db, world, { lastSeq: 1, lastHash: builder.genesis().hash });
  await seedUser(db, world.tenantId, STAFF);
  await grantRole(db, {
    tenantId: world.tenantId,
    userId: STAFF,
    roleId: id(0x1fe),
    roleName: 'technician',
    permissionIds: ['pay.own'],
  });
  return { world, builder, push: (specs: OpSpec[]) => push(world, builder, specs) };
}

/** Each push is one command's ops: one stamp for all of them (core module/op-units.ts). */
let stamp = NOW - 500_000;

async function push(world: ChainWorld, builder: ChainBuilder, specs: OpSpec[]) {
  stamp += 1_000;
  const deps = resolveDeps({ forTenant: forTenantOn(db), now: () => NOW });
  const pipeline: OplogPipelineDeps = {
    forTenant: deps.forTenant,
    crypto: deps.serverCrypto,
    now: deps.now,
    newId: deps.newOpLogId,
    registry: deps.opRegistry,
    projections: deps.projections,
  };
  const ops = specs.map((spec) => builder.append({ timestamp: stamp, ...spec }));
  return (await processPushBatch(pipeline, await provenIdentity(db, world), ops)).results;
}

const entry = (type: string, n: number, payload: object): OpSpec => ({
  type,
  entityType: 'money_entry',
  entityId: id(n),
  schemaVersion: 2,
  payload: payload as Record<string, unknown>,
});
const record = (type: string, entityType: string, n: number, payload: object): OpSpec => ({
  type,
  entityType,
  entityId: id(n),
  schemaVersion: 2,
  payload: payload as Record<string, unknown>,
});

const grant = (n: number, amount = 300_000) =>
  record('pay.advance_granted', 'pay_advance', n, {
    userId: STAFF,
    amount,
    account: 'cash',
    reason: 'Biaya sekolah',
    installment: 100_000,
  });
const repay = (n: number, amount = 100_000) =>
  record('pay.advance_settled', 'pay_repayment', n, {
    userId: STAFF,
    amount,
    via: 'cash',
    payoutId: null,
    note: null,
  });

const accepted = expect.objectContaining({ status: 'accepted' });
const noMoneyReason = (module: string) => `${module}.refusal.moneyNotRecorded`;
const noMoney = (module: string) =>
  expect.objectContaining({ status: 'rejected', reason: noMoneyReason(module) });
/** Refused because the rest of its unit was, for `reason` (core module/op-units.ts). */
const withIt = (reason: string) =>
  expect.objectContaining({ status: 'rejected', reason: `${UNIT_REFUSED_REASON}: ${reason}` });

test('a kasbon and a repayment pushed without their money are refused; with it, accepted', async () => {
  const s = await store(7301);
  expect(await s.push([grant(0x10)])).toEqual([noMoney('pay')]);
  expect(
    await s.push([
      entry('money.kasbon_granted', 0x11, { amount: 300_000, account: 'cash' }),
      grant(0x11),
      // Its money for another amount than the kasbon says: refused with it.
      entry('money.kasbon_granted', 0x12, { amount: 100_000, account: 'cash' }),
      grant(0x12),
    ]),
  ).toEqual([accepted, accepted, withIt(noMoneyReason('pay')), noMoney('pay')]);
  // A repayment that brought no cash in would clear the kasbon for free.
  expect(await s.push([repay(0x20)])).toEqual([noMoney('pay')]);
  expect(
    await s.push([
      entry('money.kasbon_settled', 0x21, { amount: 100_000, account: 'cash' }),
      repay(0x21),
    ]),
  ).toEqual([accepted, accepted]);
});

test('a kasbon or a repayment is cancelled only after its money', async () => {
  const s = await store(7302);
  await s.push([
    entry('money.kasbon_granted', 0x30, { amount: 300_000, account: 'cash' }),
    grant(0x30),
    entry('money.kasbon_settled', 0x31, { amount: 100_000, account: 'cash' }),
    repay(0x31),
  ]);
  const cancel = { reason: 'Salah catat' };
  expect(await s.push([record('pay.repayment_voided', 'pay_repayment', 0x31, cancel)])).toEqual([
    noMoney('pay'),
  ]);
  expect(
    await s.push([
      entry('money.kasbon_settled_voided', 0x31, cancel),
      record('pay.repayment_voided', 'pay_repayment', 0x31, cancel),
    ]),
  ).toEqual([accepted, accepted]);
  expect(await s.push([record('pay.advance_voided', 'pay_advance', 0x30, cancel)])).toEqual([
    noMoney('pay'),
  ]);
  expect(
    await s.push([
      entry('money.kasbon_granted_voided', 0x30, cancel),
      record('pay.advance_voided', 'pay_advance', 0x30, cancel),
    ]),
  ).toEqual([accepted, accepted]);
});

test('a supplier payment and its cancel are refused without their money', async () => {
  const s = await store(7303);
  const payment = (n: number) =>
    record('purchasing.supplier_paid', 'purchasing_payment', n, {
      supplierId: SUPPLIER,
      billId: null,
      amount: 250_000,
      source: 'cash',
      reference: null,
      note: null,
    });
  const cancel = { reason: 'Salah ketik' };
  expect(
    await s.push([
      {
        type: 'purchasing.supplier_added',
        entityType: 'purchasing_supplier',
        entityId: SUPPLIER,
        storeId: null,
        payload: { name: 'Sumber Jaya', phone: null, note: null },
      },
      payment(0x40),
    ]),
  ).toEqual([accepted, noMoney('purchasing')]);
  expect(
    await s.push([
      entry('money.supplier_paid', 0x41, { amount: 250_000, account: 'cash' }),
      payment(0x41),
    ]),
  ).toEqual([accepted, accepted]);
  expect(
    await s.push([
      record('purchasing.supplier_payment_voided', 'purchasing_payment', 0x41, cancel),
    ]),
  ).toEqual([noMoney('purchasing')]);
  expect(
    await s.push([
      entry('money.supplier_payment_voided', 0x41, cancel),
      record('purchasing.supplier_payment_voided', 'purchasing_payment', 0x41, cancel),
    ]),
  ).toEqual([accepted, accepted]);
});

test('money a supplier gives back needs its money in Kas and stays within their credit', async () => {
  const s = await store(7304);
  const refund = (n: number, amount: number): OpSpec[] => [
    { ...entry('money.supplier_refunded', n, { amount, account: 'cash' }), schemaVersion: 1 },
    {
      ...record('purchasing.supplier_refunded', 'purchasing_refund', n, {
        supplierId: SUPPLIER,
        amount,
        account: 'cash',
        reference: null,
        note: null,
      }),
      schemaVersion: 1,
    },
  ];
  // 250.000 paid ahead, with no bill to take it: the store's credit with the supplier.
  expect(
    await s.push([
      {
        type: 'purchasing.supplier_added',
        entityType: 'purchasing_supplier',
        entityId: SUPPLIER,
        storeId: null,
        payload: { name: 'Sumber Jaya', phone: null, note: null },
      },
      entry('money.supplier_paid', 0x60, { amount: 250_000, account: 'cash' }),
      record('purchasing.supplier_paid', 'purchasing_payment', 0x60, {
        supplierId: SUPPLIER,
        billId: null,
        amount: 250_000,
        source: 'cash',
        reference: null,
        note: null,
      }),
    ]),
  ).toEqual([accepted, accepted, accepted]);
  const above = 'purchasing.refusal.aboveCredit';
  expect(await s.push(refund(0x61, 250_001))).toEqual([
    withIt(above),
    expect.objectContaining({ status: 'rejected', reason: above }),
  ]);
  expect(await s.push([refund(0x62, 100_000)[1]!])).toEqual([noMoney('purchasing')]);
  expect(await s.push(refund(0x63, 200_000))).toEqual([accepted, accepted]);
  // Neraca holds only what the supplier still has, or the same 200.000 would be Harta twice: in the
  // drawer and with them.
  const credit = (beforeMs: number) =>
    forTenantOn(db)(s.world.tenantId, (tdb) => supplierCreditAt(tdb, [s.world.storeId], beforeMs));
  expect(await credit(NOW)).toBe(50_000);
  // And at a moment before the money came back, all of it.
  expect(await credit(stamp)).toBe(250_000);
  // 50.000 is left: the same credit is never taken twice.
  expect(await s.push(refund(0x64, 50_001))).toEqual([
    withIt(above),
    expect.objectContaining({ status: 'rejected', reason: above }),
  ]);
  expect(await s.push(refund(0x65, 50_000))).toEqual([accepted, accepted]);
});

test('the money side alone is held to who may make its record', async () => {
  const world = makeWorld(7304, serverCryptoPort);
  const builder = new ChainBuilder(world, serverCryptoPort, NOW - 600_000);
  await seedWorld(db, world, { lastSeq: 1, lastHash: builder.genesis().hash, grants: 'none' });
  // A counter who moves cash, but neither pays suppliers nor gives kasbon.
  await grantRole(db, {
    tenantId: world.tenantId,
    userId: world.userId,
    roleId: id(1),
    roleName: 'cashier',
    permissionIds: [MONEY_PERMISSION.read, MONEY_PERMISSION.moveCash],
  });
  const results = await push(world, builder, [
    entry('money.supplier_paid', 0x50, { amount: 250_000, account: 'cash' }),
    entry('money.kasbon_granted', 0x51, { amount: 250_000, account: 'cash' }),
  ]);
  expect(results).toEqual([
    expect.objectContaining({ status: 'rejected' }),
    expect.objectContaining({ status: 'rejected' }),
  ]);
});

test('an old app version that records the record first is refused', async () => {
  const s = await store(7305);
  expect(
    await s.push([
      { ...grant(0x60), schemaVersion: 1 },
      {
        ...entry('money.kasbon_granted', 0x60, { amount: 300_000, account: 'cash' }),
        schemaVersion: 1,
      },
    ]),
  ).toEqual([
    expect.objectContaining({ status: 'rejected' }),
    expect.objectContaining({ status: 'rejected' }),
  ]);
});

test('a Manajer’s kasbon limit is on what the person owes with it, so pieces are refused', async () => {
  const world = makeWorld(7306, serverCryptoPort);
  const builder = new ChainBuilder(world, serverCryptoPort, NOW - 600_000);
  await seedWorld(db, world, { lastSeq: 1, lastHash: builder.genesis().hash, grants: 'none' });
  const roleId = id(2);
  await grantRole(db, {
    tenantId: world.tenantId,
    userId: world.userId,
    roleId,
    roleName: 'manager',
    permissionIds: ['pay.advances', 'pay.own', MONEY_PERMISSION.read, MONEY_PERMISSION.moveCash],
  });
  await db.updateTable('roles').set({ limited: true }).where('id', '=', roleId).execute();
  await db
    .insertInto('roleLimits')
    .values({
      tenantId: world.tenantId,
      roleId,
      storeId: world.storeId,
      kind: 'advance',
      amount: 1_000_000n,
      updatedBy: world.userId,
      updatedAt: 1n,
    })
    .execute();
  await seedUser(db, world.tenantId, STAFF);
  await grantRole(db, {
    tenantId: world.tenantId,
    userId: STAFF,
    roleId: id(0x1fe),
    roleName: 'technician',
    permissionIds: ['pay.own'],
  });
  const results = await push(world, builder, [
    entry('money.kasbon_granted', 0x70, { amount: 600_000, account: 'cash' }),
    grant(0x70, 600_000),
    entry('money.kasbon_granted', 0x71, { amount: 600_000, account: 'cash' }),
    grant(0x71, 600_000),
  ]);
  expect(results).toEqual([
    accepted,
    accepted,
    withIt('pay.refusal.overLimit'),
    expect.objectContaining({ status: 'rejected', reason: 'pay.refusal.overLimit' }),
  ]);
});

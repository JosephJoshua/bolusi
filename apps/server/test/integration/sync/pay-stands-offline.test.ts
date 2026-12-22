// Pay and kasbon are cash handed over: recorded on a device that had not heard of what another one
// changed (the month paid there too, new terms, kasbon given), they stand and an owner is told, never
// refused. A device that had heard is refused as before, and so is a limit passed on its own. Real
// Postgres, the production modules.
import { type DB, type ForTenant, type TenantDb } from '@bolusi/db-server';
import { createTestDatabase } from '@bolusi/db-server/testing';
import { MONEY_PERMISSION } from '@bolusi/modules/money';
import { standsKey } from '@bolusi/modules/pay';
import { ChainBuilder, makeWorld, type ChainWorld, type OpSpec } from '@bolusi/test-support';
import { sql, type Kysely } from 'kysely';
import { afterEach, beforeEach, expect, inject, test } from 'vitest';

import { resolveDeps, SERVER_MODULES } from '../../../src/deps.js';
import { serverCryptoPort } from '../../../src/oplog/crypto.js';
import { processPushBatch } from '../../../src/oplog/pipeline.js';
import type { OplogPipelineDeps } from '../../../src/oplog/types.js';
import { buildConflictDetection } from '../../../src/sync/conflict-wiring.js';
import { grantRole, provenIdentity, seedDevice, seedUser, seedWorld } from '../oplog/helpers.js';

let db: Kysely<DB>;
let closeDb: (() => Promise<void>) | undefined;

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

const T0 = 1_726_000_100_000;
const MINUTE = 60_000;
const MONTH = '2024-09';
const id = (n: number): string =>
  `01920000-0000-7000-8000-0000000e${n.toString(16).padStart(4, '0')}`;
const STAFF = id(0x1ff);

/**
 * A counter PC and an owner's phone of one store, both last synced at T0. Each push arrives at the
 * minute it names; neither pulls again unless the test says so.
 */
async function store(seed: number) {
  const pc = makeWorld(seed, serverCryptoPort);
  const pcChain = new ChainBuilder(pc, serverCryptoPort, T0 - MINUTE);
  await seedWorld(db, pc, { lastSeq: 1, lastHash: pcChain.genesis().hash, grants: 'none' });
  await grantRole(db, {
    tenantId: pc.tenantId,
    userId: pc.userId,
    roleId: id(1),
    roleName: 'store_owner',
    permissionIds: SERVER_MODULES.flatMap((module) => Object.keys(module.permissions ?? {})),
  });
  const ownerId = id(0x1fd);
  await seedUser(db, pc.tenantId, ownerId);
  await grantRole(db, {
    tenantId: pc.tenantId,
    userId: ownerId,
    roleId: id(1),
    roleName: 'store_owner',
    permissionIds: [],
  });
  const phone: ChainWorld = {
    ...makeWorld(seed + 100, serverCryptoPort),
    tenantId: pc.tenantId,
    storeId: pc.storeId,
    userId: ownerId,
  };
  const phoneChain = new ChainBuilder(phone, serverCryptoPort, T0 - MINUTE);
  await seedDevice(db, phone, { lastSeq: 1, lastHash: phoneChain.genesis().hash });
  const system: ChainWorld = {
    ...makeWorld(seed + 500, serverCryptoPort),
    tenantId: pc.tenantId,
    storeId: pc.storeId,
    userId: id(0x1fc),
  };
  await seedUser(db, pc.tenantId, system.userId);
  await db.updateTable('users').set({ isSystem: true }).where('id', '=', system.userId).execute();
  await seedDevice(db, system, { deviceKind: 'system' });
  await db
    .insertInto('systemDeviceChainState')
    .values({ tenantId: pc.tenantId, deviceId: system.deviceId })
    .execute();
  await seedUser(db, pc.tenantId, STAFF);
  await grantRole(db, {
    tenantId: pc.tenantId,
    userId: STAFF,
    roleId: id(0x1fe),
    roleName: 'technician',
    permissionIds: ['pay.own'],
  });
  const heardUntil = async (world: ChainWorld, at: number) => {
    await db
      .updateTable('devices')
      .set({ lastSyncAt: BigInt(at), lastPullCursor: 0n })
      .where('id', '=', world.deviceId)
      .execute();
  };
  await heardUntil(pc, T0);
  await heardUntil(phone, T0);

  const push = async (
    world: ChainWorld,
    chain: ChainBuilder,
    minute: number,
    specs: readonly OpSpec[],
  ) => {
    const now = T0 + minute * MINUTE;
    const base = resolveDeps({ forTenant: forTenantOn(db), now: () => now });
    const deps: OplogPipelineDeps = {
      forTenant: base.forTenant,
      crypto: base.serverCrypto,
      now: base.now,
      newId: base.newOpLogId,
      registry: base.opRegistry,
      projections: base.projections,
      detectConflicts: buildConflictDetection({
        modules: SERVER_MODULES,
        keyStore: {
          getSystemSigner: () => (hash) => serverCryptoPort.sign(hash, system.secretKey),
        },
        crypto: serverCryptoPort,
        now: base.now,
        newId: base.newOpLogId,
      }),
    };
    const ops = specs.map((spec) => chain.append({ timestamp: now - 1_000, ...spec }));
    const { results } = await processPushBatch(deps, await provenIdentity(db, world), ops);
    return results.map((result) =>
      result.status === 'rejected' ? (result.reason ?? result.code) : result.status,
    );
  };
  return {
    pc,
    phone,
    pushPc: (minute: number, specs: readonly OpSpec[]) => push(pc, pcChain, minute, specs),
    pushPhone: (minute: number, specs: readonly OpSpec[]) => push(phone, phoneChain, minute, specs),
    /** The PC pulls everything there is at `minute`. */
    pcHears: (minute: number) => heardUntil(pc, T0 + minute * MINUTE),
  };
}

const terms = (salary: number): OpSpec => ({
  type: 'pay.terms_set',
  entityType: 'pay_employee',
  entityId: STAFF,
  payload: { salary, commissionPercent: null },
});

/** A month's pay in cash and its side of Kas, as Bayar gaji records it. */
function paid(n: number, salary: number, over: Record<string, unknown> = {}): OpSpec[] {
  const payload = {
    userId: STAFF,
    month: MONTH,
    salary,
    commission: 0,
    bpjs: 0,
    bpjsStore: 0,
    pph21: 0,
    taxGross: 0,
    taxPension: 0,
    taxMethod: 'ter',
    deduction: 0,
    repaymentId: null,
    paid: salary,
    account: 'cash',
    note: null,
    ...over,
  };
  return [
    {
      type: 'pay.salary_paid',
      entityType: 'pay_payout',
      entityId: id(n),
      schemaVersion: 4,
      payload,
    },
    {
      type: 'money.salary_paid',
      entityType: 'money_entry',
      entityId: id(n),
      payload: { amount: payload.paid, account: 'cash' },
    },
  ];
}

const kasbon = (n: number, amount: number, account = 'cash'): OpSpec[] => [
  {
    type: 'money.kasbon_granted',
    entityType: 'money_entry',
    entityId: id(n),
    schemaVersion: 2,
    payload: { amount, account },
  },
  {
    type: 'pay.advance_granted',
    entityType: 'pay_advance',
    entityId: id(n),
    schemaVersion: 2,
    payload: { userId: STAFF, amount, account, reason: 'Sewa', installment: 100_000 },
  },
];

const ACCEPTED = ['accepted', 'accepted'];

async function flags(): Promise<{ key: string; entityId: string }[]> {
  const rows = await db
    .selectFrom('conflicts')
    .select(['conflictKey', 'entityId', 'severity'])
    .orderBy('detectedAt')
    .execute();
  expect(rows.every((row) => row.severity === 'significant')).toBe(true);
  return rows.map((row) => ({ key: row.conflictKey, entityId: row.entityId }));
}

async function standing(table: 'payPayouts' | 'payAdvances'): Promise<string[]> {
  const rows = await db.selectFrom(table).select('id').where('voidedAt', 'is', null).execute();
  return rows.map((row) => row.id).sort();
}

test('a month another device had paid, unheard: both stand and the late one is flagged', async () => {
  const s = await store(7501);
  expect(await s.pushPc(1, [terms(2_000_000)])).toEqual(['accepted']);
  expect(await s.pushPhone(10, paid(0x20, 2_000_000))).toEqual(ACCEPTED);
  expect(await s.pushPc(30, paid(0x21, 2_000_000))).toEqual(ACCEPTED);
  expect(await standing('payPayouts')).toEqual([id(0x20), id(0x21)]);
  expect(await flags()).toEqual([{ key: standsKey('monthPaid'), entityId: id(0x21) }]);
});

test('a month already paid is refused on a device that had heard of it', async () => {
  const s = await store(7502);
  await s.pushPc(1, [terms(2_000_000)]);
  await s.pushPhone(10, paid(0x20, 2_000_000));
  await s.pcHears(20);
  expect((await s.pushPc(30, paid(0x21, 2_000_000)))[0]).toBe('pay.refusal.monthPaid');
  expect(await standing('payPayouts')).toEqual([id(0x20)]);
  expect(await flags()).toEqual([]);
});

test('a second payout from the same device is refused, however long it was offline', async () => {
  const s = await store(7503);
  await s.pushPc(1, [terms(2_000_000)]);
  await s.pushPc(10, paid(0x20, 2_000_000));
  // Something else of the store it had not heard of is no excuse.
  await s.pushPhone(12, kasbon(0x30, 100_000));
  expect((await s.pushPc(30, paid(0x21, 2_000_000)))[0]).toBe('pay.refusal.monthPaid');
  expect(await flags()).toEqual([]);
});

test.each([
  ['cut', 1_500_000, 'salaryAboveTerms'],
  ['raised', 2_500_000, 'salaryBelowTermsNote'],
] as const)('a salary %s elsewhere before it was paid stands as paid', async (_, now, why) => {
  const s = await store(now === 1_500_000 ? 7504 : 7505);
  await s.pushPc(1, [terms(2_000_000)]);
  // The PC has its own terms op; the owner's change reaches the server while it is offline.
  await s.pushPhone(10, [terms(now)]);
  expect(await s.pushPc(30, paid(0x21, 2_000_000))).toEqual(ACCEPTED);
  expect(await flags()).toEqual([{ key: standsKey(why), entityId: id(0x21) }]);
  // Once heard, the same pay is refused.
  await s.pcHears(40);
  const august = paid(0x22, 2_000_000, { month: '2024-08' });
  expect((await s.pushPc(50, august))[0]).toBe(`pay.refusal.${why}`);
});

test('a salary nobody ever set is refused, whatever the device had not heard', async () => {
  const s = await store(7507);
  await s.pushPc(1, [terms(2_000_000)]);
  await s.pushPhone(10, [terms(1_500_000)]);
  expect((await s.pushPc(30, paid(0x21, 3_000_000)))[0]).toBe('pay.refusal.salaryAboveTerms');
  expect(await standing('payPayouts')).toEqual([]);
  expect(await flags()).toEqual([]);
});

test('kasbon that passes a Manajer’s limit only with one given elsewhere stands; alone it is refused', async () => {
  const s = await store(7506);
  const roleId = id(2);
  await db.deleteFrom('userRoles').where('userId', '=', s.pc.userId).execute();
  await grantRole(db, {
    tenantId: s.pc.tenantId,
    userId: s.pc.userId,
    roleId,
    roleName: 'manager',
    permissionIds: ['pay.advances', 'pay.own', MONEY_PERMISSION.read, MONEY_PERMISSION.moveCash],
  });
  await db.updateTable('roles').set({ limited: true }).where('id', '=', roleId).execute();
  await db
    .insertInto('roleLimits')
    .values({
      tenantId: s.pc.tenantId,
      roleId,
      storeId: s.pc.storeId,
      kind: 'advance',
      amount: 1_000_000n,
      updatedBy: s.pc.userId,
      updatedAt: 1n,
    })
    .execute();
  await s.pushPhone(10, kasbon(0x30, 600_000));
  expect(await s.pushPc(30, kasbon(0x31, 600_000))).toEqual(ACCEPTED);
  expect(await flags()).toEqual([{ key: standsKey('overLimit'), entityId: id(0x31) }]);
  // Its own kasbon already takes the person past the limit, whatever the phone gave.
  expect(await s.pushPc(40, kasbon(0x32, 600_000))).toContain('pay.refusal.overLimit');
  expect(await standing('payAdvances')).toEqual([id(0x30), id(0x31)]);
  expect(await flags()).toHaveLength(1);
});

const BANK = id(0x70);
const bank = (active: boolean): OpSpec => ({
  type: 'money.account_saved',
  entityType: 'money_account',
  entityId: BANK,
  payload: { kind: 'transfer', name: 'BRI toko', active },
});
const deposited = (n: number): OpSpec => ({
  type: 'money.cash_moved',
  entityType: 'money_entry',
  entityId: id(n),
  schemaVersion: 3,
  payload: {
    kind: 'deposit',
    amount: 500_000,
    reason: 'Setor',
    account: `account:${BANK}`,
    category: null,
    receipt: null,
  },
});

test('money through an account another device closed, unheard, stands with one flag each', async () => {
  const s = await store(7511);
  expect(await s.pushPc(1, [bank(true)])).toEqual(['accepted']);
  expect(await s.pushPhone(10, [bank(false)])).toEqual(['accepted']);
  expect(
    await s.pushPc(30, [deposited(0x30), ...kasbon(0x31, 100_000, `account:${BANK}`)]),
  ).toEqual(['accepted', 'accepted', 'accepted']);
  expect(await standing('payAdvances')).toEqual([id(0x31)]);
  const key = 'money.refusal.accountNotUsable';
  const flagged = await flags();
  expect(flagged).toHaveLength(2);
  expect(flagged).toEqual(
    expect.arrayContaining([
      { key, entityId: id(0x30) },
      { key, entityId: id(0x31) },
    ]),
  );
});

test('money through a closed account is refused on a device that had heard', async () => {
  const s = await store(7512);
  await s.pushPc(1, [bank(true)]);
  await s.pushPhone(10, [bank(false)]);
  await s.pcHears(20);
  expect(await s.pushPc(30, [deposited(0x30)])).toEqual(['money.refusal.accountNotUsable']);
  expect(await flags()).toEqual([]);
});

test('work recorded after its author lost the right is refused, whatever the device had not heard', async () => {
  const s = await store(7513);
  await s.pushPc(1, [terms(2_000_000), bank(true)]);
  await s.pushPhone(10, [bank(false), ...paid(0x20, 2_000_000)]);
  // Another role now: neither pay nor the bank is theirs, and the PC has not heard of any of it.
  await db.deleteFrom('userRoles').where('userId', '=', s.pc.userId).execute();
  await grantRole(db, {
    tenantId: s.pc.tenantId,
    userId: s.pc.userId,
    roleId: id(0x1fb),
    roleName: 'technician',
    permissionIds: ['pay.own'],
  });
  const results = await s.pushPc(30, [
    ...paid(0x21, 2_000_000),
    deposited(0x30),
    ...kasbon(0x31, 100_000, `account:${BANK}`),
  ]);
  expect(results).toHaveLength(5);
  expect(results.filter((result) => result === 'accepted' || result === 'duplicate')).toEqual([]);
  expect(await standing('payPayouts')).toEqual([id(0x20)]);
  expect(await standing('payAdvances')).toEqual([]);
  expect(await flags()).toEqual([]);
});

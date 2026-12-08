// `money:changed_after_count` (01 §8.2 Rule 2): a change to a drawer that reaches the server after a
// count it predates moves what that count showed, so the server flags it for the owner. A change
// dated after the count, or to a bank account, flags nothing. Real Postgres, the production modules.
import { type DB, type ForTenant, type TenantDb } from '@bolusi/db-server';
import { createTestDatabase } from '@bolusi/db-server/testing';
import { MONEY_CONFLICT_KEY } from '@bolusi/modules/money';
import { ChainBuilder, makeWorld, type ChainWorld, type OpSpec } from '@bolusi/test-support';
import { sql, type Kysely } from 'kysely';
import { afterEach, beforeEach, expect, inject, test } from 'vitest';

import { resolveDeps, SERVER_MODULES } from '../../../src/deps.js';
import { serverCryptoPort } from '../../../src/oplog/crypto.js';
import { processPushBatch } from '../../../src/oplog/pipeline.js';
import type { SystemSigner } from '../../../src/oplog/system-op.js';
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
const id = (n: number): string =>
  `01920000-0000-7000-8000-0000000d${n.toString(16).padStart(4, '0')}`;

/** A counter PC and a phone of one store, and the tenant's system device that records conflicts. */
async function store(seed: number) {
  const pc = makeWorld(seed, serverCryptoPort);
  const pcChain = new ChainBuilder(pc, serverCryptoPort, T0);
  await seedWorld(db, pc, { lastSeq: 1, lastHash: pcChain.genesis().hash });
  await grantRole(db, {
    tenantId: pc.tenantId,
    userId: pc.userId,
    roleId: id(1),
    roleName: 'store_owner',
    permissionIds: SERVER_MODULES.flatMap((module) => Object.keys(module.permissions ?? {})),
  });
  const phone: ChainWorld = { ...makeWorld(seed + 100, serverCryptoPort), ...same(pc) };
  const phoneChain = new ChainBuilder(phone, serverCryptoPort, T0);
  await seedDevice(db, phone, { lastSeq: 1, lastHash: phoneChain.genesis().hash });
  // The owner's own phone: their voids there need no approval PIN.
  await db
    .updateTable('devices')
    .set({ personalUserId: pc.userId })
    .where('id', '=', phone.deviceId)
    .execute();
  const system: ChainWorld = { ...makeWorld(seed + 500, serverCryptoPort), ...same(pc) };
  await seedDevice(db, system, { deviceKind: 'system' });
  await db
    .insertInto('systemDeviceChainState')
    .values({ tenantId: pc.tenantId, deviceId: system.deviceId })
    .execute();
  await db.updateTable('users').set({ isSystem: true }).where('id', '=', pc.userId).execute();
  const sign: SystemSigner = (hash) => serverCryptoPort.sign(hash, system.secretKey);
  const base = resolveDeps({ forTenant: forTenantOn(db), now: () => T0 + 3_600_000 });
  const deps: OplogPipelineDeps = {
    forTenant: base.forTenant,
    crypto: base.serverCrypto,
    now: base.now,
    newId: base.newOpLogId,
    registry: base.opRegistry,
    projections: base.projections,
    detectConflicts: buildConflictDetection({
      modules: SERVER_MODULES,
      keyStore: { getSystemSigner: () => sign },
      crypto: serverCryptoPort,
      now: base.now,
      newId: base.newOpLogId,
    }),
  };
  const push = async (world: ChainWorld, chain: ChainBuilder, specs: OpSpec[]) => {
    const ops = specs.map((spec) => chain.append(spec));
    const result = await processPushBatch(deps, await provenIdentity(db, world), ops);
    expect(result.results).toEqual(ops.map(() => expect.objectContaining({ status: 'accepted' })));
  };
  return {
    /** A second cash drawer, as an owner set it up (a decision, so seeded here). */
    drawer: (accountId: string) =>
      db
        .insertInto('moneyAccounts')
        .values({
          id: accountId,
          tenantId: pc.tenantId,
          storeId: pc.storeId,
          kind: 'drawer',
          name: 'Laci belakang',
          active: 1,
          storeIdsJson: null,
          roleIdsJson: '[]',
          createdAt: BigInt(T0),
          updatedBy: pc.userId,
          updatedAt: BigInt(T0),
        })
        .execute(),
    /** Someone who works at the store, so may be given a kasbon. */
    staff: async (userId: string) => {
      await seedUser(db, pc.tenantId, userId);
      await grantRole(db, {
        tenantId: pc.tenantId,
        userId,
        roleId: id(2),
        roleName: 'technician',
        permissionIds: ['pay.own'],
      });
    },
    pushPc: (specs: OpSpec[]) => push(pc, pcChain, specs),
    pushPhone: (specs: OpSpec[]) => push(phone, phoneChain, specs),
  };
}

function same(world: ChainWorld) {
  return { tenantId: world.tenantId, storeId: world.storeId, userId: world.userId };
}

const money = (type: string, n: number, timestamp: number, payload: object): OpSpec => ({
  type,
  entityType: 'money_entry',
  entityId: id(n),
  timestamp,
  payload: payload as Record<string, unknown>,
});

const count = (n: number, at: number) =>
  money('money.cash_counted', n, at, { counted: 100_000, note: '' });
const cashOut = (n: number, at: number): OpSpec => ({
  ...money('money.cash_moved', n, at, {
    kind: 'withdrawal',
    amount: 40_000,
    reason: 'Beli galon',
    account: null,
    category: null,
    receipt: null,
  }),
  schemaVersion: 3,
});

async function flagged(): Promise<string[]> {
  const rows = await db
    .selectFrom('conflicts')
    .select(['entityId', 'conflictKey', 'severity'])
    .where('conflictKey', '=', MONEY_CONFLICT_KEY.beforeCount)
    .execute();
  expect(rows.every((row) => row.severity === 'significant')).toBe(true);
  return rows.map((row) => row.entityId);
}

test('a cash out dated before a count it reached the server after is flagged for the owner', async () => {
  const s = await store(7101);
  await s.pushPc([count(0x10, T0 + 600_000)]);
  // The phone's clock says it happened ten minutes before the count; it arrives after it.
  await s.pushPhone([cashOut(0x11, T0 + 1_000)]);
  expect(await flagged()).toEqual([id(0x11)]);
});

test('one made after the count, or one that came in before it, is not', async () => {
  const s = await store(7102);
  await s.pushPhone([cashOut(0x20, T0 + 1_000)]);
  await s.pushPc([count(0x21, T0 + 600_000)]);
  await s.pushPhone([cashOut(0x22, T0 + 700_000)]);
  expect(await flagged()).toEqual([]);
});

test('a cash move voided before it synced moves no count, so it is not flagged', async () => {
  const s = await store(7104);
  await s.pushPc([count(0x40, T0 + 600_000)]);
  await s.pushPhone([
    cashOut(0x41, T0 + 1_000),
    money('money.cash_move_voided', 0x41, T0 + 2_000, { reason: 'Salah ketik' }),
  ]);
  expect(await flagged()).toEqual([]);
});

test('a count of one drawer is moved only by late changes to that drawer', async () => {
  const s = await store(7103);
  const back = `account:${id(0x30)}`;
  await s.drawer(id(0x30));
  await s.pushPc([
    money('money.cash_counted', 0x31, T0 + 600_000, { counted: 0, note: '', drawer: back }),
  ]);
  // Both dated before that count and arriving after it: only the one from that drawer moved it.
  await s.pushPhone([
    cashOut(0x32, T0 + 1_000),
    { ...cashOut(0x33, T0 + 2_000), payload: { ...cashOut(0, 0).payload, drawer: back } },
  ]);
  expect(await flagged()).toEqual([id(0x33)]);
});

test('a kasbon given from the drawer, dated before a count it reached the server after, is flagged', async () => {
  const s = await store(7105);
  const staff = id(0x50);
  await s.staff(staff);
  await s.pushPc([count(0x51, T0 + 600_000)]);
  await s.pushPhone([
    {
      ...money('money.kasbon_granted', 0x52, T0 + 1_000, { amount: 40_000, account: 'cash' }),
      schemaVersion: 2,
    },
    {
      type: 'pay.advance_granted',
      entityType: 'pay_advance',
      entityId: id(0x52),
      timestamp: T0 + 1_000,
      schemaVersion: 2,
      payload: {
        userId: staff,
        amount: 40_000,
        account: 'cash',
        reason: 'Sekolah',
        installment: 10_000,
      },
    },
  ]);
  expect(await flagged()).toEqual([id(0x52)]);
});

// `money:no_record`: money a kasbon, a repayment or a supplier payment moved that came with no record
// of it (refused, or never sent) stands alone in Kas, so the owner is asked to look at it.
async function withoutRecord(): Promise<string[]> {
  const rows = await db
    .selectFrom('conflicts')
    .select(['entityId', 'severity', 'status'])
    .where('conflictKey', '=', MONEY_CONFLICT_KEY.noRecord)
    .orderBy('entityId')
    .execute();
  expect(rows.every((row) => row.severity === 'significant' && row.status === 'surfaced')).toBe(
    true,
  );
  return rows.map((row) => row.entityId);
}

test('kasbon money with its kasbon is not flagged; money that came alone is, and so is its cancel', async () => {
  const s = await store(7106);
  const staff = id(0x60);
  await s.staff(staff);
  const grant = (n: number): OpSpec => ({
    type: 'pay.advance_granted',
    entityType: 'pay_advance',
    entityId: id(n),
    timestamp: T0 + 1_000,
    schemaVersion: 2,
    payload: {
      userId: staff,
      amount: 40_000,
      account: 'cash',
      reason: 'Sekolah',
      installment: 10_000,
    },
  });
  const kasbon = (n: number): OpSpec => ({
    ...money('money.kasbon_granted', n, T0 + 1_000, { amount: 40_000, account: 'cash' }),
    schemaVersion: 2,
  });
  const cancel = (n: number): OpSpec => ({
    ...money('money.kasbon_granted_voided', n, T0 + 2_000, { reason: 'Salah catat' }),
    schemaVersion: 2,
  });
  await s.pushPhone([kasbon(0x61), grant(0x61), kasbon(0x62)]);
  expect(await withoutRecord()).toEqual([id(0x62)]);
  // Its cancel came with the kasbon's own; the other's cancel came alone.
  await s.pushPhone([
    cancel(0x61),
    {
      type: 'pay.advance_voided',
      entityType: 'pay_advance',
      entityId: id(0x61),
      timestamp: T0 + 2_000,
      schemaVersion: 2,
      payload: { reason: 'Salah catat' },
    },
    cancel(0x62),
  ]);
  // One flag per money change: the money and its cancel are two.
  const flaggedOps = await db
    .selectFrom('conflicts')
    .select('opAId')
    .where('conflictKey', '=', MONEY_CONFLICT_KEY.noRecord)
    .execute();
  expect(flaggedOps).toHaveLength(2);
  expect(await withoutRecord()).toEqual([id(0x62), id(0x62)]);
});

test('supplier money that came without its supplier payment is flagged', async () => {
  const s = await store(7107);
  await s.pushPhone([
    {
      ...money('money.supplier_paid', 0x70, T0 + 1_000, { amount: 250_000, account: 'cash' }),
      schemaVersion: 2,
    },
  ]);
  expect(await withoutRecord()).toEqual([id(0x70)]);
});

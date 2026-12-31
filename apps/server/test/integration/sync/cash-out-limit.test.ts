// A store cost above the store's limit for a day needs a store owner: the server refuses a counter's
// pushed cost above it unless the owner approved that very record first, so a tampered device cannot
// spend a large sum alone. Drawer cash for the owner is taken as recorded: an owner confirms it. Real Postgres, the production modules.
import { type DB, type ForTenant, type TenantDb } from '@bolusi/db-server';
import { createTestDatabase } from '@bolusi/db-server/testing';
import { MONEY_APPROVAL_KIND, MONEY_PERMISSION } from '@bolusi/modules/money';
import type { MediaRef } from '@bolusi/schemas';
import { ChainBuilder, makeWorld, type ChainWorld } from '@bolusi/test-support';
import { sql, type Kysely } from 'kysely';
import { afterEach, beforeEach, expect, inject, test } from 'vitest';

import { resolveDeps } from '../../../src/deps.js';
import { serverCryptoPort } from '../../../src/oplog/crypto.js';
import { processPushBatch } from '../../../src/oplog/pipeline.js';
import type { OplogPipelineDeps } from '../../../src/oplog/types.js';
import { grantRole, provenIdentity, seedWorld } from '../oplog/helpers.js';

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
  `01920000-0000-7000-8000-0000000f${n.toString(16).padStart(4, '0')}`;

/** A cashier who may move cash, and nothing an owner decides. */
async function cashier(seed: number): Promise<{ world: ChainWorld; builder: ChainBuilder }> {
  const world = makeWorld(seed, serverCryptoPort);
  const builder = new ChainBuilder(world, serverCryptoPort, NOW - 60_000);
  await seedWorld(db, world, { lastSeq: 1, lastHash: builder.genesis().hash, grants: 'none' });
  await grantRole(db, {
    tenantId: world.tenantId,
    userId: world.userId,
    roleId: id(1),
    roleName: 'cashier',
    permissionIds: [MONEY_PERMISSION.read, MONEY_PERMISSION.moveCash],
  });
  return { world, builder };
}

/** A receipt photo taken on this world's device, as a store cost carries it. */
function receiptOf(world: ChainWorld, n: number): MediaRef {
  return {
    mediaId: id(0x500 + n),
    // Each its own photo: one nota on two costs is refused.
    sha256: n.toString(16).padStart(64, 'e'),
    mime: 'image/jpeg',
    type: 'image',
    sizeBytes: 40_000,
    capturedAt: NOW - 90_000,
    location: null,
    userId: world.userId,
    deviceId: world.deviceId,
  };
}

async function push(
  world: ChainWorld,
  builder: ChainBuilder,
  moves: [number, object][],
  schemaVersion = 3,
  proven = true,
) {
  const deps = resolveDeps({ forTenant: forTenantOn(db), now: () => NOW });
  const pipeline: OplogPipelineDeps = {
    forTenant: deps.forTenant,
    crypto: deps.serverCrypto,
    now: deps.now,
    newId: deps.newOpLogId,
    registry: deps.opRegistry,
    projections: deps.projections,
  };
  const ops = moves.map(([n, payload]) =>
    builder.append({
      type: 'money.cash_moved',
      entityType: 'money_entry',
      entityId: id(n),
      schemaVersion,
      payload: {
        reason: 'Bayar listrik',
        account: null,
        category: null,
        receipt: (payload as { kind?: string }).kind === 'expense' ? receiptOf(world, n) : null,
        ...payload,
      } as Record<string, unknown>,
    }),
  );
  // A shared device proves a person's decision only with the session their approval PIN opened.
  const identity = proven
    ? await provenIdentity(db, world)
    : { deviceId: world.deviceId, tenantId: world.tenantId, personSessions: [] };
  return (await processPushBatch(pipeline, identity, ops)).results;
}

const refusedAboveLimit = expect.objectContaining({
  status: 'rejected',
  reason: 'money.refusal.cashOutNeedsApproval',
});
const accepted = expect.objectContaining({ status: 'accepted' });

test("an owner's cash-out is their decision: a shared device without their PIN is refused, within the limit too", async () => {
  const { world, builder } = await cashier(7109);
  await grantRole(db, {
    tenantId: world.tenantId,
    userId: world.userId,
    roleId: id(2),
    roleName: 'store_owner',
    permissionIds: [MONEY_PERMISSION.manageAccounts],
  });
  const needsPin = expect.objectContaining({
    status: 'rejected',
    reason: 'platform.refusal.decisionNeedsPin',
  });
  expect(
    await push(world, builder, [[70, { kind: 'withdrawal', amount: 100_000 }]], 3, false),
  ).toEqual([needsPin]);
  // Change money put in is no cash-out.
  expect(await push(world, builder, [[71, { kind: 'float', amount: 100_000 }]], 3, false)).toEqual([
    accepted,
  ]);
  // Their PIN checked on this device: any amount.
  expect(await push(world, builder, [[72, { kind: 'withdrawal', amount: 2_000_000 }]])).toEqual([
    accepted,
  ]);
});

test('a counter cost above the limit is refused, and cash for the owner accepted whatever its size', async () => {
  const { world, builder } = await cashier(7101);
  const results = await push(world, builder, [
    [10, { kind: 'expense', amount: 500_000 }],
    [11, { kind: 'expense', amount: 1 }],
    [12, { kind: 'withdrawal', amount: 2_000_000 }],
    [13, { kind: 'float', amount: 2_000_000 }],
  ]);
  expect(results).toEqual([accepted, refusedAboveLimit, accepted, accepted]);
});

test('costs add up over the store day whatever drawer they leave, so a split one is refused', async () => {
  const { world, builder } = await cashier(7103);
  await db
    .insertInto('moneyAccounts')
    .values({
      id: id(0x90),
      tenantId: world.tenantId,
      storeId: world.storeId,
      kind: 'drawer',
      name: 'Laci aksesoris',
      active: 1,
      storeIdsJson: null,
      roleIdsJson: '[]',
      createdAt: BigInt(NOW),
      updatedBy: world.userId,
      updatedAt: BigInt(NOW),
    })
    .execute();
  const drawer = `account:${id(0x90)}`;
  const results = await push(world, builder, [
    [20, { kind: 'expense', amount: 300_000 }],
    [21, { kind: 'expense', amount: 300_000 }],
    [22, { kind: 'expense', amount: 300_000, drawer }],
    // Cash handed to the owner is no cost.
    [23, { kind: 'withdrawal', amount: 400_000 }],
    [24, { kind: 'expense', amount: 200_000, drawer }],
  ]);
  expect(results).toEqual([accepted, refusedAboveLimit, refusedAboveLimit, accepted, accepted]);
});

test('a cost dated back to yesterday still counts today’s', async () => {
  const { world, builder } = await cashier(7104);
  const today = await push(world, builder, [[30, { kind: 'expense', amount: 400_000 }]]);
  expect(today).toEqual([accepted]);
  // A phone clock set back a day: the server judges it with what was taken out on the day it came.
  const earlier = builder.append({
    type: 'money.cash_moved',
    entityType: 'money_entry',
    entityId: id(31),
    schemaVersion: 3,
    timestamp: NOW - 86_400_000,
    payload: {
      kind: 'expense',
      amount: 400_000,
      reason: 'Beli galon',
      account: null,
      category: null,
      receipt: receiptOf(world, 31),
    },
  });
  const deps = resolveDeps({ forTenant: forTenantOn(db), now: () => NOW });
  const results = (
    await processPushBatch(
      {
        forTenant: deps.forTenant,
        crypto: deps.serverCrypto,
        now: deps.now,
        newId: deps.newOpLogId,
        registry: deps.opRegistry,
        projections: deps.projections,
      },
      await provenIdentity(db, world),
      [earlier],
    )
  ).results;
  expect(results).toEqual([refusedAboveLimit]);
});

test("the owner's own limit for the store counts, read back from Postgres", async () => {
  const { world, builder } = await cashier(7102);
  await db
    .insertInto('moneyCostLimits')
    .values({
      storeId: world.storeId,
      tenantId: world.tenantId,
      amount: 1_000_000n,
      updatedBy: world.userId,
      updatedAt: BigInt(NOW),
    })
    .execute();
  const results = await push(world, builder, [
    [20, { kind: 'expense', amount: 900_000 }],
    [21, { kind: 'expense', amount: 1_000_001 }],
  ]);
  expect(results).toEqual([accepted, refusedAboveLimit]);
});

test('an approved request lets the counter record exactly that cash-out', async () => {
  const { world, builder } = await cashier(7103);
  const approved = (entry: number, input: object, status = 'approved') => ({
    id: id(100 + entry),
    tenantId: world.tenantId,
    storeId: world.storeId,
    kind: MONEY_APPROVAL_KIND.cashOut,
    targetType: 'money_entry',
    targetId: id(entry),
    inputJson: JSON.stringify({ entryId: id(entry), reason: 'Bayar listrik', ...input }),
    amount: 800_000n,
    reason: 'Tagihan bulan ini',
    basis: `${id(entry)}|open`,
    requestedBy: world.userId,
    requestedAt: BigInt(NOW - 120_000),
    status,
    decidedBy: status === 'approved' ? world.userId : null,
    decidedAt: status === 'approved' ? BigInt(NOW - 100_000) : null,
    note: null,
  });
  await db
    .insertInto('approvalRequests')
    .values([
      approved(30, { kind: 'expense', amount: 800_000, drawer: 'cash' }),
      approved(31, { kind: 'expense', amount: 800_000, drawer: 'cash' }),
      approved(32, { kind: 'expense', amount: 800_000, drawer: 'cash' }, 'pending'),
    ])
    .execute();
  const results = await push(world, builder, [
    [30, { kind: 'expense', amount: 800_000 }],
    // More than approved, or a record nobody approved yet.
    [31, { kind: 'expense', amount: 800_001 }],
    [32, { kind: 'expense', amount: 800_000 }],
  ]);
  expect(results).toEqual([accepted, refusedAboveLimit, refusedAboveLimit]);
});

test('a store cost without its receipt photo is refused, and so is any push of an older version', async () => {
  const { world, builder } = await cashier(7104);
  const results = await push(world, builder, [
    [40, { kind: 'expense', amount: 10_000, receipt: null }],
    [41, { kind: 'withdrawal', amount: 10_000 }],
    [42, { kind: 'expense', amount: 10_000 }],
  ]);
  expect(results).toEqual([
    expect.objectContaining({ status: 'rejected', reason: 'money.refusal.receiptRequired' }),
    accepted,
    accepted,
  ]);
  const stored = await forTenantOn(db)(world.tenantId, (tdb) =>
    tdb
      .selectFrom('moneyEntries')
      .select(['id', 'receiptJson'])
      .where('id', 'in', [id(41), id(42)])
      .orderBy('id')
      .execute(),
  );
  expect(stored.map((row) => row.receiptJson === null)).toEqual([true, false]);
  expect(JSON.parse(stored[1]!.receiptJson!)).toEqual(receiptOf(world, 42));

  // An app from before receipts sends v2: never accepted again, whatever it carries.
  const { world: old, builder: oldBuilder } = await cashier(7105);
  const legacy = await push(old, oldBuilder, [[43, { kind: 'withdrawal', amount: 10_000 }]], 2);
  expect(legacy).toEqual([expect.objectContaining({ status: 'rejected' })]);
});

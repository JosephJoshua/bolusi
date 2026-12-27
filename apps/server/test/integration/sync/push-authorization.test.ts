// The server is the authority on who may do what: every pushed op is checked against its type's
// declared permission and the author's roles in the SERVER directory, through the production
// registry and pipeline on real PostgreSQL (owner decision, 2026-10-26).
//
// Also pinned here: a refused op still spends its place in the device chain, so the device's later
// ops keep syncing, and a re-push of a refused op gets the same answer.
//
// Falsification: drop the authorization step from pipeline.ts and the refusal tests go green-to-red
// (the technician's cancel is accepted). Drop `refuse`'s head advance and every "keeps syncing" test
// fails with CHAIN_GAP.
import { createHash } from 'node:crypto';

import { type DB, type ForTenant, type TenantDb } from '@bolusi/db-server';
import { createTestDatabase } from '@bolusi/db-server/testing';
import { ChainBuilder, makeWorld, type ChainWorld } from '@bolusi/test-support';
import { sql, type Kysely } from 'kysely';
import { afterEach, beforeEach, describe, expect, inject, test } from 'vitest';

import { resolveDeps } from '../../../src/deps.js';
import { DEFAULT_ROLES, type RoleKey } from '../../../src/identity/permissions.js';
import { serverCryptoPort } from '../../../src/oplog/crypto.js';
import { processPushBatch } from '../../../src/oplog/pipeline.js';
import { createDecisionProofs, sealDecisionSessions } from '../../../src/oplog/steps/decision.js';
import type { OplogPipelineDeps } from '../../../src/oplog/types.js';
import {
  readAnomalies,
  readOps,
  seedDevice,
  seedRepairTicket,
  seedUser,
  seedWorld,
  provenIdentity,
  testId,
} from '../oplog/helpers.js';

let db: Kysely<DB>;
let appForTenant: ForTenant;
let closeDb: (() => Promise<void>) | undefined;

function forTenantOn(handle: Kysely<DB>): ForTenant {
  return <T>(tenantId: string, fn: (tdb: TenantDb) => Promise<T>) =>
    handle.transaction().execute(async (trx) => {
      await sql`SET LOCAL ROLE bolusi_app`.execute(trx);
      await sql`SELECT set_config('app.tenant_id', ${tenantId}, true)`.execute(trx);
      return fn(trx);
    });
}

function productionDeps(): OplogPipelineDeps {
  const deps = resolveDeps({ forTenant: appForTenant, now: () => 1_726_100_000_000 });
  return {
    forTenant: deps.forTenant,
    crypto: deps.serverCrypto,
    now: deps.now,
    newId: deps.newOpLogId,
    registry: deps.opRegistry,
    projections: deps.projections,
  };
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
  appForTenant = forTenantOn(db);
}, 120_000);

afterEach(async () => {
  await closeDb?.();
  closeDb = undefined;
});

/** An enrolled device whose user holds NO role yet; each test grants exactly what it needs. */
async function setupWorld(seed: number): Promise<{ world: ChainWorld; builder: ChainBuilder }> {
  const world = makeWorld(seed, serverCryptoPort);
  const builder = new ChainBuilder(world, serverCryptoPort);
  const genesis = builder.genesis();
  await seedWorld(db, world, { lastSeq: 1, lastHash: genesis.hash, grants: 'none' });
  await seedRepairTicket(db, world, TICKET);
  return { world, builder };
}

/** Grant `userId` the provisioned default role `key` (its real permission set) in one store. */
async function grantDefaultRole(
  world: ChainWorld,
  userId: string,
  key: RoleKey,
  storeId: string | null,
  roleSeed: number,
): Promise<string> {
  const def = DEFAULT_ROLES.find((role) => role.key === key)!;
  const roleId = testId(roleSeed);
  await db
    .insertInto('roles')
    .values({
      id: roleId,
      tenantId: world.tenantId,
      name: key,
      scopeType: def.scopeType,
      isSystemDefault: true,
      createdAt: 1_726_000_000_000n,
    })
    .execute();
  await db
    .insertInto('rolePermissions')
    .values(
      def.permissionIds.map((permissionId) => ({ roleId, permissionId, tenantId: world.tenantId })),
    )
    .execute();
  await db
    .insertInto('userRoles')
    .values({ tenantId: world.tenantId, userId, roleId, storeId })
    .execute();
  return roleId;
}

const TICKET = '01920000-0000-7000-8000-0000000d0001';

function cancel(builder: ChainBuilder, userId?: string) {
  return builder.append({
    type: 'repair.ticket_cancelled',
    schemaVersion: 2,
    entityType: 'repair_ticket',
    entityId: TICKET,
    payload: { reason: 'Pelanggan batal', fee: 0, standardFee: 0 },
    ...(userId === undefined ? {} : { userId }),
  });
}

/** A cashier's op: declining a proposed price change. */
/** A cashier's own price change (repair.quote_change), on a fresh line each time. */
function changePrice(builder: ChainBuilder, n: number) {
  return builder.append({
    type: 'repair.quote_changed',
    entityType: 'repair_ticket',
    entityId: TICKET,
    schemaVersion: 2,
    payload: {
      lineId: `01920000-0000-7000-8000-0000000d00${n.toString().padStart(2, '0')}`,
      kind: 'part',
      description: 'LCD',
      amount: 100_000,
      reason: 'Ganti LCD',
      customerAgreed: true,
      fromProposal: false,
      waitsForCustomer: false,
    },
  });
}

function startWork(builder: ChainBuilder, userId?: string) {
  return builder.append({
    type: 'repair.work_started',
    entityType: 'repair_ticket',
    entityId: TICKET,
    schemaVersion: 2,
    payload: {},
    ...(userId === undefined ? {} : { userId }),
  });
}

async function push(world: ChainWorld, ops: Parameters<typeof processPushBatch>[2]) {
  return processPushBatch(productionDeps(), await provenIdentity(db, world), ops);
}

async function refusedRows(tenantId: string) {
  return db
    .selectFrom('refusedOperations')
    .select(['id', 'code', 'userId', 'type'])
    .where('tenantId', '=', tenantId)
    .execute();
}

describe('every pushed op is authorized against the server directory', () => {
  test('a technician cannot cancel a repair: refused PERMISSION_DENIED, never logged or folded', async () => {
    const { world, builder } = await setupWorld(3201);
    await grantDefaultRole(world, world.userId, 'technician', world.storeId, 3201);
    const op = cancel(builder);

    const result = await push(world, [op]);

    expect(result.results[0]).toMatchObject({
      status: 'rejected',
      code: 'PERMISSION_DENIED',
      reason: expect.stringContaining('repair.cancel'),
    });
    expect(await readOps(db, world.tenantId)).toEqual([]);
    expect(await refusedRows(world.tenantId)).toEqual([
      { id: op.id, code: 'PERMISSION_DENIED', userId: world.userId, type: op.type },
    ]);
    // A role change while offline is not tampering: no device alarm.
    expect(await readAnomalies(db, world.deviceId)).toEqual([]);
  });

  test('positive control: the same op from a store owner in this store is accepted', async () => {
    const { world, builder } = await setupWorld(3202);
    await grantDefaultRole(world, world.userId, 'store_owner', world.storeId, 3202);

    const result = await push(world, [cancel(builder)]);

    expect(result.results[0]).toMatchObject({ status: 'accepted' });
  });

  test('a cashier may no longer cancel, nor set the store’s cancellation fees', async () => {
    // Counter staff kept customers' cash by cancelling (product-scope.md, "Cancelling a servisan").
    const { world, builder } = await setupWorld(3207);
    await grantDefaultRole(world, world.userId, 'cashier', world.storeId, 3207);
    const cancelled = cancel(builder);
    const fees = builder.append({
      type: 'repair.store_cancel_fees_changed',
      schemaVersion: 2,
      entityType: 'repair_store_cancel_fees',
      entityId: world.storeId,
      payload: { beforeWork: 0, afterWork: 0, unrepairable: 0 },
    });

    const result = await push(world, [cancelled, fees]);

    expect(result.results.map((r) => ('code' in r ? r.code : r.status))).toEqual([
      'PERMISSION_DENIED',
      'PERMISSION_DENIED',
    ]);
  });

  test('only an owner may correct a down payment: a cashier’s lower figure is refused', async () => {
    // Recording less than the customer paid is how a down payment would go missing.
    const { world, builder } = await setupWorld(3208);
    await grantDefaultRole(world, world.userId, 'cashier', world.storeId, 3208);
    const owner = testId(32081);
    await seedUser(db, world.tenantId, owner);
    await grantDefaultRole(world, owner, 'store_owner', world.storeId, 32082);
    const correct = (userId?: string) =>
      builder.append({
        type: 'repair.down_payment_corrected',
        entityType: 'repair_ticket',
        entityId: TICKET,
        payload: { amount: 10_000, reason: 'Salah ketik' },
        ...(userId === undefined ? {} : { userId }),
      });

    const result = await push(world, [correct(), correct(owner)]);

    expect(result.results[0]).toMatchObject({
      status: 'rejected',
      code: 'PERMISSION_DENIED',
      reason: expect.stringContaining('repair.correct_down_payment'),
    });
    expect(result.results[1]).toMatchObject({ status: 'accepted' });
  });

  test('a store-owner grant in ANOTHER store does not authorize this store', async () => {
    const { world, builder } = await setupWorld(3203);
    const otherStore = testId(32031);
    await db
      .insertInto('stores')
      .values({ id: otherStore, tenantId: world.tenantId, name: 'other', createdAt: 1n })
      .execute();
    await grantDefaultRole(world, world.userId, 'store_owner', otherStore, 3203);

    const result = await push(world, [cancel(builder)]);

    expect(result.results[0]).toMatchObject({ status: 'rejected', code: 'PERMISSION_DENIED' });
  });

  test('a tenant-wide main_owner grant authorizes every store', async () => {
    const { world, builder } = await setupWorld(3204);
    await grantDefaultRole(world, world.userId, 'main_owner', null, 3204);

    const result = await push(world, [cancel(builder)]);

    expect(result.results[0]).toMatchObject({ status: 'accepted' });
  });

  test('a role removed on the server before the push is honoured: the next op is refused', async () => {
    const { world, builder } = await setupWorld(3205);
    const roleId = await grantDefaultRole(world, world.userId, 'cashier', world.storeId, 3205);
    expect((await push(world, [startWork(builder)])).results[0]).toMatchObject({
      status: 'rejected',
      code: 'PERMISSION_DENIED',
    });
    expect((await push(world, [changePrice(builder, 1)])).results[0]).toMatchObject({
      status: 'accepted',
    });

    await db.deleteFrom('userRoles').where('roleId', '=', roleId).execute();

    expect((await push(world, [changePrice(builder, 2)])).results[0]).toMatchObject({
      status: 'rejected',
      code: 'PERMISSION_DENIED',
    });
  });

  test('an op attributed to a member who holds the permission is judged by THAT user, not the device', async () => {
    const { world, builder } = await setupWorld(3206);
    const ownerId = testId(32061);
    await seedUser(db, world.tenantId, ownerId);
    await grantDefaultRole(world, ownerId, 'store_owner', world.storeId, 3206);
    await grantDefaultRole(world, world.userId, 'technician', world.storeId, 32062);

    const result = await push(world, [cancel(builder, ownerId), cancel(builder)]);

    expect(result.results.map((r) => r.status)).toEqual(['accepted', 'rejected']);
  });
});

describe('an op is credited only to an employee of the device`s store', () => {
  /** A user of this tenant who works ONLY at a new other store. */
  async function outsider(world: ChainWorld, seed: number): Promise<string> {
    const otherStore = testId(seed);
    await db
      .insertInto('stores')
      .values({ id: otherStore, tenantId: world.tenantId, name: 'other', createdAt: 1n })
      .execute();
    const userId = testId(seed + 1);
    await db
      .insertInto('users')
      .values({ id: userId, tenantId: world.tenantId, name: 'outsider', createdAt: 1n })
      .execute();
    await db
      .insertInto('userStores')
      .values({ userId, storeId: otherStore, tenantId: world.tenantId })
      .execute();
    return userId;
  }

  test('borrowing a main owner who does not work at this store is refused', async () => {
    // Falsification: without the store-membership rule the owner's tenant-wide grant passes and a
    // technician's device cancels the repair in the owner's name.
    const { world, builder } = await setupWorld(3240);
    await grantDefaultRole(world, world.userId, 'technician', world.storeId, 3240);
    const owner = await outsider(world, 32401);
    await grantDefaultRole(world, owner, 'main_owner', null, 32403);

    const result = await push(world, [cancel(builder, owner)]);

    expect(result.results[0]).toMatchObject({
      status: 'rejected',
      code: 'PERMISSION_DENIED',
      reason: expect.stringContaining('does not work at this store'),
    });
    // Positive control: the same owner, once they work here, may cancel.
    await db
      .insertInto('userStores')
      .values({ userId: owner, storeId: world.storeId, tenantId: world.tenantId })
      .execute();
    expect((await push(world, [cancel(builder, owner)])).results[0]).toMatchObject({
      status: 'accepted',
    });
  });

  test('unlocking the PIN of an employee of another store needs the grant there too', async () => {
    const { world, builder } = await setupWorld(3241);
    await grantDefaultRole(world, world.userId, 'store_owner', world.storeId, 3241);
    const colleague = testId(32413);
    await seedUser(db, world.tenantId, colleague); // before the other store exists: works here only
    const elsewhere = await outsider(world, 32411);
    const unlock = (target: string) =>
      builder.append({
        type: 'auth.pin_lockout_cleared',
        entityType: 'user_credential',
        entityId: target,
        payload: {},
      });

    const result = await push(world, [unlock(elsewhere), unlock(colleague)]);

    expect(result.results[0]).toMatchObject({
      status: 'rejected',
      code: 'PERMISSION_DENIED',
      reason: expect.stringContaining('every store of the target'),
    });
    // Positive control: a colleague at this store.
    expect(result.results[1]).toMatchObject({ status: 'accepted' });
  });
});

describe('a deactivated author is refused for every op type, permission-free ones included', () => {
  test('a session switch by a deactivated user is refused, an active user`s is accepted', async () => {
    // Joseph (2026-10-26): refuse ALL of a deactivated employee's unsynced changes. A runtime-written
    // type declares no permission, so without the active-author rule it would slip through.
    const { world, builder } = await setupWorld(3230);
    const formerId = testId(32301);
    await seedUser(db, world.tenantId, formerId, 'deactivated');
    const switchTo = (userId?: string) =>
      builder.append({
        type: 'auth.user_switched',
        entityType: 'auth_session',
        payload: { previousSessionId: null, previousUserId: null },
        ...(userId === undefined ? {} : { userId }),
      });

    const result = await push(world, [switchTo(formerId), switchTo()]);

    expect(result.results[0]).toMatchObject({
      status: 'rejected',
      code: 'PERMISSION_DENIED',
      reason: expect.stringContaining('no longer active'),
    });
    expect(result.results[1]).toMatchObject({ status: 'accepted' });
  });
});

describe('sign-in records stay with the device and the person they are about', () => {
  test('only the device a sign-in was opened on ends it; another device of the store is refused', async () => {
    const { world, builder } = await setupWorld(3240);
    const opened = builder.append({
      type: 'auth.user_switched',
      entityType: 'auth_session',
      payload: { previousSessionId: null, previousUserId: null },
    });
    expect((await push(world, [opened])).results[0]).toMatchObject({ status: 'accepted' });

    // A second device of the same store, with the same person signed in there.
    const other = {
      ...makeWorld(3241, serverCryptoPort),
      tenantId: world.tenantId,
      storeId: world.storeId,
      userId: world.userId,
    };
    const otherBuilder = new ChainBuilder(other, serverCryptoPort);
    const genesis = otherBuilder.genesis();
    await seedDevice(db, other, { lastSeq: 1, lastHash: genesis.hash });
    const end = (on: ChainBuilder) =>
      on.append({
        type: 'auth.session_ended',
        entityType: 'auth_session',
        entityId: opened.entityId,
        payload: { reason: 'manual_lock' },
      });

    expect((await push(other, [end(otherBuilder)])).results[0]).toMatchObject({
      status: 'rejected',
      code: 'SCOPE_VIOLATION',
    });
    expect((await push(world, [end(builder)])).results[0]).toMatchObject({ status: 'accepted' });
    const session = await db
      .selectFrom('authSessions')
      .select(['endedAt'])
      .where('id', '=', opened.entityId)
      .executeTakeFirstOrThrow();
    expect(session.endedAt).not.toBeNull();
  });

  test('a PIN lockout is recorded only as the person whose PIN it was', async () => {
    const { world, builder } = await setupWorld(3242);
    const colleague = testId(32421);
    await seedUser(db, world.tenantId, colleague);
    const lockout = (entityId: string) =>
      builder.append({
        type: 'auth.pin_locked_out',
        entityType: 'user_credential',
        entityId,
        payload: { consecutiveFailures: 10, windowStartedAt: 1_726_000_000_000 },
        source: 'system',
      });

    const result = await push(world, [lockout(colleague), lockout(world.userId)]);

    expect(result.results[0]).toMatchObject({ status: 'rejected', code: 'SCOPE_VIOLATION' });
    expect(result.results[1]).toMatchObject({ status: 'accepted' });
  });
});

test('a device cannot write as the system on a servisan', async () => {
  const { world, builder } = await setupWorld(3243);
  await grantDefaultRole(world, world.userId, 'store_owner', world.storeId, 3243);
  const forged = builder.append({
    type: 'repair.price_change_asked',
    entityType: 'repair_ticket',
    entityId: TICKET,
    payload: { lineIds: [testId(32431)] },
    source: 'system',
  });
  expect((await push(world, [forged])).results[0]).toMatchObject({
    status: 'rejected',
    code: 'SCOPE_VIOLATION',
  });
});

describe('a refused op does not stop the device syncing', () => {
  test('the ops after a refused one are accepted, in the same batch and in the next', async () => {
    const { world, builder } = await setupWorld(3210);
    const ownerId = testId(32101);
    await seedUser(db, world.tenantId, ownerId);
    await grantDefaultRole(world, ownerId, 'store_owner', world.storeId, 3210);
    await grantDefaultRole(world, world.userId, 'technician', world.storeId, 32102);

    const refused = cancel(builder); // technician: no repair.cancel
    const sameBatch = startWork(builder); // technician: repair.work
    const first = await push(world, [refused, sameBatch]);
    const nextBatch = await push(world, [cancel(builder, ownerId)]);

    expect(first.results.map((r) => r.status)).toEqual(['rejected', 'accepted']);
    expect(nextBatch.results[0]).toMatchObject({ status: 'accepted' });
    const device = await db
      .selectFrom('devices')
      .select('lastSeq')
      .where('id', '=', world.deviceId)
      .executeTakeFirstOrThrow();
    expect(Number(device.lastSeq)).toBe(4);
  });

  test('a schema-invalid op spends its place too, so one bad payload cannot wedge a device', async () => {
    const { world, builder } = await setupWorld(3211);
    await grantDefaultRole(world, world.userId, 'store_owner', world.storeId, 3211);
    const bad = builder.append({
      type: 'repair.ticket_cancelled',
      schemaVersion: 2,
      entityType: 'repair_ticket',
      entityId: TICKET,
      payload: { reason: '', fee: 0, standardFee: 0 }, // reason must be non-empty
    });

    const result = await push(world, [bad, cancel(builder)]);

    expect(result.results.map((r) => ('code' in r ? r.code : r.status))).toEqual([
      'SCHEMA_INVALID',
      'accepted',
    ]);
  });

  test('an op naming a record kind its type does not write is refused SCHEMA_INVALID', async () => {
    // A cancel aimed at a customer row would fold, and conflict-match, against the wrong records.
    const { world, builder } = await setupWorld(3214);
    await grantDefaultRole(world, world.userId, 'store_owner', world.storeId, 3214);
    const misfiled = builder.append({
      type: 'repair.ticket_cancelled',
      schemaVersion: 2,
      entityType: 'repair_customer',
      entityId: TICKET,
      payload: { reason: 'Pelanggan batal', fee: 0, standardFee: 0 },
    });

    const result = await push(world, [misfiled, cancel(builder)]);

    expect(result.results[0]).toMatchObject({
      status: 'rejected',
      code: 'SCHEMA_INVALID',
      reason: expect.stringContaining('repair_customer'),
    });
    expect(result.results[1]).toMatchObject({ status: 'accepted' });
  });

  test('re-pushing a batch whose response was lost gives the same answers, with no tamper alarm', async () => {
    const { world, builder } = await setupWorld(3212);
    await grantDefaultRole(world, world.userId, 'technician', world.storeId, 3212);
    const batch = [cancel(builder), startWork(builder)];

    const first = await push(world, batch);
    const retry = await push(world, batch);

    expect(retry.results).toEqual([first.results[0], { id: batch[1]!.id, status: 'duplicate' }]);
    expect(await readAnomalies(db, world.deviceId)).toEqual([]);
    expect(await refusedRows(world.tenantId)).toHaveLength(1);
  });

  test('a different op reusing a refused op id is not answered from the refusal', async () => {
    const { world, builder } = await setupWorld(3213);
    await grantDefaultRole(world, world.userId, 'technician', world.storeId, 3213);
    const refused = cancel(builder);
    await push(world, [refused]);

    // Same id, different content, re-signed at the same position: it must go through validation
    // (and break the chain), not borrow the stored verdict.
    const impostor = { ...refused, hash: 'a'.repeat(64) };
    const result = await push(world, [impostor]);

    expect(result.results[0]).toMatchObject({ status: 'rejected' });
    expect(result.results[0]).not.toMatchObject({ code: 'PERMISSION_DENIED' });
  });

  test('a later refused op reusing a refused id is still answered, not a batch-wide 500', async () => {
    const { world, builder } = await setupWorld(3215);
    await grantDefaultRole(world, world.userId, 'technician', world.storeId, 3215);
    const first = cancel(builder);
    const reused = builder.append({
      id: first.id,
      type: 'repair.ticket_cancelled',
      schemaVersion: 2,
      entityType: 'repair_ticket',
      entityId: TICKET,
      payload: { reason: 'Lagi', fee: 0, standardFee: 0 },
    });

    const result = await push(world, [first, reused, startWork(builder)]);

    expect(result.results.map((r) => ('code' in r ? r.code : r.status))).toEqual([
      'PERMISSION_DENIED',
      'PERMISSION_DENIED',
      'accepted',
    ]);
  });
});

describe('a refusal can always be stored', () => {
  test('an unknown type carrying a NUL character is refused, not a batch-wide 500', async () => {
    const { world, builder } = await setupWorld(3250);
    await grantDefaultRole(world, world.userId, 'store_owner', world.storeId, 3250);
    const odd = builder.append({
      type: 'repair.ticket\u0000cancelled',
      entityType: 'repair_ticket',
      entityId: TICKET,
      payload: {},
    });

    const result = await push(world, [odd, cancel(builder)]);

    expect(result.results.map((r) => ('code' in r ? r.code : r.status))).toEqual([
      'UNKNOWN_TYPE',
      'accepted',
    ]);
  });
});

describe('every media ref in a payload is bound to the op signer', () => {
  function ref(world: ChainWorld, deviceId: string) {
    return {
      mediaId: '01920000-0000-7000-8000-0000000f00a1',
      sha256: 'e'.repeat(64),
      mime: 'image/jpeg',
      type: 'image',
      sizeBytes: 4_211,
      capturedAt: 1_726_000_000_000,
      location: null,
      userId: world.userId,
      deviceId,
    };
  }

  test('a handover citing another device`s signature capture is refused SCOPE_VIOLATION', async () => {
    // Falsification: the binding used to read only payload.mediaRef, so this reached the schema
    // and permission steps as an honest handover.
    const { world, builder } = await setupWorld(3220);
    await grantDefaultRole(world, world.userId, 'cashier', world.storeId, 3220);
    const other = makeWorld(3221, serverCryptoPort);
    const op = builder.append({
      type: 'repair.device_returned',
      entityType: 'repair_ticket',
      entityId: TICKET,
      payload: {
        handoverPhoto: ref(world, world.deviceId),
        signature: ref(world, other.deviceId),
        note: '',
      },
    });

    const result = await push(world, [op]);

    expect(result.results[0]).toMatchObject({
      status: 'rejected',
      code: 'SCOPE_VIOLATION',
      reason: expect.stringContaining('media ref deviceId'),
    });
  });
});

// Owner decision 2026-11-25: a shared device names an op's author on its own word, so its keys alone
// could record an owner's cancel or refund. A decision is accepted from it only with the author's
// person session, which the server opened after checking their PIN on that device.
//
// Falsification: drop step 9 (checkDecisionProof) from pipeline.ts and the unproven cancel and
// discount tests go green-to-red.
describe('a decision on a shared device needs its author’s PIN, checked by the server', () => {
  const pushWith = (
    world: ChainWorld,
    ops: Parameters<typeof processPushBatch>[2],
    sessions: string[],
  ) =>
    processPushBatch(
      productionDeps(),
      { deviceId: world.deviceId, tenantId: world.tenantId, personSessions: sessions },
      ops,
    );

  let sessionSeed = 0;
  async function sessionFor(
    world: ChainWorld,
    userId: string,
    options: {
      deviceId?: string;
      expiresAt?: bigint;
      revokedAt?: bigint;
      /** The device's last accepted position when it opened. */
      afterSeq?: bigint;
      /** A sign-in session, opened on the sign-in PIN: proves no decision. */
      signIn?: boolean;
    } = {},
  ): Promise<string> {
    const token = `bps_decision_${userId}_${options.deviceId ?? world.deviceId}_${String(options.expiresAt ?? 0n)}_${String(options.revokedAt ?? 0n)}_${String(options.signIn ?? false)}_${String(options.afterSeq ?? 0n)}`;
    await db
      .insertInto('personSessions')
      .values({
        id: testId(4_000 + (sessionSeed += 1)),
        tenantId: world.tenantId,
        deviceId: options.deviceId ?? world.deviceId,
        userId,
        tokenHash: createHash('sha256').update(token).digest('hex'),
        createdAt: 1_726_000_000_000n,
        expiresAt: options.expiresAt ?? 1_726_200_000_000n,
        revokedAt: options.revokedAt ?? null,
        provesDecisions: options.signIn !== true,
        afterSeq: options.afterSeq ?? (options.signIn === true ? null : 0n),
      })
      .execute();
    return token;
  }

  test('an owner’s cancel with no proof is refused, and the device keeps syncing', async () => {
    const { world, builder } = await setupWorld(3601);
    await grantDefaultRole(world, world.userId, 'store_owner', world.storeId, 3601);

    const result = await pushWith(world, [cancel(builder), startWork(builder)], []);

    expect(result.results[0]).toMatchObject({ status: 'rejected', code: 'PERMISSION_DENIED' });
    // Spent its chain place like any refusal: the next op is judged on its own.
    expect(result.results[1]?.status).not.toBe('rejected');
    expect(result.results[1]).not.toMatchObject({ code: 'CHAIN_GAP' });
  });

  test('the same cancel with the owner’s own session on this device is accepted', async () => {
    const { world, builder } = await setupWorld(3602);
    await grantDefaultRole(world, world.userId, 'store_owner', world.storeId, 3602);
    const proof = await sessionFor(world, world.userId);

    const result = await pushWith(world, [cancel(builder)], [proof]);

    expect(result.results[0]).toMatchObject({ status: 'accepted' });
  });

  // `pay.attendance` is everyday work, but a clock nobody saw is its author's decision.
  test('a forgotten clock added at the counter takes the PIN too', async () => {
    const { world, builder } = await setupWorld(3607);
    await grantDefaultRole(world, world.userId, 'store_owner', world.storeId, 3607);
    const cashier = testId(3617);
    await seedUser(db, world.tenantId, cashier);
    await grantDefaultRole(world, cashier, 'cashier', world.storeId, 3627);
    const add = (at: number) =>
      builder.append({
        type: 'pay.clock_corrected',
        entityType: 'pay_clock_correction',
        entityId: testId(3637 + at),
        payload: { userId: cashier, kind: 'in', at: 1_726_000_000_000 - at, note: 'Lupa absen' },
      });

    const unproven = await pushWith(world, [add(1)], []);
    expect(unproven.results[0]).toMatchObject({
      status: 'rejected',
      reason: 'platform.refusal.decisionNeedsPin',
    });

    const proof = await sessionFor(world, world.userId, { afterSeq: 1n });
    const proven = await pushWith(world, [add(2)], [proof]);
    expect(proven.results[0]).toMatchObject({ status: 'accepted' });
  });

  test('no other session proves the owner: a cashier’s, another device’s, an expired or an ended one, or their own sign-in', async () => {
    const { world, builder } = await setupWorld(3603);
    await grantDefaultRole(world, world.userId, 'store_owner', world.storeId, 3603);
    const cashier = testId(3613);
    await seedUser(db, world.tenantId, cashier);
    await grantDefaultRole(world, cashier, 'cashier', world.storeId, 3623);
    const other = {
      ...makeWorld(3633, serverCryptoPort),
      tenantId: world.tenantId,
      storeId: world.storeId,
    };
    await seedDevice(db, other);
    const otherDevice = other.deviceId;
    const proofs = [
      await sessionFor(world, cashier),
      await sessionFor(world, world.userId, { deviceId: otherDevice }),
      await sessionFor(world, world.userId, { expiresAt: 1_726_000_000_001n }),
      await sessionFor(world, world.userId, { revokedAt: 1_726_000_000_001n }),
      // Opened on the sign-in PIN, whose verifier shared devices hold: no proof of a decision.
      await sessionFor(world, world.userId, { signIn: true }),
    ];

    const result = await pushWith(world, [cancel(builder)], proofs);

    expect(result.results[0]).toMatchObject({ status: 'rejected', code: 'PERMISSION_DENIED' });
  });

  // Review 2026-12-09: the owner enters the approval PIN on the counter PC, records a refund at
  // minute 9, and the connection drops for 20 minutes. The decision is judged by the session as it
  // stood when it was made, not when the push arrived.
  test('a decision made inside its session is accepted however late it arrives, even after the session ended', async () => {
    const { world, builder } = await setupWorld(3606);
    await grantDefaultRole(world, world.userId, 'store_owner', world.storeId, 3606);
    const op = cancel(builder);
    // Expired and ended long before this push (the pipeline's clock reads 1_726_100_000_000).
    const proof = await sessionFor(world, world.userId, {
      afterSeq: 1n,
      expiresAt: BigInt(op.timestamp + 60_000),
      revokedAt: BigInt(op.timestamp + 30_000),
    });

    const result = await pushWith(world, [op], [proof]);

    expect(result.results[0]).toMatchObject({ status: 'accepted' });
  });

  // Review 2026-12-09: the counter PC keeps its decision sessions' tokens, so whoever copies its
  // secrets could sign a refund weeks later, stamped inside an old session's window. Once the device
  // has pushed after the session was over, the session is sealed at its head then.
  test.each([
    ['expired', (timestamp: number) => ({ expiresAt: BigInt(timestamp + 60_000) })],
    ['ended', (timestamp: number) => ({ revokedAt: BigInt(timestamp + 30_000) })],
  ] as const)(
    'a session %s and sealed by the device’s next push proves no later op, whatever its stamp',
    async (_how, over) => {
      const { world, builder } = await setupWorld(3610);
      await grantDefaultRole(world, world.userId, 'store_owner', world.storeId, 3610);
      const second = '01920000-0000-7000-8000-0000000e0002';
      await seedRepairTicket(db, world, second);
      const decided = cancel(builder);
      const proof = await sessionFor(world, world.userId, {
        afterSeq: 1n,
        ...over(decided.timestamp),
      });
      // Pushed after the session was over: still the owner's decision, and the device's honest work
      // stamped after the session goes through with it and seals the session.
      const after = builder.append({
        type: 'repair.work_started',
        entityType: 'repair_ticket',
        entityId: TICKET,
        schemaVersion: 2,
        payload: {},
        timestamp: decided.timestamp + 120_000,
      });
      const first = await pushWith(world, [decided, after], [proof]);
      expect(first.results[0]).toMatchObject({ status: 'accepted' });

      const backdated = builder.append({
        type: 'repair.ticket_cancelled',
        schemaVersion: 2,
        entityType: 'repair_ticket',
        entityId: second,
        payload: { reason: 'Pelanggan batal', fee: 0, standardFee: 0 },
        timestamp: decided.timestamp + 1,
      });
      const later = await pushWith(world, [backdated], [proof]);

      expect(later.results[0]).toMatchObject({
        status: 'rejected',
        code: 'PERMISSION_DENIED',
        reason: 'platform.refusal.decisionNeedsPin',
      });
    },
  );

  test('a session is sealed just before the first pushed op stamped after it, not by a push without one', async () => {
    const { world } = await setupWorld(3611);
    const proof = await sessionFor(world, world.userId, { afterSeq: 1n, expiresAt: 100n });
    const sealedSeq = async () =>
      (
        await db
          .selectFrom('personSessions')
          .select('sealedSeq')
          .where('tokenHash', '=', createHash('sha256').update(proof).digest('hex'))
          .executeTakeFirstOrThrow()
      ).sealedSeq;
    const seal = (ops: { seq: number; timestamp: number }[]) =>
      appForTenant(world.tenantId, (tdb) =>
        sealDecisionSessions(tdb, { deviceId: world.deviceId, ops }),
      );

    await seal([
      { seq: 5, timestamp: 90 },
      { seq: 6, timestamp: 100 },
    ]);
    expect(await sealedSeq()).toBeNull();
    await seal([
      { seq: 7, timestamp: 99 },
      { seq: 8, timestamp: 101 },
      { seq: 9, timestamp: 102 },
    ]);
    expect(await sealedSeq()).toBe('7');
  });

  test('a session proves nothing its device placed before it opened, nor anything stamped after it ended', async () => {
    const { world, builder } = await setupWorld(3607);
    await grantDefaultRole(world, world.userId, 'store_owner', world.storeId, 3607);
    const early = cancel(builder);
    const late = startWork(builder);
    const later = cancel(builder);
    // Opened when the device stood at seq 2 (`early` was already in its chain), ended before `later`.
    const proof = await sessionFor(world, world.userId, {
      afterSeq: BigInt(early.seq),
      revokedAt: BigInt(later.timestamp - 1),
    });

    const result = await pushWith(world, [early, late, later], [proof]);

    expect(result.results[0]).toMatchObject({ status: 'rejected', code: 'PERMISSION_DENIED' });
    expect(result.results[2]).toMatchObject({ status: 'rejected', code: 'PERMISSION_DENIED' });
  });

  test('a session of a revoked device proves nothing', async () => {
    const { world, builder } = await setupWorld(3608);
    await grantDefaultRole(world, world.userId, 'store_owner', world.storeId, 3608);
    const proof = await sessionFor(world, world.userId);
    const op = cancel(builder);
    const device = { id: world.deviceId, storeId: world.storeId };

    const proves = (status: 'active' | 'revoked') =>
      appForTenant(world.tenantId, (tdb) =>
        createDecisionProofs(tdb, { ...device, status }, [proof]).proves(op),
      );

    expect(await proves('active')).toBe(true);
    expect(await proves('revoked')).toBe(false);
  });

  test('a discount the rule finds is a decision too; an ordinary price change is not', async () => {
    const { world, builder } = await setupWorld(3604);
    await grantDefaultRole(world, world.userId, 'store_owner', world.storeId, 3604);
    const discount = builder.append({
      type: 'repair.quote_changed',
      entityType: 'repair_ticket',
      entityId: TICKET,
      schemaVersion: 2,
      payload: {
        lineId: '01920000-0000-7000-8000-0000000d0f01',
        kind: 'discount',
        description: 'Diskon',
        amount: -10_000,
        reason: 'Langganan',
        customerAgreed: true,
        fromProposal: false,
        waitsForCustomer: false,
      },
    });
    const ordinary = changePrice(builder, 71);

    const result = await pushWith(world, [discount, ordinary], []);

    expect(result.results[0]).toMatchObject({ status: 'rejected', code: 'PERMISSION_DENIED' });
    expect(result.results[1]).toMatchObject({ status: 'accepted' });
  });

  test('on the owner’s own phone no session is needed: the phone is only theirs', async () => {
    const { world, builder } = await setupWorld(3605);
    await grantDefaultRole(world, world.userId, 'store_owner', world.storeId, 3605);
    await db
      .updateTable('devices')
      .set({ personalUserId: world.userId })
      .where('id', '=', world.deviceId)
      .execute();

    const result = await pushWith(world, [cancel(builder)], []);

    expect(result.results[0]).toMatchObject({ status: 'accepted' });
  });
});

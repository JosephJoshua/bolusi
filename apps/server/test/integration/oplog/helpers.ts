// Shared harness for the server op-acceptance pipeline suite (task 07; 05 §8–9, 10-db §3).
//
// Real PostgreSQL 16 in a container, over the real `pg` driver (D16, task 81) — cloned per file
// from the pre-migrated template, so the append-only trigger, RLS FORCE/policies, the
// tenant_op_counters row lock, jsonb AND the driver's int8-as-string marshalling all behave as
// production. The pipeline under test runs through `appForTenant` (SET LOCAL ROLE bolusi_app), so
// RLS + the read-append grant on `operations` are actually exercised, never bypassed vacuously
// (testing-guide §2.5). Seeding uses the owner handle (bypasses RLS) — a fixture's job is to put
// rows on the other side of the boundary for a probe to fail to reach.
//
// WHY NOT PGlite ANY MORE — the old header's stated reason was FALSE. It read: "`pg` is
// boundary-locked to packages/db-server, so apps/server test code cannot open a real-Postgres
// pool." apps/server never needed `pg`; it needed a `Kysely<DB>` over a real database, and
// `@bolusi/db-server/testing`'s `createTestDatabase` hands it one — clone + stamp assertion +
// `pg.Pool` + CamelCasePlugin all owned inside db-server, so `pg` still never crosses the boundary
// (task 81's ruling; the boundary is discharged by code, not asserted by a comment). PGlite was
// also measurably BLIND to the silent int8 class the pipeline's serverSeq accounting depends on
// (D16 / T-14f: 14/14 GREEN on PGlite vs 4 RED on real `pg`), which is the whole reason to move.
import { createHash } from 'node:crypto';

import { sql, type Kysely, type Selectable } from 'kysely';
import { expect, inject } from 'vitest';
import { z } from 'zod';

import { serverOpRegistry } from '../../../src/deps.js';
import { permissionRegistry } from '../../../src/identity/permissions.js';
import { serverCryptoPort } from '../../../src/oplog/crypto.js';
import { isFoldableSchemaVersion } from '../../../src/oplog/schema-version.js';
import type { OpRegistry, OplogPipelineDeps } from '../../../src/oplog/types.js';
import { OWNER_POWER_PERMISSIONS, ProjectionRegistry, type CryptoPort } from '@bolusi/core';
import { type DB, type ForTenant, type TenantDb } from '@bolusi/db-server';
import { createTestDatabase } from '@bolusi/db-server/testing';
import { mulberry32, uuidV7, type ChainWorld } from '@bolusi/test-support';

/** §6.3 request-handler role — NOBYPASSRLS; what makes RLS undefeatable from the pipeline. */
export const APP_ROLE = 'bolusi_app';

export interface OplogTestDb {
  /**
   * Owner handle. Seeding goes here — the container's default `postgres` user is a SUPERUSER, so it
   * bypasses RLS even under FORCE, which is exactly what a fixture needs and a PROBE must never use.
   */
  readonly db: Kysely<DB>;
  /** The pipeline path: `forTenant` running `SET LOCAL ROLE bolusi_app` first → RLS enforced. */
  readonly appForTenant: ForTenant;
  /** `forTenant` WITHOUT the role switch (superuser) — the non-vacuous control (sees across tenants). */
  readonly ownerForTenant: ForTenant;
  /** Every SQL string the app-role path executed, in order (FOR UPDATE spy, testing-guide T-11). */
  readonly appStatements: string[];
  /** Provenance: which real PostgreSQL database answered (T-14d). Printed by suites that assert it. */
  readonly provenance: string;
  readonly close: () => Promise<void>;
}

function forTenantOn(db: Kysely<DB>, role?: string): ForTenant {
  return <T>(tenantId: string, fn: (db: TenantDb) => Promise<T>) =>
    db.transaction().execute(async (trx) => {
      if (role !== undefined) {
        await sql`SET LOCAL ROLE ${sql.id(role)}`.execute(trx);
      }
      await sql`SELECT set_config('app.tenant_id', ${tenantId}, true)`.execute(trx);
      return fn(trx);
    });
}

export async function makeOplogTestDb(): Promise<OplogTestDb> {
  const appStatements: string[] = [];

  // The seam owns the clone + stamp assertion + `pg.Pool` + CamelCasePlugin (§2.8). We only pass an
  // onQuery spy: capture EVERYTHING (owner seeding + app path) and let the FOR UPDATE spy filter —
  // the seeding noise on the owner handle would otherwise bury the app path's statements.
  const { db, provenance, close } = await createTestDatabase(
    {
      maintenanceUri: inject('pgMaintenanceUri'),
      baseUri: inject('pgBaseUri'),
      owner: inject('pgOwner'),
    },
    expect.getState().testPath,
    { onQuery: (statement) => appStatements.push(statement) },
  );

  return {
    db,
    appForTenant: forTenantOn(db, APP_ROLE),
    ownerForTenant: forTenantOn(db),
    appStatements,
    provenance,
    close,
  };
}

// ---------------------------------------------------------------------------------------------
// A deterministic FakeClock + id source (testing-guide T-6: no real clock/RNG in tests).

export interface FakeClock {
  now(): number;
  set(ms: number): void;
  advance(ms: number): void;
}

export function makeFakeClock(startMs = 1_726_100_000_000): FakeClock {
  let t = startMs;
  return {
    now: () => t,
    set: (ms) => {
      t = ms;
    },
    advance: (ms) => {
      t += ms;
    },
  };
}

/**
 * A distinct, deterministic UUIDv7 per seed — for extra users / entity ids a case invents.
 *
 * v7 specifically: `entityId` is `zUuidV7` (05 §2.1) and ids are v7 system-wide (10-db §2). A v4
 * id in `entityId` fails `zSignedCore.parse` inside the hash path, which surfaces as
 * BAD_SIGNATURE — a scope test built on one would reject for the wrong reason.
 */
export function testId(seed: number): string {
  return uuidV7(mulberry32(seed), 1_726_200_000_000 + seed);
}

/** A deterministic UUIDv7-shaped id source for anomaly rows (unique per call, no RNG). */
export function makeIdSource(seed = 1): () => string {
  let counter = seed;
  return () => {
    counter += 1;
    const tail = counter.toString(16).padStart(12, '0');
    return `0198f100-0000-7000-8000-${tail}`;
  };
}

// ---------------------------------------------------------------------------------------------
// The registry seam (task 11's @bolusi/modules is a placeholder). Covers exactly the types the
// suite pushes; an unlisted type resolves `unknown` → UNKNOWN_TYPE, and a schema failure →
// SCHEMA_INVALID. Both prongs are exercised as distinct tests.

const SCHEMAS: Record<string, z.ZodType> = {
  'auth.device_enrolled': z
    .object({ storeId: z.string(), deviceName: z.string(), devicePublicKeyB64: z.string() })
    .loose(),
  'auth.pin_changed': z.object({ targetUserId: z.string(), verifierRef: z.string() }).loose(),
  'auth.pin_reset': z.object({ targetUserId: z.string(), verifierRef: z.string() }).loose(),
  'auth.pin_lockout_cleared': z.object({}).loose(),
  'platform.conflict_detected': z.object({ opAId: z.string(), opBId: z.string() }).loose(),
  'platform.conflict_acknowledged': z.object({ conflictId: z.string() }).loose(),
  // The one genuinely TENANT-scoped v0 op type (01 §6): storeId null, folds into user_prefs. Tests
  // that need a legitimate tenant-null op (e.g. the SEC-SYNC-09 pull-scope probe) use this, not a
  // store-scoped notes op with a forced null store (which task 25's applier now rejects loudly).
  'platform.user_locale_changed': z.object({ locale: z.string() }).loose(),
  'notes.note_created': z.object({ title: z.string(), body: z.string() }).loose(),
  'notes.note_body_edited': z.object({ body: z.string() }).loose(),
};

/**
 * The op TYPES v0 declares TENANT-scoped (01 §6) — in v0 that is exactly one,
 * `platform.user_locale_changed` ("the preference follows the user to every device";
 * core/platform/operations.ts is the declaration). EVERY other type is store-scoped, which is
 * `OperationDeclaration.scope`'s documented default.
 */
export const TENANT_SCOPED_OP_TYPES: ReadonlySet<string> = new Set([
  'platform.user_locale_changed',
]);

/**
 * Build a test registry's `scopeOf` (05 §9.2's null-store rule) from the set of types the stub KNOWS.
 *
 * ONE implementation shared by every test OpRegistry stub (CLAUDE.md §2.8) so they all answer the
 * scope step exactly as production's `deriveOpRegistry` does. Copied per file, a stub that quietly
 * answered `'tenant'` for a store-scoped type would disable leg 1 for that whole suite and nothing
 * would say so — the "silently checks nothing" failure §2.11 calls worse than no guard.
 *
 * `undefined` for a type the stub does not know: the schema step owns that verdict (`UNKNOWN_TYPE`,
 * 05 §8), so scope must not pre-empt it.
 */
export function testScopeOf(isKnown: (type: string) => boolean): OpRegistry['scopeOf'] {
  return (type) =>
    isKnown(type) ? (TENANT_SCOPED_OP_TYPES.has(type) ? 'tenant' : 'store') : undefined;
}

/**
 * A test registry's `permissionOf`: the PRODUCTION declaration for a type production knows (so a
 * stub can never quietly drop the authorization step), `null` for a stub-only probe type, and
 * `undefined` for a type the stub does not know.
 */
export function testPermissionOf(isKnown: (type: string) => boolean): OpRegistry['permissionOf'] {
  return (type) => {
    if (!isKnown(type)) return undefined;
    const declared = serverOpRegistry.permissionOf(type);
    return declared === undefined ? null : declared;
  };
}

/**
 * A test registry's `entityTypeOf`: the PRODUCTION declaration for a type production knows, the
 * stub's own `probes` entry for a stub-only type, `undefined` for a type the stub does not know.
 */
export function testEntityTypeOf(
  isKnown: (type: string) => boolean,
  probes: Readonly<Record<string, string>> = {},
): OpRegistry['entityTypeOf'] {
  return (type) => {
    if (!isKnown(type)) return undefined;
    const declared = serverOpRegistry.entityTypeOf(type) ?? probes[type];
    if (declared === undefined) throw new Error(`test registry: no entityType for ${type}`);
    return declared;
  };
}

/** A test registry's `otherStoreOf`: the production declarations (a test-only type reaches no other store). */
export const testOtherStoreOf: OpRegistry['otherStoreOf'] = (type, payload) =>
  serverOpRegistry.otherStoreOf(type, payload);

/** A test registry's `unitOf`: the production units. */
export const testUnitOf: OpRegistry['unitOf'] = (type) => serverOpRegistry.unitOf(type);
/** A test registry's `placesOf`: the production places. */
export const testPlacesOf: OpRegistry['placesOf'] = (type) => serverOpRegistry.placesOf(type);
/** A test registry's `anyStore`: the production answer. */
export const testIsDecision: OpRegistry['isDecision'] = (type) => serverOpRegistry.isDecision(type);

export const testAnyStore: OpRegistry['anyStore'] = (type, closed) =>
  serverOpRegistry.anyStore(type, closed);

/** A test registry's `checkRule`: the production rules, so a type production knows is judged as in production. */
export const testCheckRule: OpRegistry['checkRule'] = (op, ctx) =>
  serverOpRegistry.checkRule(op, ctx);

export const testRegistry: OpRegistry = {
  scopeOf: testScopeOf((type) => type in SCHEMAS),
  // The production rule per type (a test-only type declares none).
  checkRule: testCheckRule,
  isDecision: testIsDecision,
  permissionOf: testPermissionOf((type) => type in SCHEMAS),
  entityTypeOf: testEntityTypeOf((type) => type in SCHEMAS),
  otherStoreOf: testOtherStoreOf,
  unitOf: testUnitOf,
  placesOf: testPlacesOf,
  anyStore: testAnyStore,

  resolve(type: string, schemaVersion: number) {
    const schema = SCHEMAS[type];
    if (schema === undefined) return { kind: 'unknown' };
    // Every type this fake models is at schemaVersion 1 (its schema IS the v1 shape, and the suite's
    // ChainBuilder stamps v1) — so it mirrors production `deriveOpRegistry`: a push claiming any other
    // version is unfoldable → SCHEMA_INVALID (05 §8), the version-gate the real registry now enforces
    // (schema-version.ts). Keeping the fake honest here stops it drifting from the thing it stands in
    // for (CLAUDE.md §2.8/§2.11).
    if (!isFoldableSchemaVersion(1, schemaVersion)) return { kind: 'known', validate: () => false };
    return { kind: 'known', validate: (payload) => schema.safeParse(payload).success };
  },
};

/** A CryptoPort spy over the production `serverCryptoPort` — counts verify() calls. */
export interface CryptoSpy {
  readonly port: CryptoPort;
  verifyCalls(): number;
}

export function makeCryptoSpy(base: CryptoPort = serverCryptoPort): CryptoSpy {
  let verifyCalls = 0;
  const port: CryptoPort = {
    ...base,
    verify(signature, message, publicKey) {
      verifyCalls += 1;
      return base.verify(signature, message, publicKey);
    },
  };
  return { port, verifyCalls: () => verifyCalls };
}

export interface MakeDepsOptions {
  readonly forTenant: ForTenant;
  readonly clock?: FakeClock;
  readonly crypto?: CryptoPort;
  readonly registry?: OpRegistry;
  readonly newId?: () => string;
  /** Projection appliers (04 §4). Default: empty — the pipeline folds nothing (honest v0 state). */
  readonly projections?: ProjectionRegistry<DB>;
}

export function makeDeps(options: MakeDepsOptions): OplogPipelineDeps {
  const clock = options.clock ?? makeFakeClock();
  return {
    forTenant: options.forTenant,
    crypto: options.crypto ?? serverCryptoPort,
    now: () => clock.now(),
    newId: options.newId ?? makeIdSource(),
    registry: options.registry ?? testRegistry,
    projections: options.projections ?? new ProjectionRegistry<DB>(),
  };
}

// ---------------------------------------------------------------------------------------------
// Seeding.

export interface SeedWorldOptions {
  readonly deviceStatus?: 'active' | 'revoked';
  readonly deviceKind?: 'member' | 'system';
  readonly lastSeq?: number;
  readonly lastHash?: string | null;
  readonly lastSyncAt?: number | null;
  readonly userStatus?: 'active' | 'deactivated';
  /**
   * The world user's grants. Default `'all'`: a tenant-wide role holding every registered
   * permission, so a suite about something else is not refused by the authorization step. `'none'`
   * seeds the user with no role, for suites about authorization itself.
   */
  readonly grants?: 'all' | 'none';
  /** Seed the tenant_op_counters row at this value (default 1). */
  readonly counterStart?: number;
  readonly createdAt?: number;
}

/**
 * Seeds tenant + counter + store + device + user for a built `ChainWorld` (its keypair is what
 * the device's signing_key_public holds, so its ops verify server-side). Owner handle only.
 */
export async function seedWorld(
  db: Kysely<DB>,
  world: ChainWorld,
  options: SeedWorldOptions = {},
): Promise<void> {
  const createdAt = BigInt(options.createdAt ?? 1_726_000_000_000);
  await db
    .insertInto('tenants')
    .values({ id: world.tenantId, name: `tenant-${world.tenantId}`, createdAt })
    .execute();
  await db
    .insertInto('tenantOpCounters')
    .values({ tenantId: world.tenantId, nextServerSeq: BigInt(options.counterStart ?? 1) })
    .execute();
  await db
    .insertInto('stores')
    .values({
      id: world.storeId,
      tenantId: world.tenantId,
      name: `store-${world.storeId}`,
      createdAt,
    })
    .execute();
  await db
    .insertInto('devices')
    .values({
      id: world.deviceId,
      tenantId: world.tenantId,
      storeId: options.deviceKind === 'system' ? null : world.storeId,
      kind: options.deviceKind ?? 'member',
      signingKeyPublic: world.publicKeyB64,
      status: options.deviceStatus ?? 'active',
      ...(options.deviceStatus === 'revoked' ? { revokedAt: createdAt } : {}),
      enrolledAt: createdAt,
      lastSeq: BigInt(options.lastSeq ?? 0),
      lastHash: options.lastHash ?? null,
      lastSyncAt: options.lastSyncAt === undefined ? null : BigInt(options.lastSyncAt as number),
    })
    .execute();
  await db
    .insertInto('users')
    .values({
      id: world.userId,
      tenantId: world.tenantId,
      name: `user-${world.userId}`,
      status: options.userStatus ?? 'active',
      createdAt,
    })
    .execute();
  // The author works at the device's store: the server refuses an op credited to anyone else.
  if (options.deviceKind !== 'system') {
    await db
      .insertInto('userStores')
      .values({ userId: world.userId, storeId: world.storeId, tenantId: world.tenantId })
      .execute();
  }
  if ((options.grants ?? 'all') === 'all') {
    await grantAllPermissions(db, world.tenantId, world.userId);
  }
}

/**
 * Give a user a tenant-wide role holding every registered permission, so a suite about something
 * other than authorization is never refused by the authorization step. The role id is derived from
 * the tenant and user, so two seeded users never share or collide on one.
 */
export async function grantAllPermissions(
  db: Kysely<DB>,
  tenantId: string,
  userId: string,
): Promise<void> {
  await grantRole(db, {
    tenantId,
    userId,
    roleId: `${tenantId.slice(0, 24)}${userId.slice(24)}`,
    roleName: 'test_all_permissions',
    permissionIds: permissionRegistry.ids(),
  });
}

/**
 * A staff role holding every permission except the owner powers, granted to no one, as provisioning
 * seeds the preset staff roles. Shared devices are sent what staff roles may read
 * (sync/read-set.ts), so a tenant with only an owner role would be sent nothing scoped.
 */
export async function seedStaffRole(db: Kysely<DB>, tenantId: string): Promise<void> {
  const roleId = `${tenantId.slice(0, 24)}5aff00000000`;
  await db
    .insertInto('roles')
    .values({
      id: roleId,
      tenantId,
      name: 'test_staff',
      scopeType: 'store',
      isSystemDefault: false,
      createdAt: 1_726_000_000_000n,
    })
    .onConflict((oc) => oc.column('id').doNothing())
    .execute();
  for (const permissionId of permissionRegistry.ids()) {
    if (OWNER_POWER_PERMISSIONS.includes(permissionId)) continue;
    const [moduleName, action] = permissionId.split('.');
    await db
      .insertInto('permissions')
      .values({
        id: permissionId,
        module: moduleName ?? permissionId,
        action: action ?? permissionId,
        scope: 'tenant',
        description: permissionId,
      })
      .onConflict((oc) => oc.column('id').doNothing())
      .execute();
    await db
      .insertInto('rolePermissions')
      .values({ roleId, permissionId, tenantId })
      .onConflict((oc) => oc.doNothing())
      .execute();
  }
}

/**
 * A staff person working at `storeId` who holds the staff role there (seedStaffRole first). A shared
 * store device is synced what its store's active staff may read, so a store whose devices should
 * receive staff-level data needs someone working there, as a real one does. Idempotent per store.
 */
export async function seedStaffMember(
  db: Kysely<DB>,
  tenantId: string,
  storeId: string,
): Promise<string> {
  const userId = `${storeId.slice(0, 24)}57aff0000000`;
  const roleId = `${tenantId.slice(0, 24)}5aff00000000`;
  await db
    .insertInto('users')
    .values({ id: userId, tenantId, name: 'staff', createdAt: 1_726_000_000_000n })
    .onConflict((oc) => oc.column('id').doNothing())
    .execute();
  await db
    .insertInto('userStores')
    .values({ userId, storeId, tenantId })
    .onConflict((oc) => oc.doNothing())
    .execute();
  await db
    .insertInto('userRoles')
    .values({ tenantId, userId, roleId, storeId })
    .onConflict((oc) => oc.doNothing())
    .execute();
  return userId;
}

/**
 * Seed ONLY the devices row for a world whose tenant/store/user already exist — a second device
 * inside an existing tenant, which is what a cross-device splice (SEC-OPLOG-04) needs.
 */
export async function seedDevice(
  db: Kysely<DB>,
  world: ChainWorld,
  options: SeedWorldOptions = {},
): Promise<void> {
  const createdAt = BigInt(options.createdAt ?? 1_726_000_000_000);
  await db
    .insertInto('devices')
    .values({
      id: world.deviceId,
      tenantId: world.tenantId,
      storeId: options.deviceKind === 'system' ? null : world.storeId,
      kind: options.deviceKind ?? 'member',
      signingKeyPublic: world.publicKeyB64,
      status: options.deviceStatus ?? 'active',
      ...(options.deviceStatus === 'revoked' ? { revokedAt: createdAt } : {}),
      enrolledAt: createdAt,
      lastSeq: BigInt(options.lastSeq ?? 0),
      lastHash: options.lastHash ?? null,
      lastSyncAt: options.lastSyncAt === undefined ? null : BigInt(options.lastSyncAt as number),
    })
    .execute();
}

/** Seed an extra user in a tenant (membership directory). */
/** Seed a user who works at every store the tenant has so far (so they may author its ops). */
export async function seedUser(
  db: Kysely<DB>,
  tenantId: string,
  userId: string,
  status: 'active' | 'deactivated' = 'active',
): Promise<void> {
  await db
    .insertInto('users')
    .values({ id: userId, tenantId, name: `user-${userId}`, status, createdAt: 1_726_000_000_000n })
    .execute();
  const stores = await db
    .selectFrom('stores')
    .select('id')
    .where('tenantId', '=', tenantId)
    .execute();
  for (const store of stores) {
    await db.insertInto('userStores').values({ userId, storeId: store.id, tenantId }).execute();
  }
}

/** Seed a role + its permissions, and grant it to a user (tenant-scoped). */
export async function grantRole(
  db: Kysely<DB>,
  args: {
    tenantId: string;
    userId: string;
    roleId: string;
    roleName: string;
    permissionIds: readonly string[];
  },
): Promise<void> {
  await db
    .insertInto('roles')
    .values({
      id: args.roleId,
      tenantId: args.tenantId,
      name: args.roleName,
      scopeType: 'tenant',
      isSystemDefault: args.roleName === 'main_owner',
      createdAt: 1_726_000_000_000n,
    })
    .onConflict((oc) => oc.column('id').doNothing())
    .execute();
  for (const permissionId of args.permissionIds) {
    const [moduleName, action] = permissionId.split('.');
    await db
      .insertInto('permissions')
      .values({
        id: permissionId,
        module: moduleName ?? permissionId,
        action: action ?? permissionId,
        scope: 'tenant',
        description: permissionId,
      })
      .onConflict((oc) => oc.column('id').doNothing())
      .execute();
    await db
      .insertInto('rolePermissions')
      .values({ roleId: args.roleId, permissionId, tenantId: args.tenantId })
      .onConflict((oc) => oc.doNothing())
      .execute();
  }
  await db
    .insertInto('userRoles')
    .values({ tenantId: args.tenantId, userId: args.userId, roleId: args.roleId, storeId: null })
    .execute();
}

// The return types below are annotated, not inferred: the inferred row type names the generated
// table interfaces, which this package does not import (only `DB` is exported — growing db-server's
// export surface is a decision, never an accident: src/index.ts, test/export-surface.test.ts).
// Indexing the imported `DB` names the same rows through the one type the package does export.
/** Read the accepted operation rows for a tenant (owner handle), ascending by serverSeq. */
export async function readOps(
  db: Kysely<DB>,
  tenantId: string,
): Promise<Selectable<DB['operations']>[]> {
  return db
    .selectFrom('operations')
    .selectAll()
    .where('tenantId', '=', tenantId)
    .orderBy('serverSeq')
    .execute();
}

/** Read the device_anomalies for a device (owner handle). */
export async function readAnomalies(
  db: Kysely<DB>,
  deviceId: string,
): Promise<Selectable<DB['deviceAnomalies']>[]> {
  return db
    .selectFrom('deviceAnomalies')
    .selectAll()
    .where('deviceId', '=', deviceId)
    .orderBy('at')
    .execute();
}

/**
 * A repair ticket already on the server, as an accepted intake would have folded it: in the store,
 * `received`, taken by `technicianId` (or nobody) and, unless told otherwise, with a before photo,
 * so the repair rules let it be started or cancelled. For tests about who may act, not about the
 * ticket's history.
 */
export async function seedRepairTicket(
  db: Kysely<DB>,
  world: ChainWorld,
  ticketId: string,
  options: { readonly technicianId?: string | null; readonly beforePhoto?: boolean } = {},
): Promise<void> {
  const customerId = `${ticketId.slice(0, -4)}cccc`;
  const at = 1_726_000_000_000n;
  const scope = { tenantId: world.tenantId, storeId: world.storeId };
  await db
    .insertInto('repairCustomers')
    .values({
      ...scope,
      id: customerId,
      name: 'Pelanggan',
      phone: null,
      createdBy: world.userId,
      createdAt: at,
      updatedBy: world.userId,
      updatedAt: at,
    })
    .execute();
  await db
    .insertInto('repairTickets')
    .values({
      ...scope,
      id: ticketId,
      ticketNumber: 'SEED-0001',
      customerId,
      deviceBrand: 'Samsung',
      deviceModel: 'A14',
      deviceColor: '',
      deviceImei: null,
      devicePasscode: null,
      complaint: 'Layar retak',
      intakeNotes: '',
      checklistJson: '[]',
      peripheralsJson: '[]',
      estimatedReadyAt: null,
      outcome: 'received',
      outcomeNote: null,
      location: 'in_store',
      technicianId: options.technicianId === undefined ? world.userId : options.technicianId,
      quoteTotal: 650_000n,
      createdBy: world.userId,
      createdAt: at,
      updatedAt: at,
      returnedBy: null,
      returnedAt: null,
    })
    .execute();
  if (options.beforePhoto === false) return;
  await db
    .insertInto('repairTicketPhotos')
    .values({
      ...scope,
      ticketId,
      slot: `before:${customerId}`,
      mediaId: customerId,
      mediaSha256: 'd'.repeat(64),
      mediaMime: 'image/jpeg',
      capturedAt: at,
      addedBy: world.userId,
      addedAt: at,
    })
    .execute();
}

/**
 * The push identity of the world's device with every person of its tenant proven on it, as if each
 * had signed in there and the server had checked their PIN (oplog/steps/decision.ts): what a shared
 * device sends for its people's decisions. One session per person, made once and reused.
 */
export async function provenIdentity(
  db: Kysely<DB>,
  world: ChainWorld,
): Promise<{ deviceId: string; tenantId: string; personSessions: string[] }> {
  const users = await db
    .selectFrom('users')
    .select('id')
    .where('tenantId', '=', world.tenantId)
    .execute();
  const personSessions: string[] = [];
  for (const { id: userId } of users) {
    const token = `bps_test_${world.deviceId}_${userId}`;
    const tokenHash = createHash('sha256').update(token).digest('hex');
    await db
      .insertInto('personSessions')
      .values({
        id: uuidV7(mulberry32(Number.parseInt(tokenHash.slice(0, 8), 16)), 1_726_000_000_000),
        tenantId: world.tenantId,
        deviceId: world.deviceId,
        userId,
        tokenHash,
        createdAt: 1_726_000_000_000n,
        expiresAt: 4_000_000_000_000n,
        provesDecisions: true,
        afterSeq: 0n,
      })
      .onConflict((oc) => oc.column('tokenHash').doNothing())
      .execute();
    personSessions.push(token);
  }
  return { deviceId: world.deviceId, tenantId: world.tenantId, personSessions };
}

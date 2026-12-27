// `pay:clock_far` (owner decision 2026-12-10): a clock in or out whose signed place lies far from
// the store's spot is accepted and flagged for the owner; one near it, one with no place (a PC) and
// one at a store with no spot set are not. `pay:clock_time_off`: a clock that reaches the server more
// than 15 minutes from the time its device stamped is flagged too. Real Postgres, the production modules.
import { type DB, type ForTenant, type TenantDb } from '@bolusi/db-server';
import { createTestDatabase } from '@bolusi/db-server/testing';
import { PAY_CONFLICT_KEY, PAY_OP } from '@bolusi/modules/pay';
import { ChainBuilder, makeWorld, type ChainWorld, type OpSpec } from '@bolusi/test-support';
import { sql, type Kysely } from 'kysely';
import { afterEach, beforeEach, expect, inject, test } from 'vitest';

import { resolveDeps, SERVER_MODULES } from '../../../src/deps.js';
import { serverCryptoPort } from '../../../src/oplog/crypto.js';
import { processPushBatch } from '../../../src/oplog/pipeline.js';
import type { SystemSigner } from '../../../src/oplog/system-op.js';
import type { OplogPipelineDeps } from '../../../src/oplog/types.js';
import { buildConflictDetection } from '../../../src/sync/conflict-wiring.js';
import { grantRole, provenIdentity, seedDevice, seedWorld } from '../oplog/helpers.js';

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
  `01920000-0000-7000-8000-0000000e${n.toString(16).padStart(4, '0')}`;

function same(world: ChainWorld) {
  return { tenantId: world.tenantId, storeId: world.storeId, userId: world.userId };
}

/** A counter PC and a phone of one store, and the tenant's system device that records conflicts. */
async function store(seed: number, now = T0 + 3_600_000) {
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
  const system: ChainWorld = { ...makeWorld(seed + 500, serverCryptoPort), ...same(pc) };
  await seedDevice(db, system, { deviceKind: 'system' });
  await db
    .insertInto('systemDeviceChainState')
    .values({ tenantId: pc.tenantId, deviceId: system.deviceId })
    .execute();
  await db.updateTable('users').set({ isSystem: true }).where('id', '=', pc.userId).execute();
  const sign: SystemSigner = (hash) => serverCryptoPort.sign(hash, system.secretKey);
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
    pc,
    phone,
    pushPc: (specs: OpSpec[]) => push(pc, pcChain, specs),
    pushPhone: (specs: OpSpec[]) => push(phone, phoneChain, specs),
  };
}

/** The store's start time and spot, as the setting's own op folds it (an owner's decision). */
async function spotSet(world: ChainWorld, over: { latE6?: number; at?: number } = {}) {
  await db
    .insertInto('payStoreAttendance')
    .values({
      id: id(0x10 + (over.at ?? 0)),
      tenantId: world.tenantId,
      storeId: world.storeId,
      startMinutes: 480,
      latE6: over.latE6 ?? -861_453,
      lngE6: 134_062_042,
      setBy: world.userId,
      setAt: BigInt(T0 + (over.at ?? 0)),
    })
    .execute();
}

/** A clock in with the clocker's own photo, made where `location` says. */
function clocked(
  world: ChainWorld,
  n: number,
  location: { lat: number; lng: number; accuracyMeters: number } | null,
): OpSpec {
  return {
    type: PAY_OP.clocked,
    entityType: 'pay_attendance',
    entityId: id(n),
    timestamp: T0 + n,
    location,
    payload: {
      kind: 'in',
      photo: {
        mediaId: id(0x2000 + n),
        sha256: 'ab'.repeat(32),
        mime: 'image/jpeg',
        type: 'image',
        sizeBytes: 120_000,
        capturedAt: T0 + n,
        location: null,
        userId: world.userId,
        deviceId: world.deviceId,
      },
    },
  };
}

async function flagged(key: string = PAY_CONFLICT_KEY.clockFar): Promise<string[]> {
  const rows = await db
    .selectFrom('conflicts')
    .select(['entityId', 'severity', 'entityType'])
    .where('conflictKey', '=', key)
    .execute();
  expect(rows.every((row) => row.severity === 'significant')).toBe(true);
  expect(rows.every((row) => row.entityType === 'pay_attendance')).toBe(true);
  return rows.map((row) => row.entityId).sort();
}

test('a clock far from the store is accepted and flagged; near it, or with no place, is not', async () => {
  const s = await store(7401);
  await spotSet(s.pc);
  await s.pushPhone([
    clocked(s.phone, 0x40, { lat: -0.861453, lng: 134.063042, accuracyMeters: 15 }),
    clocked(s.phone, 0x41, { lat: -0.861453, lng: 134.082042, accuracyMeters: 25 }),
    // A rough fix whose circle reaches the store is given the benefit of the doubt.
    clocked(s.phone, 0x42, { lat: -0.861453, lng: 134.072042, accuracyMeters: 1_500 }),
  ]);
  await s.pushPc([clocked(s.pc, 0x43, null)]);
  expect(await flagged()).toEqual([id(0x41)]);
});

test('a clock that arrives after the store moved is judged by where the store was', async () => {
  const s = await store(7404);
  await spotSet(s.pc);
  // Moved about 5 km, after the first two and before the others; the last was made at the old place.
  await spotSet(s.pc, { latE6: -911_453, at: 0x80 });
  const old = { lat: -0.861453, lng: 134.062042, accuracyMeters: 15 };
  const moved = { lat: -0.911453, lng: 134.062042, accuracyMeters: 15 };
  await s.pushPhone([
    clocked(s.phone, 0x70, old),
    clocked(s.phone, 0x71, { ...old, lat: -1.5 }),
    clocked(s.phone, 0x90, moved),
    clocked(s.phone, 0x91, old),
  ]);
  expect(await flagged()).toEqual([id(0x71), id(0x91)]);
});

test('at a store with no spot set nothing is judged', async () => {
  const s = await store(7402);
  await s.pushPhone([clocked(s.phone, 0x50, { lat: 1.5, lng: 120.1, accuracyMeters: 10 })]);
  expect(await flagged()).toEqual([]);
});

/** A clock with no place, stamped (and its photo taken) at `at` by the device's clock. */
function clockedAt(world: ChainWorld, n: number, at: number): OpSpec {
  const spec = clocked(world, n, null);
  const payload = spec.payload as { photo: Record<string, unknown> };
  return {
    ...spec,
    timestamp: at,
    payload: { ...payload, photo: { ...payload.photo, capturedAt: at } },
  };
}

test('a clock stamped long before it reached the server is accepted and flagged', async () => {
  // The server receives these at 09.10. The phone set back an hour stamps 08.05 on its clock in; one
  // stamped 09.02 is fine. (A clock set forward is refused as ahead of the server's.)
  const s = await store(7403, T0 + 70 * 60_000);
  // The phone last synced at 09.00: it was online, so its 08.05 is its clock, not the network.
  await db
    .updateTable('devices')
    .set({ lastSyncAt: BigInt(T0 + 60 * 60_000) })
    .where('id', '=', s.phone.deviceId)
    .execute();
  await s.pushPhone([clockedAt(s.phone, 0x60, T0 + 5 * 60_000)]);
  await s.pushPc([clockedAt(s.pc, 0x61, T0 + 62 * 60_000)]);
  expect(await flagged(PAY_CONFLICT_KEY.clockTimeOff)).toEqual([id(0x60)]);
  // The record keeps when the phone had last synced before, for the owner to weigh.
  const [record] = await db
    .selectFrom('conflicts')
    .select('deviceSyncedAt')
    .where('conflictKey', '=', PAY_CONFLICT_KEY.clockTimeOff)
    .execute();
  expect(Number(record?.deviceSyncedAt)).toBe(T0 + 60 * 60_000);
});

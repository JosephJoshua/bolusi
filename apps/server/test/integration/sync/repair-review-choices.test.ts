// The owner's choices of 2026-12-09 on the server's own Postgres, through the real push path and the
// production modules: a priced servisan finished with no repair type and an accessory taken off
// intake's list are accepted and flagged for an owner (01 §8.2 Rule 2), and commission stays with
// whoever first finished a repair that someone else reopened and finished again.
import { type DB, type ForTenant, type TenantDb } from '@bolusi/db-server';
import { createTestDatabase } from '@bolusi/db-server/testing';
import { earnedServisan } from '@bolusi/modules/pay';
import { REPAIR_CONFLICT_KEY, formatTicketNumber } from '@bolusi/modules/repair';
import type { MediaRef } from '@bolusi/schemas';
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
  `01920000-0000-7000-8000-0000000f${n.toString(16).padStart(4, '0')}`;
const ALL = SERVER_MODULES.flatMap((module) => Object.keys(module.permissions ?? {}));

/** The counter PC, two technicians' phones, and the tenant's system device that records flags. */
async function store(seed: number) {
  const pc = makeWorld(seed, serverCryptoPort);
  const pcChain = new ChainBuilder(pc, serverCryptoPort, T0);
  await seedWorld(db, pc, { lastSeq: 1, lastHash: pcChain.genesis().hash });
  await grantRole(db, {
    tenantId: pc.tenantId,
    userId: pc.userId,
    roleId: id(1),
    roleName: 'store_owner',
    permissionIds: ALL,
  });
  const phone = async (n: number) => {
    const world: ChainWorld = {
      ...makeWorld(seed + n, serverCryptoPort),
      tenantId: pc.tenantId,
      storeId: pc.storeId,
    };
    // Each phone works after the one before it, as the steps happened.
    const chain = new ChainBuilder(world, serverCryptoPort, T0 + n * 1_000);
    await seedUser(db, pc.tenantId, world.userId);
    await grantRole(db, {
      tenantId: pc.tenantId,
      userId: world.userId,
      roleId: id(1),
      roleName: 'store_owner',
      permissionIds: ALL,
    });
    await seedDevice(db, world, { lastSeq: 1, lastHash: chain.genesis().hash });
    return { world, chain };
  };
  const ani = await phone(100);
  const budi = await phone(200);
  // The counter's later steps (the handover) come after both phones' work.
  const system: ChainWorld = {
    ...makeWorld(seed + 500, serverCryptoPort),
    tenantId: pc.tenantId,
    storeId: pc.storeId,
    userId: pc.userId,
  };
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
    return ops;
  };
  return {
    pc,
    ani: ani.world,
    budi: budi.world,
    forTenant: base.forTenant,
    pushPc: (specs: OpSpec[]) => push(pc, pcChain, specs),
    pushAni: (specs: OpSpec[]) => push(ani.world, ani.chain, specs),
    pushBudi: (specs: OpSpec[]) => push(budi.world, budi.chain, specs),
  };
}

let photoN = 0;
function photo(world: ChainWorld): MediaRef {
  photoN += 1;
  return {
    mediaId: `01920000-0000-7000-8000-00000000f${photoN.toString(16).padStart(3, '0')}`,
    sha256: 'd'.repeat(64),
    mime: 'image/jpeg',
    type: 'image',
    sizeBytes: 50_000,
    capturedAt: T0,
    location: null,
    userId: world.userId,
    deviceId: world.deviceId,
  };
}

const TICKET = id(0x20);
const CUSTOMER = id(0x21);
const ticketOp = (
  type: string,
  payload: Record<string, unknown>,
  schemaVersion?: number,
): OpSpec => ({
  type,
  entityType: 'repair_ticket',
  entityId: TICKET,
  ...(schemaVersion === undefined ? {} : { schemaVersion }),
  payload,
});

/** A servisan priced at Rp 750.000 for its LCD, with no repair type, a charger and a case left. */
function opened(world: ChainWorld): OpSpec[] {
  return [
    {
      type: 'repair.customer_registered',
      entityType: 'repair_customer',
      entityId: CUSTOMER,
      payload: { name: 'Yohanis Wenda', phone: null },
    },
    ticketOp(
      'repair.ticket_opened',
      {
        ticketNumber: formatTicketNumber(world.deviceId, 1),
        customerId: CUSTOMER,
        device: { brand: 'Samsung', model: 'A14', color: 'Hitam', imei: null, passcode: null },
        complaint: 'Layar retak',
        intakeNotes: '',
        checklist: [{ item: 'screen', label: null, state: 'issue', note: '' }],
        peripherals: [
          { item: 'charger', label: null },
          { item: 'case', label: null },
        ],
        estimatedReadyAt: null,
        quoteLines: [{ lineId: id(0x22), kind: 'part', description: 'LCD', amount: 750_000 }],
        photos: (['front', 'back', 'left', 'right', 'top', 'bottom'] as const).map((slot) => ({
          slot,
          label: null,
          ref: photo(world),
        })),
        repairTypes: [],
        claimOf: null,
        ownershipVideo: null,
      },
      4,
    ),
  ];
}

/** Take the servisan from `from` (null: nobody), start it on a before photo, and finish it. */
function worked(world: ChainWorld, from: string | null, beforePhoto: boolean): OpSpec[] {
  return [
    ticketOp('repair.ticket_claimed', { from }, 2),
    ...(beforePhoto
      ? [ticketOp('repair.work_photos_added', { stage: 'before', photos: [photo(world)] })]
      : []),
    ticketOp('repair.work_started', {}, 2),
    ticketOp('repair.work_photos_added', { stage: 'after', photos: [photo(world)] }),
    ticketOp('repair.marked_repaired', { note: '' }, 2),
  ];
}

async function flags(conflictKey: string) {
  return db
    .selectFrom('conflicts')
    .select(['entityId', 'severity', 'opAId', 'authorsJson'])
    .where('conflictKey', '=', conflictKey)
    .execute();
}

test('a priced servisan finished with no repair type is flagged once, at its first Selesai', async () => {
  const s = await store(7401);
  await s.pushPc(opened(s.pc));
  expect(await flags(REPAIR_CONFLICT_KEY.noRepairType)).toEqual([]);
  const done = await s.pushAni(worked(s.ani, null, true));
  const rows = await flags(REPAIR_CONFLICT_KEY.noRepairType);
  expect(rows).toEqual([
    expect.objectContaining({ entityId: TICKET, severity: 'significant', opAId: done.at(-1)!.id }),
  ]);
  expect(JSON.parse(rows[0]!.authorsJson!)).toEqual([s.ani.userId]);
  // Reopened and finished again while the flag still waits: not flagged twice.
  await s.pushBudi(worked(s.budi, s.ani.userId, false));
  expect(await flags(REPAIR_CONFLICT_KEY.noRepairType)).toHaveLength(1);
});

test('a servisan that names a repair type is not flagged at Selesai', async () => {
  const s = await store(7402);
  await s.pushPc(opened(s.pc));
  await s.pushPc([
    ticketOp(
      'repair.ticket_repair_types_changed',
      {
        repairTypes: [
          { item: 'battery', label: null, warrantyDays: 30, needsVideo: false, grade: null },
        ],
      },
      2,
    ),
  ]);
  await s.pushAni(worked(s.ani, null, true));
  expect(await flags(REPAIR_CONFLICT_KEY.noRepairType)).toEqual([]);
});

test('an accessory taken off the list is flagged with who removed it; one added is not', async () => {
  const s = await store(7403);
  await s.pushPc(opened(s.pc));
  await s.pushPc([
    ticketOp('repair.ticket_details_corrected', {
      peripherals: [
        { item: 'charger', label: null },
        { item: 'case', label: null },
        { item: 'box', label: null },
      ],
      reason: 'Lupa dicatat',
    }),
  ]);
  expect(await flags(REPAIR_CONFLICT_KEY.accessoryRemoved)).toEqual([]);
  const removed = await s.pushAni([
    ticketOp('repair.ticket_details_corrected', {
      peripherals: [{ item: 'box', label: null }],
      reason: 'Dibawa pulang',
    }),
  ]);
  const rows = await flags(REPAIR_CONFLICT_KEY.accessoryRemoved);
  expect(rows).toEqual([
    expect.objectContaining({ entityId: TICKET, severity: 'significant', opAId: removed[0]!.id }),
  ]);
  expect(JSON.parse(rows[0]!.authorsJson!)).toEqual([s.ani.userId]);
  const event = await db
    .selectFrom('repairTicketEvents')
    .select('detailJson')
    .where('id', '=', removed[0]!.id)
    .executeTakeFirstOrThrow();
  expect(JSON.parse(event.detailJson)).toMatchObject({
    changes: [
      {
        field: 'peripherals',
        removed: [
          { item: 'charger', label: null },
          { item: 'case', label: null },
        ],
      },
    ],
  });
});

test('commission stays with whoever first finished a repair someone else reopened', async () => {
  const s = await store(7404);
  await s.pushPc(opened(s.pc));
  await s.pushAni(worked(s.ani, null, true));
  // Budi takes the finished phone, reopens it on Ani's old before photo, and finishes it again.
  await s.pushBudi(worked(s.budi, s.ani.userId, false));
  const document = { kind: 'repair.ticket', id: TICKET, label: 'x' };
  const later = (spec: OpSpec, n: number): OpSpec => ({ ...spec, timestamp: T0 + 400_000 + n });
  await s.pushPc([
    later(
      {
        type: 'money.charge_recorded',
        entityType: 'money_entry',
        entityId: id(0x30),
        payload: { document, amount: 750_000, account: 'service_revenue' },
      },
      1,
    ),
    later(
      {
        type: 'money.payment_received',
        entityType: 'money_entry',
        entityId: id(0x31),
        payload: { document, account: 'cash', amount: 750_000, reference: null, tendered: null },
      },
      2,
    ),
    later(
      ticketOp(
        'repair.device_returned',
        {
          handoverPhoto: photo(s.pc),
          signature: photo(s.pc),
          note: '',
          unpaidReason: null,
          checklist: [
            { item: 'charger', label: null, kind: 'accessory', done: true },
            { item: 'case', label: null, kind: 'accessory', done: true },
          ],
        },
        3,
      ),
      3,
    ),
  ]);
  await db
    .insertInto('payStoreRates')
    .values({
      id: id(0x40),
      tenantId: s.pc.tenantId,
      storeId: s.pc.storeId,
      commissionPercent: 40,
      setBy: s.pc.userId,
      setAt: BigInt(T0),
    })
    .execute();
  const earned = await s.forTenant(s.pc.tenantId, (tdb) =>
    earnedServisan(
      tdb as never,
      { tenantId: s.pc.tenantId, storeId: s.pc.storeId },
      { until: T0 + 10 * 3_600_000, technicianId: null },
    ),
  );
  expect(earned).toEqual([
    expect.objectContaining({ ticketId: TICKET, technicianId: s.ani.userId, commission: 300_000 }),
  ]);
});

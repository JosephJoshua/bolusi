// The owner's choices of 2026-12-09 on the server's own Postgres, through the real push path and the
// production modules: a priced servisan finished with no repair type (or a finished one given its
// first price), an accessory taken off intake's list and a cancel charging less than its record shows
// are accepted and flagged for an owner (01 §8.2 Rule 2), and commission stays with whoever first
// finished a repair that someone else reopened and finished again.
import { type DB, type ForTenant, type TenantDb } from '@bolusi/db-server';
import { createTestDatabase } from '@bolusi/db-server/testing';
import { INVENTORY_CONFLICT_KEY } from '@bolusi/modules/inventory';
import { MONEY_CONFLICT_KEY } from '@bolusi/modules/money';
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

/**
 * A servisan priced at Rp 750.000 for its LCD (or `price`), with no repair type, a charger and a case
 * left.
 */
function opened(world: ChainWorld, price = 750_000): OpSpec[] {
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
        quoteLines: [{ lineId: id(0x22), kind: 'part', description: 'LCD', amount: price }],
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
    .select(['entityType', 'entityId', 'severity', 'opAId', 'authorsJson'])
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
          { item: 'battery', label: null, warrantyDays: 7, needsVideo: false, grade: null },
        ],
      },
      2,
    ),
  ]);
  await s.pushAni(worked(s.ani, null, true));
  expect(await flags(REPAIR_CONFLICT_KEY.noRepairType)).toEqual([]);
});

const moneyOp = (n: number, type: string, payload: Record<string, unknown>): OpSpec => ({
  type,
  entityType: 'money_entry',
  entityId: id(n),
  payload: { document: { kind: 'repair.ticket', id: TICKET, label: 'x' }, ...payload },
});

/** Handed over with everything it came with. */
function handedOver(world: ChainWorld): OpSpec {
  return ticketOp(
    'repair.device_returned',
    {
      handoverPhoto: photo(world),
      signature: photo(world),
      note: '',
      unpaidReason: null,
      checklist: ['charger', 'case'].map((item) => ({
        item,
        label: null,
        kind: 'accessory',
        done: true,
      })),
    },
    3,
  );
}

/** A servisan handed back repaired, its warranty running, and claims on it finished for a reason. */
async function claimed(seed: number) {
  const s = await store(seed);
  await s.pushPc([
    ...opened(s.pc, 50_000),
    // Its warranty runs, so the claim needs nobody's exception.
    ticketOp(
      'repair.ticket_repair_types_changed',
      {
        repairTypes: [
          { item: 'battery', label: null, warrantyDays: 7, needsVideo: false, grade: null },
        ],
      },
      2,
    ),
    ...worked(s.pc, null, true),
    moneyOp(0x50, 'money.charge_recorded', { amount: 50_000, account: 'service_revenue' }),
    moneyOp(0x51, 'money.payment_received', {
      account: 'cash',
      amount: 50_000,
      reference: null,
      tendered: null,
    }),
    handedOver(s.pc),
  ]);
  const finishedClaim = async (n: number, reason: string, part: object | null = null) => {
    const [, intakeOp] = opened(s.pc, 0) as [OpSpec, OpSpec];
    const steps: OpSpec[] = [
      {
        ...intakeOp,
        payload: {
          ...(intakeOp.payload as object),
          claimOf: TICKET,
          ticketNumber: formatTicketNumber(s.pc.deviceId, n),
          quoteLines: [{ lineId: id(0x40 + n), kind: 'labour', description: 'Klaim', amount: 0 }],
        },
      },
      ...worked(s.pc, null, true).slice(0, -1),
      ticketOp('repair.marked_repaired', { note: '', claimReason: { reason, part } }, 3),
      // Home again, so the next claim may open.
      handedOver(s.pc),
    ];
    return s.pushPc(steps.map((step) => ({ ...step, entityId: id(0x30 + n) })));
  };
  return { ...s, finishedClaim };
}

test('a claim blamed on a part that never went into Rusak is flagged once; other reasons are not', async () => {
  const { finishedClaim } = await claimed(7405);
  await finishedClaim(2, 'work');
  expect(await flags(REPAIR_CONFLICT_KEY.claimPartMissing)).toEqual([]);
  const ops = await finishedClaim(3, 'part');
  expect(await flags(REPAIR_CONFLICT_KEY.claimPartMissing)).toEqual([
    expect.objectContaining({
      entityId: id(0x33),
      severity: 'significant',
      opAId: ops.find((op) => op.type === 'repair.marked_repaired')!.id,
    }),
  ]);
});

test('a part that failed a third time is flagged on the part, once while its flag waits', async () => {
  const { pc, finishedClaim } = await claimed(7406);
  const lcd = id(0x70);
  const stamp = { createdBy: pc.userId, updatedBy: pc.userId };
  await db
    .insertInto('inventoryItems')
    .values({
      id: lcd,
      tenantId: pc.tenantId,
      name: 'LCD',
      nameAuto: 0,
      archived: 0,
      fieldValues: '{}',
      createdAt: String(T0),
      updatedAt: String(T0),
      ...stamp,
    })
    .execute();
  const move = (n: number, kind: string, qty: number, ticketId: string, place: string) =>
    db
      .insertInto('inventoryMovements')
      .values({
        id: id(0x70 + n),
        tenantId: pc.tenantId,
        storeId: pc.storeId,
        itemId: lcd,
        kind,
        qty,
        at: String(T0 + n),
        userId: pc.userId,
        place,
        useKind: 'repair_ticket',
        useId: ticketId,
      })
      .execute();
  await move(1, 'taken', -1, TICKET, 'stock');
  const failed = async (n: number) => {
    // The old one went into Rusak, so nothing else about the claim is flagged.
    await move(n, 'put_back', 1, id(0x30 + n), 'rusak');
    return finishedClaim(n, 'part', { itemId: lcd, name: 'LCD' });
  };
  await failed(2);
  await failed(3);
  expect(await flags(INVENTORY_CONFLICT_KEY.oftenFaulty)).toEqual([]);
  const ops = await failed(4);
  const once = [
    expect.objectContaining({
      entityId: lcd,
      entityType: 'inventory_item',
      opAId: ops.find((op) => op.type === 'repair.marked_repaired')!.id,
    }),
  ];
  expect(await flags(INVENTORY_CONFLICT_KEY.oftenFaulty)).toEqual(once);
  await failed(5);
  expect(await flags(INVENTORY_CONFLICT_KEY.oftenFaulty)).toEqual(once);
});

const TERMS = { label: null, warrantyDays: 0, needsVideo: false };

test('an installation that took a dearer sparepart than it charged for is flagged once', async () => {
  const s = await store(7412);
  const lcd = id(0x80);
  const stamp = { createdBy: s.pc.userId, updatedBy: s.pc.userId };
  await db
    .insertInto('inventoryItems')
    .values({
      id: lcd,
      tenantId: s.pc.tenantId,
      name: 'LCD',
      nameAuto: 0,
      archived: 0,
      fieldValues: '{}',
      createdAt: String(T0),
      updatedAt: String(T0),
      ...stamp,
    })
    .execute();
  const [customer, intake] = opened(s.pc, 300_000);
  await db
    .insertInto('salesPriceHistory')
    .values({
      id: id(0x82),
      tenantId: s.pc.tenantId,
      itemId: lcd,
      categoryId: s.pc.tenantId,
      price: '300000',
      setAt: String(T0 - 1_000),
      setBy: s.pc.userId,
    })
    .execute();
  await s.pushPc([
    customer!,
    {
      type: 'repair.intake_options_changed',
      entityType: 'repair_intake_options',
      entityId: s.pc.tenantId,
      storeId: null,
      schemaVersion: 5,
      payload: { list: 'repairTypes', items: [{ id: 'partInstall', ...TERMS }], before: [] },
    },
    {
      ...intake!,
      schemaVersion: 6,
      payload: {
        ...(intake!.payload as object),
        repairTypes: [{ item: 'partInstall', ...TERMS, grade: null }],
        quoteLines: [
          { lineId: id(0x22), kind: 'part', description: 'LCD', amount: 300_000, itemId: lcd },
          { lineId: id(0x23), kind: 'labour', description: 'Pasang', amount: 50_000, itemId: null },
        ],
      },
    },
  ]);
  // Two taken where the customer was charged for one.
  await db
    .insertInto('inventoryMovements')
    .values({
      id: id(0x81),
      tenantId: s.pc.tenantId,
      storeId: s.pc.storeId,
      itemId: lcd,
      kind: 'taken',
      qty: -2,
      at: String(T0 + 1),
      userId: s.ani.userId,
      place: 'stock',
      useKind: 'repair_ticket',
      useId: TICKET,
    })
    .execute();
  const done = await s.pushAni(worked(s.ani, null, true));
  const once = [expect.objectContaining({ entityId: TICKET, opAId: done.at(-1)!.id })];
  expect(await flags(REPAIR_CONFLICT_KEY.belowList)).toEqual(once);
  await s.pushBudi(worked(s.budi, s.ani.userId, false));
  expect(await flags(REPAIR_CONFLICT_KEY.belowList)).toEqual(once);
});

test('a third piece dead on the shelf flags the part when the supplier is to blame, not the store', async () => {
  const s = await store(7407);
  const cable = id(0x70);
  await db
    .insertInto('inventoryItems')
    .values({
      id: cable,
      tenantId: s.pc.tenantId,
      name: 'Kabel',
      nameAuto: 0,
      archived: 0,
      fieldValues: '{}',
      createdAt: String(T0),
      updatedAt: String(T0),
      createdBy: s.pc.userId,
      updatedBy: s.pc.userId,
    })
    .execute();
  await db
    .insertInto('inventoryMovements')
    .values({
      id: id(0x80),
      tenantId: s.pc.tenantId,
      storeId: s.pc.storeId,
      itemId: cable,
      kind: 'received',
      qty: 10,
      at: String(T0 - 1),
      userId: s.pc.userId,
      place: 'stock',
    })
    .execute();
  const dead = (n: number, qty: number, cause: 'supplier' | 'store') =>
    s.pushPc([
      {
        type: 'inventory.stock_damaged',
        entityType: 'inventory_movement',
        entityId: id(0x70 + n),
        schemaVersion: 2,
        payload: { itemId: cable, qty, note: 'Mati', cause },
      },
    ]);
  await dead(1, 2, 'supplier');
  const [before] = await dead(2, 1, 'store');
  expect(await flags(INVENTORY_CONFLICT_KEY.oftenFaulty)).toEqual([]);
  // Its own "Masuk Rusak" flag stays: this one names the change before it as well.
  await dead(3, 1, 'supplier');
  expect(await flags(INVENTORY_CONFLICT_KEY.intoRusak)).toHaveLength(3);
  expect(await flags(INVENTORY_CONFLICT_KEY.oftenFaulty)).toEqual([
    expect.objectContaining({
      entityId: cable,
      entityType: 'inventory_item',
      opAId: before!.id,
    }),
  ]);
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
      commissionTenths: 400,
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

/** A price change the customer agreed to, counting at once. */
const priced = (line: number, amount: number): OpSpec =>
  ticketOp(
    'repair.quote_changed',
    {
      lineId: id(line),
      kind: 'labour',
      description: 'Ganti LCD',
      amount,
      reason: 'Harga disepakati',
      customerAgreed: true,
      fromProposal: false,
      waitsForCustomer: false,
    },
    2,
  );

test('a servisan taken in at Rp 0 and given its first price after Selesai is flagged once', async () => {
  const s = await store(7404);
  await s.pushPc(opened(s.pc, 0));
  await s.pushAni(worked(s.ani, null, true));
  // Finished at Rp 0: nothing to judge yet.
  expect(await flags(REPAIR_CONFLICT_KEY.noRepairType)).toEqual([]);
  const [first] = await s.pushPc([priced(0x30, 500_000)]);
  expect(await flags(REPAIR_CONFLICT_KEY.noRepairType)).toEqual([
    expect.objectContaining({ entityId: TICKET, opAId: first!.id }),
  ]);
  // Priced again: its first price was the one judged.
  await s.pushPc([priced(0x31, 50_000)]);
  expect(await flags(REPAIR_CONFLICT_KEY.noRepairType)).toHaveLength(1);
});

test('a Rp 0 servisan priced before its Selesai is flagged at the Selesai only', async () => {
  const s = await store(7405);
  await s.pushPc(opened(s.pc, 0));
  await s.pushPc([priced(0x30, 500_000)]);
  expect(await flags(REPAIR_CONFLICT_KEY.noRepairType)).toEqual([]);
  const done = await s.pushAni(worked(s.ani, null, true));
  expect(await flags(REPAIR_CONFLICT_KEY.noRepairType)).toEqual([
    expect.objectContaining({ opAId: done.at(-1)!.id }),
  ]);
});

// Cancels and fees are decisions, so a person's own phone records them, after the work it shows.
const fees = (beforeWork: number, afterWork: number): OpSpec => ({
  type: 'repair.store_cancel_fees_changed',
  schemaVersion: 2,
  entityType: 'repair_store_cancel_fees',
  entityId: '',
  payload: { beforeWork, afterWork, unrepairable: 0 },
});
const cancel = (fee: number, standardFee: number): OpSpec =>
  ticketOp('repair.ticket_cancelled', { reason: 'Pelanggan batal', fee, standardFee }, 2);

test('a cancel naming a store fee the records do not give is flagged; one showing its cut is not', async () => {
  const s = await store(7406);
  await s.pushAni([{ ...fees(50_000, 100_000), entityId: s.pc.storeId }]);
  await s.pushPc(opened(s.pc));
  await s.pushAni([
    ticketOp('repair.ticket_claimed', { from: null }, 2),
    ticketOp('repair.work_photos_added', { stage: 'before', photos: [photo(s.ani)] }),
    ticketOp('repair.work_started', {}, 2),
  ]);
  // Rp 0 beside the store's Rp 100.000: the owners' list of cancels shows the cut itself.
  await s.pushBudi([cancel(0, 100_000)]);
  expect(await flags(REPAIR_CONFLICT_KEY.cancelFeeLow)).toEqual([]);
  await s.pushBudi([ticketOp('repair.ticket_reopened', { reason: 'Pelanggan jadi servis' }, 2)]);
  // Rp 0 beside a store fee of Rp 0, after work started at a Rp 100.000 store: nothing would show it.
  const [hidden] = await s.pushBudi([cancel(0, 0)]);
  expect(await flags(REPAIR_CONFLICT_KEY.cancelFeeLow)).toEqual([
    expect.objectContaining({ entityId: TICKET, severity: 'significant', opAId: hidden!.id }),
  ]);
});

test('a finished servisan cancelled at the store fee is flagged against its price', async () => {
  const s = await store(7407);
  await s.pushAni([{ ...fees(50_000, 100_000), entityId: s.pc.storeId }]);
  await s.pushPc(opened(s.pc));
  await s.pushAni(worked(s.ani, null, true));
  // Reopened, so it no longer stands repaired; its Selesai does.
  await s.pushAni([ticketOp('repair.work_started', {}, 2)]);
  const [low] = await s.pushBudi([cancel(100_000, 100_000)]);
  expect(await flags(REPAIR_CONFLICT_KEY.cancelFeeLow)).toEqual([
    expect.objectContaining({ opAId: low!.id }),
  ]);
});

test('every servisan a technician gave up on waits for an owner, once', async () => {
  const s = await store(7411);
  await s.pushPc(opened(s.pc));
  await s.pushAni([
    ticketOp('repair.ticket_claimed', { from: null }, 2),
    ticketOp('repair.work_photos_added', { stage: 'before', photos: [photo(s.ani)] }),
    ticketOp('repair.work_started', {}, 2),
    ticketOp('repair.work_photos_added', { stage: 'after', photos: [photo(s.ani)] }),
  ]);
  const giveUp = ticketOp('repair.unrepairable_marked', { reason: 'board', note: '', fee: 0 });
  const [marked] = await s.pushAni([giveUp]);
  const waiting = [
    expect.objectContaining({ entityId: TICKET, severity: 'significant', opAId: marked!.id }),
  ];
  expect(await flags(REPAIR_CONFLICT_KEY.unrepairable)).toEqual(waiting);
  // Opened again and given up on again before anyone checked: still one flag.
  await s.pushBudi([ticketOp('repair.ticket_reopened', { reason: 'Coba teknisi lain' }, 2)]);
  await s.pushAni([giveUp]);
  expect(await flags(REPAIR_CONFLICT_KEY.unrepairable)).toEqual(waiting);
});

test('what the shop broke waits for the owner once', async () => {
  const s = await store(7415);
  await s.pushPc(opened(s.pc));
  const broke = (cost: number | null) =>
    ticketOp('repair.shop_damage_set', { damage: { what: 'Kabel layar putus', cost } });
  const [first] = await s.pushAni([broke(null)]);
  const waiting = [
    expect.objectContaining({ entityId: TICKET, severity: 'significant', opAId: first!.id }),
  ];
  expect(await flags(REPAIR_CONFLICT_KEY.shopDamage)).toEqual(waiting);
  // Its cost, before anyone looked: still one flag.
  await s.pushAni([broke(150_000)]);
  expect(await flags(REPAIR_CONFLICT_KEY.shopDamage)).toEqual(waiting);
});

test('a phone given back as beyond repair below the store fee is flagged, at the fee it is not', async () => {
  const s = await store(7412);
  const set: OpSpec = {
    ...fees(50_000, 100_000),
    entityId: s.pc.storeId,
    payload: { beforeWork: 50_000, afterWork: 100_000, unrepairable: 75_000 },
  };
  await s.pushAni([set]);
  await s.pushPc(opened(s.pc));
  await s.pushAni([
    ticketOp('repair.ticket_claimed', { from: null }, 2),
    ticketOp('repair.work_photos_added', { stage: 'before', photos: [photo(s.ani)] }),
    ticketOp('repair.work_started', {}, 2),
    ticketOp('repair.work_photos_added', { stage: 'after', photos: [photo(s.ani)] }),
  ]);
  const giveUp = (fee: number) =>
    ticketOp('repair.unrepairable_marked', { reason: 'board', note: '', fee });
  await s.pushAni([giveUp(75_000)]);
  expect(await flags(REPAIR_CONFLICT_KEY.cancelFeeLow)).toEqual([]);
  await s.pushBudi([ticketOp('repair.ticket_reopened', { reason: 'Coba lagi' }, 2)]);
  const [low] = await s.pushAni([giveUp(0)]);
  expect(await flags(REPAIR_CONFLICT_KEY.cancelFeeLow)).toEqual([
    expect.objectContaining({ entityId: TICKET, opAId: low!.id }),
  ]);
});

test('a finished servisan cancelled at its price is not flagged', async () => {
  const s = await store(7408);
  await s.pushAni([{ ...fees(50_000, 100_000), entityId: s.pc.storeId }]);
  await s.pushPc(opened(s.pc));
  await s.pushAni(worked(s.ani, null, true));
  await s.pushBudi([cancel(750_000, 100_000)]);
  expect(await flags(REPAIR_CONFLICT_KEY.cancelFeeLow)).toEqual([]);
});

test('a payment reaching the server on a cancelled servisan is flagged for the owner', async () => {
  const s = await store(7409);
  await s.pushPc(opened(s.pc));
  await s.pushAni(worked(s.ani, null, true));
  const document = { kind: 'repair.ticket', id: TICKET, label: 'x' };
  const payment = (entityId: string, amount: number, n: number): OpSpec => ({
    type: 'money.payment_received',
    entityType: 'money_entry',
    entityId,
    timestamp: T0 + 400_000 + n,
    payload: { document, account: 'cash', amount, reference: null, tendered: null },
  });
  // A DP while the servisan stands is an ordinary payment.
  await s.pushPc([payment(id(0x40), 100_000, 1)]);
  expect(await flags(MONEY_CONFLICT_KEY.paidAfterCancel)).toEqual([]);
  await s.pushBudi([cancel(0, 0)]);
  // The counter, which had not heard of the cancel, took the rest of the bill at its handover.
  const [late] = await s.pushPc([payment(id(0x41), 650_000, 2)]);
  expect(await flags(MONEY_CONFLICT_KEY.paidAfterCancel)).toEqual([
    expect.objectContaining({ entityId: id(0x41), severity: 'significant', opAId: late!.id }),
  ]);
});

test('a payment on a cancelled servisan keeps that flag though its account was turned off too', async () => {
  const s = await store(7410);
  const account = (active: boolean): OpSpec => ({
    type: 'money.account_saved',
    entityType: 'money_account',
    entityId: id(0x4a),
    payload: { kind: 'transfer', name: 'BRI toko', active },
  });
  await s.pushAni([account(true)]);
  await s.pushPc(opened(s.pc));
  await s.pushAni(worked(s.ani, null, true));
  await s.pushAni([account(false)]);
  await s.pushBudi([cancel(0, 0)]);
  const [late] = await s.pushPc([
    {
      type: 'money.payment_received',
      entityType: 'money_entry',
      entityId: id(0x42),
      timestamp: T0 + 400_000,
      payload: {
        document: { kind: 'repair.ticket', id: TICKET, label: 'x' },
        account: `account:${id(0x4a)}`,
        amount: 750_000,
        reference: null,
        tendered: null,
      },
    },
  ]);
  // The one that stops the counter from giving it back before an owner looked.
  expect(await flags(MONEY_CONFLICT_KEY.paidAfterCancel)).toEqual([
    expect.objectContaining({ entityId: id(0x42), opAId: late!.id }),
  ]);
  expect(await flags(MONEY_CONFLICT_KEY.accountClosed)).toEqual([]);
});

// Stock the server prices itself (owner decision 2026-12-08): a supplier delivery counted in after
// its bill was entered, on a phone that holds no bills or costs, gets the bill's price, recorded as
// `inventory.stock_costed` signed by the business's system device in the push transaction. Without
// a system key nothing is priced. Real Postgres, the production modules.
import { type DB, type ForTenant, type TenantDb } from '@bolusi/db-server';
import { createTestDatabase } from '@bolusi/db-server/testing';
import { PURCHASING_CONFLICT_KEY, landedCosts } from '@bolusi/modules/purchasing';
import { oddCostsOf } from '@bolusi/modules/inventory';
import { formatTicketNumber } from '@bolusi/modules/repair';
import { ChainBuilder, makeWorld, type ChainWorld, type OpSpec } from '@bolusi/test-support';
import { sql, type Kysely } from 'kysely';
import { afterEach, beforeEach, expect, inject, test } from 'vitest';

import { resolveDeps, SERVER_MODULES } from '../../../src/deps.js';
import { serverCryptoPort } from '../../../src/oplog/crypto.js';
import { processPushBatch } from '../../../src/oplog/pipeline.js';
import type { SystemSigner } from '../../../src/oplog/system-op.js';
import type { OplogPipelineDeps } from '../../../src/oplog/types.js';
import { buildConflictDetection } from '../../../src/sync/conflict-wiring.js';
import { buildSystemWrites } from '../../../src/sync/system-writes.js';
import { SERVER_FOLLOW_UPS } from '@bolusi/modules';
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
  `01920000-0000-7000-8000-0000000f${n.toString(16).padStart(4, '0')}`;

function same(world: ChainWorld) {
  return { tenantId: world.tenantId, storeId: world.storeId, userId: world.userId };
}

const SYSTEM_USER = id(0x5e);

/**
 * The owner's PC and a counter phone of one store, and the tenant's system actor and device.
 * `withKey` false is a server with no system key: nothing is priced.
 */
async function store(seed: number, withKey = true) {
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
  await db
    .insertInto('users')
    .values({
      id: SYSTEM_USER,
      tenantId: pc.tenantId,
      name: 'system',
      isSystem: true,
      createdAt: 1_726_000_000_000n,
    })
    .execute();
  const sign: SystemSigner = (hash) => serverCryptoPort.sign(hash, system.secretKey);
  const base = resolveDeps({ forTenant: forTenantOn(db), now: () => T0 + 3_600_000 });
  const deps: OplogPipelineDeps = {
    forTenant: base.forTenant,
    crypto: base.serverCrypto,
    now: base.now,
    newId: base.newOpLogId,
    registry: base.opRegistry,
    projections: base.projections,
    ...(withKey
      ? {
          systemWrites: buildSystemWrites({
            followUps: SERVER_FOLLOW_UPS,
            keyStore: { getSystemSigner: () => sign },
            registry: base.opRegistry,
            crypto: serverCryptoPort,
            now: base.now,
            newId: base.newOpLogId,
          }),
          detectConflicts: buildConflictDetection({
            modules: SERVER_MODULES,
            keyStore: { getSystemSigner: () => sign },
            crypto: serverCryptoPort,
            now: base.now,
            newId: base.newOpLogId,
          }),
        }
      : {}),
  };
  const push = async (world: ChainWorld, chain: ChainBuilder, specs: OpSpec[]) => {
    const ops = specs.map((spec) => chain.append(spec));
    const result = await processPushBatch(deps, await provenIdentity(db, world), ops);
    expect(result.results).toEqual(ops.map(() => expect.objectContaining({ status: 'accepted' })));
    return ops;
  };
  return {
    pc,
    system,
    deps,
    pushPc: (specs: OpSpec[]) => push(pc, pcChain, specs),
    /** Pushes from the owner's PC and returns the server's answers, accepted or not. */
    tryPc: async (specs: OpSpec[]) =>
      (
        await processPushBatch(
          deps,
          await provenIdentity(db, pc),
          specs.map((spec) => pcChain.append(spec)),
        )
      ).results,
    pushPhone: (specs: OpSpec[]) => push(phone, phoneChain, specs),
  };
}

const SUPPLIER = id(0x10);
const ORDER = id(0x20);
const SCREEN = id(0x30);
const BATTERY = id(0x31);
// The nota adds Rp 25.000 ongkir and takes Rp 10.000 off.
const BILLED = {
  charges: 25_000,
  discount: 10_000,
  lines: [
    { itemId: SCREEN, qty: 3, unitPrice: 180_000 },
    { itemId: BATTERY, qty: 2, unitPrice: 60_000 },
  ],
};

const part = (itemId: string, name: string): OpSpec => ({
  type: 'inventory.item_added',
  entityType: 'inventory_item',
  entityId: itemId,
  storeId: null,
  timestamp: T0,
  payload: {
    name,
    nameAuto: false,
    code: null,
    barcode: null,
    categoryId: null,
    values: {},
    tags: [],
    fits: [],
  },
});

/** Parts, a supplier, an order placed for 3 screens and 2 batteries, and its bill. */
function orderedAndBilled(deviceId: string): OpSpec[] {
  return [
    part(SCREEN, 'LCD Samsung A14'),
    part(BATTERY, 'Baterai Samsung A14'),
    {
      type: 'purchasing.supplier_added',
      entityType: 'purchasing_supplier',
      entityId: SUPPLIER,
      storeId: null,
      timestamp: T0,
      payload: { name: 'Sumber Jaya', phone: null, note: null },
    },
    {
      type: 'purchasing.order_drafted',
      entityType: 'purchasing_order',
      entityId: ORDER,
      timestamp: T0 + 1,
      payload: {
        orderNumber: `PO-${formatTicketNumber(deviceId, 1)}`,
        supplierId: SUPPLIER,
        note: null,
        lines: [
          { itemId: SCREEN, name: 'LCD Samsung A14', qty: 3 },
          { itemId: BATTERY, name: 'Baterai Samsung A14', qty: 2 },
        ],
      },
    },
    {
      type: 'purchasing.order_placed',
      entityType: 'purchasing_order',
      entityId: ORDER,
      timestamp: T0 + 2,
      payload: {},
    },
    {
      type: 'purchasing.bill_recorded',
      entityType: 'purchasing_bill',
      schemaVersion: 3,
      entityId: id(0x40),
      timestamp: T0 + 3,
      payload: {
        billNumber: `TG-${formatTicketNumber(deviceId, 1)}`,
        supplierId: SUPPLIER,
        orderId: ORDER,
        supplierRef: null,
        billedOn: Date.UTC(2024, 8, 10),
        dueOn: null,
        note: null,
        charges: BILLED.charges,
        discount: BILLED.discount,
        lines: BILLED.lines.map((line) => ({ ...line, name: 'Sparepart' })),
      },
    },
  ];
}

/** The phone counts 2 screens in: the receipt and its stock movement, no price. */
function received(at: number): OpSpec[] {
  const receipt = id(0x50);
  return [
    {
      type: 'purchasing.order_received',
      entityType: 'purchasing_receipt',
      entityId: receipt,
      timestamp: at,
      payload: { orderId: ORDER, note: null, lines: [{ itemId: SCREEN, qty: 2 }] },
    },
    {
      type: 'inventory.stock_received',
      entityType: 'inventory_movement',
      entityId: id(0x51),
      timestamp: at,
      payload: {
        itemId: SCREEN,
        qty: 2,
        source: { kind: 'purchase_receipt', id: receipt, label: 'PO' },
      },
    },
  ];
}

test('a delivery counted in after its bill gets the bill’s price, signed by the system device', async () => {
  const s = await store(7501);
  await s.pushPc(orderedAndBilled(s.pc.deviceId));
  // The label is checked against the order number.
  const specs = received(T0 + 1_000);
  const label = `PO-${formatTicketNumber(s.pc.deviceId, 1)}`;
  const stock = specs[1]!;
  (stock.payload as { source: { label: string } }).source.label = label;
  await s.pushPhone(specs);

  const cost = await db
    .selectFrom('inventoryCosts')
    .select(['movementId', 'unitCost', 'userId', 'storeId'])
    .execute();
  expect(cost).toEqual([
    {
      movementId: id(0x51),
      unitCost: String(landedCosts([BILLED]).get(SCREEN)),
      userId: SYSTEM_USER,
      storeId: s.pc.storeId,
    },
  ]);
  const op = await db
    .selectFrom('operations')
    .select(['deviceId', 'type', 'entityId', 'source'])
    .where('type', '=', 'inventory.stock_costed')
    .executeTakeFirstOrThrow();
  expect(op).toEqual({
    deviceId: s.system.deviceId,
    type: 'inventory.stock_costed',
    entityId: id(0x51),
    source: 'system',
  });
});

test('without a system key the delivery stays unpriced, as before', async () => {
  const s = await store(7502, false);
  await s.pushPc(orderedAndBilled(s.pc.deviceId));
  const specs = received(T0 + 1_000);
  (specs[1]!.payload as { source: { label: string } }).source.label =
    `PO-${formatTicketNumber(s.pc.deviceId, 1)}`;
  await s.pushPhone(specs);
  expect(await db.selectFrom('inventoryCosts').selectAll().execute()).toEqual([]);
});

const CATEGORY = id(0x70);

/** B's report of pieces that came in broken. */
const REPORT = id(0x65);
const DECISION = id(0x66);

const reportedBroken = (
  entityId: string,
  transferId: string,
  fromStoreId: string,
  qty: number,
  by: Pick<ChainWorld, 'userId' | 'deviceId'>,
): OpSpec => ({
  type: 'inventory.transfer_damage_reported',
  entityType: 'inventory_transfer_damage',
  entityId,
  timestamp: T0 + 1_000,
  payload: {
    transferId,
    fromStoreId,
    note: 'Dus penyok',
    photo: {
      mediaId: id(0x67),
      sha256: 'a'.repeat(64),
      mime: 'image/jpeg',
      type: 'image',
      sizeBytes: 1_000,
      capturedAt: T0,
      location: null,
      userId: by.userId,
      deviceId: by.deviceId,
    },
    lines: [{ itemId: SCREEN, qty }],
  },
});

/** The sending owner's word on who pays for `qty` broken screens. */
const decided = (
  outcome: 'damaged' | 'charged',
  qty: number,
  entityId = DECISION,
  toStoreId = id(0xb0),
): OpSpec => ({
  type: 'inventory.transfer_settled',
  entityType: 'inventory_transfer_settlement',
  entityId,
  timestamp: T0 + 2_000,
  payload: {
    transferId: id(0x61),
    toStoreId,
    reason: null,
    lines: [{ itemId: SCREEN, outcome, qty }],
  },
});

/** The screens a store holds in stock and in Rusak, and what its Rusak came in at. */
async function held(storeId: string) {
  const moves = await db
    .selectFrom('inventoryMovements as m')
    .leftJoin('inventoryCosts as c', 'c.movementId', 'm.id')
    .select(['m.place', 'm.kind', 'm.qty', 'm.fromPlace', 'm.userId', 'c.unitCost'])
    .where('m.storeId', '=', storeId)
    .where('m.itemId', '=', SCREEN)
    .execute();
  const sum = (place: string) =>
    moves.reduce(
      (total, m) =>
        total +
        (m.place === place ? Number(m.qty) : 0) -
        (m.fromPlace === place ? Number(m.qty) : 0),
      0,
    );
  return {
    stock: sum('stock'),
    rusak: sum('rusak'),
    cameInBroken: moves
      .filter((m) => m.place === 'rusak' && m.kind === 'received')
      .map((m) => [Number(m.qty), m.unitCost, m.userId]),
  };
}

const refusedFor = (reason: string) =>
  expect.objectContaining({ status: 'rejected', reason: `inventory.refusal.${reason}` });

/**
 * A Kiriman of 4 screens from this store (bought at Rp 120.000 a piece) to store B of the same
 * business, and its arrival at B. `gudang` makes the sender a Gudang; `before` are the sender's ops
 * between the send and the arrival (a markup, a line price).
 */
async function kiriman(
  seed: number,
  {
    gudang = false,
    cost = 120_000,
    markup,
    before = () => [],
    broken = 0,
    toGudang = false,
  }: {
    gudang?: boolean;
    /** What the sender paid a piece; null: it has no cost for it. */
    cost?: number | null;
    markup?: number;
    before?: (transfer: string, pc: ChainWorld) => OpSpec[];
    /** Of the 4 pieces, how many B reports broken instead of counting them in. */
    broken?: number;
    /** Makes store B a Gudang. */
    toGudang?: boolean;
  } = {},
) {
  const s = await store(seed);
  if (gudang) {
    await db
      .updateTable('stores')
      .set({ kind: 'warehouse' })
      .where('id', '=', s.pc.storeId)
      .execute();
  }
  // Store B of the same business, its own phone, the owner working at both.
  const storeB = id(0xb0);
  await db
    .insertInto('stores')
    .values({
      id: storeB,
      tenantId: s.pc.tenantId,
      name: 'Toko B',
      kind: toGudang ? 'warehouse' : 'store',
      createdAt: 1_726_000_000_000n,
    })
    .execute();
  await db
    .insertInto('userStores')
    .values({ userId: s.pc.userId, storeId: storeB, tenantId: s.pc.tenantId })
    .execute();
  const b: ChainWorld = {
    ...makeWorld(seed + 300, serverCryptoPort),
    tenantId: s.pc.tenantId,
    storeId: storeB,
    userId: s.pc.userId,
  };
  const bChain = new ChainBuilder(b, serverCryptoPort, T0);
  await seedDevice(db, b, { lastSeq: 1, lastHash: bChain.genesis().hash });
  // Last heard from the server before any of this.
  await db.updateTable('devices').set({ lastSyncAt: 1n }).where('id', '=', b.deviceId).execute();

  const count = id(0x60);
  const transfer = id(0x61);
  const transferNumber = `TR-${formatTicketNumber(s.pc.deviceId, 1)}`;
  const screen = part(SCREEN, 'LCD Samsung A14');
  (screen.payload as { categoryId: string | null }).categoryId = CATEGORY;
  await s.pushPc([
    {
      type: 'inventory.category_added',
      entityType: 'inventory_category',
      entityId: CATEGORY,
      storeId: null,
      timestamp: T0,
      payload: { name: 'LCD', isPart: true, fields: [], nameFormat: 'LCD' },
    },
    screen,
    {
      type: 'inventory.stock_counted',
      entityType: 'inventory_movement',
      entityId: count,
      timestamp: T0 + 1,
      payload: { itemId: SCREEN, counted: 10, expected: 0, note: null },
    },
    ...(cost === null
      ? []
      : [
          {
            type: 'inventory.opening_cost_set',
            entityType: 'inventory_cost',
            entityId: count,
            timestamp: T0 + 2,
            payload: { itemId: SCREEN, unitCost: cost },
          },
        ]),
    ...(markup === undefined
      ? []
      : [
          {
            type: 'inventory.markup_set',
            entityType: 'inventory_markup',
            entityId: CATEGORY,
            timestamp: T0 + 2,
            payload: { percent: markup },
          },
        ]),
    {
      type: 'inventory.transfer_sent',
      entityType: 'inventory_transfer',
      entityId: transfer,
      timestamp: T0 + 3,
      payload: {
        transferNumber,
        toStoreId: storeB,
        note: null,
        lines: [{ itemId: SCREEN, name: 'LCD Samsung A14', qty: 4 }],
      },
    },
    {
      type: 'inventory.stock_sent',
      entityType: 'inventory_movement',
      entityId: id(0x62),
      timestamp: T0 + 3,
      payload: {
        itemId: SCREEN,
        qty: 4,
        sink: { kind: 'transfer', id: transfer, label: transferNumber, toStoreId: storeB },
      },
    },
    ...before(transfer, s.pc),
  ]);
  const arrival = id(0x63);
  const ops = [
    {
      type: 'inventory.transfer_received',
      entityType: 'inventory_transfer_arrival',
      entityId: arrival,
      timestamp: T0 + 1_000,
      payload: {
        transferId: transfer,
        fromStoreId: s.pc.storeId,
        note: null,
        lines: [{ itemId: SCREEN, qty: 4 - broken }],
      },
    },
    {
      type: 'inventory.stock_received',
      entityType: 'inventory_movement',
      entityId: id(0x64),
      timestamp: T0 + 1_000,
      payload: {
        itemId: SCREEN,
        qty: 4 - broken,
        source: { kind: 'transfer_arrival', id: arrival, label: transferNumber },
      },
    },
    ...(broken === 0 ? [] : [reportedBroken(REPORT, transfer, s.pc.storeId, broken, b)]),
  ].map((spec) => bChain.append(spec));
  const result = await processPushBatch(s.deps, await provenIdentity(db, b), ops);
  expect(result.results).toEqual(ops.map(() => expect.objectContaining({ status: 'accepted' })));
  const costs = await db
    .selectFrom('inventoryCosts')
    .select(['movementId', 'unitCost', 'userId', 'storeId'])
    .where('storeId', '=', storeB)
    .execute();
  /** Pushes one more op from store B's device, returning the server's answer. */
  const pushB = async (spec: OpSpec) =>
    (await processPushBatch(s.deps, await provenIdentity(db, b), [bChain.append(spec)])).results[0];
  /** Pushes ops of one command from store B's device, returning the server's answers. */
  const pushBAll = async (specs: readonly OpSpec[]) =>
    (
      await processPushBatch(
        s.deps,
        await provenIdentity(db, b),
        specs.map((spec) => bChain.append(spec)),
      )
    ).results;
  return { s, b, transfer, costs, pushB, pushBAll };
}

test('a Kiriman arrival comes in at the sending store’s average when it was sent', async () => {
  const { s, costs } = await kiriman(7503);
  expect(costs).toEqual([
    { movementId: id(0x64), unitCost: '120000', userId: SYSTEM_USER, storeId: id(0xb0) },
  ]);
  // Harga kirim is a Gudang's: a shop's markup is refused.
  expect(
    await s.tryPc([
      {
        type: 'inventory.markup_set',
        entityType: 'inventory_markup',
        entityId: CATEGORY,
        timestamp: T0 + 2_000,
        payload: { percent: 20 },
      },
    ]),
  ).toEqual([expect.objectContaining({ status: 'rejected', code: 'SCOPE_VIOLATION' })]);
});

test('broken pieces the sending store pays for come into its Rusak, once, and B owes nothing for them', async () => {
  const { s, pushB } = await kiriman(7530, { gudang: true, markup: 15, broken: 1 });
  expect(await held(id(0xb0))).toMatchObject({ stock: 3, rusak: 0 });
  expect(await held(s.pc.storeId)).toMatchObject({ stock: 6, rusak: 0 });
  await s.pushPc([decided('damaged', 1)]);
  expect(await held(s.pc.storeId)).toEqual({
    stock: 6,
    rusak: 1,
    // No price of its own: back at the store's average, like every piece a Kiriman gives back.
    cameInBroken: [[1, null, SYSTEM_USER]],
  });
  expect(await held(id(0xb0))).toMatchObject({ stock: 3, rusak: 0 });
  // Decided once: neither again nor taken back by the store that reported it.
  expect(await s.tryPc([decided('charged', 1, id(0x6a))])).toEqual([refusedFor('nothingToSettle')]);
  expect(
    await pushB({
      type: 'inventory.transfer_damage_withdrawn',
      entityType: 'inventory_transfer_damage',
      entityId: REPORT,
      timestamp: T0 + 3_000,
      payload: { transferId: id(0x61), fromStoreId: s.pc.storeId },
    }),
  ).toEqual(refusedFor('damageDecided'));
});

test('broken pieces the receiving store pays for come into its Rusak at harga kirim, and stay', async () => {
  const { s, pushB, pushBAll } = await kiriman(7531, { gudang: true, markup: 15, broken: 1 });
  // Nobody but the server counts in what an owner decided.
  const own = (settlementId: string): OpSpec => ({
    type: 'inventory.transfer_received',
    entityType: 'inventory_transfer_arrival',
    entityId: id(0x6b),
    timestamp: T0 + 1_500,
    payload: {
      transferId: id(0x61),
      fromStoreId: s.pc.storeId,
      note: null,
      settlementId,
      lines: [{ itemId: SCREEN, qty: 1 }],
    },
  });
  expect((await pushB(own(DECISION)))?.status).toBe('rejected');
  await s.pushPc([decided('charged', 1)]);
  expect(await held(id(0xb0))).toEqual({
    stock: 3,
    rusak: 1,
    cameInBroken: [[1, '138000', SYSTEM_USER]],
  });
  expect(await held(s.pc.storeId)).toMatchObject({ stock: 6, rusak: 0 });
  const arrival = await db
    .selectFrom('inventoryTransferArrivals')
    .select(['id', 'storeId'])
    .where('settlementId', '=', DECISION)
    .execute();
  expect(arrival).toEqual([{ id: expect.any(String), storeId: id(0xb0) }]);
  // It pays on another store's word, so its owner is told.
  expect(await flagsOf('inventory.rusak_sent_back')).toEqual([
    { entityId: arrival[0]!.id, storeId: id(0xb0) },
  ]);
  // The receiving store cannot void its way out of what the sender's owner decided.
  const voided = await pushBAll([
    {
      type: 'inventory.transfer_arrival_voided',
      entityType: 'inventory_transfer_arrival',
      entityId: arrival[0]!.id,
      timestamp: T0 + 3_000,
      payload: { fromStoreId: s.pc.storeId, reason: 'Tidak mau bayar' },
    },
  ]);
  expect(voided[0]?.status).toBe('rejected');
  expect(await held(id(0xb0))).toMatchObject({ stock: 3, rusak: 1 });
});

test('only the receiving store reports broken pieces, and only the sending store decides', async () => {
  const { s, b, transfer, pushB } = await kiriman(7532, { broken: 1 });
  expect((await s.tryPc([reportedBroken(id(0x6c), transfer, id(0xb0), 1, s.pc)]))[0]?.status).toBe(
    'rejected',
  );
  // All 4 came: 3 whole, one broken.
  expect(await pushB(reportedBroken(id(0x6c), transfer, s.pc.storeId, 1, b))).toEqual(
    refusedFor('moreThanSent'),
  );
  expect((await pushB(decided('damaged', 1, DECISION, s.pc.storeId)))?.status).toBe('rejected');
  // More than was reported, or written off as if it never came.
  expect(await s.tryPc([decided('charged', 2)])).toEqual([refusedFor('nothingToSettle')]);
  expect(await held(id(0xb0))).toMatchObject({ stock: 3, rusak: 0 });
});

/** What is flagged for an owner under a key, and in which store. */
function flagsOf(conflictKey: string) {
  return db
    .selectFrom('conflicts')
    .select(['entityId', 'storeId'])
    .where('conflictKey', '=', conflictKey)
    .execute();
}

/** This store's 2 broken screens sent to store B from Rusak, and B counting them in. */
async function rusakBack(seed: number, toGudang: boolean) {
  const { s, pushBAll } = await kiriman(seed, { toGudang });
  const [transfer, arrival] = [id(0x81), id(0x83)];
  const transferNumber = `TR-${formatTicketNumber(s.pc.deviceId, 2)}`;
  await s.pushPc([
    {
      type: 'inventory.stock_damaged',
      schemaVersion: 2,
      entityType: 'inventory_movement',
      entityId: id(0x80),
      timestamp: T0 + 2_000,
      payload: { itemId: SCREEN, qty: 2, note: 'Retak', cause: 'supplier' },
    },
  ]);
  const sent = await s.tryPc([
    {
      type: 'inventory.transfer_sent',
      entityType: 'inventory_transfer',
      entityId: transfer,
      timestamp: T0 + 3_000,
      payload: {
        transferNumber,
        toStoreId: id(0xb0),
        note: null,
        place: 'rusak',
        lines: [{ itemId: SCREEN, name: 'LCD Samsung A14', qty: 2 }],
      },
    },
    {
      type: 'inventory.stock_sent',
      entityType: 'inventory_movement',
      entityId: id(0x82),
      timestamp: T0 + 3_000,
      payload: {
        itemId: SCREEN,
        qty: 2,
        place: 'rusak',
        sink: { kind: 'transfer', id: transfer, label: transferNumber, toStoreId: id(0xb0) },
      },
    },
  ]);
  const receive = (place: { place?: 'rusak' }) =>
    pushBAll([
      {
        type: 'inventory.transfer_received',
        entityType: 'inventory_transfer_arrival',
        entityId: arrival,
        timestamp: T0 + 4_000,
        payload: {
          transferId: transfer,
          fromStoreId: s.pc.storeId,
          note: null,
          lines: [{ itemId: SCREEN, qty: 2 }],
        },
      },
      {
        type: 'inventory.stock_received',
        entityType: 'inventory_movement',
        entityId: id(0x84),
        timestamp: T0 + 4_000,
        payload: {
          itemId: SCREEN,
          qty: 2,
          source: { kind: 'transfer_arrival', id: arrival, label: transferNumber },
          ...place,
        },
      },
    ]);
  return { s, sent, receive };
}

test('Rusak goes back to a Gudang as Rusak, and its owner sees each arrival', async () => {
  const { s, sent, receive } = await rusakBack(7533, true);
  expect(sent.map((r) => r.status)).toEqual(['accepted', 'accepted']);
  expect(await held(s.pc.storeId)).toMatchObject({ stock: 4, rusak: 0 });
  expect((await receive({ place: 'rusak' })).map((r) => r.status)).toEqual([
    'accepted',
    'accepted',
  ]);
  expect(await held(id(0xb0))).toMatchObject({ stock: 4, rusak: 2 });
  const flags = await db
    .selectFrom('conflicts')
    .select(['conflictKey', 'storeId'])
    .where('conflictKey', '=', 'inventory.rusak_sent_back')
    .execute();
  expect(flags).toEqual([{ conflictKey: 'inventory.rusak_sent_back', storeId: id(0xb0) }]);
});

test('the same Rusak never leaves twice, also with the clock set back', async () => {
  const { s, sent } = await rusakBack(7536, true);
  expect(sent.map((r) => r.status)).toEqual(['accepted', 'accepted']);
  const again = id(0x86);
  const transferNumber = `TR-${formatTicketNumber(s.pc.deviceId, 3)}`;
  // Dated before the first send, when Rusak still held both.
  const twice = await s.tryPc([
    {
      type: 'inventory.transfer_sent',
      entityType: 'inventory_transfer',
      entityId: again,
      timestamp: T0 + 2_500,
      payload: {
        transferNumber,
        toStoreId: id(0xb0),
        note: null,
        place: 'rusak',
        lines: [{ itemId: SCREEN, name: 'LCD Samsung A14', qty: 2 }],
      },
    },
    {
      type: 'inventory.stock_sent',
      entityType: 'inventory_movement',
      entityId: id(0x87),
      timestamp: T0 + 2_500,
      payload: {
        itemId: SCREEN,
        qty: 2,
        place: 'rusak',
        sink: { kind: 'transfer', id: again, label: transferNumber, toStoreId: id(0xb0) },
      },
    },
  ]);
  expect(twice.at(-1)).toEqual(refusedFor('moreThanInRusak'));
  expect(await held(s.pc.storeId)).toMatchObject({ stock: 4, rusak: 0 });
});

const openingCost = (unitCost: number, at: number): OpSpec => ({
  type: 'inventory.opening_cost_set',
  entityType: 'inventory_cost',
  entityId: id(0x60),
  timestamp: at,
  payload: { itemId: SCREEN, unitCost },
});

test('Modal awal is not corrected once pieces went to another store at it', async () => {
  const { s } = await kiriman(7537);
  expect(await s.tryPc([openingCost(12_000, T0 + 5_000)])).toEqual([
    refusedFor('openingCostSentOn'),
  ]);
});

test('a delivery is not measured against what a Kiriman came in at', async () => {
  const { s } = await kiriman(7539);
  const scope = { tenantId: s.pc.tenantId, storeId: id(0xb0) };
  const { id: arrived, ...movement } = await db
    .selectFrom('inventoryMovements')
    .selectAll()
    .where('id', '=', id(0x64))
    .executeTakeFirstOrThrow();
  const cost = await db
    .selectFrom('inventoryCosts')
    .selectAll()
    .where('movementId', '=', arrived)
    .executeTakeFirstOrThrow();
  const bought = async (movementId: string, unitCost: string, later: number) => {
    await db
      .insertInto('inventoryMovements')
      .values({
        ...movement,
        id: movementId,
        useKind: 'purchase_receipt',
        useId: movementId,
        at: String(Number(movement.at) + later),
      })
      .execute();
    await db
      .insertInto('inventoryCosts')
      .values({ ...cost, movementId, unitCost })
      .execute();
    return oddCostsOf(db as never, scope, [movementId]);
  };
  // Rp 120.000 by Kiriman says nothing of what this store's own supplier charges.
  expect(await bought(id(0x90), '40000', 10)).toEqual([]);
  expect(await bought(id(0x91), '400000', 20)).toMatchObject([{ lastCost: 40_000 }]);
});

test('a Modal awal corrected far from what it was is flagged, and again after the owner looked', async () => {
  const s = await store(7538);
  await s.pushPc([
    part(SCREEN, 'LCD Samsung A14'),
    {
      type: 'inventory.stock_counted',
      entityType: 'inventory_movement',
      entityId: id(0x60),
      timestamp: T0 + 1,
      payload: { itemId: SCREEN, counted: 10, expected: 0, note: null },
    },
    openingCost(500_000, T0 + 2),
  ]);
  expect(await flagsOf('inventory.odd_cost')).toEqual([]);
  await s.pushPc([openingCost(5_000_000, T0 + 3)]);
  expect(await flagsOf('inventory.odd_cost')).toHaveLength(1);
  // One waits already.
  await s.pushPc([openingCost(50_000, T0 + 4)]);
  expect(await flagsOf('inventory.odd_cost')).toHaveLength(1);
  await db.updateTable('conflicts').set({ status: 'acknowledged' }).execute();
  await s.pushPc([openingCost(5_000_000, T0 + 5)]);
  expect(await flagsOf('inventory.odd_cost')).toHaveLength(2);
});

test('a Modal awal priced twice in one sync waits as one flag', async () => {
  const s = await store(7540);
  await s.pushPc([
    part(SCREEN, 'LCD Samsung A14'),
    {
      type: 'inventory.stock_counted',
      entityType: 'inventory_movement',
      entityId: id(0x60),
      timestamp: T0 + 1,
      payload: { itemId: SCREEN, counted: 10, expected: 0, note: null },
    },
    openingCost(500_000, T0 + 2),
  ]);
  await s.pushPc([openingCost(5_000_000, T0 + 3), openingCost(5_100_000, T0 + 4)]);
  expect(await flagsOf('inventory.odd_cost')).toHaveLength(1);
});

test('broken pieces reported on a Kiriman cancelled meanwhile come into the sender’s Rusak', async () => {
  const transferNumber = (deviceId: string) => `TR-${formatTicketNumber(deviceId, 1)}`;
  const { s } = await kiriman(7541, {
    broken: 1,
    before: (transfer, pc) => [
      {
        type: 'inventory.transfer_cancelled',
        entityType: 'inventory_transfer',
        entityId: transfer,
        timestamp: T0 + 500,
        payload: { toStoreId: id(0xb0), reason: null },
      },
      {
        type: 'inventory.stock_received',
        entityType: 'inventory_movement',
        entityId: id(0x95),
        timestamp: T0 + 500,
        payload: {
          itemId: SCREEN,
          qty: 4,
          source: { kind: 'transfer_cancel', id: transfer, label: transferNumber(pc.deviceId) },
        },
      },
    ],
  });
  // All four read as back on the sender's shelf, and three as arrived.
  expect(await held(s.pc.storeId)).toMatchObject({ stock: 10, rusak: 0 });
  expect(await held(id(0xb0))).toMatchObject({ stock: 3, rusak: 0 });
  await s.pushPc([decided('damaged', 1)]);
  const settlement = id(0x96);
  await s.pushPc([
    {
      type: 'inventory.transfer_settled',
      entityType: 'inventory_transfer_settlement',
      entityId: settlement,
      timestamp: T0 + 3_000,
      payload: {
        transferId: id(0x61),
        toStoreId: id(0xb0),
        reason: null,
        lines: [{ itemId: SCREEN, outcome: 'arrived', qty: 4 }],
      },
    },
    {
      type: 'inventory.stock_sent',
      entityType: 'inventory_movement',
      entityId: id(0x97),
      timestamp: T0 + 3_000,
      payload: {
        itemId: SCREEN,
        qty: 4,
        sink: {
          kind: 'transfer_settlement',
          id: settlement,
          label: transferNumber(s.pc.deviceId),
        },
      },
    },
  ]);
  // Ten pieces in all: six and a broken one at the sender, three at B.
  expect(await held(s.pc.storeId)).toMatchObject({ stock: 6, rusak: 1 });
  expect(await held(id(0xb0))).toMatchObject({ stock: 3, rusak: 0 });
});

test('Rusak never comes in as good stock', async () => {
  const { receive } = await rusakBack(7534, true);
  expect((await receive({})).map((r) => r.status)).toEqual(['rejected', 'rejected']);
  expect(await held(id(0xb0))).toMatchObject({ stock: 4, rusak: 0 });
});

test('Rusak sent to a shop is refused', async () => {
  const { s, sent } = await rusakBack(7535, false);
  expect(sent.map((r) => r.status)).toEqual(['rejected', 'rejected']);
  expect(await held(s.pc.storeId)).toMatchObject({ stock: 4, rusak: 2 });
});

/** What the sending store's Kiriman send was frozen at, by whom. */
async function frozenSend(storeId: string) {
  return db
    .selectFrom('inventoryCosts')
    .select(['movementId', 'unitCost', 'userId'])
    .where('storeId', '=', storeId)
    .where('movementId', '=', id(0x62))
    .execute();
}

test('a Kiriman send is frozen at the sender’s average as it leaves, the price its arrival takes', async () => {
  const { s, costs } = await kiriman(7520);
  expect(await frozenSend(s.pc.storeId)).toEqual([
    { movementId: id(0x62), unitCost: '120000', userId: SYSTEM_USER },
  ]);
  expect(costs.map((row) => row.unitCost)).toEqual(['120000']);
});

test('a Kiriman sent with no cost yet is frozen once the sender gets one', async () => {
  const { s } = await kiriman(7521, { cost: null });
  expect(await frozenSend(s.pc.storeId)).toEqual([]);
  await s.pushPc([
    {
      type: 'inventory.opening_cost_set',
      entityType: 'inventory_cost',
      entityId: id(0x60),
      timestamp: T0 + 2_000,
      payload: { itemId: SCREEN, unitCost: 95_000 },
    },
  ]);
  expect(await frozenSend(s.pc.storeId)).toEqual([
    { movementId: id(0x62), unitCost: '95000', userId: SYSTEM_USER },
  ]);
  expect(await costs(id(0xb0))).toEqual([
    { movementId: id(0x64), unitCost: '95000', userId: SYSTEM_USER },
  ]);
});

test('a Kiriman from a Gudang comes in at harga kirim: the average plus its category’s markup', async () => {
  const { costs, pushB } = await kiriman(7504, { gudang: true, markup: 15 });
  expect(costs).toEqual([
    { movementId: id(0x64), unitCost: '138000', userId: SYSTEM_USER, storeId: id(0xb0) },
  ]);
  // The receiving store's owner cannot type another price over it: it is what B owes the Gudang.
  const repriced = await pushB({
    type: 'inventory.stock_costed',
    entityType: 'inventory_cost',
    entityId: id(0x64),
    timestamp: T0 + 2_000,
    payload: { itemId: SCREEN, unitCost: 100_000 },
  });
  expect(repriced).toEqual(
    expect.objectContaining({
      status: 'rejected',
      reason: 'inventory.refusal.costFromSender',
    }),
  );
});

test('a Kiriman keeps the markup it was sent at, though the Gudang changes it before it arrives', async () => {
  const { costs } = await kiriman(7509, {
    gudang: true,
    markup: 15,
    before: () => [
      {
        type: 'inventory.markup_set',
        entityType: 'inventory_markup',
        entityId: CATEGORY,
        timestamp: T0 + 500,
        payload: { percent: 40 },
      },
    ],
  });
  // 120.000 plus the 15% in force at the send, not the 40% set while it was on the way.
  expect(costs).toEqual([
    { movementId: id(0x64), unitCost: '138000', userId: SYSTEM_USER, storeId: id(0xb0) },
  ]);
  const markup = await db
    .selectFrom('inventoryMarkups')
    .select('percent')
    .where('categoryId', '=', CATEGORY)
    .executeTakeFirstOrThrow();
  expect(markup.percent).toBe(40);
});

test('an owner’s price on a Gudang Kiriman line stands over the markup, until it arrives', async () => {
  const priced =
    (unitPrice: number | null) =>
    (transfer: string): OpSpec[] => [
      {
        type: 'inventory.transfer_priced',
        entityType: 'inventory_transfer_price',
        entityId: transfer,
        timestamp: T0 + 4,
        payload: { itemId: SCREEN, unitPrice },
      },
    ];
  const { s, transfer, costs } = await kiriman(7505, {
    gudang: true,
    markup: 15,
    before: priced(125_000),
  });
  expect(costs).toEqual([
    { movementId: id(0x64), unitCost: '125000', userId: SYSTEM_USER, storeId: id(0xb0) },
  ]);
  // Once it arrived, its price is set: a later one is refused.
  const late = await s.tryPc(
    priced(130_000)(transfer).map((spec) => ({ ...spec, timestamp: T0 + 5_000 })),
  );
  expect(late).toEqual([
    expect.objectContaining({
      status: 'rejected',
      reason: 'inventory.refusal.priceAfterArrival',
    }),
  ]);
});

test('a Gudang Kiriman that came in with no price waits for its harga kirim, not the store’s', async () => {
  const { s, transfer, costs, pushB } = await kiriman(7509, { gudang: true, cost: null });
  expect(costs).toEqual([]);
  // The receiving store's owner cannot price it first, which would shut the Gudang's price out.
  const typed = await pushB({
    type: 'inventory.stock_costed',
    entityType: 'inventory_cost',
    entityId: id(0x64),
    timestamp: T0 + 2_000,
    payload: { itemId: SCREEN, unitCost: 1 },
  });
  expect(typed).toEqual(
    expect.objectContaining({
      status: 'rejected',
      reason: 'inventory.refusal.costFromSender',
    }),
  );
  const priced = await s.tryPc([
    {
      type: 'inventory.transfer_priced',
      entityType: 'inventory_transfer_price',
      entityId: transfer,
      timestamp: T0 + 3_000,
      payload: { itemId: SCREEN, unitPrice: 125_000 },
    },
  ]);
  expect(priced).toEqual([expect.objectContaining({ status: 'accepted' })]);
  expect(
    await db
      .selectFrom('inventoryCosts')
      .select(['movementId', 'unitCost', 'userId'])
      .where('storeId', '=', id(0xb0))
      .execute(),
  ).toEqual([{ movementId: id(0x64), unitCost: '125000', userId: SYSTEM_USER }]);
});

test('the sender notes how a Kiriman travels; the receiving store sees it but cannot change it', async () => {
  const tracked = (transfer: string): OpSpec[] => [
    {
      type: 'inventory.transfer_tracked',
      entityType: 'inventory_transfer_tracking',
      entityId: transfer,
      timestamp: T0 + 4,
      payload: {
        toStoreId: id(0xb0),
        carrier: 'JNE Cargo',
        resi: 'JNE0098812345',
        boxes: 2,
        expectedOn: Date.UTC(2026, 11, 15) - 9 * 3_600_000,
      },
    },
  ];
  const { s, transfer, pushB } = await kiriman(7506, { before: tracked });
  const rows = await db
    .selectFrom('inventoryTransferTracking')
    .select(['transferId', 'carrier', 'resi', 'boxes'])
    .execute();
  expect(rows).toEqual([
    { transferId: transfer, carrier: 'JNE Cargo', resi: 'JNE0098812345', boxes: 2 },
  ]);
  // Only the store that sent it notes it.
  const [spec] = tracked(transfer);
  const fromB = await pushB({
    ...spec!,
    timestamp: T0 + 2_000,
    payload: { ...(spec!.payload as object), toStoreId: s.pc.storeId },
  });
  expect(fromB).toEqual(
    expect.objectContaining({ status: 'rejected', reason: 'inventory.refusal.transferNotFound' }),
  );
  // Nor does it expect it before the day it went.
  const early = await s.tryPc([
    {
      ...spec!,
      timestamp: T0 + 3_000,
      payload: { ...(spec!.payload as object), expectedOn: Date.UTC(2020, 0, 1) - 9 * 3_600_000 },
    },
  ]);
  expect(early).toEqual([
    expect.objectContaining({ status: 'rejected', reason: 'inventory.refusal.arrivalBeforeSent' }),
  ]);
});

test('a store pays its Gudang for what came in, beside the money; a shop is no Gudang', async () => {
  const pay = (paymentId: string, gudangId: string): OpSpec[] => [
    {
      type: 'money.owner_gudang_paid',
      entityType: 'money_owner_entry',
      entityId: paymentId,
      timestamp: T0 + 2_000,
      payload: { amount: 300_000, account: 'owner_capital' },
    },
    {
      type: 'purchasing.gudang_paid',
      entityType: 'purchasing_gudang_payment',
      entityId: paymentId,
      timestamp: T0 + 2_000,
      payload: { gudangId, amount: 300_000, source: 'owner', reference: null, note: null },
    },
  ];
  const gudang = await kiriman(7507, { gudang: true, markup: 15 });
  expect((await gudang.pushBAll(pay(id(0x70), gudang.s.pc.storeId))).map((r) => r.status)).toEqual([
    'accepted',
    'accepted',
  ]);
  expect(
    await db
      .selectFrom('purchasingGudangPayments')
      .select(['storeId', 'gudangId', 'amount', 'source'])
      .execute(),
  ).toEqual([
    { storeId: id(0xb0), gudangId: gudang.s.pc.storeId, amount: '300000', source: 'owner' },
  ]);
});

test('a payment to a shop is refused with its money', async () => {
  const shop = await kiriman(7508);
  const answers = await shop.pushBAll([
    {
      type: 'money.owner_gudang_paid',
      entityType: 'money_owner_entry',
      entityId: id(0x71),
      timestamp: T0 + 2_000,
      payload: { amount: 300_000, account: 'owner_capital' },
    },
    {
      type: 'purchasing.gudang_paid',
      entityType: 'purchasing_gudang_payment',
      entityId: id(0x71),
      timestamp: T0 + 2_000,
      payload: {
        gudangId: shop.s.pc.storeId,
        amount: 300_000,
        source: 'owner',
        reference: null,
        note: null,
      },
    },
  ]);
  expect(answers.map((r) => r.status)).toEqual(['rejected', 'rejected']);
  expect(answers[1]).toEqual(expect.objectContaining({ reason: 'purchasing.refusal.notAGudang' }));
});

/** The PC's delivery as the phone sends it, with its order-number label. */
function receivedOn(deviceId: string, at: number): OpSpec[] {
  const specs = received(at);
  (specs[1]!.payload as { source: { label: string } }).source.label =
    `PO-${formatTicketNumber(deviceId, 1)}`;
  return specs;
}

async function costs(storeId?: string) {
  let query = db.selectFrom('inventoryCosts').select(['movementId', 'unitCost', 'userId']);
  if (storeId !== undefined) query = query.where('storeId', '=', storeId);
  return query.orderBy('movementId').execute();
}

test('a bill that reaches the server after its delivery prices the delivery', async () => {
  const s = await store(7504);
  const [, , , , , bill] = orderedAndBilled(s.pc.deviceId);
  // The order is placed; the owner enters its bill offline while the phone's delivery syncs first.
  await s.pushPc(orderedAndBilled(s.pc.deviceId).slice(0, 5));
  await s.pushPhone(receivedOn(s.pc.deviceId, T0 + 1_000));
  expect(await costs()).toEqual([]);

  await s.pushPc([{ ...bill!, timestamp: T0 + 2_000 }]);
  expect(await costs()).toEqual([
    {
      movementId: id(0x51),
      unitCost: String(landedCosts([BILLED]).get(SCREEN)),
      userId: SYSTEM_USER,
    },
  ]);
});

/** A second bill for the same order (the same prices but twice as dear), or a change of it. */
function secondBill(bill: OpSpec, at: number, change: object = {}, type = 'bill_recorded'): OpSpec {
  const { billNumber, ...details } = bill.payload as { billNumber: string };
  return {
    ...bill,
    type: `purchasing.${type}`,
    entityId: id(0x41),
    timestamp: at,
    payload: {
      ...details,
      ...(type === 'bill_recorded' ? { billNumber: billNumber.replace('0001', '0002') } : {}),
      charges: 0,
      discount: 0,
      lines: [{ itemId: SCREEN, name: 'Sparepart', qty: 3, unitPrice: 500_000 }],
      ...change,
    },
  };
}

test.each([
  {
    how: 'voided',
    block: 7571,
    last: (_bill: OpSpec, at: number): OpSpec => ({
      type: 'purchasing.bill_voided',
      entityType: 'purchasing_bill',
      entityId: id(0x41),
      timestamp: at,
      payload: { reason: 'salah nota' },
    }),
  },
  {
    how: 'moved off the order',
    block: 7572,
    last: (bill: OpSpec, at: number): OpSpec =>
      secondBill(bill, at, { orderId: null }, 'bill_edited'),
  },
])('a second bill $how leaves the delivery at the first bill’s price', async ({ last, block }) => {
  const s = await store(block);
  const [, , , , , bill] = orderedAndBilled(s.pc.deviceId);
  await s.pushPc(orderedAndBilled(s.pc.deviceId));
  await s.pushPhone(receivedOn(s.pc.deviceId, T0 + 1_000));
  const first = await costs();
  await s.pushPc([secondBill(bill!, T0 + 2_000)]);
  expect((await costs())[0]!.unitCost).not.toBe(first[0]!.unitCost);

  await s.pushPc([last(bill!, T0 + 3_000)]);
  expect((await costs())[0]!.unitCost).toBe(first[0]!.unitCost);
});

/** The owner's price typed for the delivery on the PC. */
function typed(unitCost: number, at: number): OpSpec {
  return {
    type: 'inventory.stock_costed',
    entityType: 'inventory_cost',
    entityId: id(0x51),
    timestamp: at,
    payload: { itemId: SCREEN, unitCost },
  };
}

/** The deliveries flagged for the owner as repriced to their bill. */
async function repricedFlags() {
  return db
    .selectFrom('conflicts')
    .select(['entityId', 'severity'])
    .where('conflictKey', '=', PURCHASING_CONFLICT_KEY.billRepriced)
    .execute();
}

const BILL_PRICE = String(landedCosts([BILLED]).get(SCREEN));

test('a bill that reaches the server after a typed price wins, and the owner is told', async () => {
  const s = await store(7505);
  const [, , , , , bill] = orderedAndBilled(s.pc.deviceId);
  await s.pushPc(orderedAndBilled(s.pc.deviceId).slice(0, 5));
  // The delivery is counted in on the PC with its price typed.
  await s.pushPc([...receivedOn(s.pc.deviceId, T0 + 1_000), typed(99_000, T0 + 1_000)]);
  expect(await repricedFlags()).toEqual([]);
  await s.pushPc([{ ...bill!, timestamp: T0 + 2_000 }]);

  expect(await costs()).toEqual([
    { movementId: id(0x51), unitCost: BILL_PRICE, userId: SYSTEM_USER },
  ]);
  const row = await db
    .selectFrom('inventoryCosts')
    .select(['replacedCost', 'replacedBy'])
    .executeTakeFirstOrThrow();
  expect(row).toEqual({ replacedCost: '99000', replacedBy: s.pc.userId });
  expect(await repricedFlags()).toEqual([{ entityId: id(0x51), severity: 'significant' }]);
});

test('a price typed after the bill goes back to the bill, and the owner is told', async () => {
  const s = await store(7506);
  await s.pushPc(orderedAndBilled(s.pc.deviceId));
  await s.pushPc([...receivedOn(s.pc.deviceId, T0 + 1_000), typed(99_000, T0 + 1_000)]);

  expect(await costs()).toEqual([
    { movementId: id(0x51), unitCost: BILL_PRICE, userId: SYSTEM_USER },
  ]);
  expect(await repricedFlags()).toEqual([{ entityId: id(0x51), severity: 'significant' }]);
});

test('a typed price that is the bill’s stands, with nothing to look at', async () => {
  const s = await store(7507);
  await s.pushPc(orderedAndBilled(s.pc.deviceId));
  await s.pushPc([...receivedOn(s.pc.deviceId, T0 + 1_000), typed(Number(BILL_PRICE), T0 + 1_000)]);

  expect(await costs()).toEqual([
    { movementId: id(0x51), unitCost: BILL_PRICE, userId: s.pc.userId },
  ]);
  expect(await repricedFlags()).toEqual([]);
});

/** Store B of the same business, its own device, the owner working at both. */
async function storeB(s: Awaited<ReturnType<typeof store>>, seed: number) {
  const storeId = id(0xb0);
  await db
    .insertInto('stores')
    .values({ id: storeId, tenantId: s.pc.tenantId, name: 'Toko B', createdAt: 1_726_000_000_000n })
    .execute();
  await db
    .insertInto('userStores')
    .values({ userId: s.pc.userId, storeId, tenantId: s.pc.tenantId })
    .execute();
  const b: ChainWorld = {
    ...makeWorld(seed + 300, serverCryptoPort),
    tenantId: s.pc.tenantId,
    storeId,
    userId: s.pc.userId,
  };
  const chain = new ChainBuilder(b, serverCryptoPort, T0);
  await seedDevice(db, b, { lastSeq: 1, lastHash: chain.genesis().hash });
  return {
    storeId,
    push: async (specs: OpSpec[]) => {
      const ops = specs.map((spec) => chain.append(spec));
      const result = await processPushBatch(s.deps, await provenIdentity(db, b), ops);
      expect(result.results).toEqual(
        ops.map(() => expect.objectContaining({ status: 'accepted' })),
      );
    },
  };
}

/** The sender sends 2 screens to store B, and B counts them in (one change each). */
function sendAndArrive(deviceId: string, toStoreId: string, fromStoreId: string, at: number) {
  const transfer = id(0x61);
  const arrival = id(0x63);
  const number = `TR-${formatTicketNumber(deviceId, 1)}`;
  const send: OpSpec[] = [
    {
      type: 'inventory.transfer_sent',
      entityType: 'inventory_transfer',
      entityId: transfer,
      timestamp: at,
      payload: {
        transferNumber: number,
        toStoreId,
        note: null,
        lines: [{ itemId: SCREEN, name: 'LCD Samsung A14', qty: 2 }],
      },
    },
    {
      type: 'inventory.stock_sent',
      entityType: 'inventory_movement',
      entityId: id(0x62),
      timestamp: at,
      payload: {
        itemId: SCREEN,
        qty: 2,
        sink: { kind: 'transfer', id: transfer, label: number, toStoreId },
      },
    },
  ];
  const arrive: OpSpec[] = [
    {
      type: 'inventory.transfer_received',
      entityType: 'inventory_transfer_arrival',
      entityId: arrival,
      timestamp: at + 100,
      payload: {
        transferId: transfer,
        fromStoreId,
        note: null,
        lines: [{ itemId: SCREEN, qty: 2 }],
      },
    },
    {
      type: 'inventory.stock_received',
      entityType: 'inventory_movement',
      entityId: id(0x64),
      timestamp: at + 100,
      payload: {
        itemId: SCREEN,
        qty: 2,
        source: { kind: 'transfer_arrival', id: arrival, label: number },
      },
    },
  ];
  return { send, arrive };
}

test('a Kiriman arrival from a sender with no cost yet is priced once the sender has one', async () => {
  const s = await store(7506);
  const b = await storeB(s, 7506);
  const count = id(0x60);
  await s.pushPc([
    part(SCREEN, 'LCD Samsung A14'),
    {
      type: 'inventory.stock_counted',
      entityType: 'inventory_movement',
      entityId: count,
      timestamp: T0 + 1,
      payload: { itemId: SCREEN, counted: 10, expected: 0, note: null },
    },
  ]);
  const { send, arrive } = sendAndArrive(s.pc.deviceId, b.storeId, s.pc.storeId, T0 + 3);
  await s.pushPc(send);
  await b.push(arrive);
  expect(await costs(b.storeId)).toEqual([]);

  // The owner sets the sender's Modal awal later: the arrival comes in at it.
  await s.pushPc([
    {
      type: 'inventory.opening_cost_set',
      entityType: 'inventory_cost',
      entityId: count,
      timestamp: T0 + 1_000,
      payload: { itemId: SCREEN, unitCost: 120_000 },
    },
  ]);
  expect(await costs(b.storeId)).toEqual([
    { movementId: id(0x64), unitCost: '120000', userId: SYSTEM_USER },
  ]);
});

test('a Gudang Kiriman that arrived with no price takes the owner’s harga kirim, once', async () => {
  const s = await store(7508);
  await db
    .updateTable('stores')
    .set({ kind: 'warehouse' })
    .where('id', '=', s.pc.storeId)
    .execute();
  const b = await storeB(s, 7508);
  await s.pushPc([
    part(SCREEN, 'LCD Samsung A14'),
    {
      type: 'inventory.stock_counted',
      entityType: 'inventory_movement',
      entityId: id(0x60),
      timestamp: T0 + 1,
      payload: { itemId: SCREEN, counted: 10, expected: 0, note: null },
    },
  ]);
  const { send, arrive } = sendAndArrive(s.pc.deviceId, b.storeId, s.pc.storeId, T0 + 3);
  await s.pushPc(send);
  await b.push(arrive);
  expect(await costs(b.storeId)).toEqual([]);

  const priced = (unitPrice: number, at: number): OpSpec => ({
    type: 'inventory.transfer_priced',
    entityType: 'inventory_transfer_price',
    entityId: id(0x61),
    timestamp: at,
    payload: { itemId: SCREEN, unitPrice },
  });
  // The Gudang had no cost when it sent them: the owner's harga kirim prices what arrived.
  await s.pushPc([priced(125_000, T0 + 1_000)]);
  expect(await costs(b.storeId)).toEqual([
    { movementId: id(0x64), unitCost: '125000', userId: SYSTEM_USER },
  ]);
  // Priced once: a later price is refused.
  expect(await s.tryPc([priced(130_000, T0 + 2_000)])).toEqual([
    expect.objectContaining({
      status: 'rejected',
      reason: 'inventory.refusal.priceAfterArrival',
    }),
  ]);
});

test('a bill that prices the sender’s delivery prices the Kiriman that took its parts on', async () => {
  const s = await store(7507);
  const b = await storeB(s, 7507);
  const [, , , , , bill] = orderedAndBilled(s.pc.deviceId);
  await s.pushPc(orderedAndBilled(s.pc.deviceId).slice(0, 5));
  await s.pushPhone(receivedOn(s.pc.deviceId, T0 + 10));
  const { send, arrive } = sendAndArrive(s.pc.deviceId, b.storeId, s.pc.storeId, T0 + 20);
  await s.pushPc(send);
  await b.push(arrive);
  expect(await costs()).toEqual([]);

  await s.pushPc([{ ...bill!, timestamp: T0 + 2_000 }]);
  const landed = String(landedCosts([BILLED]).get(SCREEN));
  // The delivery, and the send that took its parts on, frozen at that price.
  expect(await costs(s.pc.storeId)).toEqual([
    { movementId: id(0x51), unitCost: landed, userId: SYSTEM_USER },
    { movementId: id(0x62), unitCost: landed, userId: SYSTEM_USER },
  ]);
  expect(await costs(b.storeId)).toEqual([
    { movementId: id(0x64), unitCost: landed, userId: SYSTEM_USER },
  ]);
});

test('a supplier return is frozen at the average as it leaves, so a late bill never moves what comes back', async () => {
  const s = await store(7508);
  const [, , , , , bill] = orderedAndBilled(s.pc.deviceId);
  await s.pushPc([
    ...orderedAndBilled(s.pc.deviceId).slice(0, 5),
    {
      type: 'inventory.stock_counted',
      entityType: 'inventory_movement',
      entityId: id(0x70),
      timestamp: T0 + 5,
      payload: { itemId: SCREEN, counted: 2, expected: 0, note: null },
    },
    {
      type: 'inventory.opening_cost_set',
      entityType: 'inventory_cost',
      entityId: id(0x70),
      timestamp: T0 + 6,
      payload: { itemId: SCREEN, unitCost: 100_000 },
    },
  ]);
  // Two more come in before their bill: at the average until it is entered.
  await s.pushPhone(receivedOn(s.pc.deviceId, T0 + 10));
  const returnId = id(0x71);
  const label = `RT-${formatTicketNumber(s.pc.deviceId, 1)}`;
  const settlement = id(0x73);
  await s.pushPc([
    {
      type: 'purchasing.return_sent',
      entityType: 'purchasing_return',
      entityId: returnId,
      timestamp: T0 + 20,
      payload: {
        returnNumber: label,
        supplierId: SUPPLIER,
        orderId: ORDER,
        reason: 'Layar bergaris',
        lines: [{ itemId: SCREEN, name: 'LCD Samsung A14', qty: 2, place: 'stock' }],
      },
    },
    {
      type: 'inventory.stock_returned',
      entityType: 'inventory_movement',
      entityId: id(0x72),
      timestamp: T0 + 20,
      payload: {
        itemId: SCREEN,
        qty: 2,
        place: 'stock',
        sink: { kind: 'supplier_return', id: returnId, label },
      },
    },
  ]);
  // Frozen as they leave, at the average then.
  expect(await costs(s.pc.storeId)).toContainEqual({
    movementId: id(0x72),
    unitCost: '100000',
    userId: SYSTEM_USER,
  });
  await s.pushPc([
    {
      type: 'purchasing.return_settled',
      entityType: 'purchasing_return_settlement',
      entityId: settlement,
      timestamp: T0 + 30,
      payload: { returnId, outcome: 'refused', note: null, lines: [{ itemId: SCREEN, qty: 2 }] },
    },
    {
      type: 'inventory.stock_received',
      entityType: 'inventory_movement',
      entityId: id(0x74),
      timestamp: T0 + 30,
      payload: {
        itemId: SCREEN,
        qty: 2,
        source: { kind: 'return_refused', id: settlement, label },
      },
    },
  ]);
  // The bill comes last and prices the earlier delivery: the shelf's average moves, the parts that
  // were away do not.
  await s.pushPc([{ ...bill!, timestamp: T0 + 2_000 }]);
  const priced = new Map((await costs()).map((row) => [row.movementId, row.unitCost]));
  expect(priced.get(id(0x72))).toBe('100000');
  expect(priced.get(id(0x74))).toBe('100000');
  // What left on the return is what came back: Neraca's return worth and the shelf agree.
  const { costedItems } = await import('@bolusi/modules/inventory');
  const fold = (
    await costedItems(db as never, { tenantId: s.pc.tenantId, storeId: s.pc.storeId }, [SCREEN])
  ).get(SCREEN)!.fold;
  expect(fold.moved.get(id(0x72))).toBe(-200_000);
  expect(fold.moved.get(id(0x74))).toBe(200_000);
});

test('a servisan done for another store tells it when the phone is not handed back after all', async () => {
  const s = await store(7560);
  const first = id(0x700);
  const customer = id(0x701);
  const ticket = id(0x702);
  const job = id(0x703);
  const { tenantId, storeId, userId } = s.pc;
  const at = BigInt(T0 + 1_000);
  await db
    .insertInto('stores')
    .values({ id: first, tenantId, name: 'Toko A', createdAt: at })
    .execute();
  await db
    .insertInto('repairCustomers')
    .values({
      id: customer,
      tenantId,
      storeId,
      name: 'Toko A',
      phone: '',
      createdBy: userId,
      updatedBy: userId,
      updatedAt: at,
      createdAt: at,
    })
    .execute();
  await db
    .insertInto('repairTickets')
    .values({
      id: ticket,
      tenantId,
      storeId,
      ticketNumber: 'B0B-0001',
      customerId: customer,
      deviceBrand: 'Samsung',
      deviceModel: 'Galaxy A14',
      deviceColor: 'Hitam',
      complaint: 'Mati total',
      intakeNotes: '',
      checklistJson: '[]',
      peripheralsJson: '[]',
      repairTypesJson: '[]',
      outcome: 'repaired',
      location: 'returned',
      quoteTotal: 350_000n,
      createdBy: userId,
      createdAt: at,
      updatedAt: at,
      returnedBy: userId,
      returnedAt: at,
      readyAt: at,
    })
    .execute();
  await db
    .insertInto('repairStoreJobs')
    .values({
      id: job,
      tenantId,
      storeId: first,
      toStoreId: storeId,
      ticketId: id(0x704),
      ticketNumber: 'A0A-0001',
      sentBy: userId,
      sentAt: at,
      takenTicketId: ticket,
      takenBy: userId,
      takenAt: at,
    })
    .execute();
  // Handed back by a counter whose clock ran 8 minutes fast and was set right after.
  const fast = T0 + 3_600_000 + 8 * 60_000;
  await s.pushPc([
    {
      type: 'repair.store_job_returned',
      entityType: 'repair_store_job',
      entityId: job,
      timestamp: fast,
      payload: { fromStoreId: first, price: 0, repaired: true },
    },
  ]);
  const told = async () => ({
    ops: (
      await db
        .selectFrom('operations')
        .select(['type', 'payload', 'deviceId', 'storeId', 'otherStoreId'])
        .where('entityId', '=', job)
        .where('source', '=', 'system')
        .orderBy('serverSeq')
        .execute()
    ).map((op) => ({ ...op, lost: (op.payload as { lost?: boolean }).lost })),
    row: await db
      .selectFrom('repairStoreJobs')
      .select(['price', 'repaired', 'returnedAt', 'lostAt'])
      .where('id', '=', job)
      .executeTakeFirstOrThrow(),
  });
  // Written by this store, and pulled by the store that sent the phone.
  const withdrawn = (lost: boolean) =>
    expect.objectContaining({
      type: 'repair.store_job_withdrawn',
      deviceId: s.system.deviceId,
      storeId,
      otherStoreId: first,
      lost,
    });

  await s.pushPc([
    {
      type: 'repair.handover_reversed',
      entityType: 'repair_ticket',
      entityId: ticket,
      timestamp: T0 + 2_000,
      payload: { reason: 'Salah servisan' },
    },
  ]);
  const undone = await told();
  expect(undone.ops).toEqual([withdrawn(false)]);
  expect(undone.row).toEqual({ price: null, repaired: null, returnedAt: null, lostAt: null });

  await s.pushPc([
    {
      type: 'repair.device_lost',
      entityType: 'repair_ticket',
      entityId: ticket,
      timestamp: T0 + 3_000,
      payload: { reason: 'Dicuri dari rak', settlement: 'Diganti HP setara' },
    },
  ]);
  const lost = await told();
  expect(lost.ops).toEqual([withdrawn(false), withdrawn(true)]);
  expect(lost.row.lostAt).not.toBeNull();
});

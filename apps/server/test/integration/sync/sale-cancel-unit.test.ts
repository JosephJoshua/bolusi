// Batalkan penjualan and Retur barang as the server judges a push: a cancel stands only with every
// piece the sale sold back in stock and its charge all off, a return only with its pieces back where
// it says (Rusak when damaged) and its share off. A modified app that sends a cancel alone, a cancel
// with its charge still on or only some pieces back, pieces back with no return, or a return's
// piece put in stock when it said damaged, has the whole of it refused. Real Postgres, the
// production modules. A warranty claim stands only with its piece swapped into Rusak.
import { type DB, type ForTenant, type TenantDb } from '@bolusi/db-server';
import { createTestDatabase } from '@bolusi/db-server/testing';
import { MONEY_CONFLICT_KEY } from '@bolusi/modules/money';
import { formatTicketNumber } from '@bolusi/modules/repair';
import { SALES_CONFLICT_KEY } from '@bolusi/modules/sales';
import { ChainBuilder, makeWorld, type ChainWorld, type OpSpec } from '@bolusi/test-support';
import { sql, type Kysely } from 'kysely';
import { afterEach, beforeEach, expect, inject, test } from 'vitest';

import { resolveDeps, SERVER_MODULES } from '../../../src/deps.js';
import { serverCryptoPort } from '../../../src/oplog/crypto.js';
import {
  processPushBatch,
  UNIT_INCOMPLETE_REASON,
  UNIT_REFUSED_REASON,
} from '../../../src/oplog/pipeline.js';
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

const SCREEN = id(0x10);
const SALE = id(0x20);

/**
 * The owner's PC, with every permission. `detect` records conflicts too, as the server does, through
 * the tenant's system device; `setNow` moves the server's clock.
 */
async function store(seed: number, { detect = false }: { detect?: boolean } = {}) {
  const pc: ChainWorld = makeWorld(seed, serverCryptoPort);
  const chain = new ChainBuilder(pc, serverCryptoPort, T0);
  await seedWorld(db, pc, { lastSeq: 1, lastHash: chain.genesis().hash });
  await grantRole(db, {
    tenantId: pc.tenantId,
    userId: pc.userId,
    roleId: id(1),
    roleName: 'store_owner',
    permissionIds: SERVER_MODULES.flatMap((module) => Object.keys(module.permissions ?? {})),
  });
  let now = T0 + 3_600_000;
  const base = resolveDeps({ forTenant: forTenantOn(db), now: () => now });
  let detectConflicts: OplogPipelineDeps['detectConflicts'];
  if (detect) {
    const own = makeWorld(seed + 500, serverCryptoPort);
    const system: ChainWorld = { ...own, tenantId: pc.tenantId, storeId: pc.storeId };
    await seedUser(db, pc.tenantId, system.userId);
    await seedDevice(db, system, { deviceKind: 'system' });
    await db
      .insertInto('systemDeviceChainState')
      .values({ tenantId: pc.tenantId, deviceId: system.deviceId })
      .execute();
    await db.updateTable('users').set({ isSystem: true }).where('id', '=', system.userId).execute();
    const sign: SystemSigner = (hash) => serverCryptoPort.sign(hash, system.secretKey);
    detectConflicts = buildConflictDetection({
      modules: SERVER_MODULES,
      keyStore: { getSystemSigner: () => sign },
      crypto: serverCryptoPort,
      now: base.now,
      newId: base.newOpLogId,
    });
  }
  const deps: OplogPipelineDeps = {
    forTenant: base.forTenant,
    crypto: base.serverCrypto,
    now: base.now,
    newId: base.newOpLogId,
    registry: base.opRegistry,
    projections: base.projections,
    ...(detectConflicts === undefined ? {} : { detectConflicts }),
  };
  return {
    pc,
    setNow: (at: number) => {
      now = at;
    },
    push: async (specs: OpSpec[]) =>
      (
        await processPushBatch(
          deps,
          await provenIdentity(db, pc),
          specs.map((spec) => chain.append(spec)),
        )
      ).results,
    /** The same person's phone, pushing something the PC has not pulled. */
    pushPhone: async (specs: OpSpec[]) => {
      const own = makeWorld(seed + 900, serverCryptoPort);
      const phone = { ...own, tenantId: pc.tenantId, storeId: pc.storeId, userId: pc.userId };
      const phoneChain = new ChainBuilder(phone, serverCryptoPort, T0);
      await seedDevice(db, phone, { lastSeq: 1, lastHash: phoneChain.genesis().hash });
      const ops = specs.map((spec) => phoneChain.append(spec));
      return (await processPushBatch(deps, await provenIdentity(db, phone), ops)).results;
    },
  };
}

const accepted = expect.objectContaining({ status: 'accepted' });

const GOODS = id(0x12);

/**
 * Three screens on the shelf at Rp 400.000, and two sold for cash. With `warranty`, filed under a
 * category whose month of warranty was set before the sale.
 */
function soldTwo(world: ChainWorld, { warranty = false }: { warranty?: boolean } = {}): OpSpec[] {
  const label = `J-${formatTicketNumber(world.deviceId, 1)}`;
  const document = { kind: 'sales.sale', id: SALE, label };
  const at = T0 + 10;
  const covered: OpSpec[] = [
    {
      type: 'inventory.category_added',
      entityType: 'inventory_category',
      entityId: GOODS,
      storeId: null,
      timestamp: T0,
      payload: { name: 'LCD', isPart: false, fields: [], nameFormat: 'LCD' },
    },
    {
      type: 'sales.warranty_set',
      entityType: 'sales_warranty',
      entityId: GOODS,
      storeId: null,
      timestamp: T0,
      payload: { days: 30 },
    },
  ];
  return [
    ...(warranty ? covered : []),
    {
      type: 'inventory.item_added',
      entityType: 'inventory_item',
      entityId: SCREEN,
      storeId: null,
      timestamp: T0,
      payload: {
        name: 'LCD Samsung A14',
        nameAuto: false,
        code: null,
        barcode: null,
        categoryId: warranty ? GOODS : null,
        values: {},
        tags: [],
        fits: [],
      },
    },
    {
      type: 'inventory.stock_counted',
      entityType: 'inventory_movement',
      entityId: id(0x11),
      timestamp: T0 + 1,
      payload: { itemId: SCREEN, counted: 3, expected: 0, note: null },
    },
    {
      type: 'sales.prices_set',
      entityType: 'sales_prices',
      entityId: SCREEN,
      storeId: null,
      timestamp: T0 + 2,
      payload: { prices: [{ categoryId: world.tenantId, price: 400_000 }] },
    },
    {
      type: 'sales.sale_recorded',
      entityType: 'sales_sale',
      entityId: SALE,
      timestamp: at,
      payload: {
        saleNumber: label,
        customerId: null,
        categoryId: world.tenantId,
        lines: [{ itemId: SCREEN, name: 'LCD Samsung A14', qty: 2, unitPrice: 400_000 }],
        total: 800_000,
      },
    },
    {
      type: 'inventory.item_sold',
      entityType: 'inventory_movement',
      entityId: id(0x21),
      timestamp: at,
      payload: { itemId: SCREEN, qty: 2, sink: { kind: 'sale', id: SALE, label } },
    },
    {
      type: 'money.charge_recorded',
      entityType: 'money_entry',
      entityId: id(0x22),
      timestamp: at,
      payload: { document, amount: 800_000, account: 'sales_revenue' },
    },
    {
      type: 'money.payment_received',
      entityType: 'money_entry',
      entityId: id(0x23),
      timestamp: at,
      payload: { document, account: 'cash', amount: 800_000, reference: null, tendered: 800_000 },
    },
    {
      type: 'sales.sale_settled',
      entityType: 'sales_sale',
      entityId: SALE,
      timestamp: at,
      payload: {},
    },
  ];
}

const RETURN = id(0x40);

/** One of the two brought back as the app sends it: the return, its share off, the piece back. */
function returnedOne(
  world: ChainWorld,
  { damaged = false, putIn = 'same' }: { damaged?: boolean; putIn?: 'same' | 'stock' | null } = {},
): OpSpec[] {
  const label = `J-${formatTicketNumber(world.deviceId, 1)}`;
  const at = T0 + 15;
  const piece: OpSpec = {
    type: 'inventory.item_sale_reversed',
    schemaVersion: 2,
    entityType: 'inventory_movement',
    entityId: id(0x42),
    timestamp: at,
    payload: {
      itemId: SCREEN,
      qty: 1,
      sink: { kind: 'sale', id: SALE, label },
      ...(damaged && putIn === 'same' ? { damaged: true, cause: 'supplier' } : {}),
    },
  };
  return [
    {
      type: 'sales.sale_returned',
      entityType: 'sales_return',
      entityId: RETURN,
      timestamp: at,
      payload: {
        saleId: SALE,
        reason: 'Salah tipe',
        lines: [{ itemId: SCREEN, qty: 1, damaged }],
        amount: 400_000,
      },
    },
    {
      type: 'money.charge_reduced',
      entityType: 'money_entry',
      entityId: id(0x41),
      timestamp: at,
      payload: {
        document: { kind: 'sales.sale', id: SALE, label },
        amount: 400_000,
        reason: 'Salah tipe',
      },
    },
    ...(putIn === null ? [] : [piece]),
  ];
}

/** The cancel as the app sends it: the cancel, its charge off, then its pieces back. */
function cancelled(
  world: ChainWorld,
  { charge = 800_000, back = 2 }: { charge?: number | null; back?: number | null } = {},
): OpSpec[] {
  const label = `J-${formatTicketNumber(world.deviceId, 1)}`;
  const at = T0 + 20;
  return [
    {
      type: 'sales.sale_cancelled',
      entityType: 'sales_sale',
      entityId: SALE,
      timestamp: at,
      payload: { reason: 'Salah barang' },
    },
    ...(charge === null
      ? []
      : [
          {
            type: 'money.charge_reduced',
            entityType: 'money_entry',
            entityId: id(0x31),
            timestamp: at,
            payload: {
              document: { kind: 'sales.sale', id: SALE, label },
              amount: charge,
              reason: 'Salah barang',
            },
          },
        ]),
    ...(back === null
      ? []
      : [
          {
            type: 'inventory.item_sale_reversed',
            schemaVersion: 2,
            entityType: 'inventory_movement',
            entityId: id(0x32),
            timestamp: at,
            payload: { itemId: SCREEN, qty: back, sink: { kind: 'sale', id: SALE, label } },
          },
        ]),
  ];
}

async function onHand(): Promise<number> {
  const row = await db
    .selectFrom('inventoryMovements')
    .select((eb) => eb.fn.sum<string>('qty').as('qty'))
    .where('itemId', '=', SCREEN)
    .executeTakeFirstOrThrow();
  return Number(row.qty);
}

async function cancelledAt(): Promise<unknown> {
  const sale = await db
    .selectFrom('salesSales')
    .select('cancelledAt')
    .where('id', '=', SALE)
    .executeTakeFirstOrThrow();
  return sale.cancelledAt;
}

/** The setup ops of `soldTwo` (the part, its stock and its price), then the sale's own ops. */
function sale(world: ChainWorld): { setup: OpSpec[]; ops: OpSpec[] } {
  const all = soldTwo(world);
  const at = all.findIndex((spec) => spec.type === 'sales.sale_recorded');
  return { setup: all.slice(0, at), ops: all.slice(at) };
}

const without = (ops: OpSpec[], type: string) => ops.filter((spec) => spec.type !== type);

async function saleStanding(): Promise<boolean> {
  return (
    (await db.selectFrom('salesSales').select('id').where('id', '=', SALE).executeTakeFirst()) !==
    undefined
  );
}

async function shelf(seed: number) {
  const s = await store(seed);
  const { setup, ops } = sale(s.pc);
  expect(await s.push(setup)).toEqual(Array(setup.length).fill(accepted));
  return { s, ops };
}

test('pieces sold with no sale beside them (a modified app) are refused', async () => {
  const { s, ops } = await shelf(7711);
  const [sold] = await s.push(ops.filter((spec) => spec.type === 'inventory.item_sold'));
  expect(sold).toMatchObject({ status: 'rejected' });
  expect(await onHand()).toBe(3);
});

test.each([
  'money.charge_recorded',
  'money.payment_received',
  'inventory.item_sold',
  'sales.sale_settled',
])('a sale sent without its %s is refused whole', async (missing) => {
  const { s, ops } = await shelf(7712);
  const results = await s.push(without(ops, missing));
  expect(results.map((result) => result.status)).toEqual(Array(ops.length - 1).fill('rejected'));
  expect(await onHand()).toBe(3);
  expect(await saleStanding()).toBe(false);
});

test('a sale sent whole stands', async () => {
  const { s, ops } = await shelf(7713);
  expect(await s.push(ops)).toEqual(Array(ops.length).fill(accepted));
  expect(await onHand()).toBe(1);
});

/** The owner moved the price to 450.000 at `at`, from another device. */
async function repriced(world: ChainWorld, at: number): Promise<void> {
  await db
    .insertInto('salesPriceHistory')
    .values({
      id: id(0x30),
      tenantId: world.tenantId,
      itemId: SCREEN,
      categoryId: world.tenantId,
      price: 450_000,
      setBy: world.userId,
      setAt: at,
    } as never)
    .execute();
}

async function lastSynced(world: ChainWorld, at: number): Promise<void> {
  await db
    .updateTable('devices')
    .set({ lastSyncAt: at } as never)
    .where('id', '=', world.deviceId)
    .execute();
}

test('a phone offline since before a price change still sells at the price it knew', async () => {
  const { s, ops } = await shelf(7714);
  // It last synced at T0 + 5; the owner changed the price at T0 + 7; it sold at T0 + 10.
  await lastSynced(s.pc, T0 + 5);
  await repriced(s.pc, T0 + 7);
  expect(await s.push(ops)).toEqual(Array(ops.length).fill(accepted));
});

test('a phone that synced after a price change sells at the new price only', async () => {
  const { s, ops } = await shelf(7715);
  await repriced(s.pc, T0 + 4);
  await lastSynced(s.pc, T0 + 5);
  const [recorded] = await s.push(ops);
  expect(recorded).toMatchObject({ status: 'rejected' });
  expect(JSON.stringify(recorded)).toContain('wrongPrice');
});

test('the cancel, its charge off and its pieces back are accepted together', async () => {
  const s = await store(7701);
  expect(await s.push(soldTwo(s.pc))).toEqual(Array(8).fill(accepted));
  expect(await onHand()).toBe(1);
  expect(await s.push(cancelled(s.pc))).toEqual([accepted, accepted, accepted]);
  expect(await onHand()).toBe(3);
  expect(await cancelledAt()).not.toBeNull();
});

test.each([
  { made: 'cancel', ops: cancelled, heard: false },
  { made: 'cancel', ops: cancelled, heard: true },
  { made: 'return', ops: returnedOne, heard: false },
  { made: 'return', ops: returnedOne, heard: true },
])(
  'a $made after the bill was lowered stands, flagged, only unheard (heard: $heard)',
  async ({ ops, heard }) => {
    const s = await store(7730, { detect: true });
    await s.push(soldTwo(s.pc));
    const label = `J-${formatTicketNumber(s.pc.deviceId, 1)}`;
    const lowered = {
      type: 'money.charge_reduced',
      entityType: 'money_entry',
      entityId: id(0x50),
      timestamp: T0 + 12,
      payload: {
        document: { kind: 'sales.sale', id: SALE, label },
        amount: 500_000,
        reason: 'Pelanggan lama',
      },
    };
    await lastSynced(s.pc, T0 + 12);
    // It reached the server before the PC's cancel or return was made.
    s.setNow(T0 + 13);
    expect(await s.pushPhone([lowered])).toEqual([accepted]);
    s.setNow(T0 + 3_600_000);
    if (heard) {
      const { seq } = await db
        .selectFrom('operations')
        .select((eb) => eb.fn.max('serverSeq').as('seq'))
        .executeTakeFirstOrThrow();
      await db
        .updateTable('devices')
        .set({ lastPullCursor: BigInt(seq ?? 0) })
        .where('id', '=', s.pc.deviceId)
        .execute();
    }
    const results = await s.push(ops(s.pc));
    const flags = await db.selectFrom('conflicts').select(['conflictKey', 'entityType']).execute();
    if (heard) {
      expect(results[0]).toMatchObject({ status: 'rejected' });
      expect(flags).toEqual([]);
      return;
    }
    expect(results).toEqual([accepted, accepted, accepted]);
    expect(flags).toEqual([
      { conflictKey: MONEY_CONFLICT_KEY.takenOffTwice, entityType: 'money_entry' },
    ]);
  },
);

test('a cancel sent alone, or with its pieces but not its charge, is refused whole', async () => {
  const s = await store(7702);
  await s.push(soldTwo(s.pc));

  const [alone] = await s.push(cancelled(s.pc, { charge: null, back: null }));
  expect(alone).toMatchObject({ status: 'rejected' });
  expect(JSON.stringify(alone)).toContain(UNIT_INCOMPLETE_REASON);

  const kept = await s.push(cancelled(s.pc, { charge: null }));
  expect(kept.map((result) => result.status)).toEqual(['rejected', 'rejected']);
  expect(JSON.stringify(kept[0])).toContain(UNIT_REFUSED_REASON);
  expect(JSON.stringify(kept[0])).toContain('notTakenBack');

  expect(await onHand()).toBe(1);
  expect(await cancelledAt()).toBeNull();
});

test('a cancel that brings back only some of the pieces is refused whole', async () => {
  const s = await store(7703);
  await s.push(soldTwo(s.pc));
  const results = await s.push(cancelled(s.pc, { back: 1 }));
  // The charge off is judged on its own once the cancel is refused: an owner may take a sale's
  // price down, as on any bill.
  expect(results[0]).toMatchObject({ status: 'rejected' });
  expect(JSON.stringify(results[0])).toContain('notTakenBack');
  expect(results[2]).toMatchObject({ status: 'rejected' });
  expect(await onHand()).toBe(1);
  expect(await cancelledAt()).toBeNull();
});

test('a return and its piece back are accepted together, and a cancel after it takes the rest', async () => {
  const s = await store(7704);
  await s.push(soldTwo(s.pc));
  expect(await s.push(returnedOne(s.pc))).toEqual([accepted, accepted, accepted]);
  expect(await onHand()).toBe(2);
  expect(await s.push(cancelled(s.pc, { charge: 400_000, back: 1 }))).toEqual([
    accepted,
    accepted,
    accepted,
  ]);
  expect(await onHand()).toBe(3);
});

test('a piece back with no return, or put in stock when the return says damaged, is refused', async () => {
  const s = await store(7705);
  await s.push(soldTwo(s.pc));
  // The piece alone: no return or cancel closes its unit.
  const [alone] = await s.push(returnedOne(s.pc).slice(2));
  expect(alone).toMatchObject({ status: 'rejected' });

  const stocked = await s.push(returnedOne(s.pc, { damaged: true, putIn: 'stock' }));
  expect(stocked[0]).toMatchObject({ status: 'rejected' });
  expect(JSON.stringify(stocked[0])).toContain('notTakenBack');
  expect(await onHand()).toBe(1);
});

const CLAIM = id(0x50);

/** One of the two fails under warranty, as the app sends it: the claim, then the piece swapped. */
function claimedOne(
  world: ChainWorld,
  { swapped = 1 }: { swapped?: number | null } = {},
): OpSpec[] {
  const label = `J-${formatTicketNumber(world.deviceId, 1)}`;
  const at = T0 + 30;
  return [
    {
      type: 'sales.warranty_claimed',
      entityType: 'sales_warranty_claim',
      entityId: CLAIM,
      timestamp: at,
      payload: { saleId: SALE, itemId: SCREEN, qty: 1, reason: 'Layar bergaris' },
    },
    ...(swapped === null
      ? []
      : [
          {
            type: 'inventory.item_warranty_swapped',
            schemaVersion: 2,
            entityType: 'inventory_movement',
            entityId: id(0x51),
            timestamp: at,
            payload: {
              itemId: SCREEN,
              qty: swapped,
              sink: { kind: 'warranty', id: CLAIM, label },
              cause: 'supplier',
            },
          },
        ]),
  ];
}

test('a warranty claim stands only with its piece swapped into Rusak', async () => {
  const s = await store(7706);
  expect(await s.push(soldTwo(s.pc, { warranty: true }))).toEqual(Array(10).fill(accepted));
  // The claim alone moves nothing.
  const [alone] = await s.push(claimedOne(s.pc, { swapped: null }));
  expect(alone).toMatchObject({ status: 'rejected' });
  expect(JSON.stringify(alone)).toContain(UNIT_INCOMPLETE_REASON);
  expect(await swaps()).toEqual([]);
  expect(await s.push(claimedOne(s.pc))).toEqual([accepted, accepted]);
  expect(await swaps()).toEqual([{ place: 'rusak', fromPlace: 'stock', qty: 1 }]);
});

async function swaps() {
  const rows = await db
    .selectFrom('inventoryMovements')
    .select(['place', 'fromPlace', 'qty'])
    .where('useId', '=', CLAIM)
    .execute();
  return rows.map((row) => ({ ...row, qty: Number(row.qty) }));
}

test('a sale keeps the warranty in force when it was made, whatever is set later', async () => {
  const s = await store(7707);
  await s.push(soldTwo(s.pc, { warranty: true }));
  // The owner drops the category's warranty after the sale: this sale stays covered.
  expect(
    await s.push([
      {
        type: 'sales.warranty_set',
        entityType: 'sales_warranty',
        entityId: GOODS,
        storeId: null,
        timestamp: T0 + 20,
        payload: { days: null },
      },
    ]),
  ).toEqual([accepted]);
  expect(await s.push(claimedOne(s.pc))).toEqual([accepted, accepted]);
});

const DAY = 86_400_000;

/** The conflicts recorded under `key`: what they are on and when their device had last synced. */
async function lateFlags(key: string) {
  const rows = await db
    .selectFrom('conflicts')
    .select(['entityId', 'deviceSyncedAt'])
    .where('conflictKey', '=', key)
    .execute();
  return rows.map((row) => ({
    entityId: row.entityId,
    deviceSyncedAt: row.deviceSyncedAt === null ? null : Number(row.deviceSyncedAt),
  }));
}

test('a return made within the days stands however late it arrives, and is flagged with when its device last synced', async () => {
  const s = await store(7720, { detect: true });
  await s.push(soldTwo(s.pc));
  // Made a day after the sale; the store's internet was down until well past the return days.
  await lastSynced(s.pc, T0 + 12);
  s.setNow(T0 + 9 * DAY);
  expect(await s.push(returnedOne(s.pc))).toEqual([accepted, accepted, accepted]);
  expect(await lateFlags(SALES_CONFLICT_KEY.returnArrivedLate)).toEqual([
    { entityId: RETURN, deviceSyncedAt: T0 + 12 },
  ]);
});

test('a return that arrives within the days is not flagged', async () => {
  const s = await store(7721, { detect: true });
  expect(await s.push(soldTwo(s.pc))).toEqual(Array(8).fill(accepted));
  s.setNow(T0 + 2 * DAY);
  expect(await s.push(returnedOne(s.pc))).toEqual([accepted, accepted, accepted]);
  expect(await lateFlags(SALES_CONFLICT_KEY.returnArrivedLate)).toEqual([]);
});

test('a warranty claim made in the warranty that arrives after it ended stands and is flagged', async () => {
  const s = await store(7722, { detect: true });
  await s.push(soldTwo(s.pc, { warranty: true }));
  await lastSynced(s.pc, T0 + 12);
  s.setNow(T0 + 40 * DAY);
  expect(await s.push(claimedOne(s.pc))).toEqual([accepted, accepted]);
  expect(await lateFlags(SALES_CONFLICT_KEY.claimArrivedLate)).toEqual([
    { entityId: CLAIM, deviceSyncedAt: T0 + 12 },
  ]);
});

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
import { afterEach, beforeEach, describe, expect, inject, test } from 'vitest';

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
    push: async (specs: OpSpec[], { proven = true }: { proven?: boolean } = {}) =>
      (
        await processPushBatch(
          deps,
          proven
            ? await provenIdentity(db, pc)
            : { tenantId: pc.tenantId, deviceId: pc.deviceId, personSessions: [] },
          specs.map((spec) => chain.append(spec)),
        )
      ).results,
    /** The same person's phone, pushing something the PC has not pulled. */
    pushPhone: async (made: OpSpec[] | ((phone: ChainWorld) => OpSpec[])) => {
      const own = makeWorld(seed + 900, serverCryptoPort);
      const phone = { ...own, tenantId: pc.tenantId, storeId: pc.storeId, userId: pc.userId };
      const phoneChain = new ChainBuilder(phone, serverCryptoPort, T0);
      await seedDevice(db, phone, { lastSeq: 1, lastHash: phoneChain.genesis().hash });
      const specs = typeof made === 'function' ? made(phone) : made;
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
        goodsBack: true,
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
              goodsBack: true,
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

/** What was taken off the sale's charge. */
async function reducedBy(): Promise<number> {
  const row = await db
    .selectFrom('moneyEntries')
    .select((eb) => eb.fn.coalesce(eb.fn.sum<string>('amount'), eb.lit(0)).as('sum'))
    .where('kind', '=', 'charge_reduced')
    .where('documentId', '=', SALE)
    .executeTakeFirstOrThrow();
  return Number(row.sum);
}

const CASHIER = id(0x60);
/** Cash back for the sale, by a Kasir, who gives back only what is overpaid. */
const cashBack = (world: ChainWorld, n: number, amount: number, userId = CASHIER): OpSpec => ({
  type: 'money.refund_paid',
  entityType: 'money_entry',
  entityId: id(n),
  userId,
  timestamp: T0 + 25,
  payload: {
    document: {
      kind: 'sales.sale',
      id: SALE,
      label: `J-${formatTicketNumber(world.deviceId, 1)}`,
    },
    account: 'cash',
    amount,
    reason: 'Uang kembali',
    reference: null,
  },
});

/** Both screens returned, with their cash given back. */
const bothReturned = (world: ChainWorld): OpSpec[] => {
  const label = `J-${formatTicketNumber(world.deviceId, 1)}`;
  const timestamp = T0 + 12;
  const [returned, reduced, piece] = returnedOne(world);
  const payload = {
    ...returned!.payload,
    lines: [{ itemId: SCREEN, qty: 2, damaged: false }],
    amount: 800_000,
  };
  return [
    { ...returned!, entityId: id(0x70), timestamp, payload },
    {
      ...reduced!,
      entityId: id(0x71),
      timestamp,
      payload: { ...reduced!.payload, amount: 800_000 },
    },
    {
      ...piece!,
      entityId: id(0x72),
      timestamp,
      payload: { itemId: SCREEN, qty: 2, sink: { kind: 'sale', id: SALE, label } },
    },
    { ...cashBack(world, 0x73, 800_000, world.userId), timestamp },
  ];
};

/** Both screens swapped for two others of the shelf, their whole worth moved to the new sale. */
const bothSwapped = (world: ChainWorld, phone: ChainWorld): OpSpec[] => {
  const timestamp = T0 + 12;
  const exchangeTo = id(0x80);
  const old = { kind: 'sales.sale', id: SALE, label: `J-${formatTicketNumber(world.deviceId, 1)}` };
  const isSale = (type: string) => type.startsWith('sales.');
  const swapped = (n: number, type: string, payload: Record<string, unknown>): OpSpec => ({
    type,
    entityType: type.startsWith('money.') ? 'money_entry' : 'inventory_movement',
    entityId: id(n),
    timestamp,
    payload,
  });
  return [
    {
      type: 'sales.sale_exchanged',
      entityType: 'sales_return',
      entityId: id(0x81),
      timestamp,
      payload: {
        saleId: SALE,
        reason: 'Tukar',
        lines: [{ itemId: SCREEN, qty: 2, damaged: false }],
        amount: 800_000,
        exchangeTo,
      },
    },
    swapped(0x82, 'money.charge_exchanged', {
      document: old,
      amount: 800_000,
      reason: 'Tukar',
      exchangeTo,
    }),
    swapped(0x83, 'inventory.item_exchanged', {
      itemId: SCREEN,
      qty: 2,
      sink: { kind: 'sale', id: SALE, label: old.label },
      exchangeTo,
    }),
  ].concat(
    sale(world).ops.flatMap((spec, n): OpSpec[] => {
      // The new sale as the phone rings it up, under its own number, paid with the old one's worth.
      const text = JSON.stringify(spec.payload)
        .replaceAll(SALE, exchangeTo)
        .replaceAll(old.label, `J-${formatTicketNumber(phone.deviceId, 1)}`);
      const payload = JSON.parse(text) as Record<string, unknown>;
      const own: OpSpec = {
        ...spec,
        entityId: isSale(spec.type) ? exchangeTo : id(0x90 + n),
        timestamp,
        payload,
      };
      return spec.type !== 'money.payment_received'
        ? [own]
        : [
            swapped(0x84, 'money.refund_paid', {
              document: old,
              account: 'exchanged_sale',
              amount: 800_000,
              reason: 'Tukar',
              reference: null,
              exchangeTo,
            }),
            { ...own, payload: { ...payload, account: 'exchanged_sale', tendered: null } },
          ];
    }),
  );
};

const drawerCounted = (): OpSpec[] => [
  {
    type: 'money.cash_counted',
    entityType: 'money_entry',
    entityId: id(0x74),
    schemaVersion: 4,
    timestamp: T0 + 12,
    payload: {
      counted: 800_000,
      note: '',
      firstCounted: null,
      checkedCount: null,
      expectedSeen: 0,
    },
  },
];

/** The sale, then what the phone did to it before the PC heard. */
async function changedOnPhone(
  seed: number,
  change: (world: ChainWorld, phone: ChainWorld) => OpSpec[],
) {
  const s = await store(seed, { detect: true });
  await s.push(soldTwo(s.pc));
  await seedUser(db, s.pc.tenantId, CASHIER);
  await grantRole(db, {
    tenantId: s.pc.tenantId,
    userId: CASHIER,
    roleId: id(2),
    roleName: 'cashier',
    permissionIds: ['money.read', 'money.receive'],
  });
  await lastSynced(s.pc, T0 + 12);
  s.setNow(T0 + 13);
  const results = await s.pushPhone((phone) => change(s.pc, phone));
  expect(results).toEqual(results.map(() => accepted));
  s.setNow(T0 + 3_600_000);
  return s;
}

const flagged = async () =>
  (await db.selectFrom('conflicts').select(['conflictKey', 'entityId']).execute()).map((row) => [
    row.conflictKey,
    row.entityId,
  ]);

describe('a return or cancel refused for what another phone did, its cash already given back', () => {
  test.each([
    {
      did: 'returned both pieces',
      change: bothReturned,
      then: returnedOne,
      amount: 400_000,
      left: 800_000,
      key: MONEY_CONFLICT_KEY.refundedTwice,
    },
    {
      did: 'swapped both pieces',
      change: bothSwapped,
      then: returnedOne,
      amount: 400_000,
      left: 800_000,
      key: MONEY_CONFLICT_KEY.refundedTwice,
    },
    {
      did: 'swapped both pieces',
      change: bothSwapped,
      then: cancelled,
      amount: 800_000,
      left: 800_000,
      key: MONEY_CONFLICT_KEY.refundedTwice,
    },
    {
      did: 'counted the drawer',
      change: drawerCounted,
      then: cancelled,
      amount: 800_000,
      left: 0,
      key: MONEY_CONFLICT_KEY.refundedTooMuch,
    },
  ])(
    'the other $did: $amount stands, flagged, and nothing more comes off the bill',
    async ({ change, then, amount, left, key }) => {
      const s = await changedOnPhone(7740, change);
      const results = await s.push([...then(s.pc), cashBack(s.pc, 0x61, amount)]);
      expect(results.map((result) => result.status)).toEqual([
        ...Array<string>(3).fill('rejected'),
        'accepted',
      ]);
      expect(await reducedBy()).toBe(left);
      expect(await flagged()).toEqual([[key, id(0x61)]]);
      // The same goods are given back for once.
      expect(await s.push([cashBack(s.pc, 0x62, amount)])).toMatchObject([{ status: 'rejected' }]);
    },
  );

  test('a Kasir gives nothing back for one refused before, or whose author proves nothing', async () => {
    const s = await changedOnPhone(7741, drawerCounted);
    // As a modified app would, naming the owner without their PIN.
    const forged = await s.push([...cancelled(s.pc), cashBack(s.pc, 0x61, 800_000)], {
      proven: false,
    });
    expect(forged.map((result) => result.status)).toEqual(Array(4).fill('rejected'));
    const again = cancelled(s.pc).map((spec, n) =>
      n === 0 ? spec : { ...spec, entityId: id(0x64 + n) },
    );
    await s.push(again);
    expect(await s.push([cashBack(s.pc, 0x62, 800_000)])).toMatchObject([
      { status: 'rejected', reason: 'money.refusal.refundAboveCredit' },
    ]);
    expect(await flagged()).toEqual([]);
  });

  /** A Manajer of the store, who may give back up to Rp 100.000. */
  async function manager(s: Awaited<ReturnType<typeof store>>): Promise<string> {
    const userId = id(0x65);
    await seedUser(db, s.pc.tenantId, userId);
    await grantRole(db, {
      tenantId: s.pc.tenantId,
      userId,
      roleId: id(3),
      roleName: 'manager',
      permissionIds: ['money.read', 'money.receive', 'money.refund', 'sales.sell'],
    });
    await db.updateTable('roles').set({ limited: true }).where('id', '=', id(3)).execute();
    await db
      .insertInto('roleLimits')
      .values(
        ['perRecord', 'perDay'].map((kind) => ({
          tenantId: s.pc.tenantId,
          roleId: id(3),
          storeId: s.pc.storeId,
          kind,
          amount: 100_000n,
          updatedAt: BigInt(T0),
          updatedBy: s.pc.userId,
        })),
      )
      .execute();
    return userId;
  }
  const ABOVE = 'money.refusal.refundAboveCredit';
  /** Why the last of them was refused; undefined when it was taken. */
  const last = (results: Awaited<ReturnType<Awaited<ReturnType<typeof store>>['push']>>) => {
    const result = results.at(-1);
    return result?.status === 'rejected' ? result.reason : undefined;
  };

  test('a reduction with no return or cancel of its own beside it unlocks nothing', async () => {
    const s = await changedOnPhone(7743, drawerCounted);
    const [, reduced] = returnedOne(s.pc);
    const small = { ...reduced!, entityId: id(0x46), payload: { ...reduced!.payload, amount: 1 } };
    expect(last(await s.push([reduced!, cashBack(s.pc, 0x61, 400_000)]))).toBe(ABOVE);
    expect(last(await s.push([small, cashBack(s.pc, 0x62, 1)]))).toBe(ABOVE);
    // Beside a cancel made at another moment, it is not that cancel's.
    const [cancel, off] = cancelled(s.pc);
    const apart = { ...off!, entityId: id(0x47), timestamp: T0 + 21 };
    expect(last(await s.push([cancel!, apart, cashBack(s.pc, 0x63, 800_000)]))).toBe(ABOVE);
    expect(await flagged()).toEqual([]);
  });

  test('a Manajer’s limit is judged on all of it together', async () => {
    const s = await changedOnPhone(7746, drawerCounted);
    const userId = await manager(s);
    const part = (n: number): OpSpec[] =>
      cancelled(s.pc, { charge: 100_000 }).map((spec, at) => ({
        ...spec,
        entityId: at === 0 ? SALE : id(0x90 + n * 4 + at),
        timestamp: T0 + 20 + n,
        userId,
      }));
    // Each push from a phone still without the count.
    const push = async (specs: OpSpec[]) => {
      await lastSynced(s.pc, T0 + 12);
      return s.push(specs);
    };
    const forged = await push([...part(0), ...part(1), cashBack(s.pc, 0x61, 200_000)]);
    expect(last(forged)).toBe(ABOVE);
    // One within it stands, and no more than what it took off.
    expect(last(await push([...part(2), cashBack(s.pc, 0x62, 100_001)]))).toBe(ABOVE);
    expect(last(await push([...part(3), cashBack(s.pc, 0x63, 100_000)]))).toBeUndefined();
    // What stood counts from then on.
    expect(last(await push([...part(4), cashBack(s.pc, 0x64, 100_000)]))).toBe(ABOVE);
    expect(await flagged()).toEqual([[MONEY_CONFLICT_KEY.refundedTooMuch, id(0x63)]]);
  });

  test('nor does one refused for what its own phone did wrong', async () => {
    const s = await changedOnPhone(7744, () => []);
    const results = await s.push([...cancelled(s.pc, { back: 1 }), cashBack(s.pc, 0x61, 800_000)]);
    expect(results.map((result) => result.status)).toEqual(Array(4).fill('rejected'));
    expect(last(results)).toBe(ABOVE);
    expect(await flagged()).toEqual([]);
  });

  test('what the other phone took off is not given back beside the refused goods', async () => {
    // An owner lowered the bill there by as much as the piece brought back here.
    const s = await changedOnPhone(7747, (world) => {
      const payload = { ...returnedOne(world)[1]!.payload };
      delete payload['goodsBack'];
      return [{ ...returnedOne(world)[1]!, entityId: id(0x75), timestamp: T0 + 12, payload }];
    });
    const results = await s.push([
      ...returnedOne(s.pc).slice(0, 2),
      cashBack(s.pc, 0x61, 400_000),
      cashBack(s.pc, 0x62, 400_000),
    ]);
    expect(results.slice(2).map((result) => result.status)).toEqual(['accepted', 'rejected']);
    expect(last(results)).toBe(ABOVE);
  });

  test('the drawer’s count pulled before, an old stamp unlocks nothing', async () => {
    const s = await changedOnPhone(7745, drawerCounted);
    const { seq } = await db
      .selectFrom('operations')
      .select((eb) => eb.fn.max('serverSeq').as('seq'))
      .executeTakeFirstOrThrow();
    await db
      .updateTable('devices')
      .set({ lastPullCursor: BigInt(seq) })
      .where('id', '=', s.pc.deviceId)
      .execute();
    expect(last(await s.push([...cancelled(s.pc), cashBack(s.pc, 0x61, 800_000)]))).toBe(ABOVE);
    expect(await flagged()).toEqual([]);
  });
});

test('a charge off for goods brought back is refused without its return or cancel', async () => {
  const s = await store(7742);
  await s.push(soldTwo(s.pc));
  const [, reduced, piece] = returnedOne(s.pc);
  expect(await s.push([reduced!])).toMatchObject([
    { status: 'rejected', reason: 'money.refusal.goodsNotBack' },
  ]);
  const beside = await s.push([
    { ...reduced!, entityId: id(0x43) },
    { ...piece!, entityId: id(0x44) },
  ]);
  expect(beside.map((result) => result.status)).toEqual(['rejected', 'rejected']);
  expect(await reducedBy()).toBe(0);
  // An owner lowering the bill needs neither.
  const bare = { ...reduced!.payload };
  delete bare['goodsBack'];
  expect(await s.push([{ ...reduced!, entityId: id(0x45), payload: bare }])).toEqual([accepted]);
});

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
  expect(results.map((result) => result.status)).toEqual(Array(3).fill('rejected'));
  expect(JSON.stringify(results[0])).toContain('notTakenBack');
  expect(await reducedBy()).toBe(0);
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

const BUYER = id(0x90);
const QUOTE = id(0x91);

/** The penawaran sold as `world`'s own sale: its goods and its bill, paid in cash. */
function soldFromQuote(world: ChainWorld, n: number, at: number, number = 1): OpSpec[] {
  const saleId = id(n);
  const label = `J-${formatTicketNumber(world.deviceId, number)}`;
  const document = { kind: 'sales.sale', id: saleId, label };
  return [
    {
      type: 'sales.sale_recorded',
      entityType: 'sales_sale',
      entityId: saleId,
      timestamp: at,
      payload: {
        saleNumber: label,
        customerId: BUYER,
        categoryId: world.tenantId,
        lines: [{ itemId: SCREEN, name: 'LCD Samsung A14', qty: 1, unitPrice: 400_000 }],
        total: 400_000,
        quoteId: QUOTE,
      },
    },
    {
      type: 'inventory.item_sold',
      entityType: 'inventory_movement',
      entityId: id(n + 1),
      timestamp: at,
      payload: { itemId: SCREEN, qty: 1, sink: { kind: 'sale', id: saleId, label } },
    },
    {
      type: 'money.charge_recorded',
      entityType: 'money_entry',
      entityId: id(n + 2),
      timestamp: at,
      payload: { document, amount: 400_000, account: 'sales_revenue' },
    },
    {
      type: 'money.payment_received',
      entityType: 'money_entry',
      entityId: id(n + 3),
      timestamp: at,
      payload: { document, account: 'cash', amount: 400_000, reference: null, tendered: 400_000 },
    },
    {
      type: 'sales.sale_settled',
      entityType: 'sales_sale',
      entityId: saleId,
      timestamp: at,
      payload: {},
    },
  ];
}

/** The goods, their price, a customer and the penawaran, with no sale yet. */
function quoted(world: ChainWorld): OpSpec[] {
  return [
    // The goods and prices of `soldTwo`, without its sale.
    ...soldTwo(world).slice(0, 3),
    {
      type: 'repair.customer_registered',
      entityType: 'repair_customer',
      entityId: BUYER,
      timestamp: T0 + 3,
      payload: { name: 'Toko Maju', phone: '081234567890' },
    },
    {
      type: 'sales.quote_issued',
      entityType: 'sales_quote',
      entityId: QUOTE,
      timestamp: T0 + 4,
      payload: {
        quoteNumber: `P-${formatTicketNumber(world.deviceId, 1)}`,
        customerId: BUYER,
        categoryId: world.tenantId,
        lines: [{ itemId: SCREEN, name: 'LCD Samsung A14', qty: 1, unitPrice: 400_000 }],
        discount: null,
        pakets: [],
        total: 400_000,
        validUntil: T0 + 7 * DAY,
        note: null,
      },
    },
  ];
}

test('a penawaran sold on two devices offline: both sales stand, and the later one to arrive is flagged', async () => {
  const s = await store(7723, { detect: true });
  await s.push(quoted(s.pc));
  const first = await s.push(soldFromQuote(s.pc, 0xa0, T0 + 10));
  expect(first).toEqual(first.map(() => accepted));
  expect(await lateFlags(SALES_CONFLICT_KEY.quoteSoldTwice)).toEqual([]);
  // The phone sold it too, a moment later, and had not pulled the PC's sale.
  const second = await s.pushPhone((phone) => soldFromQuote(phone, 0xb0, T0 + 12));
  expect(second).toEqual(second.map(() => accepted));
  expect(await lateFlags(SALES_CONFLICT_KEY.quoteSoldTwice)).toEqual([
    expect.objectContaining({ entityId: id(0xb0) }),
  ]);
});

test('a sale of a penawaran cancelled and rung up again in one push was not sold twice', async () => {
  const s = await store(7724, { detect: true });
  await s.push(quoted(s.pc));
  const label = `J-${formatTicketNumber(s.pc.deviceId, 1)}`;
  const at = T0 + 20;
  const results = await s.push([
    ...soldFromQuote(s.pc, 0xa0, T0 + 10),
    {
      type: 'sales.sale_cancelled',
      entityType: 'sales_sale',
      entityId: id(0xa0),
      timestamp: at,
      payload: { reason: 'Salah metode' },
    },
    {
      type: 'money.charge_reduced',
      entityType: 'money_entry',
      entityId: id(0xa8),
      timestamp: at,
      payload: {
        document: { kind: 'sales.sale', id: id(0xa0), label },
        amount: 400_000,
        reason: 'Salah metode',
        goodsBack: true,
      },
    },
    {
      type: 'inventory.item_sale_reversed',
      schemaVersion: 2,
      entityType: 'inventory_movement',
      entityId: id(0xa9),
      timestamp: at,
      payload: { itemId: SCREEN, qty: 1, sink: { kind: 'sale', id: id(0xa0), label } },
    },
    ...soldFromQuote(s.pc, 0xb0, T0 + 30, 2),
  ]);
  expect(results).toEqual(results.map(() => accepted));
  expect(await lateFlags(SALES_CONFLICT_KEY.quoteSoldTwice)).toEqual([]);
});

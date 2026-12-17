// Titip jual on the server: the rules a device cannot be trusted with. Who may make an item a
// supplier's, the switch refused while any store of the business holds pieces (a device sees only
// its own store), stock that claims a visit nobody recorded, and what is owed read from the
// movements. Real Postgres, the production modules.
import { type DB, type ForTenant, type TenantDb } from '@bolusi/db-server';
import { createTestDatabase } from '@bolusi/db-server/testing';
import { ChainBuilder, makeWorld, type ChainWorld, type OpSpec } from '@bolusi/test-support';
import { sql, type Kysely } from 'kysely';
import { afterEach, beforeEach, expect, inject, test } from 'vitest';

import { standingBills, supplierCreditAt } from '../../../src/ai/catalog.js';
import { resolveDeps, SERVER_MODULES } from '../../../src/deps.js';
import { serverCryptoPort } from '../../../src/oplog/crypto.js';
import { processPushBatch } from '../../../src/oplog/pipeline.js';
import type { SystemSigner } from '../../../src/oplog/system-op.js';
import type { OplogPipelineDeps } from '../../../src/oplog/types.js';
import { buildSystemWrites } from '../../../src/sync/system-writes.js';
import { SERVER_FOLLOW_UPS } from '@bolusi/modules';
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
  `01920000-0000-7000-8000-0000000c${n.toString(16).padStart(4, '0')}`;

const SUPPLIER = id(0x10);
const OTHER_SUPPLIER = id(0x11);
const CABLE = id(0x30);
const STORE_B = id(0xb0);
const CLERK = id(0xc0);
const PAYOUT = 15_000;

const accepted = expect.objectContaining({ status: 'accepted' });
const rejected = (reason: string | RegExp) =>
  expect.objectContaining({
    status: 'rejected',
    reason: typeof reason === 'string' ? reason : expect.stringMatching(reason),
  });

/** Store A's owner PC, a stock clerk's phone there, and store B of the same business. */
async function stores(seed: number) {
  const a = makeWorld(seed, serverCryptoPort);
  const aChain = new ChainBuilder(a, serverCryptoPort, T0);
  await seedWorld(db, a, { lastSeq: 1, lastHash: aChain.genesis().hash });
  await grantRole(db, {
    tenantId: a.tenantId,
    userId: a.userId,
    roleId: id(1),
    roleName: 'store_owner',
    permissionIds: SERVER_MODULES.flatMap((module) => Object.keys(module.permissions ?? {})),
  });
  await db
    .insertInto('stores')
    .values({ id: STORE_B, tenantId: a.tenantId, name: 'Toko B', createdAt: 1_726_000_000_000n })
    .execute();
  await db
    .insertInto('userStores')
    .values({ userId: a.userId, storeId: STORE_B, tenantId: a.tenantId })
    .execute();
  // Receives deliveries and counts stock; may not decide whose an item is.
  await seedUser(db, a.tenantId, CLERK);
  await grantRole(db, {
    tenantId: a.tenantId,
    userId: CLERK,
    roleId: id(2),
    roleName: 'stock_clerk',
    permissionIds: ['inventory.read', 'inventory.receive', 'inventory.count', 'inventory.manage'],
  });
  const clerk: ChainWorld = {
    ...makeWorld(seed + 300, serverCryptoPort),
    tenantId: a.tenantId,
    storeId: a.storeId,
    userId: CLERK,
  };
  const clerkChain = new ChainBuilder(clerk, serverCryptoPort, T0);
  await seedDevice(db, clerk, { lastSeq: 1, lastHash: clerkChain.genesis().hash });
  // The tenant's system device: it signs what the server writes after a push (whose goods each
  // movement was).
  const system: ChainWorld = {
    ...makeWorld(seed + 500, serverCryptoPort),
    tenantId: a.tenantId,
    storeId: a.storeId,
    userId: a.userId,
  };
  await seedDevice(db, system, { deviceKind: 'system' });
  await db
    .insertInto('systemDeviceChainState')
    .values({ tenantId: a.tenantId, deviceId: system.deviceId })
    .execute();
  await db
    .insertInto('users')
    .values({
      id: id(0x5e),
      tenantId: a.tenantId,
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
    systemWrites: buildSystemWrites({
      followUps: SERVER_FOLLOW_UPS,
      keyStore: { getSystemSigner: () => sign },
      registry: base.opRegistry,
      crypto: serverCryptoPort,
      now: base.now,
      newId: base.newOpLogId,
    }),
  };
  const push = async (world: ChainWorld, chain: ChainBuilder, specs: OpSpec[]) => {
    const ops = specs.map((spec) => chain.append(spec));
    return (await processPushBatch(deps, await provenIdentity(db, world), ops)).results;
  };
  return {
    a,
    pushOwner: (specs: OpSpec[]) => push(a, aChain, specs),
    pushClerk: (specs: OpSpec[]) => push(clerk, clerkChain, specs),
  };
}

const supplier = (entityId: string, name: string): OpSpec => ({
  type: 'purchasing.supplier_added',
  entityType: 'purchasing_supplier',
  entityId,
  storeId: null,
  timestamp: T0,
  payload: { name, phone: null, note: null },
});

const cable: OpSpec = {
  type: 'inventory.item_added',
  entityType: 'inventory_item',
  entityId: CABLE,
  storeId: null,
  timestamp: T0,
  payload: {
    name: 'Kabel data Type-C',
    nameAuto: false,
    code: null,
    barcode: null,
    categoryId: null,
    values: {},
    tags: [],
    fits: [],
  },
};

/** The item made `supplierId`'s Titip jual (or the store's own again), as the command writes it. */
const consigned = (supplierId: string | null, payout: number | null, at: number): OpSpec[] => [
  {
    type: 'inventory.item_consigned',
    entityType: 'inventory_item',
    entityId: CABLE,
    storeId: null,
    timestamp: at,
    payload: { supplierId },
  },
  {
    type: 'inventory.consignment_priced',
    entityType: 'inventory_consignment',
    entityId: CABLE,
    storeId: null,
    timestamp: at,
    payload: { supplierId, payout },
  },
];

/** "Terima barang titip jual": the visit, then its stock, at one stamp. */
const receivedFrom = (supplierId: string, n: number, qty: number, at: number): OpSpec[] => [
  {
    type: 'purchasing.consignment_received',
    entityType: 'purchasing_consignment_move',
    entityId: id(n),
    timestamp: at,
    payload: { supplierId, label: 'Cahaya Cell', note: null, lines: [{ itemId: CABLE, qty }] },
  },
  {
    type: 'inventory.stock_received',
    entityType: 'inventory_movement',
    entityId: id(n + 1),
    timestamp: at,
    payload: {
      itemId: CABLE,
      qty,
      source: { kind: 'consignment_receipt', id: id(n), label: 'Cahaya Cell' },
    },
  },
];

const counted = (n: number, counted: number, expected: number, at: number): OpSpec => ({
  type: 'inventory.stock_counted',
  entityType: 'inventory_movement',
  entityId: id(n),
  timestamp: at,
  payload: { itemId: CABLE, counted, expected, note: counted < expected ? 'Hilang' : null },
});

async function supplierOf(): Promise<string | null> {
  const row = await db
    .selectFrom('inventoryItems')
    .select('consignmentSupplierId')
    .where('id', '=', CABLE)
    .executeTakeFirstOrThrow();
  return row.consignmentSupplierId;
}

/** Whose goods the server recorded each movement of the cable as, by movement id. */
async function owners(): Promise<Record<string, string | null>> {
  const rows = await db
    .selectFrom('inventoryMovementOwners')
    .select(['movementId', 'supplierId'])
    .where('itemId', '=', CABLE)
    .execute();
  return Object.fromEntries(rows.map((row) => [row.movementId, row.supplierId]));
}

/** What the store owes each supplier for Titip jual, as the standing bills say it. */
async function owedTo(tenantId: string, storeId: string, supplierId: string): Promise<number> {
  const bills = await forTenantOn(db)(tenantId, (tdb) =>
    standingBills(tdb, [storeId], T0 + 3_600_000),
  );
  return bills
    .filter((bill) => bill.supplierId === supplierId)
    .reduce((sum, bill) => sum + bill.owed, 0);
}

async function onHand(): Promise<number> {
  const row = await db
    .selectFrom('inventoryMovements')
    .select((eb) => eb.fn.sum<string>('qty').as('qty'))
    .where('itemId', '=', CABLE)
    .executeTakeFirstOrThrow();
  return Number(row.qty ?? 0);
}

test('only someone who may set Titip jual makes an item a supplier’s', async () => {
  const s = await stores(7801);
  expect(await s.pushOwner([supplier(SUPPLIER, 'Cahaya Cell'), cable])).toEqual([
    accepted,
    accepted,
  ]);
  const answers = await s.pushClerk(consigned(SUPPLIER, PAYOUT, T0 + 10));
  const denied = expect.objectContaining({ status: 'rejected', code: 'PERMISSION_DENIED' });
  expect(answers).toEqual([denied, denied]);
  expect(await supplierOf()).toBeNull();

  expect(await s.pushOwner(consigned(SUPPLIER, PAYOUT, T0 + 20))).toEqual([accepted, accepted]);
  expect(await supplierOf()).toBe(SUPPLIER);
  // The clerk counts in what the supplier left: no bill, no cost.
  expect(await s.pushClerk(receivedFrom(SUPPLIER, 0x40, 5, T0 + 30))).toEqual([accepted, accepted]);
  expect(await onHand()).toBe(5);
});

test('the switch is refused while any store of the business holds pieces', async () => {
  const s = await stores(7802);
  await s.pushOwner([supplier(SUPPLIER, 'Cahaya Cell'), cable]);
  // Two of the store's own in store B, which store A's device never holds.
  await db
    .insertInto('inventoryMovements')
    .values({
      id: id(0x90),
      tenantId: s.a.tenantId,
      storeId: STORE_B,
      itemId: CABLE,
      kind: 'counted',
      qty: 2,
      at: BigInt(T0 + 5),
      userId: s.a.userId,
    })
    .execute();
  const answers = await s.pushOwner(consigned(SUPPLIER, PAYOUT, T0 + 10));
  expect(answers[0]).toEqual(rejected(/inventory\.refusal\.consignmentHeld/));
  expect(answers[1]).toEqual(rejected(/./));
  expect(await supplierOf()).toBeNull();

  // Once nobody holds any, it may become a supplier's; and with the supplier's pieces here it may
  // not go back to the store's own or to another supplier.
  await db.deleteFrom('inventoryMovements').where('id', '=', id(0x90)).execute();
  expect(await s.pushOwner(consigned(SUPPLIER, PAYOUT, T0 + 20))).toEqual([accepted, accepted]);
  expect(await s.pushOwner(receivedFrom(SUPPLIER, 0x40, 5, T0 + 30))).toEqual([accepted, accepted]);
  await s.pushOwner([supplier(OTHER_SUPPLIER, 'Toko Lain')]);
  for (const to of [null, OTHER_SUPPLIER]) {
    const refused = await s.pushOwner(consigned(to, to === null ? null : PAYOUT, T0 + 40));
    expect(refused[0]).toEqual(rejected(/inventory\.refusal\.consignmentHeld/));
  }
  expect(await supplierOf()).toBe(SUPPLIER);
  // The harga setor alone changes while pieces are here.
  expect(await s.pushOwner(consigned(SUPPLIER, 16_000, T0 + 50))).toEqual([accepted, accepted]);
});

test('stock that claims a Titip jual visit nobody recorded is refused', async () => {
  const s = await stores(7803);
  await s.pushOwner([
    supplier(SUPPLIER, 'Cahaya Cell'),
    supplier(OTHER_SUPPLIER, 'Toko Lain'),
    cable,
    ...consigned(SUPPLIER, PAYOUT, T0 + 10),
  ]);
  // The stock alone, with no visit.
  const alone = await s.pushClerk([receivedFrom(SUPPLIER, 0x40, 5, T0 + 20)[1]!]);
  expect(alone).toEqual([rejected(/./)]);
  // A visit from a supplier whose item it is not.
  const wrong = await s.pushClerk(receivedFrom(OTHER_SUPPLIER, 0x50, 5, T0 + 30));
  expect(wrong[0]).toEqual(rejected(/purchasing\.refusal\.notConsignedHere/));
  expect(await onHand()).toBe(0);
});

test('what is owed is the pieces that left, at the harga setor in force when each left', async () => {
  const s = await stores(7804);
  await s.pushOwner([
    supplier(SUPPLIER, 'Cahaya Cell'),
    cable,
    ...consigned(SUPPLIER, PAYOUT, T0 + 10),
    ...receivedFrom(SUPPLIER, 0x40, 10, T0 + 20),
  ]);
  const owed = async () =>
    (
      await forTenantOn(db)(s.a.tenantId, (tdb) =>
        standingBills(tdb, [s.a.storeId], T0 + 3_600_000),
      )
    )
      .filter((bill) => bill.supplierId === SUPPLIER)
      .reduce((sum, bill) => sum + bill.owed, 0);
  // Counted in: nothing is owed for pieces on the shelf.
  expect(await owed()).toBe(0);
  // One gone at Rp 15.000, the harga setor raised, then two more gone at Rp 16.000.
  expect(await s.pushOwner([counted(0x60, 9, 10, T0 + 30)])).toEqual([accepted]);
  expect(await s.pushOwner(consigned(SUPPLIER, 16_000, T0 + 40))).toEqual([accepted, accepted]);
  expect(await s.pushOwner([counted(0x61, 7, 9, T0 + 50)])).toEqual([accepted]);
  expect(await owed()).toBe(PAYOUT + 2 * 16_000);
  // One found again is un-owed at the harga setor then.
  expect(await s.pushOwner([counted(0x62, 8, 7, T0 + 60)])).toEqual([accepted]);
  expect(await owed()).toBe(PAYOUT + 16_000);
});

test('money paid for Titip jual beyond the pieces gone is held in Neraca as supplier credit', async () => {
  const s = await stores(7809);
  await s.pushOwner([
    supplier(SUPPLIER, 'Cahaya Cell'),
    cable,
    ...consigned(SUPPLIER, PAYOUT, T0 + 10),
    ...receivedFrom(SUPPLIER, 0x40, 10, T0 + 20),
  ]);
  // Two missing at a count are owed, and paid through "Bayar titip jual" from the owner's money.
  expect(await s.pushOwner([counted(0x60, 8, 10, T0 + 30)])).toEqual([accepted]);
  expect(
    await s.pushOwner([
      {
        type: 'money.owner_supplier_paid',
        entityType: 'money_owner_entry',
        entityId: id(0x70),
        timestamp: T0 + 40,
        payload: { amount: 2 * PAYOUT, account: 'owner_capital' },
      },
      {
        type: 'purchasing.supplier_paid',
        entityType: 'purchasing_payment',
        entityId: id(0x70),
        schemaVersion: 3,
        timestamp: T0 + 40,
        payload: {
          supplierId: SUPPLIER,
          billId: null,
          amount: 2 * PAYOUT,
          source: 'owner',
          reference: null,
          note: null,
          consignment: true,
        },
      },
    ]),
  ).toEqual([accepted, accepted]);
  const credit = () =>
    forTenantOn(db)(s.a.tenantId, (tdb) => supplierCreditAt(tdb, [s.a.storeId], T0 + 3_600_000));
  expect(await credit()).toBe(0);
  // One found again: the store has paid for a piece still on its shelf, which the supplier owes.
  expect(await s.pushOwner([counted(0x61, 9, 8, T0 + 50)])).toEqual([accepted]);
  expect(await owedTo(s.a.tenantId, s.a.storeId, SUPPLIER)).toBe(0);
  expect(await credit()).toBe(PAYOUT);
});

test('a wrong clock changes nothing: the server’s order says whose goods a piece was', async () => {
  const s = await stores(7805);
  // The owner's PC runs 50 minutes ahead, so the terms read as later than everything the clerk
  // does that hour.
  expect(
    await s.pushOwner([
      supplier(SUPPLIER, 'Cahaya Cell'),
      cable,
      ...consigned(SUPPLIER, PAYOUT, T0 + 3_000_000),
    ]),
  ).toEqual([accepted, accepted, accepted, accepted]);
  expect(await s.pushClerk(receivedFrom(SUPPLIER, 0x40, 10, T0 + 20_000))).toEqual([
    accepted,
    accepted,
  ]);
  expect(await s.pushClerk([counted(0x60, 8, 10, T0 + 30_000)])).toEqual([accepted]);
  expect(await owners()).toEqual({ [id(0x41)]: SUPPLIER, [id(0x60)]: SUPPLIER });
  // Two pieces are gone and owed, at the supplier's first harga setor.
  expect(await owedTo(s.a.tenantId, s.a.storeId, SUPPLIER)).toBe(2 * PAYOUT);
});

test('terms dated back under the store’s own movements are refused, and those stay the store’s', async () => {
  const s = await stores(7806);
  await s.pushOwner([supplier(SUPPLIER, 'Cahaya Cell'), cable]);
  // The store's own: three counted in, one missing, then none left.
  expect(
    await s.pushOwner([
      counted(0x60, 3, 0, T0 + 1_000),
      counted(0x61, 2, 3, T0 + 2_000),
      counted(0x62, 0, 2, T0 + 3_000),
    ]),
  ).toEqual([accepted, accepted, accepted]);
  const backdated = await s.pushOwner(consigned(SUPPLIER, PAYOUT, T0 + 500));
  // The two records of one change stand or fall together.
  expect(backdated).toEqual([rejected(/inventory\.refusal\.consignmentBackdated/), rejected(/./)]);
  expect(await supplierOf()).toBeNull();
  expect(await owedTo(s.a.tenantId, s.a.storeId, SUPPLIER)).toBe(0);
  // Dated after them it stands, and what went missing before is not owed.
  expect(await s.pushOwner(consigned(SUPPLIER, PAYOUT, T0 + 4_000))).toEqual([accepted, accepted]);
  expect(await owedTo(s.a.tenantId, s.a.storeId, SUPPLIER)).toBe(0);
});

test('a movement dated back into the Titip jual days, arriving once the item is the store’s own, owes nothing', async () => {
  const s = await stores(7807);
  await s.pushOwner([
    supplier(SUPPLIER, 'Cahaya Cell'),
    cable,
    ...consigned(SUPPLIER, PAYOUT, T0 + 10_000),
    ...receivedFrom(SUPPLIER, 0x40, 2, T0 + 20_000),
    counted(0x60, 0, 2, T0 + 30_000),
  ]);
  expect(await owedTo(s.a.tenantId, s.a.storeId, SUPPLIER)).toBe(2 * PAYOUT);
  expect(await s.pushOwner(consigned(null, null, T0 + 40_000))).toEqual([accepted, accepted]);
  expect(await s.pushOwner([counted(0x61, 5, 0, T0 + 50_000)])).toEqual([accepted]);
  // Stamped inside the Titip jual days, where "one found" would take Rp 15.000 off what is owed,
  // but the server judged it after the item was own again.
  expect(await s.pushClerk([counted(0x62, 1, 5, T0 + 35_000)])).toEqual([accepted]);
  expect(await owners()).toMatchObject({ [id(0x61)]: null, [id(0x62)]: null });
  expect(await owedTo(s.a.tenantId, s.a.storeId, SUPPLIER)).toBe(2 * PAYOUT);
});

test('a device cannot say whose goods a movement was', async () => {
  const s = await stores(7808);
  await s.pushOwner([
    supplier(SUPPLIER, 'Cahaya Cell'),
    cable,
    ...consigned(SUPPLIER, PAYOUT, T0 + 10_000),
    ...receivedFrom(SUPPLIER, 0x40, 2, T0 + 20_000),
    counted(0x60, 1, 2, T0 + 30_000),
  ]);
  const forged = await s.pushOwner([
    {
      type: 'inventory.stock_owned',
      entityType: 'inventory_movement_owner',
      entityId: id(0x60),
      timestamp: T0 + 40_000,
      payload: { itemId: CABLE, supplierId: null },
    },
  ]);
  expect(forged).toEqual([rejected(/./)]);
  expect((await owners())[id(0x60)]).toBe(SUPPLIER);
  expect(await owedTo(s.a.tenantId, s.a.storeId, SUPPLIER)).toBe(PAYOUT);
});

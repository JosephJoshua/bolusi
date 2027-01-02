// "Kirim ke kasir" as the server judges a push: a salesperson sends orders from their phone and
// never rings up a sale or takes money; the cashier's sale of one counts for whoever sent it; and
// one sold on two devices offline stands, with an owner told. Real Postgres, production modules.
import { type DB, type ForTenant, type TenantDb } from '@bolusi/db-server';
import { createTestDatabase } from '@bolusi/db-server/testing';
import { formatTicketNumber } from '@bolusi/modules/repair';
import { SALES_CONFLICT_KEY } from '@bolusi/modules/sales';
import { ChainBuilder, makeWorld, type ChainWorld, type OpSpec } from '@bolusi/test-support';
import { sql, type Kysely } from 'kysely';
import { afterEach, beforeEach, expect, inject, test } from 'vitest';

import { resolveDeps, SERVER_MODULES } from '../../../src/deps.js';
import { DEFAULT_ROLES } from '../../../src/identity/permissions.js';
import { serverCryptoPort } from '../../../src/oplog/crypto.js';
import { processPushBatch } from '../../../src/oplog/pipeline.js';
import { buildConflictDetection } from '../../../src/sync/conflict-wiring.js';
import { grantRole, provenIdentity, seedDevice, seedUser, seedWorld } from '../oplog/helpers.js';

let db: Kysely<DB>;
let closeDb: (() => Promise<void>) | undefined;

const forTenant: ForTenant = <T>(tenantId: string, fn: (tdb: TenantDb) => Promise<T>) =>
  db.transaction().execute(async (trx) => {
    await sql`SET LOCAL ROLE bolusi_app`.execute(trx);
    await sql`SELECT set_config('app.tenant_id', ${tenantId}, true)`.execute(trx);
    return fn(trx);
  });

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
const GLASS = id(0x10);
const ORDER = id(0x11);

/** An owner's PC that sells, and a salesperson's phone with the preset role alone. */
async function store(seed: number) {
  const pc: ChainWorld = makeWorld(seed, serverCryptoPort);
  const pcChain = new ChainBuilder(pc, serverCryptoPort, T0);
  await seedWorld(db, pc, { lastSeq: 1, lastHash: pcChain.genesis().hash });
  await grantRole(db, {
    tenantId: pc.tenantId,
    userId: pc.userId,
    roleId: id(1),
    roleName: 'store_owner',
    permissionIds: SERVER_MODULES.flatMap((module) => Object.keys(module.permissions ?? {})),
  });
  const device = async (offset: number, userId?: string) => {
    const own = makeWorld(seed + offset, serverCryptoPort);
    const world: ChainWorld = {
      ...own,
      tenantId: pc.tenantId,
      storeId: pc.storeId,
      userId: userId ?? own.userId,
    };
    if (userId === undefined) await seedUser(db, pc.tenantId, world.userId);
    const chain = new ChainBuilder(world, serverCryptoPort, T0);
    await seedDevice(db, world, { lastSeq: 1, lastHash: chain.genesis().hash });
    return { world, chain };
  };
  const phone = await device(900);
  await grantRole(db, {
    tenantId: pc.tenantId,
    userId: phone.world.userId,
    roleId: id(2),
    roleName: 'sales',
    permissionIds: DEFAULT_ROLES.find((role) => role.key === 'sales')!.permissionIds,
  });
  const laptop = await device(700, pc.userId);

  const own = makeWorld(seed + 500, serverCryptoPort);
  const system: ChainWorld = { ...own, tenantId: pc.tenantId, storeId: pc.storeId };
  await seedUser(db, pc.tenantId, system.userId);
  await seedDevice(db, system, { deviceKind: 'system' });
  await db
    .insertInto('systemDeviceChainState')
    .values({ tenantId: pc.tenantId, deviceId: system.deviceId })
    .execute();
  await db.updateTable('users').set({ isSystem: true }).where('id', '=', system.userId).execute();

  const base = resolveDeps({ forTenant, now: () => T0 + 3_600_000 });
  const deps = {
    forTenant: base.forTenant,
    crypto: base.serverCrypto,
    now: base.now,
    newId: base.newOpLogId,
    registry: base.opRegistry,
    projections: base.projections,
    detectConflicts: buildConflictDetection({
      modules: SERVER_MODULES,
      keyStore: { getSystemSigner: () => (hash) => serverCryptoPort.sign(hash, system.secretKey) },
      crypto: serverCryptoPort,
      now: base.now,
      newId: base.newOpLogId,
    }),
  };
  const from =
    ({ world, chain }: { world: ChainWorld; chain: ChainBuilder }) =>
    async (specs: readonly OpSpec[]) =>
      (
        await processPushBatch(
          deps,
          await provenIdentity(db, world),
          specs.map((spec) => chain.append(spec)),
        )
      ).results;
  const counter = from({ world: pc, chain: pcChain });
  expect(
    await counter([
      {
        type: 'inventory.item_added',
        entityType: 'inventory_item',
        entityId: GLASS,
        storeId: null,
        timestamp: T0,
        payload: {
          name: 'Kaca A15',
          nameAuto: false,
          code: null,
          barcode: null,
          categoryId: null,
          values: {},
          tags: [],
          fits: [],
        },
      },
      {
        type: 'inventory.stock_counted',
        entityType: 'inventory_movement',
        entityId: id(0x12),
        timestamp: T0 + 1,
        payload: { itemId: GLASS, counted: 9, expected: 0, note: null },
      },
      {
        type: 'sales.prices_set',
        entityType: 'sales_prices',
        entityId: GLASS,
        storeId: null,
        timestamp: T0 + 2,
        payload: { prices: [{ categoryId: pc.tenantId, price: 25_000 }] },
      },
    ]),
  ).toMatchObject([{ status: 'accepted' }, { status: 'accepted' }, { status: 'accepted' }]);
  return {
    pc,
    seller: phone.world.userId,
    phoneWorld: phone.world,
    laptopWorld: laptop.world,
    counter,
    phone: from(phone),
    laptop: from(laptop),
  };
}

const LINES = [{ itemId: GLASS, name: 'Kaca A15', qty: 2, unitPrice: 25_000 }];

const sent = (world: ChainWorld, payload: object = {}): OpSpec => ({
  type: 'sales.counter_order_sent',
  entityType: 'sales_counter_order',
  entityId: ORDER,
  timestamp: T0 + 10,
  payload: {
    customerId: null,
    categoryId: world.tenantId,
    lines: LINES,
    pakets: [],
    total: 50_000,
    ...payload,
  },
});

/** Two glasses rung up for cash from the order, as the app records them. */
function sold(world: ChainWorld, n: number, servedBy: string | null, orderId: string | null) {
  const label = `J-${formatTicketNumber(world.deviceId, 1)}`;
  const sale = id(n);
  const document = { kind: 'sales.sale', id: sale, label };
  const timestamp = T0 + 20;
  const specs: OpSpec[] = [
    {
      type: 'sales.sale_recorded',
      entityType: 'sales_sale',
      entityId: sale,
      timestamp,
      payload: {
        saleNumber: label,
        customerId: null,
        categoryId: world.tenantId,
        lines: LINES,
        total: 50_000,
        orderId,
        servedBy,
      },
    },
    {
      type: 'inventory.item_sold',
      entityType: 'inventory_movement',
      entityId: id(n + 1),
      timestamp,
      payload: { itemId: GLASS, qty: 2, sink: { kind: 'sale', id: sale, label } },
    },
    {
      type: 'money.charge_recorded',
      entityType: 'money_entry',
      entityId: id(n + 2),
      timestamp,
      payload: { document, amount: 50_000, account: 'sales_revenue' },
    },
    {
      type: 'money.payment_received',
      entityType: 'money_entry',
      entityId: id(n + 3),
      timestamp,
      payload: { document, account: 'cash', amount: 50_000, reference: null, tendered: 50_000 },
    },
    {
      type: 'sales.sale_settled',
      entityType: 'sales_sale',
      entityId: sale,
      timestamp,
      payload: {},
    },
  ];
  return specs;
}

const allAccepted = (results: readonly { status: string }[]) =>
  expect(results.filter((one) => one.status !== 'accepted')).toEqual([]);

test('the phone sends the order, the counter takes the money, and the sale counts for the sender', async () => {
  const { pc, seller, phoneWorld, phone, counter } = await store(8101);
  allAccepted(await phone([sent(phoneWorld)]));
  allAccepted(
    await counter([
      {
        type: 'sales.counter_order_taken',
        entityType: 'sales_counter_order',
        entityId: ORDER,
        timestamp: T0 + 15,
        payload: { released: false },
      },
      ...sold(pc, 0x20, seller, ORDER),
    ]),
  );
  expect(
    await db.selectFrom('salesSales').select(['soldBy', 'cashierId', 'orderId']).execute(),
  ).toStrictEqual([{ soldBy: seller, cashierId: pc.userId, orderId: ORDER }]);
  expect(await db.selectFrom('salesCounterOrders').select('takenBy').execute()).toStrictEqual([
    { takenBy: pc.userId },
  ]);
});

test('a salesperson never rings up a sale, opens an order as the cashier, or changes a price', async () => {
  const { seller, phoneWorld, phone } = await store(8102);
  const cheap = [{ ...LINES[0]!, unitPrice: 1_000 }];
  for (const specs of [
    sold(phoneWorld, 0x20, seller, null),
    [sent(phoneWorld, { lines: cheap, total: 2_000 })],
  ]) {
    const results = await phone(specs);
    expect(results.map((one) => one.status)).toEqual(specs.map(() => 'rejected'));
  }
  expect(await db.selectFrom('salesSales').select('id').execute()).toEqual([]);
  expect(
    await db.selectFrom('moneyEntries').select('id').where('kind', '=', 'payment').execute(),
  ).toEqual([]);

  allAccepted(await phone([{ ...sent(phoneWorld), timestamp: T0 + 30 }]));
  expect(
    await phone([
      {
        type: 'sales.counter_order_taken',
        entityType: 'sales_counter_order',
        entityId: ORDER,
        timestamp: T0 + 31,
        payload: { released: false },
      },
    ]),
  ).toMatchObject([{ status: 'rejected' }]);
});

test('sold on two devices offline, both stand and an owner is told', async () => {
  const { pc, seller, phoneWorld, laptopWorld, phone, counter, laptop } = await store(8103);
  allAccepted(await phone([sent(phoneWorld)]));
  allAccepted(await counter(sold(pc, 0x20, seller, ORDER)));
  // It last synced before the counter's sale reached the server.
  await db
    .updateTable('devices')
    .set({ lastSyncAt: String(T0 + 5) })
    .where('id', '=', laptopWorld.deviceId)
    .execute();
  allAccepted(await laptop(sold(laptopWorld, 0x30, seller, ORDER)));
  expect(
    await db.selectFrom('conflicts').select(['conflictKey', 'entityId']).execute(),
  ).toContainEqual({ conflictKey: SALES_CONFLICT_KEY.quoteSoldTwice, entityId: id(0x30) });
});

// `purchasing:order_over` (01 §8.2 Rule 2): a delivery that brings a part of an order in above what
// was ordered, by itself or with deliveries already in (two phones receiving the same box offline),
// is accepted and flagged for the owner. Real Postgres, the production modules.
import { type DB, type ForTenant, type TenantDb } from '@bolusi/db-server';
import { createTestDatabase } from '@bolusi/db-server/testing';
import { PURCHASING_CONFLICT_KEY } from '@bolusi/modules/purchasing';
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
async function store(seed: number) {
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
  };
  return {
    pc,
    pushPc: (specs: OpSpec[]) => push(pc, pcChain, specs),
    pushPhone: (specs: OpSpec[]) => push(phone, phoneChain, specs),
  };
}

const SUPPLIER = id(0x10);
const ORDER = id(0x20);
const SCREEN = id(0x30);
const BATTERY = id(0x31);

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

/** Parts, a supplier, and an order placed for 2 screens and 1 battery. */
function ordered(deviceId: string): OpSpec[] {
  const lines = [
    { itemId: SCREEN, name: 'LCD Samsung A14', qty: 2 },
    { itemId: BATTERY, name: 'Baterai Samsung A14', qty: 1 },
  ];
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
        lines,
      },
    },
    {
      type: 'purchasing.order_placed',
      entityType: 'purchasing_order',
      entityId: ORDER,
      timestamp: T0 + 2,
      payload: {},
    },
  ];
}

/** A delivery as the receive command writes it, at one stamp: the receipt, then its stock. */
const received = (
  deviceId: string,
  n: number,
  at: number,
  lines: { itemId: string; qty: number }[],
): OpSpec[] => [
  {
    type: 'purchasing.order_received',
    entityType: 'purchasing_receipt',
    entityId: id(n),
    timestamp: at,
    payload: { orderId: ORDER, note: null, lines },
  },
  ...lines.map((line, i): OpSpec => ({
    type: 'inventory.stock_received',
    entityType: 'inventory_movement',
    entityId: id(0x1000 + n * 8 + i),
    timestamp: at,
    payload: {
      ...line,
      source: {
        kind: 'purchase_receipt',
        id: id(n),
        label: `PO-${formatTicketNumber(deviceId, 1)}`,
      },
    },
  })),
];

async function flagged(): Promise<string[]> {
  const rows = await db
    .selectFrom('conflicts')
    .select(['entityId', 'severity', 'entityType'])
    .where('conflictKey', '=', PURCHASING_CONFLICT_KEY.orderOver)
    .execute();
  expect(rows.every((row) => row.severity === 'significant')).toBe(true);
  expect(rows.every((row) => row.entityType === 'purchasing_receipt')).toBe(true);
  return rows.map((row) => row.entityId).sort();
}

test('a delivery that brings more than was ordered is accepted and flagged', async () => {
  const s = await store(7301);
  await s.pushPc(ordered(s.pc.deviceId));
  await s.pushPc(received(s.pc.deviceId, 0x40, T0 + 1_000, [{ itemId: SCREEN, qty: 3 }]));
  expect(await flagged()).toEqual([id(0x40)]);
});

test('two phones receiving the same box offline: the one that tips it over is flagged', async () => {
  const s = await store(7302);
  await s.pushPc(ordered(s.pc.deviceId));
  await s.pushPc(received(s.pc.deviceId, 0x50, T0 + 1_000, [{ itemId: SCREEN, qty: 2 }]));
  expect(await flagged()).toEqual([]);
  await s.pushPhone(received(s.pc.deviceId, 0x51, T0 + 1_100, [{ itemId: SCREEN, qty: 2 }]));
  expect(await flagged()).toEqual([id(0x51)]);
});

test('deliveries up to the order, or of other parts on an order already over, are not', async () => {
  const s = await store(7303);
  await s.pushPc(ordered(s.pc.deviceId));
  await s.pushPc([
    ...received(s.pc.deviceId, 0x60, T0 + 1_000, [{ itemId: SCREEN, qty: 1 }]),
    ...received(s.pc.deviceId, 0x61, T0 + 2_000, [{ itemId: SCREEN, qty: 1 }]),
  ]);
  expect(await flagged()).toEqual([]);
  await s.pushPc(received(s.pc.deviceId, 0x62, T0 + 3_000, [{ itemId: SCREEN, qty: 1 }]));
  await s.pushPc(received(s.pc.deviceId, 0x63, T0 + 4_000, [{ itemId: BATTERY, qty: 1 }]));
  expect(await flagged()).toEqual([id(0x62)]);
});

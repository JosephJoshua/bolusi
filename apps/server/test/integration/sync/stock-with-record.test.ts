// A delivery, a Kiriman arrival, a cancelled Kiriman and a cancelled return bring parts into stock, and each stands
// only with its stock: the record and every one of its lines' `inventory.stock_received` are one
// unit (core op-units.ts), which the server takes whole or refuses. A modified app that pushes the
// record alone, or misses a line, would otherwise mark an order received, or a transfer arrived or
// cancelled, with the parts never counted in. Real Postgres, the production modules.
import { type DB, type ForTenant, type TenantDb } from '@bolusi/db-server';
import { createTestDatabase } from '@bolusi/db-server/testing';
import { formatTicketNumber } from '@bolusi/modules/repair';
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
import type { OplogPipelineDeps } from '../../../src/oplog/types.js';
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
  `01920000-0000-7000-8000-0000000d${n.toString(16).padStart(4, '0')}`;

const SUPPLIER = id(0x10);
const ORDER = id(0x20);
const SCREEN = id(0x30);
const BATTERY = id(0x31);
const RECEIPT = id(0x50);
const TRANSFER = id(0x60);
const ARRIVAL = id(0x70);
const STORE_B = id(0xb0);

const accepted = expect.objectContaining({ status: 'accepted' });
const rejected = (reason: string) => expect.objectContaining({ status: 'rejected', reason });
/** A part of a refused unit: refused too, by its own rule once the record it names is gone. */
const refusedToo = expect.objectContaining({ status: 'rejected' });

/** Store A's owner PC, and store B of the same business with the owner's phone there. */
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
  const b: ChainWorld = {
    ...makeWorld(seed + 300, serverCryptoPort),
    tenantId: a.tenantId,
    storeId: STORE_B,
    userId: a.userId,
  };
  const bChain = new ChainBuilder(b, serverCryptoPort, T0);
  await seedDevice(db, b, { lastSeq: 1, lastHash: bChain.genesis().hash });
  const base = resolveDeps({ forTenant: forTenantOn(db), now: () => T0 + 3_600_000 });
  const deps: OplogPipelineDeps = {
    forTenant: base.forTenant,
    crypto: base.serverCrypto,
    now: base.now,
    newId: base.newOpLogId,
    registry: base.opRegistry,
    projections: base.projections,
  };
  const push = async (world: ChainWorld, chain: ChainBuilder, specs: OpSpec[]) => {
    const ops = specs.map((spec) => chain.append(spec));
    return (await processPushBatch(deps, await provenIdentity(db, world), ops)).results;
  };
  return {
    a,
    pushA: (specs: OpSpec[]) => push(a, aChain, specs),
    pushB: (specs: OpSpec[]) => push(b, bChain, specs),
  };
}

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

async function onHand(storeId: string, itemId: string): Promise<number> {
  const row = await db
    .selectFrom('inventoryMovements')
    .select((eb) => eb.fn.sum<string>('qty').as('qty'))
    .where('storeId', '=', storeId)
    .where('itemId', '=', itemId)
    .executeTakeFirstOrThrow();
  return Number(row.qty ?? 0);
}

// ── a delivery ─────────────────────────────────────────────────────────────────────────────────

/** Two parts, a supplier, and an order for 3 screens and 2 batteries placed. */
function ordered(deviceId: string): OpSpec[] {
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
  ];
}

/**
 * The delivery as the receive command writes it, all at one stamp: the receipt, then each part
 * into stock with its typed price right after it.
 */
function delivery(deviceId: string, at: number): OpSpec[] {
  const label = `PO-${formatTicketNumber(deviceId, 1)}`;
  const stock = (n: number, itemId: string, qty: number, unitCost: number): OpSpec[] => [
    {
      type: 'inventory.stock_received',
      entityType: 'inventory_movement',
      entityId: id(n),
      timestamp: at,
      payload: { itemId, qty, source: { kind: 'purchase_receipt', id: RECEIPT, label } },
    },
    {
      type: 'inventory.stock_costed',
      entityType: 'inventory_cost',
      entityId: id(n),
      timestamp: at,
      payload: { itemId, unitCost },
    },
  ];
  return [
    {
      type: 'purchasing.order_received',
      entityType: 'purchasing_receipt',
      entityId: RECEIPT,
      timestamp: at,
      payload: {
        orderId: ORDER,
        note: null,
        lines: [
          { itemId: SCREEN, qty: 3 },
          { itemId: BATTERY, qty: 2 },
        ],
      },
    },
    ...stock(0x51, SCREEN, 3, 180_000),
    ...stock(0x52, BATTERY, 2, 60_000),
  ];
}

async function receiptStands(): Promise<boolean> {
  const row = await db
    .selectFrom('purchasingReceipts')
    .select('id')
    .where('id', '=', RECEIPT)
    .executeTakeFirst();
  return row !== undefined;
}

test('a delivery pushed without its stock is refused, and the order still waits for it', async () => {
  const s = await stores(7701);
  await s.pushA(ordered(s.a.deviceId));
  const [record] = delivery(s.a.deviceId, T0 + 10);
  expect(await s.pushA([record!])).toEqual([rejected(UNIT_INCOMPLETE_REASON)]);
  expect(await receiptStands()).toBe(false);
  const order = await db
    .selectFrom('purchasingOrders')
    .select('status')
    .where('id', '=', ORDER)
    .executeTakeFirstOrThrow();
  expect(order.status).toBe('ordered');
});

test('a delivery missing one of its lines in stock is refused whole', async () => {
  const s = await stores(7702);
  await s.pushA(ordered(s.a.deviceId));
  // The receipt lists screens and batteries; only the screens come into stock.
  const answers = await s.pushA(delivery(s.a.deviceId, T0 + 10).slice(0, 3));
  const why = `${UNIT_REFUSED_REASON}: inventory.refusal.notInStock`;
  expect(answers).toEqual([rejected(why), refusedToo, refusedToo]);
  expect(await receiptStands()).toBe(false);
  expect(await onHand(s.a.storeId, SCREEN)).toBe(0);
});

test('a whole delivery, its prices between its parts, is accepted', async () => {
  const s = await stores(7703);
  await s.pushA(ordered(s.a.deviceId));
  expect(await s.pushA(delivery(s.a.deviceId, T0 + 10))).toEqual(Array(5).fill(accepted));
  expect(await receiptStands()).toBe(true);
  expect([await onHand(s.a.storeId, SCREEN), await onHand(s.a.storeId, BATTERY)]).toEqual([3, 2]);
  expect(await db.selectFrom('inventoryCosts').select('movementId').execute()).toHaveLength(2);
});

// ── a return ───────────────────────────────────────────────────────────────────────────────────

const RETURN = id(0x80);
const CANCEL = id(0x90);

/** The delivery sent back whole to its supplier, then cancelled as recorded by mistake. */
function returned(deviceId: string, at: number): { sent: OpSpec[]; cancelled: OpSpec[] } {
  const label = `RT-${formatTicketNumber(deviceId, 1)}`;
  const lines = [
    { itemId: SCREEN, qty: 3 },
    { itemId: BATTERY, qty: 2 },
  ];
  return {
    sent: [
      {
        type: 'purchasing.return_sent',
        entityType: 'purchasing_return',
        entityId: RETURN,
        timestamp: at,
        payload: {
          returnNumber: label,
          supplierId: SUPPLIER,
          orderId: ORDER,
          reason: 'Layar bergaris',
          lines: lines.map((line) => ({ ...line, name: 'Uji', place: 'stock' })),
        },
      },
      ...lines.map((line, n): OpSpec => ({
        type: 'inventory.stock_returned',
        entityType: 'inventory_movement',
        entityId: id(0x81 + n),
        timestamp: at,
        payload: { ...line, place: 'stock', sink: { kind: 'supplier_return', id: RETURN, label } },
      })),
    ],
    cancelled: [
      {
        type: 'purchasing.return_settled',
        entityType: 'purchasing_return_settlement',
        entityId: CANCEL,
        timestamp: at + 10,
        schemaVersion: 3,
        payload: { returnId: RETURN, outcome: 'cancelled', note: 'Salah supplier', lines },
      },
      ...lines.map((line, n): OpSpec => ({
        type: 'inventory.stock_received',
        entityType: 'inventory_movement',
        entityId: id(0x91 + n),
        timestamp: at + 10,
        payload: { ...line, source: { kind: 'return_cancelled', id: CANCEL, label } },
      })),
    ],
  };
}

test('a return is cancelled only with every one of its parts back in stock', async () => {
  const s = await stores(7704);
  await s.pushA(ordered(s.a.deviceId));
  await s.pushA(delivery(s.a.deviceId, T0 + 10));
  const { sent: out, cancelled } = returned(s.a.deviceId, T0 + 20);
  expect(await s.pushA(out)).toEqual(Array(3).fill(accepted));
  const left = async () => [
    await onHand(s.a.storeId, SCREEN),
    await onHand(s.a.storeId, BATTERY),
    (await db.selectFrom('purchasingReturnSettlements').select('id').execute()).length,
  ];
  expect(await s.pushA(cancelled.slice(0, 1))).toEqual([rejected(UNIT_INCOMPLETE_REASON)]);
  expect(await s.pushA(cancelled.slice(0, 2))).toEqual([
    rejected(`${UNIT_REFUSED_REASON}: inventory.refusal.notInStock`),
    refusedToo,
  ]);
  expect(await left()).toEqual([0, 0, 0]);
  expect(await s.pushA(cancelled)).toEqual(Array(3).fill(accepted));
  expect(await left()).toEqual([3, 2, 1]);
});

// ── a Kiriman ──────────────────────────────────────────────────────────────────────────────────

const transferNumber = (deviceId: string) => `TR-${formatTicketNumber(deviceId, 1)}`;

/** Store A counts 10 screens and 4 batteries, then sends 4 screens and 2 batteries to store B. */
function sent(deviceId: string): OpSpec[] {
  const number = transferNumber(deviceId);
  const count = (n: number, itemId: string, counted: number): OpSpec => ({
    type: 'inventory.stock_counted',
    entityType: 'inventory_movement',
    entityId: id(n),
    timestamp: T0 + 1,
    payload: { itemId, counted, expected: 0, note: null },
  });
  const leaves = (n: number, itemId: string, qty: number): OpSpec => ({
    type: 'inventory.stock_sent',
    entityType: 'inventory_movement',
    entityId: id(n),
    timestamp: T0 + 3,
    payload: {
      itemId,
      qty,
      sink: { kind: 'transfer', id: TRANSFER, label: number, toStoreId: STORE_B },
    },
  });
  return [
    part(SCREEN, 'LCD Samsung A14'),
    part(BATTERY, 'Baterai Samsung A14'),
    count(0x40, SCREEN, 10),
    count(0x41, BATTERY, 4),
    {
      type: 'inventory.transfer_sent',
      entityType: 'inventory_transfer',
      entityId: TRANSFER,
      timestamp: T0 + 3,
      payload: {
        transferNumber: number,
        toStoreId: STORE_B,
        note: null,
        lines: [
          { itemId: SCREEN, name: 'LCD Samsung A14', qty: 4 },
          { itemId: BATTERY, name: 'Baterai Samsung A14', qty: 2 },
        ],
      },
    },
    leaves(0x61, SCREEN, 4),
    leaves(0x62, BATTERY, 2),
  ];
}

function arrival(deviceId: string, at: number): OpSpec[] {
  const comes = (n: number, itemId: string, qty: number): OpSpec => ({
    type: 'inventory.stock_received',
    entityType: 'inventory_movement',
    entityId: id(n),
    timestamp: at,
    payload: {
      itemId,
      qty,
      source: { kind: 'transfer_arrival', id: ARRIVAL, label: transferNumber(deviceId) },
    },
  });
  return [
    {
      type: 'inventory.transfer_received',
      entityType: 'inventory_transfer_arrival',
      entityId: ARRIVAL,
      timestamp: at,
      payload: {
        transferId: TRANSFER,
        fromStoreId: '',
        note: null,
        lines: [
          { itemId: SCREEN, qty: 4 },
          { itemId: BATTERY, qty: 2 },
        ],
      },
    },
    comes(0x71, SCREEN, 4),
    comes(0x72, BATTERY, 2),
  ];
}

function cancel(deviceId: string, at: number): OpSpec[] {
  const back = (n: number, itemId: string, qty: number): OpSpec => ({
    type: 'inventory.stock_received',
    entityType: 'inventory_movement',
    entityId: id(n),
    timestamp: at,
    payload: {
      itemId,
      qty,
      source: { kind: 'transfer_cancel', id: TRANSFER, label: transferNumber(deviceId) },
    },
  });
  return [
    {
      type: 'inventory.transfer_cancelled',
      entityType: 'inventory_transfer',
      entityId: TRANSFER,
      timestamp: at,
      payload: { toStoreId: STORE_B, reason: null },
    },
    back(0x81, SCREEN, 4),
    back(0x82, BATTERY, 2),
  ];
}

async function arrived(): Promise<number> {
  return (
    await db
      .selectFrom('inventoryTransferArrivals')
      .select('id')
      .where('id', '=', ARRIVAL)
      .execute()
  ).length;
}

async function cancelledAt(): Promise<number | null> {
  const row = await db
    .selectFrom('inventoryTransfers')
    .select('cancelledAt')
    .where('id', '=', TRANSFER)
    .executeTakeFirstOrThrow();
  return row.cancelledAt === null ? null : Number(row.cancelledAt);
}

test('a Kiriman arrival pushed without its stock, or missing a line, is refused', async () => {
  const s = await stores(7711);
  expect(await s.pushA(sent(s.a.deviceId))).toEqual(Array(7).fill(accepted));
  const specs = arrival(s.a.deviceId, T0 + 10);
  (specs[0]!.payload as { fromStoreId: string }).fromStoreId = s.a.storeId;

  expect(await s.pushB(specs.slice(0, 1))).toEqual([rejected(UNIT_INCOMPLETE_REASON)]);
  expect(await arrived()).toBe(0);

  const why = `${UNIT_REFUSED_REASON}: inventory.refusal.notInStock`;
  expect(await s.pushB(specs.slice(0, 2))).toEqual([rejected(why), refusedToo]);
  expect(await arrived()).toBe(0);
  expect(await onHand(STORE_B, SCREEN)).toBe(0);

  expect(await s.pushB(specs)).toEqual([accepted, accepted, accepted]);
  expect(await arrived()).toBe(1);
  expect([await onHand(STORE_B, SCREEN), await onHand(STORE_B, BATTERY)]).toEqual([4, 2]);
});

test('a Kiriman cancel pushed without everything coming back is refused', async () => {
  const s = await stores(7712);
  await s.pushA(sent(s.a.deviceId));
  expect(await onHand(s.a.storeId, SCREEN)).toBe(6);
  const specs = cancel(s.a.deviceId, T0 + 10);

  expect(await s.pushA(specs.slice(0, 1))).toEqual([rejected(UNIT_INCOMPLETE_REASON)]);
  expect(await cancelledAt()).toBeNull();

  const why = `${UNIT_REFUSED_REASON}: inventory.refusal.notInStock`;
  expect(await s.pushA(specs.slice(0, 2))).toEqual([rejected(why), refusedToo]);
  expect(await cancelledAt()).toBeNull();
  expect(await onHand(s.a.storeId, SCREEN)).toBe(6);

  expect(await s.pushA(specs)).toEqual([accepted, accepted, accepted]);
  expect(await cancelledAt()).not.toBeNull();
  expect([await onHand(s.a.storeId, SCREEN), await onHand(s.a.storeId, BATTERY)]).toEqual([10, 4]);
});

// Voiding a received delivery (owner decision 2026-12-08), as the server judges a push: an owner's
// stock reversal and the void after it are accepted together; a void is refused for someone without
// "Batalkan penerimaan barang", once the parts moved on (reversing would leave stock below zero),
// without a reason, and without its reversal, so a delivery never ends voided with its parts still
// in stock. Real Postgres, the production modules.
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
  `01920000-0000-7000-8000-0000000e${n.toString(16).padStart(4, '0')}`;

const SUPPLIER = id(0x10);
const ORDER = id(0x20);
const SCREEN = id(0x30);
const RECEIPT = id(0x50);

/** The owner's PC, and a manager's phone in the same store without the void permission. */
async function store(seed: number) {
  const pc = makeWorld(seed, serverCryptoPort);
  const pcChain = new ChainBuilder(pc, serverCryptoPort, T0);
  await seedWorld(db, pc, { lastSeq: 1, lastHash: pcChain.genesis().hash });
  const all = SERVER_MODULES.flatMap((module) => Object.keys(module.permissions ?? {}));
  await grantRole(db, {
    tenantId: pc.tenantId,
    userId: pc.userId,
    roleId: id(1),
    roleName: 'store_owner',
    permissionIds: all,
  });
  const manager: ChainWorld = {
    ...makeWorld(seed + 100, serverCryptoPort),
    tenantId: pc.tenantId,
    storeId: pc.storeId,
  };
  await seedUser(db, pc.tenantId, manager.userId);
  await grantRole(db, {
    tenantId: pc.tenantId,
    userId: manager.userId,
    roleId: id(2),
    roleName: 'manager',
    permissionIds: all.filter((permission) => permission !== 'inventory.void_receipt'),
  });
  const managerChain = new ChainBuilder(manager, serverCryptoPort, T0);
  await seedDevice(db, manager, { lastSeq: 1, lastHash: managerChain.genesis().hash });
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
    pc,
    pushPc: (specs: OpSpec[]) => push(pc, pcChain, specs),
    pushManager: (specs: OpSpec[]) => push(manager, managerChain, specs),
  };
}

const accepted = expect.objectContaining({ status: 'accepted' });

/** A part, a supplier, an order for 3 screens placed, and 2 of them received. */
function receivedTwo(deviceId: string): OpSpec[] {
  const label = `PO-${formatTicketNumber(deviceId, 1)}`;
  return [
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
        categoryId: null,
        values: {},
        tags: [],
        fits: [],
      },
    },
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
        orderNumber: label,
        supplierId: SUPPLIER,
        note: null,
        lines: [{ itemId: SCREEN, name: 'LCD Samsung A14', qty: 3 }],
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
      type: 'purchasing.order_received',
      entityType: 'purchasing_receipt',
      entityId: RECEIPT,
      timestamp: T0 + 3,
      payload: { orderId: ORDER, note: null, lines: [{ itemId: SCREEN, qty: 2 }] },
    },
    {
      type: 'inventory.stock_received',
      entityType: 'inventory_movement',
      entityId: id(0x51),
      timestamp: T0 + 3,
      payload: {
        itemId: SCREEN,
        qty: 2,
        source: { kind: 'purchase_receipt', id: RECEIPT, label },
      },
    },
  ];
}

/** A delivery's void as a device sends it: its stock taken back out first, then the void itself. */
function voided(deviceId: string, at: number, reason: string | null = 'Salah pesanan'): OpSpec[] {
  return [
    {
      type: 'inventory.receipt_reversed',
      entityType: 'inventory_movement',
      entityId: id(0x52),
      timestamp: at,
      payload: {
        itemId: SCREEN,
        qty: 2,
        source: {
          kind: 'purchase_receipt',
          id: RECEIPT,
          label: `PO-${formatTicketNumber(deviceId, 1)}`,
        },
      },
    },
    {
      type: 'purchasing.receipt_voided',
      entityType: 'purchasing_receipt',
      entityId: RECEIPT,
      timestamp: at,
      payload: { reason },
    },
  ];
}

async function voidedBy(): Promise<string | null> {
  const receipt = await db
    .selectFrom('purchasingReceipts')
    .select('voidedBy')
    .where('id', '=', RECEIPT)
    .executeTakeFirstOrThrow();
  return receipt.voidedBy;
}

async function onHand(): Promise<number> {
  const row = await db
    .selectFrom('inventoryMovements')
    .select((eb) => eb.fn.sum<string>('qty').as('qty'))
    .where('itemId', '=', SCREEN)
    .executeTakeFirstOrThrow();
  return Number(row.qty);
}

test("an owner's void and its stock reversal are accepted; the delivery stays, marked", async () => {
  const s = await store(7601);
  expect(await s.pushPc(receivedTwo(s.pc.deviceId))).toEqual(Array(6).fill(accepted));
  expect(await onHand()).toBe(2);
  expect(await s.pushPc(voided(s.pc.deviceId, T0 + 10))).toEqual([accepted, accepted]);
  expect(await onHand()).toBe(0);
  const receipt = await db
    .selectFrom('purchasingReceipts')
    .select(['voidedBy', 'voidReason'])
    .where('id', '=', RECEIPT)
    .executeTakeFirstOrThrow();
  expect(receipt).toEqual({ voidedBy: s.pc.userId, voidReason: 'Salah pesanan' });
});

test('refused for someone without the permission, and once the parts moved on', async () => {
  const s = await store(7602);
  await s.pushPc(receivedTwo(s.pc.deviceId));
  const [denied] = await s.pushManager(voided(s.pc.deviceId, T0 + 10).slice(0, 1));
  expect(denied).toMatchObject({ status: 'rejected', code: 'PERMISSION_DENIED' });

  // One of the two counted away: taking both back out would leave stock below zero.
  expect(
    await s.pushPc([
      {
        type: 'inventory.stock_counted',
        entityType: 'inventory_movement',
        entityId: id(0x60),
        timestamp: T0 + 20,
        payload: { itemId: SCREEN, counted: 1, expected: 2, note: 'Pecah' },
      },
    ]),
  ).toEqual([accepted]);
  const [refused] = await s.pushPc(voided(s.pc.deviceId, T0 + 30).slice(0, 1));
  expect(refused).toMatchObject({
    status: 'rejected',
    reason: 'inventory.refusal.stockMovedOn',
  });
  expect(await onHand()).toBe(1);
});

test('a void sent without its stock reversal, or without a reason, is refused and changes nothing', async () => {
  const s = await store(7603);
  await s.pushPc(receivedTwo(s.pc.deviceId));
  const [alone] = await s.pushPc(voided(s.pc.deviceId, T0 + 10).slice(1));
  expect(alone).toMatchObject({ status: 'rejected', reason: 'inventory.refusal.notReversed' });
  expect(await voidedBy()).toBeNull();
  expect(await onHand()).toBe(2);

  const [blank] = await s.pushPc(voided(s.pc.deviceId, T0 + 20, null).slice(1));
  expect(blank).toMatchObject({ status: 'rejected', reason: 'inventory.refusal.reasonRequired' });
  expect(await voidedBy()).toBeNull();

  // With its reversal before it, the same void stands.
  expect(await s.pushPc(voided(s.pc.deviceId, T0 + 30))).toEqual([accepted, accepted]);
  expect(await voidedBy()).toBe(s.pc.userId);
  expect(await onHand()).toBe(0);
});

test('a stock reversal sent without its void, or with a void that is refused, keeps the stock', async () => {
  const s = await store(7605);
  await s.pushPc(receivedTwo(s.pc.deviceId));
  const [alone] = await s.pushPc(voided(s.pc.deviceId, T0 + 10).slice(0, 1));
  expect(alone).toMatchObject({ status: 'rejected', reason: UNIT_INCOMPLETE_REASON });
  expect(await onHand()).toBe(2);

  // The void with no reason is refused, so the reversal it closes is refused with it.
  const answers = await s.pushPc(voided(s.pc.deviceId, T0 + 20, null));
  expect(answers).toEqual([
    expect.objectContaining({
      status: 'rejected',
      reason: `${UNIT_REFUSED_REASON}: inventory.refusal.reasonRequired`,
    }),
    expect.objectContaining({ status: 'rejected', reason: 'inventory.refusal.reasonRequired' }),
  ]);
  expect(await onHand()).toBe(2);
  expect(await voidedBy()).toBeNull();

  // Sent whole, it stands.
  expect(await s.pushPc(voided(s.pc.deviceId, T0 + 30))).toEqual([accepted, accepted]);
  expect(await onHand()).toBe(0);
});

test("a voided delivery's price does not block the opening cost", async () => {
  const s = await store(7604);
  await s.pushPc(receivedTwo(s.pc.deviceId));
  const priced: OpSpec = {
    type: 'inventory.stock_costed',
    entityType: 'inventory_cost',
    entityId: id(0x51),
    timestamp: T0 + 4,
    payload: { itemId: SCREEN, unitCost: 100_000 },
  };
  const count: OpSpec = {
    type: 'inventory.stock_counted',
    entityType: 'inventory_movement',
    entityId: id(0x61),
    timestamp: T0 + 20,
    payload: { itemId: SCREEN, counted: 3, expected: 2, note: null },
  };
  const opening = (at: number): OpSpec => ({
    type: 'inventory.opening_cost_set',
    entityType: 'inventory_cost',
    entityId: id(0x61),
    timestamp: at,
    payload: { itemId: SCREEN, unitCost: 80_000 },
  });
  expect(await s.pushPc([priced, count])).toEqual([accepted, accepted]);
  const [taken] = await s.pushPc([opening(T0 + 21)]);
  expect(taken).toMatchObject({ status: 'rejected', reason: 'inventory.refusal.openingCostTaken' });

  // Counted to 3, the delivery's 2 taken back out, and the price it had no longer stands.
  expect(await s.pushPc(voided(s.pc.deviceId, T0 + 30))).toEqual([accepted, accepted]);
  expect(await s.pushPc([opening(T0 + 31)])).toEqual([accepted]);
});

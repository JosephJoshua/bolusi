// Batalkan penjualan and Retur barang as the server judges a push: a cancel stands only with every
// piece the sale sold back in stock and its charge all off, a return only with its pieces back where
// it says (Rusak when damaged) and its share off. A modified app that sends a cancel alone, a cancel
// with its charge still on or only some pieces back, pieces back with no return, or a return's
// piece put in stock when it said damaged, has the whole of it refused. Real Postgres, the
// production modules.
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
import { grantRole, provenIdentity, seedWorld } from '../oplog/helpers.js';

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

/** The owner's PC, with every permission. */
async function store(seed: number) {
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
  const base = resolveDeps({ forTenant: forTenantOn(db), now: () => T0 + 3_600_000 });
  const deps: OplogPipelineDeps = {
    forTenant: base.forTenant,
    crypto: base.serverCrypto,
    now: base.now,
    newId: base.newOpLogId,
    registry: base.opRegistry,
    projections: base.projections,
  };
  return {
    pc,
    push: async (specs: OpSpec[]) =>
      (
        await processPushBatch(
          deps,
          await provenIdentity(db, pc),
          specs.map((spec) => chain.append(spec)),
        )
      ).results,
  };
}

const accepted = expect.objectContaining({ status: 'accepted' });

/** Three screens on the shelf at Rp 400.000, and two sold for cash. */
function soldTwo(world: ChainWorld): OpSpec[] {
  const label = `J-${formatTicketNumber(world.deviceId, 1)}`;
  const document = { kind: 'sales.sale', id: SALE, label };
  const at = T0 + 10;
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
    entityType: 'inventory_movement',
    entityId: id(0x42),
    timestamp: at,
    payload: {
      itemId: SCREEN,
      qty: 1,
      sink: { kind: 'sale', id: SALE, label },
      ...(damaged && putIn === 'same' ? { damaged: true } : {}),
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

test('the cancel, its charge off and its pieces back are accepted together', async () => {
  const s = await store(7701);
  expect(await s.push(soldTwo(s.pc))).toEqual(Array(8).fill(accepted));
  expect(await onHand()).toBe(1);
  expect(await s.push(cancelled(s.pc))).toEqual([accepted, accepted, accepted]);
  expect(await onHand()).toBe(3);
  expect(await cancelledAt()).not.toBeNull();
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

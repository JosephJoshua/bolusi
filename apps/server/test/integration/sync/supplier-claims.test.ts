// Supplier warranty claims on the server (product-scope.md, agreed 2026-12-16), whatever a device
// checked: a move into Rusak says why it broke, only an owner changes that, and a return is sent
// and its travel noted only by someone who buys or returns parts. Real Postgres, production modules.
import { type DB, type ForTenant, type TenantDb } from '@bolusi/db-server';
import { createTestDatabase } from '@bolusi/db-server/testing';
import { formatTicketNumber } from '@bolusi/modules/repair';
import { ChainBuilder, makeWorld, type ChainWorld, type OpSpec } from '@bolusi/test-support';
import { sql, type Kysely } from 'kysely';
import { afterEach, beforeEach, expect, inject, test } from 'vitest';

import { resolveDeps, SERVER_MODULES } from '../../../src/deps.js';
import { serverCryptoPort } from '../../../src/oplog/crypto.js';
import { processPushBatch } from '../../../src/oplog/pipeline.js';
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

const PART = id(0x100);
const SUPPLIER = id(0x101);
const BROKEN = id(0x110);
const RETURN = id(0x120);

const accepted = expect.objectContaining({ status: 'accepted' });
const rejected = (reason?: string) =>
  expect.objectContaining({ status: 'rejected', ...(reason === undefined ? {} : { reason }) });

type Person = { world: ChainWorld; chain: ChainBuilder };

/** One store: its owner, and three people who each read stock and hold one more permission. */
async function store(seed: number) {
  const ownerWorld = makeWorld(seed, serverCryptoPort);
  const owner: Person = {
    world: ownerWorld,
    chain: new ChainBuilder(ownerWorld, serverCryptoPort, T0),
  };
  await seedWorld(db, ownerWorld, { lastSeq: 1, lastHash: owner.chain.genesis().hash });
  await grantRole(db, {
    tenantId: ownerWorld.tenantId,
    userId: ownerWorld.userId,
    roleId: id(1),
    roleName: 'store_owner',
    permissionIds: SERVER_MODULES.flatMap((module) => Object.keys(module.permissions ?? {})),
  });
  const person = async (n: number, roleName: string, permissionIds: string[]): Promise<Person> => {
    const made = makeWorld(seed + n * 100, serverCryptoPort);
    const world: ChainWorld = {
      ...made,
      tenantId: ownerWorld.tenantId,
      storeId: ownerWorld.storeId,
    };
    const chain = new ChainBuilder(world, serverCryptoPort, T0 + n * 60_000);
    await seedUser(db, world.tenantId, world.userId);
    await grantRole(db, {
      tenantId: world.tenantId,
      userId: world.userId,
      roleId: id(1 + n),
      roleName,
      permissionIds: ['inventory.read', ...permissionIds],
    });
    await seedDevice(db, world, { lastSeq: 1, lastHash: chain.genesis().hash });
    await db
      .updateTable('devices')
      .set({ personalUserId: world.userId })
      .where('id', '=', world.deviceId)
      .execute();
    return { world, chain };
  };
  const buyer = await person(1, 'buyer', ['purchasing.buy']);
  const returner = await person(2, 'returner', ['inventory.return_parts']);
  // Counts stock and sets damaged parts aside, but neither buys nor returns.
  const counter = await person(3, 'counter', ['inventory.count', 'inventory.receive']);

  const base = resolveDeps({ forTenant: forTenantOn(db), now: () => T0 + 3_600_000 });
  const deps: OplogPipelineDeps = {
    forTenant: base.forTenant,
    crypto: base.serverCrypto,
    now: base.now,
    newId: base.newOpLogId,
    registry: base.opRegistry,
    projections: base.projections,
  };
  const send = async ({ world, chain }: Person, specs: OpSpec[]) => {
    const ops = specs.map((spec) => chain.append(spec));
    return (await processPushBatch(deps, await provenIdentity(db, world), ops)).results;
  };

  // A supplier, a part with 5 on the shelf, and 2 of them set aside as broken in the store.
  expect(
    await send(owner, [
      {
        type: 'purchasing.supplier_added',
        entityType: 'purchasing_supplier',
        entityId: SUPPLIER,
        storeId: null,
        payload: { name: 'Sumber Jaya', phone: null, note: null },
      },
      {
        type: 'inventory.item_added',
        entityType: 'inventory_item',
        entityId: PART,
        storeId: null,
        payload: {
          name: 'LCD Samsung Galaxy A14',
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
        entityId: id(0x102),
        payload: { itemId: PART, counted: 5, expected: 0, note: null },
      },
      damaged(BROKEN, { qty: 2, cause: 'store' }),
    ]),
  ).toEqual([accepted, accepted, accepted, accepted]);
  return { owner, buyer, returner, counter, send };
}

function damaged(entityId: string, payload: Record<string, unknown>): OpSpec {
  return {
    type: 'inventory.stock_damaged',
    entityType: 'inventory_movement',
    entityId,
    schemaVersion: 2,
    payload: { itemId: PART, note: 'Layar bergaris', ...payload },
  };
}

const causeOf = async (movementId: string) =>
  (
    await db
      .selectFrom('inventoryMovements')
      .select('rusakCause')
      .where('id', '=', movementId)
      .executeTakeFirst()
  )?.rusakCause;

/** The return of `qty` broken pieces and the parts leaving Rusak for it, as one command signs them. */
function returnOf(person: Person, n: number, qty: number): OpSpec[] {
  const returnNumber = `RT-${formatTicketNumber(person.world.deviceId, 1)}`;
  return [
    {
      type: 'purchasing.return_sent',
      entityType: 'purchasing_return',
      entityId: id(n),
      payload: {
        returnNumber,
        supplierId: SUPPLIER,
        orderId: null,
        reason: 'Klaim garansi',
        lines: [{ itemId: PART, name: 'LCD Samsung Galaxy A14', qty, place: 'rusak' }],
      },
    },
    {
      type: 'inventory.stock_returned',
      entityType: 'inventory_movement',
      entityId: id(n + 1),
      payload: {
        itemId: PART,
        qty,
        place: 'rusak',
        sink: { kind: 'supplier_return', id: id(n), label: returnNumber },
      },
    },
  ];
}

const tracked = (resi: string): OpSpec => ({
  type: 'purchasing.return_tracked',
  entityType: 'purchasing_return_tracking',
  entityId: RETURN,
  payload: { courier: 'JNE', resi, photo: null },
});

test('a move into Rusak says why it broke, and only an owner changes it', async () => {
  const { owner, counter, buyer, send } = await store(8101);
  expect(await causeOf(BROKEN)).toBe('store');
  // The current form of the change without a cause, or with one nobody agreed.
  expect(await send(counter, [damaged(id(0x111), { qty: 1 })])).toEqual([rejected()]);
  expect(await send(counter, [damaged(id(0x112), { qty: 1, cause: 'customer' })])).toEqual([
    rejected(),
  ]);
  expect(await send(counter, [damaged(id(0x113), { qty: 1, cause: 'supplier' })])).toEqual([
    accepted,
  ]);
  expect(await causeOf(id(0x113))).toBe('supplier');

  const change = (cause: string, entityId = BROKEN): OpSpec => ({
    type: 'inventory.rusak_cause_changed',
    entityType: 'inventory_movement',
    entityId,
    payload: { cause },
  });
  // Calling one's own breakage the supplier's fault is the owner's word alone.
  for (const person of [counter, buyer]) {
    expect(await send(person, [change('supplier')])).toEqual([rejected()]);
  }
  expect(await causeOf(BROKEN)).toBe('store');
  expect(await send(owner, [change('supplier')])).toEqual([accepted]);
  expect(await causeOf(BROKEN)).toBe('supplier');
  // The count that brought the stock in is no move into Rusak.
  expect(await send(owner, [change('supplier', id(0x102))])).toEqual([
    rejected('inventory.refusal.notIntoRusak'),
  ]);
});

test('a return is sent, and its travel noted, only by who buys or returns parts', async () => {
  const { counter, buyer, returner, send } = await store(8102);
  // Rusak on hand: what its movements add up to.
  const rusak = async () =>
    (
      await db
        .selectFrom('inventoryMovements')
        .select(['qty'])
        .where('itemId', '=', PART)
        .where('place', '=', 'rusak')
        .execute()
    ).reduce((sum, row) => sum + Number(row.qty), 0);
  const notAllowed = rejected('purchasing.refusal.returnSendNotAllowed');
  expect(await send(counter, returnOf(counter, 0x130, 1))).toEqual([notAllowed, rejected()]);
  expect(await rusak()).toBe(2);

  // Whoever buys sends it, with no returns permission of their own.
  expect(await send(buyer, returnOf(buyer, 0x120, 1))).toEqual([accepted, accepted]);
  expect(await rusak()).toBe(1);
  expect(await send(returner, returnOf(returner, 0x140, 1))).toEqual([accepted, accepted]);
  expect(await rusak()).toBe(0);

  expect(await send(counter, [tracked('JP000')])).toEqual([notAllowed]);
  expect(await send(returner, [tracked('JP123')])).toEqual([accepted]);
  expect(
    await db
      .selectFrom('purchasingReturnTracking')
      .select(['courier', 'resi'])
      .where('returnId', '=', RETURN)
      .execute(),
  ).toEqual([{ courier: 'JNE', resi: 'JP123' }]);
});

/** A store cost in Kas by `person`; `shippingOfReturn` names the return whose shipping it paid. */
function cost(
  person: Person,
  n: number,
  shippingOfReturn: string | null,
  over: Partial<OpSpec> = {},
): OpSpec {
  return {
    type: 'money.cash_moved',
    entityType: 'money_entry',
    entityId: id(n),
    schemaVersion: 4,
    payload: {
      kind: 'expense',
      amount: 25_000,
      reason: 'Ongkir retur',
      account: null,
      category: null,
      receipt: {
        mediaId: id(0x500 + n),
        sha256: n.toString(16).padStart(64, 'e'),
        mime: 'image/jpeg',
        type: 'image',
        sizeBytes: 40_000,
        capturedAt: T0,
        location: null,
        userId: person.world.userId,
        deviceId: person.world.deviceId,
      },
      shippingOfReturn,
    },
    ...over,
  };
}

/** The return's record that the Kas cost `n` paid its shipping. */
const shippingPaid = (n: number, returnId: string, over: Partial<OpSpec> = {}): OpSpec => ({
  type: 'purchasing.return_shipping_paid',
  entityType: 'purchasing_return_shipping',
  entityId: id(n),
  payload: { returnId, amount: 25_000, drawer: 'cash' },
  ...over,
});

/** A cost and the shipping record it pays, signed by one command (one stamp). */
const paidShipping = (person: Person, n: number, returnId: string, at: number): OpSpec[] => [
  cost(person, n, returnId, { timestamp: at }),
  shippingPaid(n, returnId, { timestamp: at }),
];

const kasIds = async () =>
  (await db.selectFrom('moneyEntries').select('id').orderBy('id').execute()).map((row) => row.id);
const shippingIds = async () =>
  (await db.selectFrom('purchasingReturnShipping').select('id').orderBy('id').execute()).map(
    (row) => row.id,
  );

test('a return’s shipping and its store cost in Kas are accepted or refused together', async () => {
  const { owner, buyer, send } = await store(8103);
  expect(await send(buyer, returnOf(buyer, 0x120, 1))).toEqual([accepted, accepted]);
  const at = T0 + 600_000;

  // The record alone: no money left a drawer for it.
  expect(await send(owner, [shippingPaid(0x150, RETURN)])).toEqual([rejected()]);
  // The cost alone, naming the return: Kas takes no shipping cost the return does not carry.
  expect(await send(owner, [cost(owner, 0x151, RETURN)])).toEqual([rejected()]);
  // Shipping for a return that does not exist: the cost is refused with it.
  expect(await send(owner, paidShipping(owner, 0x152, id(0x999), at))).toEqual([
    rejected(),
    rejected('purchasing.refusal.returnNotFound'),
  ]);
  // The cost names one return and the record another.
  expect(
    await send(owner, [
      cost(owner, 0x153, id(0x999), { timestamp: at + 1 }),
      shippingPaid(0x153, RETURN, { timestamp: at + 1 }),
    ]),
  ).toEqual([rejected(), rejected()]);
  expect(await kasIds()).toEqual([]);
  expect(await shippingIds()).toEqual([]);

  // Both together stand.
  expect(await send(owner, paidShipping(owner, 0x154, RETURN, at + 2))).toEqual([
    accepted,
    accepted,
  ]);
  // A second shipping for the same return is refused, and so is its cost.
  expect(await send(owner, paidShipping(owner, 0x155, RETURN, at + 3))).toEqual([
    rejected(),
    rejected('purchasing.refusal.returnShippingPaid'),
  ]);
  expect(await kasIds()).toEqual([id(0x154)]);
  expect(await shippingIds()).toEqual([id(0x154)]);
});

test('one Kas cost is one return’s shipping, never a second record', async () => {
  const { owner, buyer, returner, send } = await store(8104);
  expect(await send(buyer, returnOf(buyer, 0x120, 1))).toEqual([accepted, accepted]);
  expect(await send(returner, returnOf(returner, 0x140, 1))).toEqual([accepted, accepted]);
  const at = T0 + 600_000;
  expect(await send(owner, paidShipping(owner, 0x154, RETURN, at))).toEqual([accepted, accepted]);
  // Forged: a new cost names the other return, and the record reuses the first cost's id.
  expect(
    await send(owner, [
      cost(owner, 0x156, id(0x140), { timestamp: at + 1 }),
      shippingPaid(0x154, id(0x140), { timestamp: at + 1 }),
    ]),
  ).toEqual([rejected(), rejected('purchasing.refusal.alreadyRecorded')]);
  expect(await kasIds()).toEqual([id(0x154)]);
  expect(await shippingIds()).toEqual([id(0x154)]);
});

test('a store cost that pays no shipping is taken as ever', async () => {
  const { owner, send } = await store(8105);
  expect(
    await send(owner, [
      cost(owner, 0x160, null),
      // As an app before returns carried shipping signs it.
      (() => {
        const payload = { ...(cost(owner, 0x161, null).payload as Record<string, unknown>) };
        delete payload['shippingOfReturn'];
        return { ...cost(owner, 0x161, null), schemaVersion: 3, payload };
      })(),
    ]),
  ).toEqual([accepted, accepted]);
  expect(await kasIds()).toEqual([id(0x160), id(0x161)]);
  // Only a store cost pays shipping.
  const withdrawal = cost(owner, 0x162, RETURN);
  expect(
    await send(owner, [
      { ...withdrawal, payload: { ...(withdrawal.payload as object), kind: 'withdrawal' } },
    ]),
  ).toEqual([rejected()]);
});

test('no part goes into Rusak on a change signed before causes were asked', async () => {
  const { counter, send } = await store(8106);
  const old = (type: string, version: number, floor: number) =>
    expect.objectContaining({
      status: 'rejected',
      code: 'SCHEMA_INVALID',
      reason: `${type} v${String(version)} is no longer accepted; the oldest accepted is v${String(floor)}`,
    });
  const sink = { kind: 'sale', id: id(0x300), label: 'J-1' };
  const use = { kind: 'repair_ticket', id: id(0x301), label: 'S-1' };
  const results = await send(counter, [
    {
      ...damaged(id(0x170), { qty: 1 }),
      schemaVersion: 1,
    },
    {
      type: 'inventory.item_put_back',
      entityType: 'inventory_movement',
      entityId: id(0x171),
      schemaVersion: 2,
      payload: { itemId: PART, qty: 1, use, rusak: true, note: 'Layar bergaris' },
    },
    {
      type: 'inventory.item_sale_reversed',
      entityType: 'inventory_movement',
      entityId: id(0x172),
      schemaVersion: 1,
      payload: { itemId: PART, qty: 1, sink, damaged: true },
    },
    {
      type: 'inventory.item_warranty_swapped',
      entityType: 'inventory_movement',
      entityId: id(0x173),
      schemaVersion: 1,
      payload: { itemId: PART, qty: 1, sink: { ...sink, kind: 'warranty' } },
    },
  ]);
  expect(results).toEqual([
    old('inventory.stock_damaged', 1, 2),
    old('inventory.item_put_back', 2, 3),
    old('inventory.item_sale_reversed', 1, 2),
    old('inventory.item_warranty_swapped', 1, 2),
  ]);
  expect(
    await db
      .selectFrom('inventoryMovements')
      .select('id')
      .where('id', 'in', [id(0x170), id(0x171), id(0x172), id(0x173)])
      .execute(),
  ).toEqual([]);
});

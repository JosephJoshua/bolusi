// Work a RULE refuses only for a right its author has since lost (owner decision 2026-12-09, as in
// held-work.test.ts): the counter was offline, a Manajer gave a discount, the owner made them Kasir.
// The goods and the cash changed hands, so the sale waits for the owner, whole, and taken in it
// really stands. Real Postgres, real routes, the production op registry.
import { SALES_PERMISSION } from '@bolusi/modules/sales';
import { formatTicketNumber } from '@bolusi/modules/repair';
import type {
  HeldWorkDecided,
  HeldWorkResponse,
  PushResponse,
  SignedOperation,
} from '@bolusi/schemas';
import { HELD_FOR_OWNER_REASON } from '@bolusi/schemas';
import type { OpSpec } from '@bolusi/test-support';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';

import { serverOpRegistry } from '../../../src/deps.js';
import { seedRepairTicket } from '../oplog/helpers.js';
import { makeSyncHarness, type SeededDevice, type SyncHarness } from './helpers.js';

let h: SyncHarness;
beforeEach(async () => {
  h = await makeSyncHarness({ registry: serverOpRegistry });
}, 120_000);
afterEach(async () => {
  await h.close();
});

const id = (n: number): string =>
  `01920000-0000-7000-8000-0000000d${n.toString(16).padStart(4, '0')}`;
const CASE = id(1);
const PRICE = 50_000;

/** The Kasir's role: everything a Manajer here may do but giving a discount. */
const KASIR = id(0xc0);
const LACKS: readonly string[] = [SALES_PERMISSION.discount, 'repair.discount'];

interface Store {
  readonly pc: SeededDevice;
  readonly owner: string;
  /** Holds the staff role, discounts included. */
  readonly manajer: string;
  readonly staffRole: string;
}

async function push(dev: SeededDevice, ops: readonly SignedOperation[]) {
  const res = await h.push(dev.auth, dev.world.deviceId, ops);
  expect(res.status).toBe(200);
  return ((await res.json()) as PushResponse).results;
}

const request = (auth: string, path: string, method = 'GET', body?: unknown) =>
  h.app.request(`http://srv.test${path}`, {
    method,
    headers: { Authorization: auth, 'Content-Type': 'application/json' },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });

/** A counter PC whose stock and prices are synced, an owner, a Manajer and a Kasir role. */
async function store(seed: number): Promise<Store> {
  const pc = await h.seedDevice(seed);
  const { tenantId, userId } = pc.world;
  const staffRole = `${tenantId.slice(0, 24)}5aff00000000`;
  const manajer = (
    await h.db
      .selectFrom('users')
      .select('id')
      .where('tenantId', '=', tenantId)
      .where('name', '=', 'staff')
      .executeTakeFirstOrThrow()
  ).id;
  await h.db
    .insertInto('roles')
    .values({
      id: KASIR,
      tenantId,
      name: 'test_kasir',
      scopeType: 'store',
      isSystemDefault: false,
      createdAt: 1n,
    })
    .execute();
  const held = await h.db
    .selectFrom('rolePermissions')
    .select('permissionId')
    .where('roleId', '=', staffRole)
    .execute();
  await h.db
    .insertInto('rolePermissions')
    .values(
      held
        .filter(({ permissionId }) => !LACKS.includes(permissionId))
        .map(({ permissionId }) => ({ roleId: KASIR, permissionId, tenantId })),
    )
    .execute();
  const shelf: OpSpec[] = [
    {
      type: 'inventory.item_added',
      entityType: 'inventory_item',
      entityId: CASE,
      storeId: null,
      payload: {
        name: 'Softcase',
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
      entityId: id(2),
      payload: { itemId: CASE, counted: 5, expected: 0, note: null },
    },
    {
      type: 'sales.prices_set',
      entityType: 'sales_prices',
      entityId: CASE,
      storeId: null,
      payload: { prices: [{ categoryId: tenantId, price: PRICE }] },
    },
  ];
  // Prices are an owner's decision: set as if from their own phone, which proves it.
  const personal = (personalUserId: string | null) =>
    h.db
      .updateTable('devices')
      .set({ personalUserId })
      .where('id', '=', pc.world.deviceId)
      .execute();
  await personal(userId);
  const set = await push(pc, [
    pc.builder.genesis(),
    ...shelf.map((spec) => pc.builder.append(spec)),
  ]);
  expect(set.map((r) => r.status)).toEqual(['accepted', 'accepted', 'accepted', 'accepted']);
  await personal(null);
  return { pc, owner: h.controlAuth(tenantId, userId), manajer, staffRole };
}

/** One case sold for cash less `off`, whole as the app sends it. */
function sold(s: Store, off: number, over: Partial<OpSpec> = {}, n = 0x10): SignedOperation[] {
  const { world, builder } = s.pc;
  const label = `J-${formatTicketNumber(world.deviceId, n)}`;
  const total = PRICE - off;
  const document = { kind: 'sales.sale', id: id(n), label };
  const sale = (type: string, payload: Record<string, unknown>): OpSpec => ({
    type,
    entityType: 'sales_sale',
    entityId: id(n),
    payload,
  });
  const money = (type: string, at: number, payload: Record<string, unknown>): OpSpec => ({
    type,
    entityType: 'money_entry',
    entityId: id(at),
    payload: { document, amount: total, ...payload },
  });
  const specs = [
    sale('sales.sale_recorded', {
      saleNumber: label,
      customerId: null,
      categoryId: world.tenantId,
      lines: [{ itemId: CASE, name: 'Softcase', qty: 1, unitPrice: PRICE }],
      discount: off === 0 ? null : { amount: off, reason: 'Langganan' },
      total,
    }),
    {
      type: 'inventory.item_sold',
      entityType: 'inventory_movement',
      entityId: id(n + 0x100),
      payload: { itemId: CASE, qty: 1, sink: { kind: 'sale', id: id(n), label } },
    },
    money('money.charge_recorded', n + 0x200, { account: 'sales_revenue' }),
    money('money.payment_received', n + 0x300, {
      account: 'cash',
      reference: null,
      tendered: total,
    }),
    sale('sales.sale_settled', {}),
  ];
  return specs.map((spec) => builder.append({ userId: s.manajer, ...spec, ...over }));
}

async function toRoles(s: Store, roleIds: readonly string[]): Promise<void> {
  h.clock.advance(60_000);
  const res = await request(s.owner, `/v1/users/${s.manajer}`, 'PATCH', { roleIds });
  expect(res.status).toBe(200);
  h.clock.advance(60_000);
}

async function held(s: Store): Promise<string[]> {
  const res = await request(s.owner, '/v1/held-work');
  expect(res.status).toBe(200);
  return ((await res.json()) as HeldWorkResponse).groups.flatMap((g) => g.changes.map((c) => c.id));
}

async function takeIn(s: Store): Promise<HeldWorkDecided> {
  const res = await request(s.owner, '/v1/held-work/decide', 'POST', {
    deviceId: s.pc.world.deviceId,
    userId: s.manajer,
    storeId: s.pc.world.storeId,
    decision: 'accept',
  });
  expect(res.status).toBe(200);
  return (await res.json()) as HeldWorkDecided;
}

const onHand = async (): Promise<number> =>
  (
    await h.db.selectFrom('inventoryMovements').select('qty').where('itemId', '=', CASE).execute()
  ).reduce((sum, row) => sum + Number(row.qty), 0);

const cashIn = async (): Promise<number[]> =>
  (
    await h.db
      .selectFrom('operations')
      .select('signedCoreJcs')
      .where('type', '=', 'money.payment_received')
      .execute()
  ).map((row) => (JSON.parse(row.signedCoreJcs) as { payload: { amount: number } }).payload.amount);

describe('a discount given offline by someone who may no longer give one', () => {
  test('keeps the whole sale for the owner, who takes it in: sale, stock and cash stand', async () => {
    const s = await store(9401);
    const sale = sold(s, 10_000, { timestamp: h.clock.now() });
    await toRoles(s, [KASIR]);

    const results = await push(s.pc, sale);
    expect(results.map((r) => r.status)).toEqual(sale.map(() => 'rejected'));
    expect(results[0]).toMatchObject({ code: 'RULE_VIOLATED', reason: HELD_FOR_OWNER_REASON });
    expect(await held(s)).toEqual(sale.map((op) => op.id));
    expect(await onHand()).toBe(5);

    expect(await takeIn(s)).toEqual({ accepted: sale.length, declined: 0, refused: [] });
    expect(await onHand()).toBe(4);
    expect(await cashIn()).toEqual([40_000]);
    const row = await h.db
      .selectFrom('salesSales')
      .select(['total', 'discount'])
      .where('id', '=', id(0x10))
      .executeTakeFirstOrThrow();
    expect([Number(row.total), Number(row.discount)]).toEqual([40_000, 10_000]);
    expect(await held(s)).toEqual([]);
  });

  test('does so again after the right came back and went, each by the roles of its own time', async () => {
    const s = await store(9402);
    const sale = sold(s, 10_000, { timestamp: h.clock.now() });
    await toRoles(s, [KASIR]);
    await toRoles(s, [s.staffRole]);
    const second = sold(s, 5_000, { timestamp: h.clock.now() }, 0x11);
    await toRoles(s, [KASIR]);
    await push(s.pc, [...sale, ...second]);
    expect(await held(s)).toEqual([...sale, ...second].map((op) => op.id));
    expect((await takeIn(s)).accepted).toBe(10);
    expect(await onHand()).toBe(3);
  });

  test('is refused, never kept, when it was given after the right was gone', async () => {
    const s = await store(9403);
    await toRoles(s, [KASIR]);
    const results = await push(s.pc, sold(s, 10_000, { timestamp: h.clock.now() }));
    expect(results[0]).toMatchObject({
      code: 'RULE_VIOLATED',
      reason: expect.stringContaining('sales.refusal.') as string,
    });
    expect(await held(s)).toEqual([]);
  });

  test('is refused, never kept, for someone who never had the right, however it is stamped', async () => {
    const s = await store(9404);
    await toRoles(s, [KASIR]);
    const asKasir = h.clock.now();
    // Another change of roles since, from Kasir: as Kasir they gave no discount either.
    await toRoles(s, [KASIR, s.staffRole]);
    await toRoles(s, [KASIR]);
    const results = await push(s.pc, sold(s, 10_000, { timestamp: asKasir }));
    expect(results[0]!.status).toBe('rejected');
    expect(await held(s)).toEqual([]);
  });

  test('is refused, never kept, when another rule refuses it too', async () => {
    const s = await store(9405);
    const { world, builder } = s.pc;
    const at = h.clock.now();
    const wrongTotal = builder.append({
      type: 'sales.sale_recorded',
      entityType: 'sales_sale',
      entityId: id(0x10),
      userId: s.manajer,
      timestamp: at,
      payload: {
        saleNumber: `J-${formatTicketNumber(world.deviceId, 1)}`,
        customerId: null,
        categoryId: world.tenantId,
        lines: [{ itemId: CASE, name: 'Softcase', qty: 1, unitPrice: PRICE }],
        discount: { amount: 10_000, reason: 'Langganan' },
        total: 1_000,
      },
    });
    await toRoles(s, [KASIR]);
    expect((await push(s.pc, [wrongTotal]))[0]!.status).toBe('rejected');
    expect(await held(s)).toEqual([]);
  });

  test('on a servisan waits too, and lands on it once taken in', async () => {
    const s = await store(9406);
    const ticket = id(0x500);
    await seedRepairTicket(h.db, s.pc.world, ticket);
    const lower = s.pc.builder.append({
      type: 'repair.quote_changed',
      entityType: 'repair_ticket',
      entityId: ticket,
      schemaVersion: 2,
      userId: s.manajer,
      timestamp: h.clock.now(),
      payload: {
        reason: 'Langganan',
        lineId: id(0x501),
        kind: 'discount',
        description: 'Langganan',
        amount: -50_000,
        fromProposal: false,
        customerAgreed: true,
        waitsForCustomer: false,
      },
    });
    await toRoles(s, [KASIR]);
    expect((await push(s.pc, [lower]))[0]).toMatchObject({ reason: HELD_FOR_OWNER_REASON });
    expect(await takeIn(s)).toEqual({ accepted: 1, declined: 0, refused: [] });
    const row = await h.db
      .selectFrom('repairQuoteLines')
      .select('amount')
      .where('ticketId', '=', ticket)
      .executeTakeFirstOrThrow();
    expect(Number(row.amount)).toBe(-50_000);
  });
});

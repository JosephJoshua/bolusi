// "Kirim ke kasir" (product-scope.md, "Orders sent to the cashier"): what the server judges of an
// order and of the sale made from one, who the sale counts for, and two sold offline.
import { afterEach, describe, expect, test } from 'vitest';

import { createUuidV7Generator, refusalKeyOf } from '@bolusi/core';
import type { SignedOperation } from '@bolusi/schemas';

import { DAY_MS } from '../src/sales/constants.js';
import { counterOrderStatus } from '../src/sales/machine.js';
import type { CounterOrderRow } from '../src/sales/counter-orders.js';
import { soldTwice, soldTwiceCashiers } from '../src/sales/sold-twice.js';
import { openRepairHarness, SALESPERSON_ID, type RepairHarness } from './support/repair-harness.js';

const PRICE = 25_000;
const open: RepairHarness[] = [];
afterEach(async () => {
  for (const h of open.splice(0)) await h.close();
});

const ids = createUuidV7Generator({
  now: () => 1_726_000_000_000,
  randomBytes: (n) => new Uint8Array(n).map((_, i) => (i * 41 + 7) % 256),
});

/** Ten glasses on the shelf at Rp 25.000. */
async function shop(seed: number) {
  const h = await openRepairHarness(seed);
  open.push(h);
  const { itemId } = (await h.runInventory('addItem', { name: 'Kaca A15' }, h.ownerId)) as {
    itemId: string;
  };
  await h.runInventory('countStock', { counts: [{ itemId, counted: 10 }] }, h.storeOwnerId);
  await h.sales(
    'setPrices',
    { itemId, prices: [{ categoryId: h.tenantId, price: PRICE }] },
    h.ownerId,
  );
  const send = async (qty = 2, by = SALESPERSON_ID) =>
    (
      (await h.sales('sendCounterOrder', { customerId: null, lines: [{ itemId, qty }] }, by)) as {
        orderId: string;
      }
    ).orderId;
  const sell = async (qty: number, more: object = {}, by = h.cashierId) =>
    (await h.sales(
      'recordSale',
      {
        customerId: null,
        lines: [{ itemId, qty }],
        payments: [{ account: 'cash', amount: qty * PRICE }],
        ...more,
      } as never,
      by,
    )) as { saleId: string; saleNumber: string };
  const sale = (saleId: string) =>
    h.db
      .selectFrom('salesSales' as never)
      .select(['soldBy', 'cashierId', 'orderId'] as never)
      .where('id' as never, '=', saleId as never)
      .executeTakeFirstOrThrow() as Promise<Record<string, unknown>>;
  const orders = async (now = h.now()) =>
    (await h.salesQuery('counterOrders', { now }, h.cashierId)).rows as readonly CounterOrderRow[];
  const shelf = async () =>
    (
      (await h.queryInventory('getItem', { itemId }, h.ownerId)).rows[0] as unknown as {
        onHand: number;
      }
    ).onHand;
  const opOf = async (type: string) => (await h.ownOps()).filter((op) => op.type === type).at(-1)!;
  /** A sale as it would be sent, never recorded here. */
  const unsent = (...sale: Parameters<typeof sell>) =>
    h.attempt(async () => {
      await sell(...sale);
      return opOf('sales.sale_recorded');
    });
  const judged = (op: SignedOperation, extra: object = {}) =>
    h.checkRule(op, undefined, extra).then(
      () => null,
      (error: unknown) => refusalKeyOf(error),
    );
  return { h, itemId, send, sell, sale, orders, shelf, opOf, unsent, judged };
}

const withPayload = (op: SignedOperation, change: object): SignedOperation =>
  ({ ...op, payload: { ...(op.payload as object), ...change } }) as SignedOperation;
/** The same step as another device would record it. */
const elsewhere = (op: SignedOperation): SignedOperation =>
  ({ ...op, id: ids(), entityId: ids() }) as SignedOperation;

describe('an order', () => {
  test('moves no stock and no money until it is paid, and the sale counts for whoever sent it', async () => {
    const { h, send, sell, sale, orders, shelf } = await shop(7401);
    const before = (await h.ownOps()).length;
    const orderId = await send();
    expect((await h.ownOps()).slice(before).map((op) => op.type)).toEqual([
      'sales.counter_order_sent',
    ]);
    expect(await shelf()).toBe(10);
    expect(await orders()).toMatchObject([{ id: orderId, status: 'waiting', total: 2 * PRICE }]);
    const { saleId } = await sell(2, { orderId });
    expect(await shelf()).toBe(8);
    expect(await sale(saleId)).toMatchObject({
      soldBy: SALESPERSON_ID,
      cashierId: h.cashierId,
      orderId,
    });
    expect(await orders()).toMatchObject([{ status: 'sold', sale: { id: saleId } }]);
  });

  test('a cashier who sends one to themself and is paid is the seller alone', async () => {
    const { h, send, sell, sale } = await shop(7402);
    const { saleId } = await sell(2, { orderId: await send(2, h.cashierId) });
    expect(await sale(saleId)).toMatchObject({ soldBy: h.cashierId, cashierId: null });
  });

  test('is off the list the next day, and stays on record', () => {
    const order = { sentAt: 1_726_000_000_000, closed: null, sold: false };
    expect(counterOrderStatus(order, order.sentAt)).toBe('waiting');
    expect(counterOrderStatus(order, order.sentAt + DAY_MS)).toBe('expired');
    expect(counterOrderStatus({ ...order, sold: true }, order.sentAt + DAY_MS)).toBe('sold');
  });

  test('is judged at the listed price, with its total right, and once', async () => {
    const { h, itemId, send, opOf, judged } = await shop(7403);
    await send();
    const sent = await opOf('sales.counter_order_sent');
    expect(await judged(sent)).toBe('sales.refusal.orderSentTwice');
    const again = { ...sent, entityId: ids() } as SignedOperation;
    expect(await judged(again)).toBeNull();
    const cheap = [{ itemId, name: 'Kaca A15', qty: 2, unitPrice: 1_000 }];
    expect(await judged(withPayload(again, { lines: cheap, total: 2_000 }))).toBe(
      'sales.refusal.wrongPrice',
    );
    expect(await judged(withPayload(again, { total: PRICE }))).not.toBeNull();
    expect(h.storeId).toBe(sent.storeId);
  });

  test('of another store or another business is not found', async () => {
    const { send, sell, opOf, judged } = await shop(7404);
    const orderId = await send();
    await sell(2, { orderId });
    const other = '01920000-0000-7000-8000-00000000beef';
    const sold = { ...(await opOf('sales.sale_recorded')), entityId: ids() } as SignedOperation;
    for (const from of [{ storeId: other }, { tenantId: other }]) {
      expect(await judged({ ...sold, ...from } as SignedOperation)).not.toBeNull();
      for (const type of ['sales.counter_order_taken', 'sales.counter_order_closed']) {
        const op = {
          ...sold,
          ...from,
          type,
          entityType: 'sales_counter_order',
          entityId: orderId,
          payload: type.endsWith('closed') ? { why: 'cancelled' } : { released: false },
        } as unknown as SignedOperation;
        expect(await judged(op), type).toBe('sales.refusal.orderNotFound');
      }
    }
  });
});

describe('who a sale counts for', () => {
  test('a sale of an order never counts for anyone but its sender', async () => {
    const { h, send, unsent, judged } = await shop(7411);
    const orderId = await send();
    const op = await unsent(2, { orderId });
    expect(await judged(op)).toBeNull();
    expect(await judged(withPayload(op, { servedBy: h.technicianId }))).toBe(
      'sales.refusal.wrongServer',
    );
    // Left out, it would count for the cashier.
    expect(await judged(withPayload(op, { servedBy: null }))).toBe('sales.refusal.wrongServer');
  });

  test('never counts for a colleague who does not sell, save one who left unheard', async () => {
    const { h, unsent, judged } = await shop(7412);
    const op = await unsent(1, { servedBy: SALESPERSON_ID });
    expect(await judged(op)).toBeNull();
    // A technician of the same store: their commission is not a cashier's to give.
    const benchOnly = {
      holdsPermission: (userId: string) => Promise.resolve(userId !== h.technicianId),
      rolesOf: () => Promise.resolve(['technician']),
    };
    expect(await judged(withPayload(op, { servedBy: h.technicianId }), benchOnly)).toBe(
      'sales.refusal.wrongServer',
    );
    const left = {
      holdsPermission: (userId: string, permission: string) =>
        Promise.resolve(!(userId === SALESPERSON_ID && permission === 'sales.prepare')),
    };
    expect(await judged(op, left)).toBe('sales.refusal.wrongServer');
    expect(await judged(op, { ...left, heldUntilLeaving: () => Promise.resolve(true) })).toBeNull();
  });

  test('a sale is made from an order or a quote, never both', async () => {
    const { send, unsent, judged } = await shop(7413);
    const op = await unsent(2, { orderId: await send() });
    expect(await judged(withPayload(op, { quoteId: ids() }))).not.toBeNull();
  });
});

test('an order put back waits for any cashier, and only whoever has it puts it back', async () => {
  const { h, send, orders } = await shop(7431);
  const orderId = await send();
  const take = (userId: string, released: boolean) =>
    h.sales('takeCounterOrder', { orderId, released }, userId);
  await take(h.cashierId, false);
  await take(h.managerId, true);
  expect((await orders())[0]!.taken).toMatchObject({ by: h.cashierId });
  await take(h.cashierId, true);
  expect((await orders())[0]).toMatchObject({ status: 'waiting', taken: null });
  await take(h.managerId, false);
  expect((await orders())[0]!.taken).toMatchObject({ by: h.managerId });
});

test('an order sold on two devices offline stands twice, and names both cashiers', async () => {
  const { h, send, sell, unsent, judged } = await shop(7421);
  const orderId = await send();
  const offline = await unsent(2, { orderId });
  const first = await sell(2, { orderId });
  const second = {
    ...withPayload(elsewhere(offline), {
      saleNumber: first.saleNumber.replace(/\d+$/, '9999'),
    }),
    userId: h.managerId,
  } as SignedOperation;
  expect(await judged(second)).toBe('sales.refusal.orderSold');
  const unheard = (asked: readonly string[]) => Promise.resolve(new Set(asked));
  expect(await judged(second, { unheard })).toBeNull();
  await h.deliverPulled({ ...second, deviceId: ids() } as SignedOperation, 1_000);
  expect(await soldTwice(h.db as never, second)).toBe(true);
  // Whoever took the money, not the salesperson both sales count for.
  expect([...(await soldTwiceCashiers(h.db as never, second))].sort()).toEqual(
    [h.managerId, h.cashierId].sort(),
  );
});

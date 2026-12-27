// Goods a supplier sent that were never ordered (owner, 2026-12-26): they come in with the
// delivery as stock with their cost and are marked, and what was ordered still reads as it stands.
import { afterEach, beforeAll, expect, test } from 'vitest';

import { DomainError, refusalKeyOf } from '@bolusi/core';
import { initI18n } from '@bolusi/i18n';
import type { SignedOperation } from '@bolusi/schemas';

import { billCheckKey, billLineHint } from '../src/purchasing/bills/bill-form.js';
import { billPage } from '../src/purchasing/bills/bill-page.js';
import { billDraftForOrder } from '../src/purchasing/bills/open-bill.js';
import type { BillDetailRow } from '../src/purchasing/bills/queries.js';
import { billLineCheck } from '../src/purchasing/bills/queries.js';
import enCatalog from '../src/purchasing/i18n/en.json' with { type: 'json' };
import idCatalog from '../src/purchasing/i18n/id.json' with { type: 'json' };
import { registerPurchasingCatalog } from '../src/purchasing/i18n.js';
import { orderReceivedPayload } from '../src/purchasing/operations.js';
import { overByDelivery } from '../src/purchasing/over-orders.js';
import { orderGoods, type OrderDetailRow, type ReceiptCostRow } from '../src/purchasing/queries.js';
import type { ReturnDetailRow } from '../src/purchasing/returns/queries.js';
import { returnOutcomes } from '../src/purchasing/returns/return-form.js';
import { receiptMakesOrderOver } from '../src/purchasing/rules.js';
import type { PurchasingRuntime } from '../src/purchasing/runtime.js';
import { openRepairHarness, type RepairHarness } from './support/repair-harness.js';

beforeAll(() => {
  initI18n({ locale: 'id' });
  registerPurchasingCatalog({ id: idCatalog, en: enCatalog });
});

const open: RepairHarness[] = [];
afterEach(async () => {
  for (const h of open.splice(0)) await h.close();
});

/** An order for 3 LCDs, at a store whose list also has tempered glass nobody ordered. */
async function shop(seed: number) {
  const h = await openRepairHarness(seed);
  open.push(h);
  const run = <T>(name: string, input: Record<string, unknown>, who = h.storeOwnerId) =>
    h.purchasing(name as never, input as never, who) as Promise<T>;
  const item = async (name: string) =>
    (
      (await h.runInventory('addItem', { name, code: null, fits: [] }, h.storeOwnerId)) as {
        itemId: string;
      }
    ).itemId;
  const { supplierId } = await run<{ supplierId: string }>('addSupplier', {
    name: 'Sumber Jaya',
    phone: null,
    note: null,
  });
  const lcd = await item('LCD Redmi Note 10');
  const glass = await item('Tempered glass 9D Redmi 9');
  const { orderId } = await run<{ orderId: string }>('draftOrder', {
    supplierId,
    note: null,
    lines: [{ itemId: lcd, qty: 3 }],
    place: true,
  });
  const receive = async (lines: readonly Record<string, unknown>[], who?: string) =>
    (await run<{ receiptId: string }>('receiveOrder', { orderId, lines }, who)).receiptId;
  const order = async () =>
    (await h.purchasingQuery('getOrder', { orderId }, h.storeOwnerId)).rows[0] as OrderDetailRow;
  const onHand = async (itemId: string) =>
    (
      (await h.queryInventory('getItem', { itemId }, h.storeOwnerId)).rows[0] as {
        onHand: number;
      }
    ).onHand;
  const costs = async () =>
    (await h.purchasingQuery('orderCosts', { orderId }, h.storeOwnerId)).rows as ReceiptCostRow[];
  return { h, run, item, supplierId, lcd, glass, orderId, receive, order, onHand, costs };
}

const ownerRuntime = (h: RepairHarness) =>
  ({
    hasPermission: () => true,
    query: (name: string, input: unknown) =>
      h.purchasingQuery(name as never, input as never, h.storeOwnerId),
  }) as unknown as PurchasingRuntime;

const receipts = async (h: RepairHarness): Promise<SignedOperation[]> =>
  (await h.ownOps()).filter((op) => op.type === 'purchasing.order_received');

test('come in as stock with their cost, and never stand in for what was ordered', async () => {
  const s = await shop(7951);
  const receiptId = await s.receive([
    { itemId: s.lcd, qty: 1, unitCost: 300_000 },
    { itemId: s.glass, qty: 5, unitCost: 8_000 },
  ]);
  const order = await s.order();
  // Five pieces nobody ordered leave two of three LCDs still to come.
  expect(order).toMatchObject({ stage: 'partial', orderedQty: 3, receivedQty: 1 });
  expect(order.lines.map((line) => line.itemId)).toEqual([s.lcd]);
  expect(order.unordered).toMatchObject([
    { itemId: s.glass, name: 'Tempered glass 9D Redmi 9', qty: 0, received: 5 },
  ]);
  expect(await s.onHand(s.glass)).toBe(5);
  expect((await s.costs()).map((row) => [row.name, row.qty, row.unitCost])).toEqual([
    ['LCD Redmi Note 10', 1, 300_000],
    ['Tempered glass 9D Redmi 9', 5, 8_000],
  ]);
  // Who took them in stands on the delivery, and each piece is over what was ordered.
  expect(order.receipts[0]).toMatchObject({ userId: s.h.storeOwnerId });
  expect(overByDelivery(order, new Set([receiptId])).get(receiptId)).toMatchObject([
    { name: 'Tempered glass 9D Redmi 9', extra: 5 },
  ]);
  const [op] = await receipts(s.h);
  expect(await receiptMakesOrderOver(s.h.db as never, op!)).toBe(true);

  // What was ordered then completes on its own, without a second flag.
  s.h.advance(1_000);
  await s.receive([{ itemId: s.lcd, qty: 2, unitCost: 300_000 }]);
  expect((await s.order()).stage).toBe('received');
  expect(await receiptMakesOrderOver(s.h.db as never, (await receipts(s.h))[1]!)).toBe(false);
});

test('alone, they leave the order waiting for everything', async () => {
  const s = await shop(7952);
  await s.receive([{ itemId: s.glass, qty: 3 }]);
  expect(await s.order()).toMatchObject({ stage: 'ordered', receivedQty: 0 });
  // The order can still be cancelled: nothing it asked for has come.
  await s.run('cancelOrder', { orderId: s.orderId, reason: null });
  expect(await s.onHand(s.glass)).toBe(3);
});

test('a Kasir takes them in without a price, and an owner fills it in after', async () => {
  const s = await shop(7953);
  await s.receive([{ itemId: s.glass, qty: 2 }], s.h.cashierId);
  const [row] = await s.costs();
  expect(row).toMatchObject({ itemId: s.glass, unitCost: null });
  await s.h.runInventory(
    'priceStock',
    { movementId: row!.movementId, unitCost: 8_000 } as never,
    s.h.storeOwnerId,
  );
  expect((await s.costs())[0]).toMatchObject({ unitCost: 8_000 });
});

test('are on the bill made from the order, and priced by it', async () => {
  const s = await shop(7954);
  await s.receive([
    { itemId: s.lcd, qty: 3, unitCost: 300_000 },
    { itemId: s.glass, qty: 5, unitCost: 8_000 },
  ]);
  const draft = await billDraftForOrder(ownerRuntime(s.h), await s.order());
  expect(draft.lines.map((line) => [line.itemId, line.qty, line.price])).toEqual([
    [s.lcd, 3, '300.000'],
    [s.glass, 5, '8.000'],
  ]);
  const { billId } = await s.run<{ billId: string }>('recordBill', {
    supplierId: s.supplierId,
    orderId: s.orderId,
    supplierRef: null,
    billedOn: Date.UTC(2026, 10, 20),
    dueOn: null,
    charges: 0,
    note: null,
    lines: [
      { itemId: s.lcd, qty: 3, unitPrice: 300_000 },
      { itemId: s.glass, qty: 5, unitPrice: 9_000 },
    ],
  });
  const bill = (await s.h.purchasingQuery('getBill', { billId }, s.h.storeOwnerId))
    .rows[0] as BillDetailRow;
  // It came, so billing it is right: its line says it was never ordered, with nothing to check.
  expect(bill.lines.map(billLineCheck)).toEqual([null, { kind: 'extra' }]);
  expect(billCheckKey(bill.lines)).toBeNull();
  expect(bill.lines.map(billLineHint)).toEqual([null, null]);
  const rows = billPage(bill, { pays: true, today: Date.UTC(2026, 10, 21) }).blocks.flatMap(
    (block) => ('rows' in block ? block.rows : []),
  );
  const detail = (itemId: string) => rows.find((row) => row.id === `line.${itemId}`)?.detail;
  expect(detail(s.glass)).toContain('Tidak dipesan');
  expect(detail(s.lcd)).not.toContain('Tidak dipesan');
  expect((await s.costs()).map((row) => row.unitCost)).toEqual([300_000, 9_000]);
});

test('a new bill leaves out what came over the order and went back', async () => {
  const s = await shop(7957);
  await s.receive([
    { itemId: s.lcd, qty: 5, unitCost: 300_000 },
    { itemId: s.glass, qty: 5, unitCost: 8_000 },
  ]);
  s.h.advance(1_000);
  await s.run('sendReturn', {
    supplierId: s.supplierId,
    orderId: s.orderId,
    reason: 'Tidak dipesan',
    lines: [
      { itemId: s.lcd, qty: 2, place: 'stock' },
      { itemId: s.glass, qty: 3, place: 'stock' },
    ],
  });
  const draft = await billDraftForOrder(ownerRuntime(s.h), await s.order());
  expect(draft.lines.map((line) => [line.itemId, line.qty])).toEqual([
    [s.lcd, 3],
    [s.glass, 2],
  ]);
});

test('a bill typed again keeps its prices, for the goods as they are now', async () => {
  const s = await shop(7959);
  await s.receive([
    { itemId: s.lcd, qty: 3, unitCost: 300_000 },
    { itemId: s.glass, qty: 5, unitCost: 8_000 },
  ]);
  const { billId } = await s.run<{ billId: string }>('recordBill', {
    supplierId: s.supplierId,
    orderId: s.orderId,
    supplierRef: null,
    billedOn: Date.UTC(2026, 10, 20),
    dueOn: null,
    charges: 20_000,
    note: null,
    lines: [
      { itemId: s.lcd, qty: 3, unitPrice: 310_000 },
      { itemId: s.glass, qty: 5, unitPrice: 8_000 },
    ],
  });
  s.h.advance(1_000);
  await s.run('sendReturn', {
    supplierId: s.supplierId,
    orderId: s.orderId,
    reason: 'Tidak dipesan',
    lines: [{ itemId: s.glass, qty: 5, place: 'stock' }],
  });
  s.h.advance(1_000);
  await s.receive([{ itemId: s.lcd, qty: 2 }]);
  await s.run('voidBill', { billId, reason: 'Salah harga' });
  const draft = await billDraftForOrder(ownerRuntime(s.h), await s.order());
  expect(draft.charges).toBe('20.000');
  expect(draft.lines.map((line) => [line.itemId, line.qty, line.price])).toEqual([
    [s.lcd, 5, '310.000'],
  ]);
});

test('a price an owner filled in after a Kasir received is on the bill made from it', async () => {
  const s = await shop(7960);
  await s.receive([{ itemId: s.lcd, qty: 5 }]);
  s.h.advance(60_000);
  const [delivery] = await s.costs();
  await s.h.runInventory(
    'priceStock',
    { movementId: delivery!.movementId, unitCost: 300_000 } as never,
    s.h.storeOwnerId,
  );
  const draft = await billDraftForOrder(ownerRuntime(s.h), await s.order());
  expect(draft.lines.map((line) => [line.qty, line.price])).toEqual([[5, '300.000']]);
});

test('sent back before their bill, they are closed as never billed, and that is undone', async () => {
  const s = await shop(7961);
  await s.receive([
    { itemId: s.lcd, qty: 5, unitCost: 300_000 },
    { itemId: s.glass, qty: 5, unitCost: 8_000 },
  ]);
  s.h.advance(1_000);
  const { returnId } = await s.run<{ returnId: string }>('sendReturn', {
    supplierId: s.supplierId,
    orderId: s.orderId,
    reason: 'Tidak dipesan',
    lines: [{ itemId: s.glass, qty: 2, place: 'stock' }],
  });
  const detail = async () =>
    (await s.h.purchasingQuery('getReturn', { returnId }, s.h.storeOwnerId))
      .rows[0] as ReturnDetailRow;
  const offered = async (billedGlass: number | null, may = true) => {
    const billed = billedGlass === null ? null : new Map([[s.glass, billedGlass]]);
    return returnOutcomes(await detail(), may, { goods: orderGoods(await s.order()), billed });
  };
  expect(await offered(null)).toContain('unbilled');
  expect(await offered(3)).toContain('unbilled');
  // On a bill, the supplier owes them back: a credit, not nothing.
  expect(await offered(5)).not.toContain('unbilled');
  expect(await offered(3, false)).toEqual(['replaced', 'refused']);

  s.h.advance(1_000);
  const settle = (outcome: string) =>
    s.run<{ settlementId: string }>('settleReturn', {
      returnId,
      outcome,
      note: null,
      lines: [{ itemId: s.glass, qty: 2 }],
      credit: null,
    });
  const { settlementId } = await settle('unbilled');
  expect(await detail()).toMatchObject({ open: 0, settlements: [{ reversible: true }] });
  expect(await s.onHand(s.glass)).toBe(3);
  expect((await s.order()).unordered).toMatchObject([{ received: 5, returned: 2 }]);

  s.h.advance(1_000);
  await s.run('undoReturnAnswer', { returnId, settlementId, reason: 'Salah pilih' });
  expect(await detail()).toMatchObject({
    open: 2,
    settlements: [],
    undone: [{ outcome: 'unbilled' }],
  });
  expect(await s.onHand(s.glass)).toBe(3);
});

test('go back to the supplier, and leave with a voided delivery', async () => {
  const s = await shop(7955);
  const receiptId = await s.receive([
    { itemId: s.lcd, qty: 3 },
    { itemId: s.glass, qty: 5 },
  ]);
  const { returnId } = await s.run<{ returnId: string }>('sendReturn', {
    supplierId: s.supplierId,
    orderId: s.orderId,
    reason: 'Tidak dipesan',
    lines: [{ itemId: s.glass, qty: 5, place: 'stock' }],
  });
  const back = await s.order();
  expect(back.stage).toBe('received');
  // Sent back without anyone else looking, the delivery is still there to check.
  expect(overByDelivery(back, new Set([receiptId])).get(receiptId)).toMatchObject([
    { name: 'Tempered glass 9D Redmi 9', received: 5, extra: 5, returned: 5 },
  ]);
  expect(back.receipts[0]!.reversible).toBe(false);
  await s.run('settleReturn', {
    returnId,
    outcome: 'refused',
    note: null,
    lines: [{ itemId: s.glass, qty: 5 }],
    credit: null,
  });
  await s.run('voidReceipt', { orderId: s.orderId, receiptId, reason: 'Salah catat' });
  const voided = await s.order();
  expect(voided).toMatchObject({ stage: 'ordered', unordered: [] });
  // The trace stays: the voided delivery still names what it brought.
  expect(voided.receipts[0]!.lines.map((line) => line.name)).toContain('Tempered glass 9D Redmi 9');
  expect(await s.onHand(s.glass)).toBe(0);
});

test('a forged delivery is refused: no such part, Titip jual, no pieces or part of one', async () => {
  const s = await shop(7956);
  const consigned = await s.item('Kabel titip');
  await s.h.runInventory(
    'setConsignment',
    { itemId: consigned, terms: { supplierId: s.supplierId, payout: 5_000 } } as never,
    s.h.storeOwnerId,
  );
  await s.receive([{ itemId: s.glass, qty: 1 }]);
  const [real] = await receipts(s.h);
  const forged = (itemId: string, qty = 1) =>
    ({
      ...real,
      entityId: '01900000-0000-7000-8000-000000000301',
      payload: { ...(real!.payload as object), lines: [{ itemId, qty }] },
    }) as SignedOperation;
  const refusal = (op: SignedOperation) =>
    s.h.checkRule(op).then(
      () => null,
      (error: unknown) => (error instanceof DomainError ? refusalKeyOf(error) : String(error)),
    );
  expect(await refusal(forged(s.glass))).toBeNull();
  expect(await refusal(forged('01900000-0000-7000-8000-0000000009ff'))).toBe(
    'purchasing.refusal.itemNotFound',
  );
  expect(await refusal(forged(consigned))).toBe('purchasing.refusal.consignedItem');
  // Made Titip jual while the phone was offline: the rest of its delivery is not lost with it.
  await s.h.checkRule(forged(consigned), undefined, {
    unheard: (ids) => Promise.resolve(new Set(ids)),
  });
  for (const qty of [0, -2, 1.5]) {
    expect(orderReceivedPayload.safeParse(forged(s.glass, qty).payload).success).toBe(false);
  }
});

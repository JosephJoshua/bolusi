// Every pair of steps two offline devices can take on one supplier order, from every situation it
// can be in (support/races.ts). The random walks in order-walk-model.test.ts go further than two
// steps apart.
import { expect, test } from 'vitest';

import { DomainError } from '@bolusi/core';

import type { OrderDetailRow } from '../src/purchasing/index.js';
import type { RepairHarness } from './support/repair-harness.js';
import { runRaces, type RaceStep } from './support/races.js';

const PIECES = 2;
const ORDERED = 2;
const REASON = 'Salah catat';

interface Ordered {
  readonly orderId: string;
  readonly supplierId: string;
  readonly itemId: string;
}

async function start(h: RepairHarness): Promise<Ordered> {
  const { supplierId } = (await h.purchasing(
    'addSupplier',
    { name: 'Sumber Jaya', phone: null, note: null },
    h.ownerId,
  )) as { supplierId: string };
  const { itemId } = (await h.runInventory(
    'addItem',
    { name: 'LCD Redmi Note 10', code: null, fits: [] },
    h.ownerId,
  )) as { itemId: string };
  await h.runInventory('countStock', { counts: [{ itemId, counted: PIECES }] }, h.ownerId);
  const lines = [{ itemId, qty: ORDERED }];
  const { orderId } = (await h.purchasing(
    'draftOrder',
    { supplierId, note: null, lines },
    h.ownerId,
  )) as { orderId: string };
  return { orderId, supplierId, itemId };
}

const orderAt = async (h: RepairHarness, { orderId }: Ordered): Promise<OrderDetailRow> =>
  (await h.purchasingQuery('getOrder', { orderId, now: null }, h.ownerId))
    .rows[0] as OrderDetailRow;

const edit =
  (qty: number, place: boolean) =>
  (h: RepairHarness, { orderId, supplierId, itemId }: Ordered) =>
    h.purchasing(
      'editOrder',
      { orderId, supplierId, note: null, lines: [{ itemId, qty }], place },
      h.ownerId,
    );

const receive =
  (pieces: (left: number) => number) => async (h: RepairHarness, ordered: Ordered) => {
    const line = (await orderAt(h, ordered)).lines[0]!;
    const lines = [{ itemId: ordered.itemId, qty: Math.max(0, pieces(line.qty - line.received)) }];
    return h.purchasing('receiveOrder', { orderId: ordered.orderId, lines }, h.cashierId);
  };

const STEPS: Readonly<Record<string, RaceStep<Ordered>>> = {
  'order one more': { sets: 'lines', run: edit(ORDERED + 1, false) },
  place: {
    run: async (h, ordered) => edit((await orderAt(h, ordered)).lines[0]!.qty, true)(h, ordered),
  },
  'order one more and place': { sets: 'lines', run: edit(ORDERED + 1, true) },
  cancel: {
    run: (h, { orderId }) =>
      h.purchasing('cancelOrder', { orderId, reason: 'Tidak jadi' }, h.ownerId),
  },
  'receive one': { run: receive(() => 1) },
  'receive the rest': { run: receive((left) => left) },
  'void the last delivery': {
    run: async (h, ordered) => {
      const receipt = (await orderAt(h, ordered)).receipts.find((each) => each.voidedAt === null);
      if (receipt === undefined) throw new DomainError('ENTITY_NOT_FOUND', {});
      return h.purchasing(
        'voidReceipt',
        { orderId: ordered.orderId, receiptId: receipt.id, reason: REASON },
        h.ownerId,
      );
    },
  },
  'break one': {
    dated: true,
    run: (h, { itemId }) =>
      h.runInventory('moveToRusak', { itemId, qty: 1, note: 'Pecah', cause: 'store' }, h.ownerId),
  },
};

async function standing(h: RepairHarness, ordered: Ordered) {
  const order = await orderAt(h, ordered);
  const item = (await h.queryInventory('getItem', { itemId: ordered.itemId }, h.ownerId))
    .rows[0] as { onHand: number; rusak: number };
  const line = order.lines[0]!;
  return {
    status: order.status as string,
    stage: order.stage as string,
    lines: order.lines.length,
    ordered: line.qty,
    received: line.received,
    deliveries: order.receipts.filter((each) => each.voidedAt === null).length,
    came: order.receipts
      .filter((each) => each.voidedAt === null)
      .reduce((sum, each) => sum + each.lines.reduce((of, part) => of + part.qty, 0), 0),
    onHand: item.onHand,
    rusak: item.rusak,
  };
}
type Standing = Awaited<ReturnType<typeof standing>>;

/** Situations that offer the same steps are tried once: one piece over is as good as many. */
const situation = (s: Standing): string =>
  JSON.stringify([
    s.stage,
    s.ordered,
    Math.sign(s.ordered - s.received),
    s.deliveries > 0,
    s.onHand > 1,
  ]);

function wrongWith(s: Standing, before: Standing): string[] {
  return [
    s.lines !== 1 ? `${s.lines} lines` : '',
    s.received !== s.came ? `${s.received} received, ${s.came} came` : '',
    s.onHand + s.rusak !== PIECES + s.came ? `${s.onHand} on the shelf, ${s.rusak} in Rusak` : '',
    before.status === 'cancelled' && s.status !== 'cancelled' ? 'a cancelled order came back' : '',
    before.status === 'ordered' && s.ordered !== before.ordered
      ? 'the order changed after it was sent'
      : '',
    before.status === 'ordered' && s.status === 'draft' ? 'a placed order is a draft again' : '',
  ].filter((each) => each !== '');
}

test(
  'whatever two offline devices do to a supplier order, in any order, it ends the same and adds up',
  { timeout: 300_000 },
  async () => {
    const { situations, problems } = await runRaces({
      seed: 5301,
      start,
      steps: STEPS,
      standing,
      situation,
      wrongWith,
      tables: [
        'purchasing_orders',
        'purchasing_order_lines',
        'purchasing_receipts',
        'purchasing_receipt_lines',
        'inventory_items',
        'inventory_movements',
      ],
    });
    expect(problems).toEqual([]);
    expect(situations).toBeGreaterThan(15);
  },
);

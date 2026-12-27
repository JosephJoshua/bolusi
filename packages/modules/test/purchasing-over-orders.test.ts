// Deliveries above what was ordered: the flags Perlu dicek reads within the page the real query
// allows, what each delivery still leaves over, and what happens once the extra went back.
import { afterEach, beforeAll, expect, test } from 'vitest';

import { type DomainError, PLATFORM_PERMISSION, refusalKeyOf } from '@bolusi/core';

import { initI18n } from '@bolusi/i18n';

import { demoCountConflicts } from '../src/money/demo.js';
import { PURCHASING_PERMISSION } from '../src/purchasing/constants.js';
import {
  overByDelivery,
  overReturnFor,
  readOverDeliveries,
} from '../src/purchasing/over-orders.js';
import { cameOver, type OrderDetailRow } from '../src/purchasing/queries.js';
import { registerPurchasingCatalog } from '../src/purchasing/i18n.js';
import enCatalog from '../src/purchasing/i18n/en.json' with { type: 'json' };
import idCatalog from '../src/purchasing/i18n/id.json' with { type: 'json' };
import { openRepairHarness, type RepairHarness } from './support/repair-harness.js';

test('reads the over-delivery flags within the real query limit', async () => {
  const conflicts = demoCountConflicts({
    flagged: [],
    practised: [],
    now: () => 0,
    actor: () => 'u-owner',
    hasPermission: (id) => id === PLATFORM_PERMISSION.conflictAcknowledge,
    notify: () => undefined,
  });
  const purchasing = {
    hasPermission: (id: string) => id === PURCHASING_PERMISSION.buy,
    query: async () => ({ rows: [] }),
  } as unknown as Parameters<typeof readOverDeliveries>[0];
  await expect(readOverDeliveries(purchasing, conflicts)).resolves.toEqual([]);
});

beforeAll(() => {
  initI18n({ locale: 'id' });
  registerPurchasingCatalog({ id: idCatalog, en: enCatalog });
});

const open: RepairHarness[] = [];
afterEach(async () => {
  for (const h of open.splice(0)) await h.close();
});

/** An order for 2 LCDs, at a store that already held 4 of them. */
async function orderedTwo(seed: number) {
  const h = await openRepairHarness(seed);
  open.push(h);
  const who = h.storeOwnerId;
  const run = <T>(name: string, input: Record<string, unknown>) =>
    h.purchasing(name as never, input as never, who) as Promise<T>;
  const { supplierId } = await run<{ supplierId: string }>('addSupplier', {
    name: 'Sumber Jaya',
    phone: null,
    note: null,
  });
  const { itemId } = (await h.runInventory(
    'addItem',
    { name: 'LCD Redmi Note 10', code: null, fits: [] },
    h.ownerId,
  )) as { itemId: string };
  await h.runInventory('countStock', { counts: [{ itemId, counted: 4 }] }, who);
  const { orderId } = await run<{ orderId: string }>('draftOrder', {
    supplierId,
    note: null,
    lines: [{ itemId, qty: 2 }],
    place: true,
  });
  const receive = async (qty: number) =>
    (await run<{ receiptId: string }>('receiveOrder', { orderId, lines: [{ itemId, qty }] }))
      .receiptId;
  const order = async () =>
    (await h.purchasingQuery('getOrder', { orderId }, who)).rows[0] as OrderDetailRow;
  const onHand = async () =>
    ((await h.queryInventory('getItem', { itemId }, who)).rows[0] as { onHand: number }).onHand;
  const inventory = {
    query: (name: string, input: unknown) => h.queryInventory(name as never, input as never, who),
  } as unknown as Parameters<typeof overReturnFor>[0];
  return { run, supplierId, itemId, orderId, receive, order, onHand, inventory };
}

test('what went back is no longer over, and the delivery it came in stays', async () => {
  const shop = await orderedTwo(7901);
  const receiptId = await shop.receive(5);
  expect((await shop.order()).stage).toBe('over');
  expect((await overReturnFor(shop.inventory, await shop.order())).lines[0]!.qty).toBe(3);

  const { returnId } = await shop.run<{ returnId: string }>('sendReturn', {
    supplierId: shop.supplierId,
    orderId: shop.orderId,
    reason: 'Kelebihan',
    lines: [{ itemId: shop.itemId, qty: 3, place: 'stock' }],
  });
  const after = await shop.order();
  expect(cameOver(after.lines)).toBe(false);
  expect(after.stage).toBe('received');
  expect((await overReturnFor(shop.inventory, after)).lines).toEqual([]);
  expect(overByDelivery(after, new Set([receiptId])).size).toBe(0);

  // Voiding it would take five pieces off a shelf that three of them already left.
  expect(after.receipts[0]!.reversible).toBe(false);
  const refused = await shop
    .run('voidReceipt', { orderId: shop.orderId, receiptId, reason: 'Salah catat' })
    .then(
      () => null,
      (error: unknown) => refusalKeyOf(error as DomainError),
    );
  expect(refused).toBe('purchasing.refusal.receiptReturned');
  expect(await shop.onHand()).toBe(6);

  // The supplier refused them: they are here again, so they are over again and may be voided.
  await shop.run('settleReturn', {
    returnId,
    outcome: 'refused',
    note: null,
    lines: [{ itemId: shop.itemId, qty: 3 }],
    credit: null,
  });
  expect((await shop.order()).stage).toBe('over');
  await shop.run('voidReceipt', { orderId: shop.orderId, receiptId, reason: 'Salah catat' });
  expect(await shop.onHand()).toBe(4);
});

test('each piece over is listed once, never for a voided delivery', async () => {
  const shop = await orderedTwo(7902);
  const first = await shop.receive(3);
  const second = await shop.receive(1);
  const over = async () =>
    [...overByDelivery(await shop.order(), new Set([first, second]))].map(([id, lines]) => [
      id,
      lines[0]!.extra,
    ]);
  expect(await over()).toEqual([
    [second, 1],
    [first, 1],
  ]);
  await shop.run('voidReceipt', {
    orderId: shop.orderId,
    receiptId: second,
    reason: 'Tercatat dua kali',
  });
  expect(await over()).toEqual([[first, 1]]);
});

test('what came after a cancel is all over', () => {
  const receipt = (id: string, at: number, qty: number) => ({
    id,
    at,
    voidedAt: null,
    lines: [{ itemId: 'lcd', name: 'LCD', qty }],
  });
  const order = {
    status: 'cancelled',
    cancelledAt: 10,
    lines: [{ itemId: 'lcd', name: 'LCD', qty: 5, received: 3, returned: 0 }],
    unordered: [],
    receipts: [receipt('late', 11, 2), receipt('early', 5, 1)],
  } as unknown as OrderDetailRow;
  expect([...overByDelivery(order, new Set(['late']))]).toEqual([
    ['late', [{ name: 'LCD', ordered: 5, received: 3, extra: 2, returned: 0 }]],
  ]);
});

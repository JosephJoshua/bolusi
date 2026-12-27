// Supplier orders walked at random by an owner's phone and the counter, offline in turns: the
// owner places and cancels orders and voids deliveries, the counter counts deliveries in (short,
// in full or over). Each does only what its screen offers (`offeredOrderActions`,
// `standingReceipts`), and a server judges every push in the order it arrives. Whatever the
// interleaving, once everything is synced:
// - every refusal is one the shop is told about by design (listed below);
// - all three read every order at the same stage;
// - each part's stock is what it started with plus every delivery that still stands.
import { markSyncResult, refusalKeyOf } from '@bolusi/core';
import type { SignedOperation } from '@bolusi/schemas';
import { mulberry32 } from '@bolusi/test-support';
import { afterEach, expect, test } from 'vitest';

import type { OrderDetailRow } from '../src/purchasing/index.js';
import { offeredOrderActions, standingReceipts } from '../src/purchasing/order-form.js';
import { openRepairHarness, type RepairHarness } from './support/repair-harness.js';

const open: RepairHarness[] = [];
afterEach(async () => {
  for (const h of open.splice(0)) await h.close();
});

const START = 3;
const WALKS = Number(process.env.ORDER_WALKS ?? 6);
const FIRST_SEED = Number(process.env.ORDER_WALK_SEED ?? 6101);
const STEPS = 30;
// A delivery counted in offline after the owner cancelled stands (and is flagged). A cancel made
// offline while the order came in full is refused: there is nothing left to cancel, and the owner
// sees why. Every other refusal is a finding.
const EXPECTED_REFUSALS = new Set([
  'purchasing.order_cancelled: purchasing.refusal.nothingToCancel',
]);

async function store(seed: number) {
  const owner = await openRepairHarness(seed);
  const users = [
    owner.cashierId,
    owner.technicianId,
    owner.technician2Id,
    owner.zeroUserId,
    owner.ownerId,
    owner.storeOwnerId,
  ];
  const shared = { tenantId: owner.tenantId, storeId: owner.storeId, users };
  const counter = await openRepairHarness(seed + 1, shared);
  const server = await openRepairHarness(seed + 2, shared);
  open.push(owner, counter, server);
  const arrival = new Map<RepairHarness, number>();
  const deliver = async (to: RepairHarness, op: SignedOperation) => {
    const n = (arrival.get(to) ?? 0) + 1;
    arrival.set(to, n);
    await to.deliverPulled(op, n);
  };
  const pushed = new Set<string>();
  const accepted: SignedOperation[] = [];
  const refused: string[] = [];
  const push = async (from: RepairHarness) => {
    for (const op of await from.ownOps()) {
      if (pushed.has(op.id)) continue;
      pushed.add(op.id);
      try {
        await server.checkRule(op);
      } catch (error) {
        const why = `${op.type}: ${refusalKeyOf(error) ?? String(error)}`;
        if (!EXPECTED_REFUSALS.has(why)) refused.push(why);
        // As the phone does on the verdict (core push.ts): its record folds again without it.
        await markSyncResult(from.db as never, {
          id: op.id,
          currentStatus: 'local',
          event: { kind: 'rejected', rejectionCode: 'INVALID_TRANSITION', rejectionReason: why },
        });
        await from.engine.refoldRefused(op as never);
        continue;
      }
      accepted.push(op);
      await deliver(server, op);
    }
  };
  const got = new Map<RepairHarness, Set<string>>([
    [owner, new Set()],
    [counter, new Set()],
  ]);
  const pull = async (to: RepairHarness) => {
    const seen = got.get(to)!;
    const own = new Set((await to.ownOps()).map((op) => op.id));
    for (const op of accepted) {
      if (seen.has(op.id) || own.has(op.id)) continue;
      seen.add(op.id);
      await deliver(to, op);
    }
  };
  const syncAll = async () => {
    for (let i = 0; i < 2; i += 1) {
      await push(owner);
      await push(counter);
      await pull(owner);
      await pull(counter);
    }
  };
  return { owner, counter, server, push, pull, syncAll, refused };
}

async function onHand(h: RepairHarness, itemId: string): Promise<number> {
  const row = (await h.queryInventory('getItem', { itemId }, h.storeOwnerId)).rows[0];
  return row === undefined ? 0 : Number(row.onHand);
}

async function orderAt(h: RepairHarness, orderId: string): Promise<OrderDetailRow | null> {
  const page = await h.purchasingQuery('getOrder', { orderId }, h.storeOwnerId).catch(() => null);
  return (page?.rows[0] as OrderDetailRow | undefined) ?? null;
}

test('supplier orders crossing offline: what is offered stands, and stock is every standing delivery', async () => {
  const problems: string[] = [];
  for (let seed = FIRST_SEED; seed < FIRST_SEED + WALKS && problems.length === 0; seed += 1) {
    const prng = mulberry32(seed);
    const pick = <T>(items: readonly T[]): T => items[Math.floor(prng() * items.length)]!;
    const upTo = (n: number) => 1 + Math.floor(prng() * n);
    const { owner, counter, server, push, pull, syncAll, refused } = await store(seed * 10);
    const asOwner = { hasPermission: (id: string) => owner.hasPermission(owner.storeOwnerId, id) };
    const asCounter = {
      hasPermission: (id: string) => counter.hasPermission(counter.cashierId, id),
    };
    const { supplierId } = (await owner.purchasing(
      'addSupplier',
      { name: 'Sumber Jaya', phone: null, note: null },
      owner.storeOwnerId,
    )) as { supplierId: string };
    const items: string[] = [];
    for (const name of ['LCD Redmi Note 10', 'Baterai A12']) {
      const { itemId } = (await owner.runInventory(
        'addItem',
        { name, code: null, fits: [] },
        owner.storeOwnerId,
      )) as { itemId: string };
      await owner.runInventory(
        'countStock',
        { counts: [{ itemId, counted: START }] },
        owner.storeOwnerId,
      );
      items.push(itemId);
    }
    await syncAll();
    const orders: string[] = [];
    const path: string[] = [];

    for (let step = 0; step < STEPS; step += 1) {
      const roll = prng();
      if (roll < 0.15) {
        const lines = items.filter(() => prng() < 0.7).map((itemId) => ({ itemId, qty: upTo(4) }));
        if (lines.length === 0) continue;
        owner.advance(60_000);
        const { orderId } = (await owner.purchasing(
          'draftOrder',
          { supplierId, note: null, lines, place: true },
          owner.storeOwnerId,
        )) as { orderId: string };
        orders.push(orderId);
        path.push(`order ${lines.map((l) => l.qty).join('+')}`);
      } else if (roll < 0.42) {
        const rows = (await Promise.all(orders.map((id) => orderAt(counter, id)))).filter(
          (row): row is OrderDetailRow =>
            row !== null && offeredOrderActions(row.stage, asCounter).includes('receive'),
        );
        if (rows.length === 0) continue;
        const row = pick(rows);
        // Short, in full, or now and then one over: the supplier sent extra.
        const lines = row.lines
          .filter(() => prng() < 0.8)
          .map((line) => ({
            itemId: line.itemId,
            qty:
              Math.max(1, line.qty - line.received) +
              (prng() < 0.15 ? 1 : 0) -
              (prng() < 0.3 ? 1 : 0),
          }))
          .filter((line) => line.qty > 0);
        if (lines.length === 0) continue;
        counter.advance(60_000);
        await counter.purchasing('receiveOrder', { orderId: row.id, lines }, counter.cashierId);
        path.push(`counter receives ${row.orderNumber} ${lines.map((l) => l.qty).join('+')}`);
      } else if (roll < 0.5) {
        const rows = (await Promise.all(orders.map((id) => orderAt(owner, id)))).filter(
          (row): row is OrderDetailRow =>
            row !== null && offeredOrderActions(row.stage, asOwner).includes('cancel'),
        );
        if (rows.length === 0) continue;
        const row = pick(rows);
        owner.advance(60_000);
        await owner.purchasing(
          'cancelOrder',
          { orderId: row.id, reason: 'Tidak jadi' },
          owner.storeOwnerId,
        );
        path.push(`owner cancels ${row.orderNumber}`);
      } else if (roll < 0.58) {
        const choices = (await Promise.all(orders.map((id) => orderAt(owner, id))))
          .filter((row): row is OrderDetailRow => row !== null)
          .flatMap((row) =>
            standingReceipts(row, asOwner)
              .filter((receipt) => receipt.reversible)
              .map((receipt) => [row, receipt] as const),
          );
        if (choices.length === 0) continue;
        const [row, receipt] = pick(choices);
        owner.advance(60_000);
        await owner.purchasing(
          'voidReceipt',
          { orderId: row.id, receiptId: receipt.id, reason: 'Salah catat' },
          owner.storeOwnerId,
        );
        path.push(`owner voids a delivery on ${row.orderNumber}`);
      } else if (roll < 0.75) {
        await push(owner);
        path.push('owner pushes');
      } else if (roll < 0.84) {
        await push(counter);
        path.push('counter pushes');
      } else if (roll < 0.92) {
        await pull(owner);
        path.push('owner pulls');
      } else {
        await pull(counter);
        path.push('counter pulls');
      }
      if (refused.length > 0) {
        problems.push(`seed ${seed}: ${path.join(' > ')} :: refused ${refused.join(', ')}`);
        break;
      }
    }
    if (problems.length > 0) break;

    await syncAll();
    if (refused.length > 0) {
      problems.push(
        `seed ${seed} at the end: ${path.join(' > ')} :: refused ${refused.join(', ')}`,
      );
      break;
    }
    const standing = new Map<string, number>();
    for (const orderId of orders) {
      const read = [owner, counter, server].map(async (h) => (await orderAt(h, orderId))?.stage);
      const stages = await Promise.all(read);
      if (new Set(stages).size !== 1) {
        problems.push(
          `seed ${seed}: ${path.join(' > ')} :: order read apart: ${stages.join(' / ')}`,
        );
      }
      for (const receipt of (await orderAt(server, orderId))!.receipts) {
        if (receipt.voidedAt !== null) continue;
        for (const line of receipt.lines) {
          standing.set(line.itemId, (standing.get(line.itemId) ?? 0) + line.qty);
        }
      }
    }
    for (const itemId of items) {
      const want = START + (standing.get(itemId) ?? 0);
      const seen = await Promise.all([owner, counter, server].map((h) => onHand(h, itemId)));
      if (seen.some((n) => n !== want)) {
        problems.push(`seed ${seed}: ${path.join(' > ')} :: stock ${seen.join('/')}, want ${want}`);
      }
    }
    for (const h of open.splice(0)) await h.close();
  }
  expect(problems).toEqual([]);
});

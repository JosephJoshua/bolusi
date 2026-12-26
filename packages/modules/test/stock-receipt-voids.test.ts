// Voiding a received delivery or Kiriman arrival (owner decision 2026-12-08): an owner takes a
// receipt recorded by mistake back out, with a reason. Its parts leave stock again, the average cost
// is worked out as if it never came, and the order or transfer reads as it did before it. Refused
// while the parts have moved on (taken, counted down, sent), since reversing would leave stock
// below zero.
import { afterEach, beforeAll, describe, expect, test } from 'vitest';

import { DomainError, refusalKeyOf } from '@bolusi/core';
import { initI18n } from '@bolusi/i18n';
import type { SignedOperation } from '@bolusi/schemas';

import enCatalog from '../src/inventory/i18n/en.json' with { type: 'json' };
import idCatalog from '../src/inventory/i18n/id.json' with { type: 'json' };
import { inventoryModule } from '../src/index.js';
import { foldCost, OWN_ITEM, type CostMovement } from '../src/inventory/cost.js';
import { requireReversible } from '../src/inventory/rules.js';
import { registerInventoryCatalog } from '../src/inventory/i18n.js';
import type { TransferDetailRow } from '../src/inventory/index.js';
import type { FlaggedTransferRecord } from '../src/inventory/transfers/flags.js';
import { transferHistory, voidableArrival } from '../src/inventory/transfers/view.js';
import { registerPurchasingCatalog } from '../src/purchasing/i18n.js';
import {
  orderHistory,
  receiptChoiceLabel,
  showsReceived,
  standingReceipts,
} from '../src/purchasing/order-form.js';
import purchasingEn from '../src/purchasing/i18n/en.json' with { type: 'json' };
import purchasingId from '../src/purchasing/i18n/id.json' with { type: 'json' };
import { movementTitle } from '../src/inventory/labels.js';
import type { ItemCostRow, MovementRow } from '../src/inventory/queries.js';
import type { OrderDetailRow } from '../src/purchasing/queries.js';
import { openRepairHarness, type RepairHarness } from './support/repair-harness.js';

beforeAll(() => {
  initI18n({ locale: 'id' });
  registerInventoryCatalog({ id: idCatalog, en: enCatalog });
  registerPurchasingCatalog({ id: purchasingId, en: purchasingEn });
});

/** Whoever may void receipts (owners), or not. */
const owner = { hasPermission: () => true };
const manager = { hasPermission: (id: string) => id !== 'inventory.void_receipt' };

const open: RepairHarness[] = [];
afterEach(async () => {
  for (const h of open.splice(0)) await h.close();
});

async function harness(seed: number): Promise<RepairHarness> {
  const h = await openRepairHarness(seed);
  open.push(h);
  return h;
}

async function expectRefused(p: Promise<unknown>, code: string, refusal?: string): Promise<void> {
  const err = await p.then(
    () => new Error(`expected ${code}, but the call resolved`),
    (e: unknown) => e,
  );
  expect(err).toBeInstanceOf(DomainError);
  expect((err as DomainError).code).toBe(code);
  if (refusal !== undefined) expect(refusalKeyOf(err)).toBe(refusal);
}

async function addItem(h: RepairHarness, name: string, stock = 0): Promise<string> {
  const { itemId } = (await h.runInventory(
    'addItem',
    { name, code: null, fits: [] },
    h.storeOwnerId,
  )) as { itemId: string };
  if (stock > 0) {
    await h.runInventory('countStock', { counts: [{ itemId, counted: stock }] }, h.storeOwnerId);
  }
  return itemId;
}

async function onHand(h: RepairHarness, itemId: string): Promise<number> {
  return (await h.queryInventory('getItem', { itemId }, h.storeOwnerId)).rows[0].onHand as number;
}

async function cost(h: RepairHarness, itemId: string): Promise<ItemCostRow> {
  return (await h.queryInventory('itemCost', { itemId }, h.storeOwnerId)).rows[0] as ItemCostRow;
}

async function order(h: RepairHarness, orderId: string): Promise<OrderDetailRow> {
  return (await h.purchasingQuery('getOrder', { orderId }, h.storeOwnerId))
    .rows[0] as OrderDetailRow;
}

async function history(h: RepairHarness, itemId: string): Promise<MovementRow[]> {
  return (await h.queryInventory('getItem', { itemId }, h.storeOwnerId)).rows[0]
    .movements as MovementRow[];
}

async function lastOp(h: RepairHarness, type: string): Promise<SignedOperation> {
  const ops = (await h.ownOps()).filter((op) => op.type === type);
  return ops[ops.length - 1]!;
}

/** A placed order for 4 LCDs; 2 counted on the shelf, one delivery of 2 at 100.000 in. */
async function received(h: RepairHarness) {
  const { supplierId } = (await h.purchasing(
    'addSupplier',
    { name: 'Sumber Jaya', phone: null, note: null },
    h.storeOwnerId,
  )) as { supplierId: string };
  const lcd = await addItem(h, 'LCD Redmi Note 10 + frame', 2);
  await h.runInventory('setOpeningCost', { itemId: lcd, unitCost: 80_000 }, h.storeOwnerId);
  const { orderId } = (await h.purchasing(
    'draftOrder',
    { supplierId, note: null, lines: [{ itemId: lcd, qty: 4 }], place: true },
    h.storeOwnerId,
  )) as { orderId: string };
  const first = (await h.purchasing(
    'receiveOrder',
    { orderId, lines: [{ itemId: lcd, qty: 2, unitCost: 100_000 }] },
    h.storeOwnerId,
  )) as { receiptId: string };
  return { lcd, orderId, firstReceipt: first.receiptId };
}

describe('voiding a delivery', () => {
  test('its parts leave stock, the average is as before it, the order waits for them again', async () => {
    const h = await harness(7801);
    const { lcd, orderId, firstReceipt } = await received(h);
    // (2 × 80.000 + 2 × 100.000) ÷ 4 = 90.000.
    expect(await cost(h, lcd)).toMatchObject({ average: 90_000 });
    const { receiptId } = (await h.purchasing(
      'receiveOrder',
      { orderId, lines: [{ itemId: lcd, qty: 2, unitCost: 150_000 }] },
      h.storeOwnerId,
    )) as { receiptId: string };
    expect(await onHand(h, lcd)).toBe(6);
    expect((await order(h, orderId)).stage).toBe('received');
    // (4 × 90.000 + 2 × 150.000) ÷ 6 = 110.000.
    expect((await cost(h, lcd)).average).toBe(110_000);

    await h.purchasing(
      'voidReceipt',
      { orderId, receiptId, reason: 'Salah order' },
      h.storeOwnerId,
    );

    expect(await onHand(h, lcd)).toBe(4);
    expect((await cost(h, lcd)).average).toBe(90_000);
    const after = await order(h, orderId);
    expect(after.stage).toBe('partial');
    expect(after.lines[0]!.received).toBe(2);
    const voided = after.receipts.find((r) => r.id === receiptId)!;
    expect(voided).toMatchObject({ voidReason: 'Salah order' });
    expect(voided.voidedAt).not.toBeNull();
    expect(after.receipts.find((r) => r.id === firstReceipt)!.voidedAt).toBeNull();
    // The history keeps the delivery and says it was taken back out.
    const lines = (await history(h, lcd)).map((m) => movementTitle(m));
    expect(lines[0]).toMatch(/dibatalkan/);
    // The order's history keeps the delivery, marked, and the void is an entry of its own, first.
    const entries = orderHistory(after);
    expect(entries[0]).toMatchObject({
      key: `${receiptId}:void`,
      title: 'Penerimaan dibatalkan',
      detail: 'Alasan: Salah order',
      tone: 'danger',
    });
    expect(entries.find((entry) => entry.key === receiptId)).toMatchObject({
      title: 'Diterima: 2\u00a0barang',
      badge: 'Dibatalkan',
    });
    expect(entries.find((entry) => entry.key === firstReceipt)?.badge).toBeUndefined();
    // An owner alone is offered to void the delivery that still stands.
    expect(standingReceipts(after, owner).map((r) => r.id)).toEqual([firstReceipt]);
    expect(standingReceipts(after, manager)).toEqual([]);

    // Voiding the first delivery too: the order waits for all of it, the average is the opening.
    await h.purchasing(
      'voidReceipt',
      { orderId, receiptId: firstReceipt, reason: 'Salah catat' },
      h.storeOwnerId,
    );
    expect(await onHand(h, lcd)).toBe(2);
    const none = await order(h, orderId);
    expect(none.stage).toBe('ordered');
    // Its lines still say how many came, now none: "0 dari 2", not the order's "2 pcs".
    expect(showsReceived(none)).toBe(true);
    expect((await cost(h, lcd)).average).toBe(80_000);
  });

  test('each standing delivery with its parts still in stock is offered, not only the newest', async () => {
    const h = await harness(7806);
    const { lcd, orderId, firstReceipt } = await received(h);
    const { receiptId } = (await h.purchasing(
      'receiveOrder',
      { orderId, lines: [{ itemId: lcd, qty: 3, unitCost: 150_000 }] },
      h.storeOwnerId,
    )) as { receiptId: string };
    const both = await order(h, orderId);
    expect(standingReceipts(both, owner).map((r) => r.id)).toEqual([receiptId, firstReceipt]);
    // The choice names each by when it came and how many it brought, the date and time unsplit.
    expect(both.receipts.map(receiptChoiceLabel)).toEqual([
      expect.stringMatching(/^[^ ]+\u00a0\d\d\.\d\d\u00a0· 3\u00a0barang$/),
      expect.stringMatching(/^[^ ]+\u00a0\d\d\.\d\d\u00a0· 2\u00a0barang$/),
    ]);
    expect(receiptChoiceLabel({ ...both.receipts[0]!, userName: 'Maria Kogoya' })).toMatch(
      /barang\u00a0· Maria\u00a0Kogoya$/,
    );
    expect(standingReceipts(both, manager)).toEqual([]);

    // 7 on the shelf counted down to 2, after both came in: pieces of either may be the missing ones.
    await h.runInventory(
      'countStock',
      { counts: [{ itemId: lcd, counted: 2 }], note: 'Pecah' },
      h.storeOwnerId,
    );
    const counted = await order(h, orderId);
    expect(counted.receipts.map((r) => [r.id, r.reversible])).toEqual([
      [receiptId, false],
      [firstReceipt, false],
    ]);
    // Both still stand, and their page says why they cannot be voided.
    expect(standingReceipts(counted, owner).map((r) => r.id)).toEqual([receiptId, firstReceipt]);
  });

  test('refused once its parts moved on: reversing would leave stock below zero', async () => {
    const h = await harness(7802);
    const { lcd, orderId, firstReceipt } = await received(h);
    // 4 on the shelf, counted down to 1: the delivery's 2 are no longer all there.
    await h.runInventory(
      'countStock',
      { counts: [{ itemId: lcd, counted: 1 }], note: 'Pecah' },
      h.storeOwnerId,
    );
    await expectRefused(
      h.purchasing(
        'voidReceipt',
        { orderId, receiptId: firstReceipt, reason: 'Salah catat' },
        h.storeOwnerId,
      ),
      'VALIDATION_FAILED',
      'inventory.refusal.stockMovedOn',
    );
    expect(await onHand(h, lcd)).toBe(1);
  });

  test('refused once a count found its pieces missing, though as many are in stock', async () => {
    const h = await harness(7811);
    const { lcd, orderId, firstReceipt } = await received(h);
    const voidFirst = () =>
      h.purchasing(
        'voidReceipt',
        { orderId, receiptId: firstReceipt, reason: 'Tidak pernah datang' },
        h.storeOwnerId,
      );
    const reversible = async () =>
      (await order(h, orderId)).receipts.find((r) => r.id === firstReceipt)!.reversible;
    const count = (counted: number) =>
      h.runInventory(
        'countStock',
        { counts: [{ itemId: lcd, counted }], note: 'Dihitung' },
        h.storeOwnerId,
      );
    // The app says 4, but the delivery never came: a count finds the 2 there were.
    await count(2);
    expect(await reversible()).toBe(false);
    await expectRefused(voidFirst(), 'VALIDATION_FAILED', 'inventory.refusal.stockMovedOn');
    expect(await onHand(h, lcd)).toBe(2);
    // Found again: the count says all 4 are there, so the delivery may be voided.
    await count(4);
    expect(await reversible()).toBe(true);
    await voidFirst();
    expect(await onHand(h, lcd)).toBe(2);
  });

  test('an open opname’s count holds a delivery only when made after it, and lower', async () => {
    const h = await harness(7812);
    const { lcd, orderId, firstReceipt } = await received(h);
    const { opnameId } = (await h.runInventory(
      'startOpname',
      { categoryIds: null, note: null },
      h.storeOwnerId,
    )) as { opnameId: string };
    const count = (counted: number) =>
      h.runInventory(
        'countOpname',
        { opnameId, sheetId: null, counts: [{ itemId: lcd, counted }] },
        h.managerId,
      );
    const reversible = async (id: string) =>
      (await order(h, orderId)).receipts.find((r) => r.id === id)!.reversible;
    // All 4 are there.
    await count(4);
    expect(await reversible(firstReceipt)).toBe(true);
    const beforeCounts = h.now();
    h.advance(1_000);
    // Counted at 2: approving would take the other 2 off, so voiding may not as well.
    await count(2);
    expect(await reversible(firstReceipt)).toBe(false);
    await expectRefused(
      h.purchasing(
        'voidReceipt',
        { orderId, receiptId: firstReceipt, reason: 'Salah catat' },
        h.storeOwnerId,
      ),
      'VALIDATION_FAILED',
      'inventory.refusal.stockMovedOn',
    );
    // Voided offline before that count, it stands: the count found what was left after it.
    const judged = (timestamp: number) =>
      requireReversible(
        h.db as never,
        { tenantId: h.tenantId, storeId: h.storeId, timestamp, entityId: 'zz' },
        firstReceipt,
        [{ itemId: lcd, qty: 2 }],
      );
    await judged(beforeCounts);
    await expectRefused(judged(h.now()), 'VALIDATION_FAILED');
    // One that comes in after the count is no part of it.
    const { receiptId } = (await h.purchasing(
      'receiveOrder',
      { orderId, lines: [{ itemId: lcd, qty: 1, unitCost: 100_000 }] },
      h.storeOwnerId,
    )) as { receiptId: string };
    expect(await reversible(receiptId)).toBe(true);
  });

  test('only an owner voids, and only once', async () => {
    const h = await harness(7803);
    const { orderId, firstReceipt } = await received(h);
    for (const userId of [h.managerId, h.cashierId]) {
      await expectRefused(
        h.purchasing(
          'voidReceipt',
          { orderId, receiptId: firstReceipt, reason: 'Salah catat' },
          userId,
        ),
        'PERMISSION_DENIED',
      );
    }
    await h.purchasing(
      'voidReceipt',
      { orderId, receiptId: firstReceipt, reason: 'Salah catat' },
      h.storeOwnerId,
    );
    await expectRefused(
      h.purchasing(
        'voidReceipt',
        { orderId, receiptId: firstReceipt, reason: 'Salah catat' },
        h.ownerId,
      ),
      'VALIDATION_FAILED',
    );
    await expectRefused(
      h.checkRule(await lastOp(h, 'purchasing.receipt_voided')),
      'VALIDATION_FAILED',
      'purchasing.refusal.receiptVoided',
    );
    // Replaying its stock reversal changes nothing: the delivery is out once.
    const reversal = await lastOp(h, 'inventory.receipt_reversed');
    await expectRefused(
      h.checkRule({ ...reversal, entityId: '01920000-0000-7000-8000-0000000f0001' }),
      'VALIDATION_FAILED',
      'inventory.refusal.alreadyRecorded',
    );
  });

  test('a void stands only after its parts left stock, and only with a reason', async () => {
    const h = await harness(7804);
    const { lcd, orderId, firstReceipt } = await received(h);
    const { receiptId } = (await h.purchasing(
      'receiveOrder',
      { orderId, lines: [{ itemId: lcd, qty: 2, unitCost: 150_000 }] },
      h.storeOwnerId,
    )) as { receiptId: string };
    await h.purchasing(
      'voidReceipt',
      { orderId, receiptId, reason: 'Salah order' },
      h.storeOwnerId,
    );
    const ops = await h.ownOps();
    // The parts leave stock first; the void comes after and requires them.
    expect(ops.slice(-2).map((op) => op.type)).toEqual([
      'inventory.receipt_reversed',
      'purchasing.receipt_voided',
    ]);
    const template = ops[ops.length - 1]!;
    // The first delivery still stands: its void sent alone, with nothing taken out, is refused.
    await expectRefused(
      h.checkRule({ ...template, entityId: firstReceipt }),
      'VALIDATION_FAILED',
      'inventory.refusal.notReversed',
    );
    await expectRefused(
      h.checkRule({ ...template, entityId: firstReceipt, payload: { reason: ' ' } }),
      'VALIDATION_FAILED',
      'inventory.refusal.reasonRequired',
    );
    expect(await onHand(h, lcd)).toBe(4);
  });

  test('a voided delivery no longer blocks the opening cost', async () => {
    const h = await harness(7805);
    const { supplierId } = (await h.purchasing(
      'addSupplier',
      { name: 'Sumber Jaya', phone: null, note: null },
      h.storeOwnerId,
    )) as { supplierId: string };
    const lcd = await addItem(h, 'LCD Redmi Note 10 + frame', 2);
    const { orderId } = (await h.purchasing(
      'draftOrder',
      { supplierId, note: null, lines: [{ itemId: lcd, qty: 2 }], place: true },
      h.storeOwnerId,
    )) as { orderId: string };
    const { receiptId } = (await h.purchasing(
      'receiveOrder',
      { orderId, lines: [{ itemId: lcd, qty: 2, unitCost: 100_000 }] },
      h.storeOwnerId,
    )) as { receiptId: string };
    expect((await cost(h, lcd)).openingFrom).toBeNull();
    await h.purchasing(
      'voidReceipt',
      { orderId, receiptId, reason: 'Salah order' },
      h.storeOwnerId,
    );
    expect((await cost(h, lcd)).openingFrom).not.toBeNull();
    await h.runInventory('setOpeningCost', { itemId: lcd, unitCost: 80_000 }, h.storeOwnerId);
    expect((await cost(h, lcd)).average).toBe(80_000);
  });
});

describe('the cost fold of a voided receipt', () => {
  const move = (
    id: string,
    at: number,
    kind: CostMovement['kind'],
    qty: number,
    extra: Partial<CostMovement> = {},
  ): CostMovement => ({
    id,
    at,
    kind,
    qty,
    place: 'stock',
    fromPlace: null,
    counted: null,
    unitCost: null,
    useKind: null,
    useId: null,
    ...extra,
  });

  test('neither its price nor its missing price counts; its parts move only', () => {
    const source = { useKind: 'purchase_receipt', useId: 'r2' };
    const fold = foldCost(
      [
        move('a', 1, 'received', 4, { unitCost: 100, useKind: 'purchase_receipt', useId: 'r1' }),
        move('b', 2, 'received', 4, { unitCost: 200, ...source }),
        move('c', 3, 'taken', -1),
        move('d', 4, 'reversed', -4, source),
        move('e', 5, 'received', 2, { useKind: 'purchase_receipt', useId: 'r3' }),
        move('f', 6, 'reversed', -2, { useKind: 'purchase_receipt', useId: 'r3' }),
      ],
      OWN_ITEM,
    );
    expect(fold.average).toBe(100);
    expect(fold.unpriced).toBe(0);
    expect(fold.at.get('c')).toBe(100);
  });
});

/** Two stores of one business, one phone each; store A sends 5 LCDs to store B. */
async function sentTransfer(seed: number) {
  const a = await openRepairHarness(seed);
  open.push(a);
  const b = await openRepairHarness(seed + 1, {
    tenantId: a.tenantId,
    storeId: '01920000-0000-7000-8000-00000000b0b0',
    users: [a.cashierId, a.technicianId, a.technician2Id, a.zeroUserId, a.ownerId, a.storeOwnerId],
  });
  open.push(b);
  const seen = new Map<RepairHarness, Set<string>>([
    [a, new Set()],
    [b, new Set()],
  ]);
  let seq = 1;
  const sync = async (from: RepairHarness, to: RepairHarness) => {
    for (const op of await from.ownOps()) {
      const declared = inventoryModule.operations[op.type];
      const reaches = op.storeId === null || declared?.otherStore?.(op.payload) === to.storeId;
      if (!reaches || seen.get(to)!.has(op.id)) continue;
      seen.get(to)!.add(op.id);
      await to.deliverPulled(op, seq++);
    }
  };
  const lcd = await addItem(a, 'LCD Redmi Note 10 + frame', 10);
  const { transferId } = (await a.runInventory(
    'sendTransfer',
    { toStoreId: b.storeId, note: null, lines: [{ itemId: lcd, qty: 5 }] },
    a.storeOwnerId,
  )) as { transferId: string };
  await sync(a, b);
  const { arrivalId } = (await b.runInventory(
    'receiveTransfer',
    { transferId, lines: [{ itemId: lcd, qty: 5 }], note: null },
    b.storeOwnerId,
  )) as { arrivalId: string };
  await sync(b, a);
  return { a, b, sync, lcd, transferId, arrivalId };
}

async function transfer(h: RepairHarness, transferId: string): Promise<TransferDetailRow> {
  return (await h.queryInventory('getTransfer', { transferId }, h.storeOwnerId))
    .rows[0] as TransferDetailRow;
}

describe('voiding a Kiriman arrival', () => {
  test('its parts leave the receiving store and the transfer waits for them on both sides', async () => {
    const { a, b, sync, lcd, transferId, arrivalId } = await sentTransfer(7811);
    expect((await transfer(b, transferId)).stage).toBe('done');
    expect(voidableArrival(await transfer(b, transferId), owner)?.id).toBe(arrivalId);
    expect(voidableArrival(await transfer(a, transferId), owner)).toBeNull();
    await b.runInventory(
      'voidTransferArrival',
      { transferId, arrivalId, reason: 'Salah toko' },
      b.ownerId,
    );
    await sync(b, a);
    expect(await onHand(b, lcd)).toBe(0);
    expect(await onHand(a, lcd)).toBe(5);
    for (const phone of [a, b]) {
      const row = await transfer(phone, transferId);
      expect(row.stage).toBe('sent');
      expect(row.arrivals[0]).toMatchObject({ voidReason: 'Salah toko' });
    }
    const voidedRow = await transfer(b, transferId);
    // Flagged for the business owner: Perlu dicek names what it had counted in and who received it.
    const flagged = (
      await b.queryInventory('flaggedTransferRecords', { ids: [arrivalId] }, b.storeOwnerId)
    ).rows as FlaggedTransferRecord[];
    expect(flagged).toMatchObject([
      { kind: 'arrivalVoided', transferId, lines: [{ qty: 5 }], reason: 'Salah toko' },
    ]);
    expect(flagged[0]!.arrivedAt).not.toBeNull();
    const entries = transferHistory(voidedRow, []);
    expect(entries[0]).toMatchObject({
      key: `${arrivalId}:void`,
      title: 'Penerimaan dibatalkan',
      detail: 'Alasan: Salah toko',
      tone: 'danger',
    });
    expect(entries.find((entry) => entry.key === arrivalId)).toMatchObject({
      title: 'Diterima: 5 pcs',
      badge: 'Dibatalkan',
    });
    expect(voidableArrival(voidedRow, owner)).toBeNull();
    // It can be counted in again, as it really arrives.
    await b.runInventory(
      'receiveTransfer',
      { transferId, lines: [{ itemId: lcd, qty: 5 }], note: null },
      b.storeOwnerId,
    );
    expect(await onHand(b, lcd)).toBe(5);
    expect((await transfer(b, transferId)).stage).toBe('done');
  });

  test('refused once the parts moved on, and for anyone but an owner', async () => {
    const { b, lcd, transferId, arrivalId } = await sentTransfer(7813);
    await expectRefused(
      b.runInventory(
        'voidTransferArrival',
        { transferId, arrivalId, reason: 'Salah catat' },
        b.managerId,
      ),
      'PERMISSION_DENIED',
    );
    await b.runInventory(
      'countStock',
      { counts: [{ itemId: lcd, counted: 3 }], note: 'Hilang' },
      b.storeOwnerId,
    );
    await expectRefused(
      b.runInventory(
        'voidTransferArrival',
        { transferId, arrivalId, reason: 'Salah catat' },
        b.storeOwnerId,
      ),
      'VALIDATION_FAILED',
      'inventory.refusal.stockMovedOn',
    );
  });
});

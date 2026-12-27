// Titip jual (product-scope.md, 2026-12-16): goods a supplier leaves at the store, paid only when
// they are gone. An item is the business's own or one supplier's; what is owed is read from the
// stock movements at the payout in force when each piece left, and stands beside the supplier's
// bills. These tests pin the maths, every rule's refusal, who reads what, and the offline orderings.
import { afterEach, beforeAll, describe, expect, test } from 'vitest';

import { DomainError, refusalKeyOf } from '@bolusi/core';
import { initI18n } from '@bolusi/i18n';
import type { SignedOperation } from '@bolusi/schemas';

import inventoryEn from '../src/inventory/i18n/en.json' with { type: 'json' };
import inventoryId from '../src/inventory/i18n/id.json' with { type: 'json' };
import purchasingEn from '../src/purchasing/i18n/en.json' with { type: 'json' };
import purchasingId from '../src/purchasing/i18n/id.json' with { type: 'json' };
import { consignmentEntries, consignmentOwed } from '../src/inventory/consignment-owed.js';
import {
  foldCost,
  heldBefore,
  OWN_ITEM,
  type ConsignmentTerm,
  type CostMovement,
} from '../src/inventory/cost.js';
import { registerInventoryCatalog } from '../src/inventory/i18n.js';
import { movementTitle } from '../src/inventory/labels.js';
import type { ItemCostRow, ItemRow } from '../src/inventory/queries.js';
import type { SupplierConsignmentRow } from '../src/purchasing/consignment/queries.js';
import { whatsAppLink } from '../src/shared/whatsapp.js';
import { statementMessage } from '../src/purchasing/consignment-message.js';
import { consignmentSoldLine } from '../src/purchasing/consignment-page.js';
import { registerPurchasingCatalog } from '../src/purchasing/i18n.js';
import { consignmentBalance, storeBalances } from '../src/purchasing/payments/balances.js';
import { judgedStore } from './support/judged-store.js';
import { intake, openRepairHarness, type RepairHarness } from './support/repair-harness.js';

beforeAll(() => {
  initI18n({ locale: 'id' });
  registerInventoryCatalog({ id: inventoryId, en: inventoryEn });
  registerPurchasingCatalog({ id: purchasingId, en: purchasingEn });
});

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
  if (refusal !== undefined) expect(refusalKeyOf(err)?.split('.').pop()).toBe(refusal);
}

// ── The fold: what a piece is owed at ──────────────────────────────────────────────────────────

const SUP = 'sup-a';
const T0 = 1_000_000;

function movement(
  id: string,
  at: number,
  over: Partial<CostMovement> & Pick<CostMovement, 'kind' | 'qty'>,
): CostMovement {
  return {
    id,
    at,
    place: 'stock',
    fromPlace: null,
    counted: null,
    unitCost: null,
    useKind: null,
    useId: null,
    ...over,
  };
}

const terms = (...list: [at: number, payout: number | null][]): ConsignmentTerm[] =>
  list.map(([at, payout], i) => ({
    id: `term-${String(i)}`,
    at,
    supplierId: payout === null ? null : SUP,
    payout,
  }));

/** What the movements came to owe each supplier, as consignment-owed.ts adds it up. */
function owedBy(movements: CostMovement[], itemTerms: ConsignmentTerm[]): Map<string, number> {
  const fold = foldCost(movements, itemTerms);
  const owed = new Map<string, number>();
  for (const parts of fold.owed.values()) {
    for (const part of parts) {
      owed.set(part.supplierId, (owed.get(part.supplierId) ?? 0) + part.amount);
    }
  }
  return owed;
}

const owedOf = (movements: CostMovement[], itemTerms: ConsignmentTerm[]): number =>
  owedBy(movements, itemTerms).get(SUP) ?? 0;

/** What Laba rugi counts as the cost of the pieces: the fold's `moved`, added up. */
function costOf(movements: CostMovement[], itemTerms: ConsignmentTerm[]): number {
  const fold = foldCost(movements, itemTerms);
  return movements.reduce((sum, m) => sum - (fold.moved.get(m.id) ?? 0), 0);
}

describe('what a Titip jual piece is owed at', () => {
  const receipt = movement('m1', T0 + 10, {
    kind: 'received',
    qty: 10,
    useKind: 'consignment_receipt',
    useId: 'v1',
  });
  const sale = (id: string, at: number, qty: number) =>
    movement(id, at, { kind: 'sold', qty: -qty, useKind: 'sale', useId: `s-${id}` });

  test('a receipt owes nothing and is worth nothing; a sale owes the payout a piece', () => {
    const list = [receipt, sale('m2', T0 + 20, 3)];
    const fold = foldCost(list, terms([T0, 15_000]));
    expect(fold.moved.get('m1')).toBe(0);
    expect(fold.moved.get('m2')).toBe(-45_000);
    expect(fold.at.get('m2')).toBe(15_000);
    // Not the store's goods: nothing of it is an asset.
    expect(fold.value).toBe(0);
    expect(fold.unpriced).toBe(0);
    // The cost a price is checked against is the payout.
    expect(fold.average).toBe(15_000);
    expect(heldBefore(list, fold, Number.MAX_SAFE_INTEGER).usable).toBe(0);
    expect(owedOf(list, terms([T0, 15_000]))).toBe(45_000);
  });

  test('a new payout counts only for pieces that leave after it is set', () => {
    const list = [receipt, sale('m2', T0 + 20, 2), sale('m3', T0 + 40, 2)];
    const itemTerms = terms([T0, 15_000], [T0 + 30, 18_000]);
    const fold = foldCost(list, itemTerms);
    expect(fold.moved.get('m2')).toBe(-30_000);
    expect(fold.moved.get('m3')).toBe(-36_000);
    expect(owedOf(list, itemTerms)).toBe(66_000);
    expect(fold.average).toBe(18_000);
  });

  test('a cancelled sale un-owes; a servisan take owes and a put-back un-owes', () => {
    const list = [
      receipt,
      sale('m2', T0 + 20, 3),
      movement('m3', T0 + 30, { kind: 'sold', qty: 1, useKind: 'sale', useId: 's-m2' }),
      movement('m4', T0 + 40, { kind: 'taken', qty: -2, useKind: 'repair_ticket', useId: 't1' }),
      movement('m5', T0 + 50, { kind: 'put_back', qty: 1, useKind: 'repair_ticket', useId: 't1' }),
    ];
    expect(owedOf(list, terms([T0, 10_000]))).toBe((3 - 1 + 2 - 1) * 10_000);
  });

  test('a count that finds fewer owes the missing pieces; one that finds more un-owes them', () => {
    const down = movement('m2', T0 + 20, { kind: 'counted', qty: -2, counted: 8 });
    const up = movement('m3', T0 + 30, { kind: 'counted', qty: 1, counted: 9 });
    expect(owedOf([receipt, down], terms([T0, 12_000]))).toBe(24_000);
    expect(owedOf([receipt, down, up], terms([T0, 12_000]))).toBe(12_000);
  });

  test('a count that finds more than was ever missing is never the supplier’s debt to the store', () => {
    const itemTerms = terms([T0, 12_000]);
    const extra = movement('m2', T0 + 20, { kind: 'counted', qty: 2, counted: 12 });
    expect(owedOf([receipt, extra], itemTerms)).toBe(0);
    expect(foldCost([receipt, extra], itemTerms).moved.get('m2')).toBe(0);
    // One missing, then three found: only the one that was put on comes off.
    const down = movement('m3', T0 + 30, { kind: 'counted', qty: -1, counted: 11 });
    const up = movement('m4', T0 + 40, { kind: 'counted', qty: 3, counted: 14 });
    const list = [receipt, extra, down, up];
    expect(owedOf([receipt, extra, down], itemTerms)).toBe(12_000);
    expect(owedOf(list, itemTerms)).toBe(0);
    // A sale after it still owes in full: the surplus is no credit to draw on.
    const sold = sale('m5', T0 + 50, 2);
    expect(owedOf([...list, sold], itemTerms)).toBe(24_000);
    // What Laba rugi counts as cost is what the store owes, to the rupiah.
    expect(costOf([...list, sold], itemTerms)).toBe(24_000);
    // A shortage counted at the old payout comes off at that payout after a raise.
    const raised = terms([T0, 12_000], [T0 + 35, 20_000]);
    expect(owedOf(list, raised)).toBe(0);
  });

  test('a piece that comes back takes off what it put on, after a raise or a cut', () => {
    const back = movement('m3', T0 + 40, { kind: 'sold', qty: 1, useKind: 'sale', useId: 's-m2' });
    const list = [receipt, sale('m2', T0 + 20, 3), back];
    expect(owedOf(list, terms([T0, 15_000], [T0 + 30, 18_000]))).toBe(30_000);
    expect(owedOf(list, terms([T0, 15_000], [T0 + 30, 10_000]))).toBe(30_000);
    expect(costOf(list, terms([T0, 15_000], [T0 + 30, 10_000]))).toBe(30_000);
    // Everything back: nothing owed, whatever the payout is now.
    const all = movement('m4', T0 + 50, { kind: 'sold', qty: 2, useKind: 'sale', useId: 's-m2' });
    expect(owedOf([...list, all], terms([T0, 15_000], [T0 + 30, 99_000]))).toBe(0);
  });

  test('pieces put back on a servisan come off in the order they were taken', () => {
    const use = { useKind: 'repair_ticket', useId: 't1' };
    const list = [
      receipt,
      movement('m2', T0 + 20, { kind: 'taken', qty: -1, ...use }),
      movement('m3', T0 + 40, { kind: 'taken', qty: -1, ...use }),
      movement('m4', T0 + 50, { kind: 'put_back', qty: 1, ...use }),
    ];
    const itemTerms = terms([T0, 15_000], [T0 + 30, 18_000]);
    // The first piece taken (Rp 15.000) is the one that comes off.
    expect(owedOf(list, itemTerms)).toBe(18_000);
    const second = movement('m5', T0 + 60, { kind: 'put_back', qty: 1, ...use });
    expect(owedOf([...list, second], itemTerms)).toBe(0);
    // A put-back with no take behind it takes nothing off.
    const stray = movement('m6', T0 + 70, { kind: 'put_back', qty: 1, ...use });
    expect(owedOf([...list, second, stray], itemTerms)).toBe(0);
  });

  test('after the item changes supplier, a returned piece comes off the supplier it was owed to', () => {
    const OTHER = 'sup-b';
    const itemTerms: ConsignmentTerm[] = [
      { id: 't0', at: T0, supplierId: SUP, payout: 15_000 },
      { id: 't1', at: T0 + 40, supplierId: OTHER, payout: 20_000 },
    ];
    const list = [
      receipt,
      sale('m2', T0 + 20, 2),
      movement('m3', T0 + 30, {
        kind: 'sent',
        qty: -8,
        useKind: 'consignment_return',
        useId: 'v2',
      }),
      movement('m4', T0 + 50, {
        kind: 'received',
        qty: 5,
        useKind: 'consignment_receipt',
        useId: 'v3',
      }),
      movement('m5', T0 + 60, { kind: 'sold', qty: 1, useKind: 'sale', useId: 's-m2' }),
      sale('m6', T0 + 70, 1),
    ];
    const owed = owedBy(list, itemTerms);
    expect(owed.get(SUP)).toBe(15_000);
    expect(owed.get(OTHER)).toBe(20_000);
    expect(costOf(list, itemTerms)).toBe(35_000);
  });

  test('whose goods a piece was is what the server recorded, never the phone’s clock', () => {
    const itemTerms = terms([T0, 15_000], [T0 + 30, 18_000]);
    // A phone whose clock runs behind: its sale reads as before the item was Titip jual.
    const behind = { ...sale('m2', T0 - 500, 2), consignedBy: SUP };
    const judgedReceipt = { ...receipt, consignedBy: SUP };
    expect(owedOf([judgedReceipt, behind], itemTerms)).toBe(30_000);
    expect(owedOf([receipt, sale('m2', T0 - 500, 2)], itemTerms)).toBe(0);
    // A phone whose clock runs ahead sold the store's own pieces "after" the terms.
    const bought = movement('m0', T0 - 100, {
      kind: 'received',
      qty: 2,
      unitCost: 9_000,
      consignedBy: null,
    });
    const ahead = { ...sale('m00', T0 + 500, 2), consignedBy: null };
    const fold = foldCost([bought, ahead], itemTerms);
    expect(fold.owed.size).toBe(0);
    expect(fold.moved.get('m00')).toBe(-18_000);
    // The same sale as its own phone reads it before the server answers: by the terms then.
    expect(owedOf([bought, sale('m00', T0 + 500, 2)], itemTerms)).toBe(36_000);
  });

  test('terms dated back under a sale the server judged as own change nothing', () => {
    const bought = movement('m0', T0 + 5, {
      kind: 'received',
      qty: 2,
      unitCost: 9_000,
      consignedBy: null,
    });
    const sold = { ...sale('m00', T0 + 20, 2), consignedBy: null };
    // The terms claim a time before both.
    const fold = foldCost([bought, sold], terms([T0, 15_000]));
    expect(fold.owed.size).toBe(0);
    expect(fold.consigned.size).toBe(0);
    expect(fold.moved.get('m00')).toBe(-18_000);
  });

  test('pieces taken back, set aside in Rusak or sent to another store owe nothing', () => {
    const list = [
      receipt,
      movement('m2', T0 + 20, { kind: 'moved', qty: 2, place: 'rusak', fromPlace: 'stock' }),
      movement('m3', T0 + 30, {
        kind: 'sent',
        qty: -2,
        place: 'rusak',
        useKind: 'consignment_return',
        useId: 'v2',
      }),
      movement('m4', T0 + 40, { kind: 'sent', qty: -3, useKind: 'transfer', useId: 'k1' }),
      movement('m5', T0 + 50, {
        kind: 'sent',
        qty: -1,
        useKind: 'consignment_return',
        useId: 'v3',
      }),
    ];
    const fold = foldCost(list, terms([T0, 20_000]));
    for (const m of list) expect(fold.moved.get(m.id)).toBe(0);
    expect(owedOf(list, terms([T0, 20_000]))).toBe(0);
  });

  test('pieces that left while the item was the store’s own keep their bought cost', () => {
    const bought = movement('m0', T0 - 100, { kind: 'received', qty: 2, unitCost: 9_000 });
    const sold = movement('m00', T0 - 50, {
      kind: 'sold',
      qty: -2,
      useKind: 'sale',
      useId: 's0',
    });
    const list = [bought, sold, receipt, sale('m2', T0 + 20, 1)];
    const fold = foldCost(list, terms([T0, 15_000]));
    expect(fold.moved.get('m00')).toBe(-18_000);
    expect(fold.consigned.has('m00')).toBe(false);
    expect(fold.consigned.get('m2')).toBe(SUP);
    expect(owedOf(list, terms([T0, 15_000]))).toBe(15_000);
  });

  test('an item made the store’s own again owes nothing for what leaves after', () => {
    const list = [
      receipt,
      sale('m2', T0 + 20, 10),
      movement('m3', T0 + 60, { kind: 'received', qty: 4, unitCost: 7_000 }),
      sale('m4', T0 + 70, 1),
    ];
    const itemTerms = terms([T0, 15_000], [T0 + 50, null]);
    const fold = foldCost(list, itemTerms);
    expect(owedOf(list, itemTerms)).toBe(150_000);
    expect(fold.consigned.has('m4')).toBe(false);
    expect(fold.moved.get('m4')).toBe(-7_000);
    expect(fold.average).toBe(7_000);
    expect(fold.value).toBe(21_000);
  });

  test('an item that never was Titip jual folds as before', () => {
    const list = [
      movement('a', 1, { kind: 'received', qty: 2, unitCost: 100 }),
      movement('b', 2, { kind: 'sold', qty: -1, useKind: 'sale', useId: 's' }),
    ];
    const fold = foldCost(list, OWN_ITEM);
    expect(fold.consigned.size).toBe(0);
    expect(fold.value).toBe(100);
  });
});

describe('Titip jual money', () => {
  test('what is owed is what the pieces come to less what was paid for Titip jual', () => {
    expect(consignmentBalance(90_000, 60_000)).toEqual({
      total: 90_000,
      paid: 60_000,
      owed: 30_000,
      ahead: 0,
    });
  });

  test('paid beyond what is owed waits for the next pieces; it is never below nothing owed', () => {
    expect(consignmentBalance(40_000, 60_000)).toEqual({
      total: 40_000,
      paid: 60_000,
      owed: 0,
      ahead: 20_000,
    });
    expect(consignmentBalance(0, 0)).toEqual({ total: 0, paid: 0, owed: 0, ahead: 0 });
  });
});

// ── The shop ───────────────────────────────────────────────────────────────────────────────────

async function addSupplier(h: RepairHarness, name = 'Toko Abadi'): Promise<string> {
  return (
    (await h.purchasing('addSupplier', { name, phone: null, note: null }, h.storeOwnerId)) as {
      supplierId: string;
    }
  ).supplierId;
}

async function addItem(h: RepairHarness, name: string, price: number | null = 30_000) {
  const { itemId } = (await h.runInventory(
    'addItem',
    { name, code: null, fits: [] },
    h.storeOwnerId,
  )) as { itemId: string };
  if (price !== null) {
    await h.sales('setPrices', { itemId, prices: [{ categoryId: h.tenantId, price }] }, h.ownerId);
  }
  return itemId;
}

const consign = (
  h: RepairHarness,
  itemId: string,
  supplierId: string | null,
  payout = 15_000,
  userId = h.ownerId,
) =>
  h.runInventory(
    'setConsignment',
    { itemId, terms: supplierId === null ? null : { supplierId, payout } },
    userId,
  );

const receive = (
  h: RepairHarness,
  supplierId: string,
  lines: { itemId: string; qty: number }[],
  userId = h.cashierId,
) => h.purchasing('receiveConsignment', { supplierId, note: null, lines }, userId);

const takeBack = (
  h: RepairHarness,
  supplierId: string,
  lines: { itemId: string; qty: number; place: 'stock' | 'rusak' }[],
  userId = h.cashierId,
) => h.purchasing('takeBackConsignment', { supplierId, note: null, lines }, userId);

async function sell(h: RepairHarness, itemId: string, qty: number, price = 30_000) {
  return (await h.sales(
    'recordSale',
    {
      customerId: null,
      lines: [{ itemId, qty }],
      payments: [{ account: 'cash', amount: qty * price, tendered: qty * price }],
    },
    h.cashierId,
  )) as { saleId: string };
}

async function item(h: RepairHarness, itemId: string, userId = h.cashierId): Promise<ItemRow> {
  return (await h.queryInventory('getItem', { itemId }, userId)).rows[0] as ItemRow;
}

async function statement(
  h: RepairHarness,
  supplierId: string,
  userId = h.ownerId,
  since: 'lastPayment' | 'unpaid' | 'start' | number = 'lastPayment',
): Promise<SupplierConsignmentRow> {
  return (await h.purchasingQuery('supplierConsignment', { supplierId, since }, userId))
    .rows[0] as SupplierConsignmentRow;
}

async function owed(h: RepairHarness, supplierId: string): Promise<number> {
  const map = await consignmentOwed(h.db as never, { tenantId: h.tenantId, storeId: h.storeId });
  return map.get(supplierId) ?? 0;
}

async function ops(h: RepairHarness, type: string): Promise<SignedOperation[]> {
  return (await h.ownOps()).filter((op) => op.type === type);
}

/** A supplier with one Titip jual item at Rp 15.000 a piece, ten of them on the shelf. */
async function shop(h: RepairHarness, pieces = 10) {
  const supplierId = await addSupplier(h);
  const itemId = await addItem(h, 'Kabel data Type-C');
  await consign(h, itemId, supplierId);
  if (pieces > 0) await receive(h, supplierId, [{ itemId, qty: pieces }]);
  return { supplierId, itemId };
}

describe('making an item Titip jual', () => {
  test('an owner names the supplier and the payout; both records are written together', async () => {
    const h = await harness(11);
    const supplierId = await addSupplier(h);
    const itemId = await addItem(h, 'Kabel data Type-C');
    await consign(h, itemId, supplierId, 15_000);
    expect((await item(h, itemId)).consignedBy).toBe(supplierId);
    const [flag] = await ops(h, 'inventory.item_consigned');
    const [priced] = await ops(h, 'inventory.consignment_priced');
    expect(flag!.payload).toEqual({ supplierId });
    expect(priced!.payload).toEqual({ supplierId, payout: 15_000 });
    const cost = (await h.queryInventory('itemCost', { itemId }, h.ownerId)).rows[0] as ItemCostRow;
    expect(cost.consignment).toMatchObject({ supplierId, payout: 15_000 });
    expect(cost.average).toBe(15_000);
  });

  test('only who holds "Atur titip jual" may: not a cashier, a manager or a technician', async () => {
    const h = await harness(12);
    const supplierId = await addSupplier(h);
    const itemId = await addItem(h, 'Kabel data Type-C');
    for (const userId of [h.cashierId, h.managerId, h.technicianId]) {
      await expectRefused(consign(h, itemId, supplierId, 15_000, userId), 'PERMISSION_DENIED');
    }
    expect((await item(h, itemId)).consignedBy).toBeNull();
  });

  test('refused for a supplier the business does not keep, for Jasa and for a payout of nothing', async () => {
    const h = await harness(13);
    const supplierId = await addSupplier(h);
    const itemId = await addItem(h, 'Kabel data Type-C');
    await expectRefused(
      consign(h, itemId, '01920000-0000-7000-8000-00000000dead'),
      'ENTITY_NOT_FOUND',
      'supplierNotFound',
    );
    await expectRefused(consign(h, itemId, supplierId, 0), 'VALIDATION_FAILED');
    const { categoryId } = (await h.runInventory(
      'addCategory',
      { name: 'Jasa', isPart: false, service: true, fields: [], nameFormat: 'Jasa' },
      h.ownerId,
    )) as { categoryId: string };
    const { itemId: jasa } = (await h.runInventory(
      'addItem',
      { name: 'Pasang tempered glass', code: null, fits: [], categoryId },
      h.ownerId,
    )) as { itemId: string };
    await expectRefused(consign(h, jasa, supplierId), 'VALIDATION_FAILED', 'serviceNoStock');
  });

  test('refused while the store holds any: own goods cannot turn into owed ones', async () => {
    const h = await harness(14);
    const supplierId = await addSupplier(h);
    const itemId = await addItem(h, 'Kabel data Type-C');
    await h.runInventory('countStock', { counts: [{ itemId, counted: 2 }] }, h.storeOwnerId);
    await expectRefused(consign(h, itemId, supplierId), 'INVALID_TRANSITION', 'consignmentHeld');
    // Also while the only pieces are set aside in Rusak.
    await h.runInventory(
      'moveToRusak',
      { itemId, qty: 2, note: 'Pecah', cause: 'store' },
      h.storeOwnerId,
    );
    await expectRefused(consign(h, itemId, supplierId), 'INVALID_TRANSITION', 'consignmentHeld');
    expect((await item(h, itemId)).consignedBy).toBeNull();
  });

  test('refused back to the store’s own, or to another supplier, while any is held; the payout may change', async () => {
    const h = await harness(15);
    const { supplierId, itemId } = await shop(h, 4);
    const other = await addSupplier(h, 'Sumber Jaya');
    await expectRefused(consign(h, itemId, null), 'INVALID_TRANSITION', 'consignmentHeld');
    await expectRefused(consign(h, itemId, other), 'INVALID_TRANSITION', 'consignmentHeld');
    await consign(h, itemId, supplierId, 17_500);
    const cost = (await h.queryInventory('itemCost', { itemId }, h.ownerId)).rows[0] as ItemCostRow;
    expect(cost.consignment?.payout).toBe(17_500);
    // Once every piece is gone it can change hands.
    await takeBack(h, supplierId, [{ itemId, qty: 4, place: 'stock' }]);
    await consign(h, itemId, null);
    expect((await item(h, itemId)).consignedBy).toBeNull();
  });

  test('the server refuses a change while another store of the business holds pieces', async () => {
    const h = await harness(16);
    const supplierId = await addSupplier(h);
    const itemId = await addItem(h, 'Kabel data Type-C');
    await consign(h, itemId, supplierId);
    // This device's store holds none; the server also sees another store's shelf.
    await h.db
      .insertInto('inventoryMovements')
      .values({
        id: '01920000-0000-7000-8000-0000000000aa',
        tenantId: h.tenantId,
        storeId: '01920000-0000-7000-8000-0000000000bb',
        itemId,
        kind: 'received',
        place: 'stock',
        fromPlace: null,
        qty: 3,
        counted: null,
        useKind: 'consignment_receipt',
        useId: '01920000-0000-7000-8000-0000000000cc',
        useLabel: 'Toko Abadi',
        note: null,
        photoJson: null,
        userId: h.cashierId,
        at: h.now(),
      } as never)
      .execute();
    await expectRefused(consign(h, itemId, null), 'INVALID_TRANSITION', 'consignmentHeld');
  });

  test('a payout written for another supplier than the item’s is refused', async () => {
    const h = await harness(17);
    const { supplierId, itemId } = await shop(h, 0);
    const other = await addSupplier(h, 'Sumber Jaya');
    const [priced] = await ops(h, 'inventory.consignment_priced');
    const forged = {
      ...priced!,
      id: '01920000-0000-7000-8000-0000000000f1',
      payload: { supplierId: other, payout: 1 },
    } as SignedOperation;
    await expectRefused(h.checkRule(forged), 'VALIDATION_FAILED', 'consignmentMismatch');
    expect(supplierId).not.toBe(other);
    expect((await item(h, itemId)).consignedBy).toBe(supplierId);
  });
});

describe('Terima barang titip jual', () => {
  test('adds stock with no cost, no bill and nothing owed; a cashier may count it in', async () => {
    const h = await harness(21);
    const { supplierId, itemId } = await shop(h, 10);
    expect((await item(h, itemId)).onHand).toBe(10);
    expect(await owed(h, supplierId)).toBe(0);
    const bills = await h.db.selectFrom('purchasingBills').select('id').execute();
    expect(bills).toEqual([]);
    const costs = await h.db.selectFrom('inventoryCosts').select('movementId').execute();
    expect(costs).toEqual([]);
    const detail = (await h.queryInventory('getItem', { itemId }, h.cashierId)).rows[0] as {
      movements: Parameters<typeof movementTitle>[0][];
    };
    expect(movementTitle(detail.movements[0]!)).toBe('Titip jual dari Toko Abadi');
  });

  test('refused for who may not receive deliveries', async () => {
    const h = await harness(22);
    const { supplierId, itemId } = await shop(h, 0);
    await expectRefused(
      receive(h, supplierId, [{ itemId, qty: 1 }], h.technicianId),
      'PERMISSION_DENIED',
    );
  });

  test('refused for the store’s own item and for another supplier’s Titip jual', async () => {
    const h = await harness(23);
    const { supplierId, itemId } = await shop(h, 0);
    const own = await addItem(h, 'LCD Redmi Note 10');
    const other = await addSupplier(h, 'Sumber Jaya');
    await expectRefused(
      receive(h, supplierId, [{ itemId: own, qty: 1 }]),
      'VALIDATION_FAILED',
      'notConsignedHere',
    );
    await expectRefused(
      receive(h, other, [{ itemId, qty: 1 }]),
      'VALIDATION_FAILED',
      'notConsignedHere',
    );
    expect((await item(h, itemId)).onHand).toBe(0);
  });

  test('a stock movement that names a visit it is not on is refused', async () => {
    const h = await harness(24);
    const { itemId } = await shop(h, 5);
    const [moved] = await ops(h, 'inventory.stock_received');
    const more = {
      ...moved!,
      id: '01920000-0000-7000-8000-0000000000f2',
      entityId: '01920000-0000-7000-8000-0000000000f3',
      payload: { ...(moved!.payload as object), qty: 50 },
    } as SignedOperation;
    await expectRefused(h.checkRule(more), 'VALIDATION_FAILED');
    expect((await item(h, itemId)).onHand).toBe(5);
  });

  test('bought goods and Titip jual stay apart: no order, bill or priced receipt for a Titip jual item', async () => {
    const h = await harness(25);
    const { supplierId, itemId } = await shop(h, 3);
    await expectRefused(
      h.purchasing(
        'draftOrder',
        { supplierId, note: null, lines: [{ itemId, qty: 2 }] },
        h.storeOwnerId,
      ),
      'VALIDATION_FAILED',
      'consignedItem',
    );
    // Nor a bill: it would be owed twice, once as a nota and once as it sells.
    await expectRefused(
      h.purchasing(
        'recordBill',
        {
          supplierId,
          orderId: null,
          supplierRef: 'INV-1',
          billedOn: Date.UTC(2026, 11, 1),
          dueOn: null,
          lines: [{ itemId, qty: 2, unitPrice: 15_000 }],
        },
        h.storeOwnerId,
      ),
      'VALIDATION_FAILED',
      'consignedItem',
    );
    // Its pieces carry no bought cost either.
    const [moved] = await ops(h, 'inventory.stock_received');
    await expectRefused(
      h.runInventory(
        'priceStock',
        { movementId: moved!.entityId, unitCost: 9_000 },
        h.storeOwnerId,
      ),
      'VALIDATION_FAILED',
      'consignedItem',
    );
  });
});

describe('what the store owes for Titip jual', () => {
  test('a sale owes the payout a piece; cancelling the sale owes it no longer', async () => {
    const h = await harness(31);
    const { supplierId, itemId } = await shop(h, 10);
    const sale = await sell(h, itemId, 3);
    expect(await owed(h, supplierId)).toBe(45_000);
    await h.sales('cancelSale', { saleId: sale.saleId, reason: 'Salah barang' }, h.storeOwnerId);
    expect(await owed(h, supplierId)).toBe(0);
    expect((await item(h, itemId)).onHand).toBe(10);
  });

  test('a piece used on a servisan owes the payout, which is also the servisan’s part cost', async () => {
    const h = await harness(32);
    const { supplierId, itemId } = await shop(h, 10);
    const { ticketId, ticketNumber } = (await h.run('openTicket', intake(h), h.cashierId)) as {
      ticketId: string;
      ticketNumber: string;
    };
    await h.run('startWork', { ticketId, beforePhotos: [h.photo(1)] }, h.technicianId);
    const use = { kind: 'repair_ticket' as const, id: ticketId, label: ticketNumber };
    await h.runInventory('takePart', { itemId, qty: 2, use }, h.technicianId);
    expect(await owed(h, supplierId)).toBe(30_000);
    const costs = (
      await h.queryInventory('useCost', { useKind: 'repair_ticket', useId: ticketId }, h.ownerId)
    ).rows as { cost: number | null }[];
    expect(costs[0]!.cost).toBe(30_000);
    await h.runInventory('putBackPart', { itemId, qty: 1, use }, h.technicianId);
    expect(await owed(h, supplierId)).toBe(15_000);
  });

  test('pieces missing at a count are owed; found again, no longer', async () => {
    const h = await harness(33);
    const { supplierId, itemId } = await shop(h, 10);
    await h.runInventory(
      'countStock',
      { counts: [{ itemId, counted: 8 }], note: 'Hilang 2' },
      h.storeOwnerId,
    );
    expect(await owed(h, supplierId)).toBe(30_000);
    await h.runInventory('countStock', { counts: [{ itemId, counted: 9 }] }, h.storeOwnerId);
    expect(await owed(h, supplierId)).toBe(15_000);
  });

  test('each piece is owed at the payout in force when it left', async () => {
    const h = await harness(34);
    const { supplierId, itemId } = await shop(h, 10);
    await sell(h, itemId, 2);
    await consign(h, itemId, supplierId, 20_000);
    await sell(h, itemId, 1);
    expect(await owed(h, supplierId)).toBe(2 * 15_000 + 20_000);
    const entries = await consignmentEntries(h.db as never, {
      tenantId: h.tenantId,
      storeId: h.storeId,
    });
    expect(entries.map((e) => [e.kind, e.pieces, e.amount])).toEqual([
      ['sold', 2, 30_000],
      ['sold', 1, 20_000],
    ]);
  });

  test('setting a piece aside in Rusak owes nothing', async () => {
    const h = await harness(35);
    const { supplierId, itemId } = await shop(h, 10);
    await h.runInventory(
      'moveToRusak',
      { itemId, qty: 2, note: 'Kemasan sobek', cause: 'store' },
      h.storeOwnerId,
    );
    expect(await owed(h, supplierId)).toBe(0);
  });

  test("a piece set aside as the supplier's fault is not offered as a supplier return", async () => {
    const h = await harness(135);
    const { itemId } = await shop(h, 10);
    await h.runInventory(
      'moveToRusak',
      { itemId, qty: 2, note: 'Cacat', cause: 'supplier' },
      h.storeOwnerId,
    );
    // It goes back with "Ambil kembali"; a return would be refused.
    expect((await h.purchasingQuery('claimable', {}, h.ownerId)).rows).toEqual([]);
  });

  const pay = (
    h: RepairHarness,
    supplierId: string,
    amount: number,
    consignment: boolean,
    billId: string | null = null,
  ) =>
    h.purchasing(
      'paySupplier',
      { supplierId, billId, amount, source: 'owner', consignment },
      h.ownerId,
    );
  const balances = (h: RepairHarness, supplierId: string) =>
    storeBalances({ db: h.db as never, tenantId: h.tenantId, storeId: h.storeId }, [supplierId]);

  test('only money paid through "Bayar titip jual" pays Titip jual; other money pays bills as before', async () => {
    const h = await harness(36);
    const { supplierId, itemId } = await shop(h, 10);
    const lcd = await addItem(h, 'LCD Redmi Note 10', null);
    await sell(h, itemId, 4);
    const { billId } = (await h.purchasing(
      'recordBill',
      {
        supplierId,
        supplierRef: 'INV-1',
        billedOn: Date.UTC(2026, 10, 20),
        dueOn: null,
        lines: [{ itemId: lcd, qty: 1, unitPrice: 50_000 }],
      },
      h.ownerId,
    )) as { billId: string };
    let page = await statement(h, supplierId);
    expect(page.money).toMatchObject({ total: 60_000, paid: 0, owed: 60_000, ahead: 0 });

    // Money for no bill pays the bill, and stays the supplier's credit beyond it: none of it
    // pays Titip jual.
    await pay(h, supplierId, 70_000, false);
    expect((await balances(h, supplierId)).paid.get(billId)).toBe(50_000);
    expect((await balances(h, supplierId)).credit.get(supplierId)).toBe(20_000);
    page = await statement(h, supplierId);
    expect(page.money).toMatchObject({ total: 60_000, paid: 0, owed: 60_000 });

    // "Bayar titip jual" pays Titip jual and no bill.
    await pay(h, supplierId, 45_000, true);
    page = await statement(h, supplierId);
    expect(page.money).toMatchObject({ total: 60_000, paid: 45_000, owed: 15_000, ahead: 0 });
    expect((await balances(h, supplierId)).credit.get(supplierId)).toBe(20_000);
  });

  test('a bill that reads paid stays paid when Titip jual pieces sell later', async () => {
    const h = await harness(38);
    const { supplierId, itemId } = await shop(h, 10);
    const lcd = await addItem(h, 'LCD Redmi Note 10', null);
    const { billId } = (await h.purchasing(
      'recordBill',
      {
        supplierId,
        supplierRef: 'INV-2',
        billedOn: Date.UTC(2026, 10, 20),
        dueOn: null,
        lines: [{ itemId: lcd, qty: 1, unitPrice: 50_000 }],
      },
      h.ownerId,
    )) as { billId: string };
    await pay(h, supplierId, 50_000, false);
    expect((await balances(h, supplierId)).paid.get(billId)).toBe(50_000);
    await sell(h, itemId, 4);
    expect((await balances(h, supplierId)).paid.get(billId)).toBe(50_000);
    expect((await statement(h, supplierId)).money).toMatchObject({ owed: 60_000, paid: 0 });
  });

  test('money for Titip jual never names a bill', async () => {
    const h = await harness(39);
    const { supplierId } = await shop(h, 1);
    await expectRefused(
      pay(h, supplierId, 10_000, true, '0190a000-0000-7000-8000-000000000001'),
      'VALIDATION_FAILED',
    );
  });

  test('a sale cancelled after it was paid for leaves the money waiting for the next pieces', async () => {
    const h = await harness(37);
    const { supplierId, itemId } = await shop(h, 10);
    const sale = await sell(h, itemId, 2);
    await pay(h, supplierId, 30_000, true);
    await h.sales('cancelSale', { saleId: sale.saleId, reason: 'Batal' }, h.storeOwnerId);
    let page = await statement(h, supplierId);
    expect(page.money).toMatchObject({ total: 0, paid: 30_000, owed: 0, ahead: 30_000 });
    // It is not credit toward the supplier's bills.
    expect((await balances(h, supplierId)).credit.get(supplierId)).toBeUndefined();
    await sell(h, itemId, 3);
    page = await statement(h, supplierId);
    expect(page.money).toMatchObject({ total: 45_000, paid: 30_000, owed: 15_000, ahead: 0 });
  });

  test('a returned piece un-owes at the payout it was sold at, after a raise', async () => {
    const h = await harness(40);
    const { supplierId, itemId } = await shop(h, 10);
    const sale = await sell(h, itemId, 3);
    await consign(h, itemId, supplierId, 22_000);
    await h.sales('cancelSale', { saleId: sale.saleId, reason: 'Batal' }, h.storeOwnerId);
    expect(await owed(h, supplierId)).toBe(0);
  });

  test('a returned piece un-owes at the payout it was sold at, after a cut', async () => {
    const h = await harness(41);
    const { supplierId, itemId } = await shop(h, 10);
    const sale = await sell(h, itemId, 3);
    await consign(h, itemId, supplierId, 9_000);
    await h.sales('cancelSale', { saleId: sale.saleId, reason: 'Batal' }, h.storeOwnerId);
    expect(await owed(h, supplierId)).toBe(0);
    expect(
      (await consignmentEntries(h.db as never, { tenantId: h.tenantId, storeId: h.storeId })).map(
        (e) => e.amount,
      ),
    ).toEqual([45_000, -45_000]);
  });

  test('after the item moves to another supplier, a cancelled sale comes off the old one', async () => {
    const h = await harness(42);
    const { supplierId, itemId } = await shop(h, 3);
    const other = await addSupplier(h, 'Cahaya Cell');
    const sale = await sell(h, itemId, 1);
    await sell(h, itemId, 2);
    expect(await owed(h, supplierId)).toBe(45_000);
    await consign(h, itemId, other, 20_000);
    await receive(h, other, [{ itemId, qty: 4 }]);
    await sell(h, itemId, 1);
    await h.sales('cancelSale', { saleId: sale.saleId, reason: 'Batal' }, h.storeOwnerId);
    expect(await owed(h, supplierId)).toBe(30_000);
    expect(await owed(h, other)).toBe(20_000);
  });
});

describe('a phone whose clock is wrong', () => {
  test('a new payout dated at or before the item’s latest terms is refused', async () => {
    const h = await harness(43);
    const { supplierId, itemId } = await shop(h, 5);
    h.advance(-3_600_000);
    await expectRefused(
      consign(h, itemId, supplierId, 1_000),
      'VALIDATION_FAILED',
      'consignmentBackdated',
    );
    expect(await owed(h, supplierId)).toBe(0);
  });

  test('a new payout dated before a sale already made is refused: it cannot reprice the sale', async () => {
    const h = await harness(44);
    const { supplierId, itemId } = await shop(h, 5);
    h.advance(600_000);
    await sell(h, itemId, 2);
    // The clock is set back to before the sale, but after the terms.
    h.advance(-300_000);
    await expectRefused(
      consign(h, itemId, supplierId, 1_000),
      'VALIDATION_FAILED',
      'consignmentBackdated',
    );
    expect(await owed(h, supplierId)).toBe(30_000);
  });
});

describe('Ambil kembali', () => {
  test('pieces go back from stock or from Rusak, and nothing is owed for them', async () => {
    const h = await harness(41);
    const { supplierId, itemId } = await shop(h, 10);
    await h.runInventory(
      'moveToRusak',
      { itemId, qty: 2, note: 'Kemasan sobek', cause: 'store' },
      h.storeOwnerId,
    );
    await takeBack(h, supplierId, [
      { itemId, qty: 3, place: 'stock' },
      { itemId, qty: 2, place: 'rusak' },
    ]);
    const row = await item(h, itemId);
    expect([row.onHand, row.rusak]).toEqual([5, 0]);
    expect(await owed(h, supplierId)).toBe(0);
    const detail = (await h.queryInventory('getItem', { itemId }, h.cashierId)).rows[0] as {
      movements: Parameters<typeof movementTitle>[0][];
    };
    expect(movementTitle(detail.movements[0]!)).toBe('Diambil kembali oleh Toko Abadi');
  });

  test('never more than the place holds', async () => {
    const h = await harness(42);
    const { supplierId, itemId } = await shop(h, 3);
    await expectRefused(
      takeBack(h, supplierId, [{ itemId, qty: 4, place: 'stock' }]),
      'VALIDATION_FAILED',
    );
    await expectRefused(
      takeBack(h, supplierId, [{ itemId, qty: 1, place: 'rusak' }]),
      'VALIDATION_FAILED',
    );
    expect((await item(h, itemId)).onHand).toBe(3);
  });

  test('refused for who may not receive deliveries, for own goods and for another supplier’s', async () => {
    const h = await harness(43);
    const { supplierId, itemId } = await shop(h, 3);
    const other = await addSupplier(h, 'Sumber Jaya');
    const own = await addItem(h, 'LCD Redmi Note 10');
    await h.runInventory('countStock', { counts: [{ itemId: own, counted: 2 }] }, h.storeOwnerId);
    await expectRefused(
      takeBack(h, supplierId, [{ itemId, qty: 1, place: 'stock' }], h.technicianId),
      'PERMISSION_DENIED',
    );
    await expectRefused(
      takeBack(h, supplierId, [{ itemId: own, qty: 1, place: 'stock' }]),
      'VALIDATION_FAILED',
      'notConsignedHere',
    );
    await expectRefused(
      takeBack(h, other, [{ itemId, qty: 1, place: 'stock' }]),
      'VALIDATION_FAILED',
      'notConsignedHere',
    );
  });

  test('a take-back movement with no visit behind it is refused', async () => {
    const h = await harness(44);
    const { supplierId, itemId } = await shop(h, 5);
    await takeBack(h, supplierId, [{ itemId, qty: 1, place: 'stock' }]);
    const [moved] = await ops(h, 'inventory.stock_taken_back');
    const again = {
      ...moved!,
      id: '01920000-0000-7000-8000-0000000000f4',
      entityId: '01920000-0000-7000-8000-0000000000f5',
    } as SignedOperation;
    // The same visit's line a second time.
    await expectRefused(h.checkRule(again), 'VALIDATION_FAILED');
    const loose = {
      ...again,
      payload: {
        ...(moved!.payload as { sink: object }),
        sink: {
          kind: 'consignment_return',
          id: '01920000-0000-7000-8000-0000000000f6',
          label: 'Toko Abadi',
        },
      },
    } as SignedOperation;
    await expectRefused(h.checkRule(loose), 'VALIDATION_FAILED');
  });
});

describe('who reads what', () => {
  test('whoever receives deliveries sees pieces, never amounts; the owner sees both', async () => {
    const h = await harness(51);
    const { supplierId, itemId } = await shop(h, 10);
    await sell(h, itemId, 3);
    await takeBack(h, supplierId, [{ itemId, qty: 1, place: 'stock' }]);

    const cashier = await statement(h, supplierId, h.cashierId);
    expect(cashier.money).toBeNull();
    expect(cashier.items).toEqual([
      {
        itemId,
        name: 'Kabel data Type-C',
        theirs: true,
        onHand: 6,
        rusak: 0,
        received: 10,
        takenBack: 1,
        gone: null,
        missing: null,
        amount: null,
        payout: null,
      },
    ]);
    expect(cashier.visits.map((v) => [v.direction, v.pieces])).toEqual([
      ['out', 1],
      ['in', 10],
    ]);

    const owner = await statement(h, supplierId, h.ownerId);
    expect(owner.items[0]).toMatchObject({ gone: 3, amount: 45_000, payout: 15_000, onHand: 6 });
    expect(owner.money).toEqual({
      total: 45_000,
      paid: 0,
      owed: 45_000,
      ahead: 0,
      period: 45_000,
      carried: 0,
    });
    expect(owner.lastPaidAt).toBeNull();
    expect(cashier.lastPaidAt).toBeNull();

    await expectRefused(
      h.purchasingQuery('supplierConsignment', { supplierId }, h.technicianId),
      'PERMISSION_DENIED',
    );
    // The payout is a cost.
    await expectRefused(h.queryInventory('itemCost', { itemId }, h.cashierId), 'PERMISSION_DENIED');
  });

  test('the statement starts at the last payment for Titip jual, and says what stood before it', async () => {
    const h = await harness(52);
    const { supplierId, itemId } = await shop(h, 10);
    await sell(h, itemId, 2);
    // Never paid: the whole history, with no start.
    let page = await statement(h, supplierId);
    expect(page.since).toBeNull();
    expect(page.lastPaidAt).toBeNull();
    // Money for a bill (or for no bill) is no start: it says nothing about what sold.
    await h.purchasing(
      'paySupplier',
      { supplierId, billId: null, amount: 5_000, source: 'owner' },
      h.ownerId,
    );
    page = await statement(h, supplierId);
    expect(page.since).toBeNull();

    const paidAfter = h.now();
    await h.purchasing(
      'paySupplier',
      { supplierId, billId: null, amount: 20_000, source: 'owner', consignment: true },
      h.ownerId,
    );
    await sell(h, itemId, 1);
    page = await statement(h, supplierId);
    expect(page.since).toBeGreaterThan(paidAfter);
    expect(page.lastPaidAt).toBe(page.since);
    expect(page.items[0]).toMatchObject({ gone: 1, amount: 15_000, received: 0, onHand: 7 });
    // Rp 10.000 of the first two pieces was still unpaid: "Sisa sebelumnya".
    expect(page.money).toEqual({
      total: 45_000,
      paid: 20_000,
      owed: 25_000,
      ahead: 0,
      period: 15_000,
      carried: 10_000,
    });
    const all = await statement(h, supplierId, h.ownerId, 'start');
    expect(all.since).toBeNull();
    expect(all.items[0]).toMatchObject({ gone: 3, amount: 45_000, received: 10 });
    expect(all.money).toMatchObject({ period: 45_000, carried: -20_000, owed: 25_000 });
    // A day asked for.
    const day = await statement(h, supplierId, h.ownerId, paidAfter);
    expect(day.since).toBe(paidAfter);
    await expectRefused(
      h.purchasingQuery('supplierConsignment', { supplierId, since: 0 }, h.ownerId),
      'VALIDATION_FAILED',
    );
  });

  test('after a part payment, the pieces behind what is owed stay on the supplier’s page', async () => {
    const h = await harness(37);
    const { supplierId, itemId } = await shop(h);
    const pay = (amount: number) =>
      h.purchasing(
        'paySupplier',
        { supplierId, billId: null, amount, source: 'owner', consignment: true },
        h.ownerId,
      );
    const page = async () => {
      const { items, money } = await statement(h, supplierId, h.ownerId, 'unpaid');
      return { gone: items[0]!.gone, missing: items[0]!.missing, owed: money!.owed };
    };
    await sell(h, itemId, 1);
    await pay(15_000);
    expect(await page()).toEqual({ gone: 0, missing: 0, owed: 0 });
    await sell(h, itemId, 2);
    await h.runInventory(
      'countStock',
      { counts: [{ itemId, counted: 6 }], note: 'Hilang' },
      h.storeOwnerId,
    );
    await pay(20_000);
    expect(await page()).toEqual({ gone: 3, missing: 1, owed: 25_000 });
  });

  test('the Barang list marks Titip jual, filters to it, and keeps it out of what is ordered', async () => {
    const h = await harness(53);
    const { supplierId, itemId } = await shop(h, 2);
    const own = await addItem(h, 'LCD Redmi Note 10');
    const list = async (input: Record<string, unknown>) =>
      (
        (await h.queryInventory('listItems', { text: '', ...input }, h.cashierId)).rows as ItemRow[]
      ).map((row) => row.id);
    expect(await list({ owner: 'consigned' })).toEqual([itemId]);
    expect(await list({ owner: 'own' })).toEqual([own]);
    await expectRefused(
      h.queryInventory('listItems', { text: '', filter: 'consigned' }, h.cashierId),
      'VALIDATION_FAILED',
    );
    expect(await list({ owner: supplierId })).toEqual([itemId]);
    expect((await list({})).sort()).toEqual([itemId, own].sort());
    // Names reach only who reads suppliers.
    const names = (await h.queryInventory('consignors', {}, h.cashierId)).rows;
    expect(names).toEqual([{ id: supplierId, name: 'Toko Abadi', archived: false }]);
    expect((await h.queryInventory('consignors', {}, h.technicianId)).rows).toEqual([]);
  });
});

describe('what a supplier’s page claims', () => {
  test('stock the store owns of a former Titip jual item is not the supplier’s', async () => {
    const h = await harness(56);
    const { supplierId, itemId } = await shop(h, 2);
    await sell(h, itemId, 2);
    await consign(h, itemId, null);
    await h.runInventory('countStock', { counts: [{ itemId, counted: 4 }] }, h.storeOwnerId);
    const [past] = (await statement(h, supplierId)).items;
    expect(past).toMatchObject({ theirs: false, onHand: 0, rusak: 0, gone: 2, amount: 30_000 });
    // Nothing of it left in the statement: off their page.
    await h.purchasing(
      'paySupplier',
      { supplierId, billId: null, amount: 30_000, source: 'owner', consignment: true },
      h.ownerId,
    );
    expect((await statement(h, supplierId)).items).toEqual([]);
  });

  test('a piece a customer brings back after the store paid leaves the store ahead', async () => {
    const h = await harness(57);
    const { supplierId, itemId } = await shop(h, 10);
    const { saleId } = await sell(h, itemId, 2);
    await h.purchasing(
      'paySupplier',
      { supplierId, billId: null, amount: 30_000, source: 'owner', consignment: true },
      h.ownerId,
    );
    await h.sales(
      'returnSale',
      { saleId, reason: 'Tidak jadi', lines: [{ itemId, qty: 1, damaged: false }] },
      h.ownerId,
    );
    const page = await statement(h, supplierId);
    expect(page.items[0]).toMatchObject({ gone: -1, amount: -15_000, onHand: 9 });
    expect(page.money).toMatchObject({ period: -15_000, carried: 0, owed: 0, ahead: 15_000 });
  });

  test('its payments are listed for whoever reads the money, and one paid wrong is cancelled', async () => {
    const h = await harness(58);
    const { supplierId, itemId } = await shop(h, 10);
    await sell(h, itemId, 2);
    const pays = (amount: number, consignment: boolean) =>
      h.purchasing(
        'paySupplier',
        { supplierId, billId: null, amount, source: 'owner', consignment },
        h.ownerId,
      ) as Promise<{ paymentId: string }>;
    const { paymentId } = await pays(300_000, true);
    // Money that pays bills is not Titip jual's.
    await pays(50_000, false);
    expect((await statement(h, supplierId)).payments).toMatchObject([
      { id: paymentId, amount: 300_000, consignment: true, voidedAt: null, drawerSettled: false },
    ]);
    expect((await statement(h, supplierId, h.cashierId)).payments).toEqual([]);
    await h.purchasing('voidSupplierPayment', { paymentId, reason: 'Salah ketik' }, h.ownerId);
    const after = await statement(h, supplierId);
    expect(after.payments).toMatchObject([{ id: paymentId, voidReason: 'Salah ketik' }]);
    expect(after.money).toMatchObject({ owed: 30_000, ahead: 0 });
  });

  test('whoever is owed for Titip jual is listed beside the bills until paid, for cost readers', async () => {
    const h = await harness(59);
    const { supplierId, itemId } = await shop(h, 10);
    const debts = async (userId = h.ownerId) =>
      (await h.purchasingQuery('consignmentDebts', {}, userId)).rows;
    expect(await debts()).toEqual([]);
    await sell(h, itemId, 2);
    expect(await debts()).toEqual([{ supplierId, supplierName: 'Toko Abadi', owed: 30_000 }]);
    await h.purchasing(
      'paySupplier',
      { supplierId, billId: null, amount: 30_000, source: 'owner', consignment: true },
      h.ownerId,
    );
    expect(await debts()).toEqual([]);
  });
});

describe('offline orderings', () => {
  test('two phones: one makes the item the store’s own again, the other counts pieces in; the server keeps the first', async () => {
    const { first, second, server, push, pull, refused } = await judgedStore(61, open);
    const supplierId = await addSupplier(first);
    const itemId = await addItem(first, 'Kabel data Type-C');
    await consign(first, itemId, supplierId);
    await push(first);
    await pull(second);

    // Offline: the cashier's phone counts in a delivery, the owner's makes the item own again.
    await receive(second, supplierId, [{ itemId, qty: 5 }]);
    await consign(first, itemId, null);

    await push(second);
    await push(first);
    // The pieces arrived first, so the item cannot change hands under them.
    expect(refused).toEqual([
      'inventory.item_consigned:inventory.refusal.consignmentHeld',
      'inventory.consignment_priced:inventory.refusal.consignmentMismatch',
    ]);
    expect((await item(server, itemId)).consignedBy).toBe(supplierId);
    expect((await item(server, itemId)).onHand).toBe(5);
  });

  test('the other order: the item is own again first, so the delivery is refused whole', async () => {
    const { first, second, server, push, pull, refused } = await judgedStore(71, open);
    const supplierId = await addSupplier(first);
    const itemId = await addItem(first, 'Kabel data Type-C');
    await consign(first, itemId, supplierId);
    await push(first);
    await pull(second);

    await receive(second, supplierId, [{ itemId, qty: 5 }]);
    await consign(first, itemId, null);

    await push(first);
    await push(second);
    expect(refused[0]).toBe('purchasing.consignment_received:purchasing.refusal.notConsignedHere');
    expect(refused.length).toBe(2);
    expect((await item(server, itemId)).consignedBy).toBeNull();
    expect((await item(server, itemId)).onHand).toBe(0);
  });

  test('a sale made offline before a new payout arrives is owed at the payout of its own moment', async () => {
    const { first, second, server, push, pull } = await judgedStore(81, open);
    const supplierId = await addSupplier(first);
    const itemId = await addItem(first, 'Kabel data Type-C');
    await consign(first, itemId, supplierId, 15_000);
    await receive(first, supplierId, [{ itemId, qty: 5 }]);
    await push(first);
    await pull(second);

    await consign(first, itemId, supplierId, 20_000);
    await push(first);
    // The second phone's clock runs ahead, so its sale is later than the new payout.
    await sell(second, itemId, 1);
    await push(second);
    await pull(first);
    expect(await owed(server, supplierId)).toBe(20_000);
    expect(await owed(first, supplierId)).toBe(20_000);
  });
});

describe('Kirim laporan', () => {
  const statement: SupplierConsignmentRow = {
    items: [
      {
        itemId: 'a',
        name: 'Kabel data Type-C',
        theirs: true,
        onHand: 14,
        rusak: 0,
        received: 20,
        takenBack: 0,
        gone: 6,
        missing: 0,
        amount: 90_000,
        payout: 15_000,
      },
      {
        itemId: 'b',
        name: 'Earphone Robot RE10',
        theirs: true,
        onHand: 5,
        rusak: 1,
        received: 0,
        takenBack: 2,
        // Two went at Rp 20.000 and one at Rp 22.000.
        gone: 3,
        missing: 0,
        amount: 62_000,
        payout: 22_000,
      },
      {
        itemId: 'c',
        name: 'Holder HP motor',
        theirs: true,
        onHand: 6,
        rusak: 0,
        received: 6,
        takenBack: 0,
        gone: 0,
        missing: 0,
        amount: 0,
        payout: 18_000,
      },
    ],
    visits: [],
    payments: [],
    since: Date.UTC(2026, 11, 1, 3),
    lastPaidAt: Date.UTC(2026, 11, 1, 3),
    money: {
      total: 400_000,
      paid: 230_000,
      owed: 170_000,
      ahead: 0,
      period: 152_000,
      carried: 18_000,
    },
  };
  const input = {
    supplierName: 'Cahaya Cell',
    supplierPhone: '0852-4411-2233',
    storeName: 'Bolusi Sorong',
    today: Date.UTC(2026, 11, 16, 3),
    statement,
  };

  test('says per item what sold at the harga setor and what is left, then the money', () => {
    expect(
      statementMessage(input)
        .replace(/\u00A0/g, ' ')
        .split('\n'),
    ).toEqual([
      'Halo Cahaya Cell, berikut laporan titip jual di Bolusi Sorong.',
      'Periode 01/12/2026 sampai 16/12/2026',
      '',
      '1. Kabel data Type-C',
      'Dititipkan 20',
      'Terjual 6 x Rp 15.000 = Rp 90.000',
      'Sisa di toko 14',
      '',
      '2. Earphone Robot RE10',
      'Terjual 3 = Rp 62.000',
      'Diambil kembali 2',
      'Sisa di toko 6 (rusak 1)',
      '',
      '3. Holder HP motor',
      'Dititipkan 6',
      'Belum ada yang terjual',
      'Sisa di toko 6',
      '',
      'Total: Rp 152.000',
      'Sisa sebelumnya: Rp 18.000',
      'Belum dibayar: Rp 170.000',
      '',
      'Terima kasih.',
    ]);
  });

  test('pieces missing at the store are said as lost, not sold', () => {
    const line = (gone: number, missing: number, amount: number) => {
      const items = [{ ...statement.items[0]!, gone, missing, amount }];
      const text = statementMessage({ ...input, statement: { ...statement, items } });
      return text.replace(/\u00A0/g, ' ').split('\n')[5];
    };
    expect(line(6, 2, 90_000)).toBe('Terjual 4, hilang 2 = Rp 90.000');
    expect(line(2, 2, 30_000)).toBe('Hilang 2 x Rp 15.000 = Rp 30.000');
    const sold = consignmentSoldLine({ ...statement.items[0]!, gone: 6, missing: 2 });
    expect(sold?.label.replace(/\u00A0/g, ' ')).toBe('Terjual 4, hilang 2');
  });

  const moneyLines = (money: NonNullable<SupplierConsignmentRow['money']>, since: number | null) =>
    statementMessage({ ...input, statement: { ...statement, since, money } })
      .replace(/\u00A0/g, ' ')
      .split('\n')
      .slice(-5, -2);

  test('the whole history has no "Periode 1970" and says what was paid; nothing left reads Lunas', () => {
    const whole = statementMessage({
      ...input,
      statement: {
        ...statement,
        since: null,
        lastPaidAt: null,
        money: { total: 152_000, paid: 0, owed: 152_000, ahead: 0, period: 152_000, carried: 0 },
      },
    }).replace(/\u00A0/g, ' ');
    expect(whole).not.toContain('1970');
    expect(whole.split('\n')[1]).toBe('Sejak awal sampai 16/12/2026');
    expect(
      moneyLines(
        {
          total: 152_000,
          paid: 100_000,
          owed: 52_000,
          ahead: 0,
          period: 152_000,
          carried: -100_000,
        },
        null,
      ),
    ).toEqual(['Total: Rp 152.000', 'Sudah dibayar: Rp 100.000', 'Belum dibayar: Rp 52.000']);
    expect(
      moneyLines(
        { total: 152_000, paid: 152_000, owed: 0, ahead: 0, period: 152_000, carried: -152_000 },
        null,
      ).slice(-2),
    ).toEqual(['Sudah dibayar: Rp 152.000', 'Lunas.']);
  });

  test('a customer return in the period, and money paid beyond it, still add up', () => {
    // Paid 90.000 in full; then one piece came back: the store is 15.000 ahead.
    const cameBack = statementMessage({
      ...input,
      statement: {
        ...statement,
        items: [{ ...statement.items[0]!, gone: -1, amount: -15_000 }],
        money: { total: 75_000, paid: 90_000, owed: 0, ahead: 15_000, period: -15_000, carried: 0 },
      },
    }).replace(/\u00A0/g, ' ');
    expect(cameBack).toContain('Dikembalikan pelanggan 1 = Rp 15.000');
    expect(cameBack).not.toContain('Terjual -1');
    expect(cameBack.split('\n').slice(-4, -2)).toEqual([
      'Dikembalikan pelanggan: Rp 15.000',
      'Lebih bayar: Rp 15.000',
    ]);
    expect(
      moneyLines(
        { total: 60_000, paid: 100_000, owed: 0, ahead: 40_000, period: 60_000, carried: -100_000 },
        null,
      ),
    ).toEqual(['Total: Rp 60.000', 'Sudah dibayar: Rp 100.000', 'Lebih bayar: Rp 40.000']);
  });

  test('says nothing of the shelf for an item that is no longer their Titip jual', () => {
    const text = statementMessage({
      ...input,
      statement: { ...statement, items: [{ ...statement.items[0]!, theirs: false, onHand: 0 }] },
    });
    expect(text).toContain('Terjual');
    expect(text).not.toContain('Sisa di toko');
  });

  test('opens WhatsApp on the supplier’s number, or nothing without one', () => {
    const url = whatsAppLink(input.supplierPhone, statementMessage(input))!;
    expect(url.startsWith('https://wa.me/6285244112233?text=')).toBe(true);
    expect(decodeURIComponent(url.split('?text=')[1]!)).toBe(
      statementMessage(input).replace(/\u00A0/g, ' '),
    );
  });
});

describe('Perlu dipesan', () => {
  test('never lists Titip jual: its supplier leaves more, nothing is ordered', async () => {
    const h = await harness(41);
    const { itemId } = await shop(h, 3);
    const own = await addItem(h, 'Tempered glass A15');
    for (const id of [itemId, own]) {
      await h.runInventory('setMinimum', { itemId: id, minimum: 5 }, h.storeOwnerId);
    }
    const low = await h.queryInventory('listItems', { filter: 'low', now: h.now() }, h.cashierId);
    expect(low.rows.map((row) => (row as ItemRow).id)).toEqual([own]);
  });
});

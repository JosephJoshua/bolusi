// Supplier warranty claims (product-scope.md, agreed 2026-12-16): every part put into Rusak says
// why it broke, a supplier's fault is claimable until the supplier's days run out from its last
// delivery, and a return keeps how it travelled and what the shipping cost. The pure arithmetic is
// purchasing-claimable.test.ts; here the commands, the queries and the rules a server runs too.
import { afterEach, describe, expect, test } from 'vitest';

import { DomainError, refusalKeyOf } from '@bolusi/core';
import { storeDayBounds, type SignedOperation } from '@bolusi/schemas';

import type { ItemDetailRow } from '../src/inventory/queries.js';
import { inventoryModule, purchasingModule } from '../src/index.js';
import {
  returnShippingHandler,
  type ClaimLotRow,
  type ReturnShippingRow,
} from '../src/purchasing/claims/queries.js';
import { openRepairHarness, type RepairHarness } from './support/repair-harness.js';

const DAY = 86_400_000;

const open: RepairHarness[] = [];
afterEach(async () => {
  for (const h of open.splice(0)) await h.close();
});

async function harness(
  seed: number,
  readHere?: (permissionId: string) => boolean,
): Promise<RepairHarness> {
  const h = await openRepairHarness(seed, undefined, readHere === undefined ? {} : { readHere });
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

async function supplier(h: RepairHarness, name: string): Promise<string> {
  const { supplierId } = (await h.purchasing(
    'addSupplier',
    { name, phone: null, note: null },
    h.ownerId,
  )) as { supplierId: string };
  return supplierId;
}

async function item(h: RepairHarness, name: string): Promise<string> {
  const { itemId } = (await h.runInventory(
    'addItem',
    { name, code: null, fits: [] },
    h.ownerId,
  )) as { itemId: string };
  return itemId;
}

/** `supplierId` delivers `qty` of the part now. */
async function deliver(h: RepairHarness, supplierId: string, itemId: string, qty: number) {
  const { orderId } = (await h.purchasing(
    'draftOrder',
    { supplierId, note: null, lines: [{ itemId, qty }], place: true },
    h.storeOwnerId,
  )) as { orderId: string };
  await h.purchasing('receiveOrder', { orderId, lines: [{ itemId, qty }] }, h.storeOwnerId);
}

const toRusak = (h: RepairHarness, itemId: string, qty: number, cause: 'supplier' | 'store') =>
  h.runInventory('moveToRusak', { itemId, qty, note: 'Layar bergaris', cause }, h.storeOwnerId);

async function claimable(h: RepairHarness, userId = h.ownerId): Promise<ClaimLotRow[]> {
  return (await h.purchasingQuery('claimable', {}, userId)).rows as ClaimLotRow[];
}

async function send(h: RepairHarness, supplierId: string, itemId: string, qty: number) {
  return (await h.purchasing(
    'sendReturn',
    { supplierId, reason: 'Klaim garansi', lines: [{ itemId, qty }] },
    h.ownerId,
  )) as { returnId: string; returnNumber: string };
}

async function shipping(h: RepairHarness, returnId: string): Promise<ReturnShippingRow> {
  return (await h.purchasingQuery('returnShipping', { returnId }, h.ownerId))
    .rows[0] as ReturnShippingRow;
}

/** A supplier with 7 days, an LCD it delivered 5 of, and 2 of them in Rusak as its fault. */
async function setUp(h: RepairHarness) {
  // Change money in the main drawer, so shipping can be paid from it.
  await h.money(
    'moveCash',
    { kind: 'float', amount: 500_000, reason: 'Modal', account: null },
    h.cashierId,
  );
  const supplierId = await supplier(h, 'Sumber Jaya');
  await h.purchasing('setSupplierWarranty', { supplierId, days: 7 }, h.ownerId);
  const itemId = await item(h, 'LCD Redmi Note 10');
  await deliver(h, supplierId, itemId, 5);
  const deliveredAt = h.now();
  h.advance(DAY);
  await toRusak(h, itemId, 2, 'supplier');
  return { supplierId, itemId, deliveredAt };
}

describe('why a part broke', () => {
  test('moving to Rusak asks for the cause and keeps it on the move', async () => {
    const h = await harness(7701);
    const itemId = await item(h, 'LCD Redmi Note 10');
    await h.runInventory('countStock', { counts: [{ itemId, counted: 5 }] }, h.storeOwnerId);
    await expectRefused(
      h.runInventory('moveToRusak', { itemId, qty: 1, note: 'Retak' } as never, h.storeOwnerId),
      'VALIDATION_FAILED',
    );
    await toRusak(h, itemId, 1, 'store');
    await toRusak(h, itemId, 2, 'supplier');
    const row = (await h.queryInventory('getItem', { itemId }, h.ownerId)).rows[0] as ItemDetailRow;
    expect(row.movements.slice(0, 2).map((m) => [m.qty, m.rusakCause])).toEqual([
      [2, 'supplier'],
      [1, 'store'],
    ]);
    // Only the supplier's fault is claimable.
    expect((await claimable(h)).map((lot) => lot.qty)).toEqual([2]);
  });

  test('an owner changes the cause; nobody else does, and only of a move into Rusak', async () => {
    const h = await harness(7702);
    const itemId = await item(h, 'LCD Redmi Note 10');
    await h.runInventory('countStock', { counts: [{ itemId, counted: 5 }] }, h.storeOwnerId);
    await toRusak(h, itemId, 2, 'store');
    expect(await claimable(h)).toEqual([]);
    const moved = (await h.ownOps()).find((op) => op.type === 'inventory.stock_damaged')!;

    expect(h.hasPermission(h.managerId, 'inventory.restore_rusak')).toBe(false);
    await expectRefused(
      h.runInventory(
        'changeRusakCause',
        { movementId: moved.entityId, cause: 'supplier' },
        h.managerId,
      ),
      'PERMISSION_DENIED',
    );
    await h.runInventory(
      'changeRusakCause',
      { movementId: moved.entityId, cause: 'supplier' },
      h.storeOwnerId,
    );
    expect((await claimable(h)).map((lot) => [lot.movementId, lot.qty])).toEqual([
      [moved.entityId, 2],
    ]);

    // The count that brought the stock in is no move into Rusak.
    const counted = (await h.ownOps()).find((op) => op.type.startsWith('inventory.stock_counted'));
    const change = (await h.ownOps()).find((op) => op.type === 'inventory.rusak_cause_changed')!;
    if (counted !== undefined) {
      await expectRefused(
        h.checkRule({ ...change, entityId: counted.entityId } as SignedOperation),
        'ENTITY_NOT_FOUND',
        'inventory.refusal.notIntoRusak',
      );
    }
    await expectRefused(
      h.checkRule({
        ...change,
        entityId: '01900000-0000-7000-8000-0000000007aa',
      } as SignedOperation),
      'ENTITY_NOT_FOUND',
      'inventory.refusal.notIntoRusak',
    );
  });
});

describe('what can be claimed', () => {
  test('the last delivery before the part broke names the supplier and starts its days', async () => {
    const h = await harness(7711);
    const { supplierId, itemId, deliveredAt } = await setUp(h);
    const [lot] = await claimable(h);
    expect(lot).toMatchObject({
      itemId,
      qty: 2,
      supplierId,
      supplierName: 'Sumber Jaya',
      deliveredAt,
      note: 'Layar bergaris',
    });
    // Seven whole store days after the day it came.
    expect(lot!.deadline).toBe(storeDayBounds(deliveredAt).start + 8 * DAY - 1);

    // A later delivery from someone else is not the one these pieces came on.
    const other = await supplier(h, 'Mitra Abadi');
    h.advance(DAY);
    await deliver(h, other, itemId, 3);
    expect((await claimable(h))[0]!.supplierId).toBe(supplierId);
  });

  test("a part's own days win over its supplier's, and none means no deadline", async () => {
    const h = await harness(7712);
    const { supplierId, itemId, deliveredAt } = await setUp(h);
    await h.purchasing('setItemWarranty', { itemId, days: 30 }, h.ownerId);
    expect((await claimable(h))[0]!.deadline).toBe(
      storeDayBounds(deliveredAt).start + 31 * DAY - 1,
    );
    expect((await h.purchasingQuery('itemWarranty', { itemId }, h.ownerId)).rows).toEqual([
      { days: 30 },
    ]);
    await h.purchasing('setItemWarranty', { itemId, days: null }, h.ownerId);
    await h.purchasing('setSupplierWarranty', { supplierId, days: null }, h.ownerId);
    expect((await claimable(h))[0]).toMatchObject({ supplierId, deadline: null });

    await expectRefused(
      h.purchasing('setSupplierWarranty', { supplierId, days: 0 }, h.ownerId),
      'VALIDATION_FAILED',
    );
    // Whoever buys sets the days; a Manajer here does not buy.
    await expectRefused(
      h.purchasing('setSupplierWarranty', { supplierId, days: 14 }, h.managerId),
      'PERMISSION_DENIED',
    );
    await expectRefused(
      h.purchasing('setItemWarranty', { itemId, days: 14 }, h.managerId),
      'PERMISSION_DENIED',
    );
  });

  test('a cancelled return leaves its parts as claimable as before; refused ones are not', async () => {
    const h = await harness(7714);
    const { supplierId, itemId } = await setUp(h);
    const before = await claimable(h);
    const mistaken = await send(h, supplierId, itemId, 2);
    expect(await claimable(h)).toEqual([]);
    await h.purchasing(
      'cancelReturn',
      { returnId: mistaken.returnId, reason: 'Salah supplier' },
      h.ownerId,
    );
    expect(await claimable(h)).toEqual(before);
    const { returnId } = await send(h, supplierId, itemId, 2);
    await h.purchasing(
      'settleReturn',
      { returnId, outcome: 'refused', lines: [{ itemId, qty: 2 }], note: null },
      h.ownerId,
    );
    expect(await claimable(h)).toEqual([]);
  });

  test('a part no delivery is on record for has no supplier and no deadline', async () => {
    const h = await harness(7713);
    const itemId = await item(h, 'Baterai A12');
    await h.runInventory('countStock', { counts: [{ itemId, counted: 4 }] }, h.storeOwnerId);
    await toRusak(h, itemId, 1, 'supplier');
    expect((await claimable(h))[0]).toMatchObject({
      qty: 1,
      supplierId: null,
      supplierName: null,
      deliveredAt: null,
      deadline: null,
    });
  });

  test('a return uses up the oldest pieces, and refused ones are not claimable again', async () => {
    const h = await harness(7714);
    const { supplierId, itemId } = await setUp(h);
    h.advance(DAY);
    await toRusak(h, itemId, 1, 'supplier');
    const before = await claimable(h);
    expect(before.map((lot) => lot.qty)).toEqual([2, 1]);

    const { returnId } = await send(h, supplierId, itemId, 2);
    const left = await claimable(h);
    expect(left.map((lot) => [lot.movementId, lot.qty])).toEqual([[before[1]!.movementId, 1]]);

    await h.purchasing(
      'settleReturn',
      { returnId, outcome: 'refused', lines: [{ itemId, qty: 2 }], note: 'Garansi habis' },
      h.ownerId,
    );
    // Rusak holds 3 again, but only the piece never sent is claimable.
    const row = (await h.queryInventory('getItem', { itemId }, h.ownerId)).rows[0] as ItemDetailRow;
    expect(row.rusak).toBe(3);
    expect((await claimable(h)).map((lot) => lot.qty)).toEqual([1]);
  });

  test('pieces put back on the shelf from Rusak are no longer claimable', async () => {
    const h = await harness(7715);
    const { itemId } = await setUp(h);
    await h.runInventory('moveFromRusak', { itemId, qty: 1, note: 'Masih bagus' }, h.storeOwnerId);
    expect((await claimable(h)).map((lot) => lot.qty)).toEqual([1]);
    await h.runInventory('moveFromRusak', { itemId, qty: 1, note: 'Masih bagus' }, h.storeOwnerId);
    expect(await claimable(h)).toEqual([]);
  });

  test('pieces a customer brought back say which sale and why, and so does their move', async () => {
    let salesHere = true;
    const h = await harness(7331, (read) => read !== 'sales.read' || salesHere);
    const supplierId = await supplier(h, 'Sumber Jaya');
    const { categoryId } = (await h.runInventory(
      'addCategory',
      { name: 'Charger', isPart: false, fields: [], nameFormat: 'Charger' },
      h.ownerId,
    )) as { categoryId: string };
    const { itemId } = (await h.runInventory(
      'addItem',
      { name: 'Charger Oppo 33W', code: null, fits: [], categoryId },
      h.ownerId,
    )) as { itemId: string };
    await h.sales(
      'setPrices',
      { itemId, prices: [{ categoryId: h.tenantId, price: 90_000 }] },
      h.ownerId,
    );
    await h.sales('setWarranties', { warranties: [{ categoryId, days: 30 }] }, h.ownerId);
    await deliver(h, supplierId, itemId, 5);
    const sell = async (qty: number) =>
      (await h.sales(
        'recordSale',
        {
          customerId: null,
          lines: [{ itemId, qty }],
          payments: [{ account: 'cash', amount: qty * 90_000, tendered: qty * 90_000 }],
        },
        h.cashierId,
      )) as { saleId: string; saleNumber: string };
    const swapped = await sell(1);
    await h.sales(
      'claimWarranty',
      { saleId: swapped.saleId, itemId, qty: 1, reason: 'Tidak mengisi', cause: 'supplier' },
      h.cashierId,
    );
    const returned = await sell(2);
    const giveBack = (reason: string, damaged: boolean) =>
      h.sales(
        'returnSale',
        {
          saleId: returned.saleId,
          reason,
          lines: [{ itemId, qty: 1, damaged, ...(damaged ? { cause: 'supplier' } : {}) }],
        },
        h.ownerId,
      );
    await giveBack('Kabelnya longgar', true);
    h.advance(DAY / 24);
    await giveBack('Tidak jadi', false);

    const lots = await claimable(h);
    const said = lots.map((lot) => [lot.source?.kind, lot.source?.label, lot.note]);
    expect(said).toHaveLength(2);
    expect(said).toContainEqual(['sale', swapped.saleNumber, 'Tidak mengisi']);
    expect(said).toContainEqual(['sale', returned.saleNumber, 'Kabelnya longgar']);
    const { rows } = await h.queryInventory(
      'movementsById',
      { ids: lots.map((lot) => lot.movementId) },
      h.ownerId,
    );
    expect((rows as { note: string | null }[]).map((row) => row.note).sort()).toEqual([
      'Kabelnya longgar',
      'Tidak mengisi',
    ]);

    // A device whose sales have not come down still reads the stock moves, without the reasons.
    salesHere = false;
    const offline = await h.queryInventory(
      'movementsById',
      { ids: lots.map((lot) => lot.movementId) },
      h.ownerId,
    );
    expect((offline.rows as { note: string | null }[]).map((row) => row.note)).toEqual([
      null,
      null,
    ]);
  });

  test('store damage left in Rusak is not claimable once the supplier-fault pieces left it', async () => {
    const h = await harness(7717);
    const { itemId } = await setUp(h);
    h.advance(DAY);
    await toRusak(h, itemId, 2, 'store');
    // The two oldest pieces (the supplier's) go back on the shelf: what stays is the store's own.
    await h.runInventory('moveFromRusak', { itemId, qty: 2, note: 'Masih bagus' }, h.storeOwnerId);
    const row = (await h.queryInventory('getItem', { itemId }, h.ownerId)).rows[0] as ItemDetailRow;
    expect(row.rusak).toBe(2);
    expect(await claimable(h)).toEqual([]);
  });

  test('a piece stamped after the return that took it is not claimable again when refused', async () => {
    const h = await harness(7718);
    const supplierId = await supplier(h, 'Sumber Jaya');
    const itemId = await item(h, 'LCD Redmi Note 10');
    await deliver(h, supplierId, itemId, 5);
    h.advance(DAY);
    await toRusak(h, itemId, 1, 'supplier');
    const { returnId } = await send(h, supplierId, itemId, 1);
    expect(await claimable(h)).toEqual([]);
    // The phone that set the piece aside ran a day ahead: its move is stamped after the return.
    await h.db
      .updateTable('inventoryMovements')
      .set({ at: h.now() + DAY })
      .where('itemId', '=', itemId)
      .where('rusakCause', '=', 'supplier')
      .execute();
    h.advance(2 * DAY);
    await h.purchasing(
      'settleReturn',
      { returnId, outcome: 'refused', lines: [{ itemId, qty: 1 }], note: 'Garansi habis' },
      h.ownerId,
    );
    const row = (await h.queryInventory('getItem', { itemId }, h.ownerId)).rows[0] as ItemDetailRow;
    expect(row.rusak).toBe(1);
    expect(await claimable(h)).toEqual([]);
  });

  test('a part that came by Kiriman is claimed from the sending store’s supplier, where that is held', async () => {
    const a = await harness(7719);
    const b = await openRepairHarness(7720, {
      tenantId: a.tenantId,
      storeId: '01920000-0000-7000-8000-00000000b0b0',
      users: [
        a.cashierId,
        a.technicianId,
        a.technician2Id,
        a.zeroUserId,
        a.ownerId,
        a.storeOwnerId,
      ],
    });
    open.push(b);
    const supplierId = await supplier(a, 'Sumber Jaya');
    await a.purchasing('setSupplierWarranty', { supplierId, days: 7 }, a.ownerId);
    const itemId = await item(a, 'LCD Redmi Note 10');
    await deliver(a, supplierId, itemId, 5);
    const deliveredAt = a.now();
    a.advance(DAY);
    const { transferId } = (await a.runInventory(
      'sendTransfer',
      { toStoreId: b.storeId, note: null, lines: [{ itemId, qty: 2 }] },
      a.storeOwnerId,
    )) as { transferId: string };
    // A store's own phone pulls the business's lists and what names its store, nothing else.
    const held = new Set<string>();
    let arrival = 1;
    const pull = async (all: boolean) => {
      for (const op of await a.ownOps()) {
        const declared = { ...inventoryModule.operations, ...purchasingModule.operations }[op.type];
        const reaches =
          all || op.storeId === null || declared?.otherStore?.(op.payload) === b.storeId;
        if (held.has(op.id) || !reaches) continue;
        held.add(op.id);
        await b.deliverPulled(op, arrival++);
      }
    };
    await pull(false);
    b.advance(2 * DAY);
    await b.runInventory(
      'receiveTransfer',
      { transferId, lines: [{ itemId, qty: 2 }], note: null },
      b.storeOwnerId,
    );
    await toRusak(b, itemId, 1, 'supplier');
    // Store B never had a delivery of it, and its phone does not hold store A's.
    expect((await claimable(b))[0]).toMatchObject({ qty: 1, supplierId: null, deadline: null });
    // A reader that holds both stores (an owner's) names store A's supplier and its days.
    await pull(true);
    expect((await claimable(b))[0]).toMatchObject({
      qty: 1,
      supplierId,
      supplierName: 'Sumber Jaya',
      deliveredAt,
      deadline: storeDayBounds(deliveredAt + 7 * DAY).end - 1,
    });
  });

  test('only whoever buys reads the list', async () => {
    const h = await harness(7716);
    await setUp(h);
    await expectRefused(claimable(h, h.managerId), 'PERMISSION_DENIED');
  });
});

describe('who sends a return', () => {
  test('whoever buys or whoever returns parts, and nobody else', async () => {
    const h = await harness(7721);
    const { supplierId, itemId } = await setUp(h);
    const { returnId } = await send(h, supplierId, itemId, 1);
    await h.purchasing(
      'noteReturnShipping',
      { returnId, courier: 'JNE', resi: 'JP123', photo: null, paid: null },
      h.ownerId,
    );
    const ops = await h.ownOps();
    const sent = ops.find((op) => op.type === 'purchasing.return_sent')!;
    const tracked = ops.find((op) => op.type === 'purchasing.return_tracked')!;
    const holding =
      (...held: string[]) =>
      (_userId: string, permission: string) =>
        Promise.resolve(held.includes(permission));
    for (const op of [tracked, sent]) {
      // The return is judged again as if it had not arrived yet.
      if (op === sent) {
        await h.db.deleteFrom('purchasingReturns').where('id', '=', sent.entityId).execute();
      }
      for (const held of ['purchasing.buy', 'inventory.return_parts']) {
        await expect(
          h.checkRule(op, undefined, { holdsPermission: holding('inventory.read', held) }),
        ).resolves.toBeUndefined();
      }
      await expectRefused(
        h.checkRule(op, undefined, {
          holdsPermission: holding('inventory.read', 'inventory.receive', 'inventory.adjust'),
        }),
        'PERMISSION_DENIED',
        'purchasing.refusal.returnSendNotAllowed',
      );
    }
  });

  test('the parts leave stock only for someone who may send the return', async () => {
    const h = await harness(7722);
    const { supplierId, itemId } = await setUp(h);
    await send(h, supplierId, itemId, 1);
    const moved = (await h.ownOps()).find((op) => op.type === 'inventory.stock_returned')!;
    await h.db.deleteFrom('inventoryMovements').where('id', '=', moved.entityId).execute();
    await expectRefused(
      h.checkRule(moved, undefined, {
        holdsPermission: (_userId, permission) => Promise.resolve(permission === 'inventory.read'),
      }),
      'PERMISSION_DENIED',
      'purchasing.refusal.returnSendNotAllowed',
    );
  });
});

describe('how a return travels', () => {
  test('courier and resi are noted when sent or later, and corrected by noting again', async () => {
    const h = await harness(7731);
    const { supplierId, itemId } = await setUp(h);
    const { returnId } = await send(h, supplierId, itemId, 2);
    const photo = h.photo(1);
    expect(await shipping(h, returnId)).toMatchObject({
      courier: null,
      resi: null,
      photo: null,
      paid: null,
    });
    await h.purchasing(
      'noteReturnShipping',
      { returnId, courier: 'JNE', resi: null, photo: null, paid: null },
      h.ownerId,
    );
    await h.purchasing(
      'noteReturnShipping',
      { returnId, courier: 'J&T', resi: 'JP1234567890', photo, paid: null },
      h.ownerId,
    );
    expect(await shipping(h, returnId)).toMatchObject({
      courier: 'J&T',
      resi: 'JP1234567890',
      photo,
      paid: null,
    });
    await expectRefused(
      h.purchasing(
        'noteReturnShipping',
        {
          returnId: '01900000-0000-7000-8000-0000000007ab',
          courier: 'JNE',
          resi: null,
          photo: null,
          paid: null,
        },
        h.ownerId,
      ),
      'ENTITY_NOT_FOUND',
    );
  });

  const paid = (amount: number) => ({
    amount,
    drawer: 'cash',
    reason: 'Ongkir retur',
    category: 'transport',
  });

  test('shipping paid from a drawer is a store cost in Kas, once for a return', async () => {
    const h = await harness(7732);
    const { supplierId, itemId } = await setUp(h);
    const { returnId } = await send(h, supplierId, itemId, 2);
    // The resi's photo is the cost's proof.
    await expectRefused(
      h.purchasing(
        'noteReturnShipping',
        { returnId, courier: 'JNE', resi: 'JP1', photo: null, paid: paid(25_000) },
        h.ownerId,
      ),
      'VALIDATION_FAILED',
    );
    const { entryId } = (await h.purchasing(
      'noteReturnShipping',
      { returnId, courier: 'JNE', resi: 'JP1', photo: h.photo(2), paid: paid(25_000) },
      h.ownerId,
    )) as { entryId: string };
    expect((await shipping(h, returnId)).paid).toEqual({ entryId, amount: 25_000 });
    const entry = await h.db
      .selectFrom('moneyEntries')
      .selectAll()
      .where('id', '=', entryId)
      .executeTakeFirstOrThrow();
    expect([Number(entry.amount), entry.reason, entry.voidedBy]).toEqual([
      25_000,
      'Ongkir retur',
      null,
    ]);

    await expectRefused(
      h.purchasing(
        'noteReturnShipping',
        { returnId, courier: 'JNE', resi: 'JP1', photo: h.photo(3), paid: paid(10_000) },
        h.ownerId,
      ),
      'VALIDATION_FAILED',
      'purchasing.refusal.returnShippingPaid',
    );

    // Cancelled in Kas, it no longer stands: the return shows none and may be paid again.
    await h.money('voidCashMove', { entryId, reason: 'Salah ketik nominal' }, h.ownerId);
    expect((await shipping(h, returnId)).paid).toBeNull();
    await h.purchasing(
      'noteReturnShipping',
      { returnId, courier: 'JNE', resi: 'JP1', photo: h.photo(4), paid: paid(20_000) },
      h.ownerId,
    );
    expect((await shipping(h, returnId)).paid).toMatchObject({ amount: 20_000 });
    // Someone who buys but does not read Kas cannot tell a cancelled cost: they see the latest.
    const unread = await returnShippingHandler({ returnId }, {
      db: h.db,
      tenantId: h.tenantId,
      storeId: h.storeId,
      hasPermission: (permission: string) => permission !== 'money.read',
    } as unknown as Parameters<typeof returnShippingHandler>[1]);
    expect(unread.rows[0]!.paid).toMatchObject({ amount: 20_000 });
  });

  test('a record of shipping stands only on the Kas record it names', async () => {
    const h = await harness(7733);
    const { supplierId, itemId } = await setUp(h);
    const { returnId } = await send(h, supplierId, itemId, 1);
    const other = await send(h, supplierId, itemId, 1);
    await h.purchasing(
      'noteReturnShipping',
      { returnId, courier: 'JNE', resi: 'JP1', photo: h.photo(2), paid: paid(25_000) },
      h.ownerId,
    );
    const link = (await h.ownOps()).find((op) => op.type === 'purchasing.return_shipping_paid')!;
    // The same cost recorded a second time, on this return or forged onto another.
    await expectRefused(
      h.checkRule(link),
      'VALIDATION_FAILED',
      'purchasing.refusal.alreadyRecorded',
    );
    await expectRefused(
      h.checkRule({
        ...link,
        payload: { ...(link.payload as object), returnId: other.returnId },
      } as SignedOperation),
      'VALIDATION_FAILED',
      'purchasing.refusal.alreadyRecorded',
    );
    await h.db.deleteFrom('purchasingReturnShipping').where('id', '=', link.entityId).execute();
    await expect(h.checkRule(link)).resolves.toBeUndefined();
    const forged = (change: Partial<SignedOperation>, payload: Record<string, unknown> = {}) =>
      ({
        ...link,
        ...change,
        payload: { ...(link.payload as object), ...payload },
      }) as SignedOperation;
    // No money moved under that id, another amount, another drawer, or someone else's cost.
    for (const op of [
      forged({ entityId: '01900000-0000-7000-8000-0000000007ac' }),
      forged({}, { amount: 250_000 }),
      forged({}, { drawer: 'laci-dua' }),
      forged({ userId: h.storeOwnerId }),
    ]) {
      await expectRefused(
        h.checkRule(op),
        'VALIDATION_FAILED',
        'purchasing.refusal.moneyNotRecorded',
      );
    }
  });

  test("the drawer's cash-out limit holds for shipping as for any store cost", async () => {
    const h = await harness(7734);
    const { supplierId, itemId } = await setUp(h);
    const { returnId } = await send(h, supplierId, itemId, 2);
    await h.money(
      'saveDrawer',
      { drawer: 'cash', name: 'Laci utama', cashOutLimit: 20_000 },
      h.ownerId,
    );
    await h.purchasing(
      'noteReturnShipping',
      { returnId, courier: 'JNE', resi: 'JP1', photo: h.photo(2), paid: paid(25_000) },
      h.ownerId,
    );
    const cost = (await h.ownOps()).filter((op) => op.type === 'money.cash_moved').at(-1)!;
    await h.db.deleteFrom('moneyEntries').where('id', '=', cost.entityId).execute();
    // Someone who does not own the store's money is held to the drawer's limit.
    const err = await h
      .checkRule(cost, undefined, {
        holdsPermission: (_userId, permission) =>
          Promise.resolve(permission !== 'money.manage_accounts'),
      })
      .then(
        () => null,
        (e: unknown) => e,
      );
    expect(refusalKeyOf(err)).toBe('money.refusal.cashOutNeedsApproval');
  });
});

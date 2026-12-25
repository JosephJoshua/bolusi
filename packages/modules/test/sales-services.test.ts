// Jasa (product-scope.md, "POS: selling goods"): services such as "Pasang tempered glass" or
// "Ongkir", sold at the counter from a Jasa category with no stock. Fixed when the category is made.
import { afterEach, describe, expect, test } from 'vitest';

import { DomainError, refusalKeyOf } from '@bolusi/core';
import type { SignedOperation } from '@bolusi/schemas';

import { saleSoldWhole } from '../src/sales/rules.js';
import { openRepairHarness, type RepairHarness } from './support/repair-harness.js';

const open: RepairHarness[] = [];
afterEach(async () => {
  for (const h of open.splice(0)) await h.close();
});

async function harness(seed: number): Promise<RepairHarness> {
  const h = await openRepairHarness(seed);
  open.push(h);
  return h;
}

async function expectRefused(p: Promise<unknown>, refusal: string): Promise<void> {
  const err = await p.then(
    () => new Error(`expected ${refusal}, but the call resolved`),
    (e: unknown) => e,
  );
  expect(err).toBeInstanceOf(DomainError);
  expect(refusalKeyOf(err)).toBe(refusal);
}

interface Shop {
  readonly jasa: string;
  readonly goods: string;
  readonly pasang: string;
  readonly glass: string;
}

/** A Jasa category with "Pasang tempered glass" (Rp 10.000), and a tempered glass (Rp 35.000, 5 in stock). */
async function shop(h: RepairHarness): Promise<Shop> {
  await h.sales(
    'setPriceCategories',
    { basis: null, umum: { name: 'Umum', bonLimit: 0 }, others: [] },
    h.ownerId,
  );
  const category = async (name: string, service: boolean) =>
    (
      (await h.runInventory(
        'addCategory',
        { name, isPart: false, service, fields: [], nameFormat: name },
        h.ownerId,
      )) as { categoryId: string }
    ).categoryId;
  const jasa = await category('Jasa', true);
  const goods = await category('Tempered glass', false);
  const item = async (name: string, categoryId: string, price: number) => {
    const { itemId } = (await h.runInventory(
      'addItem',
      { name, code: null, fits: [], categoryId },
      h.storeOwnerId,
    )) as { itemId: string };
    await h.sales('setPrices', { itemId, prices: [{ categoryId: h.tenantId, price }] }, h.ownerId);
    return itemId;
  };
  const pasang = await item('Pasang tempered glass', jasa, 10_000);
  const glass = await item('Tempered glass 9D', goods, 35_000);
  await h.runInventory('countStock', { counts: [{ itemId: glass, counted: 5 }] }, h.storeOwnerId);
  return { jasa, goods, pasang, glass };
}

async function item(h: RepairHarness, itemId: string) {
  return (await h.queryInventory('getItem', { itemId }, h.cashierId)).rows[0] as {
    onHand: number;
    service: boolean;
    movements: unknown[];
  };
}

async function sellBoth(h: RepairHarness, s: Shop) {
  return (await h.sales(
    'recordSale',
    {
      customerId: null,
      lines: [
        { itemId: s.glass, qty: 1 },
        { itemId: s.pasang, qty: 1 },
      ],
      payments: [{ account: 'cash', amount: 45_000 }],
    },
    h.cashierId,
  )) as { saleId: string; saleNumber: string; total: number };
}

async function ops(h: RepairHarness, type: string): Promise<SignedOperation[]> {
  return (await h.ownOps()).filter((op) => op.type === type);
}

describe('Jasa at the counter', () => {
  test('a cart whose phone lost it lists Jasa with no stock, not with none left', async () => {
    const h = await harness(41);
    const s = await shop(h);
    const checkoutId = '01920000-0000-7000-8000-0000000000c1';
    const { saleNumber } = (await h.sales(
      'openCheckout',
      {
        checkoutId,
        customerId: null,
        lines: [s.glass, s.pasang].map((itemId) => ({ itemId, qty: 1 })),
      },
      h.cashierId,
    )) as { saleNumber: string };
    await h.money(
      'receivePayments',
      {
        document: { kind: 'sales.sale', id: checkoutId, label: saleNumber },
        payments: [{ account: 'cash', amount: 45_000 }],
      },
      h.cashierId,
    );
    const { rows } = await h.salesQuery(
      'lostCarts',
      { paidBefore: Number.MAX_SAFE_INTEGER },
      h.cashierId,
    );
    expect(rows).toMatchObject([
      {
        lines: [
          { itemId: s.glass, onHand: 5 },
          { itemId: s.pasang, onHand: null },
        ],
      },
    ]);
  });

  test('prices come with the pieces here, and a Jasa has none to count', async () => {
    const h = await harness(42);
    const s = await shop(h);
    const { rows } = await h.salesQuery(
      'itemPrices',
      { itemIds: [s.glass, s.pasang] },
      h.cashierId,
    );
    expect(Object.fromEntries(rows.map((row) => [row.itemId, row.onHand]))).toEqual({
      [s.glass]: 5,
      [s.pasang]: null,
    });
  });

  test('a service sells with the goods, charged in full, and leaves no stock', async () => {
    const h = await harness(1);
    const s = await shop(h);
    const sale = await sellBoth(h, s);
    expect(sale.total).toBe(45_000);
    expect(await item(h, s.glass)).toMatchObject({ onHand: 4, service: false });
    expect(await item(h, s.pasang)).toMatchObject({ onHand: 0, service: true, movements: [] });
    // Only the glass left stock under the sale.
    const sold = await ops(h, 'inventory.item_sold');
    expect(sold.map((op) => (op.payload as { itemId: string }).itemId)).toEqual([s.glass]);
    const row = (await h.salesQuery('sale', { saleId: sale.saleId }, h.cashierId)).rows[0] as {
      settled: boolean;
      lines: { itemId: string; service: boolean }[];
    };
    expect(row.settled).toBe(true);
    expect(row.lines.find((line) => line.itemId === s.pasang)?.service).toBe(true);
  });

  test('the Barang list shows a service, and no stock list or stock picker does', async () => {
    const h = await harness(2);
    const s = await shop(h);
    const ids = async (input: Record<string, unknown>) =>
      ((await h.queryInventory('listItems', input, h.cashierId)).rows as { id: string }[]).map(
        (row) => row.id,
      );
    expect(await ids({})).toContain(s.pasang);
    expect(await ids({ stockOnly: true })).not.toContain(s.pasang);
    expect(await ids({ filter: 'outOfStock' })).not.toContain(s.pasang);
    expect(await ids({ filter: 'belowZero' })).not.toContain(s.pasang);
  });

  test('nothing counts, takes, sets aside or receives a service', async () => {
    const h = await harness(3);
    const s = await shop(h);
    await expectRefused(
      h.runInventory('countStock', { counts: [{ itemId: s.pasang, counted: 3 }] }, h.storeOwnerId),
      'inventory.refusal.serviceNoStock',
    );
    // The sale's stock op for a service, as a modified app might send it, is refused too.
    const sale = await sellBoth(h, s);
    const [sold] = await ops(h, 'inventory.item_sold');
    const forged = {
      ...sold!,
      entityId: '0191e000-0000-7000-8000-0000000000c1',
      payload: {
        itemId: s.pasang,
        qty: 1,
        sink: { kind: 'sale', id: sale.saleId, label: sale.saleNumber },
      },
    } as SignedOperation;
    await expectRefused(h.checkRule(forged), 'inventory.refusal.serviceNoStock');
  });
});

describe('a Jasa category', () => {
  test('is never a sparepart category, and stays Jasa once made', async () => {
    const h = await harness(4);
    const s = await shop(h);
    await expectRefused(
      h.runInventory(
        'addCategory',
        { name: 'Servis', isPart: true, service: true, fields: [], nameFormat: 'Servis' },
        h.ownerId,
      ),
      'inventory.refusal.servicePart',
    );
    await expectRefused(
      h.runInventory(
        'editCategory',
        {
          categoryId: s.jasa,
          name: 'Jasa',
          isPart: true,
          fields: [],
          nameFormat: 'Jasa',
          archived: false,
        },
        h.ownerId,
      ),
      'inventory.refusal.servicePart',
    );
    const categories = (await h.queryInventory('listCategories', {}, h.ownerId)).rows as {
      id: string;
      service: boolean;
    }[];
    expect(categories.find((c) => c.id === s.jasa)?.service).toBe(true);
    expect(categories.find((c) => c.id === s.goods)?.service).toBe(false);
  });

  test('an item never moves between Jasa and stocked goods', async () => {
    const h = await harness(5);
    const s = await shop(h);
    const move = (itemId: string, name: string, categoryId: string) =>
      h.runInventory(
        'editItem',
        { itemId, name, code: null, fits: [], categoryId, archived: false },
        h.storeOwnerId,
      );
    await expectRefused(
      move(s.glass, 'Tempered glass 9D', s.jasa),
      'inventory.refusal.serviceKindFixed',
    );
    await expectRefused(
      move(s.pasang, 'Pasang tempered glass', s.goods),
      'inventory.refusal.serviceKindFixed',
    );
  });
});

describe('taking back a sale with a service', () => {
  test('a cancel brings the goods back and takes the whole charge off', async () => {
    const h = await harness(6);
    const s = await shop(h);
    const sale = await sellBoth(h, s);
    await h.sales('cancelSale', { saleId: sale.saleId, reason: 'Batal' }, h.storeOwnerId);
    expect((await item(h, s.glass)).onHand).toBe(5);
    expect((await item(h, s.pasang)).movements).toEqual([]);
    const back = await ops(h, 'inventory.item_sale_reversed');
    expect(back.map((op) => (op.payload as { itemId: string }).itemId)).toEqual([s.glass]);
    expect((await ops(h, 'sales.service_taken_back')).map((op) => op.payload)).toEqual([
      { itemId: s.pasang, qty: 1 },
    ]);
  });

  test('a service returned gives its share back and brings nothing to stock', async () => {
    const h = await harness(7);
    const s = await shop(h);
    const sale = await sellBoth(h, s);
    const returned = (await h.sales(
      'returnSale',
      {
        saleId: sale.saleId,
        reason: 'Tidak jadi dipasang',
        lines: [{ itemId: s.pasang, qty: 1, damaged: false }],
      },
      h.storeOwnerId,
    )) as { amount: number };
    expect(returned.amount).toBe(10_000);
    expect(await ops(h, 'inventory.item_sale_reversed')).toEqual([]);
    expect((await ops(h, 'sales.service_taken_back')).map((op) => op.payload)).toEqual([
      { itemId: s.pasang, qty: 1 },
    ]);
    expect((await item(h, s.glass)).onHand).toBe(4);
    // Only a Jasa line, only as much as was taken back.
    const [back] = await ops(h, 'sales.service_taken_back');
    const forged = (payload: Record<string, unknown>) =>
      h.checkRule({ ...back!, payload } as SignedOperation);
    await expectRefused(forged({ itemId: s.glass, qty: 1 }), 'sales.refusal.notOnSale');
    await expectRefused(forged({ itemId: s.pasang, qty: 2 }), 'sales.refusal.notOnSale');
    // A service has no warranty swap.
    await expect(
      h.sales(
        'claimWarranty',
        { saleId: sale.saleId, itemId: s.pasang, qty: 1, reason: 'Rusak', cause: 'supplier' },
        h.storeOwnerId,
      ),
    ).rejects.toBeInstanceOf(DomainError);
  });
});

describe('a sale stands whole only with its goods out of stock, Jasa aside', () => {
  test('a sale with a Jasa line stands; the same sale with no goods out is refused', async () => {
    const h = await harness(8);
    const s = await shop(h);
    await sellBoth(h, s);
    const [settled] = await ops(h, 'sales.sale_settled');
    // The Jasa line left no stock, and the sale still stands.
    await expect(saleSoldWhole(settled!, h.db)).resolves.toBeUndefined();
    // Its goods put back on the shelf by hand: the sale no longer stands.
    await h.db.deleteFrom('inventoryMovements').where('useId', '=', settled!.entityId).execute();
    await expectRefused(saleSoldWhole(settled!, h.db), 'sales.refusal.notSold');
  });
});

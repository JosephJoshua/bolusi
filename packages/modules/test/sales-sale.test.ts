// A sale at the counter through the real runtime (product-scope.md, "POS: selling goods"): each
// item at the customer's category price, its pieces out of stock, the money into the drawer, and
// the rules the server runs again on every op.
import { afterEach, describe, expect, test } from 'vitest';

import { createUuidV7Generator, DomainError, refusalKeyOf } from '@bolusi/core';
import { storeDayBounds, type SignedOperation } from '@bolusi/schemas';

import { initI18n } from '@bolusi/i18n';

import type { ApprovalRow } from '../src/approvals/queries.js';
import type { DocumentMoney } from '../src/money/queries.js';
import { cashBackAfter, giveBackOf, handCashBack } from '../src/sales/sale-cancel.js';
import { priceCategoriesBasisOf, salesModule, type PriceCategoryRow } from '../src/sales/index.js';
import { SALES_OP } from '../src/sales/constants.js';
import enCatalog from '../src/sales/i18n/en.json' with { type: 'json' };
import idCatalog from '../src/sales/i18n/id.json' with { type: 'json' };
import { registerSalesCatalog } from '../src/sales/i18n.js';
import { paidUpByQr, saleHint, saleHintKey } from '../src/sales/sale.js';
import { CASH_ACCOUNT, SYSTEM_ACCOUNT } from '../src/money/constants.js';
import { DEPOSIT_METHOD } from '../src/money/payment-entry.js';
import { saleCancelStatus } from '../src/sales/sale-cancel.js';
import { discountRequest, discountStatus } from '../src/sales/sale-discount.js';
import type { SaleRow } from '../src/sales/queries.js';
import { openRepairHarness, refuseOwnOp, type RepairHarness } from './support/repair-harness.js';

const open: RepairHarness[] = [];
afterEach(async () => {
  for (const h of open.splice(0)) await h.close();
});

/** The list a save edits from, as the screens send it. */
async function listBasis(h: RepairHarness): Promise<number | null> {
  return priceCategoriesBasisOf(
    (await h.salesQuery('priceCategories', {}, h.ownerId)).rows as unknown as PriceCategoryRow[],
  );
}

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

async function refusalOf(
  h: RepairHarness,
  op: SignedOperation,
  withinLimit?: (userId: string) => Promise<boolean>,
): Promise<string | null> {
  return h.checkRule(op, withinLimit).then(
    () => null,
    (e: unknown) => refusalKeyOf(e) ?? String(e),
  );
}

interface Shop {
  readonly reseller: string;
  readonly softcase: string;
  readonly charger: string;
}

/** Umum and Reseller, a softcase (Rp 35.000, Reseller Rp 25.000) and a charger (Rp 120.000). */
async function shop(h: RepairHarness): Promise<Shop> {
  const { categoryIds } = (await h.sales(
    'setPriceCategories',
    {
      basis: await listBasis(h),
      umum: { name: 'Umum', bonLimit: 0 },
      others: [{ name: 'Reseller', bonLimit: 500_000 }],
    },
    h.ownerId,
  )) as { categoryIds: string[] };
  const reseller = categoryIds[0]!;
  const add = async (name: string, stock: number) => {
    const { itemId } = (await h.runInventory(
      'addItem',
      { name, code: null, fits: [] },
      h.storeOwnerId,
    )) as { itemId: string };
    await h.runInventory('countStock', { counts: [{ itemId, counted: stock }] }, h.storeOwnerId);
    return itemId;
  };
  const softcase = await add('Softcase iPhone 13', 5);
  const charger = await add('Charger Samsung 25W', 2);
  await h.sales(
    'setPrices',
    {
      itemId: softcase,
      prices: [
        { categoryId: h.tenantId, price: 35_000 },
        { categoryId: reseller, price: 25_000 },
      ],
    },
    h.ownerId,
  );
  await h.sales(
    'setPrices',
    { itemId: charger, prices: [{ categoryId: h.tenantId, price: 120_000 }] },
    h.ownerId,
  );
  return { reseller, softcase, charger };
}

async function onHand(h: RepairHarness, itemId: string): Promise<number> {
  const row = (await h.queryInventory('getItem', { itemId }, h.cashierId)).rows[0] as {
    onHand: number;
  };
  return row.onHand;
}

async function sell(
  h: RepairHarness,
  input: {
    customerId?: string | null;
    lines: { itemId: string; qty: number }[];
    payments: { account: string; amount: number; tendered?: number | null }[];
  },
  userId = h.cashierId,
) {
  return (await h.sales(
    'recordSale',
    { customerId: input.customerId ?? null, lines: input.lines, payments: input.payments },
    userId,
  )) as { saleId: string; saleNumber: string; total: number };
}

async function ops(h: RepairHarness, type: string): Promise<SignedOperation[]> {
  return (await h.ownOps()).filter((op) => op.type === type);
}

function withPayload(op: SignedOperation, patch: Record<string, unknown>): SignedOperation {
  return { ...op, payload: { ...(op.payload as object), ...patch } } as SignedOperation;
}

describe('a sale at the counter', () => {
  test('the number of a sale or a waiting cart the server refused is not given out again', async () => {
    const h = await harness(6191);
    const { charger } = await shop(h);
    const next = async () =>
      (await h.salesQuery('nextSaleNumber', { deviceId: h.deviceId }, h.cashierId)).rows[0]
        .saleNumber as string;
    const refuse = async (type: string) => refuseOwnOp(h, (await ops(h, type)).at(-1)!);
    const lines = [{ itemId: charger, qty: 1 }];
    const sale = await sell(h, { lines, payments: [{ account: 'cash', amount: 120_000 }] });
    const after = await next();
    await refuse(SALES_OP.saleRecorded);
    expect(await next()).toBe(after);
    const cart = (await h.sales(
      'openCheckout',
      { checkoutId: h.photo(1).mediaId, customerId: null, lines },
      h.cashierId,
    )) as { saleNumber: string };
    expect(cart.saleNumber).toBe(after);
    expect(cart.saleNumber).not.toBe(sale.saleNumber);
    await refuse(SALES_OP.checkoutOpened);
    expect(await next()).not.toBe(cart.saleNumber);
  });

  test('an anonymous sale sells at Umum, takes stock out and puts the cash in the drawer', async () => {
    const h = await harness(1);
    const { softcase, charger } = await shop(h);
    const sale = await sell(h, {
      lines: [
        { itemId: softcase, qty: 2 },
        { itemId: charger, qty: 1 },
        // The same item scanned again joins its line.
        { itemId: softcase, qty: 1 },
      ],
      payments: [{ account: 'cash', amount: 225_000, tendered: 250_000 }],
    });
    expect(sale.total).toBe(3 * 35_000 + 120_000);
    expect(sale.saleNumber).toMatch(/^J-[0-9A-Z]{3}-0001$/);

    const row = (await h.salesQuery('sale', { saleId: sale.saleId }, h.cashierId)).rows[0];
    expect(row).toMatchObject({
      saleNumber: sale.saleNumber,
      customerId: null,
      categoryId: h.tenantId,
      total: 225_000,
      pieces: 4,
      settled: true,
      lines: [
        { itemId: softcase, name: 'Softcase iPhone 13', qty: 3, unitPrice: 35_000 },
        { itemId: charger, name: 'Charger Samsung 25W', qty: 1, unitPrice: 120_000 },
      ],
    });
    expect(await onHand(h, softcase)).toBe(2);
    expect(await onHand(h, charger)).toBe(1);

    const money = (
      await h.moneyQuery('documentMoney', { kind: 'sales.sale', id: sale.saleId }, h.cashierId)
    ).rows[0] as { balance: number; charged: number; paid: number };
    expect(money).toMatchObject({ balance: 0, charged: 225_000, paid: 225_000 });

    // The next sale on this device takes the next number.
    const next = await sell(h, {
      lines: [{ itemId: charger, qty: 1 }],
      payments: [{ account: 'cash', amount: 120_000 }],
    });
    expect(next.saleNumber).toBe(sale.saleNumber.replace(/0001$/, '0002'));

    // Riwayat penjualan: the day's sales, newest first, each with its items' names.
    const day = (await h.salesQuery('daySales', { from: 0, to: Date.now() + 60_000 }, h.cashierId))
      .rows as { saleNumber: string; total: number; pieces: number; itemNames: string[] }[];
    expect(day.map((row) => row.saleNumber)).toEqual([next.saleNumber, sale.saleNumber]);
    expect(day[1]).toMatchObject({
      total: 225_000,
      pieces: 4,
      itemNames: ['Softcase iPhone 13', 'Charger Samsung 25W'],
    });
    expect((await h.salesQuery('daySales', { from: 0, to: 1 }, h.cashierId)).rows).toEqual([]);

    // A search finds a sale of any day by what was sold (typos too), its number or its total.
    const find = async (text: string): Promise<string[]> =>
      (
        (await h.salesQuery('findSales', { text }, h.cashierId)).rows as { saleNumber: string }[]
      ).map((row) => row.saleNumber);
    expect(await find('softcase')).toEqual([sale.saleNumber]);
    expect(await find('sofcase ipone')).toEqual([sale.saleNumber]);
    expect(await find('charger samsung')).toEqual([next.saleNumber, sale.saleNumber]);
    // Both words fit only the first sale; the second, a charger alone, is left out.
    expect(await find('charger softcase')).toEqual([sale.saleNumber]);
    expect(await find(sale.saleNumber.toLowerCase())).toEqual([sale.saleNumber]);
    expect(await find('225.000')).toEqual([sale.saleNumber]);
    expect(await find('zzzzzz')).toEqual([]);
  });

  test("a named customer buys at their category's price", async () => {
    const h = await harness(2);
    const { reseller, softcase, charger } = await shop(h);
    const { customerId } = (await h.run(
      'registerCustomer',
      { name: 'Konter Maju', phone: '081234567890' },
      h.cashierId,
    )) as { customerId: string };
    await h.sales('setCustomerCategory', { customerId, categoryId: reseller }, h.managerId);
    const sale = await sell(h, {
      customerId,
      lines: [
        { itemId: softcase, qty: 4 },
        // No Reseller price of its own: Umum's.
        { itemId: charger, qty: 1 },
      ],
      payments: [{ account: 'cash', amount: 4 * 25_000 + 120_000 }],
    });
    const row = (await h.salesQuery('sale', { saleId: sale.saleId }, h.cashierId)).rows[0] as {
      categoryId: string;
      customerName: string | null;
      customerPhone: string | null;
      lines: { unitPrice: number }[];
    };
    expect(row.categoryId).toBe(reseller);
    // What its receipt names, and where it is sent.
    expect(row.customerName).toBe('Konter Maju');
    expect(row.customerPhone).toBe('081234567890');
    // Searched by who bought, and by who bought what.
    for (const text of ['konter maju', 'maju charger']) {
      expect((await h.salesQuery('findSales', { text }, h.cashierId)).rows).toMatchObject([
        { saleNumber: sale.saleNumber },
      ]);
    }
    expect(row.lines.map((line) => line.unitPrice)).toEqual([25_000, 120_000]);
  });

  test('Jual lists what sold most first, less what came back, then the rest by name', async () => {
    const h = await harness(104);
    const { softcase, charger } = await shop(h);
    const { itemId: earphone } = (await h.runInventory(
      'addItem',
      { name: 'Anker Earphone', code: null, fits: [] },
      h.storeOwnerId,
    )) as { itemId: string };
    const listed = async (input: Record<string, unknown> = {}) =>
      (
        (await h.queryInventory('listItems', { bestSellersAt: h.now(), ...input }, h.cashierId))
          .rows as { id: string }[]
      ).map((item) => item.id);
    // Nothing sold yet: by name.
    expect(await listed()).toEqual([earphone, charger, softcase]);
    const back = await sell(h, {
      lines: [{ itemId: charger, qty: 2 }],
      payments: [{ account: 'cash', amount: 240_000 }],
    });
    await sell(h, {
      lines: [{ itemId: softcase, qty: 1 }],
      payments: [{ account: 'cash', amount: 35_000 }],
    });
    h.advance(1);
    expect(await listed()).toEqual([charger, softcase, earphone]);
    expect(await listed({ bestSellersAt: null })).toEqual([earphone, charger, softcase]);
    expect(await listed({ sort: 'name.asc' })).toEqual([earphone, charger, softcase]);
    // Page by page keeps the order.
    expect(await listed({ limit: 1, offset: 1 })).toEqual([softcase]);
    // Two months on, what sold then says nothing.
    expect(await listed({ bestSellersAt: h.now() + 61 * 86_400_000 })).toEqual([
      earphone,
      charger,
      softcase,
    ]);
    await h.sales('cancelSale', { saleId: back.saleId, reason: 'Batal' }, h.storeOwnerId);
    h.advance(1);
    expect(await listed()).toEqual([softcase, earphone, charger]);
  });

  test('selling past the stock shown is allowed: the count can be wrong', async () => {
    const h = await harness(3);
    const { charger } = await shop(h);
    await sell(h, {
      lines: [{ itemId: charger, qty: 3 }],
      payments: [{ account: 'cash', amount: 360_000 }],
    });
    expect(await onHand(h, charger)).toBe(-1);
  });

  test('an item with no price, or a payment that is not the total, is not rung up', async () => {
    const h = await harness(4);
    const { softcase } = await shop(h);
    const { itemId: unpriced } = (await h.runInventory(
      'addItem',
      { name: 'Kabel data', code: null, fits: [] },
      h.storeOwnerId,
    )) as { itemId: string };
    await expectRefused(
      sell(h, {
        lines: [{ itemId: unpriced, qty: 1 }],
        payments: [{ account: 'cash', amount: 10_000 }],
      }),
      'VALIDATION_FAILED',
    );
    await expectRefused(
      sell(h, {
        lines: [{ itemId: softcase, qty: 1 }],
        payments: [{ account: 'cash', amount: 30_000 }],
      }),
      'VALIDATION_FAILED',
    );
    expect(await ops(h, 'sales.sale_recorded')).toHaveLength(0);
    expect(await onHand(h, softcase)).toBe(5);
  });

  test('a technician cannot sell', async () => {
    const h = await harness(5);
    const { softcase } = await shop(h);
    await expectRefused(
      sell(
        h,
        { lines: [{ itemId: softcase, qty: 1 }], payments: [{ account: 'cash', amount: 35_000 }] },
        h.technicianId,
      ),
      'PERMISSION_DENIED',
    );
  });

  test('every sale op is written only where a counter sells, never in a pure warehouse', () => {
    for (const type of ['sales.sale_recorded', 'sales.sale_settled']) {
      expect(salesModule.operations[type]?.places).toEqual(['store', 'warehouse']);
    }
  });
});

describe('a customer added at the till', () => {
  test('joins the shared list at Umum, and the same name and number is the same customer', async () => {
    const h = await harness(21);
    const first = (await h.sales(
      'addSaleCustomer',
      { name: 'Yakobus Wenda', phone: '0812-3456-7890' },
      h.cashierId,
    )) as { customerId: string };
    const again = (await h.sales(
      'addSaleCustomer',
      { name: ' yakobus  wenda ', phone: '081234567890' },
      h.cashierId,
    )) as { customerId: string };
    expect(again.customerId).toBe(first.customerId);
    const found = (await h.salesQuery('saleCustomers', { text: 'Yakobus' }, h.cashierId)).rows;
    expect(found).toEqual([
      {
        id: first.customerId,
        name: 'Yakobus Wenda',
        phone: '081234567890',
        joined: [],
        categoryId: h.tenantId,
      },
    ]);
    expect((await ops(h, 'repair.customer_registered')).length).toBe(1);
    // Someone who takes in no servisan adds no customer either.
    await expectRefused(
      h.sales('addSaleCustomer', { name: 'Orang lain', phone: null }, h.technicianId),
      'PERMISSION_DENIED',
    );
  });

  test('a Gudang that sells may add customers, though it takes in no servisan', async () => {
    const { repairModule } = await import('../src/repair/index.js');
    for (const type of ['repair.customer_registered', 'repair.customer_details_corrected']) {
      expect(repairModule.operations[type]?.places).toEqual(['store', 'warehouse']);
    }
    expect(repairModule.places).toEqual(['store']);
  });
});

describe('the server judges each op of a sale again', () => {
  async function rungUp(h: RepairHarness) {
    const shopItems = await shop(h);
    const sale = await sell(h, {
      lines: [{ itemId: shopItems.softcase, qty: 2 }],
      payments: [{ account: 'cash', amount: 70_000 }],
    });
    const [recorded] = await ops(h, 'sales.sale_recorded');
    return { ...shopItems, sale, recorded: recorded! };
  }

  test('a price, a total or a category the counter typed is refused', async () => {
    const h = await harness(10);
    const { recorded, softcase, reseller } = await rungUp(h);
    // Judged as a new sale: another id and the next number.
    const fresh = (patch: Record<string, unknown>) =>
      withPayload(
        { ...recorded, entityId: '0191e000-0000-7000-8000-0000000000aa' } as SignedOperation,
        {
          saleNumber: (recorded.payload as { saleNumber: string }).saleNumber.replace(
            /0001$/,
            '0009',
          ),
          ...patch,
        },
      );
    expect(await refusalOf(h, fresh({}))).toBeNull();
    const line = { itemId: softcase, name: 'Softcase iPhone 13', qty: 2, unitPrice: 20_000 };
    expect(await refusalOf(h, fresh({ lines: [line], total: 40_000 }))).toBe(
      'sales.refusal.wrongPrice',
    );
    expect(await refusalOf(h, fresh({ total: 60_000 }))).toBe('sales.refusal.wrongTotal');
    // An anonymous sale at Reseller prices.
    expect(
      await refusalOf(
        h,
        fresh({ categoryId: reseller, lines: [{ ...line, unitPrice: 25_000 }], total: 50_000 }),
      ),
    ).toBe('sales.refusal.wrongCategory');
    // The number this sale already used.
    expect(
      await refusalOf(h, {
        ...recorded,
        entityId: '0191e000-0000-7000-8000-0000000000ab',
      } as SignedOperation),
    ).toBe('sales.refusal.saleNumberUsed');
  });

  test('a sale made before the price changed stands at the price it saw', async () => {
    const h = await harness(11);
    const { recorded, softcase } = await rungUp(h);
    h.advance(60_000);
    await h.sales(
      'setPrices',
      { itemId: softcase, prices: [{ categoryId: h.tenantId, price: 40_000 }] },
      h.ownerId,
    );
    const offline = withPayload(
      { ...recorded, entityId: '0191e000-0000-7000-8000-0000000000ac' } as SignedOperation,
      {
        saleNumber: (recorded.payload as { saleNumber: string }).saleNumber.replace(
          /0001$/,
          '0002',
        ),
      },
    );
    expect(await refusalOf(h, offline)).toBeNull();
  });

  /** The sale op again under another id and number, stamped `timestamp`, two at `unitPrice`. */
  function forged(
    recorded: SignedOperation,
    n: number,
    timestamp: number,
    unitPrice: number,
    patch: Record<string, unknown> = {},
  ): SignedOperation {
    const payload = recorded.payload as { saleNumber: string; lines: { qty: number }[] };
    const tail = String(n).padStart(4, '0');
    return withPayload(
      {
        ...recorded,
        entityId: `0191e000-0000-7000-8000-00000000${tail}`,
        timestamp,
      } as SignedOperation,
      {
        saleNumber: payload.saleNumber.replace(/0001$/, tail),
        lines: payload.lines.map((line) => ({ ...line, unitPrice })),
        total: payload.lines.reduce((sum, line) => sum + line.qty * unitPrice, 0),
        ...patch,
      },
    );
  }

  test('a sale stamped before a price change is judged at the price of its time', async () => {
    const h = await harness(14);
    const { recorded, softcase } = await rungUp(h);
    const [firstPrice] = await ops(h, 'sales.prices_set');
    h.advance(60_000);
    await h.sales(
      'setPrices',
      { itemId: softcase, prices: [{ categoryId: h.tenantId, price: 40_000 }] },
      h.ownerId,
    );
    const listChanged = h.now();
    h.advance(60_000);
    await h.sales(
      'setStorePrices',
      { prices: [{ itemId: softcase, categoryId: h.tenantId, price: 38_000 }] },
      h.storeOwnerId,
    );
    h.advance(60_000);
    const before = recorded.timestamp;
    const wrongPrice = 'sales.refusal.wrongPrice';
    // A modified app backdating a sale under the last change still meets the price of that time.
    expect(await refusalOf(h, forged(recorded, 2, before, 1))).toBe(wrongPrice);
    expect(await refusalOf(h, forged(recorded, 3, before, 40_000))).toBe(wrongPrice);
    expect(await refusalOf(h, forged(recorded, 4, before, 35_000))).toBeNull();
    // Between the list's change and the store's own price, the list's new price.
    expect(await refusalOf(h, forged(recorded, 5, listChanged + 1, 40_000))).toBeNull();
    expect(await refusalOf(h, forged(recorded, 6, listChanged + 1, 38_000))).toBe(wrongPrice);
    // Now, the store's own price.
    expect(await refusalOf(h, forged(recorded, 7, h.now(), 38_000))).toBeNull();
    expect(await refusalOf(h, forged(recorded, 8, h.now(), 1))).toBe(wrongPrice);
    // Before any price was set, there was none to sell at.
    expect(await refusalOf(h, forged(recorded, 9, firstPrice!.timestamp - 1, 35_000))).toBe(
      'sales.refusal.noPrice',
    );
  });

  test("a customer's category taken off the list counts from when it was taken off", async () => {
    const h = await harness(15);
    const { reseller, softcase } = await shop(h);
    const { customerId } = (await h.run(
      'registerCustomer',
      { name: 'Konter Maju', phone: '081234567890' },
      h.cashierId,
    )) as { customerId: string };
    await h.sales('setCustomerCategory', { customerId, categoryId: reseller }, h.managerId);
    h.advance(1_000);
    await sell(h, {
      customerId,
      lines: [{ itemId: softcase, qty: 2 }],
      payments: [{ account: 'cash', amount: 50_000 }],
    });
    const [recorded] = await ops(h, 'sales.sale_recorded');
    h.advance(60_000);
    await h.sales(
      'setPriceCategories',
      { basis: await listBasis(h), umum: { name: 'Umum', bonLimit: 0 }, others: [] },
      h.ownerId,
    );
    h.advance(60_000);
    const umum = { categoryId: h.tenantId };
    // Made offline while Reseller still stood: at Reseller.
    expect(await refusalOf(h, forged(recorded!, 2, recorded!.timestamp, 25_000))).toBeNull();
    // Made since: at Umum, and at Umum's price, never left unchecked.
    expect(await refusalOf(h, forged(recorded!, 3, h.now(), 25_000))).toBe(
      'sales.refusal.wrongCategory',
    );
    expect(await refusalOf(h, forged(recorded!, 4, h.now(), 1, umum))).toBe(
      'sales.refusal.wrongPrice',
    );
    expect(await refusalOf(h, forged(recorded!, 5, h.now(), 35_000, umum))).toBeNull();
  });

  test('stock leaves only as the sale lists it, for whoever sold it', async () => {
    const h = await harness(12);
    const { sale, charger } = await rungUp(h);
    const [sold] = await ops(h, 'inventory.item_sold');
    const again = { ...sold!, entityId: '0191e000-0000-7000-8000-0000000000ad' } as SignedOperation;
    expect(await refusalOf(h, again)).toBe('inventory.refusal.alreadyRecorded');
    const more = withPayload(again, { qty: 5 });
    expect(await refusalOf(h, more)).toBe('sales.refusal.notOnSale');
    const other = withPayload(again, { itemId: charger });
    expect(await refusalOf(h, other)).toBe('sales.refusal.notOnSale');
    const byAnother = { ...again, userId: h.managerId } as SignedOperation;
    expect(await refusalOf(h, byAnother)).not.toBeNull();
    expect(sale.total).toBe(70_000);
  });

  test('a sale is settled only once, and only when charged and paid in full', async () => {
    const h = await harness(13);
    const { recorded } = await rungUp(h);
    const [settled] = await ops(h, 'sales.sale_settled');
    expect(await refusalOf(h, settled!)).toBe('sales.refusal.alreadySettled');

    // A sale whose charge and payment never came (refused, or a modified app left them out).
    const unpaidId = '0191e000-0000-7000-8000-0000000000ae';
    const unpaid = withPayload(
      {
        ...recorded,
        id: '0191e000-0000-7000-8000-0000000000af',
        seq: 9_999,
        entityId: unpaidId,
      } as SignedOperation,
      {
        saleNumber: (recorded.payload as { saleNumber: string }).saleNumber.replace(
          /0001$/,
          '0002',
        ),
      },
    );
    await h.deliverPulled(unpaid, 1_000);
    const settle = { ...settled!, entityId: unpaidId } as SignedOperation;
    expect(await refusalOf(h, settle)).toBe('sales.refusal.notCharged');
  });
});

describe('a cart paid by QR before it is rung up', () => {
  const ids = createUuidV7Generator({
    now: () => 1_726_000_000_000,
    randomBytes: (n) => new Uint8Array(n).map((_, i) => (i * 37 + 11) % 256),
  });

  async function openCart(h: RepairHarness, checkoutId: string, qty: number) {
    return (await h.sales(
      'openCheckout',
      { checkoutId, customerId: null, lines: [{ itemId: (await shopOnce(h)).softcase, qty }] },
      h.cashierId,
    )) as { saleNumber: string; total: number };
  }

  // The shop is set up once a harness: opening a cart again must find the same items.
  const shops = new WeakMap<RepairHarness, Promise<Shop>>();
  function shopOnce(h: RepairHarness): Promise<Shop> {
    let found = shops.get(h);
    if (found === undefined) {
      found = shop(h);
      shops.set(h, found);
    }
    return found;
  }

  /** What the server records when the customer pays the QR, as a payment on the cart. */
  async function payQr(h: RepairHarness, checkoutId: string, label: string, amount: number) {
    await payByHand(h, checkoutId, label, amount);
    await h.db
      .updateTable('moneyEntries')
      .set({ provider: 'xendit' })
      .where('documentId', '=', checkoutId)
      .execute();
  }

  /** A payment the counter itself recorded on the cart: nobody else's word for it. */
  async function payByHand(h: RepairHarness, checkoutId: string, label: string, amount: number) {
    await h.money(
      'receivePayments',
      {
        document: { kind: 'sales.sale', id: checkoutId, label },
        payments: [{ account: 'cash', amount }],
      },
      h.cashierId,
    );
  }

  test('the cart opens under the number its sale takes, and the sale counts the QR', async () => {
    const h = await harness(41);
    const { softcase } = await shopOnce(h);
    const checkoutId = ids();
    const opened = await openCart(h, checkoutId, 2);
    expect(opened).toEqual({ saleNumber: expect.stringMatching(/-0001$/), total: 70_000 });
    // Opened again at the same total: nothing new is written.
    expect(await openCart(h, checkoutId, 2)).toEqual(opened);
    expect(await ops(h, 'sales.checkout_opened')).toHaveLength(1);
    // Nothing left stock and nothing was charged.
    expect(await onHand(h, softcase)).toBe(5);

    await payQr(h, checkoutId, opened.saleNumber, 70_000);
    const sale = await h.sales(
      'recordSale',
      { customerId: null, lines: [{ itemId: softcase, qty: 2 }], checkoutId, payments: [] },
      h.cashierId,
    );
    expect(sale).toEqual({ saleId: checkoutId, saleNumber: opened.saleNumber, total: 70_000 });
    const row = (await h.salesQuery('sale', { saleId: checkoutId }, h.cashierId)).rows[0];
    expect(row).toMatchObject({ settled: true, total: 70_000 });
    expect(await onHand(h, softcase)).toBe(3);
    // The cart's number is used: the next sale takes the one after it.
    const next = await sell(h, {
      lines: [{ itemId: softcase, qty: 1 }],
      payments: [{ account: 'cash', amount: 35_000 }],
    });
    expect(next.saleNumber).toMatch(/-0002$/);
  });

  test('no other sale takes the number a cart was opened under', async () => {
    const h = await harness(62);
    const { charger } = await shopOnce(h);
    await sell(h, {
      lines: [{ itemId: charger, qty: 1 }],
      payments: [{ account: 'cash', amount: 120_000 }],
    });
    const [made] = await ops(h, 'sales.sale_recorded');
    const opened = await openCart(h, ids(), 2);
    const other = { ...withPayload(made!, { saleNumber: opened.saleNumber }), entityId: ids() };
    expect(await refusalOf(h, other as SignedOperation)).toBe('sales.refusal.saleNumberUsed');
  });

  test('a paid cart its device lost is listed with its goods, and another device rings it up', async () => {
    const h = await harness(46);
    const { softcase, charger } = await shopOnce(h);
    // A sale made first, to borrow its signed shape for another device's sale.
    await sell(h, {
      lines: [{ itemId: charger, qty: 1 }],
      payments: [{ account: 'cash', amount: 120_000 }],
    });
    const [template] = await ops(h, 'sales.sale_recorded');
    const checkoutId = ids();
    const opened = await openCart(h, checkoutId, 2);
    const [openedOp] = await ops(h, 'sales.checkout_opened');
    expect(openedOp!.schemaVersion).toBe(2);
    expect(openedOp!.payload).toMatchObject({
      customerId: null,
      lines: [{ itemId: softcase, qty: 2 }],
      discount: null,
    });

    const lost = (paidBefore: number) =>
      h.salesQuery('lostCarts', { paidBefore }, h.cashierId).then((page) => page.rows);
    // Opened, nothing paid: not lost.
    expect(await lost(Number.MAX_SAFE_INTEGER)).toEqual([]);
    await payQr(h, checkoutId, opened.saleNumber, 70_000);
    // Paid only now: still the counter's to save.
    expect(await lost(0)).toEqual([]);
    const [row] = await lost(Number.MAX_SAFE_INTEGER);
    expect(row).toMatchObject({
      id: checkoutId,
      saleNumber: opened.saleNumber,
      total: 70_000,
      paid: 70_000,
      customer: null,
      lines: [{ itemId: softcase, name: 'Softcase iPhone 13', qty: 2, onHand: 5 }],
      discount: null,
    });

    // Another device of the store rings it up under the cart's number; with no cart behind it, that
    // device may not use another device's number.
    const fromOther = (entityId: string) =>
      withPayload(
        {
          ...template!,
          entityId,
          deviceId: '0191e000-0000-7000-8000-00000000d0d0',
        } as SignedOperation,
        {
          saleNumber: opened.saleNumber,
          lines: [{ itemId: softcase, name: 'Softcase iPhone 13', qty: 2, unitPrice: 35_000 }],
          total: 70_000,
        },
      );
    expect(await refusalOf(h, fromOther(checkoutId))).toBeNull();
    expect(await refusalOf(h, fromOther(ids()))).toBe('sales.refusal.saleNumberNotThisDevice');

    // Rung up, it is no longer lost.
    await h.sales(
      'recordSale',
      { customerId: null, lines: [{ itemId: softcase, qty: 2 }], checkoutId, payments: [] },
      h.cashierId,
    );
    expect(await lost(Number.MAX_SAFE_INTEGER)).toEqual([]);
  });

  test('a part paid by QR leaves the rest to pay another way', async () => {
    const h = await harness(42);
    const { softcase } = await shopOnce(h);
    const checkoutId = ids();
    const opened = await openCart(h, checkoutId, 2);
    await payQr(h, checkoutId, opened.saleNumber, 50_000);
    const lines = [{ itemId: softcase, qty: 2 }];
    await expectRefused(
      h.sales('recordSale', { customerId: null, lines, checkoutId, payments: [] }, h.cashierId),
      'VALIDATION_FAILED',
    );
    await h.sales(
      'recordSale',
      { customerId: null, lines, checkoutId, payments: [{ account: 'cash', amount: 20_000 }] },
      h.cashierId,
    );
    const row = (await h.salesQuery('sale', { saleId: checkoutId }, h.cashierId)).rows[0];
    expect(row).toMatchObject({ settled: true });
  });

  test('the QR takes no more than the cart, and the cart never drops below what was paid', async () => {
    const h = await harness(43);
    const checkoutId = ids();
    const opened = await openCart(h, checkoutId, 2);
    await expectRefused(payQr(h, checkoutId, opened.saleNumber, 70_001), 'VALIDATION_FAILED');
    await payQr(h, checkoutId, opened.saleNumber, 70_000);
    await expectRefused(openCart(h, checkoutId, 1), 'VALIDATION_FAILED', 'sales.refusal.belowPaid');
    // A bigger cart opens again under the same number.
    expect(await openCart(h, checkoutId, 3)).toEqual({
      saleNumber: opened.saleNumber,
      total: 105_000,
    });
  });

  test('a QR paid twice is rung up as the cart was opened, the extra left to give back', async () => {
    const h = await harness(45);
    const { softcase } = await shopOnce(h);
    // A plain sale, whose op is the template for the server's judgement below.
    await sell(h, {
      lines: [{ itemId: softcase, qty: 1 }],
      payments: [{ account: 'cash', amount: 35_000 }],
    });
    const [template] = await ops(h, 'sales.sale_recorded');
    const checkoutId = ids();
    const opened = await openCart(h, checkoutId, 2);
    await payQr(h, checkoutId, opened.saleNumber, 70_000);
    // The counter cancelled that QR and showed another; both were paid. The server records the
    // cancelled one's payment like any other.
    const [paid] = (await ops(h, 'money.payment_received')).filter(
      (op) => (op.payload as { document: { id: string } }).document.id === checkoutId,
    );
    await h.deliverPulled(
      {
        ...paid!,
        id: '0191e000-0000-7000-8000-0000000002a0',
        seq: 9_999,
        entityId: '0191e000-0000-7000-8000-0000000002a1',
      } as SignedOperation,
      1_000,
    );
    const lines = [{ itemId: softcase, qty: 2 }];
    expect(paidUpByQr(70_000, 140_000, true)).toBe(true);
    expect(paidUpByQr(35_000, 140_000, false)).toBe(false);

    // The server refuses the cart rung up smaller than what was paid, and takes it as opened.
    const asOpened = (qty: number) =>
      withPayload({ ...template!, entityId: checkoutId } as SignedOperation, {
        saleNumber: opened.saleNumber,
        lines: [{ itemId: softcase, name: 'Softcase iPhone 13', qty, unitPrice: 35_000 }],
        total: qty * 35_000,
      });
    expect(await refusalOf(h, asOpened(1))).toBe('sales.refusal.belowPaid');
    expect(await refusalOf(h, asOpened(2))).toBeNull();

    // Nothing more is taken, and nothing is taken off the cart.
    await expectRefused(
      h.sales(
        'recordSale',
        { customerId: null, lines, checkoutId, payments: [{ account: 'cash', amount: 1 }] },
        h.cashierId,
      ),
      'VALIDATION_FAILED',
    );
    await expectRefused(
      h.sales(
        'recordSale',
        { customerId: null, lines: [{ itemId: softcase, qty: 1 }], checkoutId, payments: [] },
        h.cashierId,
      ),
      'VALIDATION_FAILED',
    );
    await h.sales('recordSale', { customerId: null, lines, checkoutId, payments: [] }, h.cashierId);
    const row = (await h.salesQuery('sale', { saleId: checkoutId }, h.cashierId)).rows[0];
    expect(row).toMatchObject({ settled: true, total: 70_000 });
    const money = (
      await h.moneyQuery('documentMoney', { kind: 'sales.sale', id: checkoutId }, h.cashierId)
    ).rows[0] as { balance: number; charged: number; paid: number };
    expect(money).toMatchObject({ balance: -70_000, charged: 70_000, paid: 140_000 });
    // Kas lists it under Lebih bayar.
    const open = (await h.moneyQuery('openBalances', {}, h.ownerId)).rows;
    expect(open).toContainEqual(
      expect.objectContaining({ documentId: checkoutId, balance: -70_000 }),
    );
  });

  const setSoftcase = (h: RepairHarness, s: Shop, umum: number) =>
    h.sales(
      'setPrices',
      {
        itemId: s.softcase,
        prices: [
          { categoryId: h.tenantId, price: umum },
          { categoryId: s.reseller, price: 25_000 },
        ],
      },
      h.ownerId,
    );

  test('a paid cart is rung up at what its customer paid after the price changed either way', async () => {
    for (const [seed, now] of [
      [47, 30_000],
      [48, 45_000],
    ] as const) {
      const h = await harness(seed);
      const s = await shopOnce(h);
      const [paidId, unpaidId] = [ids(), ids()];
      const opened = await openCart(h, paidId, 2);
      await openCart(h, unpaidId, 2);
      await payQr(h, paidId, opened.saleNumber, 70_000);
      h.advance(3 * 60 * 60 * 1000);
      await setSoftcase(h, s, now);
      h.advance(60 * 60 * 1000);
      const ring = (checkoutId: string, qty: number, amount: number) =>
        h.sales(
          'recordSale',
          {
            customerId: null,
            lines: [{ itemId: s.softcase, qty }],
            checkoutId,
            payments: amount === 0 ? [] : [{ account: 'cash', amount }],
          },
          h.cashierId,
        ) as Promise<{ total: number }>;
      // Nobody paid the other cart: it sells at the price of now, and so does a changed paid one.
      await expectRefused(ring(unpaidId, 2, 70_000), 'VALIDATION_FAILED');
      await expectRefused(ring(paidId, 3, 35_000), 'VALIDATION_FAILED');
      expect((await ring(paidId, 2, 0)).total).toBe(70_000);
      // What the server judges again, without the payment that held the price.
      const recorded = (await ops(h, 'sales.sale_recorded')).at(-1)!;
      expect(
        await refusalOf(h, {
          ...withPayload(recorded, { saleNumber: (await openCart(h, unpaidId, 2)).saleNumber }),
          entityId: unpaidId,
        } as SignedOperation),
      ).toBe('sales.refusal.wrongPrice');
    }
  });

  test('a paid cart keeps its customer’s category when the owner moves them meanwhile', async () => {
    const h = await harness(49);
    const s = await shopOnce(h);
    const { customerId } = (await h.sales(
      'addSaleCustomer',
      { name: 'Ibu Ros', phone: '081234567891' },
      h.cashierId,
    )) as { customerId: string };
    const checkoutId = ids();
    const cart = { customerId, lines: [{ itemId: s.softcase, qty: 1 }], checkoutId };
    const opened = (await h.sales('openCheckout', cart, h.cashierId)) as { saleNumber: string };
    await payQr(h, checkoutId, opened.saleNumber, 35_000);
    h.advance(3 * 60 * 60 * 1000);
    await h.sales('setCustomerCategory', { customerId, categoryId: s.reseller }, h.ownerId);
    h.advance(60 * 60 * 1000);
    const sale = await h.sales('recordSale', { ...cart, payments: [] }, h.cashierId);
    expect(sale).toMatchObject({ total: 35_000 });
  });

  const DAY = 24 * 60 * 60 * 1000;
  const setUmum = (h: RepairHarness, itemId: string, price: number | null) =>
    h.sales('setPrices', { itemId, prices: [{ categoryId: h.tenantId, price }] }, h.ownerId);

  test('a reopened cart does not bring back a bon limit the owner took away', async () => {
    const h = await harness(60);
    const s = await shopOnce(h);
    const { customerId } = (await h.sales(
      'addSaleCustomer',
      { name: 'Ibu Ros', phone: '081234567891' },
      h.cashierId,
    )) as { customerId: string };
    await h.sales('setCustomerCategory', { customerId, categoryId: s.reseller }, h.ownerId);
    h.advance(60_000);
    const checkoutId = ids();
    const cart = { customerId, lines: [{ itemId: s.softcase, qty: 2 }], checkoutId };
    const opened = (await h.sales('openCheckout', cart, h.cashierId)) as { saleNumber: string };
    await payQr(h, checkoutId, opened.saleNumber, 20_000);
    const onBon = { ...cart, payments: [], bon: 30_000 };
    // While the reseller limit stands, the rest may stay on bon.
    const [allowed] = await h.attempt(async () => {
      await h.sales('recordSale', onBon, h.cashierId);
      return ops(h, 'sales.sale_recorded');
    });
    h.advance(60 * 60 * 1000);
    await h.sales('setCustomerCategory', { customerId, categoryId: null }, h.ownerId);
    h.advance(60_000);
    await expectRefused(
      h.sales('recordSale', onBon, h.cashierId),
      'VALIDATION_FAILED',
      'sales.refusal.bonOverLimit',
    );
    // The server says the same to a phone that had heard, whatever category the sale names; one
    // that had not may still go by the limit it knew.
    const now = { ...allowed!, timestamp: h.now() } as SignedOperation;
    const judged = (deviceSyncedAt: number) =>
      h.checkRule(now, undefined, { deviceSyncedAt }).then(
        () => null,
        (e: unknown) => refusalKeyOf(e),
      );
    expect(await judged(h.now())).toBe('sales.refusal.bonOverLimit');
    expect(await judged(h.now() - 30 * 60_000)).toBeNull();
    // Its prices are still the ones it was opened at.
    const sale = await h.sales(
      'recordSale',
      { ...cart, payments: [{ account: 'cash', amount: 30_000 }] },
      h.cashierId,
    );
    expect(sale).toMatchObject({ total: 50_000 });
  });

  test('only a payment its provider confirmed holds the prices a cart was opened at', async () => {
    const h = await harness(61);
    const { softcase } = await shopOnce(h);
    const checkoutId = ids();
    const opened = await openCart(h, checkoutId, 2);
    await payByHand(h, checkoutId, opened.saleNumber, 10_000);
    h.advance(60_000);
    await setUmum(h, softcase, 45_000);
    h.advance(60_000);
    const ring = (amount: number, lapsed = false) =>
      h.sales(
        'recordSale',
        {
          customerId: null,
          lines: [{ itemId: softcase, qty: 2 }],
          checkoutId,
          payments: [{ account: 'cash', amount }],
          lapsed,
        },
        h.cashierId,
      );
    await expectRefused(ring(60_000), 'VALIDATION_FAILED');
    expect(await ring(80_000)).toMatchObject({ total: 90_000 });
  });

  test('a part payment holds the prices to the end of the next store day, a whole one for good', async () => {
    for (const [seed, paid, holds] of [
      [62, 10_000, false],
      [63, 70_000, true],
    ] as const) {
      const h = await harness(seed);
      const { softcase } = await shopOnce(h);
      const checkoutId = ids();
      const opened = await openCart(h, checkoutId, 2);
      const openedAt = h.now();
      await payQr(h, checkoutId, opened.saleNumber, paid);
      h.advance(60_000);
      await setUmum(h, softcase, 45_000);
      const until = storeDayBounds(openedAt + DAY).end - 1;
      const [row] = (await h.salesQuery('saleCheckout', { checkoutId }, h.cashierId)).rows;
      expect(row).toMatchObject({ terms: { until: holds ? null : until } });
      const ring = (total: number, lapsed: boolean) =>
        h.sales(
          'recordSale',
          {
            customerId: null,
            lines: [{ itemId: softcase, qty: 2 }],
            checkoutId,
            payments: total === paid ? [] : [{ account: 'cash', amount: total - paid }],
            lapsed,
          },
          h.cashierId,
        );
      h.advance(until - h.now() - 60_000);
      await h.attempt(async () => {
        expect(await ring(70_000, false)).toMatchObject({ total: 70_000 });
      });
      h.advance(120_000);
      if (holds) {
        h.advance(300 * DAY);
        expect(await ring(70_000, false)).toMatchObject({ total: 70_000 });
      } else {
        await expectRefused(ring(70_000, false), 'VALIDATION_FAILED', 'sales.refusal.wrongPrice');
        expect(await ring(90_000, true)).toMatchObject({ total: 90_000 });
      }
    }
  });

  test('a cart paid in part is rung up after its prices lapsed, whatever became of them', async () => {
    for (const [seed, price, balance] of [
      // Lower than what was paid already: the rest is money to give back.
      [64, 20_000, -10_000],
      // Off the list: what its customer was told still sells it.
      [65, null, 0],
    ] as const) {
      const h = await harness(seed);
      const { softcase } = await shopOnce(h);
      const checkoutId = ids();
      const opened = await openCart(h, checkoutId, 2);
      await payQr(h, checkoutId, opened.saleNumber, 50_000);
      h.advance(3 * DAY);
      await setUmum(h, softcase, price);
      h.advance(60_000);
      const ring = (qty: number) => ({
        customerId: null,
        lines: [{ itemId: softcase, qty }],
        checkoutId,
        payments: price === null ? [{ account: 'cash', amount: 20_000 }] : [],
        lapsed: true,
      });
      // Goods taken off a cart after it was paid still do not leave with the money.
      await expectRefused(h.sales('recordSale', ring(1), h.cashierId), 'VALIDATION_FAILED');
      await h.sales('recordSale', ring(2), h.cashierId);
      const [money] = (
        await h.moneyQuery('documentMoney', { kind: 'sales.sale', id: checkoutId }, h.cashierId)
      ).rows;
      expect(money).toMatchObject({ balance });
    }
  });

  test('the counter is told to give back what a QR paid twice', () => {
    const sale = (paidByQr: number) =>
      ({
        lines: [{}],
        total: 70_000,
        unpriced: [],
        ready: true,
        payment: { paidByQr, qris: { blocking: 0 }, entry: { payments: [] } },
        discount: { status: 'none' },
        bon: { status: 'off' },
        exchange: null,
      }) as unknown as Parameters<typeof saleHintKey>[0];
    expect(saleHintKey(sale(140_000))).toBe('sales.hint.paidTwice');
    // Paid exactly by QR: only saving is left, and the hint says it was paid.
    expect(saleHintKey(sale(70_000))).toBe('sales.hint.paidByQr');
    expect(saleHintKey(sale(0))).toBeNull();
  });

  test('cash counted out beside a bon that takes everything asks for a smaller bon', () => {
    initI18n({ locale: 'id' });
    registerSalesCatalog({ id: idCatalog, en: enCatalog });
    const sale = (tendered: string, blocking = 0, amount = 0) =>
      ({
        lines: [{}],
        total: 70_000,
        unpriced: [],
        ready: false,
        payment: {
          paidByQr: 0,
          qris: { blocking, pending: 0 },
          lines: [{ key: 'a', account: CASH_ACCOUNT, amount: String(amount), tendered }],
          entry: { payments: [], paid: amount, overpaid: amount, problems: { a: 'amount' } },
        },
        discount: { status: 'none' },
        bon: { status: 'ok', applied: 70_000 },
        exchange: null,
      }) as unknown as Parameters<typeof saleHintKey>[0];
    expect(saleHintKey(sale('50000'))).toBe('sales.hint.cashBesideBon');
    expect(saleHint(sale('50000'))).toBe('Tunai sudah diterima. Ubah bon jadi Rp\u00a020.000.');
    // The line may still stand at the whole total: only the cash counted out is in hand.
    expect(saleHint(sale('50000', 0, 70_000))).toContain('Rp\u00a020.000');
    expect(saleHint(sale('100000'))).toBe('Tunai sudah cukup. Matikan bon.');
    expect(saleHintKey(sale(''))).toBe('sales.hint.payment');
    // A QR the customer can still pay comes before any of it.
    expect(saleHintKey(sale('50000', 1))).toBe('sales.hint.qrOpen');
  });

  test('a payment that is not ready says what is missing, not that the amount is off', () => {
    const sale = (problem: string | null) =>
      ({
        lines: [{}],
        total: 70_000,
        unpriced: [],
        ready: false,
        payment: {
          paidByQr: 0,
          qris: { blocking: 0, pending: 0 },
          entry: { payments: [], overpaid: 0, problems: problem === null ? {} : { a: problem } },
        },
        discount: { status: 'none' },
        bon: { status: 'off' },
        exchange: null,
      }) as unknown as Parameters<typeof saleHintKey>[0];
    expect(saleHintKey(sale('tendered'))).toBe('sales.hint.tendered');
    expect(saleHintKey(sale('reference'))).toBe('sales.hint.reference');
    expect(saleHintKey(sale(null))).toBe('sales.hint.payment');
  });

  test('a sale that is ready says nothing, except that the rest of an exchange goes on bon', () => {
    const sale = (
      payments: { account: string; amount: number }[],
      bon: boolean,
      exchange: { pays: number } | null = null,
    ) =>
      ({
        lines: [{}],
        total: 70_000,
        unpriced: [],
        ready: true,
        payment: { paidByQr: 0, qris: { blocking: 0 }, entry: { payments } },
        discount: { status: 'none' },
        bon: { status: bon ? 'ok' : 'off', applied: bon ? 40_000 : 0 },
        exchange,
      }) as unknown as Parameters<typeof saleHintKey>[0];
    const cash = { account: CASH_ACCOUNT, amount: 30_000 };
    const titipan = { account: DEPOSIT_METHOD, amount: 30_000 };
    expect(saleHintKey(sale([cash], false))).toBeNull();
    expect(saleHintKey(sale([cash, titipan], true))).toBeNull();
    expect(saleHintKey(sale([titipan], false))).toBeNull();
    expect(saleHintKey(sale([], true))).toBeNull();
    // Goods brought back pay some of it, or all.
    const swap = { pays: 30_000 };
    expect(saleHintKey(sale([cash], false, swap))).toBeNull();
    expect(saleHintKey(sale([], true, swap))).toBe('sales.exchange.restBon');
    expect(saleHintKey(sale([], false, swap))).toBeNull();
  });

  test('a cart keeps its number, and its sale is rung up under it', async () => {
    const h = await harness(44);
    const { softcase } = await shopOnce(h);
    const checkoutId = ids();
    const opened = await openCart(h, checkoutId, 1);
    const [openOp] = await ops(h, 'sales.checkout_opened');
    const renumbered = withPayload(openOp!, {
      saleNumber: opened.saleNumber.replace(/-0001$/, '-0007'),
      total: 70_000,
    });
    expect(await refusalOf(h, renumbered)).toBe('sales.refusal.saleNumberUsed');

    await payQr(h, checkoutId, opened.saleNumber, 35_000);
    await h.sales(
      'recordSale',
      { customerId: null, lines: [{ itemId: softcase, qty: 1 }], checkoutId, payments: [] },
      h.cashierId,
    );
    const [saleOp] = await ops(h, 'sales.sale_recorded');
    // Opening a cart that was already rung up is refused.
    expect(await refusalOf(h, withPayload(openOp!, { total: 35_000 }))).toBe(
      'sales.refusal.saleRecordedTwice',
    );
    expect(saleOp!.entityId).toBe(checkoutId);
  });
});

describe('a discount on a sale', () => {
  const ids = createUuidV7Generator({
    now: () => 1_726_000_000_000,
    randomBytes: (n) => new Uint8Array(n).map((_, i) => (i * 53 + 7) % 256),
  });
  const shops = new WeakMap<RepairHarness, Promise<Shop>>();
  function shopOnce(h: RepairHarness): Promise<Shop> {
    let found = shops.get(h);
    if (found === undefined) {
      found = shop(h);
      shops.set(h, found);
    }
    return found;
  }
  const discounted = async (
    h: RepairHarness,
    userId: string,
    discount: { amount: number; reason: string } | null,
    saleId: string | null = null,
  ) => {
    const { charger } = await shopOnce(h);
    const total = 120_000 - (discount?.amount ?? 0);
    return (await h.sales(
      'recordSale',
      {
        customerId: null,
        lines: [{ itemId: charger, qty: 1 }],
        saleId,
        discount,
        payments: [{ account: 'cash', amount: total }],
      },
      userId,
    )) as { saleId: string; total: number };
  };

  test('an owner or a Manajer within the limit takes an amount off, kept with its reason', async () => {
    const h = await harness(61);
    const sale = await discounted(h, h.managerId, { amount: 20_000, reason: 'Pelanggan tetap' });
    expect(sale.total).toBe(100_000);
    const row = (await h.salesQuery('sale', { saleId: sale.saleId }, h.cashierId)).rows[0];
    expect(row).toMatchObject({
      total: 100_000,
      discount: 20_000,
      discountReason: 'Pelanggan tetap',
      settled: true,
    });
    const money = (
      await h.moneyQuery('documentMoney', { kind: 'sales.sale', id: sale.saleId }, h.cashierId)
    ).rows[0] as { charged: number; paid: number };
    expect(money).toMatchObject({ charged: 100_000, paid: 100_000 });
    // An owner has no limit.
    const owner = await discounted(h, h.storeOwnerId, { amount: 90_000, reason: 'Rusak kemasan' });
    expect(owner.total).toBe(30_000);
  });

  test('the counter, or a Manajer past the limit, is refused without an approval', async () => {
    const h = await harness(62);
    await expectRefused(
      discounted(h, h.cashierId, { amount: 5_000, reason: 'Minta' }),
      'PERMISSION_DENIED',
      'sales.refusal.discountOverLimit',
    );
    await expectRefused(
      discounted(h, h.managerId, { amount: 60_000, reason: 'Minta' }),
      'PERMISSION_DENIED',
      'sales.refusal.discountOverLimit',
    );
    // A discount is never the whole sale, and never without a reason.
    await expectRefused(
      discounted(h, h.storeOwnerId, { amount: 120_000, reason: 'Gratis' }),
      'VALIDATION_FAILED',
    );
    await expectRefused(
      discounted(h, h.storeOwnerId, { amount: 10_000, reason: ' ' }),
      'VALIDATION_FAILED',
    );
  });

  test('an approved request lets the counter give that discount on that cart only', async () => {
    const h = await harness(63);
    await shopOnce(h);
    const cartId = ids();
    const { requestId } = (await h.approvals(
      'requestApproval',
      {
        kind: 'sales.discount',
        input: { saleId: cartId, total: 120_000, discount: 60_000 },
        reason: 'Beli banyak minggu lalu',
      },
      h.cashierId,
    )) as { requestId: string };
    // Waiting: not yet.
    await expectRefused(
      discounted(h, h.cashierId, { amount: 60_000, reason: 'Disetujui' }, cartId),
      'PERMISSION_DENIED',
      'sales.refusal.discountOverLimit',
    );
    // Past a Manajer's own limit (Rp 50.000), so they cannot approve it; the store owner can.
    await expectRefused(
      h.approvals('approveRequest', { requestId }, h.managerId),
      'PERMISSION_DENIED',
    );
    await h.approvals('approveRequest', { requestId, note: 'Oke' }, h.storeOwnerId);
    // More than approved, or on another cart, is still refused.
    await expectRefused(
      discounted(h, h.cashierId, { amount: 70_000, reason: 'Disetujui' }, cartId),
      'PERMISSION_DENIED',
      'sales.refusal.discountOverLimit',
    );
    await expectRefused(
      discounted(h, h.cashierId, { amount: 60_000, reason: 'Disetujui' }, ids()),
      'PERMISSION_DENIED',
      'sales.refusal.discountOverLimit',
    );
    const sale = await discounted(h, h.cashierId, { amount: 60_000, reason: 'Disetujui' }, cartId);
    expect(sale).toMatchObject({ saleId: cartId, total: 60_000 });
    // Rung up, the request has nothing left to approve.
    const asked = (await h.approvalsQuery('approvalRequest', { requestId }, h.cashierId)).rows[0];
    expect(asked).toMatchObject({ status: 'approved', openPermit: false });
  });

  test('an approval weighed against a bigger cart does not cover the cart after goods come off', async () => {
    const h = await harness(64);
    await shopOnce(h);
    const cartId = ids();
    // Asked on two chargers (Rp 240.000): Rp 60.000 off is a quarter of it.
    const { requestId } = (await h.approvals(
      'requestApproval',
      {
        kind: 'sales.discount',
        input: { saleId: cartId, total: 240_000, discount: 60_000 },
        reason: 'Beli dua',
      },
      h.cashierId,
    )) as { requestId: string };
    await h.approvals('approveRequest', { requestId, note: 'Oke' }, h.storeOwnerId);
    // One charger taken off: the same Rp 60.000 is now half the sale, which nobody approved.
    await expectRefused(
      discounted(h, h.cashierId, { amount: 60_000, reason: 'Disetujui' }, cartId),
      'PERMISSION_DENIED',
      'sales.refusal.discountOverLimit',
    );
    // The phone asks again rather than showing it approved.
    const approved = { status: 'approved' as const, input: { total: 240_000, discount: 60_000 } };
    const draft = { amount: 60_000, reason: 'Disetujui' };
    const own = { holds: false, limit: null };
    expect(discountStatus(draft, 120_000, own, approved)).toBe('ask');
    expect(discountStatus(draft, 240_000, own, approved)).toBe('approved');
  });

  test('a colleague on the next shift gives the discount approved for that cart', async () => {
    const h = await harness(641);
    await shopOnce(h);
    const cartId = ids();
    const { requestId } = (await h.approvals(
      'requestApproval',
      {
        kind: 'sales.discount',
        input: { saleId: cartId, total: 120_000, discount: 60_000 },
        reason: 'Pelanggan lama',
      },
      h.cashierId,
    )) as { requestId: string };
    // Rp 60.000 is past the Manajer's own limit too: only the approval lets them give it.
    const discount = { amount: 60_000, reason: 'Pelanggan lama' };
    const waiting = discounted(h, h.managerId, discount, cartId);
    await expectRefused(waiting, 'PERMISSION_DENIED', 'sales.refusal.discountOverLimit');
    await h.approvals('approveRequest', { requestId, note: null }, h.storeOwnerId);
    const seen = (await h.approvalsQuery('approvalRequests', { targetId: cartId }, h.managerId))
      .rows as ApprovalRow[];
    expect(discountRequest(seen, 60_000, 120_000)).toMatchObject({ status: 'approved' });
    await expectRefused(
      discounted(h, h.managerId, { ...discount, amount: 60_001 }, cartId),
      'PERMISSION_DENIED',
      'sales.refusal.discountOverLimit',
    );
    expect(await discounted(h, h.managerId, discount, cartId)).toMatchObject({ total: 60_000 });
  });

  test('the cart goes by the approved request that covers it, else the newest', () => {
    const asked = (status: ApprovalRow['status'], discount: number, total = 120_000) => ({
      kind: 'sales.discount',
      status,
      input: { discount, total },
    });
    const refused = asked('rejected', 60_000);
    const approved = asked('approved', 20_000);
    expect(discountRequest([refused, approved], 20_000, 120_000)).toBe(approved);
    expect(discountRequest([refused, approved], 30_000, 120_000)).toBe(refused);
    expect(discountRequest([refused, approved], 20_000, 100_000)).toBe(refused);
    expect(discountRequest([{ ...approved, kind: 'sales.cancel' }], 20_000, null)).toBeNull();
  });

  test('the server checks a discount op again: the total must be the lines less it', async () => {
    const h = await harness(64);
    await discounted(h, h.managerId, { amount: 20_000, reason: 'Pelanggan tetap' });
    const [recorded] = await ops(h, 'sales.sale_recorded');
    // Judged as a new sale: another id and the next number.
    const fresh = (patch: Record<string, unknown>, userId = recorded!.userId) =>
      withPayload(
        {
          ...recorded!,
          userId,
          entityId: '0191e000-0000-7000-8000-0000000000ab',
        } as SignedOperation,
        {
          saleNumber: (recorded!.payload as { saleNumber: string }).saleNumber.replace(
            /0001$/,
            '0009',
          ),
          ...patch,
        },
      );
    expect(await refusalOf(h, fresh({}))).toBeNull();
    expect(await refusalOf(h, fresh({ total: 120_000 }))).toBe('sales.refusal.wrongTotal');
    // The same op signed by the counter, who holds no limit, is beyond them.
    const counterHasNone = (userId: string) => Promise.resolve(userId !== h.cashierId);
    expect(await refusalOf(h, fresh({}, h.cashierId), counterHasNone)).toBe(
      'sales.refusal.discountOverLimit',
    );
  });
});

describe('a sale on bon', () => {
  const customerAt = async (h: RepairHarness, categoryId: string | null) => {
    const { customerId } = (await h.run(
      'registerCustomer',
      { name: 'Konter Maju', phone: '081234567890' },
      h.cashierId,
    )) as { customerId: string };
    if (categoryId !== null) {
      await h.sales('setCustomerCategory', { customerId, categoryId }, h.managerId);
    }
    return customerId;
  };
  const onBon = (
    h: RepairHarness,
    input: {
      customerId: string | null;
      lines: { itemId: string; qty: number }[];
      payments: { account: string; amount: number }[];
      bon: number;
    },
  ) => h.sales('recordSale', input, h.cashierId) as Promise<{ saleId: string; total: number }>;

  test('a named customer leaves part owing within their limit, and it counts against it', async () => {
    const h = await harness(71);
    const { reseller, softcase } = await shop(h);
    const customerId = await customerAt(h, reseller);
    const sale = await onBon(h, {
      customerId,
      lines: [{ itemId: softcase, qty: 4 }],
      payments: [{ account: 'cash', amount: 40_000 }],
      bon: 60_000,
    });
    const row = (await h.salesQuery('sale', { saleId: sale.saleId }, h.cashierId)).rows[0] as {
      bon: number;
      settled: boolean;
    };
    // Settled with the bon still owing on its money document, for Kas to take back later.
    expect(row).toMatchObject({ bon: 60_000, settled: true });
    const terms = (await h.salesQuery('customerTerms', { customerIds: [customerId] }, h.cashierId))
      .rows[0] as { bonLimit: number; bonOwed: number };
    expect(terms).toMatchObject({ bonLimit: 500_000, bonOwed: 60_000 });
    // Pelanggan's list and the customer's page say it too.
    const listed = (await h.salesQuery('customers', {}, h.cashierId)).rows as {
      id: string;
      bonOwed: number;
      bonLimit: number;
    }[];
    expect(listed.find((one) => one.id === customerId)).toMatchObject({
      bonOwed: 60_000,
      bonLimit: 500_000,
    });
    const page = (await h.salesQuery('customer', { customerId }, h.cashierId)).rows[0] as {
      bonOwed: number;
    };
    expect(page.bonOwed).toBe(60_000);
    const open = (await h.moneyQuery('openBalances', {}, h.ownerId)).rows as {
      documentId: string;
      balance: number;
    }[];
    expect(open.find((one) => one.documentId === sale.saleId)?.balance).toBe(60_000);
  });

  test('customers owing past their limit are listed for owners and Manajer, not the counter', async () => {
    const h = await harness(74);
    const { reseller, softcase } = await shop(h);
    const customerId = await customerAt(h, reseller);
    await onBon(h, {
      customerId,
      lines: [{ itemId: softcase, qty: 4 }],
      payments: [{ account: 'cash', amount: 40_000 }],
      bon: 60_000,
    });
    expect((await h.salesQuery('bonOverLimit', {}, h.managerId)).rows).toEqual([]);
    // A lower limit after the fact stands in for offline sales that added up past it.
    await h.sales('setCustomerBonLimit', { customerId, bonLimit: 50_000 }, h.ownerId);
    expect((await h.salesQuery('bonOverLimit', {}, h.managerId)).rows).toEqual([
      { customerId, name: expect.any(String), bonOwed: 60_000, bonLimit: 50_000 },
    ]);
    await expectRefused(h.salesQuery('bonOverLimit', {}, h.cashierId), 'PERMISSION_DENIED');
  });

  test('a transfer recorded on a bon later never comes back as cash', async () => {
    const h = await harness(991);
    const { reseller, softcase } = await shop(h);
    const { accountId } = (await h.money(
      'saveAccount',
      { kind: 'transfer', name: 'BRI toko' },
      h.storeOwnerId,
    )) as { accountId: string };
    const transfer = `account:${accountId}`;
    const customerId = await customerAt(h, reseller);
    const sale = await onBon(h, {
      customerId,
      lines: [{ itemId: softcase, qty: 2 }],
      payments: [{ account: 'cash', amount: 30_000 }],
      bon: 20_000,
    });
    const document = { kind: 'sales.sale', id: sale.saleId, label: 'J-1' };
    h.advance(60_000);
    await h.money(
      'receivePayments',
      { document, payments: [{ account: transfer, amount: 20_000 }] },
      h.cashierId,
    );
    await h.sales(
      'returnSale',
      {
        saleId: sale.saleId,
        reason: 'Salah ukuran',
        lines: [{ itemId: softcase, qty: 1, damaged: false }],
      },
      h.storeOwnerId,
    );
    const money = (
      await h.moneyQuery('documentMoney', { kind: document.kind, id: document.id }, h.ownerId)
    ).rows[0] as DocumentMoney;
    const drawers = new Set(['cash']);
    // The cash covered the piece kept, but for what was over it when it was paid.
    expect(giveBackOf(money, drawers, drawers)).toEqual({
      cash: [{ account: 'cash', amount: 5_000 }],
      cashTotal: 5_000,
      other: 20_000,
    });
    await expectRefused(
      h.money('refund', { document, account: 'cash', amount: 5_001, reason: 'Balik' }, h.cashierId),
      'PERMISSION_DENIED',
      'money.refusal.refundAboveCredit',
    );
  });

  test('bon past its category days is overdue for owners and Manajer, never refused', async () => {
    const h = await harness(76);
    const { reseller, softcase } = await shop(h);
    const customerId = await customerAt(h, reseller);
    const sale = await onBon(h, {
      customerId,
      lines: [{ itemId: softcase, qty: 4 }],
      payments: [{ account: 'cash', amount: 40_000 }],
      bon: 60_000,
    });
    const { soldAt, saleNumber } = (
      await h.salesQuery('sale', { saleId: sale.saleId }, h.cashierId)
    ).rows[0] as { soldAt: number; saleNumber: string };
    const day = 86_400_000;
    const terms = async (now: number) =>
      (await h.salesQuery('customerTerms', { customerIds: [customerId], now }, h.cashierId))
        .rows[0] as { bonDays: number; bonOverdue: number; bonDueAt: number | null };
    // Thirty days by default: due all of the thirtieth day at the store, overdue once it is over.
    const due = storeDayBounds(soldAt).end + 30 * day - 1;
    expect(await terms(soldAt + 29 * day)).toMatchObject({
      bonDays: 30,
      bonOverdue: 0,
      bonDueAt: due,
    });
    expect((await terms(due - 1)).bonOverdue).toBe(0);
    expect((await terms(due)).bonOverdue).toBe(60_000);
    expect(
      (await h.salesQuery('bonOverdue', { now: soldAt + 29 * day }, h.managerId)).rows,
    ).toEqual([]);
    expect(
      (await h.salesQuery('bonOverdue', { now: soldAt + 31 * day }, h.managerId)).rows,
    ).toEqual([{ customerId, name: expect.any(String), bonOverdue: 60_000, bonDueAt: due }]);
    await expectRefused(
      h.salesQuery('bonOverdue', { now: soldAt + 31 * day }, h.cashierId),
      'PERMISSION_DENIED',
    );
    // Fewer days on the category bring the due date in for bon already taken.
    await h.sales(
      'setPriceCategories',
      {
        basis: await listBasis(h),
        umum: { name: 'Umum', bonLimit: 0 },
        others: [{ id: reseller, name: 'Reseller', bonLimit: 500_000, bonDays: 7 }],
      },
      h.ownerId,
    );
    expect(await terms(soldAt + 8 * day)).toMatchObject({ bonDays: 7, bonOverdue: 60_000 });
    // Moved to another category, the bon already taken keeps its date; so does its nota.
    const dueBefore = storeDayBounds(soldAt).end + 7 * day - 1;
    await h.sales('setCustomerCategory', { customerId, categoryId: null }, h.ownerId);
    expect(await terms(soldAt + 8 * day)).toMatchObject({
      bonDays: 30,
      bonOverdue: 60_000,
      bonDueAt: dueBefore,
    });
    expect(
      (await h.salesQuery('customerBons', { customerId }, h.cashierId)).rows.filter(
        (row) => (row as { documentId: string }).documentId === sale.saleId,
      ),
    ).toEqual([{ documentKind: 'sales.sale', documentId: sale.saleId, dueOn: dueBefore }]);
    expect(
      (await h.salesQuery('sale', { saleId: sale.saleId }, h.cashierId)).rows[0],
    ).toMatchObject({ bonDays: 7 });
    // Paid off, nothing is overdue.
    await h.money(
      'receivePayments',
      {
        document: { kind: 'sales.sale', id: sale.saleId, label: saleNumber },
        payments: [{ account: 'cash', amount: 60_000 }],
      },
      h.cashierId,
    );
    expect(await terms(soldAt + 40 * day)).toMatchObject({ bonOverdue: 0, bonDueAt: null });
  });

  test('bon is refused for an anonymous sale, at Umum, or above the limit', async () => {
    const h = await harness(72);
    const { reseller, softcase, charger } = await shop(h);
    await expectRefused(
      onBon(h, {
        customerId: null,
        lines: [{ itemId: softcase, qty: 1 }],
        payments: [],
        bon: 35_000,
      }),
      'VALIDATION_FAILED',
    );
    // Umum allows no bon here (limit 0).
    const walkIn = await customerAt(h, null);
    await expectRefused(
      onBon(h, {
        customerId: walkIn,
        lines: [{ itemId: softcase, qty: 1 }],
        payments: [],
        bon: 35_000,
      }),
      'VALIDATION_FAILED',
      'sales.refusal.bonOverLimit',
    );
    const regular = await customerAt(h, reseller);
    await expectRefused(
      onBon(h, {
        customerId: regular,
        lines: [{ itemId: charger, qty: 5 }],
        payments: [{ account: 'cash', amount: 50_000 }],
        bon: 550_000,
      }),
      'VALIDATION_FAILED',
      'sales.refusal.bonOverLimit',
    );
    // Their own limit, set by an owner, stands over the category's.
    await h.sales('setCustomerBonLimit', { customerId: regular, bonLimit: 1_000_000 }, h.ownerId);
    const sale = await onBon(h, {
      customerId: regular,
      lines: [{ itemId: charger, qty: 5 }],
      payments: [{ account: 'cash', amount: 50_000 }],
      bon: 550_000,
    });
    expect(sale.total).toBe(600_000);
  });

  test("a category's bon limit lowered while a phone was offline does not refuse its sale", async () => {
    const h = await harness(75);
    const { reseller, charger } = await shop(h);
    const customerId = await customerAt(h, reseller);
    await onBon(h, {
      customerId,
      lines: [{ itemId: charger, qty: 4 }],
      payments: [{ account: 'cash', amount: 80_000 }],
      bon: 400_000,
    });
    const [recorded] = await ops(h, 'sales.sale_recorded');
    const lastSynced = h.now();
    h.advance(60_000);
    // The owner lowers Reseller's limit from Rp 500.000 to Rp 100.000.
    await h.sales(
      'setPriceCategories',
      {
        basis: await listBasis(h),
        umum: { name: 'Umum', bonLimit: 0 },
        others: [{ id: reseller, name: 'Reseller', bonLimit: 100_000 }],
      },
      h.ownerId,
    );
    h.advance(60_000);
    const later = withPayload(
      { ...recorded!, entityId: '0191e000-0000-7000-8000-0000000000c7', timestamp: h.now() },
      {
        saleNumber: (recorded!.payload as { saleNumber: string }).saleNumber.replace(
          /0001$/,
          '0002',
        ),
      },
    );
    const judged = (deviceSyncedAt: number | null) =>
      h.checkRule(later, undefined, { deviceSyncedAt }).then(
        () => null,
        (e: unknown) => refusalKeyOf(e),
      );
    // The phone last synced before the change: it still knew Rp 500.000.
    expect(await judged(lastSynced)).toBeNull();
    // A phone that had heard of the change is held to Rp 100.000.
    expect(await judged(h.now())).toBe('sales.refusal.bonOverLimit');
    expect(await judged(null)).toBe('sales.refusal.bonOverLimit');
    // Stamped before the change, the limit of that time stands.
    expect(await refusalOf(h, { ...later, timestamp: lastSynced } as SignedOperation)).toBeNull();
  });

  test('a sale is not settled when less is paid than the bon leaves', async () => {
    const h = await harness(73);
    const { reseller, softcase } = await shop(h);
    const customerId = await customerAt(h, reseller);
    await onBon(h, {
      customerId,
      lines: [{ itemId: softcase, qty: 4 }],
      payments: [{ account: 'cash', amount: 40_000 }],
      bon: 60_000,
    });
    const [recorded] = await ops(h, 'sales.sale_recorded');
    // The same sale claiming less on bon than was left owing: the payments no longer cover it.
    expect(
      await refusalOf(h, withPayload(recorded!, { bon: 10_000 })).then(async (refusal) => {
        if (refusal !== null) return refusal;
        const [settled] = await ops(h, 'sales.sale_settled');
        return refusalOf(h, settled!);
      }),
    ).not.toBeNull();
  });
});

describe('Batalkan penjualan', () => {
  const cancel = (h: RepairHarness, saleId: string, userId: string, reason = 'Salah barang') =>
    h.sales('cancelSale', { saleId, reason }, userId);
  const balanceOf = async (h: RepairHarness, saleId: string) =>
    (
      (await h.moneyQuery('openBalances', {}, h.ownerId)).rows as {
        documentId: string;
        balance: number;
      }[]
    ).find((one) => one.documentId === saleId)?.balance ?? 0;

  test('an owner takes a cash sale back: pieces return and the cash waits to be given back', async () => {
    const h = await harness(81);
    const { softcase } = await shop(h);
    const sale = await sell(h, {
      lines: [{ itemId: softcase, qty: 2 }],
      payments: [{ account: 'cash', amount: 70_000 }],
    });
    expect(await onHand(h, softcase)).toBe(3);
    // Rp 70.000 is past a Manajer's refund limit (Rp 30.000): the store owner takes it back.
    await expectRefused(
      cancel(h, sale.saleId, h.managerId),
      'PERMISSION_DENIED',
      'sales.refusal.cancelOverLimit',
    );
    await cancel(h, sale.saleId, h.storeOwnerId);
    expect(await onHand(h, softcase)).toBe(5);
    const row = (await h.salesQuery('sale', { saleId: sale.saleId }, h.cashierId)).rows[0] as {
      cancelled: { reason: string } | null;
    };
    expect(row.cancelled).toMatchObject({ reason: 'Salah barang' });
    // Paid and no longer charged: Kas shows it as money to give back, which the counter does.
    expect(await balanceOf(h, sale.saleId)).toBe(-70_000);
    await h.money(
      'refund',
      {
        document: { kind: 'sales.sale', id: sale.saleId, label: sale.saleNumber },
        account: 'cash',
        amount: 70_000,
        reason: 'Penjualan dibatalkan',
        reference: null,
      },
      h.cashierId,
    );
    expect(await balanceOf(h, sale.saleId)).toBe(0);
    // Once is all.
    await expectRefused(cancel(h, sale.saleId, h.storeOwnerId), 'VALIDATION_FAILED');
  });

  test('the counter cannot cancel; it asks, and the approval cancels the sale', async () => {
    const h = await harness(82);
    const { softcase } = await shop(h);
    const sale = await sell(h, {
      lines: [{ itemId: softcase, qty: 1 }],
      payments: [{ account: 'cash', amount: 35_000 }],
    });
    await expectRefused(cancel(h, sale.saleId, h.cashierId), 'PERMISSION_DENIED');
    const { requestId } = (await h.approvals(
      'requestApproval',
      {
        kind: 'sales.cancel',
        input: { saleId: sale.saleId, reason: 'Salah warna' },
        reason: 'Salah warna',
      },
      h.cashierId,
    )) as { requestId: string };
    await h.approvals('approveRequest', { requestId }, h.storeOwnerId);
    expect(await onHand(h, softcase)).toBe(5);
    expect(await balanceOf(h, sale.saleId)).toBe(-35_000);
  });

  test('a cancel asked after a return is worth what it still gives back', async () => {
    const h = await harness(84);
    const { softcase } = await shop(h);
    const sale = await sell(h, {
      lines: [{ itemId: softcase, qty: 2 }],
      payments: [{ account: 'cash', amount: 70_000 }],
    });
    await h.sales(
      'returnSale',
      {
        saleId: sale.saleId,
        reason: 'Salah ukuran',
        lines: [{ itemId: softcase, qty: 1, damaged: false }],
      },
      h.storeOwnerId,
    );
    const { requestId } = (await h.approvals(
      'requestApproval',
      {
        kind: 'sales.cancel',
        input: { saleId: sale.saleId, reason: 'Batal' },
        reason: 'Batal',
      },
      h.cashierId,
    )) as { requestId: string };
    const asked = (await h.approvalsQuery('approvalRequest', { requestId }, h.storeOwnerId))
      .rows[0] as { amount: number };
    expect(asked.amount).toBe(35_000);
  });

  test('after the drawer is counted (Tutup kas), the sale stands', async () => {
    const h = await harness(83);
    const { softcase } = await shop(h);
    const sale = await sell(h, {
      lines: [{ itemId: softcase, qty: 1 }],
      payments: [{ account: 'cash', amount: 35_000 }],
    });
    await h.money('countCash', { counted: 35_000 }, h.managerId);
    await expectRefused(
      cancel(h, sale.saleId, h.storeOwnerId),
      'VALIDATION_FAILED',
      'sales.refusal.drawerClosed',
    );
    expect(await onHand(h, softcase)).toBe(4);
  });
});

test('a sale paid from Titipan keeps what was left there then, for its reprint', async () => {
  const h = await harness(101);
  const { softcase } = await shop(h);
  const { customerId } = (await h.sales(
    'addSaleCustomer',
    { name: 'Yohanis', phone: '081234567892' },
    h.cashierId,
  )) as { customerId: string };
  const putIn = (amount: number) =>
    h.money(
      'receivePayments',
      {
        document: { kind: 'customer_deposit', id: customerId, label: 'Titipan' },
        payments: [{ account: 'cash', amount }],
      },
      h.cashierId,
    );
  await putIn(100_000);
  const sale = await sell(h, {
    customerId,
    lines: [{ itemId: softcase, qty: 1 }],
    payments: [{ account: 'customer_deposits', amount: 35_000, depositOf: customerId }] as never,
  });
  const left = async () =>
    ((await h.salesQuery('sale', { saleId: sale.saleId }, h.cashierId)).rows[0] as SaleRow)
      .depositAfter;
  expect(await left()).toBe(65_000);
  h.advance(60_000);
  await putIn(500_000);
  expect(await left()).toBe(65_000);
});

describe('Retur barang', () => {
  const giveBack = (
    h: RepairHarness,
    saleId: string,
    lines: { itemId: string; qty: number; damaged: boolean; cause?: 'supplier' | 'store' }[],
    userId: string,
    reason = 'Salah ukuran',
  ) => h.sales('returnSale', { saleId, reason, lines }, userId) as Promise<{ amount: number }>;
  const rusakOf = async (h: RepairHarness, itemId: string) =>
    ((await h.queryInventory('getItem', { itemId }, h.cashierId)).rows[0] as { rusak: number })
      .rusak;
  const balanceOf = async (h: RepairHarness, saleId: string) =>
    (
      (await h.moneyQuery('openBalances', {}, h.ownerId)).rows as {
        documentId: string;
        balance: number;
      }[]
    ).find((one) => one.documentId === saleId)?.balance ?? 0;

  test('the cash of a return goes back from its drawer in the same step, once', async () => {
    initI18n({ locale: 'id' });
    const h = await harness(96);
    const { softcase } = await shop(h);
    const sale = await sell(h, {
      lines: [{ itemId: softcase, qty: 2 }],
      payments: [{ account: 'cash', amount: 70_000 }],
    });
    await giveBack(h, sale.saleId, [{ itemId: softcase, qty: 1, damaged: false }], h.storeOwnerId);
    expect(await balanceOf(h, sale.saleId)).toBe(-35_000);
    const as = (userId: string, holds: boolean) =>
      ({
        hasPermission: () => holds,
        query: (name: never, input: unknown) => h.moneyQuery(name, input as never, userId),
        run: (name: never, input: unknown) => h.money(name, input as never, userId),
      }) as never;
    const row = { id: sale.saleId, saleNumber: 'P-1' };
    let opened = 0;
    const drawerHere = { ref: 'cash', open: () => (opened += 1) };
    // Someone who may not refund hands nothing back; the owner's step does, and only once.
    await cashBackAfter(as(h.cashierId, false), row, false, drawerHere);
    expect(await balanceOf(h, sale.saleId)).toBe(-35_000);
    expect(opened).toBe(0);
    await handCashBack(as(h.storeOwnerId, true), row, false, drawerHere);
    expect(opened).toBe(1);
    await cashBackAfter(as(h.storeOwnerId, true), row, false, drawerHere);
    expect(await balanceOf(h, sale.saleId)).toBe(0);
    expect(opened).toBe(1);
    const drawer = (await h.moneyQuery('cashDrawer', { drawer: 'cash' }, h.ownerId)).rows[0] as {
      expected: number;
    };
    expect(drawer.expected).toBe(35_000);
  });

  test('a sale paid in cash and by transfer gives back its cash first, never more than came in', async () => {
    const h = await harness(981);
    const { softcase } = await shop(h);
    const { accountId } = (await h.money(
      'saveAccount',
      { kind: 'transfer', name: 'BRI toko' },
      h.storeOwnerId,
    )) as { accountId: string };
    const transfer = `account:${accountId}`;
    // Whichever was typed first: the cash is what goes back at the counter.
    for (const payments of [
      [
        { account: 'cash', amount: 40_000 },
        { account: transfer, amount: 30_000 },
      ],
      [
        { account: transfer, amount: 30_000 },
        { account: 'cash', amount: 40_000 },
      ],
    ]) {
      const sale = await sell(h, { lines: [{ itemId: softcase, qty: 2 }], payments });
      const { saleId } = sale;
      const plan = async (drawer: string | null) =>
        giveBackOf(
          (await h.moneyQuery('documentMoney', { kind: 'sales.sale', id: saleId }, h.ownerId))
            .rows[0] as DocumentMoney,
          new Set(['cash']),
          new Set(['cash']),
          drawer,
        );
      const refund = (account: string, amount: number) =>
        h.money(
          'refund',
          {
            document: { kind: 'sales.sale', id: saleId, label: sale.saleNumber },
            account,
            amount,
            reason: 'Barang kembali',
          },
          h.cashierId,
        );
      const one = [{ itemId: softcase, qty: 1, damaged: false }];
      await giveBack(h, saleId, one, h.storeOwnerId);
      const cashOnly = { cash: [{ account: 'cash', amount: 35_000 }], cashTotal: 35_000, other: 0 };
      expect(await plan('cash')).toEqual(cashOnly);
      expect(await plan(null)).toEqual(cashOnly);
      await refund('cash', 35_000);
      // The rest of the cash, then what came by transfer.
      await giveBack(h, saleId, one, h.storeOwnerId);
      expect(await plan(null)).toEqual({
        cash: [{ account: 'cash', amount: 5_000 }],
        cashTotal: 5_000,
        other: 30_000,
      });
      await expectRefused(
        refund('cash', 5_001),
        'PERMISSION_DENIED',
        'money.refusal.refundAboveCredit',
      );
      await refund('cash', 5_000);
      await refund(transfer, 30_000);
      expect(await balanceOf(h, saleId)).toBe(0);
    }
  });

  test('the drawer opens for cash that leaves it: not for another drawer, a deposit, or a refund that failed', async () => {
    const back = async (
      paid: readonly { account: string; amount: number }[],
      fails: (account: string) => boolean = () => false,
    ) => {
      let opened = 0;
      const total = paid.reduce((sum, one) => sum + one.amount, 0);
      const money = {
        hasPermission: () => true,
        query: (name: string) =>
          Promise.resolve({
            rows:
              name === 'drawers'
                ? ['cash', 'laci-2'].map((ref) => ({ ref, usable: true }))
                : [
                    {
                      balance: -total,
                      entries: paid.map((one) => ({
                        ...one,
                        kind: 'payment_received',
                        voidedAt: null,
                      })),
                    },
                  ],
          }),
        run: (_name: string, input: { account: string }) =>
          fails(input.account) ? Promise.reject(new Error('short')) : Promise.resolve({}),
      } as never;
      const cash = await cashBackAfter(money, { id: 's', saleNumber: 'J-1' }, true, {
        ref: 'cash',
        open: () => (opened += 1),
      });
      return { cash, opened };
    };
    initI18n({ locale: 'id' });
    const cash = { account: 'cash', amount: 10_000 };
    const other = { account: 'laci-2', amount: 5_000 };
    expect(await back([cash, other])).toEqual({ cash: 15_000, opened: 1 });
    expect(await back([other])).toEqual({ cash: 5_000, opened: 0 });
    expect(await back([{ account: SYSTEM_ACCOUNT.customerDeposits, amount: 5_000 }])).toEqual({
      cash: 5_000,
      opened: 0,
    });
    expect(await back([cash], () => true)).toEqual({ cash: 0, opened: 0 });
    // The first amount went before the second could not: its cash still has to come out.
    expect(await back([cash, other], (account) => account === 'laci-2')).toEqual({
      cash: 10_000,
      opened: 1,
    });
  });

  test('a Manajer takes back part of a sale: a good piece to stock, a damaged one to Rusak', async () => {
    const h = await harness(91);
    const { softcase } = await shop(h);
    const sale = await sell(h, {
      lines: [{ itemId: softcase, qty: 3 }],
      payments: [{ account: 'cash', amount: 105_000 }],
    });
    expect(await onHand(h, softcase)).toBe(2);
    // Rp 35.000 is past a Manajer's refund limit (Rp 30.000): the store owner takes it.
    await expectRefused(
      giveBack(h, sale.saleId, [{ itemId: softcase, qty: 1, damaged: false }], h.managerId),
      'PERMISSION_DENIED',
      'sales.refusal.returnOverLimit',
    );
    const first = await giveBack(
      h,
      sale.saleId,
      [{ itemId: softcase, qty: 1, damaged: false }],
      h.storeOwnerId,
    );
    expect(first.amount).toBe(35_000);
    await giveBack(
      h,
      sale.saleId,
      [{ itemId: softcase, qty: 1, damaged: true, cause: 'supplier' }],
      h.storeOwnerId,
    );
    expect(await onHand(h, softcase)).toBe(3);
    expect(await rusakOf(h, softcase)).toBe(1);
    // Paid Rp 105.000 for what is now Rp 35.000: Rp 70.000 to give back.
    expect(await balanceOf(h, sale.saleId)).toBe(-70_000);
    const row = (await h.salesQuery('sale', { saleId: sale.saleId }, h.cashierId)).rows[0] as {
      lines: { returned: number }[];
      returns: { amount: number; lines: { damaged: boolean }[] }[];
      returnedAmount: number;
    };
    expect(row.lines[0]!.returned).toBe(2);
    expect(row.returns.map((one) => [one.amount, one.lines[0]!.damaged])).toEqual([
      [35_000, false],
      [35_000, true],
    ]);
    expect(row.returnedAmount).toBe(70_000);
    // No more than sold comes back.
    await expectRefused(
      giveBack(h, sale.saleId, [{ itemId: softcase, qty: 2, damaged: false }], h.storeOwnerId),
      'VALIDATION_FAILED',
    );
    // Cancelling now takes back only what is left.
    await h.sales('cancelSale', { saleId: sale.saleId, reason: 'Batal' }, h.storeOwnerId);
    expect(await onHand(h, softcase)).toBe(4);
    expect(await balanceOf(h, sale.saleId)).toBe(-105_000);
  });

  test('a sale an owner lowered or partly refunded still comes back, for what is left of it', async () => {
    const h = await harness(98);
    const { softcase, charger } = await shop(h);
    const whole = [{ itemId: softcase, qty: 2, damaged: false }];
    const bought = () =>
      sell(h, {
        lines: [{ itemId: softcase, qty: 2 }],
        payments: [{ account: 'cash', amount: 70_000 }],
      });
    const refund = (sale: { saleId: string; saleNumber: string }, amount: number) =>
      h.money(
        'refund',
        {
          document: { kind: 'sales.sale', id: sale.saleId, label: sale.saleNumber },
          account: 'cash',
          amount,
          reason: 'Lecet',
          reference: null,
        },
        h.storeOwnerId,
      );
    const returned = await bought();
    // What the return's op says the goods are worth, before the owner gave Rp 20.000 back.
    const held = new Set((await h.ownOps()).map((op) => op.id));
    const early = await h.attempt(async () => {
      await giveBack(h, returned.saleId, whole, h.storeOwnerId);
      return (await h.ownOps()).find(
        (op) => !held.has(op.id) && op.type === 'sales.sale_returned',
      )!;
    });
    await refund(returned, 20_000);
    expect(await refusalOf(h, early)).toBe('sales.refusal.wrongReturnAmount');
    expect((await giveBack(h, returned.saleId, whole, h.storeOwnerId)).amount).toBe(50_000);
    expect(await balanceOf(h, returned.saleId)).toBe(-50_000);
    await refund(returned, 50_000);
    await expectRefused(refund(returned, 1), 'VALIDATION_FAILED');

    const cancelled = await bought();
    await refund(cancelled, 20_000);
    await h.sales('cancelSale', { saleId: cancelled.saleId, reason: 'Batal' }, h.storeOwnerId);
    expect(await balanceOf(h, cancelled.saleId)).toBe(-50_000);

    // Everything was already given back: the goods still come home, for nothing more.
    const free = await sell(h, {
      lines: [{ itemId: charger, qty: 1 }],
      payments: [{ account: 'cash', amount: 120_000 }],
    });
    await refund(free, 120_000);
    const back = [{ itemId: charger, qty: 1, damaged: false }];
    expect((await giveBack(h, free.saleId, back, h.storeOwnerId)).amount).toBe(0);
    expect(await onHand(h, charger)).toBe(2);
    expect(await onHand(h, softcase)).toBe(5);
    expect(await balanceOf(h, free.saleId)).toBe(0);
    const gone = await sell(h, {
      lines: [{ itemId: charger, qty: 1 }],
      payments: [{ account: 'cash', amount: 120_000 }],
    });
    await refund(gone, 120_000);
    await h.sales('cancelSale', { saleId: gone.saleId, reason: 'Batal' }, h.storeOwnerId);
    expect(await onHand(h, charger)).toBe(2);
    expect(await balanceOf(h, gone.saleId)).toBe(0);
  });

  test('the return days run to the end of the last day, not to the hour of the sale', async () => {
    const h = await harness(99);
    const { softcase } = await shop(h);
    // Rp 25.000 a piece, within a Manajer's limit.
    const sale = (await h.sales(
      'recordSale',
      {
        customerId: null,
        lines: [{ itemId: softcase, qty: 2 }],
        discount: { amount: 20_000, reason: 'Pelanggan lama' },
        payments: [{ account: 'cash', amount: 50_000 }],
      },
      h.storeOwnerId,
    )) as { saleId: string };
    const row = (await h.salesQuery('sale', { saleId: sale.saleId }, h.cashierId))
      .rows[0] as SaleRow;
    const lastDay = storeDayBounds(row.soldAt + 7 * 24 * 60 * 60 * 1000);
    h.advance(lastDay.end - 5_000 - h.now());
    const one = [{ itemId: softcase, qty: 1, damaged: false }];
    await giveBack(h, sale.saleId, one, h.managerId);
    h.advance(5_000);
    await expectRefused(
      giveBack(h, sale.saleId, one, h.managerId),
      'PERMISSION_DENIED',
      'sales.refusal.pastReturnDays',
    );
  });

  test('a Manajer’s cancel after a return is weighed with what that return took off, as the rules weigh it', async () => {
    const h = await harness(97);
    const { softcase } = await shop(h);
    // Two at Rp 35.000 less Rp 30.000: Rp 20.000 a piece.
    const sale = (await h.sales(
      'recordSale',
      {
        customerId: null,
        lines: [{ itemId: softcase, qty: 2 }],
        discount: { amount: 30_000, reason: 'Langganan' },
        payments: [{ account: 'cash', amount: 40_000 }],
      },
      h.storeOwnerId,
    )) as { saleId: string };
    // Within the Manajer's Rp 30.000.
    expect(
      (await giveBack(h, sale.saleId, [{ itemId: softcase, qty: 1, damaged: false }], h.managerId))
        .amount,
    ).toBe(20_000);
    const row = (await h.salesQuery('sale', { saleId: sale.saleId }, h.managerId))
      .rows[0] as SaleRow;
    const own = { holds: true, limit: 30_000, sells: true };
    // What is left is Rp 20.000, but the sale has Rp 40.000 off it all told: past the limit.
    const basis = (
      await h.approvalsQuery(
        'approvalBasis',
        { kind: 'sales.cancel', input: { saleId: sale.saleId, reason: '-' } },
        h.managerId,
      )
    ).rows[0] as { amount: number; counted: number };
    expect(basis).toMatchObject({ amount: 20_000, counted: 40_000 });
    expect(saleCancelStatus(row, own, null)).toBe('own');
    expect(saleCancelStatus(row, own, null, basis.counted)).toBe('ask');
    await expectRefused(
      h.sales('cancelSale', { saleId: sale.saleId, reason: 'Batal' }, h.managerId),
      'PERMISSION_DENIED',
    );
    // So the Manajer asks, and the store owner's yes cancels it.
    const { requestId } = (await h.approvals(
      'requestApproval',
      { kind: 'sales.cancel', input: { saleId: sale.saleId, reason: 'Batal' }, reason: 'Batal' },
      h.managerId,
    )) as { requestId: string };
    await h.approvals('approveRequest', { requestId, note: null }, h.storeOwnerId);
    expect(await onHand(h, softcase)).toBe(5);
  });

  test('a sale whose every piece came back by returns has nothing left to cancel', async () => {
    const h = await harness(95);
    const { softcase } = await shop(h);
    const sale = await sell(h, {
      lines: [{ itemId: softcase, qty: 1 }],
      payments: [{ account: 'cash', amount: 35_000 }],
    });
    await giveBack(h, sale.saleId, [{ itemId: softcase, qty: 1, damaged: false }], h.storeOwnerId);
    await expectRefused(
      h.sales('cancelSale', { saleId: sale.saleId, reason: 'Batal' }, h.storeOwnerId),
      'VALIDATION_FAILED',
    );
    const row = (await h.salesQuery('sale', { saleId: sale.saleId }, h.cashierId))
      .rows[0] as SaleRow;
    expect(saleCancelStatus(row, { holds: true, limit: null, sells: true }, null)).toBe(
      'unavailable',
    );
  });

  test('a discounted sale gives back each piece less its share to the cash step, and all of it adds up to the total', async () => {
    const h = await harness(92);
    const { softcase, charger } = await shop(h);
    // Rp 35.000 + Rp 120.000 less Rp 10.000 off: Rp 145.000.
    const { saleId } = (await h.sales(
      'recordSale',
      {
        customerId: null,
        lines: [
          { itemId: softcase, qty: 1 },
          { itemId: charger, qty: 1 },
        ],
        saleId: null,
        discount: { amount: 10_000, reason: 'Pelanggan lama' },
        payments: [{ account: 'cash', amount: 145_000 }],
      },
      h.storeOwnerId,
    )) as { saleId: string };
    const first = await giveBack(
      h,
      saleId,
      [{ itemId: softcase, qty: 1, damaged: false }],
      h.storeOwnerId,
    );
    const second = await giveBack(
      h,
      saleId,
      [{ itemId: charger, qty: 1, damaged: false }],
      h.storeOwnerId,
    );
    // Rp 32.742 to the nearest Rp 100 (the default cash step), so the drawer can give it back.
    expect(first.amount).toBe(32_700);
    expect(first.amount + second.amount).toBe(145_000);
    expect(await balanceOf(h, saleId)).toBe(-145_000);
  });

  test('the counter asks, and after 7 days only an owner takes goods back', async () => {
    const h = await harness(93);
    const { softcase } = await shop(h);
    const sale = await sell(h, {
      lines: [{ itemId: softcase, qty: 2 }],
      payments: [{ account: 'cash', amount: 70_000 }],
    });
    const one = [{ itemId: softcase, qty: 1, damaged: false }];
    await h.db
      .insertInto('usersDirectory')
      .values([
        { id: h.cashierId, name: 'Maria', status: 'active', photoMediaId: null },
        { id: h.storeOwnerId, name: 'Yohana', status: 'active', photoMediaId: null },
      ])
      .execute();
    await expectRefused(giveBack(h, sale.saleId, one, h.cashierId), 'PERMISSION_DENIED');
    const { requestId } = (await h.approvals(
      'requestApproval',
      {
        kind: 'sales.return',
        input: { saleId: sale.saleId, reason: 'Salah warna', lines: one },
        reason: 'Salah warna',
      },
      h.cashierId,
    )) as { requestId: string };
    // The approver reads the sale by its number and each piece by name.
    const asked = (await h.approvalsQuery('approvalRequest', { requestId }, h.storeOwnerId))
      .rows[0];
    expect(asked).toMatchObject({
      subject: {
        label: sale.saleNumber,
        lines: [{ name: 'Softcase iPhone 13', qty: 1, damaged: false }],
      },
    });
    await h.approvals('approveRequest', { requestId }, h.storeOwnerId);
    expect(await onHand(h, softcase)).toBe(4);
    // A cancel asked after it names the piece still with the customer.
    const { requestId: cancelId } = (await h.approvals(
      'requestApproval',
      {
        kind: 'sales.cancel',
        input: { saleId: sale.saleId, reason: 'Batal beli' },
        reason: 'Batal beli',
      },
      h.cashierId,
    )) as { requestId: string };
    expect(
      (await h.approvalsQuery('approvalRequest', { requestId: cancelId }, h.storeOwnerId)).rows[0],
    ).toMatchObject({ subject: { lines: [{ name: 'Softcase iPhone 13', qty: 1 }] } });
    // The return names who asked as well as who took it.
    const row = (await h.salesQuery('sale', { saleId: sale.saleId }, h.cashierId)).rows[0] as {
      returns: { byName: string | null; askedByName: string | null }[];
    };
    expect(row.returns).toMatchObject([{ byName: 'Yohana', askedByName: 'Maria' }]);
    expect(await balanceOf(h, sale.saleId)).toBe(-35_000);

    h.advance(8 * 24 * 60 * 60 * 1000);
    // Past the days, a Manajer is refused whatever their limit; an owner may still take it.
    await expectRefused(
      giveBack(h, sale.saleId, one, h.managerId),
      'PERMISSION_DENIED',
      'sales.refusal.pastReturnDays',
    );
    await giveBack(h, sale.saleId, one, h.storeOwnerId);
    expect(await onHand(h, softcase)).toBe(5);
    // Taken at once, nobody else asked.
    const after = (await h.salesQuery('sale', { saleId: sale.saleId }, h.cashierId)).rows[0] as {
      returns: { askedByName: string | null }[];
    };
    expect(after.returns[1]!.askedByName).toBeNull();
  });
});

describe('Klaim garansi', () => {
  const DAY = 24 * 60 * 60 * 1000;
  const rusakOf = async (h: RepairHarness, itemId: string) =>
    ((await h.queryInventory('getItem', { itemId }, h.cashierId)).rows[0] as { rusak: number })
      .rusak;
  /** A charger filed under a "Charger" category whose warranty the owner sets. */
  async function chargerShop(h: RepairHarness, days: number | null) {
    const { categoryId } = (await h.runInventory(
      'addCategory',
      { name: 'Charger', isPart: false, fields: [], nameFormat: 'Charger' },
      h.ownerId,
    )) as { categoryId: string };
    const { itemId } = (await h.runInventory(
      'addItem',
      { name: 'Charger Oppo 33W', code: null, fits: [], categoryId },
      h.storeOwnerId,
    )) as { itemId: string };
    await h.runInventory('countStock', { counts: [{ itemId, counted: 4 }] }, h.storeOwnerId);
    await h.sales(
      'setPrices',
      { itemId, prices: [{ categoryId: h.tenantId, price: 90_000 }] },
      h.ownerId,
    );
    if (days !== null) {
      await h.sales('setWarranties', { warranties: [{ categoryId, days }] }, h.ownerId);
    }
    return { categoryId, charger: itemId };
  }
  const claim = (h: RepairHarness, saleId: string, itemId: string, qty: number, userId: string) =>
    h.sales(
      'claimWarranty',
      { saleId, itemId, qty, reason: 'Tidak mengisi', cause: 'supplier' },
      userId,
    );

  test('the counter swaps a faulty piece for the same item: stock out, Rusak in, no money', async () => {
    const h = await harness(95);
    const { charger } = await chargerShop(h, 30);
    const sale = await sell(h, {
      lines: [{ itemId: charger, qty: 2 }],
      payments: [{ account: 'cash', amount: 180_000 }],
    });
    expect(await onHand(h, charger)).toBe(2);
    h.advance(10 * DAY);
    await claim(h, sale.saleId, charger, 1, h.cashierId);
    expect(await onHand(h, charger)).toBe(1);
    expect(await rusakOf(h, charger)).toBe(1);
    const row = (await h.salesQuery('sale', { saleId: sale.saleId }, h.cashierId)).rows[0] as {
      lines: { warrantyDays: number }[];
      claims: { qty: number; reason: string }[];
      returnedAmount: number;
    };
    expect(row.lines[0]!.warrantyDays).toBe(30);
    expect(row.claims.map((one) => [one.qty, one.reason])).toEqual([[1, 'Tidak mengisi']]);
    expect(row.returnedAmount).toBe(0);
    // No more pieces than the customer holds.
    await expectRefused(claim(h, sale.saleId, charger, 3, h.cashierId), 'VALIDATION_FAILED');
    // Past the warranty: refused.
    h.advance(25 * DAY);
    await expectRefused(
      claim(h, sale.saleId, charger, 1, h.cashierId),
      'VALIDATION_FAILED',
      'sales.refusal.pastWarranty',
    );
  });

  test('an item whose category has no warranty is refused, and only the main owner sets one', async () => {
    const h = await harness(96);
    const { categoryId, charger } = await chargerShop(h, null);
    const sale = await sell(h, {
      lines: [{ itemId: charger, qty: 1 }],
      payments: [{ account: 'cash', amount: 90_000 }],
    });
    await expectRefused(
      claim(h, sale.saleId, charger, 1, h.cashierId),
      'VALIDATION_FAILED',
      'sales.refusal.noWarranty',
    );
    await expectRefused(
      h.sales('setWarranties', { warranties: [{ categoryId, days: 7 }] }, h.storeOwnerId),
      'PERMISSION_DENIED',
    );
    const rows = (await h.salesQuery('warranties', {}, h.cashierId)).rows as {
      categoryId: string;
      days: number;
    }[];
    expect(rows.find((one) => one.categoryId === categoryId)?.days).toBe(0);
  });

  test('a swap’s stock moves stand only under their claim, once', async () => {
    const h = await harness(97);
    const { charger } = await chargerShop(h, 7);
    const sale = await sell(h, {
      lines: [{ itemId: charger, qty: 1 }],
      payments: [{ account: 'cash', amount: 90_000 }],
    });
    await claim(h, sale.saleId, charger, 1, h.cashierId);
    // A cancel afterwards takes back the one piece the customer holds, into stock.
    await h.sales('cancelSale', { saleId: sale.saleId, reason: 'Batal' }, h.storeOwnerId);
    expect(await onHand(h, charger)).toBe(3);
    expect(await rusakOf(h, charger)).toBe(1);
    await expectRefused(claim(h, sale.saleId, charger, 1, h.cashierId), 'VALIDATION_FAILED');
  });
});

describe('Pembulatan tunai', () => {
  /** A cable at Rp 25.030, so a cash sale of it rounds. */
  async function cable(h: RepairHarness): Promise<string> {
    await shop(h);
    const { itemId } = (await h.runInventory(
      'addItem',
      { name: 'Kabel data Type-C', code: null, fits: [] },
      h.storeOwnerId,
    )) as { itemId: string };
    await h.runInventory('countStock', { counts: [{ itemId, counted: 5 }] }, h.storeOwnerId);
    await h.sales(
      'setPrices',
      { itemId, prices: [{ categoryId: h.tenantId, price: 25_030 }] },
      h.ownerId,
    );
    return itemId;
  }

  test('a cash sale rounds to Rp 100 by default, kept on the sale and charged as paid', async () => {
    const h = await harness(70);
    const itemId = await cable(h);
    expect((await h.salesQuery('cashRounding', {}, h.cashierId)).rows).toEqual([{ step: 100 }]);
    const sale = (await h.sales(
      'recordSale',
      {
        customerId: null,
        lines: [{ itemId, qty: 1 }],
        payments: [{ account: 'cash', amount: 25_000 }],
        rounding: -30,
      },
      h.cashierId,
    )) as { saleId: string; total: number };
    expect(sale.total).toBe(25_000);
    const row = (await h.salesQuery('sale', { saleId: sale.saleId }, h.cashierId))
      .rows[0] as SaleRow;
    expect(row).toMatchObject({ total: 25_000, rounding: -30, settled: true });
    const money = (
      await h.moneyQuery('documentMoney', { kind: 'sales.sale', id: sale.saleId }, h.cashierId)
    ).rows[0] as { balance: number; charged: number };
    expect(money).toMatchObject({ balance: 0, charged: 25_000 });
  });

  test('a store owner sets the step; the counter cannot', async () => {
    const h = await harness(71);
    await expectRefused(
      h.sales('setCashRounding', { step: 500 }, h.cashierId),
      'PERMISSION_DENIED',
    );
    await h.sales('setCashRounding', { step: 500 }, h.storeOwnerId);
    expect((await h.salesQuery('cashRounding', {}, h.cashierId)).rows).toEqual([{ step: 500 }]);
    await h.sales('setCashRounding', { step: 0 }, h.storeOwnerId);
    expect((await h.salesQuery('cashRounding', {}, h.cashierId)).rows).toEqual([{ step: 0 }]);
  });

  test('a phone that had not heard of a new step rounds by the one it knew', async () => {
    const h = await harness(74);
    const itemId = await cable(h);
    // Rounded by Rp 100, the default the phone knew when it last synced.
    await h.sales(
      'recordSale',
      {
        customerId: null,
        lines: [{ itemId, qty: 1 }],
        payments: [{ account: 'cash', amount: 25_000 }],
        rounding: -30,
      },
      h.cashierId,
    );
    const [recorded] = await ops(h, 'sales.sale_recorded');
    const lastSynced = h.now();
    h.advance(60_000);
    // The owner turns rounding off before the sale reaches the server.
    await h.sales('setCashRounding', { step: 0 }, h.storeOwnerId);
    h.advance(60_000);
    const later = withPayload(
      { ...recorded!, entityId: '0191e000-0000-7000-8000-0000000000c8', timestamp: h.now() },
      {
        saleNumber: (recorded!.payload as { saleNumber: string }).saleNumber.replace(
          /0001$/,
          '0002',
        ),
      },
    );
    const judged = (deviceSyncedAt: number | null) =>
      h.checkRule(later, undefined, { deviceSyncedAt }).then(
        () => null,
        (e: unknown) => refusalKeyOf(e),
      );
    expect(await judged(lastSynced)).toBeNull();
    expect(await judged(h.now())).toBe('sales.refusal.wrongRounding');
  });

  test('an approved discount still stands when the cash total rounds down', async () => {
    const h = await harness(75);
    const itemId = await cable(h);
    const cartId = '0191e000-0000-7000-8000-0000000000c9';
    // Asked on the cart as it stood (Rp 25.030), Rp 1.000 off; paid in cash it rounds to 24.000.
    const { requestId } = (await h.approvals(
      'requestApproval',
      {
        kind: 'sales.discount',
        input: { saleId: cartId, total: 25_030, discount: 1_000 },
        reason: 'Pelanggan tetap',
      },
      h.cashierId,
    )) as { requestId: string };
    await h.approvals('approveRequest', { requestId, note: 'Oke' }, h.storeOwnerId);
    const sale = (await h.sales(
      'recordSale',
      {
        saleId: cartId,
        customerId: null,
        lines: [{ itemId, qty: 1 }],
        payments: [{ account: 'cash', amount: 24_000 }],
        discount: { amount: 1_000, reason: 'Disetujui' },
        rounding: -30,
      },
      h.cashierId,
    )) as { total: number };
    expect(sale.total).toBe(24_000);
  });

  test('the server refuses rounding off the store step, and rounding with bon', async () => {
    const h = await harness(72);
    const itemId = await cable(h);
    await h.sales('setCashRounding', { step: 500 }, h.storeOwnerId);
    // To Rp 25.000 at Rp 500: −30 stands; −30 more is not this store's step.
    await h.sales(
      'recordSale',
      {
        customerId: null,
        lines: [{ itemId, qty: 1 }],
        payments: [{ account: 'cash', amount: 25_000 }],
        rounding: -30,
      },
      h.cashierId,
    );
    const [recorded] = await ops(h, 'sales.sale_recorded');
    const fresh = (patch: Record<string, unknown>) =>
      withPayload(
        { ...recorded!, entityId: '0191e000-0000-7000-8000-0000000000ac' } as SignedOperation,
        {
          saleNumber: (recorded!.payload as { saleNumber: string }).saleNumber.replace(
            /0001$/,
            '0009',
          ),
          ...patch,
        },
      );
    expect(await refusalOf(h, fresh({}))).toBeNull();
    expect(await refusalOf(h, fresh({ rounding: 0, total: 25_030 }))).toBeNull();
    expect(await refusalOf(h, fresh({ rounding: 470, total: 25_500 }))).toBe(
      'sales.refusal.wrongRounding',
    );
    expect(await refusalOf(h, fresh({ rounding: -60, total: 24_970 }))).toBe(
      'sales.refusal.wrongRounding',
    );
    expect(await refusalOf(h, fresh({ rounding: -30, total: 25_030 }))).toBe(
      'sales.refusal.wrongTotal',
    );
    // A modified app cannot round what goes on bon either.
    expect(await refusalOf(h, fresh({ bon: 5_000 }))).toBe('sales.refusal.wrongRounding');
    const { customerId } = (await h.run(
      'registerCustomer',
      { name: 'Toko Maju', phone: '081234567890' },
      h.cashierId,
    )) as { customerId: string };
    await expectRefused(
      h.sales(
        'recordSale',
        {
          customerId,
          lines: [{ itemId, qty: 1 }],
          payments: [{ account: 'cash', amount: 5_000 }],
          bon: 20_000,
          rounding: -30,
        },
        h.cashierId,
      ),
      'VALIDATION_FAILED',
    );
  });
});

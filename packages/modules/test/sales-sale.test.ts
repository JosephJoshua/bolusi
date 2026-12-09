// A sale at the counter through the real runtime (product-scope.md, "POS: selling goods"): each
// item at the customer's category price, its pieces out of stock, the money into the drawer, and
// the rules the server runs again on every op.
import { afterEach, describe, expect, test } from 'vitest';

import { createUuidV7Generator, DomainError, refusalKeyOf } from '@bolusi/core';
import type { SignedOperation } from '@bolusi/schemas';

import { salesModule } from '../src/sales/index.js';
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

async function expectRefused(p: Promise<unknown>, code: string, refusal?: string): Promise<void> {
  const err = await p.then(
    () => new Error(`expected ${code}, but the call resolved`),
    (e: unknown) => e,
  );
  expect(err).toBeInstanceOf(DomainError);
  expect((err as DomainError).code).toBe(code);
  if (refusal !== undefined) expect(refusalKeyOf(err)).toBe(refusal);
}

async function refusalOf(h: RepairHarness, op: SignedOperation): Promise<string | null> {
  return h.checkRule(op).then(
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
    { umum: { name: 'Umum', bonLimit: 0 }, others: [{ name: 'Reseller', bonLimit: 500_000 }] },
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
    expect(row.lines.map((line) => line.unitPrice)).toEqual([25_000, 120_000]);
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

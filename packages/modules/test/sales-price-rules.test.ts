// "Potongan dari harga Umum" (product-scope.md, "POS: selling goods"): a price category buys an item
// category's goods a percent under Umum. A price of the item's own stands over it, and a sale is
// judged at the rule, and the category the item was in, when it was made.
import { afterEach, describe, expect, test } from 'vitest';

import { DomainError, refusalKeyOf } from '@bolusi/core';
import type { SignedOperation } from '@bolusi/schemas';

import { underUmum } from '../src/sales/pricing.js';
import type { ItemPricesRow, PriceRuleCostRow, PriceRuleRow } from '../src/sales/queries.js';
import { openRepairHarness, type RepairHarness } from './support/repair-harness.js';

const open: RepairHarness[] = [];
afterEach(async () => {
  for (const h of open.splice(0)) await h.close();
});

interface Shop {
  readonly h: RepairHarness;
  readonly reseller: string;
  readonly lcd: string;
  readonly battery: string;
  /** Rp 250.000 at Umum, in LCD. */
  readonly screen: string;
  readonly customerId: string;
}

async function shop(seed: number): Promise<Shop> {
  const h = await openRepairHarness(seed);
  open.push(h);
  const { categoryIds } = (await h.sales(
    'setPriceCategories',
    {
      basis: null,
      umum: { name: 'Umum', bonLimit: 0 },
      others: [{ name: 'Reseller', bonLimit: 0 }],
    },
    h.ownerId,
  )) as { categoryIds: string[] };
  const itemCategory = async (name: string) =>
    (
      (await h.runInventory(
        'addCategory',
        { name, isPart: true, fields: [], nameFormat: name },
        h.ownerId,
      )) as { categoryId: string }
    ).categoryId;
  const lcd = await itemCategory('LCD');
  const battery = await itemCategory('Baterai');
  const { customerId } = (await h.run(
    'registerCustomer',
    { name: 'Konter Maju', phone: '081234567890' },
    h.cashierId,
  )) as { customerId: string };
  const reseller = categoryIds[0]!;
  await h.sales('setCustomerCategory', { customerId, categoryId: reseller }, h.managerId);
  const screen = await addItem(h, 'LCD Redmi 9', lcd, 250_000);
  return { h, reseller, lcd, battery, screen, customerId };
}

async function addItem(
  h: RepairHarness,
  name: string,
  categoryId: string | null,
  umum: number,
): Promise<string> {
  const { itemId } = (await h.runInventory(
    'addItem',
    { name, code: null, fits: [], categoryId },
    h.ownerId,
  )) as { itemId: string };
  await h.runInventory('countStock', { counts: [{ itemId, counted: 9 }] }, h.storeOwnerId);
  await h.sales(
    'setPrices',
    { itemId, prices: [{ categoryId: h.tenantId, price: umum }] },
    h.ownerId,
  );
  return itemId;
}

const rule = (s: Shop, itemCategoryId: string, percent: number | null, by = s.h.ownerId) =>
  s.h.sales(
    'setPriceRules',
    { rules: [{ itemCategoryId, rules: [{ categoryId: s.reseller, percent }] }] },
    by,
  );

async function resellerLine(s: Shop, itemId: string) {
  const { rows } = await s.h.salesQuery('itemPrices', { itemIds: [itemId] }, s.h.cashierId);
  return (rows[0] as unknown as ItemPricesRow).prices.find((one) => one.categoryId === s.reseller)!;
}

const sell = (s: Shop, itemId: string, amount: number) =>
  s.h.sales(
    'recordSale',
    {
      customerId: s.customerId,
      lines: [{ itemId, qty: 1 }],
      payments: [{ account: 'cash', amount }],
    },
    s.h.cashierId,
  );

async function lastSale(h: RepairHarness): Promise<SignedOperation> {
  return (await h.ownOps()).filter((op) => op.type === 'sales.sale_recorded').at(-1)!;
}

/** The same sale again, stamped `at`, its one line at `price`. */
function again(sale: SignedOperation, n: number, at: number, price: number): SignedOperation {
  const payload = sale.payload as { saleNumber: string; lines: object[] };
  return {
    ...sale,
    entityId: `0191e000-0000-7000-8000-${String(n).padStart(12, '0')}`,
    timestamp: at,
    payload: {
      ...payload,
      saleNumber: payload.saleNumber.replace(/\d{4}$/, String(n).padStart(4, '0')),
      lines: payload.lines.map((line) => ({ ...line, unitPrice: price })),
      total: price,
    },
  } as unknown as SignedOperation;
}

const refusalOf = (h: RepairHarness, op: SignedOperation, deviceSyncedAt?: number) =>
  h.checkRule(op, undefined, deviceSyncedAt === undefined ? {} : { deviceSyncedAt }).then(
    () => null,
    (e: unknown) => refusalKeyOf(e) ?? String(e),
  );

test('a percent under Umum rounds to a figure a shop would ask, never over Umum or nothing', () => {
  expect(underUmum(250_000, 10)).toBe(225_000);
  expect(underUmum(37_000, 10)).toBe(33_500);
  expect(underUmum(9_500, 5)).toBe(9_000);
  expect(underUmum(10_300, 1)).toBe(10_000);
  expect(underUmum(1_000, 10)).toBe(900);
  expect(underUmum(80, 10)).toBe(80);
  expect(underUmum(40, 90)).toBe(4);
  expect(underUmum(1, 90)).toBe(1);
  for (let umum = 1; umum < 60_000; umum += 137) {
    let last = umum;
    for (let percent = 1; percent <= 90; percent += 1) {
      const price = underUmum(umum, percent);
      expect(price).toBeGreaterThanOrEqual(1);
      expect(price).toBeLessThanOrEqual(umum);
      // A bigger percent is never dearer: the below-cost warning counts on it.
      expect(price).toBeLessThanOrEqual(last);
      last = price;
    }
  }
});

describe('a rule per item category', () => {
  test('its goods follow it, new ones too; a price of their own stands over it', async () => {
    const s = await shop(1);
    expect(await resellerLine(s, s.screen)).toMatchObject({ price: 250_000, fromUmum: true });
    await rule(s, s.lcd, 10);
    expect(await resellerLine(s, s.screen)).toMatchObject({
      price: 225_000,
      listPrice: null,
      fromUmum: false,
      rulePercent: 10,
    });
    const added = await addItem(s.h, 'LCD Poco M5', s.lcd, 300_000);
    expect((await resellerLine(s, added)).price).toBe(270_000);
    const other = await addItem(s.h, 'Baterai Oppo A5', s.battery, 90_000);
    expect(await resellerLine(s, other)).toMatchObject({ price: 90_000, fromUmum: true });

    // Umum's price moves: the rule's with it.
    await s.h.sales(
      'setStorePrices',
      { prices: [{ itemId: s.screen, categoryId: s.h.tenantId, price: 260_000 }] },
      s.h.storeOwnerId,
    );
    expect((await resellerLine(s, s.screen)).price).toBe(234_000);

    await s.h.sales(
      'setPrices',
      { itemId: s.screen, prices: [{ categoryId: s.reseller, price: 210_000 }] },
      s.h.ownerId,
    );
    expect((await resellerLine(s, s.screen)).price).toBe(210_000);

    await rule(s, s.lcd, null);
    expect(await resellerLine(s, added)).toMatchObject({ price: 300_000, fromUmum: true });
  });

  test('items in no category have a rule of their own', async () => {
    const s = await shop(2);
    const loose = await addItem(s.h, 'Obeng set', null, 50_000);
    await rule(s, s.h.tenantId, 20);
    expect((await resellerLine(s, loose)).price).toBe(40_000);
    expect((await resellerLine(s, s.screen)).price).toBe(250_000);
  });

  test('only the main owner sets one, on a real category, never for Umum', async () => {
    const s = await shop(3);
    for (const user of [s.h.storeOwnerId, s.h.managerId, s.h.cashierId]) {
      await expect(rule(s, s.lcd, 10, user)).rejects.toMatchObject({ code: 'PERMISSION_DENIED' });
    }
    await expect(rule(s, '01920000-0000-7000-8000-000000000999', 10)).rejects.toThrow(DomainError);
    await expect(
      s.h.sales(
        'setPriceRules',
        {
          rules: [{ itemCategoryId: s.lcd, rules: [{ categoryId: s.h.tenantId, percent: 10 }] }],
        },
        s.h.ownerId,
      ),
    ).rejects.toThrow(DomainError);
    for (const percent of [0, 91, 2.5]) await expect(rule(s, s.lcd, percent)).rejects.toThrow();
  });

  test('a sale charges the rule’s price, and is judged at the rule of its time', async () => {
    const s = await shop(4);
    await rule(s, s.lcd, 10);
    s.h.advance(1_000);
    await sell(s, s.screen, 225_000);
    const sale = await lastSale(s.h);
    const soldAt = sale.timestamp;
    s.h.advance(60_000);
    await rule(s, s.lcd, 20);
    s.h.advance(60_000);
    const wrong = 'sales.refusal.wrongPrice';
    // Stamped before the change: the rule of that time.
    expect(await refusalOf(s.h, again(sale, 2, soldAt, 225_000))).toBeNull();
    expect(await refusalOf(s.h, again(sale, 3, soldAt, 200_000))).toBe(wrong);
    // Made since, by a device that heard of it.
    expect(await refusalOf(s.h, again(sale, 4, s.h.now(), 200_000), s.h.now())).toBeNull();
    expect(await refusalOf(s.h, again(sale, 5, s.h.now(), 225_000), s.h.now())).toBe(wrong);
    // Made since, by one offline since before it.
    expect(await refusalOf(s.h, again(sale, 6, s.h.now(), 225_000), soldAt)).toBeNull();
    expect(await refusalOf(s.h, again(sale, 7, s.h.now(), 1_000), soldAt)).toBe(wrong);
  });

  test('an item moved to another category sells offline at the rule it was under', async () => {
    const s = await shop(5);
    await rule(s, s.lcd, 10);
    await rule(s, s.battery, 40);
    s.h.advance(1_000);
    await sell(s, s.screen, 225_000);
    const sale = await lastSale(s.h);
    s.h.advance(60_000);
    await s.h.runInventory(
      'editItem',
      {
        itemId: s.screen,
        name: 'LCD Redmi 9',
        code: null,
        fits: [],
        categoryId: s.battery,
        archived: false,
      },
      s.h.ownerId,
    );
    s.h.advance(60_000);
    expect((await resellerLine(s, s.screen)).price).toBe(150_000);
    const now = s.h.now();
    expect(await refusalOf(s.h, again(sale, 2, now, 225_000), sale.timestamp)).toBeNull();
    expect(await refusalOf(s.h, again(sale, 3, sale.timestamp, 225_000))).toBeNull();
    expect(await refusalOf(s.h, again(sale, 4, now, 225_000), now)).toBe(
      'sales.refusal.wrongPrice',
    );
    expect(await refusalOf(s.h, again(sale, 5, now, 150_000), now)).toBeNull();
  });
});

test('the list of rules shows an example, and which items a percent sells under cost', async () => {
  const s = await shop(6);
  await rule(s, s.lcd, 10);
  const rows = (await s.h.salesQuery('priceRules', {}, s.h.ownerId))
    .rows as unknown as PriceRuleRow[];
  expect(rows.map((row) => [row.name, row.items, [...row.percents.values()]])).toEqual([
    ['Baterai', 0, []],
    ['LCD', 1, [10]],
  ]);
  expect(rows[1]!.example).toEqual({ name: 'LCD Redmi 9', umum: 250_000 });

  await s.h.runInventory(
    'setOpeningCost',
    { itemId: s.screen, unitCost: 220_000 },
    s.h.storeOwnerId,
  );
  const costs = (await s.h.salesQuery('priceRuleCosts', {}, s.h.ownerId))
    .rows as unknown as PriceRuleCostRow[];
  // 12% comes to Rp 220.000, its cost; 13% to Rp 217.500.
  expect(costs).toEqual([
    { itemCategoryId: s.lcd, belowFrom: [{ name: 'LCD Redmi 9', percent: 13 }] },
  ]);
  await expect(s.h.salesQuery('priceRuleCosts', {}, s.h.cashierId)).rejects.toMatchObject({
    code: 'PERMISSION_DENIED',
  });
});

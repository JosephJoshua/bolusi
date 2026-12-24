// Price categories and each customer's category and bon limit through the real runtime (owner
// decisions 2026-11-29 and 2026-12-01, product-scope.md "POS: selling goods").
import { afterEach, describe, expect, test } from 'vitest';

import { DomainError, refusalKeyOf } from '@bolusi/core';
import type { SignedOperation } from '@bolusi/schemas';

import {
  priceCategoriesBasisOf,
  type CustomerTermsRow,
  type PriceCategoryRow,
} from '../src/sales/index.js';
import { openRepairHarness, type RepairHarness } from './support/repair-harness.js';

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

async function categories(h: RepairHarness, userId = h.cashierId) {
  return (await h.salesQuery('priceCategories', {}, userId)).rows as unknown as PriceCategoryRow[];
}

async function terms(h: RepairHarness, customerId: string) {
  return (await h.salesQuery('customerTerms', { customerIds: [customerId] }, h.cashierId))
    .rows[0] as unknown as CustomerTermsRow;
}

async function customer(h: RepairHarness, phone: string | null = '081234567890') {
  const { customerId } = (await h.run(
    'registerCustomer',
    { name: 'Yohanis Wenda', phone },
    h.cashierId,
  )) as { customerId: string };
  return customerId;
}

/** Umum plus Reseller and Grosir, saved by the business owner. */
async function savedList(h: RepairHarness) {
  const { categoryIds } = (await h.sales(
    'setPriceCategories',
    {
      basis: await listBasis(h),
      umum: { name: 'Umum', bonLimit: 0 },
      others: [
        { name: 'Reseller', bonLimit: 500_000 },
        { name: 'Grosir', bonLimit: 2_000_000 },
      ],
    },
    h.ownerId,
  )) as { categoryIds: string[] };
  return { reseller: categoryIds[0]!, grosir: categoryIds[1]! };
}

async function lastOp(h: RepairHarness, type: string): Promise<SignedOperation> {
  return (await h.ownOps()).filter((op) => op.type === type).at(-1)!;
}

describe('the price category list', () => {
  test('before anything is saved, everyone buys at Umum with no bon', async () => {
    const h = await harness(1);
    expect(await categories(h)).toEqual([
      { id: h.tenantId, name: null, isUmum: true, bonLimit: 0, bonDays: 30, savedAt: null },
    ]);
  });

  test('the business owner saves it whole; a category left out drops off the list', async () => {
    const h = await harness(2);
    const { reseller, grosir } = await savedList(h);
    expect((await categories(h)).map((row) => [row.name, row.bonLimit, row.isUmum])).toEqual([
      ['Umum', 0, true],
      ['Reseller', 500_000, false],
      ['Grosir', 2_000_000, false],
    ]);

    await h.sales(
      'setPriceCategories',
      {
        basis: await listBasis(h),
        umum: { name: 'Eceran', bonLimit: 100_000 },
        others: [{ id: grosir, name: 'Grosir', bonLimit: 3_000_000 }],
      },
      h.ownerId,
    );
    const after = await categories(h);
    expect(after.map((row) => row.name)).toEqual(['Eceran', 'Grosir']);
    expect(after.map((row) => row.id)).not.toContain(reseller);
  });

  test('only the business owner may change it', async () => {
    const h = await harness(3);
    for (const userId of [h.storeOwnerId, h.managerId, h.cashierId]) {
      await expectRefused(
        h.sales(
          'setPriceCategories',
          { basis: await listBasis(h), umum: { name: 'Umum', bonLimit: 0 }, others: [] },
          userId,
        ),
        'PERMISSION_DENIED',
      );
    }
  });

  test('two categories may not share a name, however they are spelled', async () => {
    const h = await harness(4);
    await expectRefused(
      h.sales(
        'setPriceCategories',
        {
          basis: await listBasis(h),
          umum: { name: 'Umum', bonLimit: 0 },
          others: [
            { name: 'Reseller', bonLimit: 0 },
            { name: ' reseller', bonLimit: 0 },
          ],
        },
        h.ownerId,
      ),
      'VALIDATION_FAILED',
      'sales.refusal.sameName',
    );
  });

  test('a list edited from an older save is refused, so an offline phone never undoes another', async () => {
    const h = await harness(6);
    const { reseller } = await savedList(h);
    // Another device adds Member while this phone still holds the list without it.
    const stale = await listBasis(h);
    h.advance(60_000);
    await h.sales(
      'setPriceCategories',
      {
        basis: stale,
        umum: { name: 'Umum', bonLimit: 0 },
        others: [
          { id: reseller, name: 'Reseller', bonLimit: 500_000 },
          { name: 'Member', bonLimit: 0 },
        ],
      },
      h.ownerId,
    );
    h.advance(60_000);
    await expectRefused(
      h.sales(
        'setPriceCategories',
        { basis: stale, umum: { name: 'Umum', bonLimit: 0 }, others: [] },
        h.ownerId,
      ),
      'INVALID_TRANSITION',
      'sales.refusal.staleCategories',
    );
    // Never saved: only a save naming no list may be the first.
    const fresh = await harness(7);
    await expectRefused(
      fresh.sales(
        'setPriceCategories',
        { basis: 1, umum: { name: 'Umum', bonLimit: 0 }, others: [] },
        fresh.ownerId,
      ),
      'INVALID_TRANSITION',
      'sales.refusal.staleCategories',
    );
    expect((await categories(h)).map((row) => row.name)).toEqual(['Umum', 'Reseller', 'Member']);
  });

  test('a pushed list naming one category twice, or another business, is refused', async () => {
    const h = await harness(5);
    await savedList(h);
    const op = await lastOp(h, 'sales.price_categories_set');
    const payload = op.payload as { others: { id: string }[] };
    const twice = {
      ...op,
      payload: { ...payload, others: [payload.others[0], { ...payload.others[0], name: 'Lain' }] },
    } as SignedOperation;
    await expect(h.checkRule(twice)).rejects.toSatisfy(
      (e) => refusalKeyOf(e) === 'sales.refusal.listedTwice',
    );
    const elsewhere = { ...op, entityId: h.storeId } as SignedOperation;
    await expect(h.checkRule(elsewhere)).rejects.toSatisfy(
      (e) => refusalKeyOf(e) === 'sales.refusal.otherBusiness',
    );
  });
});

describe("a customer's category", () => {
  test('a new customer buys at Umum; a Manajer moves them to Reseller and back', async () => {
    const h = await harness(10);
    const { reseller } = await savedList(h);
    const customerId = await customer(h);
    expect(await terms(h, customerId)).toEqual({
      customerId,
      categoryId: h.tenantId,
      ownBonLimit: null,
      bonLimit: 0,
      bonOwed: 0,
      owed: 0,
      bonDays: 30,
      bonOverdue: 0,
      bonDueAt: null,
      deposit: 0,
    });

    await h.sales('setCustomerCategory', { customerId, categoryId: reseller }, h.managerId);
    expect(await terms(h, customerId)).toMatchObject({ categoryId: reseller, bonLimit: 500_000 });

    await h.sales('setCustomerCategory', { customerId, categoryId: null }, h.managerId);
    expect((await terms(h, customerId)).categoryId).toBe(h.tenantId);
  });

  test('a cashier cannot move anyone, not even themselves a cousin', async () => {
    const h = await harness(11);
    const { reseller } = await savedList(h);
    const customerId = await customer(h);
    await expectRefused(
      h.sales('setCustomerCategory', { customerId, categoryId: reseller }, h.cashierId),
      'PERMISSION_DENIED',
    );
  });

  test('Reseller and Grosir need a phone number', async () => {
    const h = await harness(12);
    const { grosir } = await savedList(h);
    const customerId = await customer(h, null);
    await expectRefused(
      h.sales('setCustomerCategory', { customerId, categoryId: grosir }, h.storeOwnerId),
      'VALIDATION_FAILED',
      'sales.refusal.needsPhone',
    );
    // Back at Umum needs nothing.
    await h.sales('setCustomerCategory', { customerId, categoryId: null }, h.storeOwnerId);
  });

  test('only a category on the list is given, and Umum only as none', async () => {
    const h = await harness(13);
    const { reseller } = await savedList(h);
    const customerId = await customer(h);
    await h.sales(
      'setPriceCategories',
      { basis: await listBasis(h), umum: { name: 'Umum', bonLimit: 0 }, others: [] },
      h.ownerId,
    );
    await expectRefused(
      h.sales('setCustomerCategory', { customerId, categoryId: reseller }, h.managerId),
      'VALIDATION_FAILED',
      'sales.refusal.categoryNotFound',
    );
    await expectRefused(
      h.sales('setCustomerCategory', { customerId, categoryId: h.tenantId }, h.managerId),
      'VALIDATION_FAILED',
      'sales.refusal.categoryNotFound',
    );
  });

  test('a category taken off the list puts its customers back at Umum', async () => {
    const h = await harness(14);
    const { reseller } = await savedList(h);
    const customerId = await customer(h);
    await h.sales('setCustomerCategory', { customerId, categoryId: reseller }, h.managerId);
    await h.sales(
      'setPriceCategories',
      { basis: await listBasis(h), umum: { name: 'Umum', bonLimit: 50_000 }, others: [] },
      h.ownerId,
    );
    expect(await terms(h, customerId)).toMatchObject({ categoryId: h.tenantId, bonLimit: 50_000 });
  });

  test("another store's customer, or no customer, is refused", async () => {
    const h = await harness(15);
    await savedList(h);
    await expectRefused(
      h.sales(
        'setCustomerCategory',
        { customerId: '0191e000-0000-7000-8000-0000000000ff', categoryId: null },
        h.managerId,
      ),
      'ENTITY_NOT_FOUND',
      'sales.refusal.customerNotFound',
    );
  });
});

describe("a customer's bon limit", () => {
  test('an owner raises one customer above their category; null gives it back', async () => {
    const h = await harness(20);
    const { reseller } = await savedList(h);
    const customerId = await customer(h);
    await h.sales('setCustomerCategory', { customerId, categoryId: reseller }, h.managerId);
    await h.sales('setCustomerBonLimit', { customerId, bonLimit: 1_500_000 }, h.storeOwnerId);
    expect(await terms(h, customerId)).toMatchObject({
      ownBonLimit: 1_500_000,
      bonLimit: 1_500_000,
    });
    await h.sales('setCustomerBonLimit', { customerId, bonLimit: null }, h.storeOwnerId);
    expect(await terms(h, customerId)).toMatchObject({ ownBonLimit: null, bonLimit: 500_000 });
  });

  test('a Manajer cannot raise it', async () => {
    const h = await harness(21);
    const customerId = await customer(h);
    await expectRefused(
      h.sales('setCustomerBonLimit', { customerId, bonLimit: 1_000_000 }, h.managerId),
      'PERMISSION_DENIED',
    );
  });

  test('a bon needs a phone number; no bon does not', async () => {
    const h = await harness(22);
    const customerId = await customer(h, null);
    await expectRefused(
      h.sales('setCustomerBonLimit', { customerId, bonLimit: 100_000 }, h.storeOwnerId),
      'VALIDATION_FAILED',
      'sales.refusal.needsPhone',
    );
    await h.sales('setCustomerBonLimit', { customerId, bonLimit: 0 }, h.storeOwnerId);
    expect((await terms(h, customerId)).bonLimit).toBe(0);
  });
});

/** A well-formed id that names nothing in the harness. */
const UNKNOWN_ID = '01920000-0000-7000-8000-000000000999';

describe('sell prices', () => {
  async function item(h: RepairHarness, name = 'Softcase iPhone 13') {
    return (
      (await h.runInventory('addItem', { name, code: null, fits: [] }, h.storeOwnerId)) as {
        itemId: string;
      }
    ).itemId;
  }

  async function prices(h: RepairHarness, itemId: string) {
    return (await h.salesQuery('itemPrices', { itemIds: [itemId] }, h.cashierId)).rows[0]!.prices;
  }

  test('a category with no price of its own sells at Umum; one set stands for that category', async () => {
    const h = await harness(41);
    const { reseller, grosir } = await savedList(h);
    const softcase = await item(h);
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
    expect(await prices(h, softcase)).toEqual([
      {
        categoryId: h.tenantId,
        price: 35_000,
        listPrice: 35_000,
        storePrice: null,
        fromUmum: false,
        rulePercent: null,
        optionList: null,
        optionStore: null,
        productPrice: null,
      },
      {
        categoryId: reseller,
        price: 25_000,
        listPrice: 25_000,
        storePrice: null,
        fromUmum: false,
        rulePercent: null,
        optionList: null,
        optionStore: null,
        productPrice: null,
      },
      {
        categoryId: grosir,
        price: 35_000,
        listPrice: null,
        storePrice: null,
        fromUmum: true,
        rulePercent: null,
        optionList: null,
        optionStore: null,
        productPrice: null,
      },
    ]);

    // Cleared, Reseller buys at Umum again.
    await h.sales(
      'setPrices',
      { itemId: softcase, prices: [{ categoryId: reseller, price: null }] },
      h.ownerId,
    );
    expect((await prices(h, softcase))[1]).toMatchObject({ price: 35_000, fromUmum: true });
  });

  test("a store's own price stands over the list in that store, and only the owners set them", async () => {
    const h = await harness(42);
    const { reseller } = await savedList(h);
    const softcase = await item(h);
    await h.sales(
      'setPrices',
      { itemId: softcase, prices: [{ categoryId: h.tenantId, price: 35_000 }] },
      h.ownerId,
    );
    await h.sales(
      'setStorePrices',
      { prices: [{ itemId: softcase, categoryId: h.tenantId, price: 40_000 }] },
      h.storeOwnerId,
    );
    const [umum, resellerPrice] = await prices(h, softcase);
    expect(umum).toMatchObject({ price: 40_000, listPrice: 35_000, storePrice: 40_000 });
    // Reseller has no price anywhere, so it buys at this store's Umum.
    expect(resellerPrice).toMatchObject({ categoryId: reseller, price: 40_000, fromUmum: true });

    // The list is the business owner's; Manajer and Kasir set neither.
    await expectRefused(
      h.sales(
        'setPrices',
        { itemId: softcase, prices: [{ categoryId: h.tenantId, price: 1_000 }] },
        h.storeOwnerId,
      ),
      'PERMISSION_DENIED',
    );
    for (const userId of [h.managerId, h.cashierId]) {
      await expectRefused(
        h.sales(
          'setStorePrices',
          { prices: [{ itemId: softcase, categoryId: h.tenantId, price: 1_000 }] },
          userId,
        ),
        'PERMISSION_DENIED',
      );
    }
    expect((await prices(h, softcase))[0]).toMatchObject({ price: 40_000 });
  });

  test('a price for an unknown item, or for a category not on the list, is refused', async () => {
    const h = await harness(43);
    await savedList(h);
    const softcase = await item(h);
    await expectRefused(
      h.sales(
        'setPrices',
        { itemId: UNKNOWN_ID, prices: [{ categoryId: h.tenantId, price: 1_000 }] },
        h.ownerId,
      ),
      'ENTITY_NOT_FOUND',
      'sales.refusal.itemNotFound',
    );
    await expectRefused(
      h.sales(
        'setPrices',
        { itemId: softcase, prices: [{ categoryId: UNKNOWN_ID, price: 1_000 }] },
        h.ownerId,
      ),
      'VALIDATION_FAILED',
      'sales.refusal.categoryNotFound',
    );
    // Rp 0 is not a price: a price not set is left out.
    await expect(
      h.sales(
        'setPrices',
        { itemId: softcase, prices: [{ categoryId: h.tenantId, price: 0 }] },
        h.ownerId,
      ),
    ).rejects.toThrow();
  });

  test('an item taken off the list can lose its prices, but gets no new ones', async () => {
    const h = await harness(45);
    const softcase = await item(h);
    await h.sales(
      'setPrices',
      { itemId: softcase, prices: [{ categoryId: h.tenantId, price: 35_000 }] },
      h.ownerId,
    );
    await h.runInventory(
      'editItem',
      { itemId: softcase, archived: true, name: 'Softcase iPhone 13', code: null, fits: [] },
      h.storeOwnerId,
    );
    await expectRefused(
      h.sales(
        'setPrices',
        { itemId: softcase, prices: [{ categoryId: h.tenantId, price: 30_000 }] },
        h.ownerId,
      ),
      'ENTITY_NOT_FOUND',
      'sales.refusal.itemNotFound',
    );
    await h.sales(
      'setPrices',
      { itemId: softcase, prices: [{ categoryId: h.tenantId, price: null }] },
      h.ownerId,
    );
    expect((await prices(h, softcase))[0]).toMatchObject({ price: null, listPrice: null });
  });

  test("the server refuses a store price op aimed at another store's prices", async () => {
    const h = await harness(44);
    const softcase = await item(h);
    await h.sales(
      'setStorePrices',
      { prices: [{ itemId: softcase, categoryId: h.tenantId, price: 40_000 }] },
      h.storeOwnerId,
    );
    const op = await lastOp(h, 'sales.store_prices_set');
    const elsewhere = { ...op, entityId: UNKNOWN_ID } as SignedOperation;
    await expect(h.checkRule(elsewhere)).rejects.toSatisfy(
      (e) => refusalKeyOf(e) === 'sales.refusal.otherStore',
    );
  });
});

// What an item sells for in a store, per price category: the one resolution the price list, Cek
// harga, the sale screen and the sale rule all use (product-scope.md, "POS: selling goods").
//
// A store's own price stands over the business's list; an option of a product falls back to the
// product's prices; a category with neither pays Umum's price less its rule for the item's
// category ("LCD 10% di bawah Umum"), or Umum's price where it has no rule.
import type { ReadonlyProjectionDb } from '@bolusi/core';

import type { SalesDatabase } from './schema.js';

export interface PriceScope {
  readonly tenantId: string;
  readonly storeId: string | null;
}

export interface ResolvedPrices {
  /** `itemId` to the product it is an option of. */
  readonly productOf: ReadonlyMap<string, string>;
  /** `item:category` to the business's list price. */
  readonly list: ReadonlyMap<string, number>;
  /** `item:category` to this store's own price. */
  readonly store: ReadonlyMap<string, number>;
  /** `itemId` (or a product's id) to the item category its rules are under: the tenant id for none. */
  readonly ruledBy: ReadonlyMap<string, string>;
  /** `item category:price category` to the percent under Umum's price it buys at. */
  readonly rules: ReadonlyMap<string, number>;
}

export function priceKey(itemId: string, categoryId: string): string {
  return `${itemId}:${categoryId}`;
}

/**
 * Umum's price less `percent`, to a figure a shop would ask: the nearest Rp 500 from Rp 10.000 up,
 * the nearest Rp 100 below. Never over Umum's price, and never nothing.
 */
export function underUmum(umum: number, percent: number): number {
  const exact = (umum * (100 - percent)) / 100;
  const step = exact >= 10_000 ? 500 : 100;
  const rounded = Math.round(exact / step) * step;
  return Math.min(umum, rounded === 0 ? Math.max(1, Math.round(exact)) : rounded);
}

/** Each price category's rule per item category, now or as it stood at `at` (ms). */
export async function priceRulesAt(
  db: ReadonlyProjectionDb<SalesDatabase>,
  tenantId: string,
  at?: number,
): Promise<Map<string, number>> {
  let query = db
    .selectFrom('salesPriceRules')
    .select(['itemCategoryId', 'categoryId', 'percent'])
    .where('tenantId', '=', tenantId);
  if (at !== undefined) query = query.where('setAt', '<=', at);
  return foldHistory(
    (await query.orderBy('setAt').orderBy('id').execute()).map((row) => ({
      itemId: row.itemCategoryId,
      categoryId: row.categoryId,
      price: row.percent,
    })),
  );
}

/** Each price's history in order, folded to what stood at the end: a null clears it. */
function foldHistory(
  rows: readonly { itemId: string; categoryId: string; price: number | null }[],
): Map<string, number> {
  const prices = new Map<string, number>();
  for (const row of rows) {
    const key = priceKey(row.itemId, row.categoryId);
    if (row.price === null) prices.delete(key);
    else prices.set(key, Number(row.price));
  }
  return prices;
}

/**
 * Every price that bears on `itemIds` here: their own and their products'. Now, or as they stood
 * at `at` (ms), from the history of every price set.
 */
export async function loadPrices(
  db: ReadonlyProjectionDb<SalesDatabase>,
  scope: PriceScope,
  itemIds: readonly string[],
  at?: number,
): Promise<ResolvedPrices> {
  const productOf = new Map<string, string>();
  const ruledBy = new Map<string, string>();
  if (itemIds.length === 0) {
    return { productOf, list: new Map(), store: new Map(), ruledBy, rules: new Map() };
  }
  for (const row of await db
    .selectFrom('inventoryItems')
    .select(['id', 'productId', 'categoryId'])
    .where('tenantId', '=', scope.tenantId)
    .where('id', 'in', [...itemIds])
    .execute()) {
    if (row.productId !== null) productOf.set(row.id, row.productId);
    ruledBy.set(row.id, row.categoryId ?? scope.tenantId);
  }
  // A product is no item of its own: it is ruled as its options are, which share one category.
  const products = itemIds.filter((id) => !ruledBy.has(id));
  if (products.length > 0) {
    for (const row of await db
      .selectFrom('inventoryItems')
      .select(['productId', 'categoryId'])
      .where('tenantId', '=', scope.tenantId)
      .where('productId', 'in', products)
      .execute()) {
      ruledBy.set(row.productId!, row.categoryId ?? scope.tenantId);
    }
  }
  const rules = await priceRulesAt(db, scope.tenantId, at);
  if (at !== undefined && rules.size > 0) {
    // The category each item was in then.
    for (const row of await db
      .selectFrom('inventoryItemCategories')
      .select(['itemId', 'categoryId'])
      .where('tenantId', '=', scope.tenantId)
      .where('itemId', 'in', [...itemIds])
      .where('setAt', '<=', at)
      .orderBy('setAt')
      .orderBy('id')
      .execute()) {
      ruledBy.set(row.itemId, row.categoryId ?? scope.tenantId);
    }
  }
  const priced = [...new Set([...itemIds, ...productOf.values()])];
  if (at !== undefined) {
    const list = foldHistory(
      await db
        .selectFrom('salesPriceHistory')
        .select(['itemId', 'categoryId', 'price'])
        .where('tenantId', '=', scope.tenantId)
        .where('itemId', 'in', priced)
        .where('setAt', '<=', at)
        .orderBy('setAt')
        .orderBy('id')
        .execute(),
    );
    const store =
      scope.storeId === null
        ? new Map<string, number>()
        : foldHistory(
            await db
              .selectFrom('salesStorePriceHistory')
              .select(['itemId', 'categoryId', 'price'])
              .where('tenantId', '=', scope.tenantId)
              .where('storeId', '=', scope.storeId)
              .where('itemId', 'in', priced)
              .where('setAt', '<=', at)
              .orderBy('setAt')
              .orderBy('id')
              .execute(),
          );
    return { productOf, list, store, ruledBy, rules };
  }
  const list = new Map<string, number>();
  const store = new Map<string, number>();
  for (const row of await db
    .selectFrom('salesPrices')
    .select(['itemId', 'categoryId', 'price'])
    .where('tenantId', '=', scope.tenantId)
    .where('itemId', 'in', priced)
    .execute()) {
    list.set(priceKey(row.itemId, row.categoryId), Number(row.price));
  }
  if (scope.storeId !== null) {
    for (const row of await db
      .selectFrom('salesStorePrices')
      .select(['itemId', 'categoryId', 'price'])
      .where('tenantId', '=', scope.tenantId)
      .where('storeId', '=', scope.storeId)
      .where('itemId', 'in', priced)
      .execute()) {
      store.set(priceKey(row.itemId, row.categoryId), Number(row.price));
    }
  }
  return { productOf, list, store, ruledBy, rules };
}

/** This item's own price in a category here (store over list, option over product), or null. */
export function ownPrice(
  prices: ResolvedPrices,
  itemId: string,
  categoryId: string,
): number | null {
  const product = prices.productOf.get(itemId);
  const of = (map: ReadonlyMap<string, number>): number | undefined =>
    map.get(priceKey(itemId, categoryId)) ??
    (product === undefined ? undefined : map.get(priceKey(product, categoryId)));
  return of(prices.store) ?? of(prices.list) ?? null;
}

/**
 * The prices as they stood at each moment from `from` to `at` (ms) that any of them changed: what a
 * phone that last heard from the server at `from` may still sell at, offline, at `at` (Joseph
 * 2026-12-10). One reading when `from` is not before `at`.
 */
export async function pricesSince(
  db: ReadonlyProjectionDb<SalesDatabase>,
  scope: PriceScope,
  itemIds: readonly string[],
  from: number,
  at: number,
): Promise<ResolvedPrices[]> {
  const moments = new Set([at]);
  if (from < at) {
    moments.add(from);
    const products = (
      await db
        .selectFrom('inventoryItems')
        .select('productId')
        .where('tenantId', '=', scope.tenantId)
        .where('id', 'in', [...itemIds])
        .where('productId', 'is not', null)
        .execute()
    ).map((row) => row.productId!);
    const priced = [...new Set([...itemIds, ...products])];
    for (const table of ['salesPriceHistory', 'salesStorePriceHistory'] as const) {
      if (table === 'salesStorePriceHistory' && scope.storeId === null) continue;
      const rows = await db
        .selectFrom(table)
        .select('setAt')
        .distinct()
        .where('tenantId', '=', scope.tenantId)
        .$if(table === 'salesStorePriceHistory', (query) =>
          query.where('storeId', '=', scope.storeId!),
        )
        .where('itemId', 'in', priced)
        .where('setAt', '>', from)
        .where('setAt', '<', at)
        .execute();
      for (const row of rows) moments.add(Number(row.setAt));
    }
    const rules = await db
      .selectFrom('salesPriceRules')
      .select('setAt')
      .distinct()
      .where('tenantId', '=', scope.tenantId)
      .where('setAt', '>', from)
      .where('setAt', '<', at)
      .execute();
    const moved = await db
      .selectFrom('inventoryItemCategories')
      .select('setAt')
      .distinct()
      .where('tenantId', '=', scope.tenantId)
      .where('itemId', 'in', [...itemIds])
      .where('setAt', '>', from)
      .where('setAt', '<', at)
      .execute();
    for (const row of [...rules, ...moved]) moments.add(Number(row.setAt));
  }
  return Promise.all([...moments].map((moment) => loadPrices(db, scope, itemIds, moment)));
}

/** The percent under Umum's price a category buys the item at; null when it has no rule. */
export function rulePercent(
  prices: ResolvedPrices,
  itemId: string,
  categoryId: string,
): number | null {
  const itemCategory = prices.ruledBy.get(itemId);
  return itemCategory === undefined
    ? null
    : (prices.rules.get(priceKey(itemCategory, categoryId)) ?? null);
}

/**
 * What a customer in `categoryId` pays for the item here: its own price, else Umum's less its rule
 * for the item's category; null with neither.
 */
export function sellPrice(
  prices: ResolvedPrices,
  itemId: string,
  categoryId: string,
  umumId: string,
): number | null {
  const own = ownPrice(prices, itemId, categoryId);
  if (own !== null) return own;
  const umum = ownPrice(prices, itemId, umumId);
  const percent = rulePercent(prices, itemId, categoryId);
  return umum === null || percent === null ? umum : underUmum(umum, percent);
}

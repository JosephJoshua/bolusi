// What an item sells for in a store, per price category: the one resolution the price list, Cek
// harga, the sale screen and the sale rule all use (product-scope.md, "POS: selling goods").
//
// A store's own price stands over the business's list; an option of a product falls back to the
// product's prices; a category with neither buys at Umum's price.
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
}

export function priceKey(itemId: string, categoryId: string): string {
  return `${itemId}:${categoryId}`;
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
  if (itemIds.length === 0) return { productOf, list: new Map(), store: new Map() };
  for (const row of await db
    .selectFrom('inventoryItems')
    .select(['id', 'productId'])
    .where('tenantId', '=', scope.tenantId)
    .where('id', 'in', [...itemIds])
    .where('productId', 'is not', null)
    .execute()) {
    productOf.set(row.id, row.productId!);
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
    return { productOf, list, store };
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
  return { productOf, list, store };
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

/** What a customer in `categoryId` pays for the item here: its own price, else Umum's; or null. */
export function sellPrice(
  prices: ResolvedPrices,
  itemId: string,
  categoryId: string,
  umumId: string,
): number | null {
  return ownPrice(prices, itemId, categoryId) ?? ownPrice(prices, itemId, umumId);
}

// The `sales` queries, scoped to the runtime-minted tenant and store.
//
// - `priceCategories`: the category list, Umum first. Before an owner saves one, the list is Umum
//   alone at no bon limit, named by the screen in the person's language (`name` null).
// - `customerTerms`: what each asked-for customer of this store buys at: their category (Umum when
//   none, or when theirs was taken off the list) and the bon limit in force.
// - `itemPrices`: each asked-for item's price per category in this store. A store's own price
//   stands over the business's list; an option of a product falls back to the product's prices; a
//   category with neither buys at Umum's price.
import { z } from 'zod';

import type { QueryContext, QueryPage } from '@bolusi/core';
import { zUuid } from '@bolusi/schemas';

import { SALES_PERMISSION } from './constants.js';
import type { SalesDatabase } from './schema.js';

type Qctx = QueryContext<SalesDatabase>;

export interface PriceCategoryRow {
  readonly id: string;
  /** Null only for Umum before the list was first saved: the screen names it. */
  readonly name: string | null;
  readonly isUmum: boolean;
  readonly bonLimit: number;
}

async function listCategories(qctx: Qctx): Promise<PriceCategoryRow[]> {
  const rows = await qctx.db
    .selectFrom('salesPriceCategories')
    .select(['id', 'name', 'bonLimit'])
    .where('tenantId', '=', qctx.tenantId)
    .where('archived', '=', 0)
    .orderBy('position')
    .execute();
  const listed = rows.map((row) => ({
    id: row.id,
    name: row.name,
    isUmum: row.id === qctx.tenantId,
    bonLimit: Number(row.bonLimit),
  }));
  if (listed.some((row) => row.isUmum)) return listed;
  return [{ id: qctx.tenantId, name: null, isUmum: true, bonLimit: 0 }, ...listed];
}

export const priceCategoriesInput = z.object({}).strict();

export const priceCategoriesQuery = {
  name: 'priceCategories',
  permission: SALES_PERMISSION.read,
  input: priceCategoriesInput,
  handler: async (
    _input: z.output<typeof priceCategoriesInput>,
    qctx: Qctx,
  ): Promise<QueryPage<PriceCategoryRow>> => ({
    rows: await listCategories(qctx),
    nextCursor: null,
  }),
} as const;

export interface CustomerTermsRow {
  readonly customerId: string;
  /** The category they buy at; Umum's is the business's id. */
  readonly categoryId: string;
  /** Their own bon limit, or null when their category's applies. */
  readonly ownBonLimit: number | null;
  /** The limit in force: their own, else their category's. */
  readonly bonLimit: number;
}

export const customerTermsInput = z.object({ customerIds: z.array(zUuid).max(500) }).strict();

async function customerTermsHandler(
  input: z.output<typeof customerTermsInput>,
  qctx: Qctx,
): Promise<QueryPage<CustomerTermsRow>> {
  if (input.customerIds.length === 0) return { rows: [], nextCursor: null };
  const storeId = qctx.storeId ?? '';
  const categories = new Map((await listCategories(qctx)).map((row) => [row.id, row]));
  const umum = categories.get(qctx.tenantId)!;
  // History in order: the last change per customer stands.
  const categoryOf = new Map<string, string | null>();
  for (const row of await qctx.db
    .selectFrom('salesCustomerCategories')
    .select(['customerId', 'categoryId'])
    .where('tenantId', '=', qctx.tenantId)
    .where('storeId', '=', storeId)
    .where('customerId', 'in', input.customerIds)
    .orderBy('setAt')
    .orderBy('id')
    .execute()) {
    categoryOf.set(row.customerId, row.categoryId);
  }
  const limitOf = new Map<string, number | null>();
  for (const row of await qctx.db
    .selectFrom('salesCustomerBonLimits')
    .select(['customerId', 'bonLimit'])
    .where('tenantId', '=', qctx.tenantId)
    .where('storeId', '=', storeId)
    .where('customerId', 'in', input.customerIds)
    .orderBy('setAt')
    .orderBy('id')
    .execute()) {
    limitOf.set(row.customerId, row.bonLimit === null ? null : Number(row.bonLimit));
  }
  const rows = input.customerIds.map((customerId) => {
    // A category taken off the list since puts its customers back at Umum.
    const category = categories.get(categoryOf.get(customerId) ?? '') ?? umum;
    const ownBonLimit = limitOf.get(customerId) ?? null;
    return {
      customerId,
      categoryId: category.id,
      ownBonLimit,
      bonLimit: ownBonLimit ?? category.bonLimit,
    };
  });
  return { rows, nextCursor: null };
}

export const customerTermsQuery = {
  name: 'customerTerms',
  permission: SALES_PERMISSION.read,
  input: customerTermsInput,
  handler: customerTermsHandler,
} as const;

export interface CategoryPrice {
  readonly categoryId: string;
  /** What a customer in this category pays here; null when neither it nor Umum has a price. */
  readonly price: number | null;
  /** The business's list price for this category, or null when not set. */
  readonly listPrice: number | null;
  /** This store's own price for this category, or null when it follows the list. */
  readonly storePrice: number | null;
  /** True when this category has no price of its own and buys at Umum's. */
  readonly fromUmum: boolean;
  /** For an option of a product: its own list price, apart from the product's; else null. */
  readonly optionList: number | null;
  /** For an option of a product: this store's own price for it alone; else null. */
  readonly optionStore: number | null;
  /** For an option of a product: what the product charges in this category here; else null. */
  readonly productPrice: number | null;
}

export interface ItemPricesRow {
  readonly itemId: string;
  /** Every category on the list, in its order, Umum first. */
  readonly prices: readonly CategoryPrice[];
}

export const itemPricesInput = z.object({ itemIds: z.array(zUuid).max(500) }).strict();

async function itemPricesHandler(
  input: z.output<typeof itemPricesInput>,
  qctx: Qctx,
): Promise<QueryPage<ItemPricesRow>> {
  if (input.itemIds.length === 0) return { rows: [], nextCursor: null };
  const categories = await listCategories(qctx);
  const key = (itemId: string, categoryId: string): string => `${itemId}:${categoryId}`;
  // An option of a product sells at the product's prices where it has none of its own.
  const productOf = new Map<string, string>();
  for (const row of await qctx.db
    .selectFrom('inventoryItems')
    .select(['id', 'productId'])
    .where('tenantId', '=', qctx.tenantId)
    .where('id', 'in', input.itemIds)
    .where('productId', 'is not', null)
    .execute()) {
    productOf.set(row.id, row.productId!);
  }
  const priced = [...new Set([...input.itemIds, ...productOf.values()])];
  const list = new Map<string, number>();
  for (const row of await qctx.db
    .selectFrom('salesPrices')
    .select(['itemId', 'categoryId', 'price'])
    .where('tenantId', '=', qctx.tenantId)
    .where('itemId', 'in', priced)
    .execute()) {
    list.set(key(row.itemId, row.categoryId), Number(row.price));
  }
  const store = new Map<string, number>();
  if (qctx.storeId !== null) {
    for (const row of await qctx.db
      .selectFrom('salesStorePrices')
      .select(['itemId', 'categoryId', 'price'])
      .where('tenantId', '=', qctx.tenantId)
      .where('storeId', '=', qctx.storeId)
      .where('itemId', 'in', priced)
      .execute()) {
      store.set(key(row.itemId, row.categoryId), Number(row.price));
    }
  }
  const rows = input.itemIds.map((itemId) => {
    const product = productOf.get(itemId);
    // This item's price in a map, else its product's.
    const of = (prices: Map<string, number>, categoryId: string): number | null =>
      prices.get(key(itemId, categoryId)) ??
      (product === undefined ? undefined : prices.get(key(product, categoryId))) ??
      null;
    const own = (categoryId: string): number | null =>
      of(store, categoryId) ?? of(list, categoryId);
    const umum = own(qctx.tenantId);
    const ofProduct = (categoryId: string): number | null =>
      product === undefined
        ? null
        : (store.get(key(product, categoryId)) ?? list.get(key(product, categoryId)) ?? null);
    const productUmum = ofProduct(qctx.tenantId);
    return {
      itemId,
      prices: categories.map((category) => {
        const price = own(category.id);
        return {
          categoryId: category.id,
          price: price ?? umum,
          listPrice: of(list, category.id),
          storePrice: of(store, category.id),
          fromUmum: price === null && !category.isUmum && umum !== null,
          optionList: product === undefined ? null : (list.get(key(itemId, category.id)) ?? null),
          optionStore: product === undefined ? null : (store.get(key(itemId, category.id)) ?? null),
          productPrice: ofProduct(category.id) ?? productUmum,
        };
      }),
    };
  });
  return { rows, nextCursor: null };
}

export const itemPricesQuery = {
  name: 'itemPrices',
  permission: SALES_PERMISSION.read,
  input: itemPricesInput,
  handler: itemPricesHandler,
} as const;

// The sales module in memory, for the preview and the screen harnesses: the business's price
// categories and item sell prices as a shop might set them. Commands change what the screens read; the rules that refuse
// a change are the real module's job and are tested there.
import { DomainError } from '@bolusi/core';

import { SALES_PERMISSION } from './constants.js';
import type { CategoryPrice, PriceCategoryRow } from './queries.js';

type Input = Readonly<Record<string, unknown>>;

export interface DemoSalesDeps {
  /** The business, whose id Umum carries. */
  readonly tenantId: string;
  readonly hasPermission: (id: string) => boolean;
  /** The product an item is an option of: an option sells at the product's prices. */
  readonly productOf?: ((itemId: string) => string | null) | undefined;
  readonly notify: () => void;
}

interface DraftRow {
  readonly id?: string;
  readonly name: string;
  readonly bonLimit: number;
}

export function demoSalesPort(deps: DemoSalesDeps): {
  query: (name: string, input: Input) => Promise<{ rows: readonly unknown[]; nextCursor: null }>;
  run: (name: string, input: Input) => Promise<unknown>;
} {
  let categories: PriceCategoryRow[] = [
    { id: deps.tenantId, name: 'Umum', isUmum: true, bonLimit: 0 },
    { id: 'c-reseller', name: 'Reseller', isUmum: false, bonLimit: 2_000_000 },
    { id: 'c-grosir', name: 'Grosir', isUmum: false, bonLimit: 5_000_000 },
  ];
  let minted = 0;
  // Sell prices by `item:category`: the business's list, and this store's own.
  const list = new Map<string, number>();
  const store = new Map<string, number>();
  const seeded = new Set<string>();
  const key = (itemId: string, categoryId: string): string => `${itemId}:${categoryId}`;
  /** An item first asked about gets a shop's prices: Umum, Reseller lower, Grosir following Umum. */
  const seed = (itemId: string): void => {
    if (seeded.has(itemId)) return;
    seeded.add(itemId);
    let hash = 0;
    for (const char of itemId) hash = (hash * 31 + char.charCodeAt(0)) % 997;
    const umum = 150_000 + (hash % 30) * 10_000;
    list.set(key(itemId, deps.tenantId), umum);
    list.set(key(itemId, 'c-reseller'), umum - 20_000);
    // Some items cost a little more in this store.
    if (hash % 3 === 0) store.set(key(itemId, deps.tenantId), umum + 10_000);
  };
  const pricesOf = (itemId: string): CategoryPrice[] => {
    const product = deps.productOf?.(itemId) ?? null;
    // An option's prices are its product's, seeded once for all of them.
    if (product === null) seed(itemId);
    else seed(product);
    const of = (prices: Map<string, number>, categoryId: string): number | undefined =>
      prices.get(key(itemId, categoryId)) ??
      (product === null ? undefined : prices.get(key(product, categoryId)));
    const own = (categoryId: string): number | null =>
      of(store, categoryId) ?? of(list, categoryId) ?? null;
    const umum = own(deps.tenantId);
    const ofProduct = (categoryId: string): number | null =>
      product === null
        ? null
        : (store.get(key(product, categoryId)) ?? list.get(key(product, categoryId)) ?? null);
    const productUmum = ofProduct(deps.tenantId);
    return categories.map((category) => {
      const price = own(category.id);
      return {
        categoryId: category.id,
        price: price ?? umum,
        listPrice: of(list, category.id) ?? null,
        storePrice: of(store, category.id) ?? null,
        fromUmum: price === null && !category.isUmum && umum !== null,
        optionList: product === null ? null : (list.get(key(itemId, category.id)) ?? null),
        optionStore: product === null ? null : (store.get(key(itemId, category.id)) ?? null),
        productPrice: ofProduct(category.id) ?? productUmum,
      };
    });
  };
  const setPrices = (
    into: Map<string, number>,
    permission: string,
    rows: readonly { itemId: string; categoryId: string; price: number | null }[],
  ): Promise<unknown> => {
    if (!deps.hasPermission(permission)) {
      return Promise.reject(new DomainError('PERMISSION_DENIED'));
    }
    for (const row of rows) {
      if (deps.productOf?.(row.itemId) == null) seed(row.itemId);
      if (row.price === null) into.delete(key(row.itemId, row.categoryId));
      else into.set(key(row.itemId, row.categoryId), row.price);
    }
    deps.notify();
    return Promise.resolve({});
  };
  return {
    query: (name, input) => {
      if (name === 'priceCategories')
        return Promise.resolve({ rows: categories, nextCursor: null });
      if (name === 'itemPrices') {
        const itemIds = input['itemIds'] as readonly string[];
        return Promise.resolve({
          rows: itemIds.map((itemId) => ({ itemId, prices: pricesOf(itemId) })),
          nextCursor: null,
        });
      }
      return Promise.resolve({ rows: [], nextCursor: null });
    },
    run: (name, input) => {
      type PriceRow = { categoryId: string; price: number | null };
      if (name === 'setPrices') {
        const itemId = input['itemId'] as string;
        return setPrices(
          list,
          SALES_PERMISSION.setPrices,
          (input['prices'] as readonly PriceRow[]).map((row) => ({ itemId, ...row })),
        );
      }
      if (name === 'setStorePrices') {
        return setPrices(
          store,
          SALES_PERMISSION.setStorePrices,
          input['prices'] as readonly (PriceRow & { itemId: string })[],
        );
      }
      if (name !== 'setPriceCategories') {
        return Promise.reject(new DomainError('VALIDATION_FAILED'));
      }
      if (!deps.hasPermission(SALES_PERMISSION.manageCategories)) {
        return Promise.reject(new DomainError('PERMISSION_DENIED'));
      }
      const umum = input['umum'] as DraftRow;
      const others = input['others'] as readonly DraftRow[];
      const ids = others.map((row) => row.id ?? `c-new-${String(++minted)}`);
      categories = [
        { id: deps.tenantId, name: umum.name, isUmum: true, bonLimit: umum.bonLimit },
        ...others.map((row, i) => ({
          id: ids[i]!,
          name: row.name,
          isUmum: false,
          bonLimit: row.bonLimit,
        })),
      ];
      deps.notify();
      return Promise.resolve({ categoryIds: ids });
    },
  };
}

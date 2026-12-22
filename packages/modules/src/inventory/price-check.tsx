// "Cek harga", the same on the phone and the PC: a customer asks what something costs and which
// colours are in, and the counter sees it at once. Items are found as in the stock list (a fuzzy
// search over names, codes and the phones they fit) and shown a product at a time: a product's
// options together, each with this store's stock, and every price category's price, the one the
// customer buys at marked. Each app only draws it.
import { useMemo, useRef } from 'react';

import type { QueryState } from '../screen-kit/index.js';
import { dayStart } from '../money/kas.js';
import { categoryName } from '../sales/category-settings.js';
import { SALES_PERMISSION } from '../sales/constants.js';
import type { CategoryPrice, PriceCategoryRow } from '../sales/queries.js';
import { useSalesQuery, useSalesRuntime } from '../sales/runtime.js';

import { stockedField } from './categories.js';
import { listInput, NO_FILTER } from './list-filter.js';
import type { CategoryRow, ItemRow, OptionRow } from './queries.js';
import { useInventoryQuery } from './runtime.js';

/** Items a page of Cek harga reads before more are asked for; options join their product. */
export const PRICE_CHECK_PAGE = 30;

/** One option of a product: its value of the stocked field and this store's stock. */
export interface CheckedOption {
  readonly id: string;
  readonly label: string;
  readonly onHand: number;
  /** What a customer in the marked category pays for it when that is not the product's price. */
  readonly ownPrice: number | null;
}

/** A price category with what the product sells at in it. */
export interface CheckedPrice {
  readonly categoryId: string;
  readonly name: string;
  /** Null when neither it nor Umum has a price: shown as not set, never as Rp 0. */
  readonly price: number | null;
  /** Buys at Umum's price, having none of its own. */
  readonly fromUmum: boolean;
}

/** A product with its options, or an item on its own. */
export interface CheckedProduct {
  /** The product's id, or the lone item's. */
  readonly key: string;
  readonly name: string;
  readonly code: string | null;
  readonly fits: string | null;
  /** The options, by name; null for an item that has none. */
  readonly options: readonly CheckedOption[] | null;
  /** The lone item's stock, or every option's together; null for Jasa, which keeps none. */
  readonly onHand: number | null;
  /** A supplier's Titip jual, marked on its row. */
  readonly consigned: boolean;
  /** Null until the prices are read, or for someone who may not see them. */
  readonly prices: readonly CheckedPrice[] | null;
}

export interface PriceCheck {
  readonly query: QueryState<readonly CheckedProduct[]>;
  readonly hasMore: boolean;
  /** The price categories to mark one of, Umum first; empty while unread or unseen. */
  readonly categories: readonly { readonly id: string; readonly name: string }[];
}

interface Grouped {
  readonly products: readonly Omit<CheckedProduct, 'prices'>[];
  readonly hasMore: boolean;
  /** Ids to read prices for: each product's and each option's, each lone item's. */
  readonly priced: readonly string[];
}

/** A product's name: an option's name without its value (the colour), however it was written. */
export function withoutValue(name: string, value: string): string {
  const at = name.toLowerCase().lastIndexOf(value.toLowerCase());
  if (value === '' || at < 0) return name;
  const rest = `${name.slice(0, at)} ${name.slice(at + value.length)}`.replace(/\s+/g, ' ').trim();
  return rest === '' ? name : rest;
}

/**
 * Cek harga's products for what was typed, `pages` pages of them, with `marked` the category whose
 * price stands out (Umum when null).
 */
export function usePriceCheck(
  text: string,
  pages: number,
  marked: string | null,
  /** A new number reads everything again, after a failed read. */
  retry = 0,
): PriceCheck {
  const seesPrices = useSalesRuntime().hasPermission(SALES_PERMISSION.read);

  const grouped = useInventoryQuery<Grouped>(
    async (rt) => {
      const now = rt.now?.() ?? Date.now();
      // Items as the stock list finds them; a product then gathers every option it has.
      let rows: ItemRow[] = [];
      let next: string | null = '0';
      for (let n = 0; n < pages && next !== null; n += 1) {
        const page: { readonly rows: readonly ItemRow[]; readonly nextCursor: string | null } =
          await rt.query('listItems', {
            ...listInput(NO_FILTER, text, { limit: PRICE_CHECK_PAGE, offset: Number(next) }, now),
            // Best sellers first, counted up to this morning so rows keep their place all day.
            bestSellersAt: dayStart(now),
          });
        rows = [...rows, ...page.rows];
        next = page.nextCursor;
      }
      const productIds = [
        ...new Set(rows.flatMap((row) => (row.productId === null ? [] : [row.productId]))),
      ];
      const [options, categories] = await Promise.all([
        productIds.length === 0
          ? Promise.resolve([] as readonly OptionRow[])
          : rt.query('productOptions', { productIds }).then((page) => page.rows),
        rt.query('listCategories', {}).then((page) => page.rows as readonly CategoryRow[]),
      ]);
      const fieldOf = new Map(categories.map((category) => [category.id, stockedField(category)]));
      const optionsOf = new Map<string, OptionRow[]>();
      for (const option of options) {
        if (option.archived || option.productId === null) continue;
        optionsOf.set(option.productId, [...(optionsOf.get(option.productId) ?? []), option]);
      }
      const seen = new Set<string>();
      const products: Omit<CheckedProduct, 'prices'>[] = [];
      for (const row of rows) {
        const key = row.productId ?? row.id;
        if (seen.has(key)) continue;
        seen.add(key);
        const siblings = row.productId === null ? undefined : optionsOf.get(row.productId);
        if (siblings === undefined || siblings.length === 0) {
          products.push({
            key,
            name: row.name,
            code: row.code,
            fits: row.fits,
            options: null,
            onHand: row.service ? null : row.onHand,
            consigned: row.consignedBy !== null,
          });
          continue;
        }
        const field = row.categoryId === null ? null : (fieldOf.get(row.categoryId) ?? null);
        const label = (option: OptionRow): string =>
          (field === null ? undefined : option.values[field.id]?.[0]) ?? option.name;
        const first = siblings[0]!;
        products.push({
          key,
          name: withoutValue(first.name, label(first)),
          code: null,
          fits: row.fits,
          options: siblings.map((option) => ({
            id: option.id,
            label: label(option),
            onHand: option.onHand,
            ownPrice: null,
          })),
          onHand: siblings.reduce((sum, option) => sum + option.onHand, 0),
          consigned: row.consignedBy !== null,
        });
      }
      const priced = products.flatMap((product) =>
        product.options === null
          ? [product.key]
          : [product.key, ...product.options.map((option) => option.id)],
      );
      return { products, hasMore: next !== null, priced };
    },
    `priceCheck:${text}:${String(pages)}:${String(retry)}`,
  );

  const priced = grouped.status === 'ready' ? grouped.data.priced : [];
  const pricedKey = priced.join(',');
  const prices = useSalesQuery(
    async (rt) => {
      if (!seesPrices || priced.length === 0) return null;
      const [categories, rows] = await Promise.all([
        rt.query('priceCategories', {}),
        rt.query('itemPrices', { itemIds: [...priced] }),
      ]);
      return {
        categories: categories.rows as readonly PriceCategoryRow[],
        byItem: new Map(
          rows.rows.map((row: { itemId: string; prices: readonly CategoryPrice[] }) => [
            row.itemId,
            row.prices,
          ]),
        ),
      };
    },
    `priceCheck.prices:${String(seesPrices)}:${pricedKey}`,
  );
  // The last prices read stay shown while the next page's are read, so nothing flickers.
  const lastPrices = useRef<PricesRead | null>(null);
  if (prices.status === 'ready' && prices.data !== null) lastPrices.current = prices.data;
  const read = lastPrices.current;

  const query = useMemo((): QueryState<readonly CheckedProduct[]> => {
    if (grouped.status !== 'ready') return grouped;
    const umum = read?.categories.find((category) => category.isUmum)?.id ?? null;
    const shown = marked ?? umum;
    const names = new Map(read?.categories.map((row) => [row.id, categoryName(row)]) ?? []);
    const priceIn = (id: string, categoryId: string | null): number | null =>
      read?.byItem.get(id)?.find((price) => price.categoryId === categoryId)?.price ?? null;
    return {
      status: 'ready',
      data: grouped.data.products.map((product) => {
        const lines = read?.byItem.get(product.key);
        const productPrice = priceIn(product.key, shown);
        return {
          ...product,
          options:
            product.options?.map((option) => {
              const own = priceIn(option.id, shown);
              return { ...option, ownPrice: own !== productPrice ? own : null };
            }) ?? null,
          prices:
            lines === undefined
              ? null
              : lines.map((line) => ({
                  categoryId: line.categoryId,
                  name: names.get(line.categoryId) ?? '',
                  price: line.price,
                  fromUmum: line.fromUmum,
                })),
        };
      }),
    };
  }, [grouped, read, marked]);

  return {
    query,
    hasMore: grouped.status === 'ready' && grouped.data.hasMore,
    categories: (read?.categories ?? []).map((row) => ({ id: row.id, name: categoryName(row) })),
  };
}

interface PricesRead {
  readonly categories: readonly PriceCategoryRow[];
  readonly byItem: ReadonlyMap<string, readonly CategoryPrice[]>;
}

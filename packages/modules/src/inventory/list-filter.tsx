// What the items list is narrowed to, on the phone and the PC: a stock view, a category, field
// values and tags. Each app keeps one, so it outlives a trip into an item.
import type { CategoryField } from './categories.js';
import { INVENTORY_PERMISSION, TAG_FACET } from './constants.js';
import { SALES_PERMISSION } from '../sales/constants.js';
import type { InventoryKey } from './i18n.js';
import {
  CONSIGNED_GOODS,
  NO_CATEGORY,
  OWN_GOODS,
  type ItemSort,
  type ListPartsInput,
  type PartFilter,
} from './queries.js';
import { useInventoryQuery } from './runtime.js';

export interface ListFilter {
  readonly stock: PartFilter;
  /** A category's id, `NO_CATEGORY`, or null for all. */
  readonly categoryId: string | null;
  readonly tags: readonly string[];
  /** By field id of the chosen category. */
  readonly values: Readonly<Record<string, readonly string[]>>;
  /** Whose goods ("Pemilik"): the store's own, suppliers' Titip jual, or absent for both. */
  readonly owner?: GoodsOwner | null | undefined;
  /** The phone's order; null runs by name. The PC sorts by its columns instead. */
  readonly sort?: ItemSort | null | undefined;
}

/** Whose goods a list is narrowed to. */
export type GoodsOwner = typeof OWN_GOODS | typeof CONSIGNED_GOODS;
export const GOODS_OWNERS: readonly GoodsOwner[] = [OWN_GOODS, CONSIGNED_GOODS];
export const GOODS_OWNER_KEY: Readonly<Record<GoodsOwner, InventoryKey>> = {
  own: 'inventory.filter.ownGoods',
  consigned: 'inventory.filter.consigned',
};

export const NO_FILTER: ListFilter = { stock: 'active', categoryId: null, tags: [], values: {} };

/** The orders the phone's filter step offers, by name first. */
export const PHONE_SORTS: readonly ItemSort[] = [
  'name.asc',
  'name.desc',
  'stock.asc',
  'stock.desc',
];

export const SORT_KEY: Readonly<Record<ItemSort, InventoryKey>> = {
  'name.asc': 'inventory.filterStep.sort.nameAsc',
  'name.desc': 'inventory.filterStep.sort.nameDesc',
  'stock.asc': 'inventory.filterStep.sort.stockAsc',
  'stock.desc': 'inventory.filterStep.sort.stockDesc',
};

/** How many filters the phone's filter button counts: these, the category and a changed order. */
export function phoneFilterCount(filter: ListFilter): number {
  return (
    filterCount(filter) +
    (filter.categoryId === null ? 0 : 1) +
    (filter.sort === null || filter.sort === undefined || filter.sort === 'name.asc' ? 0 : 1)
  );
}

/** How many filters are in force beyond the category, which shows on its own. */
export function filterCount(filter: ListFilter): number {
  return (
    (filter.stock === 'active' ? 0 : 1) +
    (filter.owner == null ? 0 : 1) +
    filter.tags.length +
    Object.values(filter.values).reduce((sum, values) => sum + values.length, 0)
  );
}

/** The `listItems` input for a filter and search text. */
export function listInput(
  filter: ListFilter,
  text: string,
  page: { readonly offset: number; readonly limit: number },
  now: number,
): ListPartsInput {
  return {
    text,
    filter: filter.stock,
    owner: filter.owner ?? null,
    // "Perlu dipesan" counts the last days of use back from this device's clock.
    now,
    categoryId: filter.categoryId,
    tags: [...filter.tags],
    values: Object.fromEntries(
      Object.entries(filter.values).map(([id, values]) => [id, [...values]]),
    ),
    // Only the phone picks an order here; the PC passes its column's.
    ...(filter.sort === null || filter.sort === undefined ? {} : { sort: filter.sort }),
    ...page,
  };
}

/**
 * The stock views this person may pick. Stock below zero, archived items, slow parts and those not
 * ordered again are the owners' to sort out, so only someone who manages the list sees them; items
 * with no price show to whoever sets prices.
 */
export function stockViews(hasPermission: (id: string) => boolean): readonly PartFilter[] {
  const priced: readonly PartFilter[] =
    hasPermission(SALES_PERMISSION.setPrices) || hasPermission(SALES_PERMISSION.setStorePrices)
      ? ['unpriced']
      : [];
  return hasPermission(INVENTORY_PERMISSION.manageItems)
    ? ['active', 'low', 'outOfStock', ...priced, 'slow', 'notOrdered', 'belowZero', 'archived']
    : ['active', 'low', 'outOfStock', ...priced];
}

/** The stock views opened now and then: on the PC they wait under "Lainnya". */
export const RARE_STOCK_VIEW_HINT: Readonly<Partial<Record<PartFilter, InventoryKey>>> = {
  unpriced: 'inventory.filter.hint.unpriced',
  slow: 'inventory.filter.hint.slow',
  notOrdered: 'inventory.filter.hint.notOrdered',
  belowZero: 'inventory.filter.hint.belowZero',
  archived: 'inventory.filter.hint.archived',
};
export const RARE_STOCK_VIEWS: ReadonlySet<PartFilter> = new Set(
  Object.keys(RARE_STOCK_VIEW_HINT) as readonly PartFilter[],
);

export const STOCK_VIEW_KEY: Readonly<Record<PartFilter, InventoryKey>> = {
  active: 'inventory.filter.active',
  low: 'inventory.filter.low',
  outOfStock: 'inventory.filter.outOfStock',
  belowZero: 'inventory.filter.belowZero',
  archived: 'inventory.filter.archived',
  slow: 'inventory.filter.slow',
  notOrdered: 'inventory.filter.notOrdered',
  unpriced: 'inventory.filter.unpriced',
};

/** What an empty stock view lacks, said when nothing else narrows the list. */
export const EMPTY_VIEW_KEY: Readonly<Record<PartFilter, InventoryKey>> = {
  active: 'inventory.list.emptyHint',
  low: 'inventory.list.noLow',
  belowZero: 'inventory.list.noBelowZero',
  outOfStock: 'inventory.list.noOutOfStock',
  archived: 'inventory.list.noArchived',
  slow: 'inventory.list.noSlow',
  notOrdered: 'inventory.list.noNotOrdered',
  unpriced: 'inventory.list.noUnpriced',
};

export interface FilterChoices {
  /** The chosen category's fields that items fill in, each with its values in use. */
  readonly fields: readonly { readonly field: CategoryField; readonly values: readonly string[] }[];
  readonly tags: readonly string[];
}

/**
 * What a filter can offer: the values items actually carry, most used first, so a choice never
 * finds nothing. Fields with nothing in use are left out, and so are phones, which search matches.
 */
export function useFilterChoices(filterCategoryId: string | null): FilterChoices {
  const categoryId =
    filterCategoryId === null || filterCategoryId === NO_CATEGORY ? null : filterCategoryId;
  const choices = useInventoryQuery(
    async (rt) => ({
      category:
        categoryId === null
          ? null
          : ((await rt.query('listCategories', { includeArchived: true })).rows.find(
              (row) => row.id === categoryId,
            ) ?? null),
      facets: (await rt.query('facetValues', { categoryId })).rows,
    }),
    `itemFilter:${categoryId ?? ''}`,
  );
  const loaded = choices.status === 'ready' ? choices.data : { category: null, facets: [] };
  const inUse = (facet: string): string[] =>
    loaded.facets.filter((row) => row.facet === facet).map((row) => row.value);
  return {
    fields: (loaded.category?.fields ?? [])
      .filter((field) => field.kind !== 'phones')
      .map((field) => ({ field, values: inUse(field.id) }))
      .filter(({ values }) => values.length > 0),
    tags: inUse(TAG_FACET),
  };
}

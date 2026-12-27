// An item's sell prices, the same on the phone and the PC: what each category pays in this store,
// and the two forms that change them. The main owner keeps the business's list; a store owner sets
// what this store charges apart from it. Each app only draws them.
//
// A category left empty on the list buys at Umum's price, less its rule for the item's category; a store price left empty follows the
// list again. Nothing is ever saved as Rp 0.
import { amountDigits, formatMoney } from '@bolusi/i18n';
import { useMemo, useState } from 'react';

import { useActionRunner, type ActionRunner, type QueryState } from '../screen-kit/index.js';
import { parseRupiah } from '../shared/rupiah.js';

import { categoryName } from './category-settings.js';
import { MAX_SELL_PRICE, SALES_PERMISSION } from './constants.js';
import { tsales } from './i18n.js';
import { costWarning } from './cost-warning.js';
import { underUmum } from './pricing.js';
import type { CategoryPrice, PriceCategoryRow } from './queries.js';
import { useSalesQuery, useSalesRuntime, type SalesRuntime } from './runtime.js';

export type PriceList = 'list' | 'store';

/**
 * What a price form changes: one of the item's (or its product's) two lists, or an option's own
 * price apart from its product's ("Harga khusus pilihan ini"), on the business's list or here.
 */
export type PriceEdit = PriceList | 'option' | 'storeOption';

/** Whether a form changes an option's own price, kept under the option's id. */
export const ofOption = (edit: PriceEdit): boolean => edit === 'option' || edit === 'storeOption';

/** The list a form's prices are kept on. */
const listOf = (edit: PriceEdit): PriceList =>
  edit === 'list' || edit === 'option' ? 'list' : 'store';

/** Which of the two price forms this person may open. */
export function priceEditors(runtime: Pick<SalesRuntime, 'hasPermission'>): readonly PriceList[] {
  return [
    ...(runtime.hasPermission(SALES_PERMISSION.setPrices) ? (['list'] as const) : []),
    ...(runtime.hasPermission(SALES_PERMISSION.setStorePrices) ? (['store'] as const) : []),
  ];
}

/**
 * The price forms this person may open on an item: its lists, and for an option of a product its
 * own price apart from the product's. Whoever sets the business's list sets it there; the option's
 * price in this store alone is offered to a store's owner, and to anyone who may set it once there
 * is one (`lines`), since nothing else changes it.
 */
export function priceEdits(
  runtime: Pick<SalesRuntime, 'hasPermission'>,
  option: boolean,
  lines: readonly CategoryPrice[],
): readonly PriceEdit[] {
  const lists = priceEditors(runtime);
  if (!option) return lists;
  const list = lists.includes('list');
  const here =
    lists.includes('store') && (!list || lines.some((line) => line.optionStore !== null));
  return [
    ...lists,
    ...(list ? (['option'] as const) : []),
    ...(here ? (['storeOption'] as const) : []),
  ];
}

/** The label of the action that opens a price form. */
export const PRICE_EDIT_LABEL = {
  list: 'sales.prices.editList',
  store: 'sales.prices.editStore',
  option: 'sales.prices.editOption',
  storeOption: 'sales.prices.editStoreOption',
} as const;

/** A price form's title and the line under it. */
export const PRICE_EDIT_TITLE = {
  list: { title: 'sales.prices.listTitle', lead: 'sales.prices.listLead' },
  store: { title: 'sales.prices.storeTitle', lead: 'sales.prices.storeLead' },
  option: { title: 'sales.prices.optionTitle', lead: 'sales.prices.optionLead' },
  storeOption: { title: 'sales.prices.storeOptionTitle', lead: 'sales.prices.storeOptionLead' },
} as const;

/** One category's line: its name with what it pays here. */
export interface PriceLine extends CategoryPrice {
  readonly name: string;
  readonly isUmum: boolean;
}

/** The item's prices per category, kept live; a new `retry` reads them again. */
export function useItemPrices(itemId: string, retry = 0): QueryState<readonly PriceLine[]> {
  return useSalesQuery(
    async (rt) => (await readPriceLines(rt, [itemId])).get(itemId) ?? [],
    `itemPrices:${itemId}:${String(retry)}`,
  );
}

/**
 * Whether an option pays a price of its own here: set in this store, or on the list where this
 * store has none for the whole product, which wins.
 */
const ownToOption = (line: CategoryPrice): boolean =>
  line.optionStore !== null || (line.optionList !== null && line.storePrice === null);

/**
 * The line over an option's prices: they are its product's, the same for every option, or, once it
 * has a price of its own, the rest are.
 */
export const productPricesNote = (lines: readonly CategoryPrice[]): string =>
  tsales(lines.some(ownToOption) ? 'sales.prices.forProductRest' : 'sales.prices.forProduct');

/** What a line says under its price: an option's own, a store's own, Umum's, or nothing set. */
export function priceNote(line: PriceLine): string | null {
  if (line.price === null) return null;
  if (ownToOption(line)) {
    return line.productPrice === null || line.productPrice === line.price
      ? tsales('sales.prices.optionOwn')
      : tsales('sales.prices.optionOwnOver', { amount: formatMoney(line.productPrice) });
  }
  if (line.storePrice !== null && line.listPrice !== null && line.listPrice !== line.storePrice) {
    return tsales('sales.prices.storeOverList', { list: formatMoney(line.listPrice) });
  }
  if (line.storePrice !== null) return tsales('sales.prices.storeOwn');
  if (line.listPrice === null && line.rulePercent !== null && !line.isUmum) {
    return tsales('sales.prices.fromRule', { percent: line.rulePercent });
  }
  if (line.fromUmum) return tsales('sales.prices.fromUmum');
  return null;
}

export interface PriceDraft {
  readonly categoryId: string;
  readonly name: string;
  readonly isUmum: boolean;
  /** As typed, digits only; empty: not set here. */
  readonly digits: string;
  /** What an empty field means: Umum's price, or the list's for a store price. */
  readonly emptyMeans: number | null;
  /** On the business's list: what this store charges instead, when it has its own price. */
  readonly storeNow: number | null;
  /** Why the typed amount is no price ("Rp 0", or too much): it is never saved, nor cut to fit. */
  readonly problem: string | null;
  /** The typed price is under the item's average cost: the warning, else null. */
  readonly belowCost: string | null;
}

export interface PriceForm {
  readonly runner: ActionRunner;
  readonly rows: readonly PriceDraft[];
  readonly dirty: boolean;
  readonly set: (categoryId: string, digits: string) => void;
  /** Saves what changed; `onDone` gets the notice. Nothing changed just calls `onDone(null)`. */
  readonly save: (onDone: (notice: string | null) => void) => void;
}

/** What a price field says under it: what this store charges instead, or what empty means. */
export function fieldNote(row: PriceDraft): string | null {
  if (row.problem !== null) return null;
  if (row.storeNow !== null) {
    return tsales('sales.prices.storeNow', { amount: formatMoney(row.storeNow) });
  }
  if (row.digits !== '' || row.emptyMeans === null) return null;
  return tsales('sales.prices.emptyMeans', { amount: formatMoney(row.emptyMeans) });
}

/** The most a price field lets be typed: past any price, so a barcode scanned in is seen whole. */
export const MAX_TYPED_PRICE = Number.MAX_SAFE_INTEGER;

/** Why an amount is no price; null for one that is, or none. */
export function priceProblem(digits: string): string | null {
  if (digits === '') return null;
  const amount = Number(digits);
  if (amount === 0) return tsales('sales.prices.zero');
  return amount > MAX_SELL_PRICE
    ? tsales('sales.prices.tooMuch', { max: formatMoney(MAX_SELL_PRICE) })
    : null;
}

/** A typed field's price; null while it is empty or no price. */
export const priceOf = (digits: string): number | null =>
  parseRupiah(digits, MAX_SELL_PRICE) || null;

const OWN_PRICE = {
  list: 'listPrice',
  store: 'storePrice',
  option: 'optionList',
  storeOption: 'optionStore',
} as const satisfies Record<PriceEdit, keyof PriceLine>;

/**
 * What an option pays here without a price of its own on this form's list. Unsaid (null) for one
 * priced on both lists: the store may have a price for the whole product too, which wins.
 */
function withoutOwn(edit: PriceEdit, line: PriceLine): number | null {
  if (edit !== 'storeOption') return line.productPrice;
  if (line.optionStore === null) return line.price;
  return line.optionList === null ? line.productPrice : null;
}

function startOf(edit: PriceEdit, lines: readonly PriceLine[]): Draft[] {
  return lines.map((line) => {
    const own = line[OWN_PRICE[edit]];
    return {
      categoryId: line.categoryId,
      name: line.name,
      isUmum: line.isUmum,
      digits: own === null ? '' : String(own),
      listPrice: line.listPrice,
      productPrice: withoutOwn(edit, line),
      rulePercent: line.rulePercent,
      // For an option too: this store's price for the whole product stands over its list price.
      storeNow: listOf(edit) === 'list' ? line.storePrice : null,
    };
  });
}

/** One field as kept while typing; what empty means follows Umum's field as it is now. */
interface Draft extends Omit<PriceDraft, 'emptyMeans' | 'belowCost' | 'problem'> {
  readonly listPrice: number | null;
  readonly productPrice: number | null;
  readonly rulePercent: number | null;
}

/**
 * What an empty field means with the form as typed. On the list: Umum's price less the category's
 * rule. In a store: the list's price for that category, else the same from what Umum pays here. For an option: the
 * product's price here.
 */
function withEmptyMeans(
  list: PriceList,
  rows: readonly Draft[],
  cost: number | null,
  option: boolean,
): PriceDraft[] {
  const umum = rows.find((row) => row.isUmum);
  const umumNow =
    umum === undefined
      ? null
      : (priceOf(umum.digits) ?? (list === 'store' ? umum.listPrice : null));
  // What a category pays with no price of its own, its rule taken off Umum's.
  const following = (percent: number | null): number | null =>
    umumNow === null || percent === null ? umumNow : underUmum(umumNow, percent);
  return rows.map(({ listPrice, productPrice, rulePercent, ...row }) => ({
    ...row,
    problem: priceProblem(row.digits),
    belowCost: costWarning(priceOf(row.digits), cost),
    // An option's own price left empty follows what its product charges here.
    emptyMeans: option
      ? productPrice
      : list === 'store'
        ? (listPrice ?? (row.isUmum ? null : following(rulePercent)))
        : row.isUmum
          ? null
          : following(rulePercent),
  }));
}

/**
 * One item's price list as a form holds it, with what is typed so far in place of what is saved
 * (`typed`, digits by category; a category left out keeps its saved price): the row a sheet of many
 * items reads its warnings and empty cells from.
 */
export function priceDrafts(
  edit: PriceEdit,
  lines: readonly PriceLine[],
  cost: number | null,
  typed: Readonly<Record<string, string>> = {},
): PriceDraft[] {
  const rows = startOf(edit, lines).map((row) => ({
    ...row,
    digits: typed[row.categoryId] ?? row.digits,
  }));
  return withEmptyMeans(listOf(edit), rows, cost, ofOption(edit));
}

/** Each asked item's prices with its categories' names, in the categories' order. */
export async function readPriceLines(
  rt: Pick<SalesRuntime, 'query'>,
  itemIds: readonly string[],
): Promise<ReadonlyMap<string, readonly PriceLine[]>> {
  const [categories, prices] = await Promise.all([
    rt.query('priceCategories', {}),
    rt.query('itemPrices', { itemIds: [...itemIds] }),
  ]);
  const byId = new Map(categories.rows.map((row: PriceCategoryRow) => [row.id, row] as const));
  return new Map(
    prices.rows.map((item) => [
      item.itemId,
      item.prices.map((price) => {
        const category = byId.get(price.categoryId);
        return {
          ...price,
          name: category === undefined ? '' : categoryName(category),
          isUmum: category?.isUmum ?? false,
        };
      }),
    ]),
  );
}

/** The form for one of the item's price lists, starting from what it holds now. */
export function usePriceForm(
  itemId: string,
  edit: PriceEdit,
  lines: readonly PriceLine[],
  /** The item's average cost for people who may see it, else null. */
  cost: number | null = null,
): PriceForm {
  const runtime = useSalesRuntime();
  const runner = useActionRunner();
  const list = listOf(edit);
  const start = useMemo(() => startOf(edit, lines), [edit, lines]);
  const [rows, setRows] = useState<Draft[]>(start);
  // Against what is saved now, by category: a sync while the form is open moves the baseline.
  const saved = new Map(start.map((row) => [row.categoryId, priceOf(row.digits)] as const));
  const wrong = rows.some((row) => priceProblem(row.digits) !== null);
  const changed = rows.filter((row) => priceOf(row.digits) !== (saved.get(row.categoryId) ?? null));

  const save = (onDone: (notice: string | null) => void): void => {
    // Said at its field.
    if (wrong) return;
    if (changed.length === 0) {
      onDone(null);
      return;
    }
    const prices = changed.map((row) => ({
      categoryId: row.categoryId,
      price: priceOf(row.digits),
    }));
    void runner
      .run(() =>
        list === 'list'
          ? runtime.run('setPrices', { itemId, prices })
          : runtime.run('setStorePrices', {
              prices: prices.map((price) => ({ itemId, ...price })),
            }),
      )
      .then((result) => {
        if (result !== undefined) onDone(tsales('sales.prices.saved'));
      });
  };

  return {
    runner,
    rows: withEmptyMeans(list, rows, cost, ofOption(edit)),
    dirty: wrong || changed.length > 0,
    set: (categoryId, digits) =>
      setRows((current) =>
        current.map((row) =>
          row.categoryId === categoryId ? { ...row, digits: amountDigits(digits) } : row,
        ),
      ),
    save,
  };
}

// What importing an Olsera product list would do, worked out before anything is saved, so the owner
// sees it first (agreed 2026-12-09): which products are new to Barang, which Barang already has, and
// what stock, cost and price each brings to this store. Pure: the preview, the save and the tests
// all read it.
//
// - A product matches an item by its barcode, else by its name (a variant: the name with the
//   variant, or the product's option of that variant). A match is never added twice, so the import
//   runs again safely. A barcode that several rows of the file carry tells none of them apart, so
//   those match by name only.
// - An active item is matched before an archived one; a row only an archived one matches waits.
// - A match this store never stocked takes the file's stock here (a second store's Olsera list
//   fills that store); one this store already stocked is left alone, so stock counted in Bolusi
//   is never overwritten.
// - Minus stock lands as 0, and a price or cost of 0 means none.
// - Variants become a product's options when the chosen category stocks options; else each
//   variant is an item of its own, named with the variant.
import { normalizeText } from '@bolusi/core';

import { MAX_CATEGORY_NAME, MAX_FIELD_VALUE, stockedField, valueKey } from './categories.js';
import { MAX_COUNTED_QTY, MAX_UNIT_COST } from './constants.js';
import type { OlseraProduct, OlseraVariant } from './olsera.js';
import { MAX_BARCODE, MAX_PART_CODE, MAX_PART_NAME } from './operations.js';
import type { CategoryRow } from './queries.js';

/** What Barang already holds that a product could match. */
export interface ImportMatchItem {
  readonly id: string;
  readonly name: string;
  readonly barcode: string | null;
  readonly productId: string | null;
  readonly categoryId: string | null;
  /** For an option of a product: its value in the category's stocked field. */
  readonly optionLabel: string | null;
  /** True once this store has any stock movement for it. */
  readonly stockedHere: boolean;
  /** Taken off the list: a row that matches it waits until it is made active again. */
  readonly archived: boolean;
}

/** This store's prices for a matched item, from the sales list (Umum). */
export interface MatchPrice {
  /** What it sells at in Umum here, store price first; null when it has none. */
  readonly price: number | null;
  /** True when the business's list has an Umum price for it (or its product). */
  readonly listed: boolean;
}

/** Where an Olsera category's products go. */
export type CategoryChoice =
  | { readonly kind: 'existing'; readonly categoryId: string }
  | { readonly kind: 'new'; readonly name: string }
  | { readonly kind: 'none' };

export type ImportNote =
  /** Olsera showed less than zero: it lands as 0, to be counted. */
  | 'minusStock'
  /** No sell price in the file (or 0). */
  | 'noPrice'
  /** A name, code or barcode longer than Barang keeps, cut to fit. */
  | 'cut'
  /** The category keeps no options, so each variant is its own item. */
  | 'variantsApart'
  /** Another row earlier in the file has the same name or barcode, or is the same item of Barang. */
  | 'twice'
  /** Barang has it archived: made active there first, then imported again. */
  | 'archived';

export interface PlanUnit {
  /** The variant's name, or null for a product without variants. */
  readonly label: string | null;
  /** The item it matched, or null for a new one. */
  readonly itemId: string | null;
  /**
   * add: a new item. here: a match this store never stocked takes its stock and price here.
   * skip: Barang already has it here, or it brings nothing.
   */
  readonly action: 'add' | 'here' | 'skip';
  readonly name: string;
  readonly code: string | null;
  readonly barcode: string | null;
  /** Pieces counted into this store. */
  readonly counted: number;
  /** What each cost to buy, set beside the count; null for none. */
  readonly unitCost: number | null;
  /** Umum price to put on the business's list; null to leave it. */
  readonly listPrice: number | null;
  /** This store's own Umum price; null to follow the list. */
  readonly storePrice: number | null;
  readonly notes: readonly ImportNote[];
  /** The file's row, to find it in Excel. */
  readonly row: number;
}

export interface PlanLine {
  readonly key: string;
  readonly name: string;
  /** The Olsera category it came from. */
  readonly source: string | null;
  /** The Barang category it lands in (a choice's key: an id, or `new:<name>`), or null. */
  readonly target: string | null;
  /** True when its variants become options of one product. */
  readonly asOptions: boolean;
  /** The product new options join, when Barang already has some of its options. */
  readonly joinProductId: string | null;
  /** The Umum price a new product's options share, put on the product; null for none. */
  readonly productPrice: number | null;
  readonly units: readonly PlanUnit[];
}

export interface SourceCategory {
  /** The Olsera name, or null for products without one. */
  readonly name: string | null;
  readonly products: number;
  readonly withVariants: number;
  readonly choice: CategoryChoice;
}

export interface ImportPlan {
  readonly lines: readonly PlanLine[];
  readonly categories: readonly SourceCategory[];
  readonly counts: {
    readonly add: number;
    readonly here: number;
    readonly skip: number;
    /** Units with a note to look at. */
    readonly noted: number;
  };
}

/** What may be written: the importer's permissions shape the plan, never only the screen. */
export interface PlanAbilities {
  readonly count: boolean;
  readonly cost: boolean;
  readonly listPrices: boolean;
  readonly storePrices: boolean;
}

export const NEW_CATEGORY_FIELD_ID = 'varian';
export const NEW_CATEGORY_FIELD_LABEL = 'Varian';

const SOURCE_NONE = '\u0000none';
export const sourceKey = (name: string | null): string =>
  name === null ? SOURCE_NONE : normalizeText(name);

/** A choice's key in `PlanLine.target`, so new categories are told apart before they exist. */
export const choiceKey = (choice: CategoryChoice): string | null =>
  choice.kind === 'existing'
    ? choice.categoryId
    : choice.kind === 'new'
      ? `new:${valueKey(choice.name)}`
      : null;

/** The category Barang suggests for an Olsera one: the same name, else a new one by that name. */
export function suggestChoice(
  name: string | null,
  categories: readonly CategoryRow[],
): CategoryChoice {
  if (name === null) return { kind: 'none' };
  const same = categories.find((c) => !c.archived && valueKey(c.name) === valueKey(name));
  if (same !== undefined) return { kind: 'existing', categoryId: same.id };
  return { kind: 'new', name: name.slice(0, MAX_CATEGORY_NAME).trim() };
}

/** The Olsera categories in the file, each with the suggested (or the owner's) choice. */
export function sourceCategories(
  products: readonly OlseraProduct[],
  categories: readonly CategoryRow[],
  chosen: ReadonlyMap<string, CategoryChoice>,
): SourceCategory[] {
  const by = new Map<string, { name: string | null; products: number; withVariants: number }>();
  for (const product of products) {
    const key = sourceKey(product.category);
    const entry = by.get(key) ?? { name: product.category, products: 0, withVariants: 0 };
    entry.products += 1;
    if (product.variants.some((v) => v.label !== null)) entry.withVariants += 1;
    by.set(key, entry);
  }
  return [...by.entries()]
    .map(([key, entry]) => ({
      ...entry,
      choice: chosen.get(key) ?? suggestChoice(entry.name, categories),
    }))
    .sort((a, b) => b.products - a.products);
}

const cut = (text: string | null, max: number): { value: string | null; cut: boolean } =>
  text === null || text.length <= max
    ? { value: text, cut: false }
    : { value: text.slice(0, max).trimEnd(), cut: true };

const barcodeKey = (barcode: string): string => barcode.trim().toLowerCase();

const clampCost = (cost: number | null): number | null =>
  cost === null ? null : Math.min(cost, MAX_UNIT_COST);

/** The price most of a product's variants carry, which the product keeps; ties go to the first. */
function commonPrice(variants: readonly OlseraVariant[]): number | null {
  const tally = new Map<number, number>();
  for (const v of variants) if (v.price !== null) tally.set(v.price, (tally.get(v.price) ?? 0) + 1);
  let best: number | null = null;
  let most = 0;
  for (const [price, n] of tally) {
    if (n > most) {
      best = price;
      most = n;
    }
  }
  return best;
}

export interface PlanInput {
  readonly products: readonly OlseraProduct[];
  readonly items: readonly ImportMatchItem[];
  readonly categories: readonly CategoryRow[];
  readonly chosen: ReadonlyMap<string, CategoryChoice>;
  /** Umum prices of matched items here, by item id. */
  readonly prices: ReadonlyMap<string, MatchPrice>;
  readonly abilities: PlanAbilities;
}

/** Item ids `planImport` may match, so their prices can be read before the plan is made. */
export function matchedItemIds(
  products: readonly OlseraProduct[],
  items: readonly ImportMatchItem[],
): string[] {
  const index = matchIndex(items, products);
  const ids = new Set<string>();
  for (const product of products) {
    for (const variant of product.variants) {
      const item = index.find(product.name, variant);
      if (item !== null) ids.add(item.id);
    }
  }
  return [...ids];
}

function matchIndex(all: readonly ImportMatchItem[], products: readonly OlseraProduct[]) {
  const items = [...all].sort((a, b) => Number(a.archived) - Number(b.archived));
  const rowsWith = new Map<string, number>();
  for (const { barcode } of products.flatMap((product) => product.variants)) {
    if (barcode === null) continue;
    rowsWith.set(barcodeKey(barcode), (rowsWith.get(barcodeKey(barcode)) ?? 0) + 1);
  }
  const nameKey = (name: string): string => valueKey(cut(name, MAX_PART_NAME).value ?? '');
  const byBarcode = new Map<string, ImportMatchItem>();
  const byName = new Map<string, ImportMatchItem>();
  const byOption = new Map<string, ImportMatchItem>();
  const productNames = new Map<string, string>();
  for (const item of items) {
    if (item.barcode !== null && !byBarcode.has(barcodeKey(item.barcode))) {
      byBarcode.set(barcodeKey(item.barcode), item);
    }
    if (!byName.has(valueKey(item.name))) byName.set(valueKey(item.name), item);
  }
  // A product is known by its options' shared name start: the name of any option without its label.
  for (const item of items) {
    if (item.productId === null || item.optionLabel === null) continue;
    const label = valueKey(item.optionLabel);
    const name = valueKey(item.name);
    const base = name.endsWith(` ${label}`) ? name.slice(0, -label.length - 1) : name;
    if (!productNames.has(base)) productNames.set(base, item.productId);
    const option = `${item.productId}\u0000${label}`;
    if (!byOption.has(option)) byOption.set(option, item);
  }
  return {
    find(name: string, variant: OlseraVariant): ImportMatchItem | null {
      if (variant.barcode !== null && rowsWith.get(barcodeKey(variant.barcode)) === 1) {
        const hit = byBarcode.get(barcodeKey(variant.barcode));
        if (hit !== undefined) return hit;
      }
      if (variant.label === null) return byName.get(nameKey(name)) ?? null;
      const productId = productNames.get(valueKey(name));
      if (productId !== undefined) {
        const option = byOption.get(`${productId}\u0000${valueKey(variant.label)}`);
        if (option !== undefined) return option;
      }
      return byName.get(nameKey(`${name} ${variant.label}`)) ?? null;
    },
    productOf(name: string): string | null {
      return productNames.get(valueKey(name)) ?? null;
    },
  };
}

export function planImport(input: PlanInput): ImportPlan {
  const { products, items, categories, chosen, prices, abilities } = input;
  const index = matchIndex(items, products);
  const byId = new Map(categories.map((c) => [c.id, c]));
  const sources = sourceCategories(products, categories, chosen);
  const choiceOf = new Map(sources.map((s) => [sourceKey(s.name), s.choice]));
  const seenNames = new Set<string>();
  const seenBarcodes = new Set<string>();
  const seenItems = new Set<string>();
  const lines: PlanLine[] = [];
  let add = 0;
  let here = 0;
  let skip = 0;
  let noted = 0;

  products.forEach((product, at) => {
    const choice = choiceOf.get(sourceKey(product.category)) ?? { kind: 'none' as const };
    const category = choice.kind === 'existing' ? (byId.get(choice.categoryId) ?? null) : null;
    const hasVariants = product.variants.some((v) => v.label !== null);
    // A new category is made with a stocked Varian field when its products have variants.
    const stocks =
      choice.kind === 'new' ? true : category !== null && stockedField(category) !== null;
    const asOptions = hasVariants && stocks;
    const joinProductId = asOptions ? index.productOf(product.name) : null;
    const productPrice =
      asOptions && joinProductId === null && abilities.listPrices
        ? commonPrice(product.variants)
        : null;

    const units = product.variants.map((variant): PlanUnit => {
      const notes: ImportNote[] = [];
      // An option is named with its variant too, as a category's format names one ("… Hitam").
      const fullName = variant.label === null ? product.name : `${product.name} ${variant.label}`;
      const name = cut(fullName, MAX_PART_NAME);
      const code = cut(variant.sku, MAX_PART_CODE);
      const barcode = cut(variant.barcode, MAX_BARCODE);
      const label = cut(variant.label, MAX_FIELD_VALUE);
      if (name.cut || code.cut || barcode.cut || label.cut) notes.push('cut');
      if (variant.label !== null && !asOptions) notes.push('variantsApart');
      if (variant.qty < 0) notes.push('minusStock');
      if (variant.price === null) notes.push('noPrice');
      const counted = abilities.count ? Math.min(Math.max(variant.qty, 0), MAX_COUNTED_QTY) : 0;
      const unitCost = abilities.cost && counted > 0 ? clampCost(variant.cost) : null;
      const match = index.find(product.name, variant);
      const base = {
        label: label.value,
        name: name.value ?? '',
        code: code.value,
        barcode: barcode.value,
        row: variant.row,
      };

      if (match !== null) {
        // Two rows of one item: the first brings its stock and price, never the second over it.
        const twice = seenItems.has(match.id);
        seenItems.add(match.id);
        if (twice) notes.push('twice');
        else if (match.archived) notes.push('archived');
        if (match.stockedHere || twice || match.archived) {
          return {
            ...base,
            itemId: match.id,
            action: 'skip',
            counted: 0,
            unitCost: null,
            listPrice: null,
            storePrice: null,
            notes,
          };
        }
        const known = prices.get(match.id) ?? { price: null, listed: false };
        const price = variant.price;
        const listPrice = price !== null && !known.listed && abilities.listPrices ? price : null;
        const storePrice =
          price !== null &&
          listPrice === null &&
          // Whoever may not set the business's list prices the item in this store.
          known.price !== price &&
          abilities.storePrices
            ? price
            : null;
        const brings = counted > 0 || listPrice !== null || storePrice !== null;
        return {
          ...base,
          itemId: match.id,
          action: brings ? 'here' : 'skip',
          counted: brings ? counted : 0,
          unitCost: brings ? unitCost : null,
          listPrice,
          storePrice,
          notes,
        };
      }

      // The same product twice in one file lands once.
      const nameKey = valueKey(base.name);
      const codeKey = barcode.value === null ? null : barcodeKey(barcode.value);
      // Variants of a product often carry one factory barcode; their names tell them apart.
      const sameCode = variant.label === null && codeKey !== null && seenBarcodes.has(codeKey);
      if (seenNames.has(nameKey) || sameCode) {
        notes.push('twice');
        return {
          ...base,
          itemId: null,
          action: 'skip',
          counted: 0,
          unitCost: null,
          listPrice: null,
          storePrice: null,
          notes,
        };
      }
      seenNames.add(nameKey);
      if (codeKey !== null) seenBarcodes.add(codeKey);
      // An option whose price is the product's leaves the price to the product.
      const own = productPrice !== null && variant.price === productPrice ? null : variant.price;
      return {
        ...base,
        itemId: null,
        action: 'add',
        counted,
        unitCost,
        listPrice: abilities.listPrices ? own : null,
        // Without a right to the business's list, the price is this store's.
        storePrice: !abilities.listPrices && abilities.storePrices ? own : null,
        notes,
      };
    });

    for (const unit of units) {
      if (unit.action === 'add') add += 1;
      else if (unit.action === 'here') here += 1;
      else skip += 1;
      if (unit.notes.length > 0) noted += 1;
    }
    lines.push({
      key: `p${String(at)}`,
      name: product.name,
      source: product.category,
      target: choiceKey(choice),
      asOptions,
      joinProductId,
      productPrice: units.some((unit) => unit.action === 'add') ? productPrice : null,
      units,
    });
  });

  return { lines, categories: sources, counts: { add, here, skip, noted } };
}

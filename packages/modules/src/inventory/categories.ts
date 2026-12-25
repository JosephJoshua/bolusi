// Categories and how their items are named (owner decision, 2026-10-28).
//
// A category lists the fields its items fill in (LCD: the phones it fits, Kualitas, Tambahan) and a
// name format built from them, so a thousand LCDs entered by five people are still named one way:
// `LCD {HP} {Kualitas} {Tambahan}` names one `LCD Samsung Galaxy A14/A14 5G Original + frame`.
// Someone can still type a name for an odd item; the format then leaves it alone.
//
// Pure: used by the commands, the form's live preview and the browser preview alike.
import { z } from 'zod';

import { normalizeText } from '@bolusi/core';

import {
  FIELD_KINDS,
  MAX_CATEGORY_FIELDS,
  MAX_FIELD_OPTIONS,
  type FieldKind,
} from './constants.js';

export const MAX_CATEGORY_NAME = 60;
export const MAX_FIELD_LABEL = 30;
export const MAX_FIELD_VALUE = 60;
export const MAX_NAME_FORMAT = 200;
/** Field ids are minted by the editor (a new id per field), never typed. */
const MAX_FIELD_ID = 40;

export interface CategoryField {
  /** Stable across label edits, so items keep their values when a field is renamed. */
  readonly id: string;
  readonly label: string;
  readonly kind: FieldKind;
  /** The choices a `one` or `many` field offers first. Values typed on an item are kept too. */
  readonly options: readonly string[];
  /**
   * A `one` field whose values are options of one product, each with its own stock ("Stok per
   * pilihan": a softcase's colours). At most one per category. Absent on fields saved before it.
   */
  readonly stocked?: boolean | undefined;
}

export interface CategoryShape {
  readonly name: string;
  readonly fields: readonly CategoryField[];
  readonly nameFormat: string;
}

/** What an item holds in each field, by field id. One-value fields hold a list of one. */
export type FieldValues = Readonly<Record<string, readonly string[]>>;

export interface PhoneFit {
  readonly brand: string;
  readonly model: string;
}

/** Same spelling for matching: `+ Frame` and `+ frame` are one value. */
export const valueKey = (value: string): string => normalizeText(value);

const zValue = z.string().trim().min(1).max(MAX_FIELD_VALUE);

/** A field as categories were saved before stocked options (schemaVersion 1 ops). */
export const zCategoryFieldV1 = z
  .object({
    id: z
      .string()
      .min(1)
      .max(MAX_FIELD_ID)
      .regex(/^[A-Za-z0-9_-]+$/),
    label: z
      .string()
      .trim()
      .min(1)
      .max(MAX_FIELD_LABEL)
      .regex(/^[^{}]+$/),
    kind: z.enum(FIELD_KINDS),
    options: z.array(zValue).max(MAX_FIELD_OPTIONS),
  })
  .strict();

export const zCategoryField = zCategoryFieldV1.extend({ stocked: z.boolean().optional() }).strict();

export const zFieldValues = z.record(
  z.string().min(1).max(MAX_FIELD_ID),
  z.array(zValue).max(MAX_FIELD_OPTIONS),
);

/** `{Kualitas}` → `kualitas`: how a token names a field, whatever its case or spacing. */
const labelKey = (label: string): string => normalizeText(label);

const TOKEN = /\{([^{}]*)\}/g;

/** The labels a name format names, in order. */
export function formatTokens(format: string): string[] {
  return [...format.matchAll(TOKEN)].map((match) => match[1]!.trim());
}

/**
 * Why a category can't be saved as given, or null: labels must be told apart, one field at most
 * holds phones, a field's choices are listed once, and the name format only names its fields.
 */
export function categoryProblem(category: CategoryShape): string | null {
  const labels = new Set<string>();
  for (const field of category.fields) {
    const key = labelKey(field.label);
    if (key === '' || labels.has(key)) return `field label ${field.label} twice`;
    labels.add(key);
    const options = new Set(field.options.map(valueKey));
    if (options.size !== field.options.length) return `a choice of ${field.label} twice`;
  }
  if (new Set(category.fields.map((field) => field.id)).size !== category.fields.length) {
    return 'a field id twice';
  }
  if (category.fields.filter((field) => field.kind === 'phones').length > 1) {
    return 'more than one phones field';
  }
  const stocked = category.fields.filter((field) => field.stocked === true);
  if (stocked.length > 1) return 'more than one stocked field';
  if (stocked.some((field) => field.kind !== 'one')) return 'a stocked field holds one value';
  for (const token of formatTokens(category.nameFormat)) {
    if (!labels.has(labelKey(token))) return `no field ${token}`;
  }
  return null;
}

const categoryShape = {
  name: z.string().trim().min(1).max(MAX_CATEGORY_NAME),
  nameFormat: z.string().trim().min(1).max(MAX_NAME_FORMAT),
};

export const zCategoryShapeV1 = z
  .object({ ...categoryShape, fields: z.array(zCategoryFieldV1).max(MAX_CATEGORY_FIELDS) })
  .strict();

export const zCategoryShape = z
  .object({ ...categoryShape, fields: z.array(zCategoryField).max(MAX_CATEGORY_FIELDS) })
  .strict();

/** The category's stocked field, whose values are a product's options, if it has one. */
export function stockedField(category: Pick<CategoryShape, 'fields'>): CategoryField | null {
  return category.fields.find((field) => field.stocked === true) ?? null;
}

/** A new category's format: its name, then every field in order. */
export function defaultNameFormat(name: string, fields: readonly CategoryField[]): string {
  return [name.trim(), ...fields.map((field) => `{${field.label}}`)].join(' ').trim();
}

/** A field relabelled in the editor keeps its place in the format. */
export function renameToken(format: string, from: string, to: string): string {
  return format.replace(TOKEN, (whole, label: string) =>
    labelKey(label) === labelKey(from) ? `{${to}}` : whole,
  );
}

/** A field removed in the editor leaves the format too. */
export function dropToken(format: string, label: string): string {
  return format
    .replace(TOKEN, (whole, token: string) => (labelKey(token) === labelKey(label) ? '' : whole))
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * The phones as a name says them: the brand once, and each further model of that brand without the
 * words it shares with the first (`Samsung Galaxy A14/A14 5G`, `Xiaomi Redmi Note 10/10S`).
 */
export function phonesForName(fits: readonly PhoneFit[]): string {
  const groups: { brand: string; models: string[] }[] = [];
  for (const fit of fits) {
    const last = groups.at(-1);
    if (last !== undefined && valueKey(last.brand) === valueKey(fit.brand)) {
      last.models.push(fit.model);
    } else {
      groups.push({ brand: fit.brand, models: [fit.model] });
    }
  }
  return groups
    .map(({ brand, models }) => {
      const first = models[0]!.split(/\s+/);
      const rest = models.slice(1).map((model) => {
        const words = model.split(/\s+/);
        let shared = 0;
        // Never the first model's last word: that is what tells the models apart.
        while (
          shared < first.length - 1 &&
          shared < words.length - 1 &&
          valueKey(words[shared]!) === valueKey(first[shared]!)
        ) {
          shared += 1;
        }
        return words.slice(shared).join(' ');
      });
      return [`${brand} ${models[0]!}`.trim(), ...rest].join('/');
    })
    .join('/');
}

/** What a token leaves when its field is empty: taken out with the separator that led to it. */
const EMPTY = '\u0000';
const SEPARATOR = '[-–—/|,+]';
const EMPTY_AFTER_SEPARATOR = new RegExp(`\\s*${SEPARATOR}\\s*${EMPTY}`, 'gu');
const EMPTY_AT_START = new RegExp(`^(?:\\s*${EMPTY}\\s*(?:${SEPARATOR}\\s)?)+`, 'u');
const EMPTY_IN_BRACKETS = new RegExp(`\\(\\s*${EMPTY}\\s*\\)`, 'gu');

/**
 * An item's name by its category's format: each `{Label}` replaced by what that field holds. An
 * empty field takes its separator along, so `{HP} - {Warna}` without a colour ends at the phone.
 */
export function formatItemName(
  category: Pick<CategoryShape, 'fields' | 'nameFormat'>,
  values: FieldValues,
  fits: readonly PhoneFit[],
): string {
  const byLabel = new Map(category.fields.map((field) => [labelKey(field.label), field]));
  return category.nameFormat
    .replace(TOKEN, (_, label: string) => {
      const field = byLabel.get(labelKey(label));
      if (field === undefined) return EMPTY;
      const said =
        field.kind === 'phones' ? phonesForName(fits) : (values[field.id] ?? []).join(' ');
      return said === '' ? EMPTY : said;
    })
    .replace(EMPTY_IN_BRACKETS, '')
    .replace(EMPTY_AT_START, '')
    .replace(EMPTY_AFTER_SEPARATOR, '')
    .replaceAll(EMPTY, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Whether the format tells this item from the category's others: one of the fields it names holds
 * something. A format of words alone ("Charger") would name every item the same.
 */
export function formatNamesItem(
  category: Pick<CategoryShape, 'fields' | 'nameFormat'>,
  values: FieldValues,
  fits: readonly PhoneFit[],
): boolean {
  const named = new Set(formatTokens(category.nameFormat).map(labelKey));
  return category.fields.some(
    (field) =>
      named.has(labelKey(field.label)) &&
      (field.kind === 'phones' ? fits.length > 0 : (values[field.id] ?? []).length > 0),
  );
}

/**
 * Whether the format can name a product apart from its options: it names a field other than the
 * stocked one. Without one ("Aksesoris {Varian}") the product's name is typed.
 */
export function formatNamesProducts(
  category: Pick<CategoryShape, 'fields' | 'nameFormat'>,
): boolean {
  const named = new Set(formatTokens(category.nameFormat).map(labelKey));
  return category.fields.some(
    (field) => field.stocked !== true && named.has(labelKey(field.label)),
  );
}

const LETTER_OR_DIGIT = /[\p{L}\p{N}]/u;

/** Where `value` last stands in `name` as words of its own ("Red" is not in "Redmi"), or -1. */
function lastWordAt(name: string, value: string): number {
  if (value === '') return -1;
  const joins = (a: string | undefined, b: string | undefined): boolean =>
    a !== undefined && b !== undefined && LETTER_OR_DIGIT.test(a) && LETTER_OR_DIGIT.test(b);
  for (let at = name.lastIndexOf(value); at >= 0; at = name.lastIndexOf(value, at - 1)) {
    const end = at + value.length;
    if (!joins(name[at - 1], value[0]) && !joins(value[value.length - 1], name[end])) return at;
    if (at === 0) break;
  }
  return -1;
}

/** A product's name: an option's name without its value (the colour), however it was written. */
export function withoutValue(name: string, value: string): string {
  const at = lastWordAt(name.toLowerCase(), value.toLowerCase());
  if (at < 0) return name;
  const rest = `${name.slice(0, at)} ${name.slice(at + value.length)}`.replace(/\s+/g, ' ').trim();
  return rest === '' ? name : rest;
}

/** An option's name from its product's typed name: the value goes after it, once. */
export function optionName(product: string, value: string): string {
  return valueKey(withoutValue(product, value)) === valueKey(product)
    ? `${product} ${value}`.trim()
    : product;
}

/** An item as a product groups it: its name without its option's value; null when it has none. */
export function optionBase(
  category: Pick<CategoryShape, 'fields' | 'nameFormat'>,
  item: { readonly name: string; readonly nameAuto: boolean; readonly values: FieldValues },
  fits: readonly PhoneFit[],
): string | null {
  const field = stockedField(category);
  const value = field === null ? undefined : item.values[field.id]?.[0];
  if (field === null || value === undefined) return null;
  const rest = Object.fromEntries(Object.entries(item.values).filter(([id]) => id !== field.id));
  return valueKey(
    item.nameAuto ? formatItemName(category, rest, fits) : withoutValue(item.name, value),
  );
}

/** An item as `productJoiner` reads it. */
interface OptionItem {
  readonly name: string;
  readonly nameAuto: boolean;
  readonly values: FieldValues;
}

/**
 * Which product each item added to a category belongs to: the one whose options share its name
 * (`optionBase`) and every other value, also one the name leaves out (Ori and KW), or a new one.
 * Null for an item that is no option, and for one whose value that product already has.
 */
export function productJoiner(
  category: Pick<CategoryShape, 'fields' | 'nameFormat'>,
  listed: readonly (OptionItem & {
    readonly models: readonly PhoneFit[];
    readonly archived: boolean;
    readonly productId: string | null;
  })[],
  newId: () => string,
): (item: OptionItem, fits: readonly PhoneFit[]) => string | null {
  const field = stockedField(category);
  /** By the name its options share. */
  const products = new Map<string, string>();
  /** The values each product has, by its id, also of an option named otherwise since. */
  const taken = new Map<string, Set<string>>();
  const valueOf = (item: OptionItem): string => valueKey(item.values[field?.id ?? '']?.[0] ?? '');
  /** The name options share, with every other value they must have alike (Ori or KW). */
  const productKey = (item: OptionItem, base: string): string =>
    JSON.stringify([
      base,
      ...category.fields
        .filter((one) => one.id !== field?.id && one.kind !== 'phones')
        .map((one) => (item.values[one.id] ?? []).map(valueKey).filter(Boolean).sort()),
    ]);
  for (const item of listed) {
    if (item.archived || item.productId === null) continue;
    const values = taken.get(item.productId) ?? new Set<string>();
    taken.set(item.productId, values.add(valueOf(item)));
    const base = optionBase(category, item, item.models);
    if (base !== null && base !== '') products.set(productKey(item, base), item.productId);
  }
  return (item, fits) => {
    const base = optionBase(category, item, fits);
    if (base === null || base === '') return null;
    const key = productKey(item, base);
    const productId = products.get(key) ?? newId();
    products.set(key, productId);
    const values = taken.get(productId) ?? new Set<string>();
    if (values.has(valueOf(item))) return null;
    taken.set(productId, values.add(valueOf(item)));
    return productId;
  };
}

/** Only the fields the category has, each once, blanks dropped; a one-value field keeps one. */
export function cleanValues(fields: readonly CategoryField[], values: FieldValues): FieldValues {
  const clean: Record<string, readonly string[]> = {};
  for (const field of fields) {
    if (field.kind === 'phones') continue;
    const seen = new Set<string>();
    const kept = (values[field.id] ?? [])
      .map((value) => value.trim())
      .filter((value) => {
        const key = valueKey(value);
        if (value === '' || seen.has(key)) return false;
        seen.add(key);
        return true;
      });
    const limited = field.kind === 'many' ? kept : kept.slice(0, 1);
    if (limited.length > 0) clean[field.id] = limited;
  }
  return clean;
}

/** Tags, each once whatever its case, blanks dropped. */
export function cleanTags(tags: readonly string[]): string[] {
  const seen = new Set<string>();
  return tags
    .map((tag) => tag.trim())
    .filter((tag) => {
      const key = valueKey(tag);
      if (key === '' || seen.has(key)) return false;
      seen.add(key);
      return true;
    });
}

export function parseFields(json: string): CategoryField[] {
  return JSON.parse(json) as CategoryField[];
}

export function parseValues(json: string): FieldValues {
  return JSON.parse(json) as FieldValues;
}

/** Whether a category's new fields drop the one stocked per value, or stock another in its place. */
export function losesStockedField(
  was: readonly CategoryField[],
  fields: readonly CategoryField[],
): boolean {
  const field = stockedField({ fields: was });
  return field !== null && stockedField({ fields })?.id !== field.id;
}

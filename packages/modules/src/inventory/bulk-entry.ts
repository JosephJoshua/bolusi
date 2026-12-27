// Entering a shelf of items in one sitting on the PC (owner decision, 2026-10-28): a sheet with one
// column per field of the chosen category, then the name, codes, labels and the stock on the shelf,
// filled by typing or by pasting from Excel. Each row reads into what `addItems` takes, with the
// name built by the category's format when the Nama cell is left empty, values spelled as the
// category already spells them, and the phones matched to the phone catalog. This file is the pure
// reading of a row; `useBulkEntry` keeps the sheet and saves it.
import { formatMoney } from '@bolusi/i18n';

import {
  MAX_FIELD_VALUE,
  formatItemName,
  formatNamesItem,
  optionName,
  stockedField,
  valueKey,
  type CategoryField,
} from './categories.js';
import {
  MAX_COUNTED_QTY,
  MAX_FIELD_OPTIONS,
  MAX_ITEM_TAGS,
  MAX_PART_FITS,
  MAX_UNIT_COST,
  TAG_FACET,
} from './constants.js';
import { MAX_SELL_PRICE } from '../sales/constants.js';
import { costWarning } from '../sales/cost-warning.js';
import { ti } from './i18n.js';
import { MAX_BARCODE, MAX_PART_CODE, MAX_PART_NAME } from './operations.js';
import type { CategoryRow, ItemFitRow } from './queries.js';

export type BulkColumnKind =
  'field' | 'fits' | 'name' | 'code' | 'barcode' | 'tags' | 'stock' | 'cost' | 'price';

export interface BulkColumn {
  readonly id: string;
  readonly kind: BulkColumnKind;
  readonly label: string;
  /** Other headings a pasted sheet may use for it. */
  readonly aliases: readonly string[];
  /** For a field's column: the field. */
  readonly field?: CategoryField | undefined;
  /** For a price's column: the price category, and whether it is Umum's. */
  readonly priceCategory?: BulkPriceCategory | undefined;
}

export interface BulkPriceCategory {
  readonly id: string;
  readonly name: string;
  readonly isUmum: boolean;
}

/** What this person may fill in beside the item itself. */
export interface BulkRights {
  readonly count: boolean;
  /** "Harga beli", the Modal awal of the stock on the shelf. */
  readonly cost: boolean;
  /** One price column each; empty for whoever sets no prices. */
  readonly priceCategories: readonly BulkPriceCategory[];
}

export const fieldColumnId = (field: CategoryField): string => `field.${field.id}`;

/**
 * The sheet's columns: the category's fields in its order (its phones field where the owner put
 * it), then the name, code, barcode, labels and, for whoever may, the stock, what a piece of it
 * cost and what each price category pays. Without a category the name comes first and the phones
 * follow it.
 */
export function bulkColumns(category: CategoryRow | null, may: BulkRights): BulkColumn[] {
  const name: BulkColumn = {
    id: 'name',
    kind: 'name',
    label: ti('inventory.bulk.col.name'),
    aliases: [ti('inventory.form.name'), ti('inventory.desk.col.name'), 'Nama', 'Name'],
  };
  const fits: BulkColumn = {
    id: 'fits',
    kind: 'fits',
    label: ti('inventory.bulk.col.fits'),
    aliases: [ti('inventory.form.fits'), 'HP', 'Tipe HP'],
  };
  const lead: BulkColumn[] =
    category === null
      ? [name, fits]
      : [
          ...category.fields.map((field): BulkColumn =>
            field.kind === 'phones'
              ? { ...fits, label: field.label, aliases: [...fits.aliases, fits.label], field }
              : { id: fieldColumnId(field), kind: 'field', label: field.label, aliases: [], field },
          ),
          name,
        ];
  return [
    ...lead,
    {
      id: 'code',
      kind: 'code',
      label: ti('inventory.bulk.col.code'),
      aliases: [ti('inventory.form.code'), 'SKU'],
    },
    {
      id: 'barcode',
      kind: 'barcode',
      label: ti('inventory.bulk.col.barcode'),
      aliases: [ti('inventory.form.barcode')],
    },
    {
      id: 'tags',
      kind: 'tags',
      label: ti('inventory.bulk.col.tags'),
      aliases: [ti('inventory.form.tags'), 'Tag', 'Tags'],
    },
    ...(may.count
      ? [
          {
            id: 'stock',
            kind: 'stock' as const,
            label: ti('inventory.bulk.col.stock'),
            aliases: [ti('inventory.form.stock'), 'Qty', 'Jumlah'],
          },
        ]
      : []),
    ...(may.count && may.cost
      ? [
          {
            id: 'cost',
            kind: 'cost' as const,
            label: ti('inventory.bulk.col.cost'),
            aliases: [ti('inventory.opening.title'), 'Modal', 'HPP', 'Harga modal'],
          },
        ]
      : []),
    ...may.priceCategories.map((priceCategory): BulkColumn => ({
      id: `price.${priceCategory.id}`,
      kind: 'price',
      label: ti('inventory.bulk.col.price', { name: priceCategory.name }),
      aliases: priceCategory.isUmum
        ? [priceCategory.name, 'Harga jual', 'Harga']
        : [priceCategory.name],
      priceCategory,
    })),
  ];
}

/** A list in one cell: items between commas or semicolons, blanks dropped. */
export function splitList(text: string): string[] {
  return text
    .split(/[,;]/)
    .map((item) => item.trim().replace(/\s+/g, ' '))
    .filter((item) => item !== '');
}

/** What the phone catalog says about one phone typed in a cell. */
export interface FitMatch {
  /** The catalog's model, when it has this one under the same spelling. */
  readonly exact: ItemFitRow | null;
  /** Its closest model otherwise, to suggest. */
  readonly near: ItemFitRow | null;
}

export interface CellProblem {
  readonly tone: 'danger' | 'warning';
  readonly message: string;
}

export interface ItemToAdd {
  readonly name: string;
  readonly nameAuto: boolean;
  readonly code: string | null;
  readonly barcode: string | null;
  readonly categoryId: string | null;
  readonly values: Record<string, string[]>;
  readonly tags: string[];
  readonly fits: ItemFitRow[];
  readonly counted: number;
  readonly unitCost: number | null;
  readonly prices: { readonly categoryId: string; readonly price: number }[];
}

export interface ReadRow {
  /** Anything typed in the row. Empty rows are left out of a save. */
  readonly filled: boolean;
  readonly item: ItemToAdd;
  /** The name the format builds from the row, shown in an empty Nama cell. */
  readonly builtName: string;
  /** By column id. A `danger` one keeps the row from being saved. */
  readonly problems: Readonly<Record<string, CellProblem>>;
  readonly ready: boolean;
}

export interface RowContext {
  readonly category: CategoryRow | null;
  readonly columns: readonly BulkColumn[];
  /** The spelling already used for a field's value (`one`/`many`) or a label, if any. */
  readonly spelling: (facet: string, value: string) => string | undefined;
  /** The catalog's answer for one typed phone; undefined while it is still being looked up. */
  readonly fit: (typed: string) => FitMatch | undefined;
  /** Whether missing details are said: only once saving was tried, so a row being typed is calm. */
  readonly strict: boolean;
}

const tooLong = (max: number): CellProblem => ({
  tone: 'danger',
  message: ti('inventory.bulk.problem.tooLong', { max }),
});

/**
 * A count as a sheet writes it: "1.500" is fifteen hundred, "10,0" is ten, and a part of a piece
 * ("1.5") is no count, nor is "2,000", which may be two or two thousand. Null when it is not a
 * whole number.
 */
export function readCount(text: string): number | null {
  const typed = text.replace(/\s/g, '');
  if (/^\d{1,3}(?:\.\d{3})+$/.test(typed)) return Number(typed.replace(/\./g, ''));
  const whole = /^(\d+)(?:[.,]0{1,2})?$/.exec(typed);
  return whole === null ? null : Number(whole[1]);
}

/**
 * An amount of rupiah as a sheet writes it: "Rp 35.000", "35,000" and "35000,00" are all thirty-five
 * thousand. Null when it is no whole amount ("35rb", "-5").
 */
export function readAmount(text: string): number | null {
  const typed = text.replace(/^\s*rp\.?/i, '').replace(/\s/g, '');
  if (!/^\d[\d.,]*$/.test(typed)) return null;
  // Rupiah has no thousandths: threes after a mark are thousands, whichever mark it is.
  const grouped = /^(\d{1,3}(?:([.,])\d{3})(?:\2\d{3})*)(?:[.,]0{1,2})?$/.exec(typed);
  if (grouped !== null) return Number(grouped[1]!.replace(/[.,]/g, ''));
  const plain = /^(\d+)(?:[.,]0{1,2})?$/.exec(typed);
  return plain === null ? null : Number(plain[1]);
}

/** A long barcode as Excel shows it in a number column, its last digits gone: "8,99123E+12". */
const EXCEL_NUMBER = /^\d(?:[.,]\d+)?E\+\d+$/i;

/** One row of the sheet read into an item, with what is wrong in which cell. */
export function readRow(cells: Readonly<Record<string, string>>, ctx: RowContext): ReadRow {
  const problems: Record<string, CellProblem> = {};
  const text = (id: string): string => (cells[id] ?? '').trim();
  const filled = ctx.columns.some((column) => text(column.id) !== '');
  const values: Record<string, string[]> = {};
  const spell = (facet: string, value: string): string => ctx.spelling(facet, value) ?? value;

  for (const column of ctx.columns) {
    const field = column.field;
    if (column.kind !== 'field' || field === undefined) continue;
    const raw = text(column.id);
    if (raw === '') continue;
    const list = field.kind === 'many' ? splitList(raw) : [raw.replace(/\s+/g, ' ')];
    if (list.some((value) => value.length > MAX_FIELD_VALUE)) {
      problems[column.id] = tooLong(MAX_FIELD_VALUE);
    } else if (list.length > MAX_FIELD_OPTIONS) {
      problems[column.id] = {
        tone: 'danger',
        message: ti('inventory.bulk.problem.tooMany', { max: MAX_FIELD_OPTIONS }),
      };
    }
    const seen = new Set<string>();
    values[field.id] = list
      .map((value) => (field.kind === 'text' ? value : spell(field.id, value)))
      .filter((value) => {
        const key = valueKey(value);
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      });
  }

  // Phones: each matched to the catalog's spelling, else kept as typed and said so.
  const fitsText = text('fits');
  const fitsColumn = ctx.columns.some((column) => column.kind === 'fits');
  const fits: ItemFitRow[] = [];
  const unknown: string[] = [];
  let near: ItemFitRow | null = null;
  if (fitsColumn && fitsText !== '') {
    const seen = new Set<string>();
    for (const typed of splitList(fitsText)) {
      const match = ctx.fit(typed);
      const fit = match?.exact ?? { brand: '', model: typed };
      const key = valueKey(`${fit.brand} ${fit.model}`);
      if (seen.has(key)) continue;
      seen.add(key);
      fits.push(fit);
      if (match !== undefined && match.exact === null) {
        unknown.push(typed);
        near ??= match.near;
      }
    }
    if (fits.length > MAX_PART_FITS) {
      problems['fits'] = {
        tone: 'danger',
        message: ti('inventory.bulk.problem.tooMany', { max: MAX_PART_FITS }),
      };
    } else if (unknown.length > 0) {
      problems['fits'] = {
        tone: 'warning',
        message:
          near === null
            ? ti('inventory.bulk.problem.phoneUnknown', { phones: unknown.join(', ') })
            : ti('inventory.bulk.problem.phoneNear', {
                phones: unknown.join(', '),
                near: `${near.brand} ${near.model}`.trim(),
              }),
      };
    }
  }

  const tags = splitList(text('tags')).map((tag) => spell(TAG_FACET, tag));
  if (tags.some((tag) => tag.length > MAX_FIELD_VALUE)) problems['tags'] = tooLong(MAX_FIELD_VALUE);
  else if (tags.length > MAX_ITEM_TAGS) {
    problems['tags'] = {
      tone: 'danger',
      message: ti('inventory.bulk.problem.tooMany', { max: MAX_ITEM_TAGS }),
    };
  }

  const code = text('code');
  if (code.length > MAX_PART_CODE) problems['code'] = tooLong(MAX_PART_CODE);
  const barcode = text('barcode');
  if (barcode.length > MAX_BARCODE) problems['barcode'] = tooLong(MAX_BARCODE);
  else if (EXCEL_NUMBER.test(barcode)) {
    problems['barcode'] = { tone: 'danger', message: ti('inventory.bulk.problem.excelNumber') };
  }

  let counted = 0;
  if (text('stock') !== '') {
    const stock = readCount(text('stock'));
    if (stock === null) {
      problems['stock'] = { tone: 'danger', message: ti('inventory.bulk.problem.wholeNumber') };
    } else if (stock > MAX_COUNTED_QTY) {
      problems['stock'] = {
        tone: 'danger',
        message: ti('inventory.bulk.problem.tooMany', { max: MAX_COUNTED_QTY }),
      };
    } else {
      counted = stock;
    }
  }

  const amount = (id: string, max: number): number | null => {
    if (text(id) === '') return null;
    const value = readAmount(text(id));
    if (value === null || value > max) {
      problems[id] = {
        tone: 'danger',
        message:
          value === null
            ? ti('inventory.bulk.problem.amount')
            : ti('inventory.bulk.problem.tooMany', { max: formatMoney(max) }),
      };
      return null;
    }
    return value;
  };
  const unitCost = amount('cost', MAX_UNIT_COST);
  if (unitCost !== null && counted === 0 && problems['stock'] === undefined) {
    problems['cost'] = { tone: 'danger', message: ti('inventory.bulk.problem.costNeedsStock') };
  }
  const prices: { categoryId: string; price: number }[] = [];
  for (const { id, priceCategory } of ctx.columns) {
    if (priceCategory === undefined) continue;
    const price = amount(id, MAX_SELL_PRICE);
    if (price === null) continue;
    if (price === 0) {
      problems[id] = { tone: 'danger', message: ti('inventory.bulk.problem.priceZero') };
      continue;
    }
    prices.push({ categoryId: priceCategory.id, price });
    const warning = costWarning(price, unitCost);
    if (warning !== null) problems[id] = { tone: 'warning', message: warning };
  }

  const category = ctx.category;
  const stocked = category === null ? null : stockedField(category);
  const option = stocked === null ? undefined : values[stocked.id]?.[0];
  const told = Object.fromEntries(Object.entries(values).filter(([id]) => id !== stocked?.id));
  // Nothing filled that tells it from the category's other items: it has no name yet.
  const builtName =
    category !== null && formatNamesItem(category, told, fits)
      ? formatItemName(category, values, fits)
      : '';
  const typed = text('name').replace(/\s+/g, ' ');
  // A typed name is the product's; the option's own value goes after it.
  const typedName = typed === '' || option === undefined ? typed : optionName(typed, option);
  const nameAuto = category !== null && typedName === '';
  const name = nameAuto ? builtName : typedName;
  if (name.length > MAX_PART_NAME) problems['name'] = tooLong(MAX_PART_NAME);
  else if (filled && name === '' && ctx.strict) {
    problems['name'] = {
      tone: 'danger',
      message: ti(
        category === null ? 'inventory.form.nameRequired' : 'inventory.bulk.problem.nameOrFields',
      ),
    };
  }

  return {
    filled,
    builtName,
    problems,
    ready: filled && name !== '' && !Object.values(problems).some((p) => p.tone === 'danger'),
    item: {
      name: nameAuto ? '' : name,
      nameAuto,
      code: code === '' ? null : code,
      barcode: barcode === '' ? null : barcode,
      categoryId: category?.id ?? null,
      values,
      tags,
      fits,
      counted,
      unitCost,
      prices,
    },
  };
}

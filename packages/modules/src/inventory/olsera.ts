// Reading an Olsera product export (the stores' POS before Bolusi): the sheet's header names its
// columns, and each row is a product, or one variant of a product that shares its name. Pure: the
// import's preview reads the file with it on any device, and the tests read sample sheets.
import { normalizeText } from '@bolusi/core';

export interface OlseraVariant {
  /** The variant's name in Olsera ("Black"), or null for a product without variants. */
  readonly label: string | null;
  readonly sku: string | null;
  readonly barcode: string | null;
  /** Stock in Olsera, which may be below zero. */
  readonly qty: number;
  /** Harga Beli, whole rupiah; null when empty or zero. */
  readonly cost: number | null;
  /** Harga Jual, whole rupiah; null when empty or zero. */
  readonly price: number | null;
  /** The sheet's row (1 is the header's row), to point at in the preview. */
  readonly row: number;
}

export interface OlseraProduct {
  readonly name: string;
  readonly category: string | null;
  readonly variants: readonly OlseraVariant[];
}

export type OlseraColumn =
  'name' | 'variant' | 'category' | 'sku' | 'barcode' | 'qty' | 'cost' | 'price';

/** Headings an Olsera export (or a sheet someone tidied) uses for each column, compared loosely. */
const HEADINGS: Readonly<Record<OlseraColumn, readonly string[]>> = {
  name: ['nama produk', 'nama', 'produk', 'product name', 'name'],
  variant: ['variant', 'varian', 'nama variant', 'nama varian', 'variant name'],
  category: ['kategori', 'kategori produk', 'grup produk', 'product group', 'category'],
  sku: ['sku', 'kode', 'kode produk'],
  barcode: ['barcode', 'kode barcode'],
  qty: ['qty stok', 'stok', 'qty', 'stock', 'jumlah stok', 'stok tersedia'],
  cost: ['harga beli', 'harga modal', 'modal', 'buy price', 'cost'],
  price: ['harga jual di toko', 'harga jual', 'harga', 'sell price', 'price'],
};

/** The columns an import cannot go without. */
export const REQUIRED_COLUMNS: readonly OlseraColumn[] = ['name'];

const headingKey = (text: string): string => normalizeText(text.replace(/[*:]/g, ''));

/** Where each known column sits in the header, by its heading. */
export function olseraColumns(header: readonly string[]): Partial<Record<OlseraColumn, number>> {
  const keys = header.map(headingKey);
  const found: Partial<Record<OlseraColumn, number>> = {};
  for (const column of Object.keys(HEADINGS) as OlseraColumn[]) {
    // Exact headings first, so "Harga Jual di Toko" wins over a later "Harga Jual Online".
    for (const heading of HEADINGS[column]) {
      const at = keys.indexOf(headingKey(heading));
      if (at >= 0 && !Object.values(found).includes(at)) {
        found[column] = at;
        break;
      }
    }
  }
  return found;
}

/**
 * A number as Olsera writes it: a raw cell ("91047.62") or Indonesian text ("91.047,62",
 * "Rp 65.000"), or a sheet typed the English way ("1,250,000"). A comma followed by exactly three
 * digits groups thousands ("250,000" is 250000): Rupiah never has three decimals. Null when it
 * holds no number.
 */
export function olseraNumber(text: string): number | null {
  let s = text.replace(/rp/i, '').replace(/[\s ]/g, '');
  if (s === '' || s === '-') return null;
  const negative = s.startsWith('-');
  s = s.replace(/^[-+]/, '');
  if (/^\d{1,3}(\.\d{3})+(,\d+)?$/.test(s) || /^\d+,(\d{1,2}|\d{4,})$/.test(s)) {
    s = s.replace(/\./g, '').replace(',', '.');
  } else if (/^\d{1,3}(,\d{3})+(\.\d+)?$/.test(s)) {
    s = s.replace(/,/g, '');
  }
  if (!/^\d+(\.\d+)?$/.test(s)) return null;
  const value = Number(s);
  return negative ? -value : value;
}

const rupiah = (text: string): number | null => {
  const value = olseraNumber(text);
  return value === null || value <= 0 ? null : Math.round(value);
};

const blank = (text: string): string | null => {
  const value = text.trim().replace(/\s+/g, ' ');
  return value === '' || value === '-' ? null : value;
};

export interface OlseraSheet {
  readonly products: readonly OlseraProduct[];
  /** Columns the header has, so the preview can say which were not found. */
  readonly columns: Partial<Record<OlseraColumn, number>>;
  /** Null when the sheet reads; else why it does not. */
  readonly problem: 'noHeader' | 'noRows' | null;
}

/** The header is the first of the top rows that names a product column. */
const HEADER_SEARCH_ROWS = 10;

/**
 * The products in a sheet's rows. Rows with a variant join the product of the same name (and
 * category); a product's variants keep the sheet's order. Rows without a name are skipped.
 */
export function readOlseraSheet(rows: readonly (readonly string[])[]): OlseraSheet {
  let headerAt = -1;
  let columns: Partial<Record<OlseraColumn, number>> = {};
  for (let i = 0; i < Math.min(rows.length, HEADER_SEARCH_ROWS); i += 1) {
    const found = olseraColumns(rows[i] ?? []);
    if (REQUIRED_COLUMNS.every((column) => found[column] !== undefined)) {
      headerAt = i;
      columns = found;
      break;
    }
  }
  if (headerAt < 0) return { products: [], columns: {}, problem: 'noHeader' };

  const cell = (row: readonly string[], column: OlseraColumn): string => {
    const at = columns[column];
    return at === undefined ? '' : (row[at] ?? '');
  };
  const byKey = new Map<
    string,
    { name: string; category: string | null; variants: OlseraVariant[] }
  >();
  const order: string[] = [];
  for (let i = headerAt + 1; i < rows.length; i += 1) {
    const row = rows[i] ?? [];
    const name = blank(cell(row, 'name'));
    if (name === null) continue;
    const category = blank(cell(row, 'category'));
    const variant: OlseraVariant = {
      label: blank(cell(row, 'variant')),
      sku: blank(cell(row, 'sku')),
      barcode: blank(cell(row, 'barcode')),
      qty: Math.trunc(olseraNumber(cell(row, 'qty')) ?? 0),
      cost: rupiah(cell(row, 'cost')),
      price: rupiah(cell(row, 'price')),
      row: i + 1,
    };
    // A product without variants stands alone even when another row shares its name.
    const key =
      variant.label === null
        ? `row:${String(i)}`
        : `${normalizeText(name)}\u0000${normalizeText(category ?? '')}`;
    let product = byKey.get(key);
    if (product === undefined) {
      product = { name, category, variants: [] };
      byKey.set(key, product);
      order.push(key);
    }
    product.variants.push(variant);
  }
  const products = order.map((key) => byKey.get(key)!);
  return { products, columns, problem: products.length === 0 ? 'noRows' : null };
}

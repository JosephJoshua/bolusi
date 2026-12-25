// "Ubah harga" and "Isi harga": many items' sell prices on one sheet. Which rows a list of items
// makes, what each row changes and warns about, and the runs the changes are saved in.
import { initI18n } from '@bolusi/i18n';
import { beforeAll, describe, expect, test } from 'vitest';

import enInventory from '../src/inventory/i18n/en.json' with { type: 'json' };
import idInventory from '../src/inventory/i18n/id.json' with { type: 'json' };
import { registerInventoryCatalog } from '../src/inventory/i18n.js';
import {
  priceBatches,
  priceSheetRows,
  readPriceRow,
  type PriceChange,
  type PricedItem,
  type PriceSheetSource,
} from '../src/inventory/price-sheet.js';
import enSales from '../src/sales/i18n/en.json' with { type: 'json' };
import idSales from '../src/sales/i18n/id.json' with { type: 'json' };
import { registerSalesCatalog } from '../src/sales/i18n.js';
import { SALES_PERMISSION } from '../src/sales/constants.js';
import { priceDrafts, priceEdits, type PriceLine } from '../src/sales/item-prices.js';

beforeAll(() => {
  initI18n({ locale: 'id' });
  registerInventoryCatalog({ id: idInventory, en: enInventory });
  registerSalesCatalog({ id: idSales, en: enSales });
});

const line = (categoryId: string, more: Partial<PriceLine> = {}): PriceLine => ({
  categoryId,
  name: categoryId,
  isUmum: categoryId === 'umum',
  price: null,
  listPrice: null,
  storePrice: null,
  fromUmum: false,
  rulePercent: null,
  optionList: null,
  optionStore: null,
  productPrice: null,
  ...more,
});
const item = (id: string, productId: string | null = null): PricedItem => ({
  id,
  name: id,
  code: null,
  productId,
});

describe('priceSheetRows', () => {
  const read = {
    lines: new Map([
      ['lcd', [line('umum')]],
      ['black', [line('umum')]],
      ['white', [line('umum')]],
      ['gold', [line('umum', { optionList: 90_000 })]],
      ['case', [line('umum', { listPrice: 80_000 })]],
    ]),
    averages: new Map([
      ['black', 30_000],
      ['white', 35_000],
      ['gold', null],
    ]),
    products: new Map([['case', 'Casing A03']]),
  };
  const items = [item('lcd'), item('black', 'case'), item('gold', 'case'), item('white', 'case')];

  test('options share their product row at the dearest cost, one priced apart has its own', () => {
    const rows = priceSheetRows(items, 'list', read);
    expect(rows.map((row) => [row.id, row.edit, row.cost])).toEqual([
      ['lcd', 'list', null],
      ['case', 'list', 35_000],
      ['gold', 'option', null],
    ]);
    expect(rows[1]!.name).toBe('Casing A03, semua pilihan');
    // Pasted by an option's name, a price lands on the row it shares; not one priced apart.
    expect(rows[1]!.names).toEqual(['Casing A03', 'black', 'white']);
  });

  test('an option with its own price in this store has its own row there, and only there', () => {
    const here = {
      ...read,
      lines: new Map([
        ...read.lines,
        ['gold', [line('umum', { storePrice: 40_000, optionStore: 40_000 })]],
      ]),
    };
    expect(priceSheetRows(items, 'store', here).map((row) => [row.id, row.edit])).toEqual([
      ['lcd', 'store'],
      ['case', 'store'],
      ['gold', 'storeOption'],
    ]);
    expect(priceSheetRows(items, 'list', here).map((row) => row.id)).toEqual(['lcd', 'case']);
  });

  test("a store price is the whole product's", () => {
    expect(priceSheetRows(items, 'store', read).map((row) => row.id)).toEqual(['lcd', 'case']);
  });
});

describe('priceEdits', () => {
  const holds = (...ids: string[]) => ({
    hasPermission: (id: string) => ids.includes(id),
  });
  const own = [line('umum', { storePrice: 40_000, optionStore: 40_000, price: 40_000 })];

  test("a store owner sets one option's price here; the main owner too once there is one", () => {
    const store = holds(SALES_PERMISSION.setStorePrices);
    const both = holds(SALES_PERMISSION.setStorePrices, SALES_PERMISSION.setPrices);
    expect(priceEdits(store, false, [])).toEqual(['store']);
    expect(priceEdits(store, true, [line('umum')])).toEqual(['store', 'storeOption']);
    expect(priceEdits(both, true, [line('umum')])).toEqual(['list', 'store', 'option']);
    expect(priceEdits(both, true, own)).toEqual(['list', 'store', 'option', 'storeOption']);
  });

  test("its form holds the option's own price, and says what empty means", () => {
    expect(priceDrafts('storeOption', own, null)[0]).toMatchObject({ digits: '40000' });
    const follows = line('umum', { price: 50_000, listPrice: 50_000, productPrice: 50_000 });
    expect(priceDrafts('storeOption', [follows], null)[0]).toMatchObject({
      digits: '',
      emptyMeans: 50_000,
    });
  });
});

describe('readPriceRow', () => {
  const source: PriceSheetSource = {
    id: 'lcd',
    name: 'LCD',
    names: ['LCD'],
    edit: 'list',
    cost: 100_000,
    lines: [
      line('umum', { listPrice: 150_000, storePrice: 170_000 }),
      line('agen', { rulePercent: 10 }),
    ],
  };
  const start = { id: 'lcd', cells: { umum: '150.000', agen: '' } };
  const read = (cells: Record<string, string>) =>
    readPriceRow(source, start, { id: 'lcd', cells: { ...start.cells, ...cells } });

  test('an untouched row, or one typed another way, changes nothing', () => {
    expect(read({}).changes).toEqual([]);
    expect(read({ umum: 'Rp 150000' }).changes).toEqual([]);
    expect(read({}).problems).toEqual({});
  });

  test('a price at least twice, or at most half, the old one says so', () => {
    const plain = (text: string | undefined) => text?.replace(/\s+/gu, ' ');
    const extraZero = read({ umum: '1.500.000' });
    expect(plain(extraZero.problems['umum']?.message)).toBe('Harga lama Rp 150.000. Periksa lagi.');
    expect(extraZero.doubtful).toBe(true);
    expect(read({ umum: '160.000' }).doubtful).toBe(false);
  });

  test('a changed price is saved with the one it replaces, and an emptied one is cleared', () => {
    const changed = read({ umum: '200.000', agen: '180.000' });
    expect(changed.changes).toEqual([
      { itemId: 'lcd', categoryId: 'umum', price: 200_000 },
      { itemId: 'lcd', categoryId: 'agen', price: 180_000 },
    ]);
    expect(changed.before.map((row) => row.price)).toEqual([150_000, null]);
    expect(read({ umum: '' }).changes).toEqual([
      { itemId: 'lcd', categoryId: 'umum', price: null },
    ]);
  });

  test('an empty cell means what its rule makes of the price typed for Umum', () => {
    expect(read({}).emptyMeans['agen']).toBe(135_000);
    expect(read({ umum: '200.000' }).emptyMeans['agen']).toBe(180_000);
  });

  test('warns under cost and where this store has its own price; stops what is no price', () => {
    expect(read({ umum: '90.000' }).problems['umum']).toMatchObject({ tone: 'warning' });
    expect(read({ umum: '160.000' }).problems['umum']!.message).toContain('170.000');
    for (const wrong of ['0', 'seratus', '9999999999999']) {
      const row = read({ umum: wrong });
      expect(row.problems['umum']).toMatchObject({ tone: 'danger' });
      expect(row.changes).toEqual([]);
    }
  });
});

test('saves hold at most 50 items and 200 prices', () => {
  const row = (n: number) => ({ changes: Array.from({ length: n }, () => ({}) as PriceChange) });
  expect(priceBatches(Array.from({ length: 120 }, () => row(1))).map((b) => b.length)).toEqual([
    50, 50, 20,
  ]);
  expect(priceBatches(Array.from({ length: 50 }, () => row(6))).map((b) => b.length)).toEqual([
    33, 17,
  ]);
});

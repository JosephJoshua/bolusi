// "Ubah harga" and "Isi harga": many items' sell prices on one sheet. Which rows a list of items
// makes, what each row changes and warns about, and the runs the changes are saved in.
import { initI18n } from '@bolusi/i18n';
import { beforeAll, describe, expect, test } from 'vitest';

import enInventory from '../src/inventory/i18n/en.json' with { type: 'json' };
import idInventory from '../src/inventory/i18n/id.json' with { type: 'json' };
import { registerInventoryCatalog } from '../src/inventory/i18n.js';
import {
  nextToPrice,
  priceBatches,
  priceSaves,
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
import { priceDrafts, priceEdits, priceNote, type PriceLine } from '../src/sales/item-prices.js';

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
    options: new Map([['case', ['black', 'gold', 'white']]]),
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

  test('an option with its own list price has its own row in a store too', () => {
    expect(priceSheetRows(items, 'store', read).map((row) => [row.id, row.edit])).toEqual([
      ['lcd', 'store'],
      ['case', 'store'],
      ['gold', 'storeOption'],
    ]);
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

describe('a store price for a product with an option priced apart', () => {
  const product = [
    line('umum', { listPrice: 80_000, price: 80_000 }),
    line('agen', { listPrice: 70_000, price: 70_000 }),
  ];
  const lines = new Map([
    ['case', product],
    ['black', product.map((one) => ({ ...one, productPrice: one.price }))],
    [
      'gold',
      [
        line('umum', {
          listPrice: 90_000,
          optionList: 90_000,
          price: 90_000,
          productPrice: 80_000,
        }),
        line('agen', { listPrice: 70_000, price: 70_000, productPrice: 70_000 }),
      ],
    ],
  ]);
  const save = (items: readonly PricedItem[], typed: Record<string, Record<string, string>>) => {
    const rows = priceSheetRows(items, 'store', {
      lines,
      averages: new Map(),
      products: new Map([['case', 'Casing']]),
      options: new Map([['case', ['black', 'gold']]]),
    });
    return priceSaves(
      new Map(
        rows.map((source) => {
          const start = { id: source.id, cells: { umum: '', agen: '' } };
          const cells = { ...start.cells, ...typed[source.id] };
          return [source.id, readPriceRow(source, start, { id: source.id, cells })];
        }),
      ),
    );
  };

  test('keeps that option at what it paid, ticked or not, and puts it back on undo', () => {
    for (const items of [[item('black', 'case'), item('gold', 'case')], [item('black', 'case')]]) {
      expect(save(items, { case: { umum: '75.000', agen: '65.000' } })).toEqual([
        {
          id: 'case',
          changes: [
            { itemId: 'case', categoryId: 'umum', price: 75_000 },
            { itemId: 'case', categoryId: 'agen', price: 65_000 },
            // Agen it shares with the rest, so that moves with them.
            { itemId: 'gold', categoryId: 'umum', price: 90_000 },
          ],
          before: [
            { itemId: 'case', categoryId: 'umum', price: null },
            { itemId: 'case', categoryId: 'agen', price: null },
            { itemId: 'gold', categoryId: 'umum', price: null },
          ],
        },
      ]);
    }
  });

  test('a price typed on its own row wins', () => {
    const both = [item('black', 'case'), item('gold', 'case')];
    const saved = save(both, { case: { umum: '75.000' }, gold: { umum: '95.000' } });
    expect(saved.flatMap((row) => row.changes)).toEqual([
      { itemId: 'case', categoryId: 'umum', price: 75_000 },
      { itemId: 'gold', categoryId: 'umum', price: 95_000 },
    ]);
  });

  test('a row with a price that is none is not saved, its other prices included', () => {
    const both = [item('black', 'case'), item('gold', 'case')];
    const typed = { case: { umum: 'mahal', agen: '65.000' }, gold: { umum: '95.000' } };
    expect(save(both, typed).map((row) => row.id)).toEqual(['gold']);
  });

  test('saved from the item itself it wins, and the option says it pays the store’s price', () => {
    const won = line('umum', {
      listPrice: 90_000,
      optionList: 90_000,
      storePrice: 75_000,
      price: 75_000,
      productPrice: 75_000,
    });
    const plain = (text: string | null) => text?.replace(/\u00a0/g, ' ');
    expect(plain(priceNote(won))).toBe('Harga toko ini (harga semua toko Rp 90.000)');
    expect(plain(priceNote(lines.get('gold')![0]!))).toBe(
      'Khusus pilihan ini (harga barang Rp 80.000)',
    );
    expect(priceDrafts('option', [won], null)[0]).toMatchObject({ storeNow: 75_000 });
  });
});

describe('an item’s own price form', () => {
  const problem = (digits: string) =>
    priceDrafts('list', [line('umum', { listPrice: 50_000 })], null, {
      umum: digits,
    })[0]!.problem?.replace(/\u00a0/g, ' ') ?? null;

  test('refuses Rp 0 and a barcode, and takes an emptied field', () => {
    expect(problem('0')).toBe('Harga tidak bisa Rp 0. Kosongkan jika belum ada.');
    expect(problem('8991234567890')).toBe('Maksimal Rp 1.000.000.000.');
    expect(problem('')).toBeNull();
    expect(problem('45000')).toBeNull();
  });
});

describe('Isi harga', () => {
  test('goes on past the items a saved sheet left blank, and starts over after the last', async () => {
    let unpriced = ['a', 'b', 'c', 'd', 'e'].map((id) => item(id));
    const page = ({ offset, limit }: { offset: number; limit: number }) =>
      Promise.resolve({
        rows: unpriced.slice(offset, offset + limit),
        nextCursor: offset + limit < unpriced.length ? String(offset + limit) : null,
      });
    const shown = new Set<string>();
    const next = async () => {
      const { items, more } = await nextToPrice(page, 2, shown);
      for (const one of items) shown.add(one.id);
      return [items.map((one) => one.id).join(''), more];
    };
    expect(await next()).toEqual(['ab', true]);
    // B was priced, A left blank.
    unpriced = unpriced.filter((one) => one.id !== 'b');
    expect(await next()).toEqual(['cd', true]);
    expect(await next()).toEqual(['e', false]);
    expect(await next()).toEqual(['ac', true]);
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

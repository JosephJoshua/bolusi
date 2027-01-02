// Entering many items at once from the PC's sheet (owner decision, 2026-10-28): `addItems` saves a
// run of rows with their stock, all or none, and each row of the sheet reads into one item with
// the name its category's format builds, values spelled as the category spells them and phones
// matched to the catalog.
import { initI18n } from '@bolusi/i18n';
import { afterEach, beforeAll, describe, expect, test } from 'vitest';

import { DomainError } from '@bolusi/core';

import enCatalog from '../src/inventory/i18n/en.json' with { type: 'json' };
import idCatalog from '../src/inventory/i18n/id.json' with { type: 'json' };
import { registerInventoryCatalog } from '../src/inventory/i18n.js';

import {
  bulkColumns,
  readAmount,
  readCount,
  readRow,
  splitList,
  type RowContext,
} from '../src/inventory/bulk-entry.js';
import { lookUpFit, markRepeats } from '../src/inventory/bulk-form.js';
import type { CategoryField } from '../src/inventory/categories.js';
import type { CategoryRow } from '../src/inventory/queries.js';
import { suggestModels } from '../src/inventory/model-options.js';
import { openRepairHarness, type RepairHarness } from './support/repair-harness.js';

beforeAll(() => {
  initI18n({ locale: 'id' });
  registerInventoryCatalog({ id: idCatalog, en: enCatalog });
});

const open: RepairHarness[] = [];
afterEach(async () => {
  for (const h of open.splice(0)) await h.close();
});

async function harness(seed: number): Promise<RepairHarness> {
  const h = await openRepairHarness(seed);
  open.push(h);
  return h;
}

const FIELDS: CategoryField[] = [
  { id: 'hp', label: 'HP', kind: 'phones', options: [] },
  { id: 'q', label: 'Kualitas', kind: 'one', options: ['Original', 'OEM'] },
  { id: 'x', label: 'Tambahan', kind: 'many', options: ['+ frame'] },
];
const LCD = {
  name: 'LCD',
  isPart: true,
  fields: FIELDS,
  nameFormat: 'LCD {HP} {Kualitas} {Tambahan}',
};

async function lcdCategory(h: RepairHarness): Promise<string> {
  return ((await h.runInventory('addCategory', LCD, h.ownerId)) as { categoryId: string })
    .categoryId;
}

/** Every column: what an owner of the business fills in. */
const ALL = {
  count: true,
  cost: true,
  priceCategories: [
    { id: 'umum', name: 'Umum', isUmum: true },
    { id: 'reseller', name: 'Reseller', isUmum: false },
  ],
};

describe('addItems', () => {
  test('a shelf comes in with what it cost and its prices, options at their product price', async () => {
    const h = await harness(7620);
    const { categoryId } = (await h.runInventory('addCategory', CASES, h.ownerId)) as {
      categoryId: string;
    };
    const umum = h.tenantId;
    const row = (warna: string, price: number) => ({
      ...colour(warna, 'iPhone 13'),
      categoryId,
      counted: 5,
      unitCost: 20_000,
      prices: [{ categoryId: umum, price }],
    });
    const { itemIds } = (await h.runInventory(
      'addItems',
      { items: [row('Hitam', 50_000), row('Biru', 50_000), row('Emas', 65_000)] },
      h.ownerId,
    )) as { itemIds: string[] };
    const prices = (await h.salesQuery('itemPrices', { itemIds }, h.ownerId)).rows as {
      prices: { categoryId: string; price: number; optionList: number | null }[];
    }[];
    const umumOf = prices.map((one) => one.prices.find((p) => p.categoryId === umum)!);
    expect(umumOf.map((p) => p.price)).toEqual([50_000, 50_000, 65_000]);
    // Hitam and Biru sell at the product's price, so changing it moves them both.
    expect(umumOf.map((p) => p.optionList)).toEqual([null, null, 65_000]);
    const cost = await h.queryInventory('itemCost', { itemId: itemIds[0]! }, h.ownerId);
    expect(cost.rows[0]).toMatchObject({ average: 20_000 });
    const unpriced = async () =>
      (await h.queryInventory('listItems', { filter: 'unpriced' }, h.ownerId)).rows.map(
        (item) => item['name'],
      );
    expect(await unpriced()).toEqual([]);
    await h.runInventory('addItems', { items: [{ name: 'Obeng' }] }, h.ownerId);
    expect(await unpriced()).toEqual(['Obeng']);
  });

  test('an option added at a store price leaves the options the product already has alone', async () => {
    const h = await harness(7621);
    const { categoryId } = (await h.runInventory('addCategory', CASES, h.ownerId)) as {
      categoryId: string;
    };
    const umum = h.tenantId;
    const add = async (warna: string, price: number, priceList: 'list' | 'store') =>
      (
        (await h.runInventory(
          'addItems',
          {
            items: [
              {
                ...colour(warna, 'iPhone 13'),
                categoryId,
                prices: [{ categoryId: umum, price }],
              },
            ],
            priceList,
          },
          h.ownerId,
        )) as { itemIds: string[] }
      ).itemIds[0]!;
    const umumOf = async (itemIds: string[]) =>
      (
        (await h.salesQuery('itemPrices', { itemIds }, h.ownerId)).rows as {
          prices: { categoryId: string; price: number; optionStore: number | null }[];
        }[]
      ).map((one) => {
        const { price, optionStore } = one.prices.find((p) => p.categoryId === umum)!;
        return [price, optionStore];
      });
    const hitam = await add('Hitam', 50_000, 'list');
    const biru = await add('Biru', 50_000, 'store');
    const emas = await add('Emas', 65_000, 'store');
    expect(await umumOf([hitam, biru, emas])).toEqual([
      [50_000, null],
      [50_000, null],
      [65_000, 65_000],
    ]);
  });

  test('an option’s own prices never reach the options already there, whatever their categories follow', async () => {
    const h = await harness(7622);
    const { categoryId } = (await h.runInventory('addCategory', CASES, h.ownerId)) as {
      categoryId: string;
    };
    const { categoryIds } = (await h.sales(
      'setPriceCategories',
      {
        basis: null,
        umum: { name: 'Umum', bonLimit: 0 },
        others: [{ name: 'Agen', bonLimit: 0 }],
      },
      h.ownerId,
    )) as { categoryIds: string[] };
    const agen = categoryIds[0]!;
    const umum = h.tenantId;
    const add = async (
      warna: string,
      prices: Record<string, number>,
      priceList: 'list' | 'store' = 'list',
    ) =>
      (
        (await h.runInventory(
          'addItems',
          {
            items: [
              {
                ...colour(warna, 'iPhone 13'),
                categoryId,
                prices: Object.entries(prices).map(([id, price]) => ({ categoryId: id, price })),
              },
            ],
            priceList,
          },
          h.ownerId,
        )) as { itemIds: string[] }
      ).itemIds[0]!;
    const paid = async (itemId: string) => {
      const row = (await h.salesQuery('itemPrices', { itemIds: [itemId] }, h.ownerId)).rows[0] as {
        prices: { categoryId: string; price: number | null }[];
      };
      return [umum, agen].map((id) => row.prices.find((p) => p.categoryId === id)?.price);
    };
    const hitam = await add('Hitam', { [umum]: 100_000 });
    const biru = await add('Biru', { [umum]: 100_000, [agen]: 80_000 });
    expect(await paid(hitam)).toEqual([100_000, 100_000]);
    expect(await paid(biru)).toEqual([100_000, 80_000]);

    // A rule lowers what Agen follows: the typed price is still only this option's.
    await h.sales(
      'setPriceRules',
      { rules: [{ itemCategoryId: categoryId, rules: [{ categoryId: agen, percent: 10 }] }] },
      h.ownerId,
    );
    const emas = await add('Emas', { [umum]: 120_000, [agen]: 90_000 });
    const putih = await add('Putih', { [umum]: 100_000, [agen]: 85_000 }, 'store');
    expect(await paid(hitam)).toEqual([100_000, 90_000]);
    // Under its own Umum price, Emas would have followed to 108.000.
    expect(await paid(emas)).toEqual([120_000, 90_000]);
    expect(await paid(putih)).toEqual([100_000, 85_000]);
  });

  test('adds every item with its count in one save', async () => {
    const h = await harness(7601);
    const categoryId = await lcdCategory(h);
    const { itemIds } = (await h.runInventory(
      'addItems',
      {
        items: [
          {
            nameAuto: true,
            categoryId,
            values: { q: ['OEM'] },
            fits: [{ brand: 'Samsung', model: 'Galaxy A14' }],
            counted: 4,
          },
          { name: 'Lem B7000', code: 'LEM-15', tags: ['bahan'] },
        ],
      },
      h.storeOwnerId,
    )) as { itemIds: string[] };
    expect(itemIds).toHaveLength(2);
    const rows = (await h.queryInventory('listItems', {}, h.ownerId)).rows;
    expect(rows.map((row) => [row['name'], row['onHand']])).toEqual(
      expect.arrayContaining([
        ['LCD Samsung Galaxy A14 OEM', 4],
        ['Lem B7000', 0],
      ]),
    );
  });

  test('is all or none: one bad item leaves nothing behind', async () => {
    const h = await harness(7602);
    const err = await h
      .runInventory(
        'addItems',
        {
          items: [
            { name: 'Baterai BN54', counted: 2 },
            { nameAuto: true, categoryId: '01960000-0000-7000-8000-000000000000' },
          ],
        },
        h.storeOwnerId,
      )
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(DomainError);
    expect((await h.queryInventory('listItems', {}, h.ownerId)).rows).toEqual([]);
  });

  test('needs the right to keep the list, like adding one item', async () => {
    const h = await harness(7603);
    const err = await h
      .runInventory('addItems', { items: [{ name: 'Lem B7000' }] }, h.technicianId)
      .catch((e: unknown) => e);
    expect((err as DomainError).code).toBe('PERMISSION_DENIED');
  });
});

const CASES = {
  name: 'Softcase',
  isPart: false,
  fields: [
    { id: 'hp', label: 'HP', kind: 'phones', options: [] },
    { id: 'w', label: 'Warna', kind: 'one', options: ['Hitam', 'Biru'], stocked: true },
  ],
  nameFormat: 'Softcase {HP} {Warna}',
};

const colour = (warna: string, model: string) => ({
  nameAuto: true,
  values: { w: [warna] },
  fits: [{ brand: 'Apple', model }],
});

describe('addItems in a category with stock per option', () => {
  const setup = async (seed: number) => {
    const h = await harness(seed);
    const { categoryId } = (await h.runInventory('addCategory', CASES, h.ownerId)) as {
      categoryId: string;
    };
    const add = async (items: readonly object[]) => {
      const { itemIds } = (await h.runInventory(
        'addItems',
        { items: items.map((item) => ({ categoryId, ...item })) },
        h.storeOwnerId,
      )) as { itemIds: string[] };
      return Promise.all(
        itemIds.map(
          async (itemId) => (await h.queryInventory('getItem', { itemId }, h.ownerId)).rows[0]!,
        ),
      );
    };
    return { h, add };
  };

  test('rows that differ only in the option are one product', async () => {
    const { add } = await setup(7604);
    const [hitam, biru, other] = await add([
      { ...colour('Hitam', 'iPhone 13'), counted: 3 },
      colour('Biru', 'iPhone 13'),
      colour('Hitam', 'iPhone 14'),
    ]);
    expect(hitam!['productId']).toEqual(expect.any(String));
    expect(biru!['productId']).toBe(hitam!['productId']);
    expect(other!['productId']).not.toBe(hitam!['productId']);
    expect(hitam!['onHand']).toBe(3);
  });

  test('a later sheet joins the product already listed; the same option again is its own item', async () => {
    const { h, add } = await setup(7605);
    const [hitam] = await add([colour('Hitam', 'iPhone 13')]);
    const [biru] = await add([colour('Biru', 'iPhone 13')]);
    expect(biru!['productId']).toBe(hitam!['productId']);
    const [again] = await add([colour('Hitam', 'iPhone 13')]);
    expect(again!['productId']).toBeNull();
    expect((await h.queryInventory('listItems', {}, h.ownerId)).rows).toHaveLength(3);
  });

  test('rows of one option told apart by something the name leaves out all save', async () => {
    const h = await harness(7608);
    const { categoryId } = (await h.runInventory(
      'addCategory',
      { ...CASES, fields: [...CASES.fields, { id: 'q', label: 'Mutu', kind: 'one', options: [] }] },
      h.ownerId,
    )) as { categoryId: string };
    const row = (mutu: string, warna: string) => ({
      ...colour(warna, 'iPhone 13'),
      categoryId,
      values: { q: [mutu], w: [warna] },
    });
    const { itemIds } = (await h.runInventory(
      'addItems',
      { items: [row('Ori', 'Hitam'), row('KW', 'Hitam'), row('KW', 'Biru'), row('Ori', 'Biru')] },
      h.storeOwnerId,
    )) as { itemIds: string[] };
    const products = await Promise.all(
      itemIds.map(
        async (itemId) =>
          (await h.queryInventory('getItem', { itemId }, h.ownerId)).rows[0]!['productId'],
      ),
    );
    expect(products).toEqual([expect.any(String), expect.any(String), products[1], products[0]]);
    expect(products[1]).not.toBe(products[0]);
  });

  test('typed names join by what is left without the option', async () => {
    const { add } = await setup(7606);
    const [a, b] = await add([
      { name: 'Case motif Hitam', values: { w: ['Hitam'] } },
      { name: 'Case motif Biru', values: { w: ['Biru'] } },
    ]);
    expect(b!['productId']).toBe(a!['productId']);
  });
});

test('sameItems finds active items by name or barcode, whatever the case', async () => {
  const h = await harness(7607);
  await h.runInventory(
    'addItems',
    { items: [{ name: 'Lem B7000', barcode: 'ABC1' }, { name: 'Obeng' }] },
    h.storeOwnerId,
  );
  const ask = async (names: string[], barcodes: string[]) =>
    (await h.queryInventory('sameItems', { names, barcodes }, h.ownerId)).rows.map(
      (row) => row['name'],
    );
  expect(await ask(['lem b7000'], [])).toEqual(['Lem B7000']);
  expect(await ask([], ['abc1'])).toEqual(['Lem B7000']);
  expect(await ask(['Lem'], ['x'])).toEqual([]);
});

const CATEGORY: CategoryRow = {
  id: 'cat-lcd',
  ...LCD,
  archived: false,
} as unknown as CategoryRow;

function ctx(overrides: Partial<RowContext> = {}): RowContext {
  const known = new Map([
    ['q\u0000oem', 'OEM'],
    ['x\u0000+ frame', '+ frame'],
    ['tag\u0000laris', 'Laris'],
  ]);
  return {
    category: CATEGORY,
    columns: bulkColumns(CATEGORY, ALL),
    spelling: (facet, value) => known.get(`${facet}\u0000${value.toLowerCase()}`),
    fit: (typed) =>
      typed.toLowerCase() === 'galaxy a14'
        ? { exact: { brand: 'Samsung', model: 'Galaxy A14' }, near: null }
        : { exact: null, near: { brand: 'Samsung', model: 'Galaxy A15' } },
    strict: true,
    ...overrides,
  };
}

describe('reading a row of the sheet', () => {
  test('what a piece cost and each price, however the sheet writes the amount', () => {
    expect(
      ['35.000', 'Rp 35.000', '35,000', '35000,00', '35.000,00', '35000'].map(readAmount),
    ).toEqual([35_000, 35_000, 35_000, 35_000, 35_000, 35_000]);
    expect(readAmount('1.250.000')).toBe(1_250_000);
    expect(['35rb', '-5', '35.00.0', '3,5', ''].map(readAmount)).toEqual([
      null,
      null,
      null,
      null,
      null,
    ]);
    const row = readRow(
      { name: 'LCD A', stock: '2', cost: '100.000', 'price.umum': '90.000', 'price.reseller': '' },
      ctx(),
    );
    expect(row.item).toMatchObject({
      unitCost: 100_000,
      prices: [{ categoryId: 'umum', price: 90_000 }],
    });
    // Under what it cost: said, still allowed.
    expect(row.problems['price.umum']).toMatchObject({ tone: 'warning' });
    expect(row.ready).toBe(true);
  });

  test('a cost with no stock and a price of Rp 0 stop the row', () => {
    const row = readRow({ name: 'LCD A', cost: '100.000', 'price.umum': '0' }, ctx());
    expect(row.ready).toBe(false);
    expect(row.problems['cost']).toMatchObject({ tone: 'danger' });
    expect(row.problems['price.umum']).toMatchObject({ tone: 'danger' });
  });

  test('a column per field in the category order, then name, codes, labels and stock', () => {
    expect(bulkColumns(CATEGORY, ALL).map((c) => c.id)).toEqual([
      'fits',
      'field.q',
      'field.x',
      'name',
      'code',
      'barcode',
      'tags',
      'stock',
      'cost',
      'price.umum',
      'price.reseller',
    ]);
    expect(
      bulkColumns(null, { count: false, cost: true, priceCategories: [] }).map((c) => c.id),
    ).toEqual(['name', 'fits', 'code', 'barcode', 'tags']);
  });

  test('a price column is found by its category’s name alone, Umum’s too', () => {
    const umum = bulkColumns(null, ALL).find((column) => column.id === 'price.umum');
    expect(umum?.aliases).toEqual(['Umum', 'Harga jual', 'Harga']);
  });

  test('builds the name from the fields, spelling values as the category does', () => {
    const row = readRow(
      {
        fits: 'galaxy a14',
        'field.q': 'oem',
        'field.x': '+ Frame; + frame',
        tags: 'laris',
        stock: '1.200',
      },
      ctx(),
    );
    expect(row.ready).toBe(true);
    expect(row.builtName).toBe('LCD Samsung Galaxy A14 OEM + frame');
    expect(row.item).toMatchObject({
      nameAuto: true,
      name: '',
      values: { q: ['OEM'], x: ['+ frame'] },
      tags: ['Laris'],
      fits: [{ brand: 'Samsung', model: 'Galaxy A14' }],
      counted: 1200,
    });
  });

  test('a typed name wins over the format', () => {
    const row = readRow({ 'field.q': 'KW', name: 'LCD A14 copotan' }, ctx());
    expect(row.item).toMatchObject({ nameAuto: false, name: 'LCD A14 copotan' });
  });

  test('a phone the catalog lacks is kept as typed, with the closest one suggested', () => {
    const row = readRow({ fits: 'A15 baru', 'field.q': 'OEM' }, ctx());
    expect(row.ready).toBe(true);
    expect(row.item.fits).toEqual([{ brand: '', model: 'A15 baru' }]);
    expect(row.problems['fits']).toMatchObject({ tone: 'warning' });
    expect(row.problems['fits']!.message).toContain('Samsung Galaxy A15');
  });

  test('a stock that is not a whole number stops the row', () => {
    const row = readRow({ 'field.q': 'OEM', stock: '2,5' }, ctx());
    expect(row.ready).toBe(false);
    expect(row.problems['stock']).toMatchObject({ tone: 'danger' });
  });

  test('stock reads as Excel writes it: thousands and trailing zeros', () => {
    const counted = (stock: string) => readRow({ 'field.q': 'OEM', stock }, ctx()).item.counted;
    expect(['1.500', '10,0', '10.00', '1.250.000', ' 7 '].map(readCount)).toEqual([
      1500, 10, 10, 1_250_000, 7,
    ]);
    expect(['1.5', '2,5', '-1', 'habis'].map(readCount)).toEqual([null, null, null, null]);
    // Two, or two thousand: asked again, never guessed.
    expect(['2,000', '12.0000', '1,500'].map(readCount)).toEqual([null, null, null]);
    expect(counted('1.500')).toBe(1500);
  });

  test('a barcode Excel cut to a power of ten stops the row', () => {
    for (const barcode of ['8,99123E+12', '8.99123E+12', '9E+12']) {
      const row = readRow({ 'field.q': 'OEM', barcode }, ctx());
      expect(row.ready).toBe(false);
      expect(row.problems['barcode']).toMatchObject({ tone: 'danger' });
    }
    expect(readRow({ 'field.q': 'OEM', barcode: '8991234567890' }, ctx()).ready).toBe(true);
  });

  test('a row with only codes or stock has no name yet, so it does not save as “LCD”', () => {
    const row = readRow({ code: 'X1', stock: '3' }, ctx());
    expect(row).toMatchObject({ builtName: '', ready: false });
    expect(row.problems['name']).toMatchObject({ tone: 'danger' });
  });

  test('names and barcodes said twice, or already listed, are marked without stopping the row', () => {
    const read = [
      { name: 'Lem B7000', barcode: '1' },
      { name: 'lem  b7000' },
      { name: 'Obeng', barcode: '1' },
      { name: 'Pinset' },
    ].map((cells) => readRow(cells, ctx({ category: null, columns: bulkColumns(null, ALL) })));
    const marked = markRepeats(read, [{ id: 'p', name: 'PINSET', barcode: null }]);
    expect(marked.map((row) => Object.keys(row.problems))).toEqual([
      [],
      ['name'],
      ['barcode'],
      ['name'],
    ]);
    expect(marked[1]!.problems['name']!.message).toContain('1');
    expect(marked[3]!.problems['name']!.message).toContain('PINSET');
    expect(marked.every((row) => row.ready)).toBe(true);
  });

  test('a missing name is said only once saving was tried', () => {
    const cells = { code: 'X1' };
    expect(
      readRow(cells, ctx({ category: null, columns: bulkColumns(null, ALL), strict: false })),
    ).toMatchObject({ ready: false, problems: {} });
    expect(
      readRow(cells, ctx({ category: null, columns: bulkColumns(null, ALL) })).problems['name'],
    ).toMatchObject({ tone: 'danger' });
  });

  test('an empty row is not filled, and lists split on commas and semicolons', () => {
    expect(readRow({ name: '  ' }, ctx()).filled).toBe(false);
    expect(splitList(' a , b;; c ')).toEqual(['a', 'b', 'c']);
  });
});

test('a phone cell offers the phone typed before its look-alikes, and no comma in a name', async () => {
  const phone = (brand: string, model: string) => ({ key: model, brand, model, caption: brand });
  const search = () =>
    Promise.resolve([
      phone('Samsung', 'Galaxy A14 5G'),
      phone('Samsung', 'Galaxy A14'),
      phone('Samsung', 'Galaxy A15'),
    ]);
  const offered = async (typed: string) =>
    (await suggestModels(search, typed)).map((option) => option.value);
  // However staff wrote it, and never another model number.
  for (const typed of ['a14', 'samsung a14', 'Galaxy A14']) {
    expect(await offered(typed)).toEqual(['Samsung Galaxy A14', 'Samsung Galaxy A14 5G']);
  }
  // Only the phone typed is taken by Enter alone; a near one has to be picked.
  const close = async (typed: string) =>
    (await suggestModels(search, typed)).map((option) => option.close);
  expect(await close('a14')).toEqual([false, true]);
  expect(await close('samsung a')).toEqual([true, true, true]);
  // Two makers' A5: neither is taken for the other, while it is typed or once it is read.
  const a5 = () => Promise.resolve([phone('Oppo', 'A5'), phone('Lenovo', 'A5')]);
  expect((await suggestModels(a5, 'a5')).map((option) => option.close)).toEqual([true, true]);
  expect((await lookUpFit(a5, 'a5')).exact).toBeNull();
  expect((await lookUpFit(a5, 'lenovo a5')).exact).toEqual({ brand: 'Lenovo', model: 'A5' });
  // A comma would end the phone in its cell and make two of it.
  const [y51] = await suggestModels(
    () => Promise.resolve([phone('vivo', 'Y51 (2020, September)')]),
    'y51',
  );
  expect(y51).toMatchObject({ value: 'vivo Y51 (2020 September)' });
  expect(splitList(y51!.value)).toHaveLength(1);
});

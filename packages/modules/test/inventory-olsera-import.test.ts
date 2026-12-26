// Importing an Olsera product list (agreed 2026-12-09): the export is read, matched against
// Barang, previewed, and only then saved; running it again adds nothing twice and never
// overwrites stock this store already holds.
import { strToU8 } from 'fflate';
import { afterEach, describe, expect, test } from 'vitest';

import { DomainError } from '@bolusi/core';

import type { CategoryRow } from '../src/inventory/queries.js';
import { readOlseraSheet, olseraNumber, type OlseraProduct } from '../src/inventory/olsera.js';
import {
  planImport,
  type ImportMatchItem,
  type PlanAbilities,
  type PlanInput,
} from '../src/inventory/olsera-plan.js';
import { xlsxFromRows } from '../src/inventory/demo-olsera.js';
import { readXlsxRows, XlsxReadError } from '../src/shared/xlsx.js';
import { openRepairHarness, type RepairHarness } from './support/repair-harness.js';

const open: RepairHarness[] = [];
afterEach(async () => {
  for (const h of open.splice(0)) await h.close();
});

async function harness(seed: number): Promise<RepairHarness> {
  const h = await openRepairHarness(seed);
  open.push(h);
  return h;
}

/** A small .xlsx as Excel writes one: shared strings, numbers, an inline string, a gap. */
const xlsx = xlsxFromRows;

const HEADER = [
  'Nama Produk',
  'Variant',
  'Kategori',
  'SKU',
  'Barcode',
  'Qty Stok',
  'Harga Beli',
  'Harga Jual di Toko',
  'Harga Jual Online',
];

describe('reading the export', () => {
  test('an .xlsx reads as rows of text, numbers as Excel stores them', () => {
    const rows = readXlsxRows(
      xlsx([
        ['Nama', null, 'Harga'],
        ['inline:LCD A & B', 'x', 91047.62],
      ]),
    );
    expect(rows).toEqual([
      ['Nama', '', 'Harga'],
      ['LCD A & B', 'x', '91047.62'],
    ]);
    expect(() => readXlsxRows(strToU8('Nama;Harga'))).toThrow(XlsxReadError);
  });

  test('numbers read raw or as Indonesian text', () => {
    expect(olseraNumber('91047.62')).toBe(91047.62);
    expect(olseraNumber('91.047,62')).toBe(91047.62);
    expect(olseraNumber('Rp 65.000')).toBe(65000);
    expect(olseraNumber('-50')).toBe(-50);
    expect(olseraNumber('1,250,000')).toBe(1250000);
    expect(olseraNumber('250,000')).toBe(250000);
    expect(olseraNumber('1,500')).toBe(1500);
    expect(olseraNumber('12,5')).toBe(12.5);
    expect(olseraNumber('-')).toBeNull();
    expect(olseraNumber('Habis')).toBeNull();
  });

  test('variants join their product; a header below a title row is found', () => {
    const sheet = readOlseraSheet(
      readXlsxRows(
        xlsx([
          ['Daftar Produk Otto Sparepart'],
          HEADER,
          ['LCD Oppo A5S', null, 'SPAREPART', 'L1', '899', 3, 81000, 83000, 83000],
          ['Keypad Oppo F3', 'Black', 'SPAREPART', 'K1', null, 45, 1898, 10000, 0],
          ['Keypad Oppo F3', 'Gold', 'SPAREPART', 'K2', null, -2, 2250, 12000, 10000],
          [null, null, null, null, null, null, null, null, null],
          ['Obeng', null, 'TOOL SERVICE', null, null, 0, 0, 0, 0],
        ]),
      ),
    );
    expect(sheet.problem).toBeNull();
    expect(sheet.products.map((p) => [p.name, p.category, p.variants.length])).toEqual([
      ['LCD Oppo A5S', 'SPAREPART', 1],
      ['Keypad Oppo F3', 'SPAREPART', 2],
      ['Obeng', 'TOOL SERVICE', 1],
    ]);
    const [black, gold] = sheet.products[1]!.variants;
    expect(black).toMatchObject({
      label: 'Black',
      sku: 'K1',
      qty: 45,
      cost: 1898,
      price: 10000,
      row: 4,
    });
    expect(gold).toMatchObject({ label: 'Gold', qty: -2, cost: 2250, price: 12000 });
    expect(sheet.products[2]!.variants[0]).toMatchObject({ cost: null, price: null });
  });

  test('a sheet without a product column says so', () => {
    expect(readOlseraSheet([['Tanggal', 'Total']]).problem).toBe('noHeader');
    expect(readOlseraSheet([HEADER]).problem).toBe('noRows');
  });
});

const ALL: PlanAbilities = { count: true, cost: true, listPrices: true, storePrices: true };

const variant = (over: Partial<OlseraProduct['variants'][number]> = {}) => ({
  label: null,
  sku: null,
  barcode: null,
  qty: 0,
  cost: null,
  price: null,
  row: 2,
  ...over,
});

const product = (
  name: string,
  variants: OlseraProduct['variants'],
  category: string | null = 'SPAREPART',
): OlseraProduct => ({ name, category, variants });

function plan(over: Partial<PlanInput> & Pick<PlanInput, 'products'>) {
  return planImport({
    items: [],
    categories: [],
    chosen: new Map(),
    prices: new Map(),
    abilities: ALL,
    ...over,
  });
}

describe('the preview', () => {
  test('new products are added with stock, cost and price; minus stock lands as 0', () => {
    const p = plan({
      products: [
        product('LCD Oppo A5S', [variant({ qty: 3, cost: 81000, price: 83000, barcode: '899' })]),
        product('Bat Sam A10', [variant({ qty: -50, cost: 84500, price: 86000 })]),
      ],
    });
    expect(p.counts).toEqual({ add: 2, here: 0, skip: 0, noted: 1 });
    expect(p.lines[0]!.units[0]).toMatchObject({
      action: 'add',
      counted: 3,
      unitCost: 81000,
      listPrice: 83000,
      barcode: '899',
    });
    expect(p.lines[1]!.units[0]).toMatchObject({
      counted: 0,
      unitCost: null,
      notes: ['minusStock'],
    });
    // A new Olsera category becomes a new Barang category of that name.
    expect(p.categories).toEqual([
      {
        name: 'SPAREPART',
        products: 2,
        withVariants: 0,
        choice: { kind: 'new', name: 'SPAREPART' },
      },
    ]);
  });

  test('variants become options with the shared price on the product', () => {
    const p = plan({
      products: [
        product('Keypad Oppo A83', [
          variant({ label: 'Gold', qty: 24, price: 10000 }),
          variant({ label: 'Black', qty: 4, price: 10000 }),
          variant({ label: 'Red', qty: 1, price: 12000 }),
        ]),
      ],
    });
    const line = p.lines[0]!;
    expect(line.asOptions).toBe(true);
    expect(line.productPrice).toBe(10000);
    expect(line.units.map((u) => [u.label, u.name, u.listPrice])).toEqual([
      ['Gold', 'Keypad Oppo A83 Gold', null],
      ['Black', 'Keypad Oppo A83 Black', null],
      ['Red', 'Keypad Oppo A83 Red', 12000],
    ]);
  });

  test('a category that keeps no options makes each variant its own item', () => {
    const plain: CategoryRow = {
      id: 'cat-plain',
      name: 'Sparepart',
      isPart: true,
      service: false,
      fields: [],
      nameFormat: '',
      archived: false,
    };
    const p = plan({
      products: [
        product('Kabel Logon', [variant({ label: 'MICRO' }), variant({ label: 'TIPE C' })]),
      ],
      categories: [plain],
    });
    // The same name, compared loosely, picks the existing category.
    expect(p.categories[0]!.choice).toEqual({ kind: 'existing', categoryId: 'cat-plain' });
    expect(p.lines[0]!.asOptions).toBe(false);
    expect(p.lines[0]!.units.map((u) => [u.name, u.notes])).toEqual([
      ['Kabel Logon MICRO', ['variantsApart', 'noPrice']],
      ['Kabel Logon TIPE C', ['variantsApart', 'noPrice']],
    ]);
  });

  const listed = (over: Partial<ImportMatchItem> & Pick<ImportMatchItem, 'id' | 'name'>) => ({
    barcode: null,
    productId: null,
    categoryId: null,
    optionLabel: null,
    stockedHere: false,
    archived: false,
    ...over,
  });

  test('a barcode several rows share matches none of them: names do', () => {
    const p = plan({
      products: [
        product('Kabel A', [variant({ barcode: '000', qty: 1 })]),
        product('Kabel B', [variant({ barcode: '000', qty: 2 })]),
      ],
      items: [listed({ id: 'a', name: 'Kabel A', barcode: '000' })],
    });
    expect(p.lines.map((l) => l.units[0]!.itemId)).toEqual(['a', null]);
  });

  test('two rows of one item: the second is skipped, its stock and price never land', () => {
    const p = plan({
      products: [
        product('Kabel A', [variant({ qty: 1 })]),
        product('kabel a', [variant({ qty: 9 })]),
      ],
      items: [listed({ id: 'a', name: 'Kabel A' })],
    });
    expect(p.lines.map((l) => [l.units[0]!.action, l.units[0]!.counted])).toEqual([
      ['here', 1],
      ['skip', 0],
    ]);
    expect(p.lines[1]!.units[0]!.notes).toContain('twice');
  });

  test('an archived match waits, unless an active item matches too', () => {
    const old = listed({ id: 'old', name: 'Kabel A', archived: true });
    const products = [product('Kabel A', [variant({ qty: 1 })])];
    const only = plan({ products, items: [old] }).lines[0]!.units[0]!;
    expect([only.action, only.notes.includes('archived')]).toEqual(['skip', true]);
    const both = plan({ products, items: [old, listed({ id: 'new', name: 'Kabel A' })] });
    expect(both.lines[0]!.units[0]).toMatchObject({ action: 'here', itemId: 'new' });
  });

  test('a name longer than Barang keeps is matched again as it was cut', () => {
    const long = `Kabel ${'x'.repeat(230)}`;
    const p = plan({
      products: [product(long, [variant({ qty: 1 })])],
      items: [listed({ id: 'a', name: long.slice(0, 200), stockedHere: true })],
    });
    expect(p.lines[0]!.units[0]).toMatchObject({ action: 'skip', itemId: 'a' });
  });

  test('variants that carry one factory barcode are all added', () => {
    const p = plan({
      products: [
        product('Case', [
          variant({ label: 'Hitam', barcode: '77' }),
          variant({ label: 'Biru', barcode: '77' }),
        ]),
      ],
    });
    expect(p.lines.flatMap((l) => l.units).map((u) => u.action)).toEqual(['add', 'add']);
  });

  test('a match this store already stocks is skipped; one it never stocked takes stock here', () => {
    const items: ImportMatchItem[] = [
      {
        id: 'a',
        name: 'LCD Oppo A5S',
        barcode: null,
        productId: null,
        categoryId: null,
        optionLabel: null,
        stockedHere: true,
        archived: false,
      },
      {
        id: 'b',
        name: 'Batere lain',
        barcode: '2802039',
        productId: null,
        categoryId: null,
        optionLabel: null,
        stockedHere: false,
        archived: false,
      },
    ];
    const p = plan({
      products: [
        product('lcd  oppo a5s', [variant({ qty: 9, price: 83000 })]),
        product('BAT HEISTON VIVO Y30', [
          variant({ qty: 1, cost: 70000, price: 120000, barcode: '2802039' }),
        ]),
      ],
      items,
      prices: new Map([['b', { price: 110000, listed: true }]]),
    });
    expect(p.lines.map((l) => l.units[0]!.action)).toEqual(['skip', 'here']);
    // The list keeps its price; this store sells at its own.
    expect(p.lines[1]!.units[0]).toMatchObject({
      itemId: 'b',
      counted: 1,
      unitCost: 70000,
      listPrice: null,
      storePrice: 120000,
    });
  });

  test('the same product twice in one file is added once', () => {
    const p = plan({
      products: [
        product('Obeng Plus', [variant({ qty: 2 })]),
        product('OBENG PLUS', [variant({ qty: 3 })]),
      ],
    });
    expect(p.lines.map((l) => [l.units[0]!.action, l.units[0]!.notes])).toEqual([
      ['add', ['noPrice']],
      ['skip', ['noPrice', 'twice']],
    ]);
  });

  test('what the importer may not do is left out of the plan', () => {
    const p = plan({
      products: [product('LCD', [variant({ qty: 3, cost: 81000, price: 83000 })])],
      abilities: { count: true, cost: false, listPrices: false, storePrices: false },
    });
    expect(p.lines[0]!.units[0]).toMatchObject({ counted: 3, unitCost: null, listPrice: null });
  });
});

describe('an import by a store owner, who keeps only this store’s prices', () => {
  const abilities: PlanAbilities = { ...ALL, listPrices: false };

  test('new items and options are priced in the store', () => {
    const p = plan({
      products: [
        product('LCD Oppo A5S', [variant({ qty: 3, price: 83000 })]),
        product('Keypad Oppo A83', [
          variant({ label: 'Gold', price: 10000 }),
          variant({ label: 'Red', price: 12000 }),
        ]),
      ],
      abilities,
    });
    expect(p.lines[1]!.productPrice).toBeNull();
    expect(p.lines.flatMap((l) => l.units.map((u) => [u.listPrice, u.storePrice]))).toEqual([
      [null, 83000],
      [null, 10000],
      [null, 12000],
    ]);
  });

  test('a match with no price yet gets one here; one that sells at it already does not', () => {
    const match = (id: string, name: string): ImportMatchItem => ({
      id,
      name,
      barcode: null,
      productId: null,
      categoryId: null,
      optionLabel: null,
      stockedHere: false,
      archived: false,
    });
    const p = plan({
      products: [
        product('LCD A', [variant({ qty: 1, price: 83000 })]),
        product('LCD B', [variant({ qty: 1, price: 90000 })]),
      ],
      items: [match('a', 'LCD A'), match('b', 'LCD B')],
      prices: new Map([['b', { price: 90000, listed: false }]]),
      abilities,
    });
    expect(p.lines.map((l) => l.units[0]!.storePrice)).toEqual([83000, null]);
  });
});

describe('saving the import', () => {
  test('items, options, stock, cost and prices land; running it again adds nothing', async () => {
    const h = await harness(91);
    const { categoryId } = (await h.runInventory(
      'addCategory',
      {
        name: 'SPAREPART',
        isPart: true,
        fields: [{ id: 'varian', label: 'Varian', kind: 'one', options: [], stocked: true }],
        nameFormat: 'SPAREPART {Varian}',
      },
      h.ownerId,
    )) as { categoryId: string };
    const products = [
      product('LCD Oppo A5S', [variant({ qty: 3, cost: 81000, price: 83000, barcode: '899' })]),
      product('Keypad Oppo F3', [
        variant({ label: 'Black', qty: 45, cost: 1898, price: 10000 }),
        variant({ label: 'Gold', qty: 9, cost: 2250, price: 12000 }),
      ]),
    ];
    const first = plan({
      products,
      categories: [
        {
          id: categoryId,
          name: 'SPAREPART',
          isPart: true,
          service: false,
          fields: [],
          nameFormat: '',
          archived: false,
        },
      ].map((c) => ({
        ...c,
        fields: [
          { id: 'varian', label: 'Varian', kind: 'one' as const, options: [], stocked: true },
        ],
      })),
    });
    const lines = first.lines.map((line) => ({
      categoryId,
      asOptions: line.asOptions,
      joinProductId: line.joinProductId,
      productPrice: line.productPrice,
      units: line.units.map((u) => ({
        itemId: u.itemId,
        name: u.name,
        code: u.code,
        barcode: u.barcode,
        label: line.asOptions ? u.label : null,
        counted: u.counted,
        unitCost: u.unitCost,
        listPrice: u.listPrice,
        storePrice: u.storePrice,
      })),
    }));
    const { itemIds } = (await h.runInventory('importItems', { lines }, h.ownerId)) as {
      itemIds: string[];
    };
    expect(itemIds).toHaveLength(3);

    const stock = async (itemId: string) =>
      (await h.queryInventory('getItem', { itemId }, h.ownerId)).rows[0]!;
    const [lcd, black, gold] = await Promise.all(itemIds.map(stock));
    expect([lcd!['name'], lcd!['onHand'], lcd!['barcode']]).toEqual(['LCD Oppo A5S', 3, '899']);
    expect(black!['productId']).toBe(gold!['productId']);
    expect([black!['values'], gold!['onHand']]).toEqual([{ varian: ['Black'] }, 9]);
    const cost = (await h.queryInventory('itemCost', { itemId: itemIds[0]! }, h.ownerId)).rows[0]!;
    expect(cost['average']).toBe(81000);

    const umum = async (itemId: string) =>
      (await h.salesQuery('itemPrices', { itemIds: [itemId] }, h.ownerId)).rows[0]!.prices[0]!
        .price;
    expect(await Promise.all(itemIds.map(umum))).toEqual([83000, 10000, 12000]);

    // Again, now that Barang has them: nothing is added and this store's stock stays.
    const matches = (await h.queryInventory('importMatches', {}, h.ownerId)).rows;
    const again = plan({
      products,
      items: matches.map((row) => ({
        id: row.id,
        name: row.name,
        barcode: row.barcode,
        productId: row.productId,
        categoryId: row.categoryId,
        optionLabel: row.values['varian']?.[0] ?? null,
        stockedHere: row.stockedHere,
        archived: row.archived,
      })),
    });
    expect(again.counts).toMatchObject({ add: 0, here: 0, skip: 3 });
  });

  test('an item imported into a Jasa category comes in with its price and no stock', async () => {
    const h = await harness(93);
    const { categoryId } = (await h.runInventory(
      'addCategory',
      { name: 'Jasa', isPart: false, service: true, fields: [], nameFormat: 'Jasa' },
      h.ownerId,
    )) as { categoryId: string };
    const { itemIds } = (await h.runInventory(
      'importItems',
      {
        lines: [
          {
            categoryId,
            asOptions: false,
            joinProductId: null,
            productPrice: null,
            units: [
              {
                itemId: null,
                name: 'Pasang tempered glass',
                code: null,
                barcode: null,
                label: null,
                counted: 5,
                unitCost: null,
                listPrice: 10000,
                storePrice: null,
              },
            ],
          },
        ],
      },
      h.ownerId,
    )) as { itemIds: string[] };
    const item = (await h.queryInventory('getItem', { itemId: itemIds[0]! }, h.ownerId)).rows[0]!;
    expect([item['service'], item['onHand']]).toEqual([true, 0]);
    const prices = (await h.salesQuery('itemPrices', { itemIds }, h.ownerId)).rows[0]!.prices;
    expect(prices[0]!.price).toBe(10000);
  });

  test('a store owner, who may not set list prices, cannot slip one in', async () => {
    const h = await harness(92);
    const err = await h
      .runInventory(
        'importItems',
        {
          lines: [
            {
              categoryId: null,
              asOptions: false,
              joinProductId: null,
              productPrice: null,
              units: [
                {
                  itemId: null,
                  name: 'LCD Oppo A5S',
                  code: null,
                  barcode: null,
                  label: null,
                  counted: 3,
                  unitCost: 81000,
                  listPrice: 83000,
                  storePrice: null,
                },
              ],
            },
          ],
        },
        h.storeOwnerId,
      )
      .then(
        () => null,
        (e: unknown) => e,
      );
    expect(err).toBeInstanceOf(DomainError);
    expect((err as DomainError).code).toBe('PERMISSION_DENIED');
    // All or none: the item did not land without its price.
    expect((await h.queryInventory('importMatches', {}, h.ownerId)).rows).toHaveLength(0);
  });
});

// Products with options (product-scope.md, "POS: selling goods"): a softcase's colours are options
// of one product, each an item with its own stock. A category marks one field "stok per pilihan";
// every option names one value of it, no two options of a product hold the same value, and an
// option sells at the product's prices unless it has its own.
import { afterEach, describe, expect, test } from 'vitest';

import { DomainError, refusalKeyOf } from '@bolusi/core';

import { categoryProblem, type CategoryField } from '../src/inventory/categories.js';
import { movedDetails, losingValues, sameStockedField } from '../src/inventory/item-bulk.js';
import { itemDetails, type CategoryRow, type ItemDetailRow } from '../src/inventory/queries.js';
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

async function expectRefused(p: Promise<unknown>, refusal: string): Promise<void> {
  const err = await p.then(
    () => new Error(`expected ${refusal}, but the call resolved`),
    (e: unknown) => e,
  );
  expect(err).toBeInstanceOf(DomainError);
  expect(refusalKeyOf(err)).toBe(refusal);
}

const CASE_FIELDS: CategoryField[] = [
  { id: 'hp', label: 'HP', kind: 'phones', options: [] },
  { id: 'warna', label: 'Warna', kind: 'one', options: ['Hitam', 'Biru'], stocked: true },
];

const CASES = {
  name: 'Softcase',
  isPart: false,
  fields: CASE_FIELDS,
  nameFormat: 'Softcase {HP} {Warna}',
};

/** A product id: never an item's own id. */
const PRODUCT = '01920000-0000-7000-8000-00000000c0de';
const IPHONE = [{ brand: 'Apple', model: 'iPhone 13' }];

async function setup(seed: number) {
  const h = await harness(seed);
  const categoryId = (
    (await h.runInventory('addCategory', CASES, h.ownerId)) as { categoryId: string }
  ).categoryId;
  const option = async (warna: string, productId: string | null = PRODUCT) =>
    (
      (await h.runInventory(
        'addItem',
        { nameAuto: true, categoryId, values: { warna: [warna] }, fits: IPHONE, productId },
        h.ownerId,
      )) as { itemId: string }
    ).itemId;
  return { h, categoryId, option };
}

describe('a category’s stocked field', () => {
  test('holds one value, and a category has at most one', () => {
    const many: CategoryField = {
      id: 'm',
      label: 'Bonus',
      kind: 'many',
      options: [],
      stocked: true,
    };
    expect(categoryProblem({ ...CASES, fields: [...CASE_FIELDS, many] })).toBe(
      'more than one stocked field',
    );
    expect(
      categoryProblem({ ...CASES, fields: [CASE_FIELDS[0]!, many], nameFormat: 'Softcase' }),
    ).toBe('a stocked field holds one value');
    expect(categoryProblem(CASES)).toBeNull();
  });
});

describe('options of a product', () => {
  test('each colour is its own item, named by the format, sharing the product', async () => {
    const { h, option } = await setup(61);
    const hitam = await option('Hitam');
    const biru = await option('Biru');
    const rows = await Promise.all(
      [hitam, biru].map(
        async (itemId) => (await h.queryInventory('getItem', { itemId }, h.ownerId)).rows[0]!,
      ),
    );
    expect(rows.map((row) => [row['name'], row['productId']])).toEqual([
      ['Softcase Apple iPhone 13 Hitam', PRODUCT],
      ['Softcase Apple iPhone 13 Biru', PRODUCT],
    ]);
  });

  test('two options of one product never hold the same value; an archived one frees it', async () => {
    const { h, option } = await setup(62);
    const hitam = await option('Hitam');
    await expectRefused(option('hitam'), 'inventory.refusal.optionTaken');
    const row = (await h.queryInventory('getItem', { itemId: hitam }, h.ownerId)).rows[0]!;
    await h.runInventory(
      'editItem',
      {
        itemId: hitam,
        archived: true,
        nameAuto: true,
        categoryId: row['categoryId'],
        values: row['values'],
        fits: IPHONE,
      },
      h.ownerId,
    );
    await option('Hitam');
  });

  test('an option needs a category with a stocked field, one value of it, and a fresh product id', async () => {
    const { h, option } = await setup(63);
    await expectRefused(
      h.runInventory('addItem', { name: 'Softcase polos', productId: PRODUCT }, h.ownerId),
      'inventory.refusal.optionInvalid',
    );
    const lcd = (
      (await h.runInventory(
        'addCategory',
        { name: 'LCD', isPart: true, fields: [], nameFormat: 'LCD' },
        h.ownerId,
      )) as { categoryId: string }
    ).categoryId;
    await expectRefused(
      h.runInventory('addItem', { name: 'LCD', categoryId: lcd, productId: PRODUCT }, h.ownerId),
      'inventory.refusal.optionInvalid',
    );
    const lone = await option('Hitam', null);
    await expectRefused(option('Biru', lone), 'inventory.refusal.optionInvalid');
  });

  test('an edit that leaves productId out keeps the item an option', async () => {
    const { h, option } = await setup(64);
    const hitam = await option('Hitam');
    const before = (await h.queryInventory('getItem', { itemId: hitam }, h.ownerId)).rows[0]!;
    await h.runInventory(
      'editItem',
      {
        itemId: hitam,
        archived: false,
        nameAuto: true,
        categoryId: before['categoryId'],
        values: before['values'],
        fits: [{ brand: 'Apple', model: 'iPhone 14' }],
      },
      h.ownerId,
    );
    const row = (await h.queryInventory('getItem', { itemId: hitam }, h.ownerId)).rows[0]!;
    expect([row['name'], row['productId']]).toEqual(['Softcase Apple iPhone 14 Hitam', PRODUCT]);
  });
});

describe('an option’s sell prices', () => {
  test('follow the product, and an option’s own price stands over it', async () => {
    const { h, option } = await setup(65);
    const hitam = await option('Hitam');
    const biru = await option('Biru');
    await h.sales(
      'setPrices',
      { itemId: PRODUCT, prices: [{ categoryId: h.tenantId, price: 35_000 }] },
      h.ownerId,
    );
    await h.sales(
      'setPrices',
      { itemId: biru, prices: [{ categoryId: h.tenantId, price: 40_000 }] },
      h.ownerId,
    );
    const rows = (await h.salesQuery('itemPrices', { itemIds: [hitam, biru] }, h.cashierId)).rows;
    expect(rows.map((row) => (row['prices'] as { price: number }[])[0]!.price)).toEqual([
      35_000, 40_000,
    ]);
    // Each says which price is its own, so a screen can offer to follow the product again.
    expect(
      rows.map((row) => (row['prices'] as { optionList: number | null }[])[0]!.optionList),
    ).toEqual([null, 40_000]);
    // And what the product charges, for what an emptied own price falls back to.
    expect(
      rows.map((row) => (row['prices'] as { productPrice: number | null }[])[0]!.productPrice),
    ).toEqual([35_000, 35_000]);
  });

  test('a price for an id that is neither an item nor a product is refused', async () => {
    const { h } = await setup(66);
    await expectRefused(
      h.sales(
        'setPrices',
        {
          itemId: '01920000-0000-7000-8000-00000000dead',
          prices: [{ categoryId: h.tenantId, price: 35_000 }],
        },
        h.ownerId,
      ),
      'sales.refusal.itemNotFound',
    );
  });
});

describe('a product’s own prices', () => {
  test('follow the category’s rule, as its options do', async () => {
    const { h, categoryId, option } = await setup(70);
    const hitam = await option('Hitam');
    const { categoryIds } = (await h.sales(
      'setPriceCategories',
      {
        basis: null,
        umum: { name: 'Umum', bonLimit: 0 },
        others: [{ name: 'Reseller', bonLimit: 0 }],
      },
      h.ownerId,
    )) as { categoryIds: string[] };
    const reseller = categoryIds[0]!;
    await h.sales(
      'setPrices',
      { itemId: PRODUCT, prices: [{ categoryId: h.tenantId, price: 40_000 }] },
      h.ownerId,
    );
    await h.sales(
      'setPriceRules',
      { rules: [{ itemCategoryId: categoryId, rules: [{ categoryId: reseller, percent: 10 }] }] },
      h.ownerId,
    );
    const { rows } = await h.salesQuery('itemPrices', { itemIds: [PRODUCT, hitam] }, h.cashierId);
    expect(
      rows.map(
        (row) =>
          (row['prices'] as { categoryId: string; price: number }[]).find(
            (price) => price.categoryId === reseller,
          )!.price,
      ),
    ).toEqual([36_000, 36_000]);
  });
});

describe('the category’s stocked field', () => {
  test('stays while products have options in it, whatever names them', async () => {
    const { h, categoryId, option } = await setup(71);
    const plain = {
      ...CASES,
      categoryId,
      archived: false,
      fields: CASE_FIELDS.map(({ id, label, kind, options }) => ({ id, label, kind, options })),
    };
    const itemId = await option('Hitam');
    await expectRefused(
      h.runInventory('editCategory', plain, h.ownerId),
      'inventory.refusal.categoryHasOptions',
    );
    const other = { id: 'motif', label: 'Motif', kind: 'one', options: [], stocked: true };
    await expectRefused(
      h.runInventory(
        'editCategory',
        { ...plain, fields: [...plain.fields, other], nameFormat: 'Softcase {HP} {Motif}' },
        h.ownerId,
      ),
      'inventory.refusal.categoryHasOptions',
    );
    // The options gone from the list, the field may go too.
    const row = (await h.queryInventory('getItem', { itemId }, h.ownerId)).rows[0]!;
    await h.runInventory(
      'editItem',
      { itemId, ...itemDetails(row as never), archived: true },
      h.ownerId,
    );
    await h.runInventory('editCategory', { ...plain, name: 'Case' }, h.ownerId);
  });
});

describe('moving a product to another category', () => {
  /** The other category has its own field ids: only its label says it is the same field. */
  const FLIP = {
    name: 'Flip cover',
    isPart: false,
    fields: [
      { id: 'tipe', label: 'HP', kind: 'phones', options: [] },
      { id: 'c', label: 'warna', kind: 'one', options: [], stocked: true },
    ],
    nameFormat: 'Flip cover {HP} {warna}',
  };
  const read = async (h: RepairHarness, itemId: string) =>
    (await h.queryInventory('getItem', { itemId }, h.ownerId)).rows[0] as unknown as ItemDetailRow;
  const move = (h: RepairHarness, items: readonly ItemDetailRow[], target: CategoryRow) =>
    h.runInventory(
      'moveOptions',
      {
        categoryId: target.id,
        options: items.map((item) => {
          const { name, nameAuto, code, barcode, values, tags, fits } = movedDetails(item, target);
          return {
            name,
            nameAuto,
            code,
            barcode,
            values,
            tags,
            fits,
            itemId: item.id,
            archived: item.archived,
          };
        }),
      },
      h.ownerId,
    );

  test('its options go together, each the colour it was, at the product’s price', async () => {
    const { h, option } = await setup(74);
    const ids = [await option('Hitam'), await option('Biru')];
    await h.sales(
      'setPrices',
      { itemId: PRODUCT, prices: [{ categoryId: h.tenantId, price: 50_000 }] },
      h.ownerId,
    );
    const { categoryId } = (await h.runInventory('addCategory', FLIP, h.ownerId)) as {
      categoryId: string;
    };
    const target = (await h.queryInventory('listCategories', {}, h.ownerId)).rows.find(
      (row) => row['id'] === categoryId,
    ) as unknown as CategoryRow;
    const before = await Promise.all(ids.map((id) => read(h, id)));
    expect(before.every((item) => sameStockedField(item, target))).toBe(true);
    expect(losingValues(before, target)).toBe(0);

    await move(h, before, target);
    const after = await Promise.all(ids.map((id) => read(h, id)));
    expect(after.map((item) => [item.name, item.productId, item.categoryId, item.values])).toEqual([
      ['Flip cover Apple iPhone 13 Hitam', PRODUCT, categoryId, { c: ['Hitam'] }],
      ['Flip cover Apple iPhone 13 Biru', PRODUCT, categoryId, { c: ['Biru'] }],
    ]);
    const prices = (await h.salesQuery('itemPrices', { itemIds: ids }, h.ownerId)).rows as {
      prices: { price: number }[];
    }[];
    expect(prices.map((row) => row.prices[0]!.price)).toEqual([50_000, 50_000]);

    // Added offline in the old category, an option still belongs, and no value stands twice.
    expect((await read(h, await option('Merah'))).productId).toBe(PRODUCT);
    await expect(option('Hitam')).rejects.toBeInstanceOf(DomainError);

    // Batalkan: the same way back.
    await move(h, after, before[0]!.category!);
    expect((await Promise.all(ids.map((id) => read(h, id)))).map(itemDetails)).toEqual(
      before.map(itemDetails),
    );
  });

  test('a category without that field cannot keep them apart', async () => {
    const { h, option } = await setup(75);
    const item = await read(h, await option('Hitam'));
    const plain = { ...item.category!, id: 'plain', fields: [] };
    expect(sameStockedField(item, plain)).toBe(false);
    expect(sameStockedField(item, null)).toBe(false);
  });

  test('items of different products are never moved as one', async () => {
    const { h, option } = await setup(76);
    const one = await read(h, await option('Hitam'));
    const other = await read(h, await option('Biru', null));
    await expect(move(h, [one, other], one.category!)).rejects.toBeInstanceOf(DomainError);
  });
});

describe('adding options at once', () => {
  test('a typed product name goes before each option’s value', async () => {
    const { h, categoryId } = await setup(72);
    const { itemIds } = (await h.runInventory(
      'addOptions',
      {
        name: 'Case motif bunga',
        nameAuto: false,
        categoryId,
        options: [{ value: 'Hitam' }, { value: 'Biru' }],
      },
      h.ownerId,
    )) as { itemIds: string[] };
    const names = await Promise.all(
      itemIds.map(
        async (itemId) =>
          (await h.queryInventory('getItem', { itemId }, h.ownerId)).rows[0]!['name'],
      ),
    );
    expect(names).toEqual(['Case motif bunga Hitam', 'Case motif bunga Biru']);
  });

  test('one item per value shares a new product, each with its own count', async () => {
    const { h, categoryId } = await setup(67);
    const { itemIds, productId } = (await h.runInventory(
      'addOptions',
      {
        nameAuto: true,
        categoryId,
        fits: IPHONE,
        options: [
          { value: 'Hitam', counted: 4 },
          { value: 'Biru', counted: 0 },
        ],
      },
      h.ownerId,
    )) as { itemIds: string[]; productId: string };
    const rows = (await h.queryInventory('productOptions', { productIds: [productId] }, h.ownerId))
      .rows;
    expect(rows.map((row) => [row['id'], row['name'], row['onHand']])).toEqual([
      [itemIds[1], 'Softcase Apple iPhone 13 Biru', 0],
      [itemIds[0], 'Softcase Apple iPhone 13 Hitam', 4],
    ]);
  });

  test('a sell price given with new options is their product’s, on the list or the store', async () => {
    const { h, categoryId } = await setup(9290);
    const add = (values: string, extra: Record<string, unknown>, who = h.ownerId) =>
      h.runInventory(
        'addOptions',
        {
          nameAuto: true,
          categoryId,
          values: {},
          fits: [{ brand: 'Apple', model: values }],
          options: [{ value: 'Hitam' }, { value: 'Biru' }],
          prices: [{ categoryId: h.tenantId, price: 35_000 }],
          ...extra,
        },
        who,
      ) as Promise<{ itemIds: string[] }>;
    const sells = async (itemIds: string[]) =>
      (
        (await h.salesQuery('itemPrices', { itemIds }, h.ownerId)).rows as {
          prices: { price: number; optionList: number | null; storePrice: number | null }[];
        }[]
      ).map((row) => row.prices[0]!);

    const listed = await sells((await add('iPhone 13', {})).itemIds);
    expect(listed.map((row) => [row.price, row.optionList])).toEqual([
      [35_000, null],
      [35_000, null],
    ]);
    const { itemIds } = await add('iPhone 14', { priceList: 'store' }, h.storeOwnerId);
    expect((await sells(itemIds)).map((row) => row.price)).toEqual([35_000, 35_000]);

    // The business's list is the main owner's, and a joined option pays what its product does.
    await expect(add('iPhone 15', {}, h.storeOwnerId)).rejects.toMatchObject({
      code: 'PERMISSION_DENIED',
    });
    await expect(add('iPhone 13', { joinItemId: itemIds[0] })).rejects.toThrow();
  });

  test('one read lists the options of several products', async () => {
    const { h, categoryId } = await setup(70);
    const add = async (fits: typeof IPHONE, value: string) =>
      (
        (await h.runInventory(
          'addOptions',
          { nameAuto: true, categoryId, fits, options: [{ value }] },
          h.ownerId,
        )) as { productId: string }
      ).productId;
    const first = await add(IPHONE, 'Hitam');
    const second = await add(IPHONE, 'Biru');
    const rows = (
      await h.queryInventory('productOptions', { productIds: [first, second] }, h.ownerId)
    ).rows;
    expect(rows.map((row) => row['productId']).sort()).toEqual([first, second].sort());
  });

  test('joining an item that is no option yet makes it the product’s first', async () => {
    const { h, categoryId, option } = await setup(68);
    const lone = await option('Hitam', null);
    const { productId } = (await h.runInventory(
      'addOptions',
      { nameAuto: true, categoryId, fits: IPHONE, joinItemId: lone, options: [{ value: 'Biru' }] },
      h.ownerId,
    )) as { productId: string };
    const rows = (await h.queryInventory('productOptions', { productIds: [productId] }, h.ownerId))
      .rows;
    expect(rows.map((row) => row['name'])).toEqual([
      'Softcase Apple iPhone 13 Biru',
      'Softcase Apple iPhone 13 Hitam',
    ]);
    await expectRefused(
      h.runInventory(
        'addOptions',
        {
          nameAuto: true,
          categoryId,
          fits: IPHONE,
          joinItemId: lone,
          options: [{ value: 'biru' }],
        },
        h.ownerId,
      ),
      'inventory.refusal.optionTaken',
    );
  });

  test('the same value twice, or a category without a stocked field, is refused', async () => {
    const { h, categoryId } = await setup(69);
    await expectRefused(
      h.runInventory(
        'addOptions',
        { nameAuto: true, categoryId, options: [{ value: 'Hitam' }, { value: 'hitam ' }] },
        h.ownerId,
      ),
      'inventory.refusal.optionTaken',
    );
    await expectRefused(
      h.runInventory('addOptions', { name: 'Case', options: [{ value: 'Hitam' }] }, h.ownerId),
      'inventory.refusal.optionInvalid',
    );
  });
});

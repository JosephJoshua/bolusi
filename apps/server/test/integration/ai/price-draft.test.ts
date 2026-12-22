// Prices Tanya AI fills in (docs/ai.md, "Drafted actions"): the server finds the prices meant and
// works out the new ones, by the list the person may change.
import { catalogKeys, type PriceModel } from '@bolusi/modules/repair';
import { afterEach, beforeEach, expect, test } from 'vitest';

import { uuidv7 } from '../../../src/uuidv7.js';
import { makeIdentityHarness, type IdentityHarness } from '../../helpers/identity-app.js';
import { grantRole } from '../oplog/helpers.js';
import { askIn, askShop, NOV30, scriptedAi, toolResults, type ScriptedAi } from './asking.js';

let h: IdentityHarness;
let model: ScriptedAi;
let shop: Awaited<ReturnType<typeof askShop>>;
beforeEach(async () => {
  model = scriptedAi();
  h = await makeIdentityHarness({ deps: () => ({ ai: model.ai }) });
  h.clock.set(NOV30);
  shop = await askShop(h);
});
afterEach(async () => {
  await h.close();
});

const A14 = { brand: 'Samsung', model: 'Galaxy A14' };
const A57 = { brand: 'Oppo', model: 'A57' };

async function repairPrice(
  repairType: string,
  grade: string | null,
  amount: number,
  models: readonly PriceModel[],
): Promise<string> {
  const id = uuidv7();
  const { tenantId, owner } = shop;
  const at = String(NOV30);
  await h.idb.db
    .insertInto('repairPrices')
    .values({
      id,
      tenantId,
      repairType,
      grade,
      amount: String(amount),
      modelsJson: JSON.stringify(models),
      removed: 0,
      createdAt: at,
      updatedBy: owner,
      updatedAt: at,
    })
    .execute();
  await h.idb.db
    .insertInto('repairPriceModels')
    .values(
      [...new Set(models.flatMap((one) => catalogKeys(one.brand, one.model)))].map((modelKey) => ({
        priceId: id,
        modelKey,
        tenantId,
      })),
    )
    .execute();
  return id;
}

async function item(name: string, umum: number | null, productId: string | null = null) {
  const id = uuidv7();
  const { tenantId, owner } = shop;
  const at = String(NOV30);
  await h.idb.db
    .insertInto('inventoryItems')
    .values({
      id,
      tenantId,
      name,
      nameAuto: 0,
      categoryId: null,
      productId,
      archived: 0,
      fieldValues: '{}',
      createdAt: at,
      createdBy: owner,
      updatedAt: at,
      updatedBy: owner,
    })
    .execute();
  if (umum !== null) await sellPrice(productId ?? id, umum);
  return id;
}

const sellPrice = (itemId: string, price: number) =>
  h.idb.db
    .insertInto('salesPrices')
    .values({
      tenantId: shop.tenantId,
      itemId,
      categoryId: shop.tenantId,
      price: String(price),
      setBy: shop.owner,
      setAt: String(NOV30),
    })
    .onConflict((oc) => oc.doNothing())
    .execute();

const ask = async (
  tool: string,
  changes: readonly object[],
  more: object = {},
  by = shop.owner,
  said: { readonly words?: string; readonly conversationId?: string } = {},
) => {
  model.script.push([[tool, { changes, corrects: false, ...more }]]);
  const before = model.calls.length;
  const { body } = await askIn(
    h,
    shop.device.token,
    by,
    said.words ?? 'ubah harganya',
    said.conversationId,
  );
  return {
    drafts: body.drafts,
    rows: (body.drafts?.[0] as { rows?: readonly object[] } | undefined)?.rows,
    conversationId: body.conversationId!,
    told: toolResults(model.calls[before + 1] ?? model.calls.at(-1)!),
  };
};

test('servisan prices are found by phone, repair and grade, and the new ones worked out', async () => {
  const original = await repairPrice('screen', 'original', 455_000, [A14]);
  const oem = await repairPrice('screen', 'oem', 300_000, [A14]);
  await repairPrice('battery', null, 150_000, [A14, A57]);
  await h.idb.db
    .insertInto('repairStorePrices')
    .values({
      storeId: shop.storeB,
      priceId: original,
      tenantId: shop.tenantId,
      amount: '480000',
      updatedBy: shop.owner,
      updatedAt: String(NOV30),
    })
    .execute();
  // Any spelling of the phone finds it; a percentage lands on whole thousands.
  const raised = await ask('draft_repair_prices', [
    { repairId: 'screen', phones: [{ brand: 'Samsung', model: 'A14' }], how: 'raise', percent: 10 },
  ]);
  expect(raised.drafts).toMatchObject([
    {
      kind: 'repair.prices',
      of: 'business',
      apart: [expect.any(String)],
      store: { id: shop.storeA },
    },
  ]);
  const rows = (raised.drafts![0] as unknown as { rows: readonly object[] }).rows;
  expect(rows).toHaveLength(2);
  expect(rows).toEqual(
    expect.arrayContaining([
      {
        priceId: original,
        typeId: 'screen',
        gradeId: 'original',
        name: 'Ganti layar (Original)',
        models: [A14],
        beforeRp: 455_000,
        afterRp: 501_000,
      },
      expect.objectContaining({ priceId: oem, beforeRp: 300_000, afterRp: 330_000 }),
    ]),
  );
  // One store's own price only when they said so, whatever the model takes it for.
  const battery = [{ repairId: 'battery', how: 'raise', amountRp: 10_000 }];
  for (const [words, of] of [
    ['naikkan harga baterai 10 ribu', 'business'],
    ['naikkan harga baterai 10 ribu di semua toko', 'business'],
    ['naikkan harga baterai 10 ribu di toko ini saja', 'store'],
  ] as const) {
    const said = await ask('draft_repair_prices', battery, { thisStoreOnly: true }, shop.owner, {
      words,
    });
    expect(said.drafts).toMatchObject([{ of }]);
  }
  // One new price while the phone has two grades: which one is asked, never guessed.
  const which = await ask('draft_repair_prices', [
    { repairId: 'screen', phones: [A14], how: 'set', amountRp: 500_000 },
  ]);
  expect(which.drafts).toBeUndefined();
  expect(which.told[0]).toMatchObject({ error: expect.stringContaining('Ask back which one') });
  // A phone the list does not price yet gets a price; one already right is left alone.
  const added = await ask('draft_repair_prices', [
    { repairId: 'screen', gradeId: 'original', phones: [A57], how: 'set', amountRp: 350_000 },
    { repairId: 'battery', phones: [A57], how: 'set', amountRp: 150_000 },
  ]);
  expect(added.drafts).toMatchObject([
    { rows: [{ priceId: null, models: [A57], beforeRp: null, afterRp: 350_000 }], apart: [] },
  ]);
  expect((added.drafts![0] as unknown as { rows: readonly object[] }).rows).toHaveLength(1);
  // A price never falls to nothing.
  const free = await ask('draft_repair_prices', [
    { repairId: 'battery', how: 'lower', amountRp: 150_000 },
  ]);
  expect(free.drafts).toBeUndefined();
});

test('goods are priced by name, an option with the rest of its product', async () => {
  const casing = await item('Casing A14', 50_000);
  const product = uuidv7();
  const black = await item('Softcase A57 Hitam', 40_000, product);
  await item('Softcase A57 Merah', 40_000, product);
  const set = await ask('draft_goods_prices', [
    { item: 'casing a14', how: 'set', amountRp: 60_000 },
    { item: 'softcase a57', how: 'raise', amountRp: 5_000 },
  ]);
  expect(set.drafts).toMatchObject([
    {
      kind: 'sales.prices',
      of: 'business',
      rows: [
        { itemId: casing, productId: null, beforeRp: 50_000, afterRp: 60_000 },
        { itemId: black, productId: product, beforeRp: 40_000, afterRp: 45_000 },
      ],
    },
  ]);
  // Words that fit several items are asked about, unless all of them are meant.
  const several = await ask('draft_goods_prices', [{ item: 'a', how: 'raise', percent: 10 }]);
  expect(several.drafts).toBeUndefined();
  const every = await ask('draft_goods_prices', [
    { item: 'case', every: true, how: 'raise', percent: 10 },
  ]);
  expect(every.drafts).toMatchObject([{ rows: [{ productId: product, afterRp: 44_000 }] }]);
});

test('a store owner changes only what their store charges, and staff change nothing', async () => {
  const id = await repairPrice('battery', null, 150_000, [A14]);
  await item('Casing A14', 50_000);
  const change = [{ repairId: 'battery', phones: [A14], how: 'set', amountRp: 170_000 }];
  const goods = [{ item: 'casing a14', how: 'set', amountRp: 60_000 }];
  const refused = await ask('draft_repair_prices', change, {}, shop.manager);
  expect(refused.drafts).toBeUndefined();
  expect(refused.told[0]).toMatchObject({ error: expect.stringContaining('not allowed') });
  expect((await ask('draft_goods_prices', goods, {}, shop.manager)).drafts).toBeUndefined();
  await grantRole(h.idb.db, {
    tenantId: shop.tenantId,
    userId: shop.manager,
    roleId: uuidv7(),
    roleName: 'Harga toko',
    permissionIds: ['repair.set_store_prices', 'sales.set_store_prices'],
  });
  const own = await ask('draft_repair_prices', change, {}, shop.manager);
  expect(own.drafts).toMatchObject([
    { of: 'store', rows: [{ priceId: id, beforeRp: 150_000, afterRp: 170_000 }] },
  ]);
  // The list itself is the main owner's: a store cannot add a price to it.
  const added = await ask(
    'draft_repair_prices',
    [{ repairId: 'battery', phones: [A57], how: 'set', amountRp: 170_000 }],
    {},
    shop.manager,
  );
  expect(added.drafts).toBeUndefined();
  expect((await ask('draft_goods_prices', goods, {}, shop.manager)).drafts).toMatchObject([
    { of: 'store' },
  ]);
});

test('a corrected change that was saved counts from the price before it', async () => {
  const id = await repairPrice('battery', null, 150_000, [A14]);
  const raise = (percent: number) => [{ repairId: 'battery', how: 'raise', percent }];
  const first = await ask('draft_repair_prices', raise(10));
  expect(first.rows).toMatchObject([{ beforeRp: 150_000, afterRp: 165_000 }]);
  await h.idb.db
    .updateTable('repairPrices')
    .set({ amount: '165000' })
    .where('id', '=', id)
    .execute();
  const { conversationId } = first;
  const fixed = await ask('draft_repair_prices', raise(20), { corrects: true }, shop.owner, {
    words: 'eh, 20% maksudnya',
    conversationId,
  });
  expect(fixed.rows).toMatchObject([{ beforeRp: 165_000, afterRp: 180_000 }]);
  // A further change, not a correction, counts from the price now.
  const more = await ask('draft_repair_prices', raise(20), {}, shop.owner, {
    words: 'naikkan lagi 20%',
    conversationId,
  });
  expect(more.rows).toMatchObject([{ beforeRp: 165_000, afterRp: 198_000 }]);
});

test('a small percentage still moves the price the way it was asked', async () => {
  await repairPrice('battery', null, 12_000, [A14]);
  await item('Kabel', 2_000);
  await item('Charger', 23_000);
  const battery = (how: string) => [{ repairId: 'battery', how, percent: 1 }];
  const goods = (name: string, how: string) => [{ item: name, how, percent: 2 }];
  expect((await ask('draft_repair_prices', battery('raise'))).rows).toMatchObject([
    { afterRp: 13_000 },
  ]);
  expect((await ask('draft_repair_prices', battery('lower'))).rows).toMatchObject([
    { afterRp: 11_000 },
  ]);
  expect((await ask('draft_goods_prices', goods('kabel', 'raise'))).rows).toMatchObject([
    { afterRp: 2_100 },
  ]);
  expect((await ask('draft_goods_prices', goods('charger', 'lower'))).rows).toMatchObject([
    { afterRp: 22_500 },
  ]);
});

test('a price is never put on a grade, a phone or an item the person did not name', async () => {
  await repairPrice('screen', 'original', 455_000, [A14]);
  const screen = { repairId: 'screen', how: 'set', amountRp: 400_000 };
  // Only one grade is priced yet, but the repair comes in more.
  const grade = await ask('draft_repair_prices', [{ ...screen, phones: [A14] }]);
  expect(grade.drafts).toBeUndefined();
  expect(grade.told[0]).toMatchObject({ error: expect.stringMatching(/Original.*OEM/) });
  // Two phones, one without a price: it gets one, and a raise says it has none.
  const both = { repairId: 'screen', gradeId: 'original', phones: [A14, A57] };
  expect(
    (await ask('draft_repair_prices', [{ ...both, how: 'set', amountRp: 400_000 }])).rows,
  ).toMatchObject([
    { models: [A57], beforeRp: null },
    { models: [A14], beforeRp: 455_000 },
  ]);
  const raised = await ask('draft_repair_prices', [{ ...both, how: 'raise', percent: 10 }]);
  expect(raised.drafts).toBeUndefined();
  expect(raised.told[0]).toMatchObject({ error: expect.stringContaining('A57') });
  // Two items of one name are asked about.
  await item('Casing A14', 50_000);
  await item('Casing A14', 60_000);
  const goods = [{ item: 'casing a14', how: 'set', amountRp: 70_000 }];
  expect((await ask('draft_goods_prices', goods)).drafts).toBeUndefined();
});

test('a store cannot price an option whose price stands apart from its product', async () => {
  const product = uuidv7();
  await item('Softcase A57 Hitam', 40_000, product);
  const red = await item('Softcase A57 Merah', 40_000, product);
  await sellPrice(red, 45_000);
  const change = [{ item: 'softcase a57 merah', how: 'set', amountRp: 50_000 }];
  const own = await ask('draft_goods_prices', change, { thisStoreOnly: true }, shop.owner, {
    words: 'di toko ini saja',
  });
  expect(own.drafts).toBeUndefined();
  expect(own.told[0]).toMatchObject({ error: expect.stringContaining('Barang') });
  expect((await ask('draft_goods_prices', change)).rows).toMatchObject([
    { itemId: red, productId: null, beforeRp: 45_000, afterRp: 50_000 },
  ]);
});

// Goods for another store Tanya AI fills in (docs/ai.md, "Drafted actions"): the store is one of the
// business's others, and the items are the business's own.
import { PLATFORM_PERMISSION } from '@bolusi/core';
import { afterEach, beforeEach, expect, test } from 'vitest';

import { uuidv7 } from '../../../src/uuidv7.js';
import { makeIdentityHarness, seedUser, type IdentityHarness } from '../../helpers/identity-app.js';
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

async function item(name: string): Promise<string> {
  const id = uuidv7();
  const at = String(NOV30);
  await h.idb.db
    .insertInto('inventoryItems')
    .values({
      id,
      tenantId: shop.tenantId,
      name,
      nameAuto: 0,
      categoryId: null,
      archived: 0,
      fieldValues: '{}',
      createdAt: at,
      createdBy: shop.owner,
      updatedAt: at,
      updatedBy: shop.owner,
    })
    .execute();
  return id;
}

async function send(
  args: object,
  {
    by = shop.owner,
    words = 'kirim barangnya',
    conversationId = undefined as string | undefined,
  } = {},
) {
  model.script.push([['draft_transfer', { direction: 'out', corrects: false, ...args }]]);
  const before = model.calls.length;
  const { body } = await askIn(h, shop.device.token, by, words, conversationId);
  return {
    body,
    system: model.calls[before]!.system,
    told: toolResults(model.calls[before + 1] ?? model.calls.at(-1)!),
  };
}

test('goods are filled in for another store of the business, from its own list', async () => {
  const lcd = await item('LCD Samsung A55');
  await item('Baterai iPhone 11');
  await item('Baterai iPhone 11 Pro');
  const lines = [
    { part: 'lcd a55', qty: 3 },
    { part: 'baterai iphone', qty: 2 },
  ];
  // An item that may be two is asked back first; the card names it when it still is not clear.
  const which = await send({ toStoreId: shop.storeB, lines });
  expect(which.body.drafts).toBeUndefined();
  expect(JSON.stringify(model.calls.at(-1)!.messages)).toContain('Ask back which one');
  model.script.push([
    ['ask_back', { question: 'Baterai mana?', choices: [{ label: '11' }, { label: '11 Pro' }] }],
  ]);
  const asked = await askIn(h, shop.device.token, shop.owner, 'kirim baterai iphone');
  const sent = await send(
    { toStoreId: shop.storeB, lines },
    { words: 'yang mana saja', conversationId: asked.body.conversationId! },
  );
  expect(sent.system).toContain(shop.storeB);
  expect(sent.body.drafts).toStrictEqual([
    {
      kind: 'inventory.transfer',
      toStoreId: shop.storeB,
      toStoreName: expect.any(String),
      lines: [{ itemId: lcd, name: 'LCD Samsung A55', qty: 3 }],
      unmatched: ['2 × baterai iphone'],
      store: { id: shop.storeA, name: expect.any(String) },
    },
  ]);
  // "5 saja" takes the place of what was filled in before.
  const fixed = await send(
    { toStoreId: shop.storeB, lines: [{ part: 'lcd a55', qty: 5 }], corrects: true },
    { words: 'eh, 5 saja', conversationId: sent.body.conversationId! },
  );
  expect(fixed.body.drafts).toMatchObject([{ lines: [{ qty: 5 }], replaces: [sent.body.turnId] }]);
});

test('a correction takes the place of what goes to the same store, and one card says what is left', async () => {
  await item('LCD Samsung A55');
  const storeC = uuidv7();
  await h.idb.db
    .insertInto('stores')
    .values({ id: storeC, tenantId: shop.tenantId, name: 'Biak', createdAt: String(NOV30) })
    .execute();
  const lcd = (qty: number) => [{ part: 'lcd a55', qty }];
  const toB = await send({ toStoreId: shop.storeB, lines: lcd(3) });
  const { conversationId } = toB.body;
  await send(
    { toStoreId: storeC, lines: lcd(3) },
    { words: 'kirim 3 juga ke Biak', conversationId: conversationId! },
  );
  const fixed = await send(
    { toStoreId: shop.storeB, lines: lcd(5), corrects: true },
    { words: 'yang pertama jadi 5', conversationId: conversationId! },
  );
  expect(fixed.body.drafts).toMatchObject([{ replaces: [toB.body.turnId] }]);
  const args = { direction: 'out', corrects: false, lines: lcd(1) };
  model.script.push([
    ['draft_transfer', { ...args, toStoreId: storeC }],
    ['draft_transfer', { ...args, toStoreId: shop.storeB }],
  ]);
  const both = await askIn(h, shop.device.token, shop.owner, 'kirim 1 lcd a55 ke Biak dan Sentani');
  expect(both.body.drafts).toMatchObject([{ toStoreName: 'Biak' }]);
  expect(both.body.answer).toContain('Kiriman ke Sentani belum saya siapkan');
});

test('a store not said, this store, and goods not on the list are asked about', async () => {
  await item('LCD Samsung A55');
  await item('Baterai iPhone 11');
  await item('Baterai iPhone 11 Pro');
  const lines = [{ part: 'lcd a55', qty: 3 }];
  // Goods they want from there never leave this store instead.
  const wanted = await send({ direction: 'in', toStoreId: shop.storeB, lines });
  expect(wanted.body.drafts).toBeUndefined();
  expect(wanted.told[0]).toMatchObject({ error: expect.stringContaining('Minta barang') });
  for (const toStoreId of [undefined, shop.storeA, uuidv7()]) {
    const asked = await send({ toStoreId, lines });
    expect(asked.body.drafts).toBeUndefined();
    expect(asked.told[0]).toMatchObject({ error: expect.stringContaining('Ask back which') });
  }
  for (const [part, said] of [
    ['baterai iphone', 'Baterai iPhone 11; Baterai iPhone 11 Pro'],
    ['kamera a55', 'No item'],
  ] as const) {
    const asked = await send({ toStoreId: shop.storeB, lines: [{ part, qty: 1 }] });
    expect(asked.body.drafts).toBeUndefined();
    expect(asked.told[0]).toMatchObject({ error: expect.stringContaining(said) });
  }
});

test('only someone who may send goods from this store is told the stores or gets it filled in', async () => {
  await item('LCD Samsung A55');
  const args = { toStoreId: shop.storeB, lines: [{ part: 'lcd a55', qty: 3 }] };
  const reader = await seedUser(h, {
    tenantId: shop.tenantId,
    name: 'K',
    storeIds: [shop.storeA],
    roleKeys: ['cashier'],
  });
  await grantRole(h.idb.db, {
    tenantId: shop.tenantId,
    userId: reader,
    roleId: uuidv7(),
    roleName: 'Tanya AI',
    permissionIds: [PLATFORM_PERMISSION.aiAsk],
  });
  const refused = await send(args, { by: reader });
  expect(refused.system).not.toContain('STORES GOODS CAN GO TO');
  expect(refused.body.drafts).toBeUndefined();
  expect(refused.told[0]).toMatchObject({ error: expect.stringContaining('not allowed') });
  const allowed = await send(args, { by: shop.manager });
  expect(allowed.body.drafts).toMatchObject([{ toStoreId: shop.storeB }]);
});

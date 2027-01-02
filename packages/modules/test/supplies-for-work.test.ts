// Glue and tools for repair work (docs/product-scope.md, "Supplies for repair work"): a technician
// takes anything in stock under their own name, unasked, and only they or an owner put it back; cash
// taken to buy some names its technician. Both cost the one line of Laba rugi.
import { afterEach, describe, expect, test } from 'vitest';

import { DomainError, refusalKeyOf } from '@bolusi/core';
import { initI18n } from '@bolusi/i18n';

import enCatalog from '../src/inventory/i18n/en.json' with { type: 'json' };
import idCatalog from '../src/inventory/i18n/id.json' with { type: 'json' };
import { registerInventoryCatalog } from '../src/inventory/i18n.js';
import { movementTitle } from '../src/inventory/labels.js';
import { itemPutBackPayload, itemTakenPayloadV1 } from '../src/inventory/operations.js';
import type { ItemDetailRow } from '../src/inventory/queries.js';
import { workTakeOf } from '../src/inventory/work-take.js';
import { categoryList, REPAIR_SUPPLIES_CATEGORY } from '../src/money/categories.js';
import { postingsFor } from '../src/money/postings.js';
import { PROFIT_ACCOUNTS } from '../src/money/profit.js';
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

async function glue(h: RepairHarness, stock: number): Promise<string> {
  const { itemId } = (await h.runInventory(
    'addItem',
    { name: 'Lem T-7000', code: null, fits: [] },
    h.storeOwnerId,
  )) as { itemId: string };
  await h.runInventory('countStock', { counts: [{ itemId, counted: stock }] }, h.storeOwnerId);
  return itemId;
}

const item = async (h: RepairHarness, itemId: string): Promise<ItemDetailRow> =>
  (await h.queryInventory('getItem', { itemId }, h.ownerId)).rows[0] as ItemDetailRow;

const take = async (h: RepairHarness, itemId: string, qty: number, by = h.technicianId) =>
  ((await h.runInventory('takeForWork', { itemId, qty }, by)) as { movementId: string }).movementId;

describe('taking from stock for work', () => {
  test('it leaves stock under the technician’s name, and what was not used goes back', async () => {
    initI18n({ locale: 'id' });
    registerInventoryCatalog({ id: idCatalog, en: enCatalog });
    const h = await harness(7701);
    const itemId = await glue(h, 5);
    const takeId = await take(h, itemId, 2);
    const taken = await item(h, itemId);
    expect(taken.onHand).toBe(3);
    expect(taken.movements[0]).toMatchObject({ kind: 'taken', userId: h.technicianId, qty: -2 });
    expect(movementTitle(taken.movements[0]!)).toBe('Diambil untuk kerja');

    await h.runInventory('putBackFromWork', { itemId, takeId, qty: 1 }, h.technicianId);
    const back = await item(h, itemId);
    expect(back.onHand).toBe(4);
    expect(movementTitle(back.movements[0]!)).toBe('Dikembalikan, tidak jadi digunakan');
    await expectRefused(
      h.runInventory('putBackFromWork', { itemId, takeId, qty: 2 }, h.technicianId),
      'inventory.refusal.moreThanTaken',
    );
  });

  test('only who took it or someone who corrects parts used puts it back', async () => {
    const h = await harness(7702);
    const itemId = await glue(h, 5);
    const takeId = await take(h, itemId, 2);
    await expectRefused(
      h.runInventory('putBackFromWork', { itemId, takeId, qty: 1 }, h.technician2Id),
      'inventory.refusal.takenByOther',
    );
    await h.runInventory('putBackFromWork', { itemId, takeId, qty: 2 }, h.ownerId);
    expect((await item(h, itemId)).onHand).toBe(5);

    // The page offers it to the same people, and no more once all of it is back.
    const other = await take(h, itemId, 1);
    const { movements } = await item(h, itemId);
    const offered = (userId: string, holds: (id: string) => boolean) =>
      movements.map((one) => workTakeOf(one, movements, { userId, hasPermission: holds })?.id);
    const uses = (id: string) => id === 'inventory.use_parts';
    expect(offered(h.technicianId, uses).filter(Boolean)).toEqual([other]);
    expect(offered(h.technician2Id, uses).filter(Boolean)).toEqual([]);
    expect(offered(h.ownerId, () => true).filter(Boolean)).toEqual([other]);
  });

  test('nobody without the grant takes any, nor one off the list', async () => {
    const h = await harness(7703);
    const itemId = await glue(h, 5);
    await expect(take(h, itemId, 1, h.zeroUserId)).rejects.toMatchObject({
      code: 'PERMISSION_DENIED',
    });
    await h.runInventory(
      'editItem',
      { itemId, name: 'Lem', code: null, fits: [], archived: true },
      h.storeOwnerId,
    );
    await expectRefused(take(h, itemId, 1), 'inventory.refusal.itemArchived');
  });

  test('a take names itself: one added onto another’s, or under other words, is refused', async () => {
    const h = await harness(7704);
    const itemId = await glue(h, 5);
    const first = await take(h, itemId, 1);
    await take(h, itemId, 1);
    const op = (await h.ownOps()).at(-1)!;
    const forged = (use: object) => ({
      ...op,
      id: h.photo(1).mediaId,
      entityId: h.photo(2).mediaId,
      payload: { itemId, qty: 1, use },
    });
    await expectRefused(
      h.checkRule(forged({ kind: 'shop_work', id: first, label: 'Lem dan alat servis' })),
      'inventory.refusal.wrongUse',
    );
    const own = forged({});
    await expectRefused(
      h.checkRule({
        ...own,
        payload: { itemId, qty: 1, use: { kind: 'shop_work', id: own.entityId, label: 'K7Q-1' } },
      }),
      'inventory.refusal.wrongUse',
    );
  });

  test('an app from before it cannot send one, and used things never come back as damaged', () => {
    const id = '01920000-0000-7000-8000-000000000001';
    const use = { kind: 'shop_work', id, label: 'Lem dan alat servis' };
    expect(itemTakenPayloadV1.safeParse({ itemId: id, qty: 1, use }).success).toBe(false);
    const back = { itemId: id, qty: 1, use };
    expect(itemPutBackPayload.safeParse(back).success).toBe(true);
    expect(
      itemPutBackPayload.safeParse({ ...back, rusak: true, note: 'Patah', cause: 'supplier' })
        .success,
    ).toBe(false);
  });
});

describe('buying with the drawer’s cash', () => {
  const buy = (h: RepairHarness, over: object = {}) =>
    h.money(
      'moveCash',
      {
        kind: 'expense',
        amount: 30_000,
        reason: 'Lem UV',
        category: REPAIR_SUPPLIES_CATEGORY,
        receipt: h.photo(1),
        ...over,
      },
      h.cashierId,
    );

  test('it says which technician took the cash; any other cost keeps no name', async () => {
    const h = await harness(7705);
    await h.money('moveCash', { kind: 'float', amount: 500_000, reason: 'Modal' }, h.ownerId);
    await expectRefused(buy(h), 'money.refusal.takerNeeded');
    await buy(h, { takenBy: h.technicianId });
    await buy(h, { category: 'meals', takenBy: h.technicianId, receipt: h.photo(2) });
    const { rows } = await h.moneyQuery(
      'moneyEntries',
      { from: 0, to: Date.now() + 1 },
      h.cashierId,
    );
    const taker = (category: string) =>
      rows.find((row) => row['category'] === category)?.['takenBy'];
    expect(taker(REPAIR_SUPPLIES_CATEGORY)).toBe(h.technicianId);
    expect(taker('meals')).toBeNull();

    // One from an app that could not ask stands: its cash is gone.
    const op = (await h.ownOps()).find(
      (one) => (one.payload as { category?: string }).category === REPAIR_SUPPLIES_CATEGORY,
    )!;
    const before = { ...(op.payload as Record<string, unknown>) };
    delete before['takenBy'];
    const again = { ...op, id: h.photo(3).mediaId, entityId: h.photo(4).mediaId };
    const receipt = h.photo(5);
    await expect(
      h.checkRule({ ...again, schemaVersion: 7, payload: { ...before, receipt } }),
    ).resolves.toBeUndefined();
    await expectRefused(
      h.checkRule({ ...again, payload: { ...before, takenBy: null, receipt } }),
      'money.refusal.takerNeeded',
    );
  });

  test('it costs its own line, not Biaya toko', () => {
    const debited = (category: string) =>
      postingsFor({
        kind: 'cash_moved',
        amount: 7_000,
        subKind: 'expense',
        drawer: 'cash',
        account: null,
        category,
      })
        .filter((posting) => posting.debit > 0)
        .map((posting) => PROFIT_ACCOUNTS.get(posting.account));
    expect(debited(REPAIR_SUPPLIES_CATEGORY)).toEqual(['supplies']);
    expect(debited('meals')).not.toContain('supplies');
  });

  test('a list of categories saved before it still offers it, once', () => {
    const saved = [{ id: 'meals', name: null, active: true }];
    const list = categoryList('expense', saved).map((one) => one.id);
    expect(list.filter((id) => id === REPAIR_SUPPLIES_CATEGORY)).toHaveLength(1);
    expect(categoryList('income', saved).map((one) => one.id)).not.toContain(
      REPAIR_SUPPLIES_CATEGORY,
    );
  });
});

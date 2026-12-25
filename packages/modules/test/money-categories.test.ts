// Store costs and other money in, each filed under one of the business's categories. The main
// owner keeps the lists; a category is switched off, never dropped, so every past record keeps its
// name. Other money in is the owners' and the Manajer's, and the rules hold that on every side.
import { sql } from 'kysely';
import { afterEach, beforeAll, describe, expect, test } from 'vitest';

import { bindModulePort, DomainError, refusalKeyOf } from '@bolusi/core';
import { initI18n } from '@bolusi/i18n';

import enCatalog from '../src/money/i18n/en.json' with { type: 'json' };
import idCatalog from '../src/money/i18n/id.json' with { type: 'json' };
import { categoryListProblems } from '../src/money/categories.js';
import { categoryChoices } from '../src/money/category-settings.js';
import { registerMoneyCatalog } from '../src/money/i18n.js';
import { moneyModule } from '../src/index.js';
import { BUILT_IN_CATEGORY_LISTS, entryCategory, historyLine } from '../src/money/kas.js';
import { postingsFor } from '../src/money/postings.js';
import type { MoneyCategoryLists, MoneyEntryRow } from '../src/money/queries.js';
import { openRepairHarness, type RepairHarness } from './support/repair-harness.js';

let h: RepairHarness | null = null;
afterEach(async () => {
  await h?.close();
  h = null;
});
beforeAll(() => {
  initI18n({ locale: 'id' });
  registerMoneyCatalog({ id: idCatalog, en: enCatalog });
});

async function expectRefused(p: Promise<unknown>, refusal: string): Promise<void> {
  const err = await p.then(
    () => new Error(`expected ${refusal}, but the call resolved`),
    (e: unknown) => e,
  );
  expect(err).toBeInstanceOf(DomainError);
  expect(refusalKeyOf(err)).toBe(`money.refusal.${refusal}`);
}

async function lists(harness: RepairHarness, userId: string): Promise<MoneyCategoryLists> {
  return (await harness.moneyQuery('moneyCategories', {}, userId)).rows[0] as MoneyCategoryLists;
}

async function expected(harness: RepairHarness, userId: string): Promise<number> {
  return (
    (await harness.moneyQuery('cashDrawer', { drawer: 'cash' }, userId)).rows[0] as {
      expected: number;
    }
  ).expected;
}

async function entries(harness: RepairHarness, userId: string): Promise<MoneyEntryRow[]> {
  return (await harness.moneyQuery('moneyEntries', { from: 0, to: Date.now() + 1 }, userId))
    .rows as MoneyEntryRow[];
}

describe('the category lists', () => {
  test('a business starts with the built-ins, and the owner adds, renames and switches off', async () => {
    h = await openRepairHarness(951);
    expect(await lists(h, h.cashierId)).toEqual(BUILT_IN_CATEGORY_LISTS);

    const { category } = (await h.money(
      'saveCategory',
      { kind: 'expense', name: 'Sewa tempat' },
      h.ownerId,
    )) as { category: string };
    await h.money(
      'saveCategory',
      { kind: 'expense', category: 'meals', name: 'Konsumsi', active: false },
      h.ownerId,
    );

    const saved = await lists(h, h.cashierId);
    expect(saved.expense.at(-1)).toEqual({ id: category, name: 'Sewa tempat', active: true });
    expect(saved.expense.find((item) => item.id === 'meals')).toEqual({
      id: 'meals',
      name: 'Konsumsi',
      active: false,
    });
    // The other list is untouched.
    expect(saved.income).toEqual(BUILT_IN_CATEGORY_LISTS.income);
    // The counter is offered what is switched on, then "Lainnya".
    const offered = categoryChoices('expense', saved).map((choice) => choice.name);
    expect(offered).not.toContain('Konsumsi');
    expect(offered.slice(-2)).toEqual(['Sewa tempat', 'Lainnya']);
  });

  test('only the business owner edits the lists', async () => {
    h = await openRepairHarness(952);
    for (const userId of [h.storeOwnerId, h.managerId, h.cashierId]) {
      await expect(
        h.money('saveCategory', { kind: 'expense', name: 'Sewa' }, userId),
      ).rejects.toBeInstanceOf(DomainError);
    }
  });

  test('a list never drops a category, nor names two the same, nor leaves one unnamed', () => {
    const before = BUILT_IN_CATEGORY_LISTS.expense;
    expect(categoryListProblems('expense', before, before)).toEqual([]);
    expect(categoryListProblems('expense', before.slice(1), before)).toEqual([]);
    expect(categoryListProblems('expense', before.slice(2), before)).toEqual(['dropped']);
    // "Sewa toko" is missing only from a list an older app saved; one somebody renamed is not.
    const renamed = before.map((item) =>
      item.id === 'rent' ? { ...item, name: 'Kontrak' } : item,
    );
    expect(categoryListProblems('expense', before.slice(1), renamed)).toEqual(['dropped']);
    const twice = [
      ...before,
      { id: 'a', name: 'Sewa', active: true },
      { id: 'b', name: ' sewa', active: true },
    ];
    expect(categoryListProblems('expense', twice, before)).toEqual(['duplicateName']);
    expect(
      categoryListProblems('expense', [...before, { id: 'a', name: null, active: true }], before),
    ).toEqual(['unnamed']);
    expect(categoryListProblems('expense', [...before, before[0]!], before)).toEqual([
      'duplicateId',
    ]);
    // A built-in of one list is not one of the other.
    expect(categoryListProblems('income', [{ id: 'meals', name: null, active: true }], [])).toEqual(
      ['unnamed'],
    );
  });

  test('a pushed list that drops a category, or names another entity, is refused', async () => {
    h = await openRepairHarness(953);
    await h.money('saveCategory', { kind: 'income', name: 'Sewa etalase' }, h.ownerId);
    const saved = (await h.ownOps()).find((op) => op.type === 'money.categories_changed')!;
    const { items } = saved.payload as { items: unknown[] };
    // The list as it stands judges fine; a list less a category does not.
    await h.checkRule(saved);
    await expectRefused(
      h.checkRule({ ...saved, payload: { kind: 'income', items: items.slice(1) } }),
      'categoryListInvalid',
    );
    await expectRefused(h.checkRule({ ...saved, entityId: h.storeId }), 'notThisStore');
  });
});

describe('store costs and other money in', () => {
  test('a cost saved from a form Tanya AI filled carries the AI mark, signed in its op', async () => {
    h = await openRepairHarness(955);
    const port = bindModulePort(moneyModule, h.runtime, {
      tenantId: h.tenantId,
      storeId: h.storeId,
      deviceId: h.deviceId,
      userId: h.ownerId,
    });
    const turnId = '01920000-0000-7000-8000-0000000a1001';
    await port.run('moveCash', { kind: 'float', amount: 100_000, reason: 'Modal' });
    // The chat's card saves it under the draft's own id.
    const cost = {
      kind: 'expense',
      amount: 35_000,
      reason: 'Token listrik',
      category: 'utilities',
      entryId: turnId,
    } as const;
    const { entryId } = await port.run(
      'moveCash',
      { ...cost, receipt: h.photo(2) },
      { aiTurnId: turnId },
    );
    expect(entryId).toBe(turnId);
    // Saved again from the same conversation, on this device or another, it is refused.
    await expectRefused(
      port.run('moveCash', { ...cost, receipt: h.photo(3) }, { aiTurnId: turnId }),
      'alreadyRecorded',
    );
    const rows = await entries(h, h.ownerId);
    expect(rows.find((row) => row.id === entryId)?.aiDrafted).toBe(true);
    expect(rows.filter((row) => row.aiDrafted)).toHaveLength(1);
    // The person saved it; the op says it was drafted, with the answer that drafted it.
    const { rows: ops } = await sql<{
      userId: string;
      source: string;
      agentInitiated: number;
      agentConversationId: string | null;
    }>`SELECT user_id, source, agent_initiated, agent_conversation_id FROM operations
       WHERE entity_id = ${entryId}`.execute(h.db);
    expect(ops).toEqual([
      { userId: h.ownerId, source: 'ui', agentInitiated: 1, agentConversationId: turnId },
    ]);
  });

  test('a cost names its category, and other money in fills the drawer', async () => {
    h = await openRepairHarness(954);
    await h.money('moveCash', { kind: 'float', amount: 100_000, reason: 'Modal' }, h.cashierId);
    await h.money(
      'moveCash',
      {
        kind: 'expense',
        amount: 20_000,
        reason: 'Token listrik',
        category: 'utilities',
        receipt: h.photo(1),
      },
      h.cashierId,
    );
    await h.money(
      'moveCash',
      { kind: 'income', amount: 15_000, reason: 'LCD bekas', category: 'scrap' },
      h.managerId,
    );
    expect(await expected(h, h.ownerId)).toBe(95_000);

    const rows = await entries(h, h.ownerId);
    const income = rows.find((row) => row.subKind === 'income')!;
    expect(income.category).toBe('scrap');
    const named = await lists(h, h.ownerId);
    expect(entryCategory(income, named)).toBe('Jual barang bekas');
    const line = historyLine(income, [], [], named);
    expect(line.label).toBe('money.moveKind.income');
    expect(line.details).toContain('Jual barang bekas');

    // Other income is booked against its own account, never as a sale.
    const { rows: lines } = await sql<{ account: string; debit: number; credit: number }>`
      SELECT account, debit, credit FROM money_lines WHERE entry_id = ${income.id}
    `.execute(h.db);
    expect(lines.map((l) => [l.account, Number(l.debit), Number(l.credit)])).toEqual([
      ['cash', 15_000, 0],
      ['other_income', 0, 15_000],
    ]);
  });

  test('a cashier cannot record other money in', async () => {
    h = await openRepairHarness(955);
    await expectRefused(
      h.money(
        'moveCash',
        { kind: 'income', amount: 15_000, reason: 'Cashback', category: null },
        h.cashierId,
      ),
      'incomeNotAllowed',
    );
  });

  test('a category must be of the move, and only costs and income name one', async () => {
    h = await openRepairHarness(956);
    await h.money('moveCash', { kind: 'float', amount: 50_000, reason: 'Modal' }, h.cashierId);
    // An income category on a cost.
    await expectRefused(
      h.money(
        'moveCash',
        {
          kind: 'expense',
          amount: 5_000,
          reason: 'Parkir',
          category: 'scrap',
          receipt: h.photo(1),
        },
        h.cashierId,
      ),
      'categoryNotUsable',
    );
    await expectRefused(
      h.money(
        'moveCash',
        {
          kind: 'expense',
          amount: 5_000,
          reason: 'Parkir',
          category: 'made-up',
          receipt: h.photo(1),
        },
        h.cashierId,
      ),
      'categoryNotUsable',
    );
    // "Lainnya" is always there.
    await h.money(
      'moveCash',
      { kind: 'expense', amount: 5_000, reason: 'Parkir', category: null, receipt: h.photo(1) },
      h.cashierId,
    );
    // A move that names none drops what the form sent.
    await h.money(
      'moveCash',
      { kind: 'withdrawal', amount: 5_000, reason: 'Setor', category: 'utilities' },
      h.cashierId,
    );
    const rows = await entries(h, h.ownerId);
    expect(rows.find((row) => row.subKind === 'withdrawal')?.category).toBeNull();
  });

  test('a category switched off since still takes a cost recorded offline before', async () => {
    h = await openRepairHarness(957);
    await h.money('moveCash', { kind: 'float', amount: 50_000, reason: 'Modal' }, h.cashierId);
    await h.money(
      'saveCategory',
      { kind: 'expense', category: 'meals', name: null, active: false },
      h.ownerId,
    );
    await h.money(
      'moveCash',
      {
        kind: 'expense',
        amount: 10_000,
        reason: 'Air galon',
        category: 'meals',
        receipt: h.photo(1),
      },
      h.cashierId,
    );
    const cost = (await entries(h, h.ownerId)).find((row) => row.subKind === 'expense')!;
    expect(entryCategory(cost, await lists(h, h.ownerId))).toBe('Makan & minum');
  });

  test('the books balance for every kind of move', () => {
    for (const subKind of ['withdrawal', 'expense', 'deposit', 'float', 'transfer', 'income']) {
      const postings = postingsFor({
        kind: 'cash_moved',
        amount: 7_000,
        account: 'account:00000000-0000-7000-8000-000000000001',
        subKind,
        drawer: 'cash',
      });
      const net = postings.reduce((sum, p) => sum + p.debit - p.credit, 0);
      expect(net, subKind).toBe(0);
    }
  });
});

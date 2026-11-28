// Kategori kas over a real runtime: the business owner adds a store cost category, renames and
// switches off a built-in, and the counter's cash-out form offers what is switched on.
import idMoneyCatalog from '@bolusi/modules/money/i18n/id.json';
import enMoneyCatalog from '@bolusi/modules/money/i18n/en.json';
import { registerMoneyCatalog, type MoneyRuntime } from '@bolusi/modules/money/screens';
import { servisanCustomers } from '@bolusi/modules/repair/screens';
import { afterEach, expect, test } from 'vitest';

import {
  ensureRepairCatalog,
  openRepairScreenHarness,
  press,
  render,
  repairRuntimeFor,
  settle,
  text,
  type,
  type RepairHarness,
  type RenderResult,
} from '../../../test/repair-support.js';

import { PaymentMethodsRoute } from './PaymentMethodsRoute.js';

let h: RepairHarness | null = null;
afterEach(async () => {
  await h?.close();
  h = null;
});

function moneyRuntimeFor(harness: RepairHarness, userId: string): MoneyRuntime {
  const repair = repairRuntimeFor(harness, userId);
  return {
    ...repair.money,
    approvals: repair.approvals,
    subscribe: repair.subscribe,
    nameOf: () => null,
    customersOf: (documents) => servisanCustomers(repair, documents),
  };
}

async function mount(harness: RepairHarness, userId: string): Promise<RenderResult> {
  ensureRepairCatalog();
  registerMoneyCatalog({ id: idMoneyCatalog, en: enMoneyCatalog });
  const screen = render(
    <PaymentMethodsRoute
      page="moneyCategories"
      runtime={moneyRuntimeFor(harness, userId)}
      syncChip={null}
      onClose={() => undefined}
    />,
  );
  await settle();
  return screen;
}

interface Lists {
  readonly expense: readonly { id: string; name: string | null; active: boolean }[];
  readonly income: readonly { id: string; name: string | null; active: boolean }[];
}

async function lists(harness: RepairHarness): Promise<Lists> {
  return (await harness.moneyQuery('moneyCategories', {}, harness.cashierId)).rows[0] as Lists;
}

test('the business owner adds a cost category, and a name already listed is refused first', async () => {
  h = await openRepairScreenHarness(5601);
  const screen = await mount(h, h.ownerId);
  expect(text(screen, 'money.categories.expense.row.utilities')).toContain('Listrik & air');

  await press(screen, 'money.categories.expense.add');
  type(screen, 'money.categoryForm.name', 'listrik & AIR');
  await settle();
  await press(screen, 'money.categoryForm.primary');
  expect(text(screen, 'money.categoryForm.name')).toContain('Kategori dengan nama ini sudah ada.');
  type(screen, 'money.categoryForm.name', 'Sewa tempat');
  await settle();
  await press(screen, 'money.categoryForm.primary');

  expect(screen.query('money.categoryForm')).toBeNull();
  const added = (await lists(h)).expense.at(-1)!;
  expect(added).toMatchObject({ name: 'Sewa tempat', active: true });
  expect(text(screen, `money.categories.expense.row.${added.id}`)).toContain('Sewa tempat');
});

test('a built-in renamed and switched off keeps its id, so past records keep a name', async () => {
  h = await openRepairScreenHarness(5602);
  const screen = await mount(h, h.ownerId);
  await press(screen, 'money.categories.income.row.cashback');
  type(screen, 'money.categoryForm.name', 'Bonus supplier');
  await press(screen, 'money.categoryForm.active');
  await settle();
  await press(screen, 'money.categoryForm.primary');

  const cashback = (await lists(h)).income.find((item) => item.id === 'cashback');
  expect(cashback).toEqual({ id: 'cashback', name: 'Bonus supplier', active: false });
  expect(text(screen, 'money.categories.income.row.cashback')).toContain('Tidak dipakai');
});

test('a built-in left under its app name stays translatable', async () => {
  h = await openRepairScreenHarness(5603);
  const screen = await mount(h, h.ownerId);
  await press(screen, 'money.categories.expense.row.meals');
  await press(screen, 'money.categoryForm.active');
  await settle();
  await press(screen, 'money.categoryForm.primary');
  const meals = (await lists(h)).expense.find((item) => item.id === 'meals');
  expect(meals).toEqual({ id: 'meals', name: null, active: false });
});

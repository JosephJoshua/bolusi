/**
 * Kas categories on the phone: the business owner adds a store cost category in Pengaturan, then
 * files a cost under it and records other money in from Kas, each naming its category, and pays
 * a cost from the bank rather than the drawer.
 */
import type { Page } from '@playwright/test';

import { expect, shoot as check, test } from './qa';
import { toServisan } from './shell';

const tap = (page: Page, testID: string) => page.getByTestId(testID).first().click();
const fill = (page: Page, testID: string, text: string) =>
  page.getByTestId(`${testID}.field`).fill(text);
const shoot = (page: Page, name: string) => check(page, 'kas-categories', name);

test('an owner adds a cost category, then files a cost and other money in from Kas', async ({
  page,
}) => {
  await page.goto('/?screen=repair&state=owner');
  await toServisan(page);
  await tap(page, 'ui.avatarButton');
  await tap(page, 'shell-open-settings');
  await tap(page, 'settings-section-money');
  await tap(page, 'settings-money-categories');
  await expect(page.getByTestId('money.categories.expense.row.utilities')).toContainText(
    'Listrik & air',
  );
  await shoot(page, 'categories');

  await tap(page, 'money.categories.expense.add');
  await fill(page, 'money.categoryForm.name', 'Sewa tempat');
  await shoot(page, 'category-form');
  await tap(page, 'money.categoryForm.primary');
  await expect(page.getByText('Sewa tempat disimpan.')).toBeVisible();

  // Back out of Kategori kas and Settings to the tabs.
  const kasTab = page.getByTestId('shell-tabs.kas');
  for (let step = 0; step < 3 && !(await kasTab.isVisible()); step += 1) {
    await page.getByRole('button', { name: 'Kembali' }).first().click();
  }
  await kasTab.click();

  await tap(page, 'money.kas.moveOut');
  await tap(page, 'money.move.kind.expense');
  await expect(page.getByTestId('money.move.category')).toContainText('Sewa tempat');
  await fill(page, 'money.move.amount', '20000');
  await fill(page, 'money.move.reason', 'Token listrik');
  await expect(page.getByTestId('money.move.primaryHint')).toContainText('Pilih kategori.');
  await tap(page, 'money.move.showMissing');
  await expect(page.getByTestId('money.move.category').first()).toBeInViewport({ ratio: 1 });
  await shoot(page, 'move-category-asked');
  await tap(page, 'money.move.category.utilities');
  // A store cost is saved with its receipt photo.
  await tap(page, 'money.move.receipt.press');
  await shoot(page, 'move-expense');
  await tap(page, 'money.move.primary');

  await tap(page, 'money.kas.moveIn');
  await tap(page, 'money.move.kind.income');
  await fill(page, 'money.move.amount', '15000');
  await fill(page, 'money.move.reason', 'LCD bekas');
  await tap(page, 'money.move.category.scrap');
  await shoot(page, 'move-income');
  await tap(page, 'money.move.primary');

  const moves = page.getByTestId('money.kas.moves');
  await expect(moves).toContainText('Listrik & air');
  await expect(moves).toContainText('Jual barang bekas');
  await moves.scrollIntoViewIfNeeded();
  await shoot(page, 'kas-moves');

  // The rent goes out of the bank, not the drawer: an owner picks the account it was paid from.
  await tap(page, 'money.kas.moveOut');
  await tap(page, 'money.move.kind.expense');
  await page.getByTestId('money.move.through').getByText('Transfer BRI').first().click();
  await fill(page, 'money.move.amount', '1500000');
  await fill(page, 'money.move.reason', 'Sewa November');
  await tap(page, 'money.move.category.utilities');
  // A cost from the bank carries its receipt too.
  await tap(page, 'money.move.receipt.press');
  await shoot(page, 'move-expense-bank');
  await tap(page, 'money.move.primary');
  // Not one of the drawer's moves: it shows on the bank's line in Uang saat ini.
  await expect(moves).not.toContainText('Sewa November');
  await tap(page, 'money.kas.positions');
  await expect(page.getByTestId('money.positions.flows')).toContainText('\u2212Rp\u00a01.500.000');
  await page
    .getByTestId('money.positions.flows')
    .getByText('Transfer BRI')
    .scrollIntoViewIfNeeded();
  await shoot(page, 'positions-bank-cost');
});

/**
 * Price categories on the phone: the business owner opens Kategori harga in Pengaturan, adds a
 * category with its bon limit and removes one after confirming; each is saved at once.
 */
import type { Page } from '@playwright/test';

import { expect, shoot as check, test } from './qa';
import { toServisan } from './shell';

const tap = (page: Page, testID: string) => page.getByTestId(testID).first().click();
const shoot = (page: Page, name: string) => check(page, 'price-categories', name);

test('an owner adds a price category and removes one, each saved at once', async ({ page }) => {
  await page.goto('/?screen=repair&state=owner');
  await toServisan(page);
  await tap(page, 'ui.avatarButton');
  await tap(page, 'shell-open-settings');
  await tap(page, 'settings-section-sales');
  await tap(page, 'settings-price-categories');
  await expect(page.getByTestId('sales.categories.row.c-reseller')).toContainText('Reseller');
  await shoot(page, 'categories');

  await tap(page, 'sales.categories.add');
  await page.getByTestId('sales.categories.edit.name.field').fill('Teknisi luar');
  await page.getByTestId('sales.categories.edit.bon.field').fill('500000');
  // With a bon limit comes how long a bon may stay unpaid: 30 days unless changed.
  await expect(page.getByTestId('sales.categories.edit.days.field')).toHaveValue('30');
  await page.getByTestId('sales.categories.edit.days.field').fill('14');
  await shoot(page, 'added');
  await tap(page, 'sales.categories.edit.primary');
  await expect(page.getByText('Kategori Teknisi luar disimpan.')).toBeVisible();
  await expect(page.getByTestId('sales.categories')).toContainText('Rp\u00a0500.000');
  await expect(page.getByTestId('sales.categories')).toContainText('Bon\u00a014\u00a0hari');
  await shoot(page, 'saved');

  await tap(page, 'sales.categories.row.c-grosir');
  await shoot(page, 'edit');
  await tap(page, 'sales.categories.edit.remove');
  await expect(page.getByTestId('sales.categories.edit.removeConfirm')).toBeVisible();
  await shoot(page, 'remove-confirm');
  await page.getByRole('button', { name: 'Hapus' }).last().click();
  await expect(page.getByText('Kategori Grosir dihapus.')).toBeVisible();
  await expect(page.getByTestId('sales.categories.row.c-grosir')).toHaveCount(0);
  await shoot(page, 'removed');
});

test('an owner sets how far under Umum a category buys each item category', async ({ page }) => {
  await page.goto('/?screen=repair&state=owner');
  await toServisan(page);
  await tap(page, 'ui.avatarButton');
  await tap(page, 'shell-open-settings');
  await tap(page, 'settings-section-sales');
  await tap(page, 'settings-price-categories');
  await expect(page.getByTestId('sales.categories.rules.c-reseller')).toContainText('Belum ada');
  await tap(page, 'sales.categories.rules.c-reseller');
  await expect(page.getByTestId('sales.rules.primary')).toBeDisabled();
  await shoot(page, 'rules-empty');

  // One percent for every category, then one of them apart; none passes 90%.
  // Typed, it fills nothing and holds the save until "Terapkan".
  await page.getByTestId('sales.rules.all.field').fill('15');
  await expect(page.getByTestId('sales.rules.percent.cat-chg.field')).toHaveValue('');
  await expect(page.getByTestId('sales.rules.primary')).toBeDisabled();
  await tap(page, 'sales.rules.apply');
  await expect(page.getByTestId('sales.rules.percent.cat-chg.field')).toHaveValue('15');
  await page.getByTestId('sales.rules.percent.cat-chg.field').fill('95');
  await expect(page.getByTestId('sales.rules.percent.cat-chg.field')).toHaveValue('15');
  await page.getByTestId('sales.rules.percent.cat-chg.field').fill('10');
  await expect(page.getByTestId('sales.rules.all.field')).toHaveValue('');
  await page.getByTestId('sales.rules.percent.cat-lcd.field').fill('30');
  // What it comes to, and the goods it would sell at a loss.
  await expect(page.getByTestId('sales.rules')).toContainText('menjadi');
  await shoot(page, 'rules-filled');
  await page.getByTestId('sales.rules.belowCost.cat-lcd').scrollIntoViewIfNeeded();
  await expect(page.getByTestId('sales.rules.belowCost.cat-lcd')).toContainText('di bawah modal');
  await shoot(page, 'rules-below-cost');
  await page.getByTestId('sales.rules.back').click();
  await expect(page.getByText('Potongan yang belum disimpan akan hilang.')).toBeVisible();
  await shoot(page, 'rules-leave');
  await page.getByRole('button', { name: 'Tetap di sini' }).click();
  await tap(page, 'sales.rules.primary');
  await expect(page.getByText('Potongan harga Reseller disimpan.')).toBeVisible();
  await expect(page.getByTestId('sales.categories.rules.c-reseller')).toContainText(
    '10% sampai 30%',
  );
  await shoot(page, 'rules-saved');
});

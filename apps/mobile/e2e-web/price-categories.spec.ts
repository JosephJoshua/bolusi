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

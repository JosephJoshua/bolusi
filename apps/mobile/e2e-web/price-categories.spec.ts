/**
 * Price categories on the phone: the business owner opens Kategori harga in Pengaturan, adds a
 * category with its bon limit, removes one after confirming, and saves the list.
 */
import type { Page } from '@playwright/test';

import { expect, shoot as check, test } from './qa';
import { toServisan } from './shell';

const tap = (page: Page, testID: string) => page.getByTestId(testID).first().click();
const shoot = (page: Page, name: string) => check(page, 'price-categories', name);

test('an owner adds a price category, removes one and saves', async ({ page }) => {
  await page.goto('/?screen=repair&state=owner');
  await toServisan(page);
  await tap(page, 'ui.avatarButton');
  await tap(page, 'shell-open-settings');
  await tap(page, 'settings-price-categories');
  await expect(page.getByTestId('sales.categories.row.c-reseller.name.field')).toHaveValue(
    'Reseller',
  );
  await shoot(page, 'categories');

  await tap(page, 'sales.categories.add');
  const names = page.locator('[data-testid$=".name.field"]');
  await names.last().fill('Teknisi luar');
  const bons = page.locator('[data-testid$=".bon.field"]');
  await bons.last().fill('500000');
  await shoot(page, 'added');

  await tap(page, 'sales.categories.row.c-grosir.remove');
  await expect(page.getByTestId('sales.categories.removeConfirm')).toBeVisible();
  await shoot(page, 'remove-confirm');
  await page.getByRole('button', { name: 'Hapus' }).last().click();

  await tap(page, 'sales.categories.primary');
  await expect(page.getByText('Kategori harga disimpan.')).toBeVisible();
  await shoot(page, 'saved');
});

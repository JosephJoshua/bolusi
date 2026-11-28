// The repair price list on the phone: the counter looks a price up from the Harga section, the
// business owner adds rows one after another, and a store owner prices this store apart.
import type { Page } from '@playwright/test';

import { expect, shoot as check, test } from './qa';
import { toServisan } from './shell.js';

type Role = 'owner' | 'counter' | 'storeOwner';

async function openPrices(page: Page, role: Role, tablet = false): Promise<void> {
  await page.goto(`/?screen=repair&state=${role}${tablet ? '&frame=tablet' : ''}`);
  await toServisan(page);
  await tap(page, 'repair.sections.prices');
  await expect(page.getByTestId('repair.prices.items')).toBeVisible();
}

const tap = (page: Page, testID: string) => page.getByTestId(testID).first().click();
const fill = (page: Page, testID: string, text: string) =>
  page.getByTestId(`${testID}.field`).first().fill(text);
const shoot = (page: Page, name: string) => check(page, 'prices', name);
const toast = (page: Page) => page.getByTestId('toast').filter({ visible: true }).last();
/** The list's rows, not the price or store-price parts inside them. */
const rowsOf = (page: Page) =>
  page.locator(
    '[data-testid^="repair.prices.row."]:not([data-testid$=".amount"]):not([data-testid$=".storePrice"])',
  );

test('the counter finds a price by a phone typed loosely, and narrows to one repair', async ({
  page,
}) => {
  await openPrices(page, 'counter');
  await shoot(page, 'list-counter');
  await fill(page, 'repair.prices.search', 'redmi not 10');
  const first = page.locator('[data-testid^="repair.prices.row."]').first();
  await expect(first).toContainText('Redmi Note 10');
  await shoot(page, 'list-search');
  // The counter only reads the list: its rows are not buttons.
  await expect(page.getByRole('button', { name: /Redmi Note 10/ })).toHaveCount(0);

  await fill(page, 'repair.prices.search', '');
  await tap(page, 'repair.prices.type.battery');
  // Narrowed to one repair, the rows name only their grade, and only battery phones are left.
  const rows = rowsOf(page);
  await expect(rows.first()).toContainText('iPhone 11');
  for (const row of await rows.all()) await expect(row).not.toContainText('Ganti baterai');
  await shoot(page, 'list-battery');
});

test('the owner adds a price, then the next one for the same phones', async ({ page }) => {
  await openPrices(page, 'owner');
  await tap(page, 'repair.prices.add');
  await expect(page.getByTestId('repair.priceForm')).toBeVisible();
  await shoot(page, 'form-top');
  await tap(page, 'repair.priceForm.type.screen');
  await fill(page, 'repair.priceForm.models.search', 'Galaxy A15');
  await tap(page, 'repair.priceForm.models.typed');
  await tap(page, 'repair.priceForm.grade.original');
  await fill(page, 'repair.priceForm.amount', '560000');
  await shoot(page, 'form-new');

  await tap(page, 'repair.priceForm.another');
  await expect(toast(page)).toContainText('(Original)');
  // The type and phones stay, the next grade is picked, and the price is empty again.
  await expect(page.getByTestId('repair.priceForm.models.picked.0')).toContainText('Galaxy A15');
  await expect(page.getByTestId('repair.priceForm.amount.field')).toHaveValue('');
  await fill(page, 'repair.priceForm.amount', '320000');
  await shoot(page, 'form-another');
  await tap(page, 'repair.priceForm.primary');

  // Saved in the grade after the first one: the toast names it.
  await expect(toast(page)).toContainText('(OEM)');
  // Exactly one phone's code lists only that phone's rows, not the A12 or C15 a typo away.
  await fill(page, 'repair.prices.search', 'a15');
  await expect(rowsOf(page)).toHaveCount(2);
  for (const row of await rowsOf(page).all()) await expect(row).toContainText('Galaxy A15');
  await shoot(page, 'list-added');
});

test('a phone already priced for the repair and grade is named before saving', async ({ page }) => {
  await openPrices(page, 'owner');
  await tap(page, 'repair.prices.add');
  await tap(page, 'repair.priceForm.type.screen');
  await fill(page, 'repair.priceForm.models.search', 'Redmi Note 10');
  await tap(page, 'repair.priceForm.models.typed');
  await tap(page, 'repair.priceForm.grade.original');
  await fill(page, 'repair.priceForm.amount', '600000');
  await expect(page.getByTestId('repair.priceForm.modelsProblem')).toContainText('Redmi Note 10');
  await shoot(page, 'form-repeated');
});

test('a store owner prices this store apart from the list', async ({ page }) => {
  await openPrices(page, 'storeOwner');
  await expect(page.getByTestId('repair.prices.add')).toHaveCount(0);
  await fill(page, 'repair.prices.search', 'redmi 9a');
  const found = page.locator('[data-testid^="repair.prices.row."]').first();
  await expect(found).toContainText('Redmi 9A');
  await found.click();
  await expect(page.getByTestId('repair.priceForm')).toContainText('Redmi 9A');
  await expect(page.getByTestId('repair.priceForm')).toBeVisible();
  await tap(page, 'repair.priceForm.storeOwn');
  await fill(page, 'repair.priceForm.storeAmount', '275000');
  await shoot(page, 'form-store');
  await tap(page, 'repair.priceForm.primary');
  await expect(toast(page)).toBeVisible();
  await expect(
    page.locator('[data-testid^="repair.prices.row."][data-testid$=".storePrice"]').first(),
  ).toBeVisible();
  await shoot(page, 'list-store');
});

test('on a tablet the price list has room for every phone', async ({ page }) => {
  await page.setViewportSize({ width: 800, height: 1280 });
  await openPrices(page, 'owner', true);
  await shoot(page, 'list-tablet');
  await page.setViewportSize({ width: 1280, height: 800 });
  await shoot(page, 'list-tablet-landscape');
});

test('the owner raises the prices of one repair by a percentage, and takes it back', async ({
  page,
}) => {
  await openPrices(page, 'owner');
  await tap(page, 'repair.prices.type.chargingPort');
  const amounts = page
    .locator('[data-testid^="repair.prices.row."][data-testid$=".amount"]')
    .filter({ visible: true });
  await expect(amounts).toHaveCount(3);
  await expect(amounts.first()).toContainText('125.000');

  await tap(page, 'repair.prices.adjust');
  await fill(page, 'repair.prices.adjust.value', '10');
  await shoot(page, 'adjust');
  await tap(page, 'repair.prices.adjust.primary');
  await expect(page.getByTestId('repair.prices.items')).toBeVisible();
  await expect(amounts.first()).toContainText('138.000');
  await expect(toast(page)).toContainText('3 harga diubah.');
  await shoot(page, 'adjusted');

  await toast(page).getByTestId('toast.action').click();
  await expect(amounts.first()).toContainText('125.000');
});

test('a store owner raises this store’s prices of one repair by rupiah, and takes it back', async ({
  page,
}) => {
  await openPrices(page, 'storeOwner');
  await tap(page, 'repair.prices.type.chargingPort');
  const amounts = page
    .locator('[data-testid^="repair.prices.row."][data-testid$=".amount"]')
    .filter({ visible: true });
  await expect(amounts).toHaveCount(3);
  await expect(amounts.first()).toContainText('125.000');

  await tap(page, 'repair.prices.adjust');
  await expect(page.getByText('Berlaku untuk harga toko ini')).toBeVisible();
  await tap(page, 'repair.prices.adjust.unit.rupiah');
  await fill(page, 'repair.prices.adjust.value', '5000');
  await tap(page, 'repair.prices.adjust.primary');
  await expect(amounts.first()).toContainText('130.000');
  await expect(toast(page)).toContainText('3 harga diubah.');
  await shoot(page, 'store-adjusted');

  await toast(page).getByTestId('toast.action').click();
  await expect(amounts.first()).toContainText('125.000');
});

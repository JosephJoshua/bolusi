/**
 * Products with options on the phone (a softcase's colours): the category's "Stok per pilihan"
 * field, an item's Pilihan with each colour's stock, "Tambah pilihan", and a new product added with
 * several colours at once. Screenshots go to `artifacts/options/`.
 */
import type { Page } from '@playwright/test';

import { expect, shoot as check, test } from './qa';

const tap = (page: Page, testID: string) => page.getByTestId(testID).first().click();

async function openStock(page: Page): Promise<void> {
  await page.setViewportSize({ width: 360, height: 760 });
  await page.goto('/?screen=repair&state=owner');
  await tap(page, 'shell-tabs.items');
  await tap(page, 'items.sections.stock');
}

async function row(page: Page, name: string) {
  await page.getByTestId('inventory.list.search.field').first().fill(name);
  return page.locator('[data-testid^="inventory.list.row."]', { hasText: name }).first();
}

test('an option lists its siblings and adds another colour', async ({ page }) => {
  const shoot = (name: string) => check(page, 'options', name);
  await openStock(page);
  await (await row(page, 'Softcase Apple iPhone 13 Hitam')).click();
  const section = page.getByTestId('inventory.part.options').first();
  await expect(section).toBeVisible();
  await expect(section).toContainText('Biru');
  await section.scrollIntoViewIfNeeded();
  await shoot('section');

  await tap(page, 'inventory.part.options.add');
  // Colours the product already has are not offered again.
  await expect(page.getByTestId('inventory.form.field.w').first()).not.toContainText('Hitam');
  await page.getByTestId('inventory.form.field.w').first().getByText('Merah').click();
  await shoot('add-option');
  await tap(page, 'inventory.form.primary');
  await expect(page.getByTestId('inventory.part.options').first()).toContainText('Merah');
  await page.getByTestId('inventory.part.options').first().scrollIntoViewIfNeeded();
  await shoot('added');
});

test('a new product takes several colours, each with its own stock', async ({ page }) => {
  const shoot = (name: string) => check(page, 'options', name);
  await openStock(page);
  await tap(page, 'inventory.list.add');
  await tap(page, 'inventory.form.category.cat-case');
  const colours = page.getByTestId('inventory.form.field.w').first();
  await colours.getByText('Hitam').click();
  await colours.getByText('Bening').click();
  await expect(page.getByTestId('inventory.form.options').first()).toContainText('Bening');
  await page.getByTestId('inventory.form.autoName').first().scrollIntoViewIfNeeded();
  await shoot('new-product');
  // The colour alone names no product: a phone or a typed name does, and each name is read first.
  await tap(page, 'inventory.form.primary');
  await expect(page.getByText('Tulis nama barang dulu.').first()).toBeVisible();
  const names = page.getByTestId('inventory.form.newItems').first();
  await tap(page, 'inventory.form.editName');
  await page.getByTestId('inventory.form.name.field').first().fill('Case motif bunga');
  await expect(names).toContainText('Case motif bunga Bening');
  await names.scrollIntoViewIfNeeded();
  await shoot('new-product-typed');
  await page.getByTestId('inventory.form.price.field').first().fill('35000');
  await page.getByTestId('inventory.form.price').first().scrollIntoViewIfNeeded();
  await shoot('new-product-price');
  await tap(page, 'inventory.form.primary');
  await expect(page.getByTestId('inventory.part.options').first()).toContainText('Bening');
  await shoot('new-product-saved');
  await expect(page.getByTestId('inventory.part.prices').first()).toContainText('35.000');
});

test('a category field is marked as stocked per choice', async ({ page }) => {
  await openStock(page);
  await tap(page, 'inventory.list.filter');
  await tap(page, 'inventory.filterStep.categories');
  await tap(page, 'inventory.categories.row.cat-case');
  await tap(page, 'inventory.categoryForm.field.w');
  await expect(page.getByTestId('inventory.categoryForm.field.w.stocked').first()).toBeVisible();
  await page.getByTestId('inventory.categoryForm.field.w.stocked').first().scrollIntoViewIfNeeded();
  // The option chips are drawn 28 dp and reach the touch floor through hitSlop on a phone, which
  // React Native Web does not draw (Chip.tsx).
  await check(page, 'options', 'category-field', { allow: ['target-size'] });
});

test('one colour gets its own price, and the others keep the product’s', async ({ page }) => {
  const shoot = (name: string) => check(page, 'options', name);
  await openStock(page);
  await (await row(page, 'Softcase Apple iPhone 13 Hitam')).click();
  await tap(page, 'inventory.part.prices.edit.option');
  await expect(page.getByTestId('sales.priceStep.c-reseller.field').first()).toHaveValue('');
  // Each empty field says what the option sells at then: the product's price.
  await expect(page.getByTestId('sales.priceStep.c-reseller.note').first()).toContainText(
    'Jika kosong',
  );
  await expect(page.getByTestId('sales.priceStep.forProduct').first()).toContainText('Hitam');
  await page.getByTestId('sales.priceStep.c-reseller.field').first().fill('45000');
  await shoot('option-price');
  await tap(page, 'sales.priceStep.primary');
  const reseller = page.getByTestId('inventory.part.prices.c-reseller').first();
  await expect(reseller).toContainText('45.000');
  await expect(reseller).toContainText('Khusus pilihan ini (harga barang');
  await expect(page.getByTestId('inventory.part.prices.forProduct').first()).toContainText(
    'Harga lain',
  );
  await reseller.scrollIntoViewIfNeeded();
  await shoot('option-price-saved');
});

test('a barcode another item already has is noted under the field, and the item still saves', async ({
  page,
}) => {
  const shoot = (name: string) => check(page, 'options', name);
  await openStock(page);
  await tap(page, 'inventory.list.add');
  await page.getByTestId('inventory.form.name.field').first().fill('Baterai Redmi 9 KW');
  await page.getByTestId('inventory.form.barcode.field').first().fill('6941059648208');
  const note = page.getByTestId('inventory.form.barcodeUsed').first();
  await expect(note).toContainText('Barcode ini juga di Baterai');
  await note.scrollIntoViewIfNeeded();
  await shoot('barcode-used');
  await tap(page, 'inventory.form.primary');
  await expect(page.getByTestId('inventory.part.summary').first()).toBeVisible();
});

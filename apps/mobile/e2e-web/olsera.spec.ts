/**
 * "Impor dari Olsera" on the phone, over the demo's made-up export: reached from adding an item,
 * the file read into a preview (new items, stock here, skipped, needing a look), an Olsera category
 * sent to no category, then the import. Screenshots go to `artifacts/<project>/olsera/`.
 *
 * HONEST CEILING: a browser approximation of the phone; the demo picks its own file, so the system
 * picker is not exercised. The command and its permissions are unit tested.
 */
import type { Page } from '@playwright/test';

import { expect, shoot as check, test } from './qa';

const tap = (page: Page, testID: string) => page.getByTestId(testID).first().click();

test('an Olsera export is previewed, then imported into Barang', async ({ page }) => {
  const shoot = (name: string) => check(page, 'olsera', name);
  await page.setViewportSize({ width: 360, height: 760 });
  await page.goto('/?screen=repair&state=owner');
  await tap(page, 'shell-tabs.items');
  await tap(page, 'items.sections.stock');
  await tap(page, 'inventory.list.add');
  await expect(page.getByTestId('inventory.form.olsera').first()).toBeVisible();
  await shoot('add-form');

  await tap(page, 'inventory.form.olsera');
  await expect(page.getByTestId('inventory.olsera.pick').first()).toBeVisible();
  await shoot('pick');

  await tap(page, 'inventory.olsera.primary');
  const preview = page.getByTestId('inventory.olsera.preview').first();
  await expect(preview).toBeVisible();
  await expect(preview).toContainText('Softcase macaron Oppo A17 Ungu');
  await expect(page.getByTestId('inventory.olsera.primary').first()).toContainText('Impor');
  await shoot('preview');

  // What needs a look: stock below zero, no sell price, the product listed twice.
  await tap(page, 'inventory.olsera.view.noted');
  await expect(preview).toContainText('Stok Olsera minus, dicatat 0');
  await expect(preview).toContainText('Belum ada harga jual');
  await shoot('noted');

  // Items Barang already has here are skipped, never counted twice.
  await tap(page, 'inventory.olsera.view.skip');
  await expect(preview).toContainText(/Konektor cas Type-\u2060?C universal/);
  await expect(preview).toContainText('Sudah ada, stok tidak ditambah');
  await shoot('skipped');

  // Each Olsera category's place in Barang, on a step of its own: "Jasa" goes in none here.
  await tap(page, 'inventory.olsera.categories.edit');
  await expect(page.getByTestId('inventory.olsera.categoriesStep').first()).toBeVisible();
  await shoot('categories');
  // The row is Olsera's "Jasa"; Barang's own Jasa category is a choice on every row.
  const jasa = page
    .getByTestId(/^inventory\.olsera\.category\.\d+$/)
    .filter({ hasText: /^Jasa\s· / });
  await jasa.getByText('Tanpa kategori').click();
  await tap(page, 'inventory.olsera.categoriesStep.primary');
  await expect(page.getByTestId('inventory.olsera.categories.summary').first()).toContainText(
    '1 tanpa kategori',
  );

  await tap(page, 'inventory.olsera.primary');
  await expect(page.getByTestId('inventory.olsera.confirm').first()).toBeVisible();
  await shoot('confirm');
  await tap(page, 'inventory.olsera.confirm.confirm');
  await expect(page.getByTestId('inventory.olsera.done').first()).toContainText('barang diimpor');
  await shoot('done');

  // Back in the list, the imported items are there with their stock.
  await tap(page, 'inventory.olsera.primary');
  await page.getByTestId('inventory.list.search.field').first().fill('macaron');
  await expect(page.locator('[data-testid^="inventory.list.row."]').first()).toContainText(
    'Softcase macaron',
  );
  await shoot('imported');
});

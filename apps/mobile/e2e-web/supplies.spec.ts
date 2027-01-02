/**
 * Glue and tools for repair work on the phone: a technician takes some from the item's page under
 * their own name and puts back what was not used; the counter records cash a technician took to buy
 * some; the owner reads who took what in Laporan. Screenshots go to `artifacts/supplies/`.
 */
import type { Page } from '@playwright/test';

import { expect, sheetUp, shoot as check, test } from './qa';
import { openReport, toServisan } from './shell';

const tap = (page: Page, testID: string) => page.getByTestId(testID).first().click();
const fill = (page: Page, testID: string, text: string) =>
  page.getByTestId(`${testID}.field`).first().fill(text);
const shoot = (page: Page, name: string) => check(page, 'supplies', name);

async function openGlue(page: Page): Promise<void> {
  await tap(page, 'shell-tabs.items');
  const stock = page.getByTestId('items.sections.stock');
  if (await stock.first().isVisible()) await stock.first().click();
  await fill(page, 'inventory.list.search', 'lem b7000');
  const row = page.locator('[data-testid^="inventory.list.row."]').first();
  await expect(row).toContainText('Lem B7000');
  await row.click();
}

test('a technician takes from stock for work, and puts back what was not used', async ({
  page,
}) => {
  await page.goto('/?screen=repair&state=technician');
  await toServisan(page);
  await openGlue(page);
  await expect(page.getByTestId('inventory.part.work').first()).toBeVisible();
  await shoot(page, 'item-technician');
  await tap(page, 'inventory.part.work');
  await sheetUp(page, 'inventory.part.workSheet');
  await page.getByRole('button', { name: 'Tambah', exact: true }).first().click();
  await shoot(page, 'take');
  await tap(page, 'inventory.part.workSheet.save');
  await expect(page.getByTestId('inventory.part.workSheet')).toBeHidden();
  const taken = page
    .getByTestId(/^inventory\.part\.timeline\.entry\..+\.open$/)
    .filter({ hasText: 'Diambil untuk kerja' })
    .first();
  await taken.scrollIntoViewIfNeeded();
  await shoot(page, 'taken');
  await taken.click();
  await sheetUp(page, 'inventory.part.workSheet');
  await shoot(page, 'put-back');
  await tap(page, 'inventory.part.workSheet.save');
  await expect(page.getByText('Dikembalikan, tidak jadi digunakan').first()).toBeVisible();
});

test('an owner takes from stock for work from the stock card', async ({ page }) => {
  await page.goto('/?screen=repair&state=owner');
  await openGlue(page);
  await page.getByTestId('inventory.part.work').first().scrollIntoViewIfNeeded();
  await shoot(page, 'item-owner');
});

test('cash a technician took to buy glue says who took it', async ({ page }) => {
  await page.goto('/?screen=repair&state=counter');
  await toServisan(page);
  await tap(page, 'shell-tabs.kas');
  await tap(page, 'money.kas.moveOut');
  await tap(page, 'money.move.kind.expense');
  await fill(page, 'money.move.amount', '35000');
  await fill(page, 'money.move.reason', 'Lem UV dan pinset');
  await tap(page, 'money.move.category.repair-supplies');
  await expect(page.getByTestId('money.move.primaryHint')).toContainText('Pilih teknisinya.');
  await page.getByTestId('money.move.takenBy').first().scrollIntoViewIfNeeded();
  await shoot(page, 'cash-who');
  await page
    .getByTestId(/^money\.move\.takenBy\./)
    .first()
    .click();
  await tap(page, 'money.move.receipt.press');
  await expect(page.getByTestId('money.move.receiptThumb.image')).toBeVisible();
  await shoot(page, 'cash-filled');
  await tap(page, 'money.move.primary');
  await expect(page.getByTestId('money.kas.moves')).toContainText('Lem UV dan pinset');
  await tap(page, 'money.kas.history');
  await expect(page.getByTestId('money.history')).toContainText('Uang diambil oleh');
  await shoot(page, 'cash-history');
});

test('Laporan lists what each technician took and bought, down to the records', async ({
  page,
}) => {
  await page.goto('/?screen=reports&state=stores');
  await openReport(page, 'repairs');
  const table = page.getByTestId('reports-table-repairSupplies');
  await table.scrollIntoViewIfNeeded();
  await expect(table).toContainText('Lem dan alat servis');
  await shoot(page, 'report');
  await page
    .getByTestId(/^reports-table-repairSupplies-t/)
    .first()
    .click();
  await expect(page.getByTestId('reports-records')).toBeVisible();
  await shoot(page, 'report-records');
});

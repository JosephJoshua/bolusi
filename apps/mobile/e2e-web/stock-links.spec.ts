/**
 * An item's stock history opens what each movement was for: a sale from Jual opens its detail in
 * Riwayat penjualan. Screenshots go to `artifacts/stock-links/`.
 */
import type { Page } from '@playwright/test';

import { expect, shoot as check, test } from './qa';

const tap = (page: Page, testID: string) => page.getByTestId(testID).first().click();
const fill = (page: Page, testID: string, text: string) =>
  page.getByTestId(`${testID}.field`).first().fill(text);
const shoot = (page: Page, name: string) => check(page, 'stock-links', name);

test('a sold tempered glass shows the sale in its history, and the sale opens from there', async ({
  page,
}) => {
  await page.setViewportSize({ width: 360, height: 760 });
  await page.goto('/?screen=repair&state=owner');
  await tap(page, 'shell-tabs.sell');
  await fill(page, 'sales.sell.search', 'tempered a14');
  const glass = page.getByTestId(/^sales\.sell\.row\.[^.]+$/).first();
  await expect(glass).toContainText('Tempered glass');
  await glass.click();
  await tap(page, 'sales.sell.cart.pay');
  await tap(page, 'sales.sell.checkout.pay.line0.method.cash');
  await fill(page, 'sales.sell.checkout.pay.line0.tendered', '500000');
  await tap(page, 'sales.sell.checkout.primary');
  const changeCheck = page.getByTestId('sales.sell.checkout.changeCheck.confirm');
  if (await changeCheck.isVisible().catch(() => false)) await changeCheck.click();
  await expect(page.getByTestId('sales.sell.done.change').first()).toBeVisible();
  await page.getByRole('button', { name: 'Penjualan baru' }).first().click();

  await tap(page, 'shell-tabs.items');
  await tap(page, 'items.sections.stock');
  await page.getByTestId('inventory.list.search.field').first().fill('tempered a14');
  const row = page.locator('[data-testid^="inventory.list.row."]').first();
  await expect(row).toContainText('Tempered glass');
  await row.click();
  const sold = page
    .getByTestId(/^inventory\.part\.timeline\.entry\..+\.open$/)
    .filter({ hasText: 'Terjual' })
    .first();
  await sold.scrollIntoViewIfNeeded();
  await shoot(page, 'history');
  await sold.click();
  await expect(page.getByTestId('sales.history.sale.facts').first()).toBeVisible();
  await shoot(page, 'sale');
});

test('an item sent to another store opens its Kiriman from the history', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 760 });
  await page.goto('/?screen=repair&state=owner');
  await page.getByTestId('shell-tabs.items').first().click();
  await page.getByTestId('items.sections.stock').first().click();
  await page.getByTestId('inventory.list.search.field').first().fill('a14 original');
  const row = page.locator('[data-testid^="inventory.list.row."]').first();
  await expect(row).toContainText('LCD Samsung Galaxy A14');
  await row.click();
  const sent = page
    .getByTestId(/^inventory\.part\.timeline\.entry\..+\.open$/)
    .filter({ hasText: 'Dikirim lewat' })
    .first();
  await sent.scrollIntoViewIfNeeded();
  await shoot(page, 'history-transfer');
  await sent.click();
  await expect(page.getByTestId('inventory.transfer.stage').first()).toBeVisible();
  await shoot(page, 'transfer');
  // Back returns to the item, not to the Kiriman list.
  await page.getByRole('button', { name: 'Kembali' }).filter({ visible: true }).first().click();
  await expect(sent).toBeVisible();
});

test('a quote short of stock opens the item, and an item says which servisan waits for it', async ({
  page,
}) => {
  await page.setViewportSize({ width: 360, height: 760 });
  await page.goto('/?screen=repair&state=owner');
  await tap(page, 'shell-tabs.sell');
  await page.getByTestId('sell.sections.quotes').filter({ visible: true }).click();
  await page
    .getByTestId(/^sales\.quotes\.row\.[^.]+$/)
    .first()
    .click();
  const short = page.getByTestId('sales.quotes.quote.line.1.flag').first();
  await expect(short).toHaveText('Stok tinggal 3, kurang 17');
  await short.scrollIntoViewIfNeeded();
  await shoot(page, 'quote-short');
  await short.click();
  await expect(page.getByTestId('inventory.part.elsewhere').first()).toBeVisible();
  await shoot(page, 'quote-short-item');
  // Back shows the quote again.
  await page.getByTestId('inventory.part.back').first().click();
  await expect(short).toBeVisible();
  await page.getByTestId('sales.quotes.quote.back').first().click();

  await page.getByTestId('shell-tabs.items').filter({ visible: true }).click();
  await tap(page, 'items.sections.stock');
  await page.getByTestId('inventory.list.search.field').first().fill('ic power redmi note 12');
  await page
    .locator('[data-testid^="inventory.list.row."]')
    .filter({ hasText: 'IC power Redmi Note 12' })
    .first()
    .click();
  const waited = page.getByTestId('inventory.part.waited').first();
  await waited.scrollIntoViewIfNeeded();
  await shoot(page, 'waited-item');
  await waited.getByRole('link').first().click();
  await expect(page.getByTestId('repair.ticket.customer').first()).toBeVisible();
});

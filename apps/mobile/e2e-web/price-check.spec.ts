/**
 * "Cek harga" on the phone: a product's colours each with their stock, every price category's
 * price, the one picked marked. Screenshots go to `artifacts/price-check/`.
 */
import type { Page } from '@playwright/test';

import { expect, shoot as check, test } from './qa';

const tap = (page: Page, testID: string) => page.getByTestId(testID).first().click();

async function openPrices(page: Page): Promise<void> {
  await page.setViewportSize({ width: 360, height: 760 });
  await page.goto('/?screen=repair&state=owner');
  // Cek harga is Jual's: a customer's question at the counter.
  await tap(page, 'shell-tabs.sell');
  await tap(page, 'sell.sections.prices');
}

test('a product shows each colour’s stock and every category’s price', async ({ page }) => {
  const shoot = (name: string) => check(page, 'price-check', name);
  await openPrices(page);
  await expect(page.getByTestId('inventory.priceCheck.items').first()).toBeVisible();
  await shoot('list');

  await page.getByTestId('inventory.priceCheck.search.field').first().fill('softcase 13');
  const product = page.getByTestId('inventory.priceCheck.row.prod-case-ip13').first();
  await expect(product).toContainText('Softcase Apple iPhone 13');
  await expect(
    product.getByTestId('inventory.priceCheck.row.prod-case-ip13.options'),
  ).toContainText('Hitam');
  await expect(product).toContainText('Umum');
  await shoot('product');

  // Reseller marked: its price is the one that stands out.
  await page.getByTestId('inventory.priceCheck.marked').first().getByText('Reseller').click();
  await expect(
    product.getByTestId('inventory.priceCheck.row.prod-case-ip13.price.marked'),
  ).toContainText('Reseller');
  await shoot('reseller');
});

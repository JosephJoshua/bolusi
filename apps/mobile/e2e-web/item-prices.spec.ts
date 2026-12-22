/**
 * Harga jual on a Barang item on the phone: each category's price with where it comes from, and the
 * owner's step that changes the business's list. Screenshots go to `artifacts/item-prices/`.
 */
import { expect, shoot as check, test } from './qa';

test('an owner sees an item’s sell prices and changes Reseller', async ({ page }) => {
  const shoot = (name: string) => check(page, 'item-prices', name);
  await page.setViewportSize({ width: 360, height: 760 });
  await page.goto('/?screen=repair&state=owner');
  await page.getByTestId('shell-tabs.items').first().click();
  await page.getByTestId('items.sections.stock').first().click();
  await page.locator('[data-testid^="inventory.list.row."]').first().click();
  const section = page.getByTestId('inventory.part.prices').first();
  await expect(section).toBeVisible();
  await section.scrollIntoViewIfNeeded();
  await shoot('section');

  await page.getByTestId('inventory.part.prices.edit.list').first().click();
  await expect(page.getByTestId('sales.priceStep.c-reseller.field').first()).toBeVisible();
  await shoot('step');

  await page.getByTestId('sales.priceStep.c-reseller.field').first().fill('99000');
  await expect(page.getByTestId('sales.priceStep.c-reseller.belowCost').first()).toBeVisible();
  await shoot('below-cost');
  await page.getByTestId('sales.priceStep.primary').first().click();
  await expect(page.locator('[data-testid="toast"]:visible')).toHaveText(/Harga jual\sdisimpan/);
  await page.getByTestId('inventory.part.prices').first().scrollIntoViewIfNeeded();
  await shoot('saved');
});

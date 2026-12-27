/**
 * Many sell prices at once on the phone: "Isi harga" from the items with none yet, and "Ubah harga"
 * on ticked items, each one field an item. Screenshots go to `artifacts/price-sheet/`.
 */
import type { Page } from '@playwright/test';

import { expect, shoot as check, test } from './qa';

const shoot = (page: Page, name: string) => check(page, 'price-sheet', name);
const step = 'inventory.priceSheet';
const toast = (page: Page) => page.locator('[data-testid="toast"]:visible');

const rowsOf = (page: Page) =>
  page.getByTestId(/^inventory\.list\.row\.[^.]+$/).filter({ visible: true });

async function toStock(page: Page): Promise<void> {
  await page.setViewportSize({ width: 360, height: 760 });
  await page.goto('/?screen=repair&state=owner');
  await page.getByTestId('shell-tabs.items').first().click();
  await page.getByTestId('items.sections.stock').first().click();
  await expect(rowsOf(page).first()).toBeVisible();
}

test('an owner fills in the prices that are missing, and they leave the list', async ({ page }) => {
  await toStock(page);
  await page.getByTestId('inventory.list.filter').click();
  await page.getByTestId('inventory.filterStep.stock.unpriced').click();
  await shoot(page, 'filter');
  await page.getByTestId('inventory.filterStep.primary').click();
  const rows = rowsOf(page);
  await expect(rows.first()).toBeVisible();
  const before = await rows.count();
  await shoot(page, 'unpriced');
  await page.getByTestId('inventory.list.fillPrices').click();
  await expect(page.getByTestId(`${step}.row.0`)).toBeVisible();
  await shoot(page, 'fill');
  await page.getByTestId(`${step}.row.0.price.field`).fill('1000');
  await page.getByTestId(`${step}.row.0.price.field`).blur();
  await shoot(page, 'typed');
  await page.getByTestId(`${step}.primary`).click();
  await expect(toast(page)).toHaveText(/Harga 1\sbarang\sdisimpan/);
  await expect(rows).toHaveCount(before - 1);
  await toast(page).getByTestId('toast.action').click();
  await expect(rows).toHaveCount(before);
});

test('ticked items change price together, and leaving asks first', async ({ page }) => {
  await toStock(page);
  const row = (n: number) => rowsOf(page).nth(n);
  const first = (await row(0).boundingBox())!;
  await page.mouse.move(first.x + first.width / 3, first.y + first.height / 2);
  await page.mouse.down();
  await page.waitForTimeout(700);
  await page.mouse.up();
  await row(1).click();
  await row(2).click();
  await shoot(page, 'ticked');
  await page.getByTestId('inventory.list.many.prices').click();
  await expect(page.getByTestId(`${step}.row.0`)).toBeVisible();
  await page.getByTestId(`${step}.row.0.price.field`).fill('1000');
  await expect(page.getByTestId(`${step}.row.0.warning`)).toBeVisible();
  await shoot(page, 'below-cost');
  await page.getByTestId(`${step}.back`).first().click();
  await expect(page.getByText('Harga yang belum disimpan akan hilang.')).toBeVisible();
  await shoot(page, 'leave');
});

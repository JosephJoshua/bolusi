/**
 * "Isi lagi" on Status data: an intake and a sale the server refused open filled in, through the real
 * phone screens over the in-memory demo. A screenshot per step into `artifacts/refill/`.
 */
import type { Page } from '@playwright/test';

import { expect, shoot as check, test } from './qa';
import { toServisan } from './shell.js';

const shoot = (page: Page, name: string) => check(page, 'refill', name);
const refill = (page: Page, opId: string) =>
  page.getByTestId(`sync-rejected-refill-${opId}`).first();

async function toStatus(page: Page): Promise<void> {
  await page.goto('/?screen=repair&state=counter&refused=1');
  await toServisan(page);
  await page.locator('[data-testid^="ui.syncChip.icon"]').first().click();
  await expect(page.getByTestId('sync-rejected-section')).toBeVisible();
}

test('a refused intake opens filled in', async ({ page }) => {
  await toStatus(page);
  await shoot(page, '01-status');
  // One that can no longer be filled in says what to do instead.
  await refill(page, 'op-refused-old').click();
  await expect(page.getByText('Catat ulang dari awal.')).toBeVisible();
  await shoot(page, '02-gone');
  await refill(page, 'op-refused-intake').click();
  await expect(page.getByTestId('sync-rejected-section')).toHaveCount(0);
  await expect(page.locator('input[value="Yohanis Wenda"]').first()).toBeVisible();
  await shoot(page, '03-intake');
});

test('a refused sale opens as its cart, once', async ({ page }) => {
  await toStatus(page);
  await refill(page, 'op-refused-sale').click();
  await expect(page.getByTestId('sales.sell.cart.pieces').first()).toHaveText('2 barang');
  await shoot(page, '04-sale');
  // Pressed again, it is the same cart, not a second one.
  await page.locator('[data-testid^="ui.syncChip.icon"]').first().click();
  await refill(page, 'op-refused-sale').click();
  await expect(page.getByTestId('sales.sell.cart.pieces').first()).toHaveText('2 barang');
  await expect(page.getByText('Ditahan')).toHaveCount(0);
});

// A new store's price list, against a real server: the sheet starts with an empty row, so the owner
// types the first price straight in and saves it, and a fresh empty row waits for the next.
import { expect, test } from '@playwright/test';

import { ownerBrowser, shot, startLane, type RunningLane } from './lane.js';

let running: RunningLane;

test.afterAll(async () => {
  await running?.close();
});

test('the owner types the first price into an empty price list and saves it', async ({
  browser,
}) => {
  running = await startLane();
  const page = await (await browser.newContext()).newPage();
  await ownerBrowser(page, running);
  await page
    .getByRole('navigation', { name: 'Menu utama' })
    .getByRole('button', { name: 'Servisan', exact: true })
    .click();
  await page.getByTestId('nav.prices').click();
  const cell = (row: number, column: string) =>
    page.getByTestId(`repair.desk.prices.grid.cell.${String(row)}.${column}`);
  await expect(cell(0, 'type')).toBeVisible();
  await shot(page, 'prices-1-empty');

  await cell(0, 'type').click();
  await page.keyboard.type('Ganti layar');
  await page.keyboard.press('Tab');
  await page.keyboard.type('Samsung Galaxy A15');
  await page.keyboard.press('Tab');
  await page.keyboard.press('Tab');
  await page.keyboard.type('450000');
  await page.keyboard.press('Enter');
  await expect(cell(1, 'type')).toBeVisible();
  await page.getByTestId('repair.desk.prices.save').click();

  await expect(page.getByTestId('toast')).toContainText('1 harga disimpan.');
  await expect(cell(0, 'amount')).toHaveText('450.000');
  // The next line to type into is already there.
  await expect(cell(1, 'type')).toHaveText('');
  await shot(page, 'prices-2-saved');
});

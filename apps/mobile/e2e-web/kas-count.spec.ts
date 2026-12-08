/**
 * A blind count counted again keeps the first figure checked: the counter counts, checks, counts
 * again and saves, and the owner sees the first count beside the difference and when settling it.
 */
import type { Page } from '@playwright/test';

import { expect, shoot as check, test } from './qa';
import { toServisan } from './shell';

const tap = (page: Page, testID: string) => page.getByTestId(testID).first().click();
const fill = (page: Page, testID: string, text: string) =>
  page.getByTestId(`${testID}.field`).fill(text);
const shoot = (page: Page, name: string) => check(page, 'kas-count', name);

test('the counter counts blind, counts again, and the first figure is saved', async ({ page }) => {
  await page.goto('/?screen=repair&state=counter');
  await toServisan(page);
  await tap(page, 'shell-tabs.kas');
  await tap(page, 'money.kas.count');
  await fill(page, 'money.count.counted', '1000');
  await tap(page, 'money.count.primary');
  await expect(page.getByTestId('money.count.recount')).toBeVisible();
  await shoot(page, 'count-checked-off');
  await tap(page, 'money.count.recount');
  await fill(page, 'money.count.counted', '2000');
  await tap(page, 'money.count.primary');
  await expect(page.getByTestId('money.count.recount')).toHaveCount(0);
  await fill(page, 'money.count.note', 'Uang kecil di laci belakang');
  await tap(page, 'money.count.primary');
  await tap(page, 'money.kas.history');
  await expect(page.getByTestId('money.history')).toContainText('Hitungan pertama Rp 1.000');
  await shoot(page, 'history-first-count');
});

test('the owner sees the first count beside the difference and when settling it', async ({
  page,
}) => {
  await page.goto('/?screen=repair&state=owner');
  await toServisan(page);
  await tap(page, 'shell-tabs.kas');
  const differences = page.getByTestId('money.kas.differences');
  await expect(differences).toContainText('Hitungan pertama Rp 170.000');
  await differences.scrollIntoViewIfNeeded();
  await shoot(page, 'kas-difference');
  await page.locator('[data-testid^="money.kas.difference."]').first().click();
  await expect(page.getByTestId('money.settle.firstCounted')).toContainText('170.000');
  await shoot(page, 'settle-first-count');
});

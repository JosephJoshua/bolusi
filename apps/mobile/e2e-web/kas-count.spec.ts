/**
 * A blind count counted again keeps the first figure checked: the counter counts, checks, counts
 * again and saves, and the owner sees the first count beside the difference and when settling it.
 */
import type { Page } from '@playwright/test';

import { expect, shoot as check, test } from './qa';
import { addDrawer, toServisan } from './shell';

const tap = (page: Page, testID: string) => page.getByTestId(testID).first().click();
const fill = (page: Page, testID: string, text: string) =>
  page.getByTestId(`${testID}.field`).fill(text);
const shoot = (page: Page, name: string) => check(page, 'kas-count', name);

test('a phone whose sales have not arrived is named above the count', async ({ page }) => {
  await page.goto('/?screen=repair&state=counter&latedevice=1');
  await toServisan(page);
  await tap(page, 'shell-tabs.kas');
  await tap(page, 'money.kas.count');
  await expect(page.getByTestId('money.count.late')).toContainText('HP Kasir Depan');
  await shoot(page, 'count-late-device');
  // It only warns: the count goes on.
  await fill(page, 'money.count.counted', '1000');
  await tap(page, 'money.count.primary');
  await expect(page.getByTestId('money.count.recount')).toBeVisible();
});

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

test('a count checked and left is saved: opened again, it shows the same figure to count again', async ({
  page,
}) => {
  await page.goto('/?screen=repair&state=counter');
  await toServisan(page);
  await tap(page, 'shell-tabs.kas');
  await tap(page, 'money.kas.count');
  await fill(page, 'money.count.counted', '0');
  await tap(page, 'money.count.primary');
  await expect(page.getByTestId('money.count.recount')).toBeVisible();
  // Backed out once the check said it was off: nothing typed is lost, so no question is asked.
  await page.getByRole('button', { name: 'Kembali' }).first().click();
  await expect(page.getByTestId('money.kas.count')).toBeVisible();
  await tap(page, 'money.kas.count');
  // Opened again: the 0 stays, it reads as off, and it may only be counted again.
  await expect(page.getByTestId('money.count.countedValue')).toContainText('Rp 0');
  await expect(page.getByTestId('money.count.recount')).toBeVisible();
  // Said under the figure: when it was counted, beside counting again.
  await expect(page.getByTestId('money.count.keptAt')).toHaveText(/^Dihitung \d{2}\.\d{2}$/);
  await shoot(page, 'count-taken-up-again');
  await tap(page, 'money.count.recount');
  await fill(page, 'money.count.counted', '2000');
  await tap(page, 'money.count.primary');
  await fill(page, 'money.count.note', 'Uang kecil di laci belakang');
  await tap(page, 'money.count.primary');
  await tap(page, 'money.kas.history');
  // The owner sees the 0 first checked with the count after it: one closing, not two.
  const history = page.getByTestId('money.history');
  await expect(history).toContainText('Hitungan pertama Rp 0');
  await expect(history.getByText('Tutup kas', { exact: true })).toHaveCount(1);
  // Whoever counts blind does not read how far off it was.
  await expect(history).not.toContainText('Kurang');
  await shoot(page, 'history-check-kept');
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

test('the owner reads in Riwayat how far a count was off, the count read plain', async ({
  page,
}) => {
  await page.goto('/?screen=repair&state=owner');
  await toServisan(page);
  await tap(page, 'shell-tabs.kas');
  // The owner sees the drawer's figure as they count, so the count is saved as it is.
  await tap(page, 'money.kas.count');
  await fill(page, 'money.count.counted', '2000');
  await fill(page, 'money.count.note', 'Uang kecil di laci belakang');
  await tap(page, 'money.count.primary');
  await tap(page, 'money.kas.history');
  const history = page.getByTestId('money.history');
  // On a line of its own, not among the grey facts.
  await expect(history.locator('[data-testid$=".flag"]').first()).toHaveText(/^Kurang Rp/);
  await shoot(page, 'history-owner-difference');
});

test('the first count of a new drawer is its opening money, with no reason and nothing to settle', async ({
  page,
}) => {
  await page.goto('/?screen=repair&state=owner');
  await toServisan(page);
  await addDrawer(page, 'Laci aksesoris');
  await page.getByTestId('money.kas.drawers').getByText('Laci aksesoris').click();
  await tap(page, 'money.kas.count');
  await fill(page, 'money.count.counted', '500000');
  await expect(page.getByTestId('money.count')).toContainText('Uang awal laci');
  await shoot(page, 'count-opening');
  await tap(page, 'money.count.primary');
  await expect(page.getByTestId('money.kas.expected')).toContainText('500.000');
  const moves = page.getByTestId('money.kas.moves');
  await expect(moves).toContainText('Uang awal laci');
  await expect(page.getByTestId('money.kas.differences')).not.toContainText('Laci aksesoris');
  await moves.scrollIntoViewIfNeeded();
  await shoot(page, 'kas-opening');
});

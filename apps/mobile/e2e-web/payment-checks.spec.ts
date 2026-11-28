/**
 * Cocokkan mutasi on the phone: an owner opens it from Kas, sees the hand-taken transfer, QRIS and
 * EDC payments with the one already flagged as missing, answers one "Cocok", and takes it back.
 */
import type { Page } from '@playwright/test';

import { expect, shoot as check, test } from './qa';
import { toServisan } from './shell';

const tap = (page: Page, testID: string) => page.getByTestId(testID).first().click();
const shoot = (page: Page, name: string) => check(page, 'payment-checks', name);

test('an owner ticks a transfer off against the bank statement', async ({ page }) => {
  await page.goto('/?screen=repair&state=owner');
  await toServisan(page);
  await page.getByTestId('shell-tabs.kas').click();
  await expect(page.getByTestId('money.kas.checks.open')).toBeVisible();
  await shoot(page, 'kas-row');

  await tap(page, 'money.kas.checks.open');
  const missing = page.getByTestId(/^money\.checks\.entry\.[^.]+\.flag$/).first();
  await expect(missing).toBeVisible();
  await shoot(page, 'list');
  // The list scrolls inside the screen: the last payment, scrolled to.
  await page
    .getByTestId(/^money\.checks\.entry\.[^.]+$/)
    .last()
    .scrollIntoViewIfNeeded();
  await shoot(page, 'list-end');

  const matched = page.locator('[data-testid^="money.checks.entry."][data-testid$=".matched"]');
  const before = await matched.count();
  await matched.first().click();
  await expect(matched).toHaveCount(before - 1);
  await expect(page.getByRole('alert').getByText(/ditandai cocok\./)).toBeVisible();
  await shoot(page, 'after-cocok');

  // Batalkan puts it back on the list.
  await page.getByRole('button', { name: 'Batalkan' }).click();
  await expect(matched).toHaveCount(before);
});

/**
 * Cek catatan bank on the phone: an owner opens it from Kas, sees the hand-taken transfer, QRIS and
 * EDC payments with the one already flagged as missing, answers one "Cocok" and takes it back,
 * answers it again (it waits under "Sudah cocok hari ini"), then flags another as missing.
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
  const flagged = page.getByTestId('money.checks.missing').getByTestId(/\.checked$/);
  await expect(flagged.first()).toBeVisible();
  await shoot(page, 'list');
  // The list scrolls inside the screen: the last payment, scrolled to.
  await page
    .getByTestId(/^money\.checks\.entry\.[^.]+$/)
    .last()
    .scrollIntoViewIfNeeded();
  await shoot(page, 'list-end');

  // The flagged one waits apart, at the top; the rest below it.
  await expect(page.getByTestId('money.checks.missing')).toBeVisible();
  const open = page.getByTestId('money.checks.open');
  const matched = open.locator('[data-testid$=".matched"]');
  const before = await matched.count();
  await matched.first().click();
  await expect(matched).toHaveCount(before - 1);
  await expect(page.getByRole('alert').getByText(/ ditandai\scocok\./)).toBeVisible();
  // The next rows wait a moment so a quick second tap lands on nothing; then they answer again.
  await expect(matched.first()).toBeEnabled();
  await shoot(page, 'after-cocok');

  // Batalkan puts it back on the list.
  await page.getByRole('button', { name: 'Batalkan', exact: true }).click();
  await expect(matched).toHaveCount(before);
  await expect(page.getByTestId('money.checks.matched')).toHaveCount(0);

  // Found again: it waits at the foot under today's finds, where a slip can still be flagged.
  await matched.first().click();
  const found = page.getByTestId('money.checks.matched');
  await expect(found.getByTestId(/\.checked$/)).toHaveCount(1);
  await expect(found.locator('[data-testid$=".missing"]')).toBeEnabled();
  await found.scrollIntoViewIfNeeded();
  await shoot(page, 'found-today');

  // Flagged missing: it moves up to the flagged group, and the note is no good news.
  await open.locator('[data-testid$=".missing"]').first().click();
  await expect(flagged).toHaveCount(2);
  await expect(
    page.getByRole('alert').getByText(/ ditandai tidak ada di\scatatan\sbank\./),
  ).toBeVisible();
  await shoot(page, 'after-missing');
});

test('an owner holds a day of QRIS against the bank, and flags the one that never came', async ({
  page,
}) => {
  await page.goto('/?screen=repair&state=owner');
  await toServisan(page);
  await page.getByTestId('shell-tabs.kas').click();
  await tap(page, 'money.kas.checks.open');
  const lines = page
    .getByTestId('money.checks.open')
    .getByTestId(/^money\.checks\.entry\.open:[^.]+$/)
    .filter({ hasText: '3 pembayaran' });
  await expect(lines).toHaveCount(1);
  await lines.scrollIntoViewIfNeeded();
  await expect(lines).toContainText('Rp\u00a0550.000');
  await shoot(page, 'qris-day');

  await lines.getByTestId(/\.view$/).click();
  await expect(page.getByTestId('money.checks.set.payments')).toBeVisible();
  await shoot(page, 'qris-payments');
  const wrong = page
    .getByTestId(/^money\.checks\.set\.entry\.[^.]+$/)
    .filter({ hasText: 'Rp\u00a0125.000' });
  await wrong.getByTestId(/\.missing$/).click();
  await expect(page.getByTestId('money.checks.set.bookTotal')).toContainText('Rp\u00a0425.000');
  await wrong.scrollIntoViewIfNeeded();
  await shoot(page, 'qris-flagged');

  // The rest of the day is found in one tap, and taken back in one.
  await tap(page, 'money.checks.set.primary');
  const found = page.getByTestId('money.checks.matched');
  await expect(found).toContainText('425.000');
  await found.scrollIntoViewIfNeeded();
  await shoot(page, 'qris-found');
  await page.getByRole('button', { name: 'Batalkan', exact: true }).click();
  await expect(found).toHaveCount(0);
});

test('a payment that never reached the bank is cancelled from its own line', async ({ page }) => {
  await page.goto('/?screen=repair&state=owner');
  await toServisan(page);
  await page.getByTestId('shell-tabs.kas').click();
  await tap(page, 'money.kas.checks.open');
  const missing = page.getByTestId('money.checks.missing');
  const cancel = missing.getByTestId(/\.void$/);
  await expect(cancel).toHaveCount(1);
  await cancel.click();
  await page.getByTestId('money.checks.void.reason.field').fill('Tidak ada di mutasi');
  await shoot(page, 'cancel-missing');
  await tap(page, 'money.checks.void.primary');
  await expect(page.getByRole('alert').getByText('Pembayaran dibatalkan.')).toBeVisible();
  await expect(missing).toHaveCount(0);
});

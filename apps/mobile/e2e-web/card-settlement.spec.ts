/**
 * Settlement EDC on the phone: the counter opens it from Tutup kas, photographs the slip and types
 * its total, is told only that it differs, and puts it right. An owner finds last night's slip in
 * Cocokkan mutasi, opens it to its payments and flags the one the machine never took.
 */
import type { Page } from '@playwright/test';

import { expect, shoot as check, test } from './qa';
import { toServisan } from './shell';

const tap = (page: Page, testID: string) => page.getByTestId(testID).first().click();
const fill = (page: Page, testID: string, text: string) =>
  page.getByTestId(`${testID}.field`).fill(text);
const shoot = (page: Page, name: string) => check(page, 'card-settlement', name);

test('the counter records the slip, and corrects it once told it differs', async ({ page }) => {
  await page.goto('/?screen=repair&state=counter');
  await toServisan(page);
  await tap(page, 'shell-tabs.kas');
  await page.getByTestId('money.kas.cards').scrollIntoViewIfNeeded();
  await shoot(page, 'kas-row');

  await tap(page, 'money.kas.count');
  await expect(page.getByTestId('money.count.cards')).toBeVisible();
  await shoot(page, 'count-banner');
  await page.getByTestId('money.count.cards').getByRole('button').click();

  await expect(page.getByTestId('money.card.waiting')).toBeVisible();
  await shoot(page, 'empty');
  await tap(page, 'money.card.slip.press');
  await expect(page.getByTestId('money.card.slipThumb.image')).toBeVisible();
  await fill(page, 'money.card.total', '1000');
  await shoot(page, 'filled');
  await tap(page, 'money.card.primary');

  // Only that it differs, never by how much.
  await expect(page.getByTestId('money.card.differs')).toBeVisible();
  await expect(page.getByTestId('money.card')).not.toContainText(/Kurang|Lebih/);
  await shoot(page, 'differs');
  await tap(page, 'money.card.fix');
  await fill(page, 'money.card.total', '2000');
  await shoot(page, 'fix');
  await tap(page, 'money.card.primary');
  await tap(page, 'money.card.primary');

  // Back in Tutup kas, where no card payment waits any more.
  await expect(page.getByTestId('money.count.counted')).toBeVisible();
  await expect(page.getByTestId('money.count.cards')).toHaveCount(0);
  await page.getByRole('button', { name: 'Kembali' }).first().click();
  await tap(page, 'money.kas.cards');
  await expect(page.getByTestId('money.card.last')).toBeVisible();
  await shoot(page, 'last');
});

test('an owner opens last night’s slip and flags the payment it never took', async ({ page }) => {
  await page.goto('/?screen=repair&state=owner');
  await toServisan(page);
  await tap(page, 'shell-tabs.kas');
  await tap(page, 'money.kas.checks.open');
  const gap = page.getByTestId(/^money\.checks\.entry\.[^.]+\.gap$/).first();
  await gap.scrollIntoViewIfNeeded();
  await expect(gap).toContainText('Kurang Rp\u00a0350.000');
  await shoot(page, 'checks');

  // "Cocok" over a difference asks first.
  const row = page
    .getByTestId(/^money\.checks\.entry\.[^.]+$/)
    .filter({ has: page.getByTestId(/\.gap$/) })
    .first();
  await row.getByTestId(/\.matched$/).click();
  await expect(page.getByRole('button', { name: 'Periksa lagi' })).toBeVisible();
  await shoot(page, 'confirm');
  await page.getByRole('button', { name: 'Periksa lagi' }).click();

  await row.getByTestId(/\.view$/).click();
  await expect(page.getByTestId('money.checks.card.payments')).toBeVisible();
  await shoot(page, 'payments');
  await tap(page, 'money.checks.card.slipOpen');
  await expect(page.getByTestId('money.checks.card.slipViewer')).toBeVisible();
  await shoot(page, 'slip');
  await page
    .getByTestId('money.checks.card.slipViewer')
    .getByRole('button', { name: /Tutup|Kembali/ })
    .first()
    .click();
  const wrong = page
    .getByTestId(/^money\.checks\.card\.entry\.[^.]+$/)
    .filter({ hasText: 'Rp\u00a0350.000' });
  await wrong.getByTestId(/\.missing$/).click();
  await expect(page.getByTestId('money.checks.card.gap')).toContainText('Sama dengan Bolusi');
  await wrong.scrollIntoViewIfNeeded();
  await shoot(page, 'flagged');
  await page.getByRole('button', { name: 'Kembali' }).first().click();
  await page.getByTestId('money.checks.unsettled').scrollIntoViewIfNeeded();
  await shoot(page, 'unsettled');
});

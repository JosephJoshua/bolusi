/**
 * Cocokkan mutasi with a downloaded statement on the phone: the owner picks the file, reads how many
 * payments it proves and which it does not, and ticks the proved ones off in one tap.
 */
import type { Page } from '@playwright/test';

import { expect, shoot as check, test } from './qa';
import { toServisan } from './shell';

const shoot = (page: Page, name: string) => check(page, 'statement-check', name);

test('an owner ticks payments off with a statement file', async ({ page }) => {
  await page.goto('/?screen=repair&state=owner');
  await toServisan(page);
  await page.getByTestId('shell-tabs.kas').click();
  await page.getByTestId('money.kas.checks.open').click();
  await shoot(page, 'list');

  await page.getByTestId('money.checks.file').click();
  await expect(page.getByTestId('money.checks.statement')).toBeVisible();
  await shoot(page, 'pick');

  await page.getByRole('button', { name: 'Pilih file' }).click();
  await expect(page.getByTestId('money.checks.statement.heading')).toHaveText(
    '2 dari 4 transaksi cocok',
  );
  // The one flagged missing before is not in the file either; a lone QRIS payment proves nothing.
  await expect(page.getByTestId('money.checks.statement.absent')).toContainText('220.000');
  await expect(page.getByTestId('money.checks.statement.rest')).toContainText('150.000');
  await shoot(page, 'result');
  await page.getByTestId('money.checks.statement.found.show').click();
  await expect(page.getByTestId('money.checks.statement.found')).toContainText('480.000');
  await shoot(page, 'result-listed');

  await page.getByRole('button', { name: 'Tandai 2 cocok' }).click();
  await expect(page.getByText('2 transaksi ditandai cocok.').last()).toBeVisible();
  await expect(page.getByTestId('money.checks.matched')).toContainText('480.000');
  await shoot(page, 'done');

  // The same file again proves nothing new.
  await page.getByTestId('money.checks.file').click();
  await page.getByRole('button', { name: 'Pilih file' }).click();
  await expect(page.getByTestId('money.checks.statement.heading')).toHaveText(
    'Tidak ada lagi yang cocok',
  );
  await shoot(page, 'none-left');
});

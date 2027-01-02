/**
 * "Uang keluar" and "Uang masuk" on Kas, as a Manajer and a Kasir find them: each opens the form
 * with only what goes that way, and only what that person may record.
 */
import type { Page } from '@playwright/test';

import { expect, shoot as check, test } from './qa';

const tap = (page: Page, testID: string) => page.getByTestId(testID).first().click();
const fill = (page: Page, testID: string, text: string) =>
  page.getByTestId(`${testID}.field`).fill(text);
const shoot = (page: Page, name: string) => check(page, 'cash-in-out', name);

test('a Manajer records money in and money out from the top of Kas', async ({ page }) => {
  await page.goto('/?screen=repair&state=manager');
  await tap(page, 'shell-tabs.kas');
  // In view without scrolling, above whatever waits in Kas.
  await expect(page.getByTestId('money.kas.moveOut').first()).toBeInViewport({ ratio: 1 });
  await expect(page.getByTestId('money.kas.moveIn').first()).toBeInViewport({ ratio: 1 });
  await shoot(page, 'manager-kas');

  await tap(page, 'money.kas.moveIn');
  await expect(page.getByTestId('money.move.kind.income')).toBeVisible();
  await expect(page.getByTestId('money.move.kind.float')).toBeVisible();
  await expect(page.getByTestId('money.move.kind.expense')).toHaveCount(0);
  // Money through a bank account is the owners' (Joseph, 2027-01-01).
  await expect(page.getByTestId('money.move.through')).toHaveCount(0);
  await shoot(page, 'manager-in');
  await fill(page, 'money.move.amount', '15000');
  await fill(page, 'money.move.reason', 'LCD bekas');
  await tap(page, 'money.move.category.scrap');
  await tap(page, 'money.move.primary');
  await expect(page.getByTestId('money.kas.moves')).toContainText('LCD bekas');

  await tap(page, 'money.kas.moveOut');
  await expect(page.getByTestId('money.move.kind.expense')).toBeVisible();
  await expect(page.getByTestId('money.move.kind.income')).toHaveCount(0);
  await expect(page.getByTestId('money.move.through')).toHaveCount(0);
  await shoot(page, 'manager-out');
});

test('a Kasir puts only change money in', async ({ page }) => {
  await page.goto('/?screen=repair&state=counter');
  await tap(page, 'shell-tabs.kas');
  await shoot(page, 'counter-kas');
  await tap(page, 'money.kas.moveIn');
  // The one kind they may record is said, not asked.
  await expect(page.getByTestId('money.move.kind')).toHaveText('Tambah kembalian');
  await shoot(page, 'counter-in');
  await fill(page, 'money.move.amount', '50000');
  await fill(page, 'money.move.reason', 'Uang kecil');
  await tap(page, 'money.move.primary');
  await expect(page.getByTestId('money.kas.moves')).toContainText('Uang kecil');
});

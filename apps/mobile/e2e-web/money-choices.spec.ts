/**
 * Owner decisions of 2026-12-09 on the phone: a month's pay in Kas reads "Gaji" without its amount
 * to whoever does not read pay; the owner sees it.
 */
import type { Page } from '@playwright/test';

import { expect, shoot as check, test } from './qa';
import { toServisan } from './shell';

const tap = (page: Page, testID: string) => page.getByTestId(testID).first().click();
const shoot = (page: Page, name: string) => check(page, 'money-choices', name);

test('the counter sees Gaji leave the drawer without its amount', async ({ page }) => {
  await page.goto('/?screen=repair&state=counter');
  await toServisan(page);
  await tap(page, 'shell-tabs.kas');
  const moves = page.getByTestId('money.kas.moves');
  const salary = moves.getByText('Gaji', { exact: true });
  await salary.scrollIntoViewIfNeeded();
  await expect(salary).toBeVisible();
  await expect(moves).not.toContainText('2.400.000');
  await shoot(page, 'salary-hidden');
});

test('the owner sees what the month’s pay was', async ({ page }) => {
  await page.goto('/?screen=repair&state=owner');
  await toServisan(page);
  await tap(page, 'shell-tabs.kas');
  const moves = page.getByTestId('money.kas.moves');
  await moves.getByText('Gaji', { exact: true }).scrollIntoViewIfNeeded();
  await expect(moves).toContainText('2.400.000');
  await shoot(page, 'salary-shown');
});

test('a part put back damaged says what was wrong before it goes to Rusak', async ({ page }) => {
  await page.goto('/?screen=repair&state=owner');
  await toServisan(page);
  await tap(page, 'repair.board.row.t-2');
  await tap(page, 'repair.ticket.parts.take');
  await page.locator('[data-testid^="inventory.take.choice."]').last().click();
  await page.getByText('Ambil sparepart', { exact: true }).last().click();
  await page.locator('[data-testid^="repair.ticket.parts.putBack."]').first().click();
  await page.getByTestId('inventory.putBack.condition').getByText('Rusak', { exact: true }).click();
  // Neither a note nor a photo yet: the step says what it needs.
  await expect(page.getByText('Isi kerusakan atau ambil foto.').first()).toBeVisible();
  await shoot(page, 'putback-rusak-empty');
  await page.getByTestId('inventory.putBack.note').locator('input').fill('Layar bergaris');
  await expect(page.getByText('Isi kerusakan atau ambil foto.')).toHaveCount(0);
  await shoot(page, 'putback-rusak-note');
  await page.getByText('Kembalikan', { exact: true }).last().click();
  await expect(page.getByTestId('repair.ticket.parts')).toBeVisible();
});

test('the owner sees each part put into Rusak in Perlu dicek and marks it checked', async ({
  page,
}) => {
  await page.goto('/?screen=repair&state=owner');
  await expect(page.getByTestId('attention')).toBeVisible();
  const section = page.getByTestId('attention.intoRusaks');
  await section.scrollIntoViewIfNeeded();
  await expect(section).toContainText('Masuk Rusak');
  const row = section.locator('[data-testid^="attention.intoRusak."]').first();
  await expect(row).toContainText('1 rusak');
  await expect(row).toContainText('Disisihkan dari stok');
  await expect(row).toContainText('Layar bergaris');
  await expect(row).toContainText('Siti Rahayu');
  await shoot(page, 'attention-into-rusak');
  await row.click();
  await expect(page.getByTestId('attention.intoRusaks.open')).toBeVisible();
  await shoot(page, 'attention-into-rusak-open');
  await page.getByTestId('attention.intoRusaks.check').click();
  await expect(page.getByTestId('attention.intoRusaks')).toHaveCount(0);
});

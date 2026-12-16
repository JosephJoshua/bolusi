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
  await page.getByTestId('inventory.putBack.cause.store').first().click();
  // Neither a note nor a photo yet: the step says what it needs.
  await expect(page.getByText('Isi kerusakan atau ambil foto.').first()).toBeVisible();
  await shoot(page, 'putback-rusak-empty');
  await page.getByTestId('inventory.putBack.note.field').first().fill('Layar bergaris');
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
  await expect(section).toContainText('Masuk rusak');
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

test('the owner takes a supplier’s credit back as money into the drawer', async ({ page }) => {
  await page.goto('/?screen=repair&state=owner');
  await toServisan(page);
  await tap(page, 'shell-tabs.items');
  await tap(page, 'items.sections.orders');
  await tap(page, 'purchasing.orders.filter.suppliers');
  await tap(page, 'purchasing.orders.supplier.sup-6');
  await expect(page.getByTestId('purchasing.supplierPage.credit')).toContainText('250.000');
  await shoot(page, 'supplier-credit');
  await tap(page, 'purchasing.supplierPage.refund');
  // It starts at the whole credit, and more than that is refused before it is saved.
  const amount = page.getByTestId('purchasing.refund.amount.field').first();
  await expect(amount).toHaveValue('Rp\u00a0250.000');
  await amount.fill('300000');
  await expect(
    page.getByText('Paling banyak Rp\u00a0250.000, sebesar kredit supplier ini.').first(),
  ).toBeVisible();
  await shoot(page, 'refund-above-credit');
  await amount.fill('200000');
  await shoot(page, 'refund-ready');
  await page.getByText('Terima Rp\u00a0200.000', { exact: true }).last().click();
  await expect(page.getByTestId('toast').filter({ visible: true })).toContainText(
    'Uang dari supplier dicatat.',
  );
  // Back on the supplier's page, what is left of the credit is still offered.
  await expect(page.getByTestId('purchasing.supplierPage.credit')).toContainText('50.000');
});

test('a deposit missing from the statement becomes the depositor’s kasbon, after a confirm', async ({
  page,
}) => {
  await page.goto('/?screen=repair&state=owner');
  await toServisan(page);
  await tap(page, 'shell-tabs.kas');
  await tap(page, 'money.kas.checks.open');
  const deposit = page
    .getByTestId('money.checks.open')
    .getByTestId(/^money\.checks\.entry\.[^.]+$/)
    .filter({ hasText: 'Disetor oleh' });
  await deposit.locator('[data-testid$=".missing"]').click();
  const flagged = page
    .getByTestId('money.checks.missing')
    .getByTestId(/^money\.checks\.entry\.[^.]+$/)
    .filter({ hasText: 'Disetor oleh' });
  await expect(flagged.locator('[data-testid$=".settle"]')).toBeEnabled();
  await flagged.scrollIntoViewIfNeeded();
  await shoot(page, 'deposit-missing');
  await flagged.locator('[data-testid$=".settle"]').click();

  // A kasbon for whoever deposited it, first; the reason before it can be saved.
  await expect(page.getByTestId('money.checks.settle.hint')).toContainText(
    'Siti Rahayu berutang Rp 1.500.000 sebagai kasbon.',
  );
  await expect(page.getByText('Isi alasan terlebih dahulu.').first()).toBeVisible();
  await shoot(page, 'settle-kasbon');
  await page.getByTestId('money.checks.settle.choice').getByText('Catat sebagai kerugian').click();
  await expect(page.getByTestId('money.checks.settle.hint')).toContainText(
    'Rp 1.500.000 dicatat sebagai kerugian toko.',
  );
  await shoot(page, 'settle-loss');
  await page.getByTestId('money.checks.settle.choice').getByText('Jadikan kasbon').click();
  await page
    .getByTestId('money.checks.settle.reason.field')
    .first()
    .fill('Uang tidak sampai di bank');
  await page.getByText('Jadikan kasbon', { exact: true }).last().click();
  await expect(page.getByText('Jadikan kasbon Siti Rahayu Rp 1.500.000?')).toBeVisible();
  await shoot(page, 'settle-confirm');
  await tap(page, 'money.checks.settle.confirm.confirm');
  await expect(page.getByTestId('toast').filter({ visible: true })).toContainText(
    'Setoran dijadikan kasbon Siti Rahayu.',
  );
  // Settled: it waits on nobody now.
  await expect(flagged).toHaveCount(0);
  await shoot(page, 'settled');
});

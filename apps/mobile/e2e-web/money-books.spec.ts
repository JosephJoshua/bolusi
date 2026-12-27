/**
 * Peralatan dan pinjaman on the phone: the owner reads their equipment, loans and the bank's
 * starting balance from Kas, beside Uang saat ini, adds equipment, pays the loan and opens its detail.
 */
import type { Page } from '@playwright/test';

import { expect, shoot as check, test } from './qa';
import { toServisan } from './shell';

const tap = (page: Page, testID: string) => page.getByTestId(testID).first().click();
const fill = (page: Page, testID: string, text: string) =>
  page.getByTestId(`${testID}.field`).fill(text);
const shoot = (page: Page, name: string) => check(page, 'money-books', name);

test('an owner keeps equipment and a loan for Neraca', async ({ page }) => {
  await page.goto('/?screen=repair&state=owner');
  await toServisan(page);
  await tap(page, 'shell-tabs.kas');
  await page.getByTestId('money.kas.books').filter({ visible: true }).first().click();
  await expect(page.getByTestId('money.books.equipment')).toContainText('Mesin solder');
  await shoot(page, 'list');

  await tap(page, 'money.books.equipment.add');
  await fill(page, 'money.bookForm.name', 'Mikroskop servis');
  // Saved without where it was paid from, the form asks.
  await tap(page, 'money.bookForm.primary');
  await expect(page.getByText('Pilih sumbernya.')).toBeVisible();
  await page.getByTestId('money.bookForm').getByText('Transfer BRI').first().click();
  await fill(page, 'money.bookForm.amount', '2400000');
  await fill(page, 'money.bookForm.months', '48');
  await shoot(page, 'equipment-form');
  await tap(page, 'money.bookForm.primary');
  await expect(page.getByTestId('money.books.equipment')).toContainText('Mikroskop servis');

  await tap(page, 'money.books.loans.add');
  await shoot(page, 'loan-form');
  // Saved with nothing filled in: what is missing is said beside the save, too.
  await tap(page, 'money.bookForm.primary');
  await expect(page.getByTestId('money.bookForm.question')).toBeVisible();
  await shoot(page, 'loan-form-missing');
  await tap(page, 'money.bookForm.back');
  await page.getByTestId('money.books.loans').getByText('KUR BRI').first().click();
  await expect(page.getByTestId('money.bookDetail.payments')).toBeVisible();
  await shoot(page, 'loan-detail');
  await tap(page, 'money.bookDetail.due');
  await fill(page, 'money.loanDue.dueDay', '40');
  await tap(page, 'money.loanDue.primary');
  await expect(page.getByText('Pilih tanggal 1 sampai 28.')).toBeVisible();
  await fill(page, 'money.loanDue.dueDay', '12');
  await shoot(page, 'loan-due');
  await tap(page, 'money.loanDue.primary');
  await expect(page.getByTestId('money.bookDetail')).toContainText(/12\u00a0/);
  await tap(page, 'money.bookDetail.primary');
  await fill(page, 'money.bookForm.amount', '2500000');
  await fill(page, 'money.bookForm.interest', '312500');
  await page.getByTestId('money.bookForm').getByText('Transfer BRI').first().click();
  await shoot(page, 'payment-form');
  await tap(page, 'money.bookForm.primary');
  await expect(page.getByTestId('money.bookDetail.payments')).toContainText('2.500.000');
  await shoot(page, 'loan-paid');
  await expect(page.getByTestId('money.bookDetail.void')).toHaveCount(0);
  await page.locator('[data-testid^="money.bookDetail.payment."]').first().click();
  await fill(page, 'money.bookVoid.reason', 'Salah catat');
  await shoot(page, 'payment-void');
});

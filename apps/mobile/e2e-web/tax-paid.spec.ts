/**
 * PPh final on the phone: with tax on, Pajak lists each finished month to pay; the owner records
 * one as paid from the bank, sees it paid, and takes it back.
 */
import type { Page } from '@playwright/test';

import { expect, shoot as check, test } from './qa';
import { openReport } from './shell.js';

const tap = (page: Page, testID: string) => page.getByTestId(testID).first().click();
const shoot = (page: Page, name: string) => check(page, 'tax-paid', name);

test('an owner records a month’s PPh final as paid, and takes it back', async ({ page }) => {
  await page.goto('/?screen=repair&state=owner-ai');
  await openReport(page, 'tax');
  await tap(page, 'reports-tax-on');
  await tap(page, 'reports-tax-form-personalPt');
  await tap(page, 'reports-tax-save');
  const list = page.getByTestId('money.taxPayments');
  await expect(list).toContainText(/Lewat|Batas/);
  const month = list.locator('[data-testid$=".pay"]').first();
  const id = (await month.getAttribute('data-testid'))!.replace('.pay', '');
  await list.scrollIntoViewIfNeeded();
  await shoot(page, 'to-pay');

  await month.click();
  await expect(page.getByTestId('money.bookForm')).toContainText('PPh final');
  await page.getByTestId('money.bookForm').getByText('Transfer BRI').first().click();
  await shoot(page, 'form');
  await tap(page, 'money.bookForm.primary');
  await expect(page.getByTestId(id)).toContainText('Dibayar');
  await page.getByTestId(id).scrollIntoViewIfNeeded();
  await shoot(page, 'paid');

  await tap(page, `${id}.cancel`);
  await page.getByTestId('money.bookVoid.reason.field').fill('Salah bulan');
  await shoot(page, 'cancel');
  await tap(page, 'money.bookVoid.primary');
  await expect(page.getByTestId(`${id}.pay`)).toBeVisible();
});

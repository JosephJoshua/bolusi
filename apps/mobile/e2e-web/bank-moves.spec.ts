/**
 * "Pindah dari rekening" on the phone: an owner takes money out of a bank account into the drawer
 * with what the bank took for it, then moves some between accounts, reads both in Riwayat kas and
 * takes one back.
 */
import type { Page } from '@playwright/test';

import { expect, shoot as check, test } from './qa';
import { toServisan } from './shell';

const tap = (page: Page, testID: string) => page.getByTestId(testID).first().click();
const fill = (page: Page, testID: string, text: string) =>
  page.getByTestId(`${testID}.field`).fill(text);
const shoot = (page: Page, name: string) => check(page, 'bank-moves', name);

test('an owner moves money out of a bank account', async ({ page }) => {
  await page.goto('/?screen=repair&state=owner');
  await toServisan(page);
  await tap(page, 'shell-tabs.kas');
  await tap(page, 'money.kas.moveIn');
  await tap(page, 'money.move.kind.from_bank');
  await fill(page, 'money.move.amount', '500000');
  await page.getByTestId('money.move.bankFrom').getByText('Transfer BRI').click();
  await shoot(page, 'form-empty-fee');
  // A fee that cannot be read holds the save back: the form alone would leave it out.
  await fill(page, 'money.move.bankFee', '7.5');
  await expect(page.getByText('Jumlah belum jelas.', { exact: false })).toBeVisible();
  await expect(page.getByTestId('money.move.primary')).toBeDisabled();
  await page.getByText('Jumlah belum jelas.', { exact: false }).scrollIntoViewIfNeeded();
  await shoot(page, 'form-unclear-fee');
  await fill(page, 'money.move.bankFee', '7500');
  await page.getByTestId('money.move.bankFee').scrollIntoViewIfNeeded();
  await expect(page.getByTestId('money.move.leaves')).toContainText('507.500');
  await shoot(page, 'form-filled');
  await tap(page, 'money.move.primary');
  await expect(page.getByText('Pindah dari rekening · Transfer BRI').first()).toBeVisible();
  await shoot(page, 'kas-after');

  await tap(page, 'money.kas.moveIn');
  await tap(page, 'money.move.kind.from_bank');
  await fill(page, 'money.move.amount', '1000000');
  // QRIS and card money is in the bank account already: neither is a place to move it from.
  await expect(page.getByTestId('money.move.bankFrom')).not.toContainText('QRIS BCA');
  await page.getByTestId('money.move.bankFrom').getByText('Transfer BNI').click();
  await shoot(page, 'form-to-pick');
  await page.getByTestId('money.move.bankTo').getByText('Transfer BRI').click();
  await tap(page, 'money.move.primary');
  await page.getByText('Catatan uang per hari').first().click();
  await expect(page.getByText('Biaya bank').first()).toBeVisible();
  await shoot(page, 'history');
  await page.getByText('Transfer BRI ke Laci utama').first().click();
  await shoot(page, 'entry');
  await page.getByText('Batalkan catatan').first().click();
  await expect(
    page.getByText('Biaya bank Rp\u00a07.500 juga dibatalkan.', { exact: false }),
  ).toBeVisible();
  await shoot(page, 'cancel');
});

test('an owner pays a year of rent from the bank: a cost of each month', async ({ page }) => {
  await page.goto('/?screen=repair&state=owner');
  await toServisan(page);
  await tap(page, 'shell-tabs.kas');
  await tap(page, 'money.kas.moveOut');
  await tap(page, 'money.move.kind.expense');
  await fill(page, 'money.move.amount', '1200000');
  await fill(page, 'money.move.reason', 'Sewa ruko');
  await page.getByTestId('money.move.through').getByText('Transfer BRI').click();
  await expect(page.getByTestId('money.move.monthsNote')).toHaveCount(0);
  await tap(page, 'money.move.months.12');
  await expect(page.getByTestId('money.move.monthsNote')).toContainText('100.000 per bulan');
  await page.getByTestId('money.move.monthsNote').scrollIntoViewIfNeeded();
  await shoot(page, 'cost-months');
  await tap(page, 'money.move.category.rent');
  await tap(page, 'money.move.receipt.press');
  await expect(page.getByTestId('money.move.receiptThumb.image')).toBeVisible();
  await tap(page, 'money.move.primary');
  await page.getByText('Catatan uang per hari').first().click();
  await page.getByText('Sewa ruko').first().click();
  await expect(page.getByText(/Untuk \S+ .*sampai/).first()).toBeVisible();
  await shoot(page, 'cost-months-entry');
});

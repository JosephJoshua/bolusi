/**
 * "Biaya bank" on the phone: an owner sets what the bank keeps of a QRIS and of a card machine in
 * Metode pembayaran, once; the list then says it.
 */
import type { Page } from '@playwright/test';

import { expect, shoot as check, test } from './qa';
import { toServisan } from './shell';

const tap = (page: Page, testID: string) => page.getByTestId(testID).first().click();
const shoot = (page: Page, name: string) => check(page, 'bank-fees', name);

test('an owner sets the fee of a QRIS and of a card machine', async ({ page }) => {
  await page.goto('/?screen=repair&state=owner');
  await toServisan(page);
  await tap(page, 'ui.avatarButton');
  await tap(page, 'shell-open-settings');
  await tap(page, 'settings-section-money');
  await tap(page, 'settings-payment-methods');
  const rows = page.getByTestId('money.methods.methods');
  await rows.scrollIntoViewIfNeeded();
  await shoot(page, 'methods');

  await rows.getByText('QRIS', { exact: false }).first().click();
  const fee = page.getByTestId('money.methodForm.fee');
  await fee.scrollIntoViewIfNeeded();
  await shoot(page, 'qris-as-saved');
  await tap(page, 'money.methodForm.fee.choice.none');
  await shoot(page, 'qris-none');
  await tap(page, 'money.methodForm.fee.choice.micro');
  await expect(page.getByTestId('money.methodForm.fee.explained')).toContainText('0,3%');
  await page.getByTestId('money.methodForm.fee.from').scrollIntoViewIfNeeded();
  await shoot(page, 'qris-micro');
  await tap(page, 'money.methodForm.fee.choice.own');
  await page.getByTestId('money.methodForm.fee.percent.field').fill('');
  await tap(page, 'money.methodForm.primary');
  await expect(page.getByText('Isi angka persen', { exact: false })).toBeVisible();
  await shoot(page, 'qris-own-empty');
  await page.getByTestId('money.methodForm.fee.percent.field').fill('0,65');
  await page.getByTestId('money.methodForm.fee.from').scrollIntoViewIfNeeded();
  await shoot(page, 'qris-own');
  // Xendit is only offered: its key is asked for once someone wants it.
  await page.getByTestId('money.methodForm.qris.offer').scrollIntoViewIfNeeded();
  await shoot(page, 'qris-xendit-offer');
  await tap(page, 'money.methodForm.qris.offer');
  await page.getByTestId('money.methodForm.qris.key.field').scrollIntoViewIfNeeded();
  await shoot(page, 'qris-xendit-key');
  await tap(page, 'money.methodForm.primary');
  await expect(rows).toContainText('Biaya bank 0,65%');
  await shoot(page, 'methods-saved');

  // A card machine has no official fee to pick, only one typed.
  await rows.getByText('EDC Mandiri').first().click();
  await page.getByTestId('money.methodForm.fee.percent.field').fill('1,5');
  await expect(page.getByTestId('money.methodForm.fee.explained')).toContainText('15.000');
  await page.getByTestId('money.methodForm.fee.from').scrollIntoViewIfNeeded();
  await shoot(page, 'edc-typed');
  await tap(page, 'money.methodForm.primary');
  await expect(rows).toContainText('Biaya bank 1,5%');

  // What was kept of the days before, in Kas's history.
  const kasTab = page.getByTestId('shell-tabs.kas');
  for (let step = 0; step < 3 && !(await kasTab.isVisible()); step += 1) {
    await page.getByRole('button', { name: 'Kembali' }).first().click();
  }
  await kasTab.click();
  await page.getByText('Catatan uang per hari').first().click();
  await page.getByRole('button', { name: 'Sebelumnya' }).first().click();
  await page.getByText('Biaya bank').first().scrollIntoViewIfNeeded();
  await shoot(page, 'history');
});

test('a new QRIS says its fee is not set yet', async ({ page }) => {
  await page.goto('/?screen=repair&state=owner');
  await toServisan(page);
  await tap(page, 'ui.avatarButton');
  await tap(page, 'shell-open-settings');
  await tap(page, 'settings-section-money');
  await tap(page, 'settings-payment-methods');
  await tap(page, 'money.methods.add');
  await tap(page, 'money.methodForm.kind.qris');
  await page.getByTestId('money.methodForm.name.field').fill('QRIS Mandiri');
  await shoot(page, 'new-method');
  await tap(page, 'money.methodForm.primary');
  await expect(page.getByTestId('money.methods.methods')).toContainText('belum diatur');
  await shoot(page, 'methods-unset');
});

test('a transfer keeps the bank account customers pay into', async ({ page }) => {
  await page.goto('/?screen=repair&state=owner');
  await toServisan(page);
  await tap(page, 'ui.avatarButton');
  await tap(page, 'shell-open-settings');
  await tap(page, 'settings-section-money');
  await tap(page, 'settings-payment-methods');
  const rows = page.getByTestId('money.methods.methods');
  await expect(rows).toContainText('BRI 003201009876543 a.n. Bolusi Cell');
  await tap(page, 'money.methods.add');
  await tap(page, 'money.methodForm.kind.transfer');
  await page.getByTestId('money.methodForm.name.field').fill('Transfer BCA');
  const bank = 'money.methodForm.bank';
  await page.getByTestId(`${bank}.bank.field`).fill('BCA');
  await page.getByTestId(`${bank}.number.field`).fill('123');
  await tap(page, 'money.methodForm.primary');
  await expect(page.getByText('Isi nama pemilik rekening.')).toBeVisible();
  await page.getByTestId(`${bank}.holder`).first().scrollIntoViewIfNeeded();
  await shoot(page, 'transfer-incomplete');
  await page.getByTestId(`${bank}.number.field`).fill('123 456 7890');
  await page.getByTestId(`${bank}.holder.field`).fill('Bolusi Cell Sorong');
  await shoot(page, 'transfer');
  await tap(page, 'money.methodForm.primary');
  await expect(rows).toContainText('BCA 1234567890 a.n. Bolusi Cell Sorong');
  await shoot(page, 'transfer-saved');
});

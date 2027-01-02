/**
 * "Foto KTP" on the phone: a customer's KTP photographed, read and checked, from their page, from a
 * Titipan being taken and from a bon at the checkout; the counter sees only that it is kept, an
 * owner opens it. Screenshots go to `artifacts/ktp/`.
 */
import type { Page } from '@playwright/test';

import { expect, shoot as check, test } from './qa';

const tap = (page: Page, testID: string) => page.getByTestId(testID).first().click();
const field = (page: Page, testID: string) => page.getByTestId(`${testID}.field`).first();
const shoot = (page: Page, name: string) => check(page, 'ktp', name);

async function openCustomer(page: Page, state: string): Promise<void> {
  await page.setViewportSize({ width: 360, height: 760 });
  await page.goto(`/?screen=repair&state=${state}`);
  await tap(page, 'shell-tabs.sell');
  await tap(page, 'sell.sections.customers');
  await field(page, 'sales.customers.search').fill('yohanis');
  await page
    .getByTestId(/^sales\.customers\.row\./)
    .first()
    .click();
  await expect(page.getByTestId('sales.customers.page').first()).toBeVisible();
}

test('an owner keeps a KTP from the customer page, checks it and opens it again', async ({
  page,
}) => {
  await openCustomer(page, 'owner');
  const fact = page.getByTestId('sales.customers.page.ktp').first();
  await expect(fact).toContainText('Belum ada');
  await fact.scrollIntoViewIfNeeded();
  await shoot(page, 'page-none');
  await tap(page, 'sales.customers.page.ktp.read');
  // The camera opens at once, and what it read is shown in fours to compare with the card.
  await expect(field(page, 'sales.customers.ktp.nik')).toHaveValue('9271 0112 0390 0001');
  await expect(field(page, 'sales.customers.ktp.name')).toHaveValue('YOHANIS CONTOH');
  await shoot(page, 'read');
  await tap(page, 'sales.customers.ktp.enlarge');
  await expect(page.getByTestId('sales.customers.ktp.viewer').first()).toBeVisible();
  await shoot(page, 'read-enlarged');
  await page
    .getByTestId('sales.customers.ktp.viewer')
    .getByRole('button', { name: 'Tutup' })
    .first()
    .click();
  // A number no KTP carries is said under it.
  await field(page, 'sales.customers.ktp.nik').fill('9271013203900001');
  await expect(page.getByTestId('sales.customers.ktp.primary').first()).toBeDisabled();
  await shoot(page, 'wrong-nik');
  await field(page, 'sales.customers.ktp.nik').fill('9271011203900001');
  await tap(page, 'sales.customers.ktp.primary');
  await expect(fact).toContainText('Tersimpan');
  await fact.scrollIntoViewIfNeeded();
  await shoot(page, 'page-kept');
  await tap(page, 'sales.customers.page.ktp.see');
  await expect(page.getByTestId('sales.customers.ktpView').first()).toContainText(
    '9271 0112 0390 0001',
  );
  await expect(page.getByTestId('sales.customers.ktpView.replace').first()).toBeVisible();
  await shoot(page, 'view');
});

test('the counter keeps a KTP during a Titipan, whose amount is still there, and cannot open it', async ({
  page,
}) => {
  await openCustomer(page, 'counter');
  await tap(page, 'sales.customers.page.deposit.take');
  await tap(page, 'sales.customers.depositTake.pay.line0.method.cash');
  await field(page, 'sales.customers.depositTake.pay.line0.amount').fill('200000');
  await page.getByTestId('sales.customers.depositTake.ktp').first().scrollIntoViewIfNeeded();
  await shoot(page, 'deposit');
  await tap(page, 'sales.customers.depositTake.ktp');
  await tap(page, 'sales.customers.depositTake.ktpStep.primary');
  await expect(page.getByTestId('sales.customers.depositTake.ktp.state').first()).toContainText(
    'Tersimpan',
  );
  await expect(field(page, 'sales.customers.depositTake.pay.line0.amount')).toHaveValue('200.000');
  await shoot(page, 'deposit-kept');
  await tap(page, 'sales.customers.depositTake.primary');
  await tap(page, 'sales.customers.depositTake.proof.primary');
  await expect(page.getByTestId('sales.customers.page.ktp').first()).toContainText('Tersimpan');
  await expect(page.getByTestId('sales.customers.page.ktp.see')).toHaveCount(0);
});

test('a bon at the checkout offers "Foto KTP" and keeps the cart', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 760 });
  await page.goto('/?screen=repair&state=counter');
  await tap(page, 'shell-tabs.sell');
  const rows = page.getByTestId(/^sales\.sell\.row\.[^.]+$/);
  await rows.first().click();
  await rows.first().click();
  await tap(page, 'sales.sell.customer');
  await page.getByText('Agustina Rumbiak', { exact: true }).first().click();
  await tap(page, 'sales.sell.cart.pay');
  await expect(page.getByTestId('sales.sell.checkout.bon.ktp')).toHaveCount(0);
  await tap(page, 'sales.sell.checkout.bon.toggle');
  await field(page, 'sales.sell.checkout.bon.amount').fill('20000');
  await page.getByTestId('sales.sell.checkout.bon').first().scrollIntoViewIfNeeded();
  await shoot(page, 'bon');
  await tap(page, 'sales.sell.checkout.bon.ktp');
  // The demo's KTP is Yohanis's: said, never stopping the save.
  await expect(page.getByTestId('sales.sell.ktp.note').first()).toContainText('berbeda');
  await shoot(page, 'bon-read');
  await tap(page, 'sales.sell.ktp.primary');
  await expect(page.getByTestId('sales.sell.checkout.bon.ktp.state').first()).toContainText(
    'Tersimpan',
  );
  await expect(field(page, 'sales.sell.checkout.bon.amount')).toHaveValue('20.000');
  await page.getByTestId('sales.sell.checkout.bon').first().scrollIntoViewIfNeeded();
  await shoot(page, 'bon-kept');
});

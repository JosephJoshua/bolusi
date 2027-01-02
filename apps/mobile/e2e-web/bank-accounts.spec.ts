/**
 * A store with several bank accounts on the phone: the counter picks QRIS, then which code; the owner
 * keeps each code and card machine under its bank account, and reads one balance for each.
 */
import type { Page } from '@playwright/test';

import { expect, shoot as check, test } from './qa';
import { toServisan } from './shell';

const tap = (page: Page, testID: string) => page.getByTestId(testID).first().click();
const shoot = (page: Page, name: string) => check(page, 'bank-accounts', name);

test('a Kasir picks QRIS, then which code the customer scanned', async ({ page }) => {
  await page.goto('/?screen=repair&state=counter&manybanks=1');
  await toServisan(page);
  await tap(page, 'shell-tabs.sell');
  await page.getByTestId('sales.sell.search.field').first().fill('tempered a14');
  await page
    .getByTestId(/^sales\.sell\.row\.[^.]+$/)
    .first()
    .click();
  await tap(page, 'sales.sell.cart.pay');
  const pay = page.getByTestId('sales.sell.checkout.pay.line0').first();
  const methods = pay.getByTestId('sales.sell.checkout.pay.line0.method');
  // Never the name of a bank until one has to be told from another.
  await expect(methods).not.toContainText('BNI');
  await methods.scrollIntoViewIfNeeded();
  await shoot(page, 'counter-ways');
  await methods.getByText('QRIS', { exact: true }).click();
  const which = pay.getByTestId('sales.sell.checkout.pay.line0.which');
  await expect(which).toContainText('QRIS BNI');
  await which.scrollIntoViewIfNeeded();
  await shoot(page, 'counter-which');
  await which.getByText('QRIS BNI').click();
  await shoot(page, 'counter-picked');
  await tap(page, 'sales.sell.checkout.primary');
  await expect(page.getByTestId('sales.sell.checkout.primary')).toHaveCount(0);
  await shoot(page, 'counter-paid');
});

test('with a dozen codes the counter finds one by its bank, and only that one stays', async ({
  page,
}) => {
  await page.goto('/?screen=repair&state=counter&manybanks=long');
  await toServisan(page);
  await tap(page, 'repair.board.views.pickup');
  await tap(page, 'repair.board.row.t-4');
  await tap(page, 'repair.ticket.action.handover');
  const line = 'repair.handover.pay.line0';
  await page.getByTestId(`${line}.method`).getByText('QRIS', { exact: true }).click();
  await shoot(page, 'long-which');
  await page.getByTestId(`${line}.which.search.field`).fill('papua');
  await page.getByTestId(`${line}.which`).getByText('QRIS Bank Papua').click();
  await expect(page.getByTestId(`${line}.which.picked`)).toContainText('QRIS Bank Papua');
  await expect(page.getByTestId(`${line}.which.search`)).toHaveCount(0);
  await expect(page.getByTestId(`${line}.reference`)).toBeVisible();
  await shoot(page, 'long-picked');
  // Cash asks for one thing: what the customer hands over.
  await tap(page, `${line}.method.cash`);
  await expect(page.getByTestId(`${line}.amount`)).toHaveCount(0);
  await expect(page.getByTestId(`${line}.tendered`)).toBeVisible();
  await shoot(page, 'long-cash');
});

test('an owner puts a code under its bank account and reads one balance for each', async ({
  page,
}) => {
  await page.goto('/?screen=repair&state=owner&manybanks=1');
  await toServisan(page);
  await tap(page, 'ui.avatarButton');
  await tap(page, 'shell-open-settings');
  await tap(page, 'settings-section-money');
  await tap(page, 'settings-payment-methods');
  const unknown = page.getByTestId('money.methods.bank.none');
  await expect(unknown).toContainText('QRIS Mandiri');
  await shoot(page, 'setup');
  await unknown.getByText('EDC BNI').click();
  await shoot(page, 'machine');
  await page.getByTestId('money.methodForm.paidInto').getByText('Bank BNI').click();
  await tap(page, 'money.methodForm.primary');
  const bni = page.getByTestId('money.methods.bank.01920000-0000-7000-8000-00000000a012');
  await expect(bni).toContainText('EDC BNI');
  await bni.scrollIntoViewIfNeeded();
  await shoot(page, 'setup-saved');
  // Moved to another bank, what it took so far moves along: that is said before it is saved.
  await bni.getByText('EDC BNI').click();
  await page.getByTestId('money.methodForm.paidInto').getByText('Transfer BRI').click();
  await expect(page.getByTestId('money.methodForm.paidIntoMoves')).toBeVisible();
  await shoot(page, 'machine-moved');
  await page.getByTestId('money.methodForm.paidInto').getByText('Bank BNI').click();
  await tap(page, 'money.methodForm.primary');
  await expect(bni).toContainText('EDC BNI');
  await bni.getByText('Ubah').click();
  // A bank account is not paid into another.
  await expect(page.getByTestId('money.methodForm.paidInto')).toHaveCount(0);
  await shoot(page, 'bank');
  await page.getByTestId('money.methodForm.name.field').fill('BNI toko');
  await tap(page, 'money.methodForm.primary');
  await expect(bni).toContainText('BNI toko');
  await tap(page, 'money.methods.addBank');
  await shoot(page, 'bank-new');
  await tap(page, 'money.methodForm.back');

  const kas = page.getByTestId('shell-tabs.kas');
  for (let step = 0; step < 4 && !(await kas.isVisible()); step += 1) {
    await page.getByRole('button', { name: 'Kembali' }).first().click();
  }
  await kas.click();
  await tap(page, 'money.kas.positions');
  await expect(page.getByTestId('money.positions.banks')).toContainText('Termasuk QRIS BRI');
  await shoot(page, 'balances');
});

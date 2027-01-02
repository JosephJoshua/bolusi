/**
 * "Kirim ke kasir" on the phone: a salesperson fills a cart and sends it, and sees it arrive; the
 * Kasir opens one from the list, changes it and takes the money. Screenshots go to
 * `artifacts/counter-orders/`.
 */
import type { Page } from '@playwright/test';

import { expect, shoot as check, test } from './qa';
import { toServisan } from './shell.js';

const tap = (page: Page, testID: string) => page.getByTestId(testID).first().click();
const shoot = (page: Page, name: string) => check(page, 'counter-orders', name);

test.beforeEach(({ page }) => page.setViewportSize({ width: 360, height: 760 }));

const addGlass = async (page: Page, times: number) => {
  await page.getByTestId('sales.sell.search.field').first().fill('tempered a14');
  const glass = page.getByTestId(/^sales\.sell\.row\.[^.]+$/).first();
  for (let i = 0; i < times; i += 1) await glass.click();
};

test('a salesperson sends a cart to the cashier and sees it arrive', async ({ page }) => {
  await page.goto('/?screen=repair&state=sales');
  await expect(page.getByTestId('sales.sell.items').first()).toBeVisible();
  // Customers are the cashier's to pick: this role may not read them.
  await expect(page.getByTestId('sales.sell.customer')).toHaveCount(0);
  await shoot(page, 'sales-first');
  await addGlass(page, 2);
  await shoot(page, 'sales-cart');
  await tap(page, 'sales.sell.cart.pay');
  await expect(page.getByTestId('sales.sell.checkout.total').first()).toContainText('Rp');
  // No payment, discount or bon is theirs.
  await expect(page.getByTestId('sales.sell.checkout.payment')).toHaveCount(0);
  await shoot(page, 'sales-check');
  await tap(page, 'sales.sell.checkout.primary');
  await expect(page.getByTestId('sales.sell.sent.state').first()).toContainText(
    'Sudah sampai ke kasir',
  );
  await page.waitForTimeout(800);
  await shoot(page, 'sales-sent');
  await tap(page, 'sales.sell.sent.primary');
  await tap(page, 'sales.sell.sentOpen');
  await page.waitForTimeout(400);
  await shoot(page, 'sales-sent-list');
  // Taken back, its goods are in the cart again.
  await page
    .getByTestId(/^sales\.sell\.sentList\.order/)
    .first()
    .click();
  await tap(page, 'sales.sell.sent.change');
  await expect(page.getByTestId('sales.sell.cart.pieces').first()).toHaveText('2 barang');
  await expect(page.getByTestId('sales.sell.sentOpen')).toHaveCount(0);
});

test('with no internet the order says it has not arrived, and the cashier types it in', async ({
  page,
}) => {
  await page.goto('/?screen=repair&state=sales&orders=lost');
  await addGlass(page, 1);
  await tap(page, 'sales.sell.cart.pay');
  await tap(page, 'sales.sell.checkout.primary');
  await expect(page.getByTestId('sales.sell.sent.state').first()).toContainText(
    'Belum sampai ke kasir',
    { timeout: 10_000 },
  );
  await page.waitForTimeout(800);
  await shoot(page, 'sales-not-arrived');
  await tap(page, 'sales.sell.sent.primary');
  await tap(page, 'sales.sell.sentOpen');
  await expect(page.getByTestId('sales.sell.sentList').first()).toContainText('Diketik kasir');
});

test('the Kasir opens an order, takes a piece off and is paid', async ({ page }) => {
  await page.goto('/?screen=repair&state=counter&orders=waiting');
  await toServisan(page);
  await shoot(page, 'kasir-badge');
  await tap(page, 'shell-tabs.sell');
  await expect(page.getByTestId('sales.sell.waitingOpen').first()).toContainText('Belum dibayar');
  await shoot(page, 'kasir-first');
  await tap(page, 'sales.sell.waitingOpen');
  await expect(page.getByTestId('sales.sell.waiting').first()).toContainText('Dina Mambor');
  await shoot(page, 'kasir-waiting');
  await page
    .getByTestId(/^sales\.sell\.waiting\.order/)
    .last()
    .click();
  await expect(page.getByTestId('sales.sell.checkout.orderFrom').first()).toContainText(
    'Dina Mambor',
  );
  await shoot(page, 'kasir-order');
  // Put back, it waits as before, and opens again.
  await tap(page, 'sales.sell.checkout.giveBack');
  await expect(page.getByTestId('sales.sell.waitingOpen').first()).toContainText('(2)');
  await tap(page, 'sales.sell.waitingOpen');
  await expect(page.getByTestId('sales.sell.waiting').first()).not.toContainText('Dibuka');
  await page
    .getByTestId(/^sales\.sell\.waiting\.order/)
    .last()
    .click();
  await page.getByText('Tunai', { exact: true }).first().click();
  await page.getByText('Uang pas', { exact: true }).first().click();
  await shoot(page, 'kasir-order-cash');
  await tap(page, 'sales.sell.checkout.primary');
  await expect(page.getByTestId('sales.sell.done').first()).toBeVisible();
  await page.waitForTimeout(800);
  await shoot(page, 'kasir-done');
});

test('a sale rung up by hand may count for whoever served', async ({ page }) => {
  await page.goto('/?screen=repair&state=counter&orders=waiting');
  await toServisan(page);
  await tap(page, 'shell-tabs.sell');
  await addGlass(page, 1);
  await tap(page, 'sales.sell.cart.pay');
  await expect(page.getByTestId('sales.sell.checkout.servedByOpen').first()).toContainText(
    'Saya sendiri',
  );
  await tap(page, 'sales.sell.checkout.servedByOpen');
  await page.waitForTimeout(400);
  await shoot(page, 'kasir-served-by');
  await page.getByText('Dina Mambor', { exact: true }).first().click();
  await expect(page.getByTestId('sales.sell.checkout.servedByOpen').first()).toContainText(
    'Dina Mambor',
  );
});

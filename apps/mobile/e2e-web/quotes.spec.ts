/**
 * Penawaran on the phone: the counter prices a cart for a Reseller and keeps it as a quote instead
 * of selling it; Pesanan lists it, opens it, and turns it into a sale at the quoted prices. A quote
 * no longer wanted is withdrawn with a reason. Screenshots go to `artifacts/quotes/`.
 */
import type { Page } from '@playwright/test';

import { expect, shoot as check, test } from './qa';
import { toServisan } from './shell.js';

const tap = (page: Page, testID: string) => page.getByTestId(testID).first().click();
const fill = (page: Page, testID: string, text: string) =>
  page.getByTestId(`${testID}.field`).first().fill(text);
const shoot = (page: Page, name: string) => check(page, 'quotes', name);

async function quoteForAgustina(page: Page): Promise<void> {
  await page.setViewportSize({ width: 360, height: 760 });
  await page.goto('/?screen=repair&state=counter');
  await toServisan(page);
  await tap(page, 'shell-tabs.sell');
  const rows = page.getByTestId(/^sales\.sell\.row\.[^.]+$/);
  await rows.nth(0).click();
  await rows.nth(0).click();
  await rows.nth(1).click();
  await tap(page, 'sales.sell.customer');
  await page.getByText('Agustina Rumbiak', { exact: true }).first().click();
  await tap(page, 'sales.sell.cart.pay');
  await page.getByTestId('sales.sell.checkout.quoteOpen').first().scrollIntoViewIfNeeded();
  await shoot(page, 'checkout');
  await tap(page, 'sales.sell.checkout.quoteOpen');
  await expect(page.getByTestId('sales.sell.quote.buyer').first()).toHaveText('Agustina Rumbiak');
  await tap(page, 'sales.sell.quote.days.14');
  await fill(page, 'sales.sell.quote.note', 'Ongkir ke Aimas dihitung terpisah.');
  await shoot(page, 'save');
  await tap(page, 'sales.sell.quote.primary');
  await expect(page.getByTestId('sales.sell.quoteSaved.outcome').first()).toContainText(
    'Penawaran disimpan',
  );
  await page.waitForTimeout(800);
  // The demo hands the page over as a download, as a phone hands its PDF to the share sheet.
  const shared = page.waitForEvent('download');
  await tap(page, 'sales.sell.quoteSaved.pdf');
  expect((await shared).suggestedFilename()).toMatch(/^Penawaran /);
  await shoot(page, 'saved');
  await tap(page, 'sales.sell.quoteSaved.primary');
}

test('the counter keeps a Reseller’s cart as a quote, then sells it from Pesanan', async ({
  page,
}) => {
  await quoteForAgustina(page);
  await expect(page.getByTestId('sales.sell.cart.pieces').first()).toHaveText('Keranjang kosong');

  await tap(page, 'sell.sections.quotes');
  const row = page.getByTestId(/^sales\.quotes\.row\.[^.]+$/).first();
  await expect(row).toContainText('Agustina Rumbiak');
  await shoot(page, 'list');
  await row.click();
  await expect(page.getByTestId('sales.quotes.quote.buyer').first()).toContainText(
    'Agustina Rumbiak',
  );
  await shoot(page, 'detail');
  await page.getByTestId('sales.quotes.quote.total').first().scrollIntoViewIfNeeded();
  await shoot(page, 'detail-lines');

  await tap(page, 'sales.quotes.quote.primary');
  await expect(page.getByTestId('sales.sell.checkout.quote').first()).toContainText(
    'Harga penawaran',
  );
  await shoot(page, 'from-quote');
  await tap(page, 'sales.sell.checkout.pay.line0.method.cash');
  await tap(page, 'sales.sell.checkout.primary');
  const changeCheck = page.getByTestId('sales.sell.checkout.changeCheck.confirm');
  if (await changeCheck.isVisible().catch(() => false)) await changeCheck.click();
  await expect(page.getByTestId('sales.sell.done.primary').first()).toBeVisible();
  await tap(page, 'sales.sell.done.primary');

  // Sold: it leaves the waiting list, where only the demo reseller's link order is left, and the
  // Terjual view names its sale.
  await tap(page, 'sell.sections.quotes');
  const waiting = page.getByTestId(/^sales\.quotes\.row\.[^.]+$/);
  await expect(waiting).toHaveCount(1);
  await expect(waiting.first()).toContainText('Dari link pelanggan');
  await tap(page, 'sales.quotes.filter.sold');
  await expect(page.getByTestId(/^sales\.quotes\.row\.[^.]+$/).first()).toContainText('J-');
  await shoot(page, 'list-sold');
});

test('a quote sold at the usual prices is sold, not left waiting', async ({ page }) => {
  await quoteForAgustina(page);
  await tap(page, 'sell.sections.quotes');
  await page
    .getByTestId(/^sales\.quotes\.row\.[^.]+$/)
    .first()
    .click();
  await tap(page, 'sales.quotes.quote.primary');
  await expect(page.getByTestId('sales.sell.checkout.quote').first()).toBeVisible();
  await page.getByRole('button', { name: 'Gunakan harga biasa' }).first().click();
  await expect(page.getByTestId('sales.sell.checkout.quote').first()).toContainText(
    'selesai setelah penjualan disimpan',
  );
  await shoot(page, 'usual-prices');
  await tap(page, 'sales.sell.checkout.pay.line0.method.cash');
  await tap(page, 'sales.sell.checkout.primary');
  const changeCheck = page.getByTestId('sales.sell.checkout.changeCheck.confirm');
  if (await changeCheck.isVisible().catch(() => false)) await changeCheck.click();
  await tap(page, 'sales.sell.done.primary');
  await tap(page, 'sell.sections.quotes');
  await tap(page, 'sales.quotes.filter.sold');
  await expect(page.getByTestId(/^sales\.quotes\.row\.[^.]+$/).first()).toContainText('J-');
});

test('a quote no longer wanted is withdrawn with a reason', async ({ page }) => {
  await quoteForAgustina(page);
  await tap(page, 'sell.sections.quotes');
  await page
    .getByTestId(/^sales\.quotes\.row\.[^.]+$/)
    .first()
    .click();
  await page.getByTestId('sales.quotes.quote.cancelOpen').first().scrollIntoViewIfNeeded();
  await tap(page, 'sales.quotes.quote.cancelOpen');
  await fill(page, 'sales.quotes.quote.cancel.reason', 'Pelanggan tidak jadi pesan');
  await shoot(page, 'cancel');
  await tap(page, 'sales.quotes.quote.cancel.primary');
  await expect(page.getByTestId('sales.quotes.quote.cancelled').first()).toBeVisible();
  await shoot(page, 'cancelled');
});

test('a DP on a quote pays part of its sale', async ({ page }) => {
  await quoteForAgustina(page);
  await tap(page, 'sell.sections.quotes');
  const row = page.getByTestId(/^sales\.quotes\.row\.[^.]+$/).first();
  await row.click();
  await page.getByTestId('sales.quotes.quote.downPaymentOpen').first().scrollIntoViewIfNeeded();
  await tap(page, 'sales.quotes.quote.downPaymentOpen');
  await tap(page, 'sales.quotes.quote.downPayment.pay.line0.method.cash');
  await fill(page, 'sales.quotes.quote.downPayment.pay.line0.amount', '50000');
  await shoot(page, 'dp');
  await tap(page, 'sales.quotes.quote.downPayment.primary');
  await expect(page.getByTestId('sales.quotes.quote.downPayment.proof').first()).toContainText(
    '50.000',
  );
  await page.waitForTimeout(800);
  await shoot(page, 'dp-proof');
  await tap(page, 'sales.quotes.quote.downPayment.proof.primary');
  await page.getByTestId('sales.quotes.quote.downPaid').first().scrollIntoViewIfNeeded();
  await expect(page.getByTestId('sales.quotes.quote.downPaid').first()).toContainText('50.000');
  await shoot(page, 'dp-detail');

  await tap(page, 'sales.quotes.quote.primary');
  await page.getByTestId('sales.sell.checkout.pay.line0.amount').first().scrollIntoViewIfNeeded();
  await expect(page.getByTestId('sales.sell.checkout.pay.line0.amount.field').first()).toHaveValue(
    '50.000',
  );
  await expect(page.getByText(/untuk sisa Rp.970\.000/).first()).toBeVisible();
  await shoot(page, 'dp-sale');
  await tap(page, 'sales.sell.checkout.pay.line1.method.cash');
  await tap(page, 'sales.sell.checkout.primary');
  const changeCheck = page.getByTestId('sales.sell.checkout.changeCheck.confirm');
  if (await changeCheck.isVisible().catch(() => false)) await changeCheck.click();
  await expect(page.getByTestId('sales.sell.done.primary').first()).toBeVisible();
  await shoot(page, 'dp-done');
});

test('a withdrawn quote says its DP stays Titipan', async ({ page }) => {
  await quoteForAgustina(page);
  await tap(page, 'sell.sections.quotes');
  await page
    .getByTestId(/^sales\.quotes\.row\.[^.]+$/)
    .first()
    .click();
  await tap(page, 'sales.quotes.quote.downPaymentOpen');
  await tap(page, 'sales.quotes.quote.downPayment.pay.line0.method.cash');
  await fill(page, 'sales.quotes.quote.downPayment.pay.line0.amount', '50000');
  await tap(page, 'sales.quotes.quote.downPayment.primary');
  await tap(page, 'sales.quotes.quote.downPayment.proof.primary');
  await page.getByTestId('sales.quotes.quote.cancelOpen').first().scrollIntoViewIfNeeded();
  await tap(page, 'sales.quotes.quote.cancelOpen');
  await expect(page.getByTestId('sales.quotes.quote.cancel').first()).toContainText('titipan');
  await fill(page, 'sales.quotes.quote.cancel.reason', 'Pelanggan tidak jadi pesan');
  await shoot(page, 'dp-cancel');
});

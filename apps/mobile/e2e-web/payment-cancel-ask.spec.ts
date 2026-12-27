/**
 * A payment of a sale the counter asked to have cancelled: the sale says it waits, names the
 * payment, and whoever asked takes the request back there. Screenshots go to
 * `artifacts/payment-cancel-ask/`.
 */
import type { Page } from '@playwright/test';

import { expect, shoot as check, test } from './qa';
import { toServisan } from './shell.js';

const tap = (page: Page, testID: string) => page.getByTestId(testID).first().click();
const shoot = (page: Page, name: string) => check(page, 'payment-cancel-ask', name);

test('a waiting payment cancel shows on the sale, and its asker takes it back', async ({
  page,
}) => {
  await page.setViewportSize({ width: 360, height: 760 });
  await page.goto('/?screen=repair&state=counter');
  await toServisan(page);
  await tap(page, 'shell-tabs.sell');
  await page
    .getByTestId(/^sales\.sell\.row\.[^.]+$/)
    .first()
    .click();
  await tap(page, 'sales.sell.cart.pay');
  await tap(page, 'sales.sell.checkout.pay.line0.method.cash');
  await tap(page, 'sales.sell.checkout.primary');
  await page.waitForTimeout(500);
  const change = page.getByTestId('sales.sell.checkout.changeCheck.confirm');
  if (await change.isVisible().catch(() => false)) await change.click();
  await tap(page, 'sales.sell.done.primary');

  await tap(page, 'shell-tabs.kas');
  await tap(page, 'money.kas.history');
  await page
    .getByTestId(/^money\.history\.entry\.[^.]+$/)
    .first()
    .click();
  await page
    .getByRole('button', { name: /^Batalkan pembayaran/ })
    .first()
    .click();
  await page.getByTestId('money.void.reason.field').first().fill('Salah metode');
  await tap(page, 'money.void.primary');

  await page.getByRole('button', { name: 'Kembali' }).filter({ visible: true }).first().click();
  await tap(page, 'shell-tabs.sell');
  await page.getByTestId('sell.sections.history').filter({ visible: true }).first().click();
  await page
    .getByTestId(/^sales\.history\.row\.[^.]+$/)
    .first()
    .click();
  const asked = 'sales.history.sale.paymentCancel.0';
  await expect(page.getByTestId(asked).first()).toContainText(
    /Pembatalan pembayaran Tunai Rp\s[\d.]+ menunggu persetujuan/,
  );
  await shoot(page, 'sale');
  await tap(page, `${asked}.withdraw`);
  await expect(
    page.getByTestId('sales.history.sale.paymentCancelWithdrawConfirm').first(),
  ).toBeVisible();
  await shoot(page, 'withdraw');
  await tap(page, 'sales.history.sale.paymentCancelWithdrawConfirm.confirm');
  await expect(page.getByTestId(asked)).toHaveCount(0);
});

/**
 * Goods brought back, on every screen after: the opened sale says what is left of it, the buyer's
 * page says what they kept, and Riwayat lists it and takes it off today, not off the day it was sold.
 * Screenshots go to `artifacts/sale-returned/`.
 */
import type { Page } from '@playwright/test';

import { expect, shoot as check, test } from './qa';

const tap = (page: Page, testID: string) => page.getByTestId(testID).first().click();
const shoot = (page: Page, name: string) => check(page, 'sale-returned', name);

test('a return shows on its sale, on its buyer and in the day it came back', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 760 });
  await page.goto('/?screen=repair&state=owner');
  await tap(page, 'shell-tabs.sell');
  await tap(page, 'sell.sections.customers');
  await page
    .getByTestId(/^sales\.customers\.row\./)
    .filter({ hasText: /Rp\s350\.000[\s\S]*Belum lunas/ })
    .first()
    .click();
  const purchase = page
    .getByTestId(/^sales\.customers\.page\.sales\.row\.[^.]+$/)
    .filter({ hasText: /DEMO.*B/ })
    .first();
  await purchase.click();
  const sale = 'sales.customers.sale';
  await tap(page, `${sale}.more.open`);
  await tap(page, `${sale}.more.return`);
  await page
    .getByTestId(/^sales\.customers\.sale\.return\.line\.[^.]+\.qty\.increase$/)
    .first()
    .click();
  await page.getByTestId(`${sale}.return.reason.field`).first().fill('Salah tipe HP');
  await tap(page, `${sale}.return.primary`);
  await page.waitForTimeout(500);
  const confirm = page.getByTestId(`${sale}.return.confirm.confirm`);
  if (await confirm.isVisible().catch(() => false)) await confirm.click();
  await expect(page.getByTestId(`${sale}.afterReturns`).first()).toContainText('Total sekarang');
  await page.getByTestId(`${sale}.bonLeft`).first().scrollIntoViewIfNeeded();
  await shoot(page, 'sale');

  await page.getByRole('button', { name: 'Kembali' }).first().click();
  await expect(purchase).toContainText('Retur Rp');
  await purchase.scrollIntoViewIfNeeded();
  await shoot(page, 'customer');
  await page.getByRole('button', { name: 'Kembali' }).first().click();

  await page.getByTestId('sell.sections.history').filter({ visible: true }).first().click();
  await expect(page.getByTestId('sales.history.summary').first()).toHaveText(/^Retur\sRp/);
  // The return stands in the day's list, naming the sale it came back from.
  await expect(page.getByTestId(/^sales\.history\.row\.[^.]+$/)).toContainText('Retur, terjual');
  await shoot(page, 'day-return-only');
  // Something sold the same day: the return comes off it.
  await page.getByTestId('sell.sections.sale').filter({ visible: true }).first().click();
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
  await page.getByTestId('sell.sections.history').filter({ visible: true }).first().click();
  await expect(page.getByTestId('sales.history.summary').first()).toContainText('total jadi');
  await shoot(page, 'day');
  // The day it was sold keeps its figure.
  const row = page
    .getByTestId(/^sales\.history\.row\./)
    .filter({ hasText: 'J-DEMO-B', hasNotText: 'terjual' });
  for (let day = 0; day < 35 && (await row.count()) === 0; day += 1) {
    await page.getByTestId('sales.history.previous').filter({ visible: true }).first().click();
  }
  await expect(row).toContainText(/Rp\s350\.000/);
  await expect(page.getByTestId('sales.history.summary').first()).not.toContainText('retur');
  await shoot(page, 'day-sold');
});

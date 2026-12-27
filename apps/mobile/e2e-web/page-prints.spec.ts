/** The pages printed from Riwayat kas (a counted day) and from a customer's page (their bill). */
import type { Page } from '@playwright/test';

import { expect, shoot as check, test } from './qa';
import { toServisan } from './shell';

const tap = (page: Page, testID: string) => page.getByTestId(testID).first().click();
const shoot = (page: Page, name: string) => check(page, 'page-prints', name);

/** Presses print and reads the page it opens, as the phone's print dialog would get it. */
async function printed(page: Page, testID: string, name: string): Promise<Page> {
  const opened = page.waitForEvent('popup');
  await tap(page, testID);
  const paper = await opened;
  await paper.setViewportSize({ width: 794, height: 900 });
  // Paper, so a plain picture: the screens' layout rules are not about it.
  await paper.screenshot({ path: `e2e-web/artifacts/page-prints-paper/${name}.png` });
  return paper;
}

test('a counted day is printed from Riwayat kas, a day not counted is not', async ({ page }) => {
  await page.goto('/?screen=repair&state=owner');
  await toServisan(page);
  await tap(page, 'shell-tabs.kas');
  await tap(page, 'money.kas.history');
  await expect(page.getByTestId('money.history')).toBeVisible();
  await expect(page.getByTestId('money.history.print')).toHaveCount(0);
  await tap(page, 'money.history.back');
  await tap(page, 'money.kas.count');
  await page.getByTestId('money.count.counted.field').fill('2000');
  await page.getByTestId('money.count.note.field').fill('Uang kecil di laci belakang');
  await tap(page, 'money.count.primary');
  await tap(page, 'money.kas.history');
  await page.getByTestId('money.history.print').first().scrollIntoViewIfNeeded();
  await shoot(page, 'history');
  const paper = await printed(page, 'money.history.print', 'history-paper');
  await expect(paper.getByText('Uang kecil di laci belakang')).toBeVisible();
});

test('a reseller with several bon has their bill printed', async ({ page }) => {
  await page.goto('/?screen=repair&state=owner');
  await toServisan(page);
  await tap(page, 'shell-tabs.sell');
  await page
    .getByTestId(/^sales\.sell\.row\.[^.]+$/)
    .first()
    .click();
  await tap(page, 'sales.sell.customer');
  await page.getByText('Agustina Rumbiak', { exact: true }).first().click();
  await tap(page, 'sales.sell.cart.pay');
  await tap(page, 'sales.sell.checkout.bon.toggle');
  await tap(page, 'sales.sell.checkout.primary');
  await tap(page, 'sales.sell.done.primary');
  await tap(page, 'sell.sections.customers');
  await page.getByTestId('sales.customers.search.field').first().fill('agustina');
  await page
    .getByTestId(/^sales\.customers\.row\./)
    .first()
    .click();
  await page.getByTestId('sales.customers.page.printBill').first().scrollIntoViewIfNeeded();
  await shoot(page, 'customer');
  const paper = await printed(page, 'sales.customers.page.printBill', 'customer-paper');
  await expect(paper.getByText('J-DEMO-B')).toBeVisible();
});

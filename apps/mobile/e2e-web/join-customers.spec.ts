/**
 * "Gabungkan data ganda" on the phone: an owner joins the other record of the same person from the
 * customer's page, finds them by either name, and separates the two again. Screenshots go to
 * `artifacts/join-customers/`.
 */
import type { Page } from '@playwright/test';

import { expect, shoot as check, test } from './qa';

const seen = (page: Page, testID: string | RegExp) =>
  page.getByTestId(testID).filter({ visible: true }).first();
const tap = (page: Page, testID: string | RegExp) => seen(page, testID).click();
const shoot = (page: Page, name: string) => check(page, 'join-customers', name);

test('an owner joins a customer recorded twice, and separates them again', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 760 });
  await page.goto('/?screen=repair&state=owner');
  await tap(page, 'shell-tabs.sell');
  await tap(page, 'sell.sections.customers');
  const search = seen(page, 'sales.customers.search.field');
  await search.fill('yohanis');
  await tap(page, /^sales\.customers\.row\./);
  const join = seen(page, 'sales.customers.page.join');
  await join.scrollIntoViewIfNeeded();
  await shoot(page, 'page-bottom');
  await join.click();
  await shoot(page, 'pick-likely');

  // Records sharing part of the name are suggested; the other name is searched.
  await seen(page, 'sales.customers.join.search.field').fill('markus yikwa');
  await shoot(page, 'pick');
  await tap(page, /^sales\.customers\.join\.option\./);
  await expect(seen(page, 'sales.customers.join.confirm')).toContainText('Markus');
  await shoot(page, 'confirm');
  await seen(page, 'sales.customers.join.confirm').getByText('Gabungkan', { exact: true }).click();

  const joined = seen(page, /^sales\.customers\.page\.joined\.[^.]+$/);
  await expect(joined).toContainText('Markus Yikwa');
  await shoot(page, 'joined');

  // The other name now leads to the one customer.
  await page.getByRole('button', { name: 'Kembali' }).first().click();
  await search.fill('markus yikwa');
  await expect(page.getByTestId(/^sales\.customers\.row\.[^.]+$/)).toHaveCount(1);
  await shoot(page, 'found-by-other-name');
  await tap(page, /^sales\.customers\.row\./);
  await expect(joined).toBeVisible();
  await tap(page, /^sales\.customers\.page\.joined\..*\.separate$/);
  await shoot(page, 'separate');
  await seen(page, 'sales.customers.page.separate.confirm')
    .getByText('Pisahkan', { exact: true })
    .click();
  await expect(page.getByTestId(/^sales\.customers\.page\.joined\./)).toHaveCount(0);
});

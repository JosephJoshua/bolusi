/**
 * "Gabungkan pelanggan yang sama" on the phone: an owner joins the other record of the same person from the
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
  await shoot(page, 'pick-none');

  // A shared family name suggests nobody, so the other name is searched.
  await seen(page, 'sales.customers.join.search.field').fill('yulianus wenda');
  await shoot(page, 'pick');
  await tap(page, /^sales\.customers\.join\.option\./);
  await expect(seen(page, 'sales.customers.join.confirm')).toContainText(
    'Kategori harga, batas bon, dan link pesanan mengikuti Yohanis Wenda',
  );
  await shoot(page, 'confirm');
  await seen(page, 'sales.customers.join.confirm').getByText('Gabungkan', { exact: true }).click();

  const joined = seen(page, /^sales\.customers\.page\.joined\.[^.]+$/);
  await expect(joined).toContainText('Yulianus Wenda');
  await shoot(page, 'joined');

  // The other name now leads to the one customer.
  await page.getByRole('button', { name: 'Kembali' }).first().click();
  await search.fill('yulianus wenda');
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

  // Somebody with the same number is offered without searching.
  await page.getByRole('button', { name: 'Kembali' }).first().click();
  await search.fill('markus wenda');
  await tap(page, /^sales\.customers\.row\./);
  await join.scrollIntoViewIfNeeded();
  await join.click();
  await expect(seen(page, 'sales.customers.join.likely')).toBeVisible();
  await expect(seen(page, /^sales\.customers\.join\.option\./)).toContainText('Markus Yikwa');
  await shoot(page, 'pick-likely');
});

test('a customer without a number leaves Titipan once joined to a record that has one', async ({
  page,
}) => {
  await page.setViewportSize({ width: 360, height: 760 });
  await page.goto('/?screen=repair&state=owner');
  await tap(page, 'shell-tabs.sell');
  await tap(page, 'sell.sections.customers');
  await seen(page, 'sales.customers.search.field').fill('petrus yikwa');
  await tap(page, /^sales\.customers\.row\./);
  const join = seen(page, 'sales.customers.page.join');
  await join.scrollIntoViewIfNeeded();
  await expect(page.getByTestId('sales.customers.page.deposit')).toHaveCount(0);
  await join.click();
  await seen(page, 'sales.customers.join.search.field').fill('markus yikwa');
  await tap(page, /^sales\.customers\.join\.option\./);
  await seen(page, 'sales.customers.join.confirm').getByText('Gabungkan', { exact: true }).click();
  await expect(seen(page, 'sales.customers.page.deposit')).toBeVisible();
  await shoot(page, 'number-on-other-record');
});

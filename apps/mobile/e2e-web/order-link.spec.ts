/**
 * "Link pesanan" on the phone: a reseller's order from their link waits in Pesanan, counted on the
 * Jual tab, and shows it came from the link and is to be sent; their page in Pelanggan shows the
 * link, which a Manajer replaces or turns off after a confirm, and makes again. Screenshots go to
 * `artifacts/order-link/`.
 */
import type { Page } from '@playwright/test';

import { expect, shoot as check, test } from './qa';

// Each Jual section draws the section tabs; only the one shown is visible.
const tap = (page: Page, testID: string) =>
  page.getByTestId(testID).filter({ visible: true }).first().click();
const shoot = (page: Page, name: string) => check(page, 'order-link', name);

test('a link order waits in Pesanan and the reseller’s link is managed from Pelanggan', async ({
  page,
}) => {
  await page.setViewportSize({ width: 360, height: 760 });
  await page.goto('/?screen=repair&state=owner');
  await expect(page.getByTestId('shell-tabs.sell.count').first()).toHaveText('1');
  await tap(page, 'shell-tabs.sell');
  await expect(page.getByTestId('sell.sections.quotes.count').first()).toHaveText('1');
  await tap(page, 'sell.sections.quotes');
  const row = page.getByTestId(/^sales\.quotes\.row\.[^.]+$/).first();
  await expect(row).toContainText('Pesanan baru');
  await shoot(page, 'list');
  const buyer = (await row.innerText()).split('\n')[0] ?? '';
  await row.click();
  await expect(page.getByTestId('sales.quotes.quote.shipping').first()).toHaveText(
    'Pelanggan minta dikirim. Jadikan penjualan dulu, lalu tambahkan ongkir.',
  );
  await shoot(page, 'detail');
  await page.getByTestId('sales.quotes.quote.back').first().click();

  await tap(page, 'sell.sections.customers');
  await page.getByTestId('sales.customers.search.field').first().fill(buyer.trim());
  await page
    .getByTestId(/^sales\.customers\.row\./)
    .first()
    .click();
  const link = page.getByTestId('sales.customers.page.link').first();
  await link.scrollIntoViewIfNeeded();
  await expect(link).toContainText('Aktif');
  await shoot(page, 'customer');

  await tap(page, 'sales.customers.page.link.replace');
  await expect(page.getByTestId('sales.customers.page.link.confirm.title').first()).toHaveText(
    'Ganti link pesanan?',
  );
  await shoot(page, 'replace');
  await tap(page, 'sales.customers.page.link.confirm.cancel');

  await tap(page, 'sales.customers.page.link.off');
  await tap(page, 'sales.customers.page.link.confirm.confirm');
  await expect(link).toContainText('Tidak aktif');
  await shoot(page, 'off');
  await tap(page, 'sales.customers.page.link.make');
  await expect(link).toContainText('Aktif');
});

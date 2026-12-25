/**
 * One search from the header finds servisan, customers, items and orders, and opens each where it
 * lives. Screenshots go to `artifacts/everywhere/`.
 */
import type { Page } from '@playwright/test';

import { expect, shoot as check, test } from './qa';

const shoot = (page: Page, name: string) => check(page, 'everywhere', name);
const search = async (page: Page, text: string) => {
  await page.getByTestId('everywhere.open').first().click();
  await page.getByTestId('everywhere.field.field').first().fill(text);
};

test('the header search finds a servisan and an item, and opens each in its place', async ({
  page,
}) => {
  await page.setViewportSize({ width: 360, height: 760 });
  await page.goto('/?screen=repair&state=owner');
  await expect(page.getByTestId('everywhere.open').first()).toBeVisible();
  await shoot(page, 'header');
  await search(page, 'samsung');
  const ticket = page.getByTestId(/^everywhere\.hit\./).first();
  await expect(ticket).toBeVisible();
  await shoot(page, 'results');
  await ticket.click();
  await expect(page.getByTestId('everywhere.field.field')).toHaveCount(0);
  await shoot(page, 'ticket');
  await page.getByTestId('repair.ticket.back').first().click();

  // The search opens on what was searched, so the next result is one tap away.
  await page.getByTestId('everywhere.open').first().click();
  await expect(page.getByTestId('everywhere.field.field').first()).toHaveValue('samsung');
  await expect(ticket).toBeVisible();
  await shoot(page, 'again');
  await page.getByTestId('everywhere.back').first().click();

  await page.getByTestId('everywhere.open').first().click();
  await expect(page.getByTestId('everywhere.field.field').first()).toHaveValue('');
  await page.getByTestId('everywhere.back').first().click();
  await search(page, 'tempered');
  const item = page
    .getByTestId(/^everywhere\.hit\./)
    .filter({ hasText: 'Tempered glass' })
    .first();
  await expect(item).toBeVisible();
  // A Jasa has no stock: its hit says Jasa.
  await expect(
    page
      .getByTestId(/^everywhere\.hit\./)
      .filter({ hasText: 'Pasang tempered glass' })
      .first(),
  ).toContainText('Jasa');
  await shoot(page, 'items');
  await item.click();
  await expect(page.getByTestId('inventory.part.timeline').first()).toBeVisible();
  await shoot(page, 'item');
});

test('back from the search returns to the place it was opened over', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 760 });
  await page.goto('/?screen=repair&state=owner');
  await search(page, 'zz');
  await expect(page.getByText('“zz” tidak ditemukan.').first()).toBeVisible();
  await shoot(page, 'none');
  await page.getByTestId('everywhere.back').first().click();
  await expect(page.getByTestId('everywhere.open').first()).toBeVisible();
});

test('a customer opens on their page in Jual, a supplier on theirs in Belanja', async ({
  page,
}) => {
  await page.setViewportSize({ width: 360, height: 760 });
  await page.goto('/?screen=repair&state=owner');
  await search(page, 'yohanis');
  const customer = page
    .getByTestId('everywhere.group.repair.customers')
    .getByTestId(/^everywhere\.hit\./)
    .first();
  await expect(customer).toBeVisible();
  await shoot(page, 'customers');
  await customer.click();
  await expect(page.getByText('Yohanis Wenda').first()).toBeVisible();
  await shoot(page, 'customer');

  await page.goto('/?screen=repair&state=owner');
  await search(page, 'cahaya');
  const supplier = page
    .getByTestId('everywhere.group.purchasing.suppliers')
    .getByTestId(/^everywhere\.hit\./)
    .first();
  await supplier.click();
  await expect(page.getByTestId('purchasing.supplierPage').first()).toBeVisible();
  await shoot(page, 'supplier');
});

test('part of a number finds the sale, order and Kiriman it stands for', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 760 });
  await page.goto('/?screen=repair&state=owner');
  await search(page, '0001');
  const group = (key: string) => page.getByTestId(`everywhere.group.${key}`);
  await expect(group('sales.quotes')).toBeVisible();
  await expect(group('inventory.transfers')).toBeVisible();
  await shoot(page, 'by-number');
  await group('sales.quotes')
    .getByTestId(/^everywhere\.hit\./)
    .first()
    .click();
  await expect(page.getByTestId('sales.quotes.quote').first()).toBeVisible();

  await page.goto('/?screen=repair&state=owner');
  await search(page, 'demo-b1');
  await group('sales.sales')
    .getByTestId(/^everywhere\.hit\./)
    .first()
    .click();
  await expect(page.getByText('J-DEMO-B1').filter({ visible: true }).first()).toBeVisible();
});

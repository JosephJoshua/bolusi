/**
 * Where money and Jual open from other places: a week's money on Beranda opens Riwayat Kas and comes
 * back, and "Jual barang" on Mulai is the counter whatever section of Jual was left open.
 * Screenshots go to `artifacts/<project>/money-links/`.
 */
import type { Page } from '@playwright/test';

import { expect, shoot as check, test } from './qa';

const shoot = (page: Page, name: string) => check(page, 'money-links', name);

test("a week's money on Beranda opens Riwayat Kas, and back is Beranda", async ({ page }) => {
  await page.goto('/?screen=repair&state=owner-ai&visits=1');
  await page.getByTestId('beranda-sections.summary').first().click();
  await page.getByTestId('beranda-period').getByText('Minggu ini').click();
  await page.getByTestId('beranda-store').getByText('Toko Sorong Kota').click();
  const open = page.getByTestId('beranda-open-payments');
  await expect(open).toHaveText('Buka riwayat Kas');
  await open.scrollIntoViewIfNeeded();
  await shoot(page, 'beranda-week');
  await open.click();
  await expect(page.getByTestId('money.history').first()).toBeVisible();
  await shoot(page, 'history');
  await page.getByRole('button', { name: 'Kembali' }).filter({ visible: true }).first().click();
  await expect(open).toBeVisible();
});

test('Jual barang on Mulai is the counter, not the section left open', async ({ page }) => {
  await page.goto('/?screen=repair&state=counter');
  await page.getByTestId('repair.start.sell').first().click();
  await page.getByTestId('sell.sections.customers').first().click();
  await page.getByTestId('shell-tabs.start').filter({ visible: true }).first().click();
  await page.getByTestId('repair.start.sell').first().click();
  await expect(page.getByTestId('sales.sell').filter({ visible: true }).first()).toBeVisible();
  await shoot(page, 'counter');
});

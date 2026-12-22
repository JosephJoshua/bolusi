/**
 * Latihan on the phone over the demo: opened from Mulai, the same screens over a made-up store. What
 * is done there never shows in the store it was opened from, and no message or paper leaves the app.
 * Screenshots go to `artifacts/<project>/practice/`.
 */
import type { Page } from '@playwright/test';

import { expect, shoot as check, test } from './qa';

const shoot = (page: Page, name: string) => check(page, 'practice', name);
const tap = (page: Page, testID: string) => page.getByTestId(testID).first().click();
const back = (page: Page) =>
  page.getByRole('button', { name: 'Kembali' }).filter({ visible: true }).first().click();

test('a Teknisi practises taking a servisan, and the real one still waits', async ({ page }) => {
  await page.goto('/?screen=repair&state=technician');
  const start = page.getByTestId('repair.start');
  await expect(page.getByTestId('repair.start.take')).toBeVisible();
  await expect(page.getByTestId('repair.practice')).toHaveCount(0);
  const waiting = await page.getByTestId('repair.start.take').textContent();

  await page.getByTestId('repair.start.practice').scrollIntoViewIfNeeded();
  await shoot(page, 'teknisi-mulai');
  await tap(page, 'repair.start.practice');
  await tap(page, 'repair.lessons.try');
  await expect(page.getByTestId('repair.practice')).toContainText('Bukan toko asli');
  await expect(start).toContainText('Halo, Budi');
  // Switching person and this phone's settings are the real store's, so only Absen is offered.
  await tap(page, 'ui.avatarButton');
  await expect(page.getByTestId('account-menu-clock')).toBeVisible();
  for (const real of ['switch-user', 'assistant', 'practice']) {
    await expect(page.getByTestId(`account-menu-${real}`)).toHaveCount(0);
  }
  await tap(page, 'account-menu.close');
  // Nor is a second practice.
  await expect(page.getByTestId('repair.start.practice')).toHaveCount(0);
  await shoot(page, 'teknisi-practising');

  await tap(page, 'repair.start.take');
  await expect(page.getByTestId('repair.ticket').filter({ visible: true }).first()).toBeVisible();
  await expect(page.getByTestId('repair.practice')).toBeVisible();
  await back(page);
  await expect(page.getByTestId('repair.start.mine')).toContainText('2 HP');

  // Back to the lessons, then out.
  await tap(page, 'repair.practice.leave');
  await expect(page.getByTestId('repair.lessons')).toBeVisible();
  await tap(page, 'repair.practice.leave');
  await expect(page.getByTestId('repair.practice')).toHaveCount(0);
  await expect(page.getByTestId('repair.start.take')).toHaveText(waiting ?? '');
  await expect(page.getByTestId('repair.start.mine')).toHaveCount(0);
});

test('a Kasir practises: a message to a customer is not sent', async ({ page }) => {
  await page.goto('/?screen=repair&state=counter');
  await page.getByTestId('repair.start.practice').scrollIntoViewIfNeeded();
  await shoot(page, 'kasir-mulai');
  await tap(page, 'repair.start.practice');
  await tap(page, 'repair.lessons.try');
  await shoot(page, 'kasir-practising');

  await tap(page, 'repair.start.handover');
  await page
    .getByTestId(/^repair\.board\.row\.[^.]+\.customer$/)
    .first()
    .click();
  await page.getByRole('button', { name: 'Lainnya' }).filter({ visible: true }).first().click();
  await page.getByText('Kabari pelanggan').filter({ visible: true }).first().click();
  await expect(page.getByTestId('repair.practice.said')).toHaveText('Pesan tidak dikirim');
  expect(page.context().pages()).toHaveLength(1);
  await shoot(page, 'message-held');
  // The strip goes back to saying what practice is.
  await expect(page.getByTestId('repair.practice.said')).toContainText('Bukan toko asli', {
    timeout: 8_000,
  });
});

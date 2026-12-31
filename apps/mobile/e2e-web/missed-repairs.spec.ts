/**
 * "Servisan tanpa nota" on the phone over the demo: Ringkasan's card opens what customers and Cek HP
 * reported, the main owner answers one and takes it back, looks at a photo and prints a store's sign;
 * and the counter notes a phone without a slip in Cek HP. Screenshots go to
 * `artifacts/<project>/missed-repairs/`, each checked against the design guide.
 */
import type { Page } from '@playwright/test';

import { expect, shoot as check, test } from './qa';
import { toServisan } from './shell.js';

const shoot = (page: Page, name: string, fullPage = false) =>
  check(page, 'missed-repairs', name, { fullPage });
const seen = (page: Page, testID: string) =>
  page.getByTestId(testID).filter({ visible: true }).first();
const tap = (page: Page, testID: string) => seen(page, testID).click();
const REPORT = 'repair.missed.item.00000000-0000-4000-8000-0000000e0011';

test('the main owner answers a report, takes it back and prints a sign', async ({ page }) => {
  await page.goto('/?screen=repair&state=owner-ai&held=1&main=1');
  await tap(page, 'beranda-sections.summary');
  await expect(seen(page, 'beranda-missed')).toContainText('3 laporan perlu diperiksa');
  await shoot(page, 'beranda');
  await tap(page, 'beranda-missed-open');
  await expect(seen(page, 'repair.missed.fewer')).toContainText('biasanya 12');
  await shoot(page, 'list');
  await shoot(page, 'list-whole', true);

  await tap(page, `${REPORT}.photo`);
  await expect(seen(page, 'repair.missed.viewer')).toBeVisible();
  await expect(seen(page, 'repair.missed.viewer').locator('img[src^="data:image"]')).toBeVisible();
  await shoot(page, 'photo');
  await page.getByRole('button', { name: 'Tutup' }).filter({ visible: true }).first().click();

  await tap(page, `${REPORT}.unproven`);
  await expect(page.getByTestId(REPORT)).toHaveCount(0);
  await expect(page.getByText('Ditandai tidak terbukti.')).toBeVisible();
  await seen(page, 'repair.missed.decided').scrollIntoViewIfNeeded();
  await shoot(page, 'answered');
  await page.getByText('Batalkan', { exact: true }).filter({ visible: true }).first().click();
  await expect(page.getByTestId(REPORT)).toBeVisible();

  await tap(page, 'repair.missed.sign.00000000-0000-4000-8000-0000000e0002');
  await expect(page.getByText('Selalu minta nota servis')).toBeVisible();
  await shoot(page, 'sign');
  await tap(page, 'repair.missed.signStep.replace');
  await expect(seen(page, 'repair.missed.signStep.confirm')).toBeVisible();
  await shoot(page, 'sign-replace');
});

test('another owner has no page of it', async ({ page }) => {
  await page.goto('/?screen=repair&state=owner-ai&held=1');
  await tap(page, 'beranda-sections.summary');
  await expect(seen(page, 'beranda-ahead')).toBeVisible();
  await expect(page.getByTestId('beranda-missed')).toHaveCount(0);
  await tap(page, 'ui.avatarButton');
  await tap(page, 'shell-open-settings');
  await expect(page.getByTestId('settings-missed-repairs')).toHaveCount(0);
});

test('Cek HP notes a phone that has no slip', async ({ page }) => {
  await page.goto('/?screen=repair&state=counter');
  await toServisan(page);
  await tap(page, 'repair.board.views.more');
  await tap(page, 'repair.board.views.inStore');
  await tap(page, 'repair.board.check.start');
  await expect(seen(page, 'repair.check.unlisted')).toBeVisible();
  await shoot(page, 'check');
  await tap(page, 'repair.check.unlisted');
  await shoot(page, 'check-unlisted');
  await seen(page, 'repair.check.unlisted.what').locator('input').fill('Redmi 9 biru tanpa SIM');
  await tap(page, 'repair.check.unlisted.primary');
  await expect(seen(page, 'repair.check.unlistedRow.0')).toContainText('Redmi 9 biru');
  await shoot(page, 'check-noted');
});

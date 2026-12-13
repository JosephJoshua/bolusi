/**
 * "Akses web" on the phone: an owner gives a Manajer a web sign-in, then takes it away, as on the
 * counter PC. Screenshots go to `artifacts/web-login/`.
 *
 * HONEST CEILING: a browser approximation over an in-memory server; the server's side is covered by
 * its integration tests (device-requests) and the web app's own browser test.
 */
import type { Page } from '@playwright/test';

import { expect, sheetUp, shoot as check, test } from './qa';

const shoot = (page: Page, name: string) => check(page, 'web-login', name);

test('an owner gives a web sign-in, then takes it away', async ({ page }) => {
  await page.goto('/?screen=staff&state=ready');
  await page.getByTestId('staff-member-u-maria').click();
  const row = page.getByTestId('staff-edit-web');
  await expect(row).toContainText('Belum dapat masuk di web.');
  await row.scrollIntoViewIfNeeded();
  await shoot(page, 'person');
  await row.click();
  await expect(page.getByTestId('staff-web')).toBeVisible();
  await shoot(page, 'give');
  await page.getByTestId('staff-web-save').click();
  await expect(page.getByTestId('staff-web')).toContainText('Kata sandi minimal 10 karakter.');
  await page.getByTestId('staff-web-password.field').fill('rahasia-maria-1');
  await page.getByTestId('staff-web-save').click();
  await expect(page.getByText('Akses web Maria Kogoya siap.', { exact: false })).toBeVisible();
  await shoot(page, 'given');

  await page.getByTestId('staff-member-u-maria').click();
  await expect(row).toContainText('Masuk di web dengan nama akun');
  await row.click();
  await shoot(page, 'change');
  await page.getByTestId('staff-web-clear').click();
  await sheetUp(page, 'staff-web-clear-confirm');
  await shoot(page, 'clear');
  await page.getByTestId('staff-web-clear-confirm.confirm').click();
  await expect(page.getByTestId('staff-list')).toBeVisible();
});

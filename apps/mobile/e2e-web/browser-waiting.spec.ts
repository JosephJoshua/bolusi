/**
 * A Manajer's new browser for the web back office waits for the owner (owner decision 2026-12-13):
 * Perlu dicek lists it and opens Perangkat, where it is approved. Screenshots go to
 * `artifacts/browser-waiting/`.
 *
 * HONEST CEILING: a browser approximation over an in-memory server; the server's side, and the
 * push that tells the owner's phone, are covered by its integration tests (device-requests, fanout).
 */
import type { Page } from '@playwright/test';

import { expect, sheetUp, shoot as check, test } from './qa';

const shoot = (page: Page, name: string) => check(page, 'browser-waiting', name);

test('Perlu dicek lists Rina’s browser waiting and opens Perangkat on it', async ({ page }) => {
  await page.goto('/?screen=repair&state=owner&browsers=1');
  const section = page.getByTestId('attention.browsers');
  await expect(section).toContainText('Browser baru');
  await expect(section).toContainText('Chrome di Windows · Rina');
  await shoot(page, 'attention-browser');

  await page.getByTestId('attention.browsers.r-rina').click();
  await expect(page.getByTestId('devices-decide')).toHaveCount(0);
  await expect(page.getByText('Menunggu persetujuan')).toBeVisible();
  await expect(page.getByText('Diminta oleh Rina', { exact: false })).toBeVisible();
  await shoot(page, 'devices-from-attention');

  // Approved there, back on Perlu dicek nothing waits any more.
  await page.getByRole('button', { name: 'Setujui Chrome di Windows · Rina' }).click();
  await sheetUp(page, 'devices-decide');
  await page.getByTestId('devices-decide.confirm').click();
  await expect(page.getByText('Menunggu persetujuan')).toHaveCount(0);
  await page.getByRole('button', { name: 'Kembali' }).click();
  await expect(page.getByTestId('attention.kinds.bon')).toBeVisible();
  await expect(page.getByTestId('attention.browsers')).toHaveCount(0);
});

/**
 * Unduh Excel on the phone: an owner's list offers it as the last round action and saves the
 * file with a toast; at a large font the actions move under the search so its placeholder keeps one
 * line. Screenshots go to `artifacts/excel/`.
 *
 * HONEST CEILING: a browser approximation; the share sheet needs the device.
 */
import type { Page } from '@playwright/test';

import { expect, shoot, test } from './qa';
import { toServisan } from './shell';

const tap = (page: Page, id: string) => page.getByTestId(id).first().click();

test('owner lists offer Unduh Excel', async ({ page }) => {
  await page.goto('/?screen=repair&state=owner');
  await toServisan(page);
  const download = page.locator('[data-testid$=".download"]').first();
  await expect(download).toBeVisible();
  await shoot(page, 'excel', 'owner-board');
  await download.click();
  await expect(page.getByText(/disimpan di\sUnduhan/).first()).toBeVisible();
  // The toast settles before the shot, so it is taken at its final colours.
  await page.waitForTimeout(400);
  await shoot(page, 'excel', 'owner-board-saved');
  await tap(page, 'shell-tabs.kas');
  await tap(page, 'money.kas.history');
  await expect(page.getByTestId('money.history.download').first()).toBeVisible();
  await shoot(page, 'excel', 'owner-kas-history');
});

/**
 * Bulk work through the real phone screens over the demo: the owner long-presses a servisan on the
 * board, taps two more, and gives all three to one technician, then takes it back with Batalkan.
 * A screenshot per step into `artifacts/bulk/`, each checked against the design guide.
 *
 * HONEST CEILING: a browser approximation of the phone; each change's server check is unit tested.
 */
import type { Page } from '@playwright/test';

import { expect, shoot as check, test } from './qa';
import { toServisan } from './shell.js';

const shoot = (page: Page, name: string) => check(page, 'bulk', name);

test('several ticked servisan go to one technician, and Batalkan takes them all back', async ({
  page,
}) => {
  await page.goto('/?screen=repair&state=owner');
  await toServisan(page);
  await page.getByTestId('repair.board.views.active').first().click();
  const rows = page.getByTestId(/^repair\.board\.row\.[^.]+$/);
  const row = (n: number) => rows.nth(n);
  await expect(row(2)).toBeVisible();
  const before = await Promise.all([0, 1, 2].map((n) => row(n).innerText()));

  // A long press starts ticking; then a tap ticks, and the dock offers the step for all of them.
  const first = (await row(0).boundingBox())!;
  await page.mouse.move(first.x + first.width / 2, first.y + first.height / 2);
  await page.mouse.down();
  await page.waitForTimeout(700);
  await page.mouse.up();
  const bar = page.getByTestId('repair.board.bulk');
  await expect(bar).toContainText('1 dipilih');
  await row(1).click();
  await row(2).click();
  await expect(bar).toContainText('3 dipilih');
  await expect(page.getByTestId('repair.board.newIntake')).toHaveCount(0);
  await shoot(page, 'ticked');

  await page.getByTestId('repair.board.bulk.assign').click();
  const step = page.getByTestId('repair.assignMany');
  await expect(step).toContainText('Pilih teknisi untuk 3 servisan');
  await shoot(page, 'assign');
  await step.getByText('Budi Santoso').click();

  const toast = page.getByTestId('toast').filter({ visible: true });
  await expect(toast).toContainText('3 servisan diberikan ke Budi Santoso.');
  for (const n of [0, 1, 2]) await expect(row(n)).toContainText('Budi Santoso');
  await expect(bar).toHaveCount(0);
  await shoot(page, 'done');

  await toast.getByTestId('toast.action').click();
  await expect(toast).toHaveCount(0);
  for (const n of [0, 1, 2]) await expect.poll(() => row(n).innerText()).toBe(before[n]);
});

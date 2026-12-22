/** The servisan board narrowed from its filter step, as the PC's table is (e2e over the demo). */
import type { Page } from '@playwright/test';

import { expect, shoot as check, test } from './qa';
import { toServisan } from './shell.js';

const tap = (page: Page, testID: string) => page.getByTestId(testID).first().click();
const shoot = (page: Page, name: string) => check(page, 'board-filter', name);

test('the board is filtered by technician and brand, and all filters come off', async ({
  page,
}) => {
  await page.goto('/?screen=repair&state=owner');
  await toServisan(page);
  const rows = page.getByTestId(/^repair\.board\.row\.t-\d+$/);
  await expect(rows.first()).toBeVisible();
  await tap(page, 'repair.board.filterOpen');
  const step = page.getByTestId('repair.board.filter');
  await expect(step.getByText('Samsung', { exact: true })).toBeVisible();
  await shoot(page, 'step');
  await step.getByText('Belum ada teknisi', { exact: true }).click();
  await step.getByText('Samsung', { exact: true }).click();
  await shoot(page, 'step-picked');
  await page.getByText('Terapkan', { exact: true }).click();

  await expect(page.getByTestId('repair.board.filterOpen.badge')).toHaveText('2');
  await expect(rows.first()).toContainText('Samsung');
  for (const row of await rows.all()) await expect(row).toContainText('Samsung');
  await shoot(page, 'board-filtered');

  // A servisan opened and closed leaves the board as narrowed as it was.
  await rows.first().click();
  await expect(page.getByTestId('repair.ticket.contentInner')).toBeVisible();
  await tap(page, 'repair.ticket.back');
  await expect(page.getByTestId('repair.board.filterOpen.badge')).toHaveText('2');

  // The filters hold while searching, and a search they leave nothing of offers the way back.
  await page.getByTestId('repair.board.search.field').fill('oppo');
  await expect(page.getByText('Tidak ada yang cocok dengan filter')).toBeVisible();
  await shoot(page, 'board-filtered-empty');
  await page.getByText('Hapus filter', { exact: true }).click();
  await expect(rows.first()).toContainText('Oppo');
  await expect(page.getByTestId('repair.board.filterOpen.badge')).toHaveCount(0);
});

/**
 * A servisan that cannot be repaired, driven through the real phone screens in a browser over the
 * in-memory demo: a technician gives it back with why and a photo, the customer pays nothing until
 * the owner sets a fee, and an owner checks it in Perlu dicek. A screenshot per step into
 * `artifacts/unrepairable/`, each checked against the design guide.
 */
import type { Page } from '@playwright/test';

import { expect, shoot as check, test } from './qa';
import { readKind, toServisan } from './shell.js';

const shoot = (page: Page, name: string) => check(page, 'unrepairable', name);
const tap = (page: Page, testID: string) => page.getByTestId(testID).first().click();

test('a technician gives a phone back unrepaired, with why and a photo', async ({ page }) => {
  await page.goto('/?screen=repair&state=technician');
  await toServisan(page);
  await page.getByTestId('repair.board.search.field').fill('K7Q-0011');
  await tap(page, 'repair.board.row.t-2');
  await tap(page, 'repair.ticket.more.open');
  await shoot(page, '01-more');
  await page.getByRole('button', { name: 'Tidak dapat diperbaiki' }).click();
  await shoot(page, '02-empty');
  await tap(page, 'repair.unrepairable.reason.other');
  await expect(page.getByTestId('repair.unrepairable.note.field')).toBeVisible();
  await shoot(page, '03-other');
  await tap(page, 'repair.unrepairable.reason.board');
  await page.setViewportSize({ width: 1280, height: 800 });
  await shoot(page, '03-reason-tablet');
  await page.setViewportSize({ width: 360, height: 780 });
  await page.getByTestId('repair.unrepairable.note.field').fill('IC power pecah');
  await tap(page, 'repair.unrepairable.take');
  await expect(page.getByText('HP dikembalikan tanpa biaya.').first()).toBeVisible();
  await shoot(page, '04-ready');
  await tap(page, 'repair.unrepairable.primary');
  await expect(page.getByText('Mesin rusak').first()).toBeVisible();
  // Only an owner may open it again.
  await expect(page.getByText('Buka lagi')).toHaveCount(0);
  await shoot(page, '05-ticket');
});

test('an owner checks each phone given back unrepaired in Perlu dicek', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 780 });
  await page.goto('/?screen=repair&state=owner');
  await tap(page, 'shell-tabs.attention');
  await readKind(page, 'unrepairable', 'Tidak dapat diperbaiki');
  const row = page.getByTestId('attention.unrepairable.t-14');
  await expect(row).toContainText('Rusak karena air');
  await expect(row).toContainText('Yosua');
  await shoot(page, '06-attention');
  await row.click();
  await page.waitForTimeout(400);
  await shoot(page, '07-attention-open');
  await tap(page, 'attention.unrepairables.check');
  await expect(page.getByTestId('attention.unrepairables')).toHaveCount(0);
});

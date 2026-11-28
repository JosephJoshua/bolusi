/**
 * Perlu dicek, an owner's first place: the requests waiting on them, each opening on its answer,
 * and back from that servisan returning here. Screenshots go to `artifacts/attention/`.
 *
 * HONEST CEILING: a browser approximation. The real font scale and the system bars need the device.
 */
import type { Page } from '@playwright/test';

import { expect, shoot as check, test } from './qa';

const shoot = (page: Page, name: string) => check(page, 'attention', name);

async function open(page: Page, role: string, frame = ''): Promise<void> {
  await page.goto(`/?screen=repair&state=${role}${frame}`);
  await expect(page.getByTestId('attention')).toBeVisible();
}

test('an owner opens on Perlu dicek, answers a request on its servisan, and comes back', async ({
  page,
}) => {
  await page.setViewportSize({ width: 360, height: 760 });
  await open(page, 'owner');
  await expect(page.getByTestId('shell-tabs.attention')).toBeVisible();
  const request = page.locator('[data-testid^="attention.request."]').first();
  await expect(request).toBeVisible();
  await shoot(page, 'phone-attention');

  await request.click();
  await expect(page.getByTestId('repair.ticket.approval.primary')).toBeVisible();
  await expect(page.getByTestId('shell-tabs')).toHaveCount(0);
  await shoot(page, 'phone-answer');

  await page.getByTestId('repair.ticket.approval.primary').click();
  await expect(page.getByTestId('repair.ticket')).toBeVisible();
  await shoot(page, 'phone-answered');
  await page.getByTestId('repair.ticket.back').first().click();
  await expect(page.getByTestId('attention')).toBeVisible();
  await shoot(page, 'phone-back');
});

test('a counter has no Perlu dicek and opens on Servisan', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 760 });
  await page.goto('/?screen=repair&state=counter');
  await expect(page.getByTestId('repair.board')).toBeVisible();
  await expect(page.getByTestId('shell-tabs.attention')).toHaveCount(0);
});

test('on a wide tablet Perlu dicek sits beside the rail', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await open(page, 'owner', '&frame=tablet');
  await shoot(page, 'tablet-attention');
});

test('an owner marks a cash record that changed a count as checked', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 760 });
  await open(page, 'owner');
  const row = page.getByTestId('attention.countChange.m-1');
  // Scrolled as a thumb would, inside the list, so the row sits above the tabs.
  await page.mouse.move(180, 300);
  await page.mouse.wheel(0, 2000);
  await expect(row).toBeVisible();
  await shoot(page, 'phone-count-change');
  await row.click();
  await expect(page.getByTestId('attention.countChanges.confirm')).toBeVisible();
  await shoot(page, 'phone-count-change-confirm');
  await page.getByTestId('attention.countChanges.confirm.confirm').click();
  await expect(page.getByTestId('attention.countChanges')).toHaveCount(0);
});

test('an owner marks every flagged cash record checked at once, after a yes', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 760 });
  await open(page, 'owner', '&flagged=m-1,m-5');
  const all = page.getByTestId('attention.countChanges.checkAll');
  await page.mouse.move(180, 300);
  await page.mouse.wheel(0, 2000);
  await expect(all).toBeVisible();
  await shoot(page, 'phone-count-changes-all');
  await all.click();
  const ask = page.getByTestId('attention.countChanges.checkAllAsk');
  await expect(ask).toContainText('Tandai 2 catatan sudah dicek?');
  await shoot(page, 'phone-count-changes-all-confirm');
  await page.getByTestId('attention.countChanges.checkAllAsk.confirm').click();
  await expect(page.getByTestId('attention.countChanges')).toHaveCount(0);
  await expect(page.getByTestId('attention.toast')).toContainText(
    '2 catatan ditandai sudah dicek.',
  );
});

test('a part in another Kualitas shows on its servisan and in Perlu dicek until it is checked', async ({
  page,
}) => {
  await page.setViewportSize({ width: 360, height: 760 });
  await open(page, 'owner');
  await page.getByTestId('shell-tabs.repair').first().click();
  // Maria's charging port was agreed at Original; a KW screen is taken for it.
  await page.getByTestId('repair.board.row.t-2').first().click();
  await page.getByTestId('repair.ticket.parts.take').first().click();
  await page.getByTestId('inventory.take.search').locator('input').fill('LCD KW');
  await page.locator('[data-testid^="inventory.take.choice."]', { hasText: 'KW' }).first().click();
  await page.getByText('Ambil sparepart', { exact: true }).last().click();
  const notice = page.getByTestId('repair.ticket.wrongGrade');
  await expect(notice).toContainText('Kualitas sparepart berbeda');
  await expect(notice).toContainText('Disepakati: Ganti konektor cas (Original)');
  await notice.scrollIntoViewIfNeeded();
  await shoot(page, 'phone-wrong-grade-ticket');

  await page.getByTestId('repair.ticket.back').first().click();
  await page.getByTestId('shell-tabs.attention').first().click();
  const row = page.getByTestId('attention.wrongGrade.t-2');
  await expect(row).toContainText('K7Q-0011');
  await expect(row).toContainText('Diambil: LCD');
  await shoot(page, 'phone-wrong-grade-attention');

  await row.click();
  await page.getByTestId('repair.ticket.wrongGrade.check').click();
  await expect(page.getByTestId('repair.ticket.wrongGrade')).toHaveCount(0);
  await expect(page.getByText('Ditandai sudah dicek.')).toBeVisible();
  await page.getByTestId('repair.ticket.back').first().click();
  await expect(page.getByTestId('attention.wrongGrade.t-2')).toHaveCount(0);
});

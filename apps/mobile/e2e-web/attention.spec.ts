/**
 * Perlu dicek, an owner's first place: the requests waiting on them, each opening on its answer,
 * and back from that servisan returning here. Screenshots go to `artifacts/attention/`.
 *
 * HONEST CEILING: a browser approximation. The real font scale and the system bars need the device.
 */
import type { Page } from '@playwright/test';

import { expect, shoot as check, test } from './qa';

const shoot = (page: Page, name: string) => check(page, 'attention', name);

async function open(page: Page, role: string, query = ''): Promise<void> {
  await page.goto(`/?screen=repair&state=${role}${query}`);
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
  await open(page, 'owner');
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
  // The row opens the record; marking it checked is the step there.
  await row.click();
  await expect(page.getByTestId('attention.countChanges.open')).toBeVisible();
  await shoot(page, 'phone-count-change-open');
  await page.getByTestId('attention.countChanges.check').click();
  await expect(page.getByTestId('attention.countChanges')).toHaveCount(0);
  await expect(page.getByTestId('attention.toast')).toContainText('Ditandai sudah dicek.');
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

test('an owner sees a count that lowered stock, with who counted and why, and marks it checked', async ({
  page,
}) => {
  await page.setViewportSize({ width: 360, height: 760 });
  await open(page, 'owner');
  const section = page.getByTestId('attention.loweredCounts');
  await section.scrollIntoViewIfNeeded();
  await expect(section).toBeVisible();
  await expect(section).toContainText('Stok berkurang saat dihitung');
  await expect(page.getByTestId('attention.loweredCounts.count')).toHaveText('1');
  const row = section.locator('[data-testid^="attention.loweredCount."]').first();
  await expect(row).toContainText('Dihitung 2 dari 3');
  await expect(row).toContainText('Pecah 1 saat dipasang');
  await expect(row).toContainText('Kurang 1');
  await shoot(page, 'phone-lowered-count');
  await row.click();
  await expect(page.getByTestId('attention.loweredCounts.open')).toBeVisible();
  await page.getByTestId('attention.loweredCounts.check').click();
  await expect(page.getByTestId('attention.loweredCounts')).toHaveCount(0);
  // The flagged cash is its own: still waiting.
  await expect(page.getByTestId('attention.countChanges')).toBeVisible();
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
  await expect(row).toContainText('LCD');
  await expect(row).toContainText('Disepakati: Ganti konektor cas (Original)');
  await shoot(page, 'phone-wrong-grade-attention');

  await row.click();
  await page.getByTestId('repair.ticket.wrongGrade.check').click();
  await expect(page.getByTestId('repair.ticket.wrongGrade')).toHaveCount(0);
  await expect(page.getByText('Ditandai sudah dicek.')).toBeVisible();
  await page.getByTestId('repair.ticket.back').first().click();
  await expect(page.getByTestId('attention.wrongGrade.t-2')).toHaveCount(0);
});

test('an owner names the right part for a price under the margin, then takes the new price', async ({
  page,
}) => {
  await page.setViewportSize({ width: 360, height: 760 });
  await open(page, 'owner');
  const section = page.getByTestId('attention.margins');
  await section.scrollIntoViewIfNeeded();
  await expect(section).toContainText('Margin di bawah minimum');
  const a14 = page.getByTestId('attention.margin.p-3');
  await expect(a14).toContainText('Margin\u00a017% · beli Rp 430.000 · LCD Samsung A14 Original');
  await shoot(page, 'phone-margins');
  await a14.click();
  const sheet = page.getByTestId('attention.margin.open');
  await expect(sheet).toContainText('Dipelajari dari 4 servisan');
  await expect(sheet).toContainText('Gunakan Rp 615.000');
  await shoot(page, 'phone-margin-sheet');

  // The servisan learned the wrong LCD: the owner names the OLED one, which fits the A14.
  await page.getByTestId('attention.margin.change').click();
  await expect(page.getByTestId('attention.part.current')).toContainText(
    'LCD Samsung A14 Original',
  );
  await expect(page.getByTestId('attention.part.choice.d-2')).toContainText(
    'Harga beli Rp 520.000',
  );
  await shoot(page, 'phone-margin-part');
  await page.getByTestId('attention.part.choice.d-2').click();
  await expect(page.getByTestId('attention.toast')).toContainText(
    'Sparepart diganti ke LCD Samsung A14 OLED.',
  );
  await expect(a14).toContainText('beli Rp 520.000 · LCD Samsung A14 OLED');

  await a14.click();
  await expect(sheet).toContainText('Sparepart dipilih');
  await page.getByTestId('attention.margin.use').click();
  await expect(a14).toHaveCount(0);
  await page.getByTestId('attention.margin.p-14').click();
  await page.getByTestId('attention.margin.keep').click();
  await expect(section).toHaveCount(0);
});

test('a busy store: every section full, in the same order as the PC', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 760 });
  await open(page, 'owner', '&busy=1');
  const sections = page.locator(
    '[data-testid="attention.requests"], [data-testid="attention.countChanges"], [data-testid="attention.loweredCounts"], [data-testid="attention.lists"]',
  );
  await expect(sections).toHaveCount(4);
  const order = await sections.evaluateAll((nodes) =>
    nodes.map((node) => node.getAttribute('data-testid')),
  );
  expect(order).toEqual([
    'attention.requests',
    'attention.countChanges',
    'attention.loweredCounts',
    'attention.lists',
  ]);
  await expect(page.getByTestId('attention.requests')).toContainText('Persetujuan');
  // The count is a badge beside the title, never "(13)" in it.
  await expect(page.getByTestId('attention.requests.count')).toHaveText('13');
  await shoot(page, 'phone-busy');
  await page.getByTestId('attention.countChanges').scrollIntoViewIfNeeded();
  await shoot(page, 'phone-busy-cash');
  await page.getByTestId('attention.lists').scrollIntoViewIfNeeded();
  await shoot(page, 'phone-busy-lists');
});

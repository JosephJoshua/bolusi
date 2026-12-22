/**
 * The Servisan/Kas tabs show only on a place's top level. On a phone they share the board's bottom
 * dock; a screen with a back arrow owns the bottom for its action. On a wide
 * tablet they stand down the left edge. Screenshots go to `artifacts/tabs/`.
 *
 * HONEST CEILING: a browser approximation. The real font scale and the system bars need the device.
 */
import type { Page } from '@playwright/test';

import { expect, shoot as check, test } from './qa';
import { toServisan } from './shell.js';

const PHONE = { width: 360, height: 760 };
const SIDEWAYS = { width: 1280, height: 800 };

const tap = (page: Page, testID: string) => page.getByTestId(testID).first().click();
const shoot = (page: Page, name: string) => check(page, 'tabs', name);

async function open(page: Page): Promise<void> {
  await page.goto(`/?screen=repair&state=owner`);
  await toServisan(page);
}

test('on a phone the tabs sit in the board dock, and leave a servisan page to its own action', async ({
  page,
}) => {
  await page.setViewportSize(PHONE);
  await open(page);
  const tabs = page.getByTestId('shell-tabs');
  await expect(tabs).toBeVisible();
  // Under the board's action, in the same dock.
  const action = (await page.getByTestId('repair.board.newIntake').boundingBox())!;
  expect((await tabs.boundingBox())!.y).toBeGreaterThan(action.y + action.height);
  await shoot(page, 'phone-board');

  await open(page);
  await tap(page, 'repair.board.row.t-1');
  await expect(page.getByTestId('repair.ticket')).toBeVisible();
  await expect(page.getByTestId('shell-tabs')).toHaveCount(0);
  await shoot(page, 'phone-ticket');

  await tap(page, 'repair.ticket.more.open');
  await shoot(page, 'phone-ticket-lainnya');
});

test('on a phone a tab label never breaks inside a word, at a large font too', async ({ page }) => {
  await page.setViewportSize(PHONE);
  await open(page);
  const labels = page.getByTestId('shell-tabs').getByRole('tab');
  const heights = await labels.evaluateAll((tabs) =>
    tabs.map((tab) => {
      const label = tab.children[1] as HTMLElement;
      const lines =
        label.getBoundingClientRect().height / parseFloat(getComputedStyle(label).lineHeight);
      return {
        lines: Math.round(lines),
        words: (label.textContent ?? '').trim().split(/\s+/).length,
      };
    }),
  );
  expect(heights.length).toBeGreaterThan(1);
  // Six places share the bar: a two-word label ("Perlu dicek") may take a line a word, no more.
  for (const { lines, words } of heights) expect(lines).toBeLessThanOrEqual(words);
  // And only where the font is too wide for the screen: whatever fits side by side stays whole.
  const needed = await labels.evaluateAll((tabs) =>
    tabs.reduce((sum, tab) => {
      const bold = tab.children[2]!.cloneNode(true) as HTMLElement;
      bold.style.cssText += 'position:absolute;white-space:nowrap;width:max-content';
      document.body.append(bold);
      const width = bold.getBoundingClientRect().width;
      bold.remove();
      return sum + Math.max(48, Math.ceil(width) + 8);
    }, 0),
  );
  if (needed <= PHONE.width) for (const { lines } of heights) expect(lines).toBe(1);
  // Picking a tab moves none of them.
  const boxes = () =>
    labels.evaluateAll((tabs) => tabs.map((tab) => Math.round(tab.getBoundingClientRect().x)));
  const before = await boxes();
  await tap(page, 'shell-tabs.attention');
  expect(await boxes()).toEqual(before);
  await shoot(page, 'phone-tabs-attention');
});

test('on a wide tablet the tabs stand down the left edge, beside an open servisan', async ({
  page,
}) => {
  await page.setViewportSize(SIDEWAYS);
  await open(page);
  await tap(page, 'repair.board.row.t-1');
  const rail = (await page.getByTestId('shell-tabs').boundingBox())!;
  const board = (await page.getByTestId('repair.board').boundingBox())!;
  expect(rail.x + rail.width).toBeLessThanOrEqual(board.x + 1);
  await shoot(page, 'tablet-sideways-ticket');

  await tap(page, 'shell-tabs.kas');
  await expect(page.getByTestId('money.kas')).toBeVisible();
  await shoot(page, 'tablet-sideways-kas');
});

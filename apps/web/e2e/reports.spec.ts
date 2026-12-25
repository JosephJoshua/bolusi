// Beranda in the web app, against a real server: the cards come from the core's worker over a port,
// so a period with a day chart must cross it; and the worker hears from the page that the internet
// went and came back.
import { expect, test, type Page } from '@playwright/test';

import { ownerBrowser, shot, startLane, type RunningLane } from './lane.js';

let running: RunningLane;

test.beforeAll(async () => {
  running = await startLane();
});

test.afterAll(async () => {
  await running?.close();
});

const cards = (page: Page) => page.getByTestId('desktop.beranda.cards');
const failed = (page: Page) => page.getByTestId('desktop.beranda.retry');
const pick = (page: Page, period: string) =>
  page.getByRole('radio', { name: period, exact: true }).click();

async function openRingkasan(page: Page): Promise<void> {
  await page
    .getByRole('navigation', { name: 'Menu utama' })
    .getByRole('button', { name: 'Ringkasan', exact: true })
    .click();
  await expect(cards(page)).toBeVisible({ timeout: 30_000 });
}

let page: Page;

test('Ringkasan counts the week and the month', async ({ browser }) => {
  page = await (await browser.newContext()).newPage();
  await ownerBrowser(page, running);
  await openRingkasan(page);
  for (const period of ['Minggu ini', 'Bulan ini']) {
    await pick(page, period);
    await expect(page.getByTestId('desktop.beranda.updated')).toBeVisible();
    await expect(cards(page)).toBeVisible();
    await expect(failed(page)).toHaveCount(0);
  }
  await shot(page, 'beranda-1-month');
});

test('with no internet a period picked shows no other period’s cards, and coming back syncs at once', async () => {
  await openRingkasan(page);
  await page.context().setOffline(true);
  await pick(page, 'Hari ini');
  await expect(failed(page)).toBeVisible({ timeout: 30_000 });
  await expect(cards(page)).toHaveCount(0);
  await shot(page, 'beranda-2-offline');

  // Nobody presses anything, and well before the core's own next turn.
  const synced = page.context().waitForEvent('request', {
    predicate: (request) => request.url().includes('/v1/sync/'),
    timeout: 5_000,
  });
  await page.context().setOffline(false);
  await synced;
});

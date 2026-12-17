// The back office without internet, against a real server: once the app has opened, the browser
// keeps its files, so a reload with the internet gone opens the app again, as the PC app does.
import { expect, test } from '@playwright/test';

import { ownerBrowser, shot, startLane, unlock, type RunningLane } from './lane.js';

let running: RunningLane;

test.afterAll(async () => {
  await running?.close();
});

test('the app opens again after a reload with no internet', async ({ browser }) => {
  running = await startLane();
  const context = await browser.newContext();
  const page = await context.newPage();
  await ownerBrowser(page, running);
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });

  await context.setOffline(true);
  await page.reload();
  await unlock(page, /Pemilik/, running.lane.credentials.pin);
  await page
    .getByRole('navigation', { name: 'Menu utama' })
    .getByRole('button', { name: 'Barang', exact: true })
    .click();
  await expect(page.getByRole('heading', { name: 'Stok', level: 1 })).toBeVisible();
  await shot(page, 'offline-1-reopened');
  await context.setOffline(false);
});

// The back office without internet, against a real server: once the app has opened, the browser
// keeps its files, so a reload with the internet gone opens the app again, as the PC app does.
import { expect, test, type BrowserContext, type Page } from '@playwright/test';

import { ownerBrowser, shot, startLane, unlock, type RunningLane } from './lane.js';

let running: RunningLane;
let context: BrowserContext;
let page: Page;

test.describe.configure({ mode: 'serial' });

test.afterAll(async () => {
  await running?.close();
});

test('a slow line shows that the app is loading, and a dropped one that it failed', async ({
  browser,
}) => {
  running = await startLane();
  const slow = await browser.newContext();
  const first = await slow.newPage();
  let drop = (): void => undefined;
  const dropped = new Promise<void>((resolve) => (drop = resolve));
  // The window's own code never arrives, only what the page starts with.
  await first.route(/\/app\/assets\/(main|person-controls)-[^/]+\.js$/, async (route) => {
    await dropped;
    await route.abort();
  });
  await first.goto(running.appUrl, { waitUntil: 'commit' });
  await expect(first.getByRole('status')).toHaveText('Memuat Bolusi…');
  await shot(first, 'loading');
  drop();
  await expect(first.getByRole('status')).toContainText('gagal dimuat');
  await slow.close();
});

test('the app opens again after a reload with no internet', async ({ browser }) => {
  context = await browser.newContext();
  page = await context.newPage();
  await page.addInitScript(() => {
    const top = window as unknown as { __persist?: number };
    navigator.storage.persist = () => {
      top.__persist = (top.__persist ?? 0) + 1;
      return Promise.resolve(true);
    };
  });
  await ownerBrowser(page, running);
  // Registered: the browser is asked not to clear what it holds.
  await expect
    .poll(() => page.evaluate(() => (window as { __persist?: number }).__persist ?? 0))
    .toBeGreaterThan(0);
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
  // Loaded again, it opens where this person was, not on their first page.
  await page.reload();
  await unlock(page, /Pemilik/, running.lane.credentials.pin);
  await expect(page.getByRole('heading', { name: 'Stok', level: 1 })).toBeVisible();
});

test('the internet coming back or dropping while it is open shows at once', async () => {
  const status = page.getByTestId('desktop.sync');
  await expect(status).toHaveAttribute('data-state', 'offline');
  await context.setOffline(false);
  await expect(status).toHaveAttribute('data-state', 'synced', { timeout: 30_000 });
  await context.setOffline(true);
  await expect(status).toHaveAttribute('data-state', 'offline', { timeout: 5_000 });
  await context.setOffline(false);
  await expect(status).toHaveAttribute('data-state', 'synced', { timeout: 30_000 });
});

test('it installs as an app from Pengaturan, when the browser can', async () => {
  const manifest = await page.evaluate(async () => {
    const link = document.querySelector<HTMLLinkElement>('link[rel="manifest"]')!;
    const file = (await (await fetch(link.href)).json()) as {
      icons: { src: string }[];
      start_url: string;
    };
    const icons = await Promise.all(
      file.icons.map(async ({ src }) => (await fetch(new URL(src, link.href))).ok),
    );
    return { start: file.start_url, icons };
  });
  expect(manifest).toEqual({ start: '/app/', icons: [true, true, true] });
  await page.getByTestId('nav.settings').click();
  await page.getByTestId('desktop.settings.nav.computer').click();
  await expect(page.getByTestId('desktop.settings.computer')).toBeVisible();
  await page.evaluate(() => {
    const event = Object.assign(new Event('beforeinstallprompt', { cancelable: true }), {
      prompt: () => {
        (window as { __installs?: number }).__installs = 1;
        return Promise.resolve();
      },
    });
    window.dispatchEvent(event);
  });
  await shot(page, 'offline-1-install');
  await page.getByTestId('desktop.settings.install.action').click();
  await expect(page.getByTestId('desktop.settings.install')).toHaveCount(0);
  expect(await page.evaluate(() => (window as { __installs?: number }).__installs)).toBe(1);
});

test('a second tab says the first has it, and opens once that one is closed', async () => {
  const second = await context.newPage();
  await second.goto(running.appUrl);
  const reload = second.getByTestId('boot.otherTab.reload');
  await expect(reload).toBeVisible({ timeout: 30_000 });
  await shot(second, 'offline-2-other-tab');
  await page.close();
  page = second;
  await reload.click();
  await unlock(page, /Pemilik/, running.lane.credentials.pin);
});

test('signing out on a line that never answers says there is no internet', async () => {
  let held = 0;
  await context.route('**/v1/devices/me/sign-out', () => {
    held += 1;
  });
  await page.getByRole('button', { name: 'Menu akun' }).click();
  await page.getByRole('menuitem', { name: 'Keluar' }).click();
  await page.getByTestId('web.signOut.confirm').click();
  await expect(page.getByText('Perlu internet untuk keluar.')).toBeVisible({ timeout: 20_000 });
  expect(held).toBe(1);
  await expect(page.getByTestId('web.signOut.confirm')).toBeEnabled();
  await shot(page, 'offline-3-sign-out');
});

// The back office in a browser tab, against a real server: the owner signs in and the browser is
// theirs, then a PIN opens Beranda; after a reload the tab opens its own data again without signing
// in; a second tab says the first one holds the data; "Keluar" ends the browser's registration and
// erases it. A browser with no private storage says so.
import { expect, test, type BrowserContext, type Page } from '@playwright/test';

import { putOffPractice, startLane, type Lane, type RunningLane } from './lane.js';

let running: RunningLane;
let lane: Lane;
let appUrl: string;

test.describe.configure({ mode: 'serial' });

test.beforeAll(async () => {
  running = await startLane();
  lane = running.lane;
  appUrl = running.appUrl;
});

test.afterAll(async () => {
  await running?.close();
});

async function signInWithPin(page: Page): Promise<void> {
  await page
    .getByRole('button', { name: /Pemilik/ })
    .first()
    .click();
  await page.keyboard.type(lane.credentials.pin);
  await expect(page.getByRole('navigation').getByText('Beranda')).toBeVisible({ timeout: 30_000 });
}

async function shot(target: Page, name: string): Promise<void> {
  const dir = process.env.BOLUSI_SHOTS;
  if (!dir) return;
  await target.waitForTimeout(800);
  await target.screenshot({ path: `${dir}/${name}.png` });
}

let context: BrowserContext;
let page: Page;

async function signIn(target: Page): Promise<void> {
  await expect(target.getByRole('heading', { name: 'Masuk ke Bolusi' })).toBeVisible({
    timeout: 30_000,
  });
  await target.getByLabel('Nama akun').fill(lane.credentials.ownerLogin);
  await target.getByTestId('enrol.password').fill(lane.credentials.oneTimePassword);
  await shot(target, '1-sign-in');
  await target.getByRole('button', { name: 'Masuk' }).click();
  // The browser suggests its own name.
  await expect(target.getByLabel('Nama browser')).toHaveValue(/^Chrome di /);
  await shot(target, '2-browser-name');
  await target.getByRole('button', { name: /Daftarkan ke/ }).click();
  await target.getByRole('button', { name: 'Lanjut' }).click();
  await signInWithPin(target);
}

test('the owner signs in, and a PIN opens Beranda with nothing to set up', async ({ browser }) => {
  context = await browser.newContext();
  page = await context.newPage();
  await putOffPractice(page);
  await page.goto(appUrl);
  await signIn(page);
  await expect(page.getByText('Semua sudah disinkronkan')).toBeVisible({ timeout: 30_000 });
  // The counter PC's printer and webcam setup is not a browser's.
  await expect(page.getByText('Siapkan komputer ini')).toHaveCount(0);
});

test('a reload opens the same data without registering again', async () => {
  await page.reload();
  await expect(page.getByText('Pilih nama Anda')).toBeVisible({ timeout: 30_000 });
  await signInWithPin(page);
});

test('a second tab leaves the data to the first', async () => {
  const second = await context.newPage();
  await putOffPractice(second);
  await second.goto(appUrl);
  await expect(second.getByTestId('boot.otherTab')).toBeVisible({ timeout: 30_000 });
  await expect(second.getByText('Bolusi sudah terbuka di tab lain')).toBeVisible();
  await shot(second, '5-other-tab');

  // Once the first tab closes, the second opens the data on a reload.
  await page.close();
  await second.reload();
  await expect(second.getByText('Pilih nama Anda')).toBeVisible({ timeout: 30_000 });
  page = second;
});

test('Keluar ends the browser’s registration and erases it', async () => {
  await signInWithPin(page);
  await page.getByRole('button', { name: 'Menu akun' }).click();
  // One person's own browser: nobody to switch to.
  await expect(page.getByRole('menuitem', { name: 'Kunci layar' })).toBeVisible();
  await expect(page.getByRole('menuitem', { name: 'Ganti karyawan' })).toHaveCount(0);
  await shot(page, '3-account-menu');
  await page.getByRole('menuitem', { name: 'Keluar' }).click();
  await expect(page.getByText('Keluar dari browser ini?')).toBeVisible();
  await shot(page, '4-sign-out');
  await page.getByTestId('web.signOut.confirm').click();

  // Signed in again from the start: the old registration is over and nothing was kept.
  await signIn(page);
  await context.close();
});

test('a browser that keeps no private storage says so instead of opening forever', async ({
  browser,
}) => {
  // A private window or an old browser: the core's worker finds no OPFS. The app's service worker
  // stays off so the worker's file is fetched where the test can change it.
  const bare = await browser.newContext({ serviceWorkers: 'block' });
  await bare.route(/\/assets\/worker-[^/]*\.js$/, async (route) => {
    const response = await route.fetch();
    const body = `delete StorageManager.prototype.getDirectory;\n${await response.text()}`;
    await route.fulfill({ response, body });
  });
  const tab = await bare.newPage();
  await tab.goto(appUrl);
  await expect(tab.getByTestId('boot.noStorage')).toBeVisible({ timeout: 30_000 });
  await expect(tab.getByText('Browser ini tidak bisa menyimpan data Bolusi')).toBeVisible();
  await shot(tab, '6-no-storage');
  await bare.close();
});

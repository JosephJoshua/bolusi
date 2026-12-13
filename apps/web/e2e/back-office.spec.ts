// The back office in a browser tab, against a real server: the owner signs in and the browser is
// theirs, then a PIN opens Beranda; after a reload the tab opens its own data again without signing
// in; a second tab says the first one holds the data; "Keluar" ends the browser's registration and
// erases it.
import { spawn, type ChildProcess } from 'node:child_process';
import { join } from 'node:path';
import { createInterface } from 'node:readline';

import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import { preview, type PreviewServer } from 'vite';

const ROOT = join(import.meta.dirname, '../../..');

interface Lane {
  readonly url: string;
  readonly credentials: {
    readonly ownerLogin: string;
    readonly oneTimePassword: string;
    readonly pin: string;
  };
}

let server: ChildProcess;
let lane: Lane;
let site: PreviewServer;
let appUrl: string;

test.describe.configure({ mode: 'serial' });

test.beforeAll(async () => {
  server = spawn(process.execPath, ['scripts/harness-serve-lane.mjs', '--port', '0'], {
    cwd: ROOT,
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  lane = await new Promise<Lane>((resolve, reject) => {
    const lines = createInterface({ input: server.stdout! });
    lines.on('line', (line) => {
      const marker = 'BOLUSI_LANE_READY: ';
      if (line.startsWith(marker)) resolve(JSON.parse(line.slice(marker.length)) as Lane);
    });
    server.once('exit', (code) => reject(new Error(`the test server exited (${String(code)})`)));
  });
  site = await preview({
    configFile: join(import.meta.dirname, '../vite.app.config.ts'),
    preview: { port: 0, strictPort: false, proxy: { '/v1': lane.url } },
  });
  appUrl = `${site.resolvedUrls!.local[0]!.replace(/\/$/, '')}/app/`;
});

test.afterAll(async () => {
  await site?.close();
  server?.kill('SIGTERM');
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
  await page.goto(appUrl);
  await signIn(page);
  await expect(page.getByText('Semua sudah disinkronkan')).toBeVisible({ timeout: 30_000 });
  // The counter PC's printer and webcam setup is not a browser's.
  await expect(page.getByText('Siapkan komputer ini')).toHaveCount(0);
});

test('a reload opens the same data without registering again', async () => {
  await page.reload();
  await expect(page.getByText('Pilih karyawan')).toBeVisible({ timeout: 30_000 });
  await signInWithPin(page);
});

test('a second tab leaves the data to the first', async () => {
  const second = await context.newPage();
  await second.goto(appUrl);
  await expect(second.getByTestId('boot.otherTab')).toBeVisible({ timeout: 30_000 });
  await expect(second.getByText('Bolusi sudah terbuka di tab lain')).toBeVisible();
  await shot(second, '5-other-tab');

  // Once the first tab closes, the second opens the data on a reload.
  await page.close();
  await second.reload();
  await expect(second.getByText('Pilih karyawan')).toBeVisible({ timeout: 30_000 });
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

// The back office in a browser tab, against a real server: register the browser, sign in with a
// PIN and reach Beranda; after a reload the tab opens its own data again without registering; a
// second tab says the first one holds the data.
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

let context: BrowserContext;
let page: Page;

test('a browser registers, signs in with a PIN and opens Beranda', async ({ browser }) => {
  context = await browser.newContext();
  page = await context.newPage();
  await page.goto(appUrl);
  await page.getByLabel('Nama akun').fill(lane.credentials.ownerLogin);
  await page.getByTestId('enrol.password').fill(lane.credentials.oneTimePassword);
  await page.getByRole('button', { name: 'Masuk' }).click();
  await page.getByLabel('Nama komputer').fill('Chrome di kantor');
  await page.getByRole('button', { name: /Daftarkan ke/ }).click();
  await page.getByRole('button', { name: 'Lanjut' }).click();
  await signInWithPin(page);
  await expect(page.getByText('Semua sudah disinkronkan')).toBeVisible({ timeout: 30_000 });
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

  // Once the first tab closes, the second opens the data on a reload.
  await page.close();
  await second.reload();
  await expect(second.getByText('Pilih karyawan')).toBeVisible({ timeout: 30_000 });
  await context.close();
});

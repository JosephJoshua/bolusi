// At the counter: a tap fills in the cash handed over, the receipt prints by itself once that is
// turned on, its barcode finds the sale in Riwayat penjualan, and a customer is added from
// Pelanggan. Screenshots go to e2e/artifacts/till-extras/.
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import {
  _electron as electron,
  expect,
  test,
  type ElectronApplication,
  type Page,
} from '@playwright/test';

import { expectCleanLayout } from '@bolusi/test-support/layout-audit';
import { desktopType, themeVariables } from '@bolusi/ui-web/theme';
import { shoot } from './shoot.js';
import { navButton, toBoard } from './sidebar.js';

const ARTIFACTS = path.join(import.meta.dirname, 'artifacts', 'till-extras');
const LADDER = Object.values(desktopType).map((style) => style.size);
const INSTALLED = process.env['BOLUSI_E2E_EXECUTABLE'];

let app: ElectronApplication;

test.afterEach(async () => {
  await app
    .evaluate(({ app: electronApp }) => setImmediate(() => electronApp.exit(0)))
    .catch(() => undefined);
  await app.close().catch(() => undefined);
});

async function launch(): Promise<Page> {
  const dataDir = mkdtempSync(path.join(tmpdir(), 'bolusi-e2e-'));
  const env = { ...process.env, BOLUSI_DESKTOP_DEMO: '1', BOLUSI_DESKTOP_DATA_DIR: dataDir };
  const args = ['--no-sandbox'];
  app = await electron.launch(
    INSTALLED === undefined
      ? { args: [...args, `${import.meta.dirname}/..`], env }
      : { executablePath: INSTALLED, args, env },
  );
  // Its window is up only once the app has set its own printer handlers, so they can be replaced.
  const page = await app.firstWindow();
  // A receipt printer stands in: it takes every job and keeps its name.
  await app.evaluate(({ ipcMain }) => {
    const jobs: string[] = [];
    (globalThis as { receiptJobs?: string[] }).receiptJobs = jobs;
    ipcMain.removeHandler('printers:list');
    ipcMain.handle('printers:list', () => [{ name: 'XP-Q80A', displayName: 'Xprinter XP-Q80A' }]);
    ipcMain.removeHandler('printers:receipt');
    ipcMain.handle('printers:receipt', (_event, _bytes, jobName: string) => {
      jobs.push(jobName);
      return { ok: true };
    });
  });
  await page.setViewportSize({ width: 1024, height: 520 });
  await toBoard(page);
  // An installed app keeps its screens and this PC's settings from one run to the next: each test
  // starts clean, with this one off.
  await page.evaluate(() => window.localStorage.clear());
  await page.reload();
  await toBoard(page);
  await page.evaluate(() =>
    (
      window as unknown as {
        bolusi: { printers: { setReceiptPrintsAlone(on: boolean): Promise<void> } };
      }
    ).bolusi.printers.setReceiptPrintsAlone(false),
  );
  return page;
}

const jobs = (): Promise<string[]> =>
  app.evaluate(() => (globalThis as { receiptJobs?: string[] }).receiptJobs ?? []);

async function check(page: Page, name: string): Promise<void> {
  await page.waitForTimeout(250);
  await shoot(page, { path: path.join(ARTIFACTS, `${name}.png`) });
  await expectCleanLayout(
    page,
    {
      ladder: LADDER,
      fontScale: 1,
      minTarget: 24,
      primaryFill: themeVariables()['--b-primary'] ?? '',
      skip: [],
    },
    name,
  );
}

async function fillCart(page: Page): Promise<void> {
  await page.keyboard.press('Alt+2');
  await page.getByTestId('sales.desk.sell.search').fill('tempered');
  await page.getByTestId('sales.desk.sell.row.item-36.add').click();
  await page
    .getByTestId('sales.desk.sell.cart.pay.line0.methods')
    .getByText('Tunai', { exact: true })
    .click();
}

test('a receipt prints by itself once turned on, and its barcode finds the sale', async () => {
  const page = await launch();
  await fillCart(page);
  await page
    .getByTestId('sales.desk.sell.cart.pay.line0.handed')
    .getByText('400.000', { exact: true })
    .click();
  await check(page, 'cash-handed');
  await page.keyboard.press('Control+Enter');
  await expect(page.getByTestId('sales.desk.sell.cart.done')).toBeVisible();
  await page.waitForTimeout(300);
  expect(await jobs()).toEqual([]);

  await page.getByTestId('nav.settings').click();
  await page.getByTestId('desktop.settings.nav.computer').click();
  await page.getByTestId('sales.desk.receiptPrinter').getByText('Xprinter XP-Q80A').click();
  const alone = page.getByTestId('sales.desk.receiptPrinter.alone');
  await expect(alone).toHaveAttribute('aria-checked', 'false');
  await alone.click();
  await expect(alone).toHaveAttribute('aria-checked', 'true');
  await check(page, 'prints-alone');

  await fillCart(page);
  await page.keyboard.press('Control+Enter');
  await expect(page.getByTestId('sales.desk.sell.cart.done')).toBeVisible();
  await expect.poll(jobs).toEqual([expect.stringMatching(/^Struk /)]);
  await check(page, 'printed-alone');
  const number = (await jobs())[0]!.slice('Struk '.length);

  await navButton(page, 'Riwayat penjualan').first().click();
  await expect(page.getByTestId('sales.desk.history.table')).toBeVisible();
  // As a scanner types it: every key at once, each let go before the next, as a number repeats some.
  await Promise.all(
    [...number, 'Enter'].flatMap((key) => [page.keyboard.down(key), page.keyboard.up(key)]),
  );
  await expect(page.getByTestId('sales.desk.history.sale')).toContainText(number);
  // Opening a sale is no reason to print it again.
  expect(await jobs()).toHaveLength(1);
  await check(page, 'scanned-sale');
});

test('a customer is added from Pelanggan, and their page opens', async () => {
  const page = await launch();
  await page.keyboard.press('Alt+2');
  await page.getByTestId('nav.customers').click();
  await page.getByTestId('sales.desk.customers.search').fill('Yakobus Sroyer');
  await page.getByTestId('sales.desk.customers.add').click();
  await expect(page.getByTestId('sales.desk.customers.new.name')).toHaveValue('Yakobus Sroyer');
  await page.getByTestId('sales.desk.customers.new.phone').fill('081299887766');
  await expect(page.getByTestId('sales.desk.customers.new')).toContainText('Yulianus Wenda');
  await expect(page.getByTestId('sales.desk.customers.new.submit')).toHaveText(
    'Buka Yulianus Wenda',
  );
  await expect(page.getByTestId('sales.desk.customers.new.saveNew')).toBeVisible();
  await check(page, 'new-same-number');
  await page.getByTestId('sales.desk.customers.new.phone').fill('081234567890');
  await page.getByTestId('sales.desk.customers.new.submit').click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(
    page.getByTestId('toast').filter({ visible: true, hasText: 'Pelanggan ditambahkan.' }),
  ).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Yakobus Sroyer' }).first()).toBeVisible();
  await check(page, 'new-customer');
});

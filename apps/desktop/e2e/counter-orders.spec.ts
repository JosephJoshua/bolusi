// "Kirim ke kasir" on the PC: a salesperson sends a cart, and the Kasir opens one from the list,
// takes the money, and may say who served a customer they rang up by hand. Each step is checked
// against the layout rules at the counter sizes. Screenshots go to e2e/artifacts/counter-orders/.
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

import { expectCleanLayout, settleAnimations } from '@bolusi/test-support/layout-audit';
import { desktopType, themeVariables } from '@bolusi/ui-web/theme';

import { openPlace, toBoard } from './sidebar.js';
import { shoot } from './shoot.js';
import { openReport } from './report-tab.js';

const DATA_DIR = mkdtempSync(path.join(tmpdir(), 'bolusi-e2e-'));
const ARTIFACTS = path.join(import.meta.dirname, 'artifacts', 'counter-orders');
const LADDER = Object.values(desktopType).map((style) => style.size);
const INSTALLED = process.env['BOLUSI_E2E_EXECUTABLE'];
const SELL = 'sales.desk.sell';

let app: ElectronApplication;
let page: Page;

test.afterEach(async () => {
  await app
    .evaluate(({ app: electronApp }) => setImmediate(() => electronApp.exit(0)))
    .catch(() => undefined);
  await app.close().catch(() => undefined);
});

async function check(name: string): Promise<void> {
  await page.evaluate(settleAnimations, 2000);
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

const addCharger = (): Promise<void> =>
  page
    .locator(`[data-testid^="${SELL}.row."]:not([data-testid$=".add"])`)
    .filter({ hasText: 'Charger Robot 10W' })
    .first()
    .locator('[data-testid$=".add"]')
    .click();

const signIn = async (name: string): Promise<void> => {
  await page.getByTestId('desktop.person').click();
  await page.getByRole('menuitem', { name }).click();
};

for (const [width, height] of [
  [1024, 600],
  [1366, 768],
  [1920, 1080],
] as const) {
  test(`orders go from the salesperson to the cashier at ${String(width)}×${String(height)}`, async () => {
    const size = `${String(width)}x${String(height)}`;
    const env = { ...process.env, BOLUSI_DESKTOP_DEMO: '1', BOLUSI_DESKTOP_DATA_DIR: DATA_DIR };
    const args = ['--no-sandbox'];
    app = await electron.launch(
      INSTALLED === undefined
        ? { args: [...args, `${import.meta.dirname}/..`], env }
        : { executablePath: INSTALLED, args, env },
    );
    page = await app.firstWindow();
    page.on('dialog', (dialog) => void dialog.dismiss().catch(() => undefined));
    await page.setViewportSize({ width, height });
    await toBoard(page);
    await page.evaluate(() => {
      window.localStorage.clear();
      window.localStorage.setItem('bolusi.demo.attention', '?orders=waiting');
    });
    await page.reload();
    await toBoard(page);

    // ── The Kasir opens what waits, and is paid ─────────────────────────────────────────────────
    await openPlace(page, 'Jual');
    await expect(page.getByTestId(`${SELL}.ordersOpen`)).toContainText('2');
    await check(`cashier-first-${size}`);
    await page.getByTestId(`${SELL}.ordersOpen`).click();
    const list = page.getByTestId(`${SELL}.orders`);
    await expect(list).toContainText('Dina Mambor');
    await check(`cashier-waiting-${size}`);
    await list
      .getByRole('button', { name: /Dina Mambor/ })
      .last()
      .click();
    const cart = `${SELL}.cart`;
    await expect(page.getByTestId(`${cart}.orderFrom`)).toContainText('Dina Mambor');
    await check(`cashier-order-${size}`);
    await page.getByTestId(`${cart}.pay.line0.methods.cash`).click();
    await page.getByTestId(`${cart}.save`).click();
    await expect(page.getByTestId(`${cart}.new`)).toBeVisible();
    await page.getByTestId(`${cart}.new`).click();
    await expect(page.getByTestId(`${SELL}.ordersOpen`)).toContainText('1');

    // ── Rung up by hand, it may count for whoever served ────────────────────────────────────────
    await addCharger();
    const servedBy = page.getByTestId(`${cart}.servedBy.picked`);
    await servedBy.scrollIntoViewIfNeeded();
    await check(`cashier-by-hand-${size}`);
    await servedBy.click();
    await page.getByRole('option', { name: 'Dina Mambor' }).click();
    await expect(servedBy).toContainText('Dina Mambor');
    await check(`cashier-served-by-${size}`);

    await page.getByTestId(`${cart}.clear`).click();
    await page.getByTestId(`${cart}.clearConfirm.confirm`).click();

    // ── The salesperson sends a cart, and sees it arrive ────────────────────────────────────────
    await signIn('Dina Mambor');
    await expect(page.getByTestId(`${SELL}.search`)).toBeVisible();
    await check(`sales-first-${size}`);
    await addCharger();
    await check(`sales-cart-${size}`);
    await page.getByTestId(`${cart}.save`).click();
    await expect(page.getByTestId(`${cart}.sent.state`)).toContainText('Sudah sampai ke kasir');
    await check(`sales-sent-${size}`);
    await page.getByTestId(`${cart}.sent.primary`).click();
    await page.getByTestId(`${SELL}.ordersOpen`).click();
    await check(`sales-sent-list-${size}`);
    await page.keyboard.press('Escape');

    // ── With no internet it says so, and the cashier types it in ────────────────────────────────
    await page.evaluate(() => window.localStorage.setItem('bolusi.demo.attention', '?orders=lost'));
    await page.reload();
    await toBoard(page);
    await signIn('Dina Mambor');
    await addCharger();
    await page.getByTestId(`${cart}.save`).click();
    await expect(page.getByTestId(`${cart}.sent.state`)).toContainText('Belum sampai ke kasir', {
      timeout: 10_000,
    });
    await check(`sales-not-arrived-${size}`);
    await page.getByTestId(`${cart}.sent.primary`).click();

    // ── The owner sees what was never paid, and what the cashier took off ───────────────────────
    await signIn('Andi Pratama');
    await page.getByTestId('nav.reports').click();
    await openReport(page, 'Cek karyawan');
    await page.getByTestId('desktop.reports.open.staff.u-dina.unpaidOrders').click();
    await expect(page.getByTestId('desktop.reports.records')).toContainText('Dibuka kasir');
    await check(`owner-unpaid-${size}`);
    await page.keyboard.press('Escape');
    await page.getByTestId('desktop.reports.open.staff.s1.takenOffOrders').click();
    await expect(page.getByTestId('desktop.reports.records')).toContainText('Dikirim Dina Mambor');
    await check(`owner-taken-off-${size}`);
  });
}

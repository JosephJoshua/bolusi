// Goods brought back, on every PC screen after: the opened sale says what is left of it, the day's
// takings lose it, and the buyer's page says the total, what came back and what it is now. Each step is checked
// against the layout rules at the counter sizes. Screenshots go to e2e/artifacts/sale-returned/.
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

import { navButton, openPlace, toBoard } from './sidebar.js';
import { shoot } from './shoot.js';
import { openReport } from './report-tab.js';

const DATA_DIR = mkdtempSync(path.join(tmpdir(), 'bolusi-e2e-'));
const ARTIFACTS = path.join(import.meta.dirname, 'artifacts', 'sale-returned');
const LADDER = Object.values(desktopType).map((style) => style.size);
const INSTALLED = process.env['BOLUSI_E2E_EXECUTABLE'];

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

for (const [width, height] of [
  [1024, 520],
  [1366, 768],
] as const) {
  test(`a return shows on its sale, its day and its buyer at ${String(width)}×${String(height)}`, async () => {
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
    await page.evaluate(() => window.localStorage.clear());
    await page.reload();
    await toBoard(page);
    const size = `${String(width)}x${String(height)}`;
    await page.getByTestId('desktop.person').click();
    await page.getByRole('menuitem', { name: 'Andi Pratama' }).click();

    // ── A charger sold for cash to a named buyer, and brought back ──────────────────────────────
    await openPlace(page, 'Jual');
    const cart = 'sales.desk.sell.cart';
    const sell = 'sales.desk.sell';
    await page
      .locator(`[data-testid^="${sell}.row."]:not([data-testid$=".add"])`)
      .filter({ hasText: 'Charger Robot 10W' })
      .first()
      .locator('[data-testid$=".add"]')
      .click();
    await page.getByTestId(`${cart}.customer`).click();
    await page.getByTestId(`${sell}.customers.search`).fill('agustina');
    await page
      .getByTestId(`${sell}.customers`)
      .getByRole('button', { name: /Agustina/ })
      .first()
      .click();
    await page.getByTestId(`${cart}.pay.line0.methods.cash`).click();
    await page.getByTestId(`${cart}.save`).click();
    await page.getByTestId(`${cart}.new`).click();
    await navButton(page, 'Riwayat penjualan').first().click();
    const history = 'sales.desk.history';
    await page.getByTestId(`${history}.table`).getByRole('row').nth(1).click();
    await page.getByTestId(`${history}.sale.more`).click();
    await page.getByRole('menuitem', { name: 'Retur barang' }).click();
    const back = `${history}.sale.return`;
    await page
      .locator(`[data-testid^="${back}.line."][data-testid$=".qty.increase"]`)
      .first()
      .click();
    await page.getByTestId(`${back}.reason`).fill('Salah tipe HP');
    await page.getByTestId(`${back}.primary`).click();
    await page.getByTestId(`${back}.confirm.confirm`).click();
    await expect(page.getByTestId(`${history}.sale.afterReturns`)).toContainText('Total sekarang');
    await check(`sale-${size}`);
    await page.getByTestId(`${history}.sale.close`).click();
    await expect(page.getByTestId(`${history}.summary`)).toContainText('Setelah retur');
    await check(`day-${size}`);

    // ── Their page counts it at what they kept ─────────────────────────────────────────────────
    await page.getByTestId('nav.customers').click();
    await page.getByTestId('sales.desk.customers.search').fill('agustina');
    await page.getByTestId('sales.desk.customers.table').getByRole('row').nth(1).click();
    const bought = page.getByTestId('sales.desk.customers.pane.sales');
    await expect(bought).toContainText('Retur Rp');
    await bought.scrollIntoViewIfNeeded();
    await check(`customer-${size}`);

    // ── Cek karyawan counts returns, and each figure opens its records ─────────────────────────
    await openPlace(page, 'Beranda');
    await page.getByTestId('nav.reports').click();
    await openReport(page, 'Cek karyawan');
    await page.getByTestId('desktop.reports.table.staff').waitFor();
    await check(`staff-${size}`);
    await page.getByTestId('desktop.reports.open.staff.s1.salesReturned').click();
    await expect(page.getByTestId('desktop.reports.records')).toContainText('J-4410');
    await check(`staff-returns-${size}`);
  });
}

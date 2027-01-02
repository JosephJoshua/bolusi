// "Tukar barang" on the PC: a sold piece comes back from Riwayat penjualan and its value pays for
// another at Jual, only the difference taken. Each step is checked against the layout rules at the
// counter sizes. Screenshots go to e2e/artifacts/exchange/.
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
import { openSellWay } from './sell-way.js';
import { shoot } from './shoot.js';

const DATA_DIR = mkdtempSync(path.join(tmpdir(), 'bolusi-e2e-'));
const ARTIFACTS = path.join(import.meta.dirname, 'artifacts', 'exchange');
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
  test(`goods brought back pay for others at Jual at ${String(width)}×${String(height)}`, async () => {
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
    const add = async (text: string): Promise<void> => {
      await page
        .locator('[data-testid^="sales.desk.sell.row."]:not([data-testid$=".add"])')
        .filter({ hasText: text })
        .first()
        .locator('[data-testid$=".add"]')
        .click();
    };
    const cart = 'sales.desk.sell.cart';
    const sale = 'sales.desk.history.sale';

    // ── A charger sold for cash ────────────────────────────────────────────────────────────────
    await openPlace(page, 'Jual');
    await add('Charger Robot 10W');
    await page.getByTestId(`${cart}.pay.line0.methods.cash`).click();
    await page.getByTestId(`${cart}.save`).click();
    await page.getByTestId(`${cart}.new`).click();

    // ── Brought back: the pieces and why, then Jual opens for what replaces them ────────────────
    await navButton(page, 'Riwayat penjualan').first().click();
    await page.getByTestId('sales.desk.history.table').getByRole('row').nth(1).click();
    await page.getByTestId(`${sale}.more`).click();
    await check(`menu-${size}`);
    await page.getByRole('menuitem', { name: 'Tukar barang' }).click();
    await expect(page.getByTestId(`${sale}.exchange.primary`)).toBeDisabled();
    await page
      .locator(`[data-testid^="${sale}.exchange.line."][data-testid$=".qty.increase"]`)
      .first()
      .click();
    await page.getByTestId(`${sale}.exchange.reason`).fill('Salah tipe HP');
    await check(`form-${size}`);
    await page.getByTestId(`${sale}.exchange.primary`).click();
    await expect(page.getByTestId(`${cart}.exchange`)).toContainText('Tukar dari');
    await check(`pick-${size}`);

    // ── Only the difference is paid ────────────────────────────────────────────────────────────
    await expect(page.getByTestId(`${cart}.due`)).toHaveCount(0);
    await add('Baterai Xiaomi Redmi 9');
    await expect(page.getByTestId(`${cart}.exchangePays`)).toContainText('350.000');
    await page.getByTestId(`${cart}.pay.line0.methods.cash`).click();
    await expect(page.getByTestId(`${cart}.exchangeDue`)).toContainText('30.000');
    await check(`cart-${size}`);
    await page.getByTestId(`${cart}.save`).click();
    await expect(page.getByTestId(`${cart}.exchange`)).toContainText('Dibayar Rp');
    await check(`done-${size}`);
    await page.getByTestId(`${cart}.new`).click();

    // ── Each sale names the other and opens it ─────────────────────────────────────────────────
    await navButton(page, 'Riwayat penjualan').first().click();
    await page
      .getByTestId('sales.desk.history.table')
      .getByRole('row')
      .filter({ hasText: 'Baterai Xiaomi' })
      .click();
    await expect(page.getByTestId(`${sale}.exchangedFrom`)).toContainText('J-');
    await check(`new-sale-${size}`);
    await page.getByTestId(`${sale}.exchangedFrom`).click();
    await expect(page.getByTestId(`${sale}.returns`)).toContainText('Ditukar');
    await page.getByTestId(`${sale}.exchangeTo`).scrollIntoViewIfNeeded();
    await check(`old-sale-${size}`);

    // ── A paket's piece swapped for another colour keeps the paket's saving ───────────────────
    await navButton(page, 'Jual').first().click();
    await openSellWay(page, 'Paket');
    await page.getByTestId('sales.desk.sell.pakets.paket-hp-baru').click();
    await page.getByTestId(`${cart}.pay.line0.methods.cash`).click();
    await page.getByTestId(`${cart}.save`).click();
    await page.getByTestId(`${cart}.new`).click();
    await navButton(page, 'Riwayat penjualan').first().click();
    await page.getByTestId('sales.desk.history.table').getByRole('row').nth(1).click();
    await page.getByTestId(`${sale}.more`).click();
    await page.getByRole('menuitem', { name: 'Tukar barang' }).click();
    // The paket's second item, the softcase.
    await page
      .locator(`[data-testid^="${sale}.exchange.line."][data-testid$=".qty.increase"]`)
      .nth(1)
      .click();
    await page.getByTestId(`${sale}.exchange.reason`).fill('Ganti warna');
    await expect(page.getByTestId(`${sale}.exchange.paketBroken`)).toContainText('kecuali ditukar');
    await check(`paket-form-${size}`);
    await page.getByTestId(`${sale}.exchange.primary`).click();
    await page.getByTestId('sales.desk.sell.search').fill('softcase iphone 13 biru');
    await page.getByTestId('sales.desk.sell.table').getByRole('button', { name: /Biru/ }).click();
    await expect(page.getByTestId(`${cart}.pay.line0.methods.cash`)).toHaveCount(0);
    await check(`paket-cart-${size}`);
    await page.getByTestId(`${cart}.save`).click();
    await expect(page.getByTestId(`${cart}.exchange`)).toBeVisible();
  });
}

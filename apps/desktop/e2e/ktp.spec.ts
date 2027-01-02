// "Foto KTP" on the PC: kept from a customer's pane by an owner and opened again, from a Titipan being
// taken, and from a bon in Jual, whose cart stays. Each step is checked against the layout rules at
// the counter sizes. Screenshots go to e2e/artifacts/ktp/.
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

const DATA_DIR = mkdtempSync(path.join(tmpdir(), 'bolusi-e2e-'));
const ARTIFACTS = path.join(import.meta.dirname, 'artifacts', 'ktp');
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

async function shootKtp(): Promise<void> {
  const camera = page.getByTestId('desktop.camera');
  await camera.getByTestId('desktop.camera.shoot').click();
  await camera.getByTestId('desktop.camera.use').click();
}

for (const [width, height] of [
  [1024, 520],
  [1366, 768],
] as const) {
  test(`a KTP is read, checked, kept and opened by an owner at ${String(width)}×${String(height)}`, async () => {
    const env = { ...process.env, BOLUSI_DESKTOP_DEMO: '1', BOLUSI_DESKTOP_DATA_DIR: DATA_DIR };
    const args = ['--no-sandbox', '--use-fake-device-for-media-stream'];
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

    // ── The counter: a bon in Jual, and the cart is still there after it ───────────────────────
    await openPlace(page, 'Jual');
    const glass = page
      .locator('[data-testid^="sales.desk.sell.row."][data-testid$=".add"]')
      .first();
    await page.getByTestId('sales.desk.sell.search').fill('tempered a14');
    await glass.click();
    await glass.click();
    await page.getByTestId('sales.desk.sell.cart.customer').click();
    await page
      .getByTestId('sales.desk.sell.customers')
      .getByText('Reseller', { exact: true })
      .first()
      .click();
    await expect(page.getByTestId('sales.desk.sell.cart.bon.ktp')).toHaveCount(0);
    await page.getByTestId('sales.desk.sell.cart.bon.toggle').click();
    await page.getByTestId('sales.desk.sell.cart.bon.amount').fill('20000');
    await page.getByTestId('sales.desk.sell.cart.bon.ktp').scrollIntoViewIfNeeded();
    await check(`bon-${size}`);
    await page.getByTestId('sales.desk.sell.cart.bon.ktp').click();
    await shootKtp();
    await expect(page.getByTestId('sales.desk.ktp.note')).toContainText('berbeda');
    await check(`bon-read-${size}`);
    await page.getByTestId('sales.desk.ktp.submit').click();
    await expect(page.getByTestId('sales.desk.ktp')).toHaveCount(0);
    await expect(page.getByTestId('sales.desk.sell.cart.bon.ktp.state')).toContainText('Tersimpan');
    await expect(page.getByTestId('sales.desk.sell.cart.bon.amount')).toHaveValue('20.000');
    await check(`bon-kept-${size}`);

    // ── An owner, from the customer's pane ─────────────────────────────────────────────────────
    await page.getByTestId('desktop.person').click();
    await page.getByRole('menuitem', { name: 'Andi Pratama' }).click();
    await openPlace(page, 'Jual');
    await page.getByTestId('nav.customers').click();
    await page.getByTestId('sales.desk.customers.search').fill('yohanis');
    await page.getByTestId('sales.desk.customers.table').getByRole('row').nth(1).click();
    const fact = page.getByTestId('sales.desk.customers.pane.ktp');
    await expect(fact).toContainText('Belum ada');
    await fact.scrollIntoViewIfNeeded();
    await check(`pane-none-${size}`);
    await page.getByTestId('sales.desk.customers.pane.ktp.read').click();
    await shootKtp();
    await expect(page.getByTestId('sales.desk.ktp.nik')).toHaveValue('9271 0112 0390 0001');
    await check(`read-${size}`);
    // A number no KTP carries is said under it.
    await page.getByTestId('sales.desk.ktp.nik').fill('9271013203900001');
    await expect(page.getByTestId('sales.desk.ktp.submit')).toBeDisabled();
    await check(`wrong-nik-${size}`);
    await page.getByTestId('sales.desk.ktp.nik').fill('9271011203900001');
    await page.getByTestId('sales.desk.ktp.submit').click();
    await expect(fact).toContainText('Tersimpan');
    await fact.scrollIntoViewIfNeeded();
    await check(`pane-kept-${size}`);
    await page.getByTestId('sales.desk.customers.pane.ktp.see').click();
    await expect(page.getByTestId('sales.desk.ktp.view')).toContainText('9271 0112 0390 0001');
    await expect(page.getByTestId('sales.desk.ktp.view.replace')).toBeVisible();
    await check(`view-${size}`);
    await page.keyboard.press('Escape');

    // ── During a Titipan: the amount typed is still there after it ─────────────────────────────
    await page.getByTestId('sales.desk.customers.pane.deposit.take').click();
    await page.getByTestId('sales.desk.deposit.pay.line0.methods.cash').click();
    await page.getByTestId('sales.desk.deposit.pay.line0.amount').fill('200000');
    await page.getByTestId('sales.desk.deposit.ktp').scrollIntoViewIfNeeded();
    await check(`deposit-${size}`);
    await page.getByTestId('sales.desk.deposit.ktp').click();
    await shootKtp();
    await page.getByTestId('sales.desk.ktp.submit').click();
    await expect(page.getByTestId('sales.desk.deposit.pay.line0.amount')).toHaveValue('200.000');
  });
}

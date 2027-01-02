// A store with several bank accounts on the PC: the counter picks QRIS, then which code; the owner
// keeps each code and card machine under its bank account, checks one account at a time and reads one
// balance for each. Screenshots go to e2e/artifacts/bank-accounts/.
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

const DATA_DIR = mkdtempSync(path.join(tmpdir(), 'bolusi-e2e-'));
const ARTIFACTS = path.join(import.meta.dirname, 'artifacts', 'bank-accounts');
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

for (const [width, height] of [
  [1024, 520],
  [1366, 768],
] as const) {
  test(`several bank accounts at ${String(width)}×${String(height)}`, async () => {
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
      window.localStorage.setItem('bolusi.demo.attention', 'manybanks=1');
    });
    await page.reload();
    await toBoard(page);
    const size = `${String(width)}x${String(height)}`;
    await page.keyboard.press('Alt+2');
    await page.getByTestId('sales.desk.sell.search').fill('tempered');
    await page.getByTestId('sales.desk.sell.row.item-36.add').click();
    const pay = 'sales.desk.sell.cart.pay.line0';
    // Never the name of a bank until one has to be told from another.
    await expect(page.getByTestId(`${pay}.methods`)).not.toContainText('BNI');
    await page.getByTestId(`${pay}.methods`).getByText('QRIS', { exact: true }).click();
    await page.getByTestId(`${pay}.which`).scrollIntoViewIfNeeded();
    await check(`counter-which-${size}`);
    await page.getByTestId(`${pay}.which`).getByText('QRIS BNI').click();
    await check(`counter-picked-${size}`);
    await page.keyboard.press('Control+Enter');
    await expect(page.getByTestId('sales.desk.sell.cart.done')).toBeVisible();

    await page.getByTestId('desktop.person').click();
    await page.getByRole('menuitem', { name: 'Andi Pratama' }).click();
    // An owner lands on Beranda.
    await expect(page.getByTestId('desktop.person')).toContainText('Andi');
    await navButton(page, 'Pengaturan').first().click();
    await page.getByRole('button', { name: 'Metode pembayaran' }).click();
    const unknown = page.getByTestId('money.desk.methods.bank.none');
    await expect(unknown).toContainText('QRIS Mandiri');
    await check(`setup-${size}`);
    await unknown.getByText('EDC BNI').click();
    await page.getByTestId('money.desk.methodForm.paidInto').getByText('Bank BNI').click();
    await check(`machine-${size}`);
    await page.getByTestId('money.desk.methodForm.submit').click();
    const bni = page.getByTestId('money.desk.methods.bank.01920000-0000-7000-8000-00000000a012');
    await expect(bni).toContainText('EDC BNI');
    await bni.scrollIntoViewIfNeeded();
    await check(`setup-saved-${size}`);
    await page.getByTestId('money.desk.methods.addBank').click();
    await check(`bank-new-${size}`);
    await page.keyboard.press('Escape');

    await navButton(page, 'Kas').first().click();
    await page.getByTestId('money.desk.kas.tabs.checks').click();
    await check(`checks-${size}`);
    await page.getByTestId('money.desk.checks.bank').getByText('Transfer BRI').click();
    await check(`checks-one-${size}`);
    await page.getByTestId('money.desk.checks.file').click();
    await expect(page.getByTestId('money.desk.statement.includes')).toHaveText('Termasuk QRIS BRI');
    await check(`statement-pick-${size}`);
    await page.getByTestId('money.desk.statement.submit').click();
    await expect(page.getByTestId('money.desk.statement.heading')).toBeVisible();
    await check(`statement-${size}`);
    await page.keyboard.press('Escape');
    await page.getByTestId('money.desk.kas.tabs.positions').click();
    await expect(page.getByTestId('money.desk.positions.banks')).toContainText('Termasuk QRIS BRI');
    await check(`balances-${size}`);

    // ── A code for nearly every bank ─────────────────────────────────────────────────────────
    await page.evaluate(() => {
      window.localStorage.clear();
      window.localStorage.setItem('bolusi.demo.attention', 'manybanks=long');
    });
    await page.reload();
    await toBoard(page);
    await page.keyboard.press('Alt+2');
    await page.getByTestId('sales.desk.sell.search').fill('tempered');
    await page.getByTestId('sales.desk.sell.row.item-36.add').click();
    await page.getByTestId(`${pay}.methods`).getByText('QRIS', { exact: true }).click();
    await page.getByTestId(`${pay}.which`).scrollIntoViewIfNeeded();
    await check(`long-which-${size}`);
    await page.getByTestId(`${pay}.which.search`).fill('papua');
    await page.getByTestId(`${pay}.which`).getByText('QRIS Bank Papua').click();
    await expect(page.getByTestId(`${pay}.which.picked`)).toContainText('QRIS Bank Papua');
    await check(`long-picked-${size}`);
    await page.getByTestId(`${pay}.methods`).getByText('Tunai', { exact: true }).click();
    await expect(page.getByTestId(`${pay}.tendered`)).toBeInViewport();
    await check(`long-cash-${size}`);
  });
}

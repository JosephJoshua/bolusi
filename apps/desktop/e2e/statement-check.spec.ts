// Cek catatan bank with a downloaded statement on the PC: an owner picks the file, reads what it proves
// and what it does not, and ticks the proved payments off. Screenshots go to
// e2e/artifacts/statement-check/.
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
const ARTIFACTS = path.join(import.meta.dirname, 'artifacts', 'statement-check');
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
  test(`an owner ticks payments off with a statement file at ${String(width)}×${String(height)}`, async () => {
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
    // An owner lands on Beranda.
    await expect(page.getByTestId('desktop.person')).toContainText('Andi');

    await navButton(page, 'Kas').first().click();

    await navButton(page, 'Kas').first().click();
    await page.getByTestId('money.desk.kas.tabs.checks').click();
    await page.getByTestId('money.desk.checks.file').click();
    const dialog = page.getByTestId('money.desk.statement');
    await expect(dialog).toContainText('Transfer BRI');
    await check(`pick-${size}`);
    await page.getByTestId('money.desk.statement.submit').click();
    await expect(page.getByTestId('money.desk.statement.heading')).toHaveText(
      '2 dari 7 transaksi cocok',
    );
    await expect(page.getByTestId('money.desk.statement.absent')).toContainText('220.000');
    await check(`result-${size}`);
    await page.getByTestId('money.desk.statement.found.show').click();
    await expect(page.getByTestId('money.desk.statement.found')).toContainText('480.000');
    await check(`result-listed-${size}`);
    const verdict = page.getByTestId('money.desk.statement.balance.verdict');
    await expect(verdict).toContainText('Uang di bank kurang');
    await verdict.scrollIntoViewIfNeeded();
    await check(`balance-${size}`);
    const unknown = page.getByTestId('money.desk.statement.unknown');
    await unknown.getByRole('button', { name: /BIAYA ADM/ }).click();
    await check(`line-${size}`);
    await page.getByTestId('money.desk.statement.line.kind.expense').click();
    await page.getByTestId('money.desk.statement.line.category.bank').click();
    // Rent paid through the bank for a year counts month by month.
    await page.getByTestId('money.desk.statement.line.months.12').click();
    await expect(page.getByTestId('money.desk.statement.line.monthsNote')).toContainText('1.250');
    await check(`line-filled-${size}`);
    await page.getByTestId('money.desk.statement.line.months.1').click();
    await page.getByTestId('money.desk.statement.line.submit').click();
    await expect(page.getByText(/Biaya toko Rp\s?15\.000 dicatat\./)).toBeVisible();
    await expect(unknown).not.toContainText('BIAYA ADM');
    await unknown.scrollIntoViewIfNeeded();
    await check(`line-recorded-${size}`);
    await page.getByTestId('money.desk.statement.submit').click();
    await expect(dialog).toHaveCount(0);
    await expect(page.getByText('2 transaksi ditandai cocok.')).toBeVisible();
    await check(`done-${size}`);
    await page.getByTestId('money.desk.kas.tabs.positions').click();
    await expect(page.getByTestId('money.desk.positions.banks')).toContainText('Transfer BRI');
    await check(`positions-${size}`);
  });
}

for (const [width, height] of [
  [1024, 520],
  [1366, 768],
] as const) {
  test(`a bank account another store uses too at ${String(width)}×${String(height)}`, async () => {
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
      window.localStorage.setItem('bolusi.demo.attention', 'sharedbank=1');
    });
    await page.reload();
    await toBoard(page);
    const size = `${String(width)}x${String(height)}`;
    await page.getByTestId('desktop.person').click();
    await page.getByRole('menuitem', { name: 'Andi Pratama' }).click();
    // An owner lands on Beranda.
    await expect(page.getByTestId('desktop.person')).toContainText('Andi');

    await navButton(page, 'Kas').first().click();

    await navButton(page, 'Kas').first().click();
    await page.getByTestId('money.desk.kas.tabs.checks').click();
    await page.getByTestId('money.desk.checks.file').click();
    const dialog = page.getByTestId('money.desk.statement');
    await expect(page.getByTestId('money.desk.statement.shared')).toBeVisible();
    await check(`shared-pick-${size}`);
    await page.getByTestId('money.desk.statement.submit').click();
    await expect(dialog).toContainText('karena Bolusi Jayapura terakhir tersambung');
    await expect(dialog).toContainText('Ini hasil untuk toko ini saja');
    await check(`shared-result-${size}`);
  });
}

// "Pindah dari rekening" on the PC: an owner takes money out of a bank account into the drawer, with
// what the bank took for it, and reads it in Kas. Checked against the layout rules at the counter
// sizes. Screenshots go to e2e/artifacts/bank-moves/.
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
const ARTIFACTS = path.join(import.meta.dirname, 'artifacts', 'bank-moves');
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
  test(`an owner moves money out of a bank account at ${String(width)}×${String(height)}`, async () => {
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
    await page.getByTestId('money.desk.kas.move').click();
    // A year of rent paid from the bank is a cost of each month.
    await page.getByTestId('money.desk.move.kind.expense').click();
    await page.getByTestId('money.desk.move.amount').fill('1200000');
    await page.getByTestId('money.desk.move.through').getByText('Transfer BRI').click();
    await page.getByTestId('money.desk.move.months.12').click();
    await expect(page.getByTestId('money.desk.move.monthsNote')).toContainText('per bulan');
    await page.getByTestId('money.desk.move.monthsNote').scrollIntoViewIfNeeded();
    await check(`cost-months-${size}`);
    await page.getByTestId('money.desk.move.kind').getByText('Pindah dari rekening').click();
    await page.getByTestId('money.desk.move.amount').fill('500000');
    await check(`form-to-pick-${size}`);
    await page.getByTestId('money.desk.move.bankFrom').getByText('Transfer BRI').click();
    await page.getByTestId('money.desk.move.bankFee').fill('7.5');
    await expect(page.getByText('Jumlah belum jelas.', { exact: false })).toBeVisible();
    await expect(page.getByTestId('money.desk.move.submit')).toBeDisabled();
    await page.getByText('Jumlah belum jelas.', { exact: false }).scrollIntoViewIfNeeded();
    await check(`form-unclear-fee-${size}`);
    await page.getByTestId('money.desk.move.bankFee').fill('7500');
    await page.getByTestId('money.desk.move.bankFee').scrollIntoViewIfNeeded();
    await check(`form-filled-${size}`);
    await page.getByTestId('money.desk.move.submit').click();
    await expect(page.getByTestId('money.desk.move')).toHaveCount(0);
    await expect(page.getByText('Pindah dari rekening').first()).toBeVisible();
    await check(`kas-after-${size}`);
    await page.getByRole('tab', { name: 'Riwayat' }).click();
    await expect(page.getByText('Biaya bank').first()).toBeVisible();
    await check(`history-${size}`);
    await page.getByText('Transfer BRI ke Laci utama').first().dblclick();
    await expect(page.getByText('juga dibatalkan')).toBeVisible();
    await check(`cancel-${size}`);
  });
}

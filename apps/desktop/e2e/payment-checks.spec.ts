// Cek catatan bank by hand on the PC: a day of the store's own QRIS is one line, opened to flag the
// payment that never came; a payment that never came is cancelled from its own line. Screenshots go
// to e2e/artifacts/payment-checks/.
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
const ARTIFACTS = path.join(import.meta.dirname, 'artifacts', 'payment-checks');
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
  test(`an owner checks a day of QRIS and cancels a missing payment at ${String(width)}×${String(height)}`, async () => {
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
    await page.getByTestId('money.desk.kas.tabs.checks').click();
    const lines = page.locator('[data-testid^="money.desk.checks.view.open:"]');
    const table = page.getByTestId('money.desk.checks.table');
    await expect(table).toContainText('3 pembayaran');
    const row = page.getByRole('row').filter({ hasText: '3 pembayaran' });
    await expect(row).toContainText('550.000');
    await row.scrollIntoViewIfNeeded();
    await check(`list-${size}`);
    await row.locator(lines).click();
    const dialog = page.getByTestId('money.desk.checks.card');
    await expect(dialog.getByTestId('money.desk.checks.card.net')).toBeVisible();
    await check(`qris-day-${size}`);
    await dialog
      .getByRole('listitem')
      .filter({ hasText: '125.000' })
      .getByRole('button', { name: /Tidak ada/ })
      .click();
    await expect(dialog.getByTestId('money.desk.checks.card.bookTotal')).toContainText('425.000');
    await check(`qris-flagged-${size}`);

    // One tick answers for the rest of the day.
    await dialog.getByTestId('money.desk.checks.card.matched').click();
    const rest = page.getByRole('row').filter({ hasText: '2 pembayaran' });
    await expect(rest).toContainText('Cocok');
    await expect(rest.getByRole('button', { name: /^Cocok/ })).toHaveCount(0);

    // The payment that never came is cancelled where it is flagged.
    const missing = page.getByRole('row').filter({ hasText: '125.000' });
    await expect(missing).toContainText('Tidak ada di catatan bank');
    await missing.scrollIntoViewIfNeeded();
    await check(`missing-${size}`);
    await missing.getByRole('button', { name: /^Batalkan pembayaran/ }).click();
    await page.getByTestId('money.desk.void.reason').fill('Tidak ada di mutasi');
    await check(`cancel-${size}`);
    await page.getByTestId('money.desk.void.submit').click();
    await expect(missing).toHaveCount(0);
  });
}

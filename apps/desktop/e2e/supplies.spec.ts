// Glue and tools for repair work on the PC: an owner takes some from the item's pane and puts back
// what was not used, records cash a technician took to buy some, and reads the list in Laporan.
// Screenshots go to e2e/artifacts/supplies/.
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
import { navButton, openFoundItem, openPlace, toBoard } from './sidebar.js';

const DATA_DIR = mkdtempSync(path.join(tmpdir(), 'bolusi-e2e-'));
const ARTIFACTS = path.join(import.meta.dirname, 'artifacts', 'supplies');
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
  test(`glue for repair work at ${String(width)}×${String(height)}`, async () => {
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

    await page.getByTestId('nav.parts').first().click();
    await openFoundItem(page, '9D', /Tempered glass 9D/);
    await page.getByTestId('inventory.desk.part.more').click();
    await expect(page.getByTestId('inventory.desk.part.work')).toBeVisible();
    await check(`item-${size}`);
    await page.getByTestId('inventory.desk.part.work').click();
    await expect(page.getByTestId('inventory.desk.work')).toBeVisible();
    await check(`take-${size}`);
    await page.getByTestId('inventory.desk.work.submit').click();
    await expect(page.getByTestId('inventory.desk.work')).toHaveCount(0);
    const taken = page.getByText('Diambil untuk kerja').first();
    await taken.scrollIntoViewIfNeeded();
    await check(`taken-${size}`);
    await taken.click();
    await expect(page.getByTestId('inventory.desk.work')).toBeVisible();
    await check(`put-back-${size}`);
    await page.getByTestId('inventory.desk.work.submit').click();
    await expect(page.getByText('Dikembalikan, tidak jadi digunakan').first()).toBeVisible();

    await navButton(page, 'Kas').first().click();
    await page.getByTestId('money.desk.kas.move').click();
    await page.getByTestId('money.desk.move.kind.expense').click();
    await page.getByTestId('money.desk.move.amount').fill('35000');
    await page.getByTestId('money.desk.move.reason').fill('Lem UV dan pinset');
    await page.getByTestId('money.desk.move.category').getByText('Lem & alat servis').click();
    await page.getByTestId('money.desk.move.takenBy').scrollIntoViewIfNeeded();
    await check(`cash-${size}`);
    await page.getByRole('button', { name: 'Kembali', exact: true }).click();
    await page.getByRole('button', { name: 'Keluar', exact: true }).click();
    await expect(page.getByTestId('money.desk.move')).toBeHidden();

    await openPlace(page, 'Beranda');
    await page.getByTestId('nav.reports').click();
    await page.getByRole('tab', { name: 'Servisan' }).click();
    const table = page.getByTestId('desktop.reports.table.repairSupplies');
    await table.scrollIntoViewIfNeeded();
    await expect(table).toContainText('Dari stok');
    await check(`report-${size}`);
  });
}

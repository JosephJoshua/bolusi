// The accountant on the PC: Laporan's bookkeeping is all their app holds, nothing opens behind a
// figure, and Pajak is read only. Checked against the layout rules at the counter sizes. Screenshots
// go to e2e/artifacts/accountant/.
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
import { NOON_DEMO } from './noon.js';
import { shoot } from './shoot.js';
import { toBoard } from './sidebar.js';

const DATA_DIR = mkdtempSync(path.join(tmpdir(), 'bolusi-e2e-'));
const ARTIFACTS = path.join(import.meta.dirname, 'artifacts', 'accountant');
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
  test(`an accountant reads the books and changes nothing at ${String(width)}×${String(height)}`, async () => {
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
    await page.clock.install({ time: NOON_DEMO });
    await page.reload();
    await toBoard(page);
    const size = `${String(width)}x${String(height)}`;
    await page.getByTestId('desktop.person').click();
    await page.getByRole('menuitem', { name: 'Rut Mandacan' }).click();
    await expect(page.getByTestId('desktop.person')).toContainText('Rut');
    // Laporan is where an accountant lands, and all there is.
    await expect(page.getByRole('tab', { name: 'Untung rugi' })).toBeVisible();
    await expect(page.getByTestId('nav.reports')).toBeVisible();
    for (const hidden of ['overview', 'kas', 'board', 'sale', 'attention']) {
      await expect(page.getByTestId(`nav.${hidden}`)).toHaveCount(0);
    }
    const profit = page.getByTestId('desktop.reports.table.profit');
    await expect(profit).toBeVisible();
    await expect(profit.locator('tbody button')).toHaveCount(0);
    await check(`profit-${size}`);

    // Pay comes as one total of the month, so no days are offered.
    await expect(page.getByText('7 hari terakhir')).toHaveCount(0);

    for (const [name, tab] of [
      ['balance', 'Harta & utang'],
      ['accountant', 'Untuk akuntan'],
      ['tax', 'Pajak'],
    ] as const) {
      await page.getByRole('tab', { name: tab }).click();
      await page.waitForTimeout(500);
      await check(`${name}-${size}`);
    }
    await expect(page.getByTestId('money.desk.taxPayments')).toBeVisible();
    await expect(page.locator('[data-testid$=".pay"]')).toHaveCount(0);
  });
}

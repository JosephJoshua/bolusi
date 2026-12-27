// The pages printed from Riwayat kas (a counted day) and from a customer's page (their bill) on the
// PC. Checked against the layout rules at the counter sizes. Screenshots go to
// e2e/artifacts/page-prints/.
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
const ARTIFACTS = path.join(import.meta.dirname, 'artifacts', 'page-prints');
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
  test(`a counted day and a customer with several bon can be printed at ${String(width)}×${String(height)}`, async () => {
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
    const nav = async (name: string): Promise<void> => {
      await navButton(page, name).first().click();
    };

    // A second bon for a reseller who owes one from before.
    await nav('Jual');
    await page.getByTestId('sales.desk.sell.table').waitFor();
    await page.getByTestId('sales.desk.sell.search').fill('tempered a14');
    const glass = page.getByTestId('sales.desk.sell.table').getByRole('row').nth(1);
    await expect(glass).toContainText('Tempered glass');
    await glass.click();
    await page.getByTestId('sales.desk.sell.cart.customer').click();
    await page.getByTestId('sales.desk.sell.customers.search').fill('agustina');
    await page
      .getByTestId('sales.desk.sell.customers')
      .getByText('Agustina Rumbiak')
      .first()
      .click();
    await page.getByTestId('sales.desk.sell.cart.bon.toggle').click();
    await page.getByTestId('sales.desk.sell.cart.save').click();
    await page.getByTestId('sales.desk.sell.cart.new').click();

    await nav('Pelanggan');
    await page.getByTestId('sales.desk.customers.search').fill('agustina');
    await page.getByTestId('sales.desk.customers.table').getByRole('row').nth(1).click();
    await expect(page.getByTestId('sales.desk.customers.pane.printBill')).toBeVisible();
    await check(`customer-${size}`);

    await nav('Kas');
    await page.getByTestId('money.desk.kas.tabs.history').click();
    await expect(page.getByTestId('money.desk.history')).toBeVisible();
    await expect(page.getByTestId('money.desk.history.table.print')).toHaveCount(0);
    await page.getByTestId('money.desk.kas.tabs.today').click();
    await page.getByTestId('money.desk.kas.count').click();
    await page.getByTestId('money.desk.count.counted').fill('2000');
    await page.getByRole('button', { name: 'Cek hitungan', exact: true }).click();
    await page.getByTestId('money.desk.count.note').fill('Uang kecil di laci belakang');
    await page.getByTestId('money.desk.count.submit').click();
    await expect(page.getByTestId('money.desk.count')).toHaveCount(0);
    await page.getByTestId('money.desk.kas.tabs.history').click();
    await expect(page.getByTestId('money.desk.history.table.print')).toBeVisible();
    await check(`history-${size}`);
  });
}

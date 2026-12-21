// "Link pesanan" on the PC: a reseller's order from their link is counted on Pesanan in the
// sidebar, marked in the table and opened with its delivery; the reseller's page in Pelanggan
// shows the link, replaced after a confirm, turned off and made again. Each step is checked
// against the layout rules at the counter sizes. Screenshots go to e2e/artifacts/order-link/.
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
import { openPlace } from './sidebar.js';

const DATA_DIR = mkdtempSync(path.join(tmpdir(), 'bolusi-e2e-'));
const ARTIFACTS = path.join(import.meta.dirname, 'artifacts', 'order-link');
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
  test(`a link order waits in Pesanan and the link is managed from Pelanggan at ${String(width)}×${String(height)}`, async () => {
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
    await page.getByTestId('repair.desk.board').waitFor();
    await page.evaluate(() => window.localStorage.clear());
    await page.reload();
    await page.getByTestId('repair.desk.board').waitFor();
    const size = `${String(width)}x${String(height)}`;
    const nav = (name: string) =>
      page.getByRole('navigation').getByRole('button', { name, exact: true }).first().click();

    await nav('Jual');
    // A number beside Pesanan, or a dot on its icon when the sidebar is folded.
    await expect(page.getByTestId('nav.quotes.count')).toBeVisible();
    await page.getByTestId('nav.quotes').first().click();
    const table = page.getByTestId('sales.desk.quotes.table');
    const row = table.getByRole('row').nth(1);
    await expect(row).toContainText('Dari link pelanggan');
    await check(`list-${size}`);
    await row.click();
    const buyer = (
      await page.getByTestId('sales.desk.quotes.quote.facts').locator('span').first().innerText()
    ).trim();
    await expect(page.getByTestId('sales.desk.quotes.quote.buyer')).toContainText(
      'Minta dikirim. Tambahkan ongkir saat menjual.',
    );
    await check(`detail-${size}`);

    // The link is made, replaced and turned off by owner or Manajer.
    await page.getByTestId('desktop.person').click();
    await page.getByRole('menuitem', { name: 'Andi Pratama' }).click();
    await openPlace(page, 'Jual');
    await page.getByTestId('nav.customers').click();
    await page.getByTestId('sales.desk.customers.search').fill(buyer);
    await page.getByTestId('sales.desk.customers.table').getByRole('row').nth(1).click();
    const link = page.getByTestId('sales.desk.customers.pane.link');
    await link.scrollIntoViewIfNeeded();
    await expect(link).toContainText('Aktif');
    await check(`customer-${size}`);
    await page.getByTestId('sales.desk.customers.pane.link.replace').click();
    await expect(page.getByTestId('sales.desk.customers.pane.link.confirm')).toBeVisible();
    await check(`replace-${size}`);
    await page.getByRole('button', { name: 'Kembali', exact: true }).click();
    await page.getByTestId('sales.desk.customers.pane.link.off').click();
    await page.getByRole('button', { name: 'Matikan link', exact: true }).last().click();
    await expect(link).toContainText('Tidak aktif');
    await check(`off-${size}`);
    await page.getByTestId('sales.desk.customers.pane.link.make').click();
    await expect(link).toContainText('Aktif');
  });
}

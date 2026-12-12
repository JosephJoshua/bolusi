// Jual on the PC: an item the customer asks for that Barang does not have yet is added from the
// search by the owner, priced, and put in the cart. Each step is checked against the layout rules at
// the counter sizes. Screenshots go to e2e/artifacts/sale-new-item/.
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

import { openPlace } from './sidebar.js';
import { shoot } from './shoot.js';

const DATA_DIR = mkdtempSync(path.join(tmpdir(), 'bolusi-e2e-'));
const ARTIFACTS = path.join(import.meta.dirname, 'artifacts', 'sale-new-item');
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
  test(`a new item from Jual goes into the cart priced at ${String(width)}×${String(height)}`, async () => {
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
    await page.getByTestId('desktop.person').click();
    await page.getByRole('menuitem', { name: 'Andi Pratama' }).click();
    // An owner opens on Perlu dicek, Beranda's first section; the cards are under Ringkasan.
    await openPlace(page, 'Beranda');
    await page.getByTestId('nav.beranda').click();
    await expect(page.getByTestId('desktop.beranda.card.payments')).toBeVisible();

    await page
      .getByRole('navigation')
      .getByRole('button', { name: 'Jual', exact: true })
      .first()
      .click();
    await page.getByTestId('sales.desk.sell.search').fill('Holder HP motor');
    await expect(page.getByTestId('sales.desk.sell.addNew')).toContainText(
      'Tambah barang baru “Holder HP motor”',
    );
    await expect(page.getByTestId('sales.desk.sell')).toContainText(
      '“Holder HP motor” belum ada di Barang.',
    );
    await check(`offer-${size}`);
    await page.getByTestId('sales.desk.sell.addNew').click();
    await expect(page.getByTestId('inventory.desk.form.another')).toHaveCount(0);
    await check(`form-${size}`);
    await page.getByTestId('inventory.desk.form').getByRole('button', { name: 'Lanjut' }).click();
    const prices = page.getByTestId('sales.desk.prices.form');
    await expect(prices).toContainText('Holder HP motor.');
    await prices.locator('input').first().fill('45000');
    await check(`price-${size}`);
    await prices.getByRole('button', { name: 'Simpan' }).click();
    await expect(prices).toHaveCount(0);
    await expect(page.getByTestId('sales.desk.sell.cart')).toContainText('Holder HP motor');
    await expect(page.getByTestId('sales.desk.sell.cart')).toContainText('45.000');
    await check(`cart-${size}`);

    // A customer who owes nothing is sold to from their page: the cart in hand is held, and theirs
    // starts empty.
    await openPlace(page, 'Jual');
    await page.getByTestId('nav.customers').click();
    await page.getByTestId('sales.desk.customers.search').fill('yohanis');
    await page.getByTestId('sales.desk.customers.table').getByRole('row').nth(1).click();
    await expect(page.getByTestId('sales.desk.customers.pane.sell')).toHaveText(
      'Jual ke pelanggan ini',
    );
    await check(`customer-sell-${size}`);
    await page.getByTestId('sales.desk.customers.pane.sell').click();
    await expect(page.getByTestId('sales.desk.sell.cart.customer')).toContainText('Yohanis');
    await expect(page.getByTestId('sales.desk.sell.cart')).not.toContainText('Holder HP motor');
    await expect(page.getByTestId('sales.desk.sell.heldOpen')).toBeVisible();
    await check(`sell-to-${size}`);
  });
}

// Selling by barcode on the PC: a USB scanner types the code into Jual's search and presses Enter,
// and the one item it names goes in the cart. Checked against the layout rules at the counter
// sizes. Screenshots go to e2e/artifacts/scan-sell/.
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

const DATA_DIR = mkdtempSync(path.join(tmpdir(), 'bolusi-e2e-'));
const ARTIFACTS = path.join(import.meta.dirname, 'artifacts', 'scan-sell');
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
  test(`a scanned code puts its item in the cart at ${String(width)}×${String(height)}`, async () => {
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
    // The owner, who may also add an item Barang does not have.
    await page.getByTestId('desktop.person').click();
    await page.getByRole('menuitem', { name: 'Andi Pratama' }).click();
    // An owner opens on Perlu dicek, Beranda's first section; the cards are under Ringkasan.
    await page.getByTestId('nav.beranda').click();
    await expect(page.getByTestId('desktop.beranda.card.payments')).toBeVisible();

    await page
      .getByRole('navigation')
      .getByRole('button', { name: 'Jual', exact: true })
      .first()
      .click();
    const search = page.getByTestId('sales.desk.sell.search');
    // A code that names nothing stays in the search, which offers to add it.
    await search.fill('0000000000000');
    await search.press('Enter');
    await expect(search).toHaveValue('0000000000000');
    // Added to Barang from there, the code is its barcode, not its name.
    await page.getByTestId('sales.desk.sell.addNew').click();
    await expect(page.getByTestId('inventory.desk.form.barcode')).toHaveValue('0000000000000');
    await check(`unknown-code-${size}`);
    // A code another item already has is noted under the field: a scan would list both.
    await page.getByTestId('inventory.desk.form.barcode').fill('6941059648208');
    await expect(page.getByTestId('inventory.desk.form')).toContainText(
      'Barcode ini juga digunakan Baterai',
    );
    await page.getByText(/^Barcode ini juga digunakan Baterai/).scrollIntoViewIfNeeded();
    await check(`barcode-used-${size}`);
    // Put back as it came, so closing has nothing to discard.
    await page.getByTestId('inventory.desk.form.barcode').fill('0000000000000');
    await page.keyboard.press('Escape');
    // The battery's code: it goes in the cart and the search is ready for the next scan.
    await search.fill('BN54');
    await search.press('Enter');
    await expect(page.getByTestId('toast').filter({ visible: true })).toContainText(
      'masuk keranjang',
    );
    await expect(search).toHaveValue('');
    await expect(page.getByTestId('sales.desk.sell.cart')).toContainText('Redmi');
    await check(`added-${size}`);
  });
}

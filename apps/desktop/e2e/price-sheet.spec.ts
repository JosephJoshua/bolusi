// "Ubah harga" on the PC: ticked items on one sheet, a price list pasted from Excel landing on the
// items it names, and "Isi harga" for those with no price. Screenshots go to
// e2e/artifacts/price-sheet/.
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

import { openPlace, toBoard } from './sidebar.js';
import { shoot } from './shoot.js';

const DATA_DIR = mkdtempSync(path.join(tmpdir(), 'bolusi-e2e-'));
const ARTIFACTS = path.join(import.meta.dirname, 'artifacts', 'price-sheet');
const LADDER = Object.values(desktopType).map((style) => style.size);
const INSTALLED = process.env['BOLUSI_E2E_EXECUTABLE'];
const SHEET = 'inventory.desk.prices';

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

/** Opens the made-up store on Barang. */
async function start(width: number, height: number): Promise<void> {
  const env = { ...process.env, BOLUSI_DESKTOP_DEMO: '1', BOLUSI_DESKTOP_DATA_DIR: DATA_DIR };
  app = await electron.launch(
    INSTALLED === undefined
      ? { args: ['--no-sandbox', `${import.meta.dirname}/..`], env }
      : { executablePath: INSTALLED, args: ['--no-sandbox'], env },
  );
  page = await app.firstWindow();
  page.on('dialog', (dialog) => void dialog.dismiss().catch(() => undefined));
  await page.setViewportSize({ width, height });
  await toBoard(page);
  // Prices are the owner's to set.
  await page.getByTestId('desktop.person').click();
  await page.getByRole('menuitem', { name: 'Yosua Wonda' }).click();
  await openPlace(page, 'Barang');
}

/** Pastes as Excel puts it on the clipboard, with the sheet focused. */
async function paste(lines: readonly (readonly string[])[]): Promise<void> {
  const text = lines.map((line) => line.join('\t')).join('\r\n');
  await page.getByTestId(`${SHEET}.grid.body`).evaluate((grid, data) => {
    const clipboardData = new DataTransfer();
    clipboardData.setData('text/plain', data);
    grid.dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles: true }));
  }, text);
}

for (const [width, height] of [
  [1024, 520],
  [1366, 768],
] as const) {
  test(`many prices on one sheet, at ${String(width)}×${String(height)}`, async () => {
    test.setTimeout(120_000);
    await start(width, height);
    const at = String(width);
    const cell = (row: number, column: string) =>
      page.getByTestId(new RegExp(`^${SHEET}\\.grid\\.cell\\.${String(row)}\\.${column}$`));
    const parts = page.getByTestId('inventory.desk.parts');
    for (const n of [1, 2, 3]) {
      await parts.getByRole('row').nth(n).getByRole('checkbox').click();
    }
    await check(`ticked-${at}`);
    await page.getByTestId('inventory.desk.many.prices').click();
    await expect(cell(0, 'name')).toBeVisible();
    await check(`sheet-${at}`);
    const names = [await cell(0, 'name').innerText(), await cell(1, 'name').innerText()].map(
      (name) => name.replace(', semua pilihan', ''),
    );

    // The list comes in another order, with a name that is not on the sheet.
    await paste([
      ['Umum', 'Nama barang'],
      ['1.000', names[1]!],
      ['987.000', names[0]!],
      ['5.000', 'Barang lain'],
    ]);
    const umum = page.locator(`[data-testid^="${SHEET}.grid.cell.0."]`).nth(2);
    await expect(umum).toHaveText('987.000');
    await expect(page.getByText(/“Barang lain” tidak ada di daftar ini/)).toBeVisible();
    await check(`pasted-${at}`);
    await page.getByTestId(`${SHEET}.save`).click();
    await expect(page.getByTestId('toast')).toContainText('Harga 2 barang disimpan.');
    await page.getByTestId('toast').getByRole('button', { name: 'Batalkan' }).click();

    // What has no price yet, filled in from its own view.
    await page.getByTestId('inventory.desk.views').getByText('Belum ada harga').click();
    await check(`unpriced-${at}`);
    await page.getByTestId('inventory.desk.fillPrices').click();
    await expect(cell(0, 'name')).toBeVisible();
    await check(`fill-${at}`);
  });
}

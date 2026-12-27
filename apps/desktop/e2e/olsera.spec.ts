// "Impor dari Olsera" on the PC over the demo's made-up export: opened from Barang, the preview with
// its categories and views, the import, and the items in the list after. Each screen is checked
// against the layout rules at the counter sizes. Screenshots go to e2e/artifacts/olsera/.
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

import { navButton, openPlace, toBoard } from './sidebar.js';
import { shoot } from './shoot.js';

const DATA_DIR = mkdtempSync(path.join(tmpdir(), 'bolusi-e2e-'));
const ARTIFACTS = path.join(import.meta.dirname, 'artifacts', 'olsera');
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
  test(`an Olsera export is previewed and imported at ${String(width)}×${String(height)}`, async () => {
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
    // The demo opens as a counter employee; the import is the owner's.
    await page.getByTestId('desktop.person').click();
    await page.getByRole('menuitem', { name: 'Andi Pratama' }).click();
    // An owner opens on Perlu dicek, Beranda's first section; the cards are under Ringkasan.
    await openPlace(page, 'Beranda');
    await page.getByTestId('nav.beranda').click();
    await expect(page.getByTestId('desktop.beranda.card.payments')).toBeVisible();

    await openPlace(page, 'Barang');
    await navButton(page, 'Stok').first().click();
    await expect(page.getByTestId('inventory.desk.parts')).toBeVisible();
    // The setup actions fold into one menu when the toolbar is too narrow for them.
    if (await page.getByTestId('inventory.desk.olsera').isVisible()) {
      await page.getByTestId('inventory.desk.olsera').click();
    } else {
      await page.getByTestId('inventory.desk.more').click();
      await page.getByRole('menuitem', { name: 'Impor dari Olsera' }).click();
    }
    await expect(page.getByTestId('inventory.desk.olsera.pick')).toBeVisible();
    await check(`pick-${size}`);

    await page.getByTestId('inventory.desk.olsera.pickFile').click();
    const preview = page.getByTestId('inventory.desk.olsera.preview');
    await expect(preview).toContainText('LCD Samsung A10 / M10 Incell');
    await check(`preview-${size}`);
    // Stok in the sidebar leads back to the list, and asks before the preview is lost.
    await navButton(page, 'Stok').first().click();
    await expect(page.getByTestId('inventory.desk.olsera.leave')).toBeVisible();
    await page.getByTestId('inventory.desk.olsera.leave.cancel').click();
    await expect(preview).toBeVisible();
    // Each Olsera category's place in Barang: "Jasa" is not stock, so it goes in none.
    await page.getByTestId('inventory.desk.olsera.categories.edit').click();
    const dialog = page.getByTestId('inventory.desk.olsera.categories.dialog');
    await expect(dialog).toBeVisible();
    await check(`categories-${size}`);
    await dialog.getByLabel(/Jasa/).selectOption('none');
    await page.getByTestId('inventory.desk.olsera.categories.done').click();
    await expect(page.getByTestId('inventory.desk.olsera.categories.summary')).toContainText(
      '1 tanpa kategori',
    );
    // A product's variants come in as its options, each named with its colour.
    await page.getByTestId('inventory.desk.olsera.search').fill('macaron');
    await expect(preview).toContainText('Softcase macaron Oppo A17 Ungu');
    await check(`preview-search-${size}`);
    await page.getByTestId('inventory.desk.olsera.search').fill('');

    await page.getByTestId('inventory.desk.olsera.view.noted').click();
    await expect(preview).toContainText('Stok Olsera minus, dicatat 0');
    await check(`noted-${size}`);
    await page.getByTestId('inventory.desk.olsera.view.skip').click();
    await expect(preview).toContainText('Sudah ada, stok tidak ditambah');
    await check(`skipped-${size}`);

    await page.getByTestId('inventory.desk.olsera.import').click();
    await expect(page.getByTestId('inventory.desk.olsera.confirm.confirm')).toBeVisible();
    await check(`confirm-${size}`);
    await page.getByTestId('inventory.desk.olsera.confirm.confirm').click();
    await expect(page.getByTestId('inventory.desk.olsera.done')).toContainText('barang diimpor');
    await check(`done-${size}`);

    await page.getByTestId('inventory.desk.olsera.finish').click();
    await page.getByTestId('inventory.desk.search').fill('macaron');
    await expect(
      page
        .getByTestId('inventory.desk.parts')
        .getByRole('row', { name: /Softcase macaron/ })
        .first(),
    ).toBeVisible();
    await check(`imported-${size}`);
  });
}

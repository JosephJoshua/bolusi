// Shelf labels at a store: Cetak label on Barang starts with the price on, the preview shows the
// item's Umum price here, and turning it off gives the plain barcode label a Gudang prints. Each
// step is checked against the layout rules at the counter sizes. Screenshots go to
// e2e/artifacts/shelf-labels/.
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
const ARTIFACTS = path.join(import.meta.dirname, 'artifacts', 'shelf-labels');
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
  test(`a store prints shelf labels with the price at ${String(width)}×${String(height)}`, async () => {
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
    await page.getByTestId('nav.beranda').click();
    await expect(page.getByTestId('desktop.beranda.card.payments')).toBeVisible();

    await page.getByTestId('nav.parts').first().click();
    await page.getByTestId('inventory.desk.labelsOpen').click();
    const dialog = page.getByTestId('inventory.desk.labels');
    await expect(dialog).toBeVisible();
    const search = page.getByTestId('inventory.desk.labels.part.search');
    await (
      (await search.evaluate((node) => node.tagName)) === 'INPUT' ? search : search.locator('input')
    ).fill('tempered');
    await page.locator('[data-testid^="inventory.desk.labels.part.choice."]').first().click();
    const preview = page.getByTestId('inventory.desk.labels.preview');
    await expect(preview).toHaveAttribute('aria-label', /Rp \d/);
    await check(`price-${size}`);
    await page.getByTestId('inventory.desk.labels.withPrice').click();
    await expect(preview).not.toHaveAttribute('aria-label', /Rp \d/);
    await check(`plain-${size}`);
  });
}

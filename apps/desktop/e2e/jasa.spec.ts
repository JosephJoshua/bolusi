// Jasa on the PC: a service in Barang reads "Jasa" where its stock would be, its pane has nothing
// to count, and a category is made Jasa only when it is made. Each screen is checked against the
// layout rules at the counter sizes. Screenshots go to e2e/artifacts/jasa/.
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
const ARTIFACTS = path.join(import.meta.dirname, 'artifacts', 'jasa');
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
  test(`Jasa in Barang and its category at ${String(width)}×${String(height)}`, async () => {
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

    await openPlace(page, 'Barang');
    await page
      .getByRole('navigation')
      .getByRole('button', { name: 'Stok', exact: true })
      .first()
      .click();
    await expect(page.getByTestId('inventory.desk.parts')).toBeVisible();
    await page.getByTestId('inventory.desk.search').fill('tempered');
    await expect(page.getByTestId('inventory.desk.table.stock.item-jasa-pasang-tg')).toHaveText(
      'Jasa',
    );
    await check(`barang-${size}`);
    await page
      .getByTestId('inventory.desk.parts')
      .getByRole('row', { name: /Pasang tempered glass/ })
      .first()
      .click();
    await expect(page.getByTestId('inventory.desk.part.service')).toBeVisible();
    await expect(page.getByTestId('inventory.desk.part.count')).toHaveCount(0);
    await check(`item-${size}`);

    // The setup actions fold into one menu when the toolbar is too narrow for them.
    if (await page.getByTestId('inventory.desk.categories').isVisible()) {
      await page.getByTestId('inventory.desk.categories').click();
    } else {
      await page.getByTestId('inventory.desk.more').click();
      await page.getByRole('menuitem', { name: 'Atur kategori' }).click();
    }
    await expect(page.getByTestId('inventory.desk.categories.table')).toContainText('Jasa');
    await check(`categories-${size}`);
    await page.getByTestId('inventory.desk.categories.add').click();
    await page.getByTestId('inventory.desk.category.service').click();
    await expect(page.getByTestId('inventory.desk.category.isPart')).toHaveCount(0);
    await check(`category-new-${size}`);
  });
}

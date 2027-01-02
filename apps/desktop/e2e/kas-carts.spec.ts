// Tutup kas on the PC names the carts still at Jual: a held cart and the one in hand are sales
// not in the drawer yet. Checked against the layout rules at the counter sizes. Screenshots go to
// e2e/artifacts/kas-carts/.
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
const ARTIFACTS = path.join(import.meta.dirname, 'artifacts', 'kas-carts');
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
  test(`Tutup kas names the carts left at Jual at ${String(width)}×${String(height)}`, async () => {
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
    await page.evaluate(() => {
      window.localStorage.clear();
      window.localStorage.setItem('bolusi.demo.attention', 'latedevice=1');
    });
    await page.reload();
    await toBoard(page);
    const size = `${String(width)}x${String(height)}`;
    const nav = async (name: string): Promise<void> => {
      await navButton(page, name).first().click();
    };

    await nav('Jual');
    await page.getByTestId('sales.desk.sell.table').waitFor();
    await page.getByTestId('sales.desk.sell.search').fill('tempered a14');
    const glass = page.getByTestId('sales.desk.sell.table').getByRole('row').nth(1);
    await expect(glass).toContainText('Tempered glass');
    await glass.click();
    await page.getByTestId('sales.desk.sell.cart.hold').click();
    await expect(glass).toContainText('Tempered glass');
    await glass.click();

    await nav('Kas');
    await page.getByTestId('money.desk.kas.count').click();
    await expect(page.getByTestId('money.desk.count')).toContainText(
      'Masih ada 2 keranjang yang belum dibayar di perangkat ini.',
    );
    await expect(page.getByTestId('money.desk.count')).toContainText(
      'Penjualan di HP Kasir Depan mungkin belum masuk.',
    );
    await check(`count-${size}`);
  });
}

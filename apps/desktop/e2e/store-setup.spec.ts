// "Siapkan toko" on an owner's Perlu dicek on the PC, before the store's first day: one line over the
// work that waits, each step opening the page that does it. Checked against the layout rules at the
// counter sizes. Screenshots go to e2e/artifacts/store-setup/.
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
import { toBoard } from './sidebar.js';

const DATA_DIR = mkdtempSync(path.join(tmpdir(), 'bolusi-e2e-'));
const ARTIFACTS = path.join(import.meta.dirname, 'artifacts', 'store-setup');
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
  test(`what a new store still lacks opens where it is done at ${String(width)}×${String(height)}`, async () => {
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
      window.localStorage.setItem('bolusi.demo.attention', 'new=1');
    });
    await page.reload();
    await toBoard(page);
    const size = `${String(width)}x${String(height)}`;
    // The demo opens as a counter employee; the list is the owner's.
    await expect(page.getByTestId('repair.desk.attention.setup')).toHaveCount(0);
    await page.getByTestId('desktop.person').click();
    await page.getByRole('menuitem', { name: 'Andi Pratama' }).click();
    await page.getByTestId('nav.attention').click();
    const setup = page.getByTestId('repair.desk.attention.setup');
    await expect(setup).toBeVisible();
    await check(`list-${size}`);

    // The next step stands on the line, the rest are in its menu.
    await setup.getByTestId('repair.desk.attention.setup.more').click();
    await page.getByTestId('repair.desk.attention.setup.oldDebts').click();
    await expect(page.getByTestId('repair.desk.opening')).toBeInViewport();
    await page.getByTestId('nav.attention').click();
    await setup.getByTestId('repair.desk.attention.setup.items').click();
    await expect(page.getByTestId('inventory.desk.empty.olsera')).toBeVisible();
    await check(`items-${size}`);
    await page.getByTestId('nav.attention').click();
    await setup.getByTestId('repair.desk.attention.setup.more').click();
    await page.getByTestId('repair.desk.attention.setup.logo').click();
    await expect(page.getByTestId('desktop.settings')).toBeVisible();
  });
}

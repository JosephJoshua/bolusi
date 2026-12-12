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

const DATA_DIR = mkdtempSync(path.join(tmpdir(), 'bolusi-e2e-'));
const OUT = '/mnt/project-files/qa/page-structure/settings';
const LADDER = Object.values(desktopType).map((style) => style.size);
let app: ElectronApplication;
let page: Page;
test.afterEach(async () => {
  await app.evaluate(({ app: a }) => setImmediate(() => a.exit(0))).catch(() => undefined);
  await app.close().catch(() => undefined);
});
async function shot(name: string): Promise<void> {
  await page.waitForTimeout(300);
  await page.screenshot({ path: path.join(OUT, `${name}.png`) });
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
  test(`settings ${String(width)}x${String(height)}`, async () => {
    const env = { ...process.env, BOLUSI_DESKTOP_DEMO: '1', BOLUSI_DESKTOP_DATA_DIR: DATA_DIR };
    app = await electron.launch({ args: ['--no-sandbox', `${import.meta.dirname}/..`], env });
    page = await app.firstWindow();
    page.on('dialog', (d) => void d.dismiss().catch(() => undefined));
    await page.setViewportSize({ width, height });
    await page.getByTestId('repair.desk.board').waitFor();
    await page.evaluate(() => window.localStorage.clear());
    await page.reload();
    await page.getByTestId('repair.desk.board').waitFor();
    const size = `${String(width)}x${String(height)}`;
    await page.getByTestId('desktop.person').click();
    await page.getByRole('menuitem', { name: 'Andi Pratama' }).click();
    await expect(page.getByTestId('nav.attention')).toBeVisible();
    await page.getByTestId('nav.settings').click();
    await shot(`pc-settings-${size}`);
    await page.getByTestId('nav.kas').click();
    await page.getByTestId('money.desk.kas.tabs.positions').click();
    await shot(`pc-positions-${size}`);
    await page.getByTestId('money.desk.books').scrollIntoViewIfNeeded();
    await shot(`pc-books-${size}`);
  });
}

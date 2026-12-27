// The PC's keys and scans from any page, at the counter sizes, with the list in Pengaturan.
// Screenshots go to e2e/artifacts/pc-keys/.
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
const ARTIFACTS = path.join(import.meta.dirname, 'artifacts', 'pc-keys');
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
  test(`the shortcut list, the Kas keys and a scan work at ${String(width)}×${String(height)}`, async () => {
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
    await navButton(page, 'Kas').first().click();
    await page.getByTestId('money.desk.kas.drawer').waitFor();
    await check(`${size}-kas`);
    await page.keyboard.press('F2');
    await page.getByTestId('money.desk.move').waitFor();
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('money.desk.move')).toBeHidden();

    // A scanner types without a pause; this code names nothing, so it is searched.
    await page.keyboard.type('6941059648209');
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('everywhere.field')).toHaveValue('6941059648209');
    await check(`${size}-scan-unknown`);
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('everywhere.field')).toBeHidden();
    await page.keyboard.type('6941059648208');
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('inventory.desk.part.code')).toContainText('BN54');

    await page.getByTestId('nav.settings').click();
    await page.getByTestId('desktop.settings.nav.computer').click();
    await page.getByTestId('desktop.settings.shortcuts').scrollIntoViewIfNeeded();
    await check(`${size}-shortcuts`);
  });
}

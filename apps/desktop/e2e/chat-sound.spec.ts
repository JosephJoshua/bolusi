// The switch for Chat's own sound in Settings on the PC, and that it is still off after a restart of
// the page. Checked against the layout rules at the counter sizes. Screenshots go to
// e2e/artifacts/chat-sound/.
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

const ARTIFACTS = path.join(import.meta.dirname, 'artifacts', 'chat-sound');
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
  test(`the sound of Chat is turned off in Settings and stays off at ${String(width)}×${String(height)}`, async () => {
    const env = {
      ...process.env,
      BOLUSI_DESKTOP_DEMO: '1',
      BOLUSI_DESKTOP_DATA_DIR: mkdtempSync(path.join(tmpdir(), 'bolusi-e2e-')),
    };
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
    // The windows of one PC share what the page keeps: the run before turned the sound off.
    await page.evaluate(() => window.localStorage.clear());
    await page.reload();
    await toBoard(page);
    const open = async () => {
      await page.getByTestId('nav.settings').click();
      await page.getByTestId('desktop.settings.nav.computer').click();
    };
    await open();
    const sound = page.getByTestId('desktop.settings.chatSound.switch');
    await expect(sound).toBeChecked();
    await check(`on-${String(width)}x${String(height)}`);
    await sound.click();
    await expect(sound).not.toBeChecked();
    await page.reload();
    await toBoard(page);
    await open();
    await expect(sound).not.toBeChecked();
    await check(`off-${String(width)}x${String(height)}`);
  });
}

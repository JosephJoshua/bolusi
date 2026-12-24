// The intake's price on the PC says what this customer really paid the last time for the same phone
// and repair, and leaves the price to be typed. Screenshots go to e2e/artifacts/last-paid/.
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

import { toBoard } from './sidebar.js';
import { shoot } from './shoot.js';

const DATA_DIR = mkdtempSync(path.join(tmpdir(), 'bolusi-e2e-'));
const ARTIFACTS = path.join(import.meta.dirname, 'artifacts', 'last-paid');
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

/** Opens the made-up store on the board. */
async function start(width: number, height: number): Promise<void> {
  const env = { ...process.env, BOLUSI_DESKTOP_DEMO: '1', BOLUSI_DESKTOP_DATA_DIR: DATA_DIR };
  const args = ['--no-sandbox', '--use-fake-device-for-media-stream'];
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
}

for (const [width, height] of [
  [1024, 520],
  [1366, 768],
] as const) {
  test(`what was paid the last time, at ${String(width)}×${String(height)}`, async () => {
    test.setTimeout(120_000);
    await start(width, height);
    const intake = 'repair.desk.intake';
    await page.getByTestId('repair.desk.board.newIntake').click();
    await page.getByTestId(`${intake}.name`).fill('Yohanis Wenda');
    await page
      .getByTestId(`${intake}.matches`)
      .getByRole('button', { name: 'Yohanis Wenda' })
      .click();
    await page.getByTestId(`${intake}.model`).fill('A57');
    await page.getByTestId(`${intake}.brand`).fill('Oppo');
    await page
      .getByTestId(`${intake}.repairTypes`)
      .getByRole('button', { name: 'Ganti baterai' })
      .click();
    await page
      .getByTestId(`${intake}.grade.battery`)
      .getByRole('radio', { name: 'Original' })
      .click();
    const line = page.getByTestId(`${intake}.lastPaid`);
    await expect(line).toContainText('Rp\u00a0300.000');
    await line.scrollIntoViewIfNeeded();
    await check(`intake-${String(width)}x${String(height)}`);
    // Taken in at Rp 0 to be checked first, its price is typed later: the same fact stands there.
    await page.getByTestId(`${intake}.complaint`).fill('Baterai cepat habis');
    await page.getByTestId(`${intake}.restOk`).click();
    await page.getByTestId(`${intake}.line.0.description`).fill('Cek baterai');
    await page.getByTestId(`${intake}.photo.all`).click();
    const camera = page.getByTestId('desktop.camera');
    for (let shot = 0; shot < 6; shot += 1) {
      await camera.getByTestId('desktop.camera.shoot').click();
      await camera.getByTestId('desktop.camera.use').click();
    }
    await page.getByTestId(`${intake}.save`).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Kembali' }).click();
    await page.getByTestId('repair.desk.ticket.action.changePrice').click();
    await expect(page.getByTestId('repair.desk.price.change.lastPaid')).toContainText('300.000');
    await check(`change-${String(width)}x${String(height)}`);
  });
}

// "Isi lagi" on Status data on the PC: an intake and a sale the server refused open filled in.
// Checked against the layout rules at the counter sizes. Screenshots go to e2e/artifacts/refill/.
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
const ARTIFACTS = path.join(import.meta.dirname, 'artifacts', 'refill');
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
  test(`a refused intake and sale open filled in at ${String(width)}×${String(height)}`, async () => {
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
      window.localStorage.setItem('bolusi.demo.attention', 'refused=1');
    });
    await page.reload();
    await toBoard(page);
    const size = `${String(width)}x${String(height)}`;
    await page.getByTestId('desktop.sync').click();
    await expect(page.getByTestId('desktop.sync.rejected')).toBeVisible();
    await page.getByTestId('desktop.sync.refill.op-refused-old').click();
    await expect(page.getByText('Catat ulang dari awal.')).toBeVisible();
    await check(`status-${size}`);
    await page.getByTestId('desktop.sync.refill.op-refused-sale').click();
    await expect(page.getByTestId('desktop.sync.dialog')).toHaveCount(0);
    await expect(page.getByText('Tempered glass 9D').first()).toBeVisible();
    await check(`sale-${size}`);
    // Its only item swapped for another: still that sale, not a new one beside it.
    await page
      .getByTestId(/^sales\.desk\.sell\.cart\.line\..+\.remove$/)
      .first()
      .click();
    await page
      .getByRole('button', { name: /^Tambah.*Charger Robot/ })
      .first()
      .click();
    await page.getByTestId('desktop.sync').click();
    await page.getByTestId('desktop.sync.refill.op-refused-sale').click();
    await expect(page.getByTestId(/^sales\.desk\.sell\.cart\.line\.[^.]+$/)).toHaveCount(1);
    await expect(
      page
        .getByTestId(/^sales\.desk\.sell\.cart\.line\.[^.]+$/)
        .getByText(/Charger Robot/)
        .first(),
    ).toBeVisible();
    await page.getByTestId('desktop.sync').click();
    await page.getByTestId('desktop.sync.refill.op-refused-intake').click();
    await expect(page.getByTestId('repair.desk.intake.name')).toHaveValue('Yohanis Wenda');
    await expect(page.getByTestId('repair.desk.intake.model')).toHaveValue('Galaxy A14');
    await check(`intake-${size}`);
  });
}

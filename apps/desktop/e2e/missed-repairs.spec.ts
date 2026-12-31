// "Servisan tanpa nota" on the PC over the demo: Ringkasan's card, what customers and Cek HP
// reported, an answer taken back, a store's sign, and a phone without a slip noted in Cek HP.
// Screenshots go to e2e/artifacts/missed-repairs/.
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
const ARTIFACTS = path.join(import.meta.dirname, 'artifacts', 'missed-repairs');
const LADDER = Object.values(desktopType).map((style) => style.size);
const INSTALLED = process.env['BOLUSI_E2E_EXECUTABLE'];
const ID = 'repair.desk.missed';
const REPORT = `${ID}.item.00000000-0000-4000-8000-0000000e0011`;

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
  test(`servisan without a slip at ${String(width)}×${String(height)}`, async () => {
    test.setTimeout(120_000);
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
    const tap = (name: string) => page.getByTestId(name).first().click();

    // The counter notes a phone without a slip.
    await tap('repair.desk.board.views.more');
    await tap('repair.desk.board.views.inStore');
    await tap('repair.desk.board.check.start');
    await page.getByTestId('repair.desk.check').getByText('HP tanpa nota').first().click();
    await expect(page.getByTestId('repair.desk.unlisted')).toBeVisible();
    await check(`unlisted-${size}`);
    await page.getByTestId('repair.desk.unlisted.what').fill('Redmi 9 biru tanpa SIM');
    await tap('repair.desk.unlisted.add');
    await expect(page.getByTestId('repair.desk.check')).toContainText('Redmi 9 biru');
    await check(`unlisted-noted-${size}`);
    await page.getByTestId('repair.desk.check').getByRole('button', { name: 'Kembali' }).click();
    await page
      .getByTestId('repair.desk.check.discard')
      .getByRole('button')
      .filter({ hasNotText: 'Kembali' })
      .last()
      .click();

    // The main owner.
    await tap('desktop.person');
    await page.getByRole('menuitem', { name: 'Andi Pratama' }).click();
    await tap('nav.beranda');
    await expect(page.getByTestId('desktop.beranda.missed')).toContainText('3 laporan');
    await check(`beranda-${size}`);
    await tap('desktop.beranda.missed.open');
    await expect(page.getByTestId(`${ID}.fewer`)).toContainText('biasanya 12');
    await check(`list-${size}`);
    await page.getByTestId(REPORT).scrollIntoViewIfNeeded();
    await check(`report-${size}`);
    await tap(`${REPORT}.photo`);
    await page.waitForTimeout(300);
    await shoot(page, { path: path.join(ARTIFACTS, `photo-${size}.png`) });
    await page.keyboard.press('Escape');
    await tap(`${REPORT}.true`);
    await expect(page.getByTestId(REPORT)).toHaveCount(0);
    await page.getByTestId(`${ID}.decided`).scrollIntoViewIfNeeded();
    await check(`answered-${size}`);
    await page.getByRole('button', { name: 'Batalkan' }).click();
    await expect(page.getByTestId(REPORT)).toBeVisible();
    await page.getByTestId(`${ID}.signs`).scrollIntoViewIfNeeded();
    await check(`signs-${size}`);
    await tap(`${ID}.sign.00000000-0000-4000-8000-0000000e0002`);
    await expect(page.getByTestId(`${ID}.signDialog`)).toContainText('Selalu minta nota');
    await check(`sign-${size}`);
    await tap(`${ID}.signDialog.replace`);
    await check(`sign-replace-${size}`);
  });
}

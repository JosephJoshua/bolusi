// A long nota on the PC: nine photographed pages stay on one row of tabs beside the lines read off
// them, and a page taken away asks first. Checked against the layout rules at the counter sizes.
// Screenshots go to e2e/artifacts/nota-pages/.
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
import { navButton, openPlace, toBoard } from './sidebar.js';

const DATA_DIR = mkdtempSync(path.join(tmpdir(), 'bolusi-e2e-'));
const ARTIFACTS = path.join(import.meta.dirname, 'artifacts', 'nota-pages');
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
  test(`nine nota pages stay on one row at ${String(width)}×${String(height)}`, async () => {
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

    // The nota is read for whoever buys: an owner.
    await page.getByTestId('desktop.person').click();
    await page.getByRole('menuitem', { name: 'Andi Pratama' }).click();
    await openPlace(page, 'Barang');
    await navButton(page, 'Belanja').first().click();
    await page
      .getByTestId('purchasing.desk.table')
      .getByRole('row')
      .filter({ hasText: 'Mitra Ponsel' })
      .filter({ hasText: 'Dipesan' })
      .first()
      .click();
    await page.getByTestId('purchasing.desk.order.receive').click();
    const nota = 'purchasing.desk.receive.nota';
    await page.getByTestId(`${nota}.take`).click();
    for (let number = 2; number <= 9; number += 1) {
      await page.getByTestId(`${nota}.add`).click();
      await expect(page.getByTestId(`${nota}.page.${String(number)}`)).toBeAttached();
    }
    const boxes = await Promise.all(
      [1, 9].map((number) => page.getByTestId(`${nota}.page.${String(number)}`).boundingBox()),
    );
    expect(boxes[1]!.y).toBe(boxes[0]!.y);
    await check(`nine-pages-${size}`);
    await page.getByTestId(`${nota}.page.1`).click();
    await page.getByTestId(`${nota}.page.1.remove`).click();
    await expect(page.getByTestId(`${nota}.removePage`)).toContainText('Hapus halaman 1?');
    await check(`remove-page-${size}`);
    await page.getByTestId(`${nota}.removePage.confirm`).click();
    await expect(page.getByTestId(`${nota}.page.9`)).toHaveCount(0);
  });
}

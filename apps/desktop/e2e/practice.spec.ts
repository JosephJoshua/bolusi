// Latihan on the PC over the demo: opened from Mulai, the same counter over a made-up store. What is
// done there never shows in the store it was opened from, and no message or paper leaves the app.
// Each screen is checked against the layout rules. Screenshots go to e2e/artifacts/practice/.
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

const DATA_DIR = mkdtempSync(path.join(tmpdir(), 'bolusi-e2e-'));
const ARTIFACTS = path.join(import.meta.dirname, 'artifacts', 'practice');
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
  test(`Latihan at ${String(width)}×${String(height)}`, async () => {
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
    const start = page.getByTestId('repair.desk.start');
    const bar = page.getByTestId('repair.desk.practice');
    await start.waitFor();
    await page.evaluate(() => window.localStorage.clear());
    await page.reload();
    const size = `${String(width)}x${String(height)}`;

    // A Kasir: the drawer counted in practice is still to count for real.
    await expect(bar).toHaveCount(0);
    await check(`${size}-kasir-mulai`);
    await page.getByTestId('repair.desk.start.practice').click();
    await expect(bar).toContainText('Bukan toko asli');
    await page.getByTestId('repair.desk.lessons.try').click();
    await expect(start).toContainText('Halo, Siti');
    // Switching person and the settings are the real store's, so only Absen is offered.
    await page.getByTestId('desktop.person').click();
    await expect(page.getByRole('menuitem')).toHaveText(['Absen']);
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('nav.settings')).toHaveCount(0);
    await expect(page.getByTestId('repair.desk.start.practice')).toHaveCount(0);
    await check(`${size}-kasir`);
    await page.getByTestId('repair.desk.start.closeKas').click();
    await page.getByTestId('money.desk.count.counted').fill('25000');
    await page.getByTestId('money.desk.count.submit').click();
    await page.getByTestId('money.desk.count.note').fill('Uang receh terselip');
    await page.getByTestId('money.desk.count.submit').click();
    await expect(page.getByTestId('money.desk.count')).toHaveCount(0);
    await page.getByTestId('nav.start').click();
    await expect(page.getByTestId('repair.desk.start.closeKas')).toContainText('Sudah, pukul');

    // A message to a customer is held, and said so.
    await page.getByTestId('repair.desk.start.handover').click();
    await page
      .getByTestId(/^repair\.desk\.board\.table\.row\./)
      .first()
      .click();
    await page.getByTestId('repair.desk.ticket.action.message').click();
    await expect(page.getByTestId('repair.desk.practice.said')).toHaveText('Pesan tidak dikirim');
    expect(app.windows()).toHaveLength(1);
    await check(`${size}-message-held`);

    // Out of the made-up store to its lessons, then out of Latihan.
    await page.getByTestId('repair.desk.practice.leave').click();
    await page.getByTestId('repair.desk.lessons').waitFor();
    await page.getByTestId('repair.desk.practice.leave').click();
    await expect(bar).toHaveCount(0);
    await expect(page.getByTestId('repair.desk.start.closeKas')).toContainText('Hitung uang');

    // A Teknisi: the servisan taken in practice still waits for real.
    await page.getByTestId('desktop.person').click();
    await page.getByRole('menuitem', { name: 'Budi Santoso' }).click();
    await expect(start).toContainText('Kerjakan sekarang');
    const taking = page.getByTestId('repair.desk.start.take');
    const mine = page.getByTestId('repair.desk.start.mine');
    const before = [await taking.textContent(), await mine.textContent()] as const;
    await page.getByTestId('repair.desk.start.practice').click();
    await page.getByTestId('repair.desk.lessons.try').click();
    await check(`${size}-teknisi`);
    await taking.click();
    await expect(page.getByTestId('repair.desk.ticket')).toBeVisible();
    await page.getByTestId('repair.desk.practice.leave').click();
    await page.getByTestId('repair.desk.practice.leave').click();
    await expect(taking).toHaveText(before[0] ?? '');
    await expect(mine).toHaveText(before[1] ?? '');
  });
}

// Latihan offered to someone new on the PC, and what the owner sees of it in Karyawan. Screenshots go
// to e2e/artifacts/practice-offer/.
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

import { shoot } from './shoot.js';
import { openPlace } from './sidebar.js';

const DATA_DIR = mkdtempSync(path.join(tmpdir(), 'bolusi-e2e-'));
const ARTIFACTS = path.join(import.meta.dirname, 'artifacts', 'practice-offer');
const INSTALLED = process.env['BOLUSI_E2E_EXECUTABLE'];

let app: ElectronApplication;
let page: Page;

test.afterEach(async () => {
  await app
    .evaluate(({ app: electronApp }) => setImmediate(() => electronApp.exit(0)))
    .catch(() => undefined);
  await app.close().catch(() => undefined);
});

for (const [width, height] of [
  [1024, 520],
  [1366, 768],
] as const) {
  test(`offered once, and seen in Karyawan, at ${String(width)}×${String(height)}`, async () => {
    const env = { ...process.env, BOLUSI_DESKTOP_DEMO: '1', BOLUSI_DESKTOP_DATA_DIR: DATA_DIR };
    const args = ['--no-sandbox'];
    app = await electron.launch(
      INSTALLED === undefined
        ? { args: [...args, `${import.meta.dirname}/..`], env }
        : { executablePath: INSTALLED, args, env },
    );
    page = await app.firstWindow();
    // The window asks before it closes on typed work; the app is gone before that can be answered.
    page.on('dialog', (dialog) => void dialog.dismiss().catch(() => undefined));
    await page.setViewportSize({ width, height });
    const picture = async (name: string) => {
      await page.waitForTimeout(400);
      await shoot(page, {
        path: path.join(ARTIFACTS, `${String(width)}x${String(height)}-${name}.png`),
      });
    };
    await page.getByTestId('repair.desk.start').waitFor();
    await page.evaluate(() => window.localStorage.setItem('bolusi.demo.new', '?newcomer=1'));
    await page.reload();
    const offer = page.getByTestId('repair.desk.practice.offer');

    // Siti starts it: her first lesson, then back at work without being asked again.
    await expect(offer).toContainText('Ingin belajar dulu?');
    await picture('offer');
    await page.getByTestId('repair.desk.practice.offer.begin').click();
    await page.getByTestId('repair.desk.lessons').waitFor();
    await page.getByTestId('repair.desk.practice.leave').click();
    await page.getByTestId('repair.desk.start').waitFor();
    await page.waitForTimeout(500);
    await expect(offer).toHaveCount(0);

    // Andi puts it off, and works on.
    await page.getByTestId('desktop.person').click();
    await page.getByRole('menuitem', { name: 'Andi Pratama' }).click();
    await page.getByTestId('repair.desk.practice.offer.later').click();
    await expect(offer).toHaveCount(0);

    // Kiriman offers its own lesson; leaving that comes back to Kiriman.
    await openPlace(page, 'Barang');
    await page.getByTestId('nav.transfers').click();
    const strip = page.getByTestId('repair.learnHere');
    await expect(strip).toContainText('Belajar: Terima kiriman');
    await picture('learn-here');
    await page.getByTestId('repair.learnHere.open').click();
    await page.getByTestId('repair.desk.practice.leave').click();
    await expect(strip).toContainText('Terima kiriman');
    await strip.getByRole('button', { name: 'Tutup' }).click();
    await expect(strip).toHaveCount(0);

    await page.evaluate(() => window.localStorage.clear());
    await page.reload();
    await page.getByTestId('desktop.person').click();
    await page.getByRole('menuitem', { name: 'Andi Pratama' }).click();
    await openPlace(page, 'Tim');
    await page.getByTestId('nav.team').click();
    await page.getByTestId('desktop.settings.nav.staff').click();
    await page.getByTestId('desktop.settings.staff.open.u-maria').click();
    const progress = page.getByTestId('repair.desk.practice.progress');
    await expect(progress).toContainText(/3 dari \d+ latihan selesai/u);
    await progress.scrollIntoViewIfNeeded();
    await picture('karyawan');

    await page.getByTestId('repair.desk.practice.restart').click();
    await expect(page.getByText('Mulai ulang Latihan Maria Kogoya?')).toBeVisible();
    await picture('restart');
    await page.getByTestId('repair.desk.practice.restart.ask.confirm').click();
    await expect(progress).toContainText('Belum mulai berlatih');
    await expect(page.getByTestId('repair.desk.practice.restart')).toHaveCount(0);
    await picture('restarted');
  });
}

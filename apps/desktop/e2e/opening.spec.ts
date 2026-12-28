// "Mulai menggunakan Bolusi" on the PC over the demo's made-up sheet: opened from Kas › Uang saat ini,
// the preview (to enter, already there, to fix), the import, the lists after, and an entry
// cancelled. Each screen is checked against the layout rules at the counter sizes. Screenshots go
// to e2e/artifacts/opening/.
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
const ARTIFACTS = path.join(import.meta.dirname, 'artifacts', 'opening');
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
  test(`debts from before Bolusi are imported and cancelled at ${String(width)}×${String(height)}`, async () => {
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
    // The demo opens as a counter employee; the page is the owner's.
    await page.getByTestId('desktop.person').click();
    await page.getByRole('menuitem', { name: 'Andi Pratama' }).click();
    await navButton(page, 'Kas').first().click();
    await page.getByTestId('money.desk.kas.tabs.positions').click();
    const panel = page.getByTestId('repair.desk.opening');
    await panel.scrollIntoViewIfNeeded();
    await expect(page.getByTestId('repair.desk.opening.ask')).toBeVisible();
    await check(`empty-${size}`);

    // ── a store that owed nothing says so, and can take it back ───────────────────────────────
    await page.getByTestId('repair.desk.opening.answerNone').click();
    const answered = page.getByTestId('repair.desk.opening.answered');
    await expect(answered).toContainText('Tidak ada utang atau bon lama.');
    await answered.scrollIntoViewIfNeeded();
    await check(`answered-none-${size}`);
    await page.getByTestId('repair.desk.opening.answerChange').click();
    await expect(answered).toHaveCount(0);

    // ── the sheet: what is entered, what needs fixing ─────────────────────────────────────────
    await page.getByTestId('repair.desk.opening.import').click();
    await check(`pick-${size}`);
    await page.getByTestId('repair.desk.openingImport.submit').click();
    const dialog = page.getByTestId('repair.desk.openingImport');
    await expect(dialog.getByTestId('repair.desk.openingImport.add.supplier')).toContainText(
      '3.325.000',
    );
    await expect(dialog.getByTestId('repair.desk.openingImport.fix.8')).toContainText(
      'Nama karyawan tidak ditemukan.',
    );
    await expect(dialog.getByTestId('repair.desk.openingImport.fix.9')).toContainText(
      'Nomor HP pelanggan belum diisi.',
    );
    // The sheet's Markus Yikwa has a number Bolusi knows as Markus Wenda's.
    await expect(dialog.getByTestId('repair.desk.openingImport.renamed.4')).toContainText(
      'Markus Wenda',
    );
    await check(`preview-${size}`);
    await page.getByRole('button', { name: 'Catat 6 data' }).click();
    await expect(dialog).toHaveCount(0);
    await expect(page.getByText('6 data dicatat.')).toBeVisible();
    await expect(page.getByTestId('repair.desk.opening.supplier.standing')).toContainText(
      '3.325.000',
    );
    await expect(page.getByTestId('repair.desk.opening.deposit.standing')).toContainText('300.000');
    await page.getByTestId('repair.desk.opening.supplier').scrollIntoViewIfNeeded();
    await check(`lists-${size}`);
    await page.getByTestId('repair.desk.opening.kasbon').scrollIntoViewIfNeeded();
    await check(`lists-end-${size}`);

    // ── the same sheet again enters nothing twice ─────────────────────────────────────────────
    await page.getByTestId('repair.desk.opening.import').click();
    await page.getByTestId('repair.desk.openingImport.submit').click();
    await expect(dialog.getByTestId('repair.desk.openingImport.exists')).toContainText('(6)');
    await expect(page.getByRole('button', { name: 'Catat 0 data' })).toBeDisabled();
    await page.keyboard.press('Escape');

    // ── an entry made by mistake is cancelled, with why ───────────────────────────────────────
    await page
      .getByTestId('repair.desk.opening.bon')
      .getByRole('button', { name: /Ester Mandowen/ })
      .click();
    const cancel = page.getByTestId('repair.desk.openingCancel');
    await cancel.getByRole('button', { name: 'Batalkan catatan' }).click();
    await expect(cancel).toContainText('Tulis alasan dulu.');
    await page.getByTestId('repair.desk.openingCancel.reason').fill('Jumlahnya salah');
    await check(`cancel-${size}`);
    await cancel.getByRole('button', { name: 'Batalkan catatan' }).click();
    await expect(cancel).toHaveCount(0);
    await expect(page.getByTestId('repair.desk.opening.bon')).toContainText('Dibatalkan');
    await expect(page.getByTestId('repair.desk.opening.bon.standing')).toContainText('400.000');
    await check(`cancelled-${size}`);
  });
}

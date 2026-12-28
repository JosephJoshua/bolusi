// A drawer's day on the PC: the first cash asks to open it and is saved once it is counted, then
// Ganti kasir and Tutup kas, and the owner settling a shortage sees how the shift opened.
// Checked against the layout rules at the counter sizes. Screenshots go to e2e/artifacts/drawer-day/.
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
const ARTIFACTS = path.join(import.meta.dirname, 'artifacts', 'drawer-day');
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
  test(`a drawer is opened, handed over and closed at ${String(width)}×${String(height)}`, async () => {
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
    const nav = async (name: string): Promise<void> => {
      await navButton(page, name).first().click();
    };
    await page.getByTestId('desktop.person').click();
    await page.getByRole('menuitem', { name: 'Andi Pratama' }).click();
    await expect(page.getByTestId('desktop.person')).toContainText('Andi');
    await nav('Pengaturan');
    await page.getByRole('button', { name: 'Metode pembayaran' }).click();
    await page.getByTestId('money.desk.methods.addDrawer').click();
    await page.getByTestId('money.desk.drawerForm.name').fill('Laci aksesoris');
    await page.getByTestId('money.desk.drawerForm.submit').click();
    await expect(page.getByTestId('money.desk.drawerForm')).toHaveCount(0);

    await nav('Kas');
    await page
      .getByTestId('money.desk.kas.drawers')
      .getByRole('radio', { name: 'Laci aksesoris' })
      .click();
    const count = page.getByTestId('money.desk.kas.count');
    await expect(count).toContainText('Buka kas');
    await check(`kas-unopened-${size}`);

    await page.getByRole('button', { name: 'Terima pembayaran' }).first().click();
    const receive = page.getByTestId('money.desk.receive');
    await receive.getByText('Tunai', { exact: true }).first().click();
    await page.getByTestId('money.desk.receive.submit').click();
    await expect(page.getByTestId('money.desk.openFirst')).toBeVisible();
    await check(`ask-${size}`);
    // Escape backs out: the payment is still there, not saved.
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('money.desk.openFirst')).toHaveCount(0);
    await page.getByTestId('money.desk.receive.submit').click();
    await page.getByTestId('money.desk.openFirst.confirm').click();
    await check(`open-${size}`);
    await page.getByTestId('money.desk.count.counted').fill('100000');
    await page.getByTestId('money.desk.count.submit').click();
    await expect(page.getByTestId('money.desk.count')).toHaveCount(0);
    await expect(receive).toHaveCount(0);
    await expect(count).toContainText('Tutup kas');
    await check(`kas-open-${size}`);

    await page.getByTestId('money.desk.kas.count.handover').click();
    await check(`handover-${size}`);
    await page.keyboard.press('Escape');
    await count.click();
    await page.getByTestId('money.desk.count.counted').fill('80000');
    await page.getByTestId('money.desk.count.note').fill('Salah kembalian');
    await page.getByTestId('money.desk.count.submit').click();
    await expect(count).toContainText('Hitung ulang');
    await check(`kas-closed-${size}`);
    await page.getByTestId('money.desk.kas.settle').click();
    await expect(page.getByTestId('money.desk.settle.shift')).toContainText('Pas');
    await check(`settle-${size}`);
  });
}

// Kas on the PC shows every drawer's difference still to settle, not only this PC's drawer's: an
// owner settles another drawer's there and the PC keeps its own. Checked against the layout rules at
// the counter sizes. Screenshots go to e2e/artifacts/kas-drawers/.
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
const ARTIFACTS = path.join(import.meta.dirname, 'artifacts', 'kas-drawers');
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
  test(`another drawer's difference shows on Kas at ${String(width)}×${String(height)}`, async () => {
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
    // An owner lands on Beranda.
    await expect(page.getByTestId('desktop.person')).toContainText('Andi');

    await nav('Pengaturan');
    await page.getByRole('button', { name: 'Metode pembayaran' }).click();
    await page.getByTestId('money.desk.methods.addDrawer').click();
    await page.getByTestId('money.desk.drawerForm.name').fill('Laci aksesoris');
    await page.getByTestId('money.desk.drawerForm.cashOutLimit').fill('500000');
    await page.getByTestId('money.desk.drawerForm.submit').click();
    await expect(page.getByTestId('money.desk.drawerForm')).toHaveCount(0);

    await nav('Kas');
    const drawers = page.getByTestId('money.desk.kas.drawers');
    await drawers.getByRole('radio', { name: 'Laci aksesoris' }).click();
    await page.getByTestId('money.desk.kas.count').click();
    await page.getByTestId('money.desk.count.counted').fill('25000');
    await page.getByTestId('money.desk.count.note').fill('Uang receh terselip');
    await page.getByTestId('money.desk.count.submit').click();
    await expect(page.getByTestId('money.desk.count')).toHaveCount(0);
    await drawers.getByRole('radio', { name: 'Laci utama' }).click();
    const differences = page.getByTestId('money.desk.kas.differences');
    await expect(differences).toContainText('Laci aksesoris');
    await differences.scrollIntoViewIfNeeded();
    await check(`kas-other-drawer-${size}`);
    await differences.getByRole('button', { name: 'Selesaikan' }).last().click();
    await expect(page.getByTestId('money.desk.settle.drawer')).toHaveText('Laci aksesoris');
    await page.getByTestId('money.desk.settle.reason').fill('Dicatat sebagai lebih');
    await check(`settle-other-drawer-${size}`);
    await page.getByTestId('money.desk.settle.submit').click();
    await expect(page.getByTestId('money.desk.settle')).toHaveCount(0);
    await expect(drawers.getByRole('radio', { name: 'Laci utama' })).toHaveAttribute(
      'aria-checked',
      'true',
    );

    // A supplier is paid from either drawer.
    await openPlace(page, 'Barang');
    await navButton(page, 'Belanja').first().click();
    await page.getByTestId('purchasing.desk.views.bills').click();
    await page.getByTestId('purchasing.desk.billFilter.overdue').click();
    await page
      .getByTestId('purchasing.desk.bills')
      .getByText(/INV\/\u2060?MP\/\u2060?2611(?!-)/)
      .first()
      .click();
    await page.getByTestId('purchasing.desk.bill.pay').click();
    await page.getByTestId('purchasing.desk.pay').getByText('Laci aksesoris').click();
    await check(`pay-supplier-other-drawer-${size}`);
  });
}

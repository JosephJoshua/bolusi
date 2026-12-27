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
    // The counter counts blind, so Uang saat ini gives them the accounts and no drawer.
    await nav('Kas');
    await page.getByTestId('money.desk.kas.tabs.positions').click();
    await expect(page.getByTestId('money.desk.positions')).toContainText('QRIS BCA');
    await expect(page.getByTestId('money.desk.positions.drawers')).toHaveCount(0);
    await check(`positions-blind-${size}`);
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
    // Its first count is what it started with: no reason asked, nothing to settle.
    await page.getByTestId('money.desk.kas.count').click();
    await page.getByTestId('money.desk.count.counted').fill('500000');
    await expect(page.getByTestId('money.desk.count')).toContainText('Uang awal laci');
    await check(`count-opening-${size}`);
    await page.getByTestId('money.desk.count.submit').click();
    await expect(page.getByTestId('money.desk.count')).toHaveCount(0);
    await expect(page.getByTestId('money.desk.kas.moves')).toContainText('Uang awal laci');
    await check(`kas-opening-${size}`);
    await page.getByTestId('money.desk.kas.count').click();
    await page.getByTestId('money.desk.count.counted').fill('525000');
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

    // Cash moved between them: typed as the shop says it, and its cancel names both drawers.
    await page.getByTestId('money.desk.kas.move').click();
    const move = page.getByTestId('money.desk.move');
    await move.getByText('Pindah laci', { exact: true }).click();
    const amount = page.getByTestId('money.desk.move.amount');
    await amount.pressSequentially('1,5');
    await expect(amount).toHaveValue('1,5');
    await expect(page.getByTestId('money.desk.move.submit')).toBeDisabled();
    await amount.fill('');
    await amount.pressSequentially('75rb');
    await expect(amount).toHaveValue('75.000');
    await page.getByTestId('money.desk.move.reason').fill('Uang kembalian');
    await page.getByTestId('money.desk.move.submit').click();
    await expect(move).toHaveCount(0);
    await page.getByTestId('money.desk.kas.tabs.history').click();
    await page.getByTestId('money.desk.history').getByText('Uang kembalian').first().click();
    await page
      .getByRole('button', { name: /^Batalkan/ })
      .last()
      .click();
    const cancel = page.getByTestId('money.desk.void');
    await expect(cancel).toContainText('Laci utama ke Laci aksesoris');
    await expect(cancel).not.toContainText('Akun lain');
    await check(`cancel-transfer-${size}`);
    await page.keyboard.press('Escape');
    await expect(cancel).toHaveCount(0);

    // The drawer holds that cash, so it cannot be switched off, nor renamed after the other.
    await nav('Pengaturan');
    await page.getByRole('button', { name: 'Metode pembayaran' }).click();
    await page.getByTestId('money.desk.methods').getByText('Laci aksesoris').first().click();
    const drawerForm = page.getByTestId('money.desk.drawerForm');
    await page.getByTestId('money.desk.drawerForm.name').fill('Laci utama');
    await drawerForm.getByText('Aktif', { exact: true }).click();
    await expect(drawerForm).toContainText('Laci ini masih berisi');
    await expect(page.getByTestId('money.desk.drawerForm.submit')).toBeDisabled();
    await check(`drawer-holds-cash-${size}`);
    await drawerForm.getByText('Aktif', { exact: true }).click();
    await page.getByTestId('money.desk.drawerForm.submit').click();
    await expect(drawerForm).toContainText('Sudah ada laci dengan nama ini.');
    await check(`drawer-refused-${size}`);
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: /^(Buang|Keluar)$/ }).click();
    await expect(drawerForm).toHaveCount(0);
    await nav('Kas');

    // The owner's own money into the bank account: no drawer is asked for.
    await page.getByTestId('money.desk.kas.move').click();
    await move.getByText('Modal dari pemilik', { exact: true }).click();
    await move.getByText('Transfer BRI', { exact: true }).click();
    await page.getByTestId('money.desk.move.amount').fill('5000000');
    await page.getByTestId('money.desk.move.reason').fill('Tambah modal');
    // Recorded late: on the day the bank lists it.
    await page.getByTestId('money.desk.move.day').click();
    await page.getByTestId('money.desk.move.day.month.previous').click();
    await page.getByTestId('money.desk.move.day.month.day.28').click();
    await check(`owner-in-bank-${size}`);
    await page.getByTestId('money.desk.move.submit').click();
    await expect(move).toHaveCount(0);

    // Its day in Riwayat, straight from the month.
    await page.getByTestId('money.desk.kas.tabs.history').click();
    await page.getByTestId('money.desk.history.day').click();
    await check(`history-pick-day-${size}`);
    await page.getByTestId('money.desk.history.day.month.previous').click();
    await page.getByTestId('money.desk.history.day.month.day.28').click();
    await expect(page.getByTestId('money.desk.history')).toContainText('Tambah modal');
    await check(`history-late-day-${size}`);

    // A loan's monthly instalment, set with the loan or on it.
    await page.getByTestId('money.desk.kas.tabs.positions').click();
    const loans = page.getByTestId('money.desk.books.loans');
    await loans.scrollIntoViewIfNeeded();
    await check(`loans-${size}`);
    await page.getByTestId('money.desk.books.loans.add').click();
    await check(`loan-form-${size}`);
    await page.keyboard.press('Escape');
    await loans.getByText('KUR BRI').click();
    await check(`loan-detail-${size}`);
    await page.getByTestId('money.desk.bookDetail.due').click();
    await page.getByTestId('money.desk.loanDue.dueDay').fill('12');
    await check(`loan-due-${size}`);
    await page.getByTestId('money.desk.loanDue.submit').click();
    await expect(page.getByTestId('money.desk.bookDetail')).toContainText(/12\s/);
    await page.keyboard.press('Escape');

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

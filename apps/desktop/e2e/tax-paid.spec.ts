// PPh final on the PC: with tax on, Pajak lists each finished month to pay; the owner records one as
// paid from the bank, sees it paid, and takes it back. Checked against the layout rules at the
// counter sizes. Screenshots go to e2e/artifacts/tax-paid/.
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
import { NOON_DEMO } from './noon.js';
import { shoot } from './shoot.js';
import { toBoard } from './sidebar.js';
import { openReport } from './report-tab.js';

const DATA_DIR = mkdtempSync(path.join(tmpdir(), 'bolusi-e2e-'));
const ARTIFACTS = path.join(import.meta.dirname, 'artifacts', 'tax-paid');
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
  test(`an owner records a month’s PPh final as paid at ${String(width)}×${String(height)}`, async () => {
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
    await page.clock.install({ time: NOON_DEMO });
    await page.reload();
    await toBoard(page);
    const size = `${String(width)}x${String(height)}`;
    await page.getByTestId('desktop.person').click();
    await page.getByRole('menuitem', { name: 'Andi Pratama' }).click();
    // An owner lands on Beranda.
    await expect(page.getByTestId('desktop.person')).toContainText('Andi');

    await page.getByTestId('nav.reports').click();
    await openReport(page, 'Pajak');
    await page.getByTestId('desktop.reports.tax.on').click();
    await page.getByTestId('desktop.reports.tax.form.personalPt').click();
    await page.getByTestId('desktop.reports.tax.save').click();
    const list = page.getByTestId('money.desk.taxPayments');
    await expect(list).toContainText(/Lewat|Batas/);
    await check(`to-pay-${size}`);

    const pay = list.locator('[data-testid$=".pay"]').first();
    const id = (await pay.getAttribute('data-testid'))!.replace('.pay', '');
    await pay.click();
    await page.getByTestId('money.desk.bookForm').getByText('Transfer BRI').click();
    await check(`form-${size}`);
    await page.getByTestId('money.desk.bookForm').getByText('Catat pembayaran').click();
    await expect(page.getByTestId(id)).toContainText('Dibayar');
    await check(`paid-${size}`);

    await page.getByTestId(`${id}.cancel`).click();
    await page.getByTestId('money.desk.bookVoid.reason').fill('Salah bulan');
    await check(`cancel-${size}`);
    await page
      .getByTestId('money.desk.bookVoid')
      .getByRole('button', { name: 'Batalkan pembayaran PPh' })
      .click();
    await expect(page.getByTestId(`${id}.pay`)).toBeVisible();
  });
}

// Gaji on the PC early in January over the demo: December is still the month to pay, stays on show
// once paid, and January waits in "Lainnya". Screenshots go to e2e/artifacts/pay-month/.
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
const ARTIFACTS = path.join(import.meta.dirname, 'artifacts', 'pay-month');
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

/** The 2nd of January, noon at the store. */
const JANUARY = Date.parse('2027-01-02T03:00:00Z');

for (const [width, height] of [
  [1024, 520],
  [1366, 768],
] as const) {
  test(`December paid in January at ${String(width)}×${String(height)}`, async () => {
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
    await page.clock.install({ time: JANUARY });
    await page.reload();
    await toBoard(page);
    await page.getByTestId('desktop.person').click();
    await page.getByRole('menuitem', { name: 'Yosua Wonda' }).click();
    // An owner lands on Beranda.
    await expect(page.getByTestId('desktop.person')).toContainText('Yosua');
    const size = `${String(width)}x${String(height)}`;
    const id = 'pay.desk.person';

    await openPlace(page, 'Tim');
    await navButton(page, 'Gaji').first().click();
    await expect(page.getByTestId('pay.desk.month')).toHaveText('Januari 2027');
    await page.getByTestId('pay.desk.table').getByText('Budi Santoso').first().click();
    await page.getByTestId(`${id}.more`).click();
    await page.getByRole('menuitem', { name: /Batalkan.*Desember 2026/ }).click();
    await page.getByTestId('pay.desk.undo.reason').fill('Belum diterima');
    await page.getByTestId('pay.desk.undo.submit').click();

    await expect(page.getByTestId(`${id}.summary`)).toContainText('Desember 2026');
    await expect(page.getByTestId('pay.desk.month')).toHaveText('Desember 2026');
    await check(`${size}-december-unpaid`);
    await page.getByTestId(`${id}.more`).click();
    await expect(page.getByRole('menuitem', { name: 'Bayar gaji Januari 2027' })).toBeVisible();
    await check(`${size}-other-month`);
    await page.keyboard.press('Escape');
    // A raise saved before December is paid leaves December at its own salary, to choose from.
    await page.getByTestId(`${id}.setTerms`).click();
    await page.getByTestId('pay.desk.terms.salary').fill('9000000');
    await page.getByTestId('pay.desk.terms.submit').click();
    await expect(page.getByTestId('pay.desk.terms')).toHaveCount(0);
    await page.getByTestId(`${id}.pay`).click();
    await expect(page.getByTestId('pay.desk.payout.salaries')).toContainText('9.000.000');
    await expect(page.getByTestId('pay.desk.payout')).toContainText('Desember 2026');
    await check(`${size}-pay-december`);
    await page.getByTestId('pay.desk.payout.submit').click();
    await expect(page.getByTestId('toast').last()).toContainText('Desember 2026');
    await expect(page.getByTestId(`${id}.paidOn`)).toBeVisible();
    await expect(page.getByTestId(`${id}.summary`)).toContainText('Desember 2026');
    await expect(page.getByTestId(`${id}.pay`)).toHaveCount(0);
    await check(`${size}-december-paid`);
    await page.getByTestId(`${id}.slip`).click();
    await expect(page.getByTestId('pay.desk.slip')).toContainText('Desember 2026');
    await check(`${size}-slip`);
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('pay.desk.slip')).toHaveCount(0);

    // Someone who left on 26 December: their days are filled in, and the whole month is one click.
    await page.getByTestId('pay.desk.table').getByText('Yohan Tabuni').first().click();
    await page.getByTestId(`${id}.pay`).click();
    await expect(page.getByTestId('pay.desk.payout.partDays')).toBeVisible();
    await expect(page.getByTestId('pay.desk.payout.note')).toHaveValue(/hari kerja/);
    await check(`${size}-left-part`);
    await page.getByTestId('pay.desk.payout.part').click();
    await expect(page.getByTestId('pay.desk.payout.partDays')).toHaveCount(0);
    await check(`${size}-left-whole`);
  });
}

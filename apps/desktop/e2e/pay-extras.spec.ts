// THR and bonus on the PC over the demo: a person's holiday is set once, Perlu dicek reminds the
// owner, the THR is paid, and a bonus goes out with the month's pay. Screenshots go to
// e2e/artifacts/pay-extras/.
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
const ARTIFACTS = path.join(import.meta.dirname, 'artifacts', 'pay-extras');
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

/** The 20th of February, noon at the store: Idul Fitri 2027 is on 10 March. */
const FEBRUARY = Date.parse('2027-02-20T03:00:00Z');

for (const [width, height] of [
  [1024, 520],
  [1366, 768],
] as const) {
  test(`THR and bonus at ${String(width)}×${String(height)}`, async () => {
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
    await page.clock.install({ time: FEBRUARY });
    await page.reload();
    await toBoard(page);
    await page.getByTestId('desktop.person').click();
    await page.getByRole('menuitem', { name: 'Andi Pratama' }).click();
    await expect(page.getByTestId('desktop.person')).toContainText('Andi');
    const size = `${String(width)}x${String(height)}`;
    const id = 'pay.desk.person';
    const extras = page.getByTestId(`${id}.extras`);

    await openPlace(page, 'Tim');
    await navButton(page, 'Gaji').first().click();
    await check(`${size}-list-unset`);
    await page.getByTestId('pay.desk.setThr').click();
    await expect(page.getByTestId('pay.desk.thrTerms.holiday')).toBeVisible();
    await page.keyboard.press('Escape');
    await page.getByTestId('pay.desk.table').getByText('Budi Santoso').first().click();
    await extras.scrollIntoViewIfNeeded();
    await check(`${size}-unset`);
    await page.getByTestId(`${id}.extras.set`).click();
    await page.getByTestId('pay.desk.thrTerms.holiday').getByText('Idul Fitri').click();
    await page.getByTestId('pay.desk.thrTerms.startDay').click();
    await page.getByTestId('pay.desk.thrTerms.startDay.month.previousYear').click();
    await page.getByTestId('pay.desk.thrTerms.startDay.month.previousYear').click();
    await check(`${size}-terms-day`);
    await page.getByTestId('pay.desk.thrTerms.startDay.month.day.3').click();
    await check(`${size}-terms`);
    await page.getByTestId('pay.desk.thrTerms.submit').click();
    await expect(page.getByTestId(`${id}.extras.due`)).toBeVisible();
    await extras.scrollIntoViewIfNeeded();
    await check(`${size}-due`);

    await page.getByTestId('nav.attention').click();
    await page.getByTestId('repair.desk.attention.search').fill('THR');
    const all = page.getByTestId('repair.desk.attention.all');
    await expect(all.getByText(/THR\s+Budi/)).toBeVisible();
    await check(`${size}-attention`);
    await all.getByText(/THR\s+Budi/).click();
    await extras.scrollIntoViewIfNeeded();
    await page.getByTestId(`${id}.extras.payThr`).click();
    await check(`${size}-pay-thr`);
    await page.getByTestId('pay.desk.payThr.amount').fill('3500000');
    await page.getByTestId('pay.desk.payThr.note').fill('Tambahan untuk Lebaran');
    await check(`${size}-pay-thr-changed`);
    await page.getByTestId('pay.desk.payThr.submit').click();
    await expect(page.getByTestId(`${id}.extras.due`)).toHaveCount(0);

    await page.getByTestId(`${id}.extras.giveBonus`).click();
    await page.getByTestId('pay.desk.bonus.amount').fill('250000');
    await page.getByTestId('pay.desk.bonus.reason').fill('Penjualan terbaik');
    await check(`${size}-bonus-now`);
    await page
      .getByTestId('pay.desk.bonus.when')
      .getByText('Bersama gaji', { exact: true })
      .click();
    await check(`${size}-bonus-later`);
    await page.getByTestId('pay.desk.bonus.submit').click();
    await extras.scrollIntoViewIfNeeded();
    await check(`${size}-given`);
    await page.getByTestId(`${id}.pay`).click();
    await expect(page.getByTestId('pay.desk.payout')).toContainText('Bonus');
    await check(`${size}-payout`);
    await page.getByTestId('pay.desk.payout').getByText('Transfer BRI').click();
    await page.getByTestId('pay.desk.payout.submit').click();
    await expect(page.getByTestId(`${id}.paidOn`)).toBeVisible();
    await check(`${size}-paid`);
  });
}

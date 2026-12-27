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

/** The app at `time` in the store's demo, with the owner on. */
async function launchAt(time: number, width: number, height: number): Promise<void> {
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
  await page.clock.install({ time });
  await page.reload();
  await toBoard(page);
  await page.getByTestId('desktop.person').click();
  await page.getByRole('menuitem', { name: 'Andi Pratama' }).click();
  await expect(page.getByTestId('desktop.person')).toContainText('Andi');
}

/** The 29th of December, noon at the store. */
const YEAR_END = Date.parse('2026-12-29T03:00:00Z');

for (const [width, height] of [
  [1024, 520],
  [1366, 768],
] as const) {
  test(`THR and bonus at ${String(width)}×${String(height)}`, async () => {
    await launchAt(FEBRUARY, width, height);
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

  test(`Gaji says what a step leaves at ${String(width)}×${String(height)}`, async () => {
    await launchAt(YEAR_END, width, height);
    const size = `${String(width)}x${String(height)}-year-end`;
    const id = 'pay.desk.person';
    const table = page.getByTestId('pay.desk.table');
    const toast = page.getByTestId('toast').last();
    await openPlace(page, 'Tim');
    await navButton(page, 'Gaji').first().click();

    // One digit after the comma, never dropped.
    await page.getByTestId('pay.desk.more').click();
    await page.getByRole('menuitem', { name: 'Atur komisi toko' }).click();
    await page.getByTestId('pay.desk.storeCommission.percent').fill('7,5');
    await expect(page.getByTestId('pay.desk.storeCommission.percent')).toHaveValue('7,5');
    await check(`${size}-percent-comma`);
    await page.getByTestId('pay.desk.storeCommission.submit').click();
    await expect(page.getByTestId('pay.desk.rate')).toContainText(
      'Komisi teknisi 7,5% dari untung',
    );

    // F2 with a person open is for that person, and counts what they owe already.
    await table.getByText('Siti Rahayu').first().click();
    await expect(page.getByTestId(id)).toBeVisible();
    for (const reason of ['Bensin', 'Sekolah anak']) {
      await page.keyboard.press('F2');
      await expect(page.getByTestId('pay.desk.kasbon')).toContainText('Kasbon Siti Rahayu');
      await page.getByTestId('pay.desk.kasbon.amount').fill('200000');
      await page.getByTestId('pay.desk.kasbon.installment').fill('100000');
      await page.getByTestId('pay.desk.kasbon.reason').fill(reason);
      await expect(page.getByTestId('pay.desk.kasbon.plan')).toContainText('Total kasbon');
      if (reason === 'Bensin') await check(`${size}-kasbon`);
      await page.getByTestId('pay.desk.kasbon.submit').click();
      await expect(page.getByTestId('pay.desk.kasbon')).toHaveCount(0);
    }
    await page.getByTestId(`${id}.more`).click();
    await expect(page.getByRole('menuitem', { name: /Sekolah anak/ })).toBeVisible();
    await check(`${size}-two-kasbon`);
    await page.getByRole('menuitem', { name: /Batalkan kasbon.*Bensin/ }).click();
    await expect(page.getByTestId('pay.desk.undo.person')).toContainText('Siti');
    await expect(page.getByTestId('pay.desk.undo.note')).toContainText('Bensin');
    await check(`${size}-cancel-kasbon`);
    await page.keyboard.press('Escape');

    // What comes off each month, changed for good; then written off, and owed again.
    await page.getByTestId(`${id}.more`).click();
    await page.getByRole('menuitem', { name: 'Ubah cicilan kasbon' }).click();
    await page.getByTestId('pay.desk.cut.amount').fill('150000');
    await expect(page.getByTestId('pay.desk.cut.plan')).toContainText('Lunas');
    await check(`${size}-kasbon-cut`);
    await page.getByTestId('pay.desk.cut.submit').click();
    await expect(toast).toContainText('Cicilan kasbon diubah');
    await page.getByTestId(`${id}.more`).click();
    await page.getByRole('menuitem', { name: 'Bebaskan sisa kasbon' }).click();
    await page.getByTestId('pay.desk.undo.reason').fill('Akan keluar');
    await page.getByTestId('pay.desk.undo.submit').click();
    await page.getByTestId(`${id}.more`).click();
    await page.getByRole('menuitem', { name: /Tagih lagi kasbon/ }).click();
    await page.getByTestId('pay.desk.undo.reason').fill('Tidak jadi keluar');
    await check(`${size}-cancel-write-off`);
    await page.getByTestId('pay.desk.undo.submit').click();
    await expect(page.getByTestId(`${id}.kasbon`)).toContainText(/Rp\s150\.000/);

    // Commission by hand is asked about with the figure it leaves.
    await page.getByTestId(`${id}.more`).click();
    await page.getByRole('menuitem', { name: 'Koreksi komisi' }).click();
    await page.getByTestId('pay.desk.adjust.amount').fill('10000');
    await page.getByTestId('pay.desk.adjust.reason').fill('Garansi dikerjakan ulang');
    await page.getByTestId('pay.desk.adjust.submit').click();
    await expect(page.getByTestId('pay.desk.adjust.confirm')).toContainText('Kurangi komisi');
    await check(`${size}-adjust-confirm`);
    await page.getByTestId('pay.desk.adjust.confirm.confirm').click();
    await expect(toast).toContainText('Komisi diubah');

    // Once December is paid with PPh 21 on, money given now settles the year's tax again.
    await page.getByTestId('pay.desk.more').click();
    await page.getByRole('menuitem', { name: 'Atur BPJS dan PPh 21' }).click();
    await page.getByTestId('pay.desk.bpjs.taxOn').click();
    await page.getByTestId('pay.desk.bpjs.submit').click();
    // The months before it was on, so December settles the whole year.
    await page.getByTestId(`${id}.more`).click();
    await page.getByRole('menuitem', { name: 'Gaji sebelum PPh 21 aktif' }).click();
    await page.getByTestId('pay.desk.taxOpening.gross').fill('27500000');
    await check(`${size}-tax-opening`);
    await page.getByTestId('pay.desk.taxOpening.submit').click();
    await expect(toast).toContainText('Gaji sebelumnya disimpan');
    await page.getByTestId(`${id}.pay`).click();
    await page.getByTestId('pay.desk.payout').getByText('Uang pribadi pemilik').click();
    await page.getByTestId('pay.desk.payout.submit').click();
    await expect(page.getByTestId(`${id}.paidOn`)).toBeVisible();
    await expect(page.getByTestId(`${id}.taxYear`)).toContainText('Sudah final');
    await page.getByTestId(`${id}.taxYear`).scrollIntoViewIfNeeded();
    await check(`${size}-tax-year`);
    await page.getByTestId(`${id}.extras.giveBonus`).click();
    await page.getByTestId('pay.desk.bonus.amount').fill('250000');
    await page.getByTestId('pay.desk.bonus.reason').fill('Akhir tahun');
    await expect(page.getByText('Tidak ada PPh 21 yang dipotong')).toBeVisible();
    await page.getByTestId('pay.desk.bonus.amount').fill('90000000');
    await expect(page.getByTestId('pay.desk.bonus.pph21')).toBeVisible();
    await check(`${size}-bonus-year-settled-again`);
    await page.getByTestId('pay.desk.bonus.amount').fill('250000');
    await page.getByTestId('pay.desk.bonus.when').getByText('Bersama gaji').click();
    await page.getByTestId('pay.desk.bonus.submit').click();
    await expect(toast).toContainText(/Januari\s2027/);
  });
}

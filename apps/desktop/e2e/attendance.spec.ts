// Days off and forgotten clocks on the PC: Siti asks for the clock out she forgot, the owner approves
// it in Perlu dicek and finds it in Absensi, sets a week of her own, and adds and removes a clock.
// Each step is checked against the layout rules at the counter sizes. Screenshots go to
// e2e/artifacts/attendance/.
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

import { NOON_TODAY } from './noon.js';
import { navButton, openPlace, toBoard } from './sidebar.js';
import { shoot } from './shoot.js';

const DATA_DIR = mkdtempSync(path.join(tmpdir(), 'bolusi-e2e-'));
const ARTIFACTS = path.join(import.meta.dirname, 'artifacts', 'attendance');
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
  test(`days off and forgotten clocks at ${String(width)}×${String(height)}`, async () => {
    test.setTimeout(120_000);
    const env = { ...process.env, BOLUSI_DESKTOP_DEMO: '1', BOLUSI_DESKTOP_DATA_DIR: DATA_DIR };
    const args = ['--no-sandbox', '--use-fake-device-for-media-stream'];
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
    await page.clock.install({ time: NOON_TODAY });
    await page.reload();
    await toBoard(page);
    const size = `${String(width)}x${String(height)}`;

    // Absen asks about the day she never clocked out of.
    await page.getByTestId('desktop.person').click();
    await page.getByRole('menuitem', { name: 'Absen' }).click();
    const unclosed = page.getByTestId('pay.desk.clock.unclosed');
    await expect(unclosed).toBeVisible();
    await check(`unclosed-${size}`);
    await page.getByTestId('pay.desk.clock.unclosed.action').click();
    await expect(page.getByTestId('pay.desk.correction.submit')).toBeDisabled();
    await check(`forgot-${size}`);
    await page.getByTestId('pay.desk.correction.time').fill('17.10');
    await page.getByTestId('pay.desk.correction.note').fill('Lupa, langsung pulang');
    await page.getByTestId('pay.desk.correction.submit').click();
    await expect(page.getByTestId('pay.desk.clock.asks')).toContainText('jam 17.10');
    await expect(unclosed).toHaveCount(0);
    await check(`asked-${size}`);
    await page.keyboard.press('Escape');

    // Her own leave, asked from the same place.
    await page.getByTestId('desktop.person').click();
    await page.getByRole('menuitem', { name: 'Absen' }).click();
    await page.getByTestId('pay.desk.clock.askLeave').click();
    const ownLeave = page.getByTestId('pay.attendance.desk.leaveForm');
    await ownLeave.getByText('Besok', { exact: true }).click();
    await page.getByTestId('pay.attendance.desk.leaveForm.note').fill('Antar ibu ke rumah sakit');
    await check(`ask-leave-${size}`);
    await page.getByTestId('pay.attendance.desk.leaveForm.submit').click();
    await expect(page.getByTestId('pay.desk.clock.asks')).toContainText('1 hari');
    await check(`asked-leave-${size}`);
    await page.keyboard.press('Escape');

    // Switching people starts the demo over: in the busy store she has asked already. The owner finds
    // it in Perlu dicek and approves.
    await page.evaluate(() => window.localStorage.setItem('bolusi.demo.attention', 'busy=1'));
    await page.reload();
    await page.getByTestId('desktop.person').click();
    await page.getByRole('menuitem', { name: 'Andi Pratama' }).click();
    await page.getByTestId('nav.attention').click();
    await page.getByTestId('repair.desk.attention.search').fill('Siti');
    const requests = page.getByTestId('repair.desk.attention.all');
    // The search narrows the list as it is typed: the row may be drawn anew under it.
    await expect(async () => {
      await requests.getByText('Lupa absen').first().scrollIntoViewIfNeeded({ timeout: 1_000 });
    }).toPass();
    await check(`attention-${size}`);
    await requests.getByText('Lupa absen').first().click();
    const answer = page.getByTestId('approvals.desk.dialog');
    await expect(answer).toContainText('17.10');
    // What that day has already, which says whether the time can be right.
    await expect(answer).toContainText('Sudah tercatat hari itu: Masuk');
    await check(`decide-${size}`);
    await answer.getByRole('button', { name: 'Setujui', exact: true }).click();
    await expect(answer).toHaveCount(0);

    await openPlace(page, 'Tim');
    await navButton(page, 'Absensi').first().click();
    const table = page.getByTestId('pay.attendance.desk.table');
    await expect(table).toBeVisible();
    await expect(table.getByText('Belum absen pulang')).toHaveCount(0);
    await table.getByRole('row').filter({ hasText: '17.10' }).first().click();
    const day = page.getByTestId('pay.attendance.desk.day');
    await expect(day).toContainText('Ditambahkan oleh Andi Pratama');
    await check(`added-${size}`);
    await day.locator('[data-testid*=".dropClock."]').click();
    await check(`remove-${size}`);
    await page.getByRole('button', { name: 'Hapus', exact: true }).last().click();
    await expect(page.getByTestId('toast')).toContainText('dihapus');
    await table.getByText('Belum absen pulang').first().click();
    await check(`unclosed-day-${size}`);
    await page.getByTestId('pay.attendance.desk.day.addClock').click();
    await page.getByTestId('pay.desk.correction.time').fill('20.00');
    await page.getByTestId('pay.desk.correction.note').fill('Dilihat Andi waktu tutup toko');
    await check(`add-${size}`);
    await page.getByTestId('pay.desk.correction.submit').click();
    await expect(table.getByText('Belum absen pulang')).toHaveCount(0);

    // For someone without a row that day: picked by name.
    await page.getByTestId('pay.attendance.desk.more').click();
    await page.getByRole('menuitem', { name: 'Tambah absen' }).click();
    await check(`add-anyone-${size}`);
    await page.getByTestId('pay.desk.correction.people').getByText('Budi Santoso').click();
    await page.getByTestId('pay.desk.correction.time').fill('00.00');
    await page.getByTestId('pay.desk.correction.note').fill('HP mati');
    await check(`add-picked-${size}`);
    await page.getByTestId('pay.desk.correction.submit').click();
    await expect(page.getByTestId('toast')).toContainText('Absen Budi Santoso ditambahkan.');

    // Everyone's hours in the month.
    await page.getByTestId('pay.attendance.desk.more').click();
    await check(`more-${size}`);
    await page.getByRole('menuitem', { name: 'Jam kerja' }).click();
    await expect(page.getByTestId('pay.attendance.desk.hours.u-siti')).toContainText('hari');
    await check(`hours-${size}`);
    await page.getByTestId('pay.attendance.desk.hours.done').click();

    // Each person's week: the list, then one with a day off and a start of their own.
    await page.getByTestId('pay.attendance.desk.more').click();
    await page.getByRole('menuitem', { name: 'Jadwal karyawan' }).click();
    await expect(page.getByTestId('pay.desk.schedule.person.u-budi')).toContainText('Libur Minggu');
    await check(`schedules-${size}`);
    await page.getByTestId('pay.desk.schedule.person.u-siti').click();
    await page.getByTestId('pay.desk.schedule.form.off.mon').click();
    await page.getByTestId('pay.desk.schedule.form.mode').getByText('Berbeda per hari').click();
    await check(`schedule-per-day-${size}`);
    await page.getByTestId('pay.desk.schedule.form.mode').getByText('Jam sendiri').click();
    await page.getByTestId('pay.desk.schedule.form.time').fill('10.00');
    await check(`schedule-own-${size}`);
    await page.getByTestId('pay.desk.schedule.form.submit').click();
    await expect(page.getByTestId('pay.desk.schedule.person.u-siti')).toContainText(
      'Libur Senin · masuk 10.00',
    );
    await page.keyboard.press('Escape');

    // A day at the business's other store is not missing here, and an izin may be some hours.
    await page.getByText('Masuk di Toko Sanggeng').first().scrollIntoViewIfNeeded();
    await check(`other-store-${size}`);
    await page.getByTestId('pay.attendance.desk.leave').click();
    const leave = 'pay.attendance.desk.leaveForm';
    await page.getByTestId(`${leave}.people`).getByText('Siti Rahayu').click();
    await page.getByTestId(leave).getByText('Izin', { exact: true }).click();
    await page.getByTestId(`${leave}.span`).getByText('Beberapa jam').click();
    await page.getByTestId(`${leave}.fromTime`).fill('10.00');
    await page.getByTestId(`${leave}.toTime`).fill('12.30');
    await page.getByTestId(`${leave}.note`).fill('Antar anak ke puskesmas');
    await check(`leave-hours-${size}`);
  });
}

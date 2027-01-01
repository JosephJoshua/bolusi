// Jadwal on the PC: the owner reads the whole store's week, swaps one day, puts the store on shifts
// and sees the hours nobody is there for the repairs, records and removes leave from a day, and sets
// someone's whole week; a Manajer never changes their own. Each step is checked against the layout
// rules, down to a narrow window. Screenshots go to e2e/artifacts/schedule/.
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
import { openPlace, toBoard } from './sidebar.js';
import { shoot } from './shoot.js';

const ARTIFACTS = path.join(import.meta.dirname, 'artifacts', 'schedule');
const LADDER = Object.values(desktopType).map((style) => style.size);
const INSTALLED = process.env['BOLUSI_E2E_EXECUTABLE'];
const DESK = 'pay.week.desk';
// The demo's Monday is 30 November 2026.
const [MON, WED, SUN] = ['2026-11-30', '2026-12-02', '2026-12-06'];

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

async function openSchedule(width: number, height: number, who: string): Promise<void> {
  const env = {
    ...process.env,
    BOLUSI_DESKTOP_DEMO: '1',
    BOLUSI_DESKTOP_DATA_DIR: mkdtempSync(path.join(tmpdir(), 'bolusi-e2e-')),
  };
  app = await electron.launch(
    INSTALLED === undefined
      ? { args: ['--no-sandbox', `${import.meta.dirname}/..`], env }
      : { executablePath: INSTALLED, args: ['--no-sandbox'], env },
  );
  page = await app.firstWindow();
  page.on('dialog', (dialog) => void dialog.dismiss().catch(() => undefined));
  await page.setViewportSize({ width, height });
  await toBoard(page);
  await page.clock.install({ time: NOON_DEMO });
  await page.reload();
  await toBoard(page);
  await page.getByTestId('desktop.person').click();
  await page.getByRole('menuitem', { name: who }).click();
  await openPlace(page, 'Tim');
  await page.getByTestId('nav.schedule').click();
  await expect(page.getByTestId(`${DESK}.row.u-budi`)).toBeVisible();
}

const T = (id: string) => page.getByTestId(`${DESK}.${id}`);
const cell = (who: string, day: string) => T(`cell.${who}.${day}`);
const saved = (name: string) =>
  expect(page.getByText(`Jadwal ${name} disimpan.`).first()).toBeVisible();

for (const [width, height] of [
  [756, 700],
  [1024, 520],
  [1440, 800],
] as const) {
  test(`the store's week at ${String(width)}×${String(height)}`, async () => {
    test.setTimeout(120_000);
    const size = `${String(width)}x${String(height)}`;
    await openSchedule(width, height, 'Andi Pratama');

    // Budi has Sundays off, so the repairs have one fewer then.
    await expect(cell('u-budi', SUN)).toContainText('Libur');
    await check(`week-${size}`);

    // One Wednesday off: that date alone.
    await cell('u-budi', WED).click();
    await expect(T('day.submit')).toBeDisabled();
    await check(`day-${size}`);
    await T('day.status').getByText('Libur').click();
    // What was changed is saved or given up before going on to leave or the whole week.
    await expect(T('day.leave')).toBeDisabled();
    await expect(T('day.week')).toBeDisabled();
    await T('day.submit').click();
    await saved('Budi Santoso');
    await expect(cell('u-budi', WED)).toContainText('Hanya 2 Des');
    // With Maria off too, nobody is there for the repairs.
    await cell('u-maria', WED).click();
    await T('day.status').getByText('Libur').click();
    await T('day.submit').click();
    await saved('Maria Kogoya');
    await expect(T(`bare.repair.${WED}`)).toContainText('Tidak ada');
    await check(`uncovered-${size}`);
    // Opened again the day says what their week has, and goes back to it.
    await cell('u-budi', WED).click();
    await expect(T('day.usually')).toContainText('Biasanya masuk 08.00');
    await check(`day-swapped-${size}`);
    await T('day.status').getByText('Masuk').click();
    await T('day.submit').click();
    await expect(cell('u-budi', WED)).not.toContainText('Hanya');

    // The store goes on shifts: every Wednesday until 15.00, and the evening has nobody.
    await cell('u-budi', WED).click();
    await T('day.end.add').click();
    await T('day.end').fill('07.00');
    await expect(T('day.submit')).toBeDisabled();
    await check(`day-bad-end-${size}`);
    await T('day.end').fill('15.00');
    await T('day.scope').getByText('Setiap Rabu').click();
    await T('day.submit').click();
    await expect(cell('u-budi', WED)).toContainText('15.00');
    await expect(T(`bare.repair.${WED}`)).toContainText('22.00');
    await check(`shifts-${size}`);

    // A name opens the whole week; in a store on shifts it asks when they go home too.
    await T('person.u-siti').click();
    await expect(T('week.end')).toBeVisible();
    await check(`person-week-${size}`);
    await T('week.mode').getByText('Per hari').click();
    await T('week.end.mon').fill('07.00');
    await check(`person-week-bad-end-${size}`);
    await T('week.end.mon').fill('14.00');
    await check(`person-week-per-day-${size}`);
    await T('week.submit').click();
    await expect(cell('u-siti', MON)).toContainText('14.00');
    // A look at the other ways to set the start keeps the time each day has.
    await T('person.u-siti').click();
    await T('week.mode').getByText('Jam toko', { exact: true }).click();
    await T('week.mode').getByText('Per hari').click();
    await expect(T('week.end.mon')).toHaveValue('14.00');
    await expect(T('week.submit')).toBeDisabled();
    await page.keyboard.press('Escape');
    await expect(T('week.submit')).toHaveCount(0);

    // Leave recorded from the day, then seen and taken away from it.
    await cell('u-siti', WED).click();
    await T('day.leave').click();
    await page.getByTestId('pay.attendance.desk.leaveForm').getByText('Sakit').click();
    await check(`leave-${size}`);
    await page.getByTestId('pay.attendance.desk.leaveForm.submit').click();
    await expect(cell('u-siti', WED)).toContainText('Sakit');
    await cell('u-siti', WED).click();
    await expect(T('seen')).toContainText('Andi Pratama');
    await check(`leave-seen-${size}`);
    await T('seen.remove').click();
    await T('seen.removeConfirm.confirm').click();
    await expect(cell('u-siti', WED)).toContainText('08.00');

    // The week before is read, not changed; "Minggu ini" comes back.
    await T('previous').click();
    await expect(page.locator(`button[data-testid^="${DESK}.cell."]`)).toHaveCount(0);
    await check(`last-week-${size}`);
    await T('thisWeek').click();
    await expect(cell('u-budi', MON)).toBeVisible();
  });
}

test('a Manajer changes the others’ days, never their own', async () => {
  await openSchedule(1366, 768, 'Maria Kogoya');
  await expect(page.locator(`button[data-testid="${DESK}.cell.u-budi.${WED}"]`)).toBeVisible();
  await expect(cell('u-maria', WED)).toBeVisible();
  await expect(page.locator(`button[data-testid^="${DESK}.cell.u-maria."]`)).toHaveCount(0);
  await expect(T('person.u-maria')).toHaveCount(0);
  await check('manager');
});

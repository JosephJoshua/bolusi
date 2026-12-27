// "Janji" on the PC over the demo: the days ahead, one booking opened, a new one made, one who did
// not come booked again, and the customer taken in from their booking. Each screen is checked
// against the layout rules. Screenshots go to e2e/artifacts/bookings/.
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
import { toBoard } from './sidebar.js';

const DATA_DIR = mkdtempSync(path.join(tmpdir(), 'bolusi-e2e-'));
const ARTIFACTS = path.join(import.meta.dirname, 'artifacts', 'bookings');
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

// Noon at the store, so the hours still open today never depend on when the test runs.
const NOON = Date.UTC(2026, 6, 21, 3, 0, 0);

for (const [width, height] of [
  [1024, 520],
  [1366, 768],
] as const) {
  test(`bookings at ${String(width)}×${String(height)}`, async () => {
    const env = { ...process.env, BOLUSI_DESKTOP_DEMO: '1', BOLUSI_DESKTOP_DATA_DIR: DATA_DIR };
    const args = ['--no-sandbox'];
    app = await electron.launch(
      INSTALLED === undefined
        ? { args: [...args, `${import.meta.dirname}/..`], env }
        : { executablePath: INSTALLED, args, env },
    );
    page = await app.firstWindow();
    // Stands in for the OS: a real browser started here would outlive the app and hold it open.
    await app.evaluate(({ shell }) => {
      const opened: string[] = [];
      (globalThis as { opened?: string[] }).opened = opened;
      shell.openExternal = (url: string) => {
        opened.push(url);
        return Promise.resolve();
      };
    });
    page.on('dialog', (dialog) => void dialog.dismiss().catch(() => undefined));
    await page.setViewportSize({ width, height });
    await toBoard(page);
    await page.evaluate(() => window.localStorage.clear());
    await page.clock.install({ time: NOON });
    await page.reload();
    await toBoard(page);
    const size = `${String(width)}x${String(height)}`;
    const id = 'repair.desk.bookings';
    const tap = (name: string) => page.getByTestId(name).first().click();

    // The sidebar counts who still comes today and who waits for an answer.
    await expect(page.getByTestId('nav.bookings')).toContainText('3');
    await tap('nav.bookings');
    // One who asked on the store's page is proposed another time, then agreed to.
    await expect(page.getByTestId(id)).toContainText('Ruth Wanimbo');
    await check(`${size}-requests`);
    await page.getByText('Ruth Wanimbo').first().click();
    await check(`${size}-request`);
    await tap(`${id}.booking.propose`);
    await page.getByTestId(`${id}.propose`).getByText('Besok', { exact: true }).click();
    await tap(`${id}.propose.hour.15.00`);
    await check(`${size}-propose`);
    await tap(`${id}.propose.primary`);
    await expect(page.getByTestId(`${id}.booking.when`)).toHaveText('Besok jam 15.00');
    await check(`${size}-proposed`);
    await tap(`${id}.booking.confirm`);
    await expect(page.getByTestId(`${id}.booking.remind`)).toBeVisible();
    // Both answers were written to the customer: the other time, then that it is agreed.
    await expect
      .poll(() => app.evaluate(() => (globalThis as { opened?: string[] }).opened ?? []))
      .toEqual([
        expect.stringMatching(/^https:\/\/wa\.me\/6281355512308\?text=/),
        expect.stringMatching(/^https:\/\/wa\.me\/6281355512308\?text=/),
      ]);
    await tap(`${id}.booking.close`);

    // The page itself: anyone at the counter shows it, the owner replaces it or turns it off.
    await tap(`${id}.openLink`);
    await expect(page.getByTestId(`${id}.link.url`)).toContainText('/j/');
    await expect(page.getByTestId(`${id}.link.turnOff`)).toHaveCount(0);
    await tap(`${id}.link.close`);
    await page.getByTestId('desktop.person').click();
    await page.getByRole('menuitem', { name: 'Andi Pratama' }).click();
    await tap('nav.repair');
    await tap('nav.bookings');
    await tap(`${id}.openLink`);
    await expect(page.getByTestId(`${id}.link.url`)).toContainText('/j/');
    await check(`${size}-link`);
    await tap(`${id}.link.turnOff`);
    await check(`${size}-link-turn-off`);
    await tap(`${id}.link.confirm.confirm`);
    await expect(page.getByTestId(`${id}.link.off`)).toBeVisible();
    await check(`${size}-link-off`);
    await tap(`${id}.link.make`);
    await expect(page.getByTestId(`${id}.link.url`)).toBeVisible();
    await tap(`${id}.link.close`);

    await tap(`${id}.filter.upcoming`);
    await expect(page.getByTestId(id)).toContainText('Yohana Wenda');
    await check(`${size}-list`);

    await page.getByText('Yohana Wenda').first().click();
    await expect(page.getByTestId(`${id}.booking.when`)).toHaveText('Hari ini jam 14.00');
    await check(`${size}-booking`);
    await tap(`${id}.booking.close`);

    // The sparepart it needs is not here: the store it comes from is asked, then another is picked.
    await page.getByText('Markus Kogoya').first().click();
    await expect(page.getByTestId(`${id}.booking`)).toContainText('Belum ada');
    await check(`${size}-part-missing`);
    await tap(`${id}.booking.part.ask`);
    await expect(page.getByTestId(`${id}.booking`)).toContainText('Sedang ditunggu');
    await check(`${size}-part-asked`);
    await tap(`${id}.booking.part.pick`);
    await check(`${size}-part-pick`);
    await page
      .getByTestId(`${id}.booking.part.dialog`)
      .getByText('Konektor cas Type-C universal')
      .first()
      .click();
    await expect(page.getByTestId(`${id}.booking`)).toContainText('Sudah ada');
    await check(`${size}-part-here`);
    await tap(`${id}.booking.close`);

    // A new one, refused until its hour is picked and the customer is known.
    await tap(`${id}.new`);
    await tap(`${id}.form.primary`);
    await expect(page.getByTestId(`${id}.form`)).toContainText('Pilih jam datang.');
    await check(`${size}-form-problems`);
    // Another day: the month opens with none taken, and hours show once one is picked.
    await page.getByTestId(`${id}.form`).getByText('Hari lain', { exact: true }).click();
    await expect(page.getByTestId(`${id}.form.hour`)).toHaveCount(0);
    await check(`${size}-form-other-day`);
    await page.getByTestId(`${id}.form`).getByText('Besok', { exact: true }).click();
    await expect(page.getByTestId(`${id}.form.hour.10.00`)).toContainText('2 orang');
    await tap(`${id}.form.hour.11.00`);
    await check(`${size}-form-hours`);
    await page.getByTestId('repair.desk.intake.name').fill('Naomi Tabuni');
    await page.getByTestId('repair.desk.intake.phone').fill('081344229900');
    await page.getByTestId('repair.desk.intake.model').fill('Redmi 9');
    await page.getByTestId('repair.desk.intake.brand').fill('Xiaomi');
    await page.getByTestId('repair.desk.intake.complaint').fill('Layar gelap');
    await check(`${size}-form-filled`);
    await tap(`${id}.form.primary`);
    await expect(page.getByTestId(`${id}.form`)).toHaveCount(0);
    await expect(page.getByTestId(`${id}.booking.when`)).toHaveText('Besok jam 11.00');
    await expect(page.getByTestId(`${id}.booking`)).toContainText('Naomi Tabuni');
    await check(`${size}-saved`);

    // One who did not come is booked again for tomorrow.
    await tap(`${id}.filter.missed`);
    await page.getByText('Bernadus Yikwa').first().click();
    await check(`${size}-missed`);
    await tap(`${id}.booking.more`);
    await check(`${size}-missed-more`);
    await page.getByRole('menuitem', { name: 'Jadwalkan ulang' }).click();
    await page.getByTestId(`${id}.form`).getByText('Besok', { exact: true }).click();
    await tap(`${id}.form.hour.09.00`);
    await tap(`${id}.form.primary`);
    await expect(page.getByTestId(`${id}.booking.when`)).toHaveText('Besok jam 09.00');
    // The customer is told the new hour.
    await expect(page.getByTestId(`${id}.booking.tellMoved`)).toBeVisible();
    await check(`${size}-moved`);

    // The customer comes: the intake is filled in from the booking.
    await tap(`${id}.booking.close`);
    await tap(`${id}.act.b-1`);
    await expect(page.getByTestId('repair.desk.intake.name')).toHaveValue('Yohana Wenda');
    await expect(page.getByTestId('repair.desk.intake.booking')).toBeVisible();
    await check(`${size}-intake`);
  });
}

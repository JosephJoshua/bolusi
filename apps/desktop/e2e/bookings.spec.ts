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
    page.on('dialog', (dialog) => void dialog.dismiss().catch(() => undefined));
    await page.setViewportSize({ width, height });
    await page.getByTestId('repair.desk.board').waitFor();
    await page.evaluate(() => window.localStorage.clear());
    await page.clock.install({ time: NOON });
    await page.reload();
    await page.getByTestId('repair.desk.board').waitFor();
    const size = `${String(width)}x${String(height)}`;
    const id = 'repair.desk.bookings';
    const tap = (name: string) => page.getByTestId(name).first().click();

    // The sidebar counts who still comes today.
    await expect(page.getByTestId('nav.bookings')).toContainText('2');
    await tap('nav.bookings');
    await expect(page.getByTestId(id)).toContainText('Yohana Wenda');
    await check(`${size}-list`);

    await page.getByText('Yohana Wenda').first().click();
    await expect(page.getByTestId(`${id}.booking.when`)).toHaveText('Hari ini jam 14.00');
    await check(`${size}-booking`);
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

    // The customer comes: the intake is filled in from the booking.
    await tap(`${id}.booking.close`);
    await tap(`${id}.act.b-1`);
    await expect(page.getByTestId('repair.desk.intake.name')).toHaveValue('Yohana Wenda');
    await expect(page.getByTestId('repair.desk.intake.booking')).toBeVisible();
    await check(`${size}-intake`);
  });
}

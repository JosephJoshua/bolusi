// "Jam buka toko" on the PC over the demo: the week and the closed dates an owner sets, and the
// bookings already made for a day the store then closes. Screenshots go to e2e/artifacts/store-hours/.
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
const ARTIFACTS = path.join(import.meta.dirname, 'artifacts', 'store-hours');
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
  test(`the store hours at ${String(width)}×${String(height)}`, async () => {
    test.setTimeout(120_000);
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
    // Tuesday 21 July 2026, noon at the store.
    await page.clock.install({ time: Date.UTC(2026, 6, 21, 3, 0, 0) });
    await page.reload();
    await toBoard(page);
    const size = `${String(width)}x${String(height)}`;
    const id = 'repair.desk.storeHours';
    const tap = (name: string) => page.getByTestId(name).first().click();

    await tap('desktop.person');
    await page.getByRole('menuitem', { name: 'Andi Pratama' }).click();
    await tap('nav.settings');
    await tap('desktop.settings.nav.storeHours');
    await expect(page.getByTestId(`${id}.none`)).toBeVisible();
    await check(`week-${size}`);
    await tap(`${id}.closed.sun`);
    await page.getByTestId(`${id}.all.close`).fill('8.00');
    await page.getByRole('button', { name: 'Simpan jam buka' }).click();
    await expect(page.getByTestId(id)).toContainText(/Minimal 1\sjam setelah buka/);
    await check(`bad-order-${size}`);
    await page.getByTestId(`${id}.all.close`).fill('20.30');
    await page.getByTestId(`${id}.mode`).getByText('Berbeda per hari').click();
    await expect(page.getByTestId(`${id}.sun.open`)).toHaveCount(0);
    await page.getByTestId(`${id}.fri.open`).fill('13.00');
    await check(`per-day-${size}`);
    await page.getByRole('button', { name: 'Simpan jam buka' }).click();
    await expect(page.getByTestId('toast')).toContainText('Jam buka toko disimpan.');
    // From the top: the fixed bar would otherwise cover half a row of fields.
    await page.getByTestId(`${id}.closed.mon`).scrollIntoViewIfNeeded();
    await check(`saved-${size}`);

    // Two customers come at 10.00 tomorrow.
    await tap(`${id}.add`);
    await check(`closure-empty-${size}`);
    await tap(`${id}.closure.from`);
    await tap(`${id}.closure.from.month.day.22`);
    await page.getByTestId(`${id}.closure.note`).fill('Acara keluarga');
    await expect(page.getByTestId(`${id}.closure.affected`)).toBeVisible();
    await check(`closure-${size}`);
    await page.getByRole('button', { name: 'Simpan tanggal tutup' }).click();
    await expect(page.getByTestId(`${id}.closure.2026-07-22`)).toContainText('Acara keluarga');
    await expect(page.getByTestId(`${id}.booked`)).toBeVisible();
    await page.getByTestId(`${id}.closure.2026-07-22`).scrollIntoViewIfNeeded();
    await page.getByTestId('toast').getByRole('button').first().click();
    await check(`closures-${size}`);
    await tap(`${id}.remove.2026-07-22`);
    await check(`remove-${size}`);
    await page.getByTestId(`${id}.removing`).getByRole('button', { name: 'Kembali' }).click();

    await tap('nav.repair');
    await tap('nav.bookings');
    await tap('repair.desk.bookings.filter.upcoming');
    await expect(page.getByTestId('repair.desk.bookings')).toContainText('Toko tutup');
    await check(`bookings-${size}`);
    await page.getByText('Nurhayati Saleh').first().click();
    await expect(page.getByTestId('repair.desk.bookings.booking.remind')).toContainText('Hubungi');
    await check(`booking-${size}`);
  });
}

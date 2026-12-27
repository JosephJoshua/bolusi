// What the counter already knows, said while a phone is taken in on the PC, over the demo: the
// customer whose name is typed, their booking, a phone still in the store and an empty price; then a
// phone that went home unrepaired on the board. Each screen is checked against the layout rules.
// Screenshots go to e2e/artifacts/intake-known/.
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

import { toBoard } from './sidebar.js';
import { shoot } from './shoot.js';

const DATA_DIR = mkdtempSync(path.join(tmpdir(), 'bolusi-e2e-'));
const ARTIFACTS = path.join(import.meta.dirname, 'artifacts', 'intake-known');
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

// Noon at the store, so the bookings of today are the demo's.
const NOON = Date.UTC(2026, 6, 21, 3, 0, 0);

for (const [width, height] of [
  [1024, 640],
  [1366, 768],
] as const) {
  test(`what intake already knows at ${String(width)}×${String(height)}`, async () => {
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
    await page.clock.install({ time: NOON });
    await page.reload();
    await toBoard(page);
    const size = `${String(width)}x${String(height)}`;
    const id = 'repair.desk.intake';
    const field = (name: string) => page.getByTestId(`${id}.${name}`);

    await page.keyboard.press('F2');
    await page.getByTestId(id).waitFor();
    // Their number has an open booking: what was typed stays, the rest comes from it.
    await field('name').fill('Yohana');
    await field('phone').fill('081344556601');
    await expect(field('known.b-1')).toBeVisible();
    await check(`${size}-booking-offered`);
    await field('known.b-1.use').click();
    await expect(field('name')).toHaveValue('Yohana');
    await expect(field('model')).toHaveValue('Galaxy A14');
    await check(`${size}-booking-used`);
    // Not theirs after all: the phone it filled in leaves with it.
    await field('booking.drop').click();
    await expect(field('model')).toHaveValue('');

    await expect(field('complaint')).toHaveValue('');
    await field('model').fill('Galaxy A14');
    await field('complaint').fill('Layar retak');
    await field('repairTypes').getByText('Ganti layar', { exact: true }).click();
    await field('name').fill('Yohanis Wenda');
    await field('phone').fill('');
    await field('imei').fill('356789100700077');
    await expect(field('stillHere')).toContainText('HP ini pernah masuk toko');
    await field('stillHere').scrollIntoViewIfNeeded();
    await check(`${size}-been-here`);
    await field('imei').fill('356789100700127');
    await expect(field('stillHere')).toContainText('HP ini masih di toko');
    await field('stillHere').scrollIntoViewIfNeeded();
    await check(`${size}-still-here`);
    await field('save').click();
    await expect(page.getByTestId(id)).toContainText('Isi keterangan dan harga.');
    await field('lines').scrollIntoViewIfNeeded();
    await check(`${size}-no-price`);

    await field('grade.screen').getByRole('radio', { name: 'Original' }).click();
    await field('line.0.description').fill('Ganti layar');
    await field('line.0.amount').fill('900000');
    await field('restOk').click();
    await field('photo.all').click();
    const camera = page.getByTestId('desktop.camera');
    for (let shot = 0; shot < 6; shot += 1) {
      await expect(camera.getByTestId('desktop.camera.shoot')).toBeEnabled();
      await camera.getByTestId('desktop.camera.shoot').click();
      await camera.getByTestId('desktop.camera.use').click();
    }
    await expect(camera).toBeHidden();
    // The name is on file: asked before a second customer is made.
    await field('save').click();
    await expect(field('same')).toBeVisible();
    await check(`${size}-same`);
    await field('notSame').click();
    await expect(field('same')).toHaveCount(0);
  });
}

test('a phone that went home unrepaired says so on the board and in the pane', async () => {
  const env = { ...process.env, BOLUSI_DESKTOP_DEMO: '1', BOLUSI_DESKTOP_DATA_DIR: DATA_DIR };
  app = await electron.launch(
    INSTALLED === undefined
      ? { args: ['--no-sandbox', `${import.meta.dirname}/..`], env }
      : { executablePath: INSTALLED, args: ['--no-sandbox'], env },
  );
  page = await app.firstWindow();
  await page.setViewportSize({ width: 1366, height: 768 });
  await toBoard(page);
  await page.getByTestId('repair.desk.board.views.more').click();
  await page.getByTestId('repair.desk.board.views.returned').click();
  await expect(page.getByTestId('repair.desk.board.ended').first()).toBeVisible();
  await check('returned');
  await page.getByText('K7Q-0007').first().click();
  await expect(page.getByTestId('repair.desk.ticket.ended')).toContainText('Dibatalkan');
  await check('returned-pane');
});

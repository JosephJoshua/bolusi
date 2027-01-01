// Profile photos on the PC: a person cuts their own from a file, avatars show it, and an owner takes
// away a colleague's. Checked against the layout rules at the counter sizes. Screenshots go to
// e2e/artifacts/person-photo/.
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

import { pointerAway } from './pointer.js';
import { shoot } from './shoot.js';
import { openPlace, toBoard } from './sidebar.js';

const ARTIFACTS = path.join(import.meta.dirname, 'artifacts', 'person-photo');
const LADDER = Object.values(desktopType).map((style) => style.size);
const INSTALLED = process.env['BOLUSI_E2E_EXECUTABLE'];

let app: ElectronApplication;

test.afterEach(async () => {
  await app
    .evaluate(({ app: electronApp }) => setImmediate(() => electronApp.exit(0)))
    .catch(() => undefined);
  await app.close().catch(() => undefined);
});

async function asOwner(width: number, height: number): Promise<Page> {
  const dataDir = mkdtempSync(path.join(tmpdir(), 'bolusi-e2e-'));
  const env = { ...process.env, BOLUSI_DESKTOP_DEMO: '1', BOLUSI_DESKTOP_DATA_DIR: dataDir };
  const args = ['--no-sandbox'];
  app = await electron.launch(
    INSTALLED === undefined
      ? { args: [...args, `${import.meta.dirname}/..`], env }
      : { executablePath: INSTALLED, args, env },
  );
  const page = await app.firstWindow();
  // Leaving a page with work open asks first, and the app may be gone before that is answered.
  page.on('dialog', (dialog) => void dialog.dismiss().catch(() => undefined));
  await page.setViewportSize({ width, height });
  await toBoard(page);
  await page.getByTestId('desktop.person').click();
  await page.getByRole('menuitem', { name: 'Andi Pratama' }).click();
  await page.getByTestId('nav.attention').waitFor();
  return page;
}

async function check(page: Page, name: string): Promise<void> {
  await pointerAway(page);
  await page.waitForTimeout(250);
  await shoot(page, { path: path.join(ARTIFACTS, `${name}.png`) });
  await expectCleanLayout(
    page,
    {
      ladder: LADDER,
      fontScale: 1,
      minTarget: 24,
      primaryFill: themeVariables()['--b-primary'] ?? '',
    },
    name,
  );
}

for (const [width, height] of [
  [1024, 520],
  [1366, 768],
] as const) {
  const size = `${String(width)}x${String(height)}`;

  test(`a person’s photo is cut, shown and taken away at ${size}`, async () => {
    test.setTimeout(120_000);
    const page = await asOwner(width, height);
    const picture = Buffer.from(
      await page.evaluate(() => {
        const canvas = document.createElement('canvas');
        canvas.width = 800;
        canvas.height = 500;
        const context = canvas.getContext('2d')!;
        const wall = context.createLinearGradient(0, 0, 800, 500);
        wall.addColorStop(0, '#c9dfe8');
        wall.addColorStop(1, '#2f6f8f');
        context.fillStyle = wall;
        context.fillRect(0, 0, 800, 500);
        context.fillStyle = '#8a5a3c';
        context.beginPath();
        context.arc(330, 240, 110, 0, Math.PI * 2);
        context.fill();
        return canvas.toDataURL('image/png').split(',')[1]!;
      }),
      'base64',
    );
    await page.getByTestId('desktop.person').click();
    await check(page, `menu-${size}`);
    await page.getByTestId('desktop.person.photo').click();
    const dialog = page.getByTestId('desktop.photo');
    await expect(dialog).toBeVisible();
    await check(page, `none-${size}`);

    const chooser = page.waitForEvent('filechooser');
    await page.getByTestId('desktop.photo.file').click();
    await (await chooser).setFiles({ name: 'saya.png', mimeType: 'image/png', buffer: picture });
    const crop = page.getByTestId('desktop.photo.crop');
    await expect(crop).toBeVisible();
    const frame = (await page.getByTestId('desktop.photo.crop.frame').boundingBox())!;
    await page.mouse.move(frame.x + 100, frame.y + 100);
    await page.mouse.down();
    await page.mouse.move(frame.x + 180, frame.y + 120, { steps: 4 });
    await page.mouse.up();
    await page.getByTestId('desktop.photo.crop.zoom').fill('2');
    await check(page, `crop-${size}`);
    await page.getByTestId('desktop.photo.crop.save').click();
    await expect(dialog.locator('img')).toBeVisible();
    await check(page, `set-${size}`);
    await dialog.getByRole('button', { name: 'Tutup' }).last().click();
    await expect(page.getByTestId('desktop.person').locator('img')).toBeVisible();

    await page.getByTestId('desktop.person').click();
    await page.getByTestId('desktop.person.photo').click();
    await page.getByTestId('desktop.photo.remove').click();
    await expect(dialog.locator('img')).toHaveCount(0);
    await dialog.getByRole('button', { name: 'Tutup' }).last().click();

    // An owner takes away a colleague's.
    // Karyawan is Tim's.
    await openPlace(page, 'Tim');
    await page.getByTestId('nav.team').click();
    await page.getByTestId('desktop.settings.nav.staff').click();
    await check(page, `staff-${size}`);
    await page.getByTestId('desktop.settings.staff.open.u-maria').click();
    const remove = page.getByTestId('desktop.staff.photo');
    await remove.scrollIntoViewIfNeeded();
    await check(page, `staff-form-${size}`);
    await remove.click();
    const confirm = page.getByTestId('desktop.staff.photo.confirm');
    await check(page, `staff-confirm-${size}`);
    await confirm.getByRole('button', { name: 'Hapus foto' }).click();
    await expect(remove).toHaveCount(0);
  });
}

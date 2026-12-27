// Files and places in chat on the PC: a saved video chosen, a document of every kind the chat sends,
// opening and saving what somebody sent, and a place that opens in Maps. Checked against the layout
// rules at the counter sizes. Screenshots go to e2e/artifacts/chat-files/.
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
import { toBoard } from './sidebar.js';

const ARTIFACTS = path.join(import.meta.dirname, 'artifacts', 'chat-files');
const LADDER = Object.values(desktopType).map((style) => style.size);
const INSTALLED = process.env['BOLUSI_E2E_EXECUTABLE'];

let app: ElectronApplication;

test.afterEach(async () => {
  await app
    .evaluate(({ app: electronApp }) => setImmediate(() => electronApp.exit(0)))
    .catch(() => undefined);
  await app.close().catch(() => undefined);
});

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
  test(`files and places in chat at ${String(width)}×${String(height)}`, async () => {
    test.setTimeout(120_000);
    const dataDir = mkdtempSync(path.join(tmpdir(), 'bolusi-e2e-'));
    const env = { ...process.env, BOLUSI_DESKTOP_DEMO: '1', BOLUSI_DESKTOP_DATA_DIR: dataDir };
    const args = ['--no-sandbox'];
    app = await electron.launch(
      INSTALLED === undefined
        ? { args: [...args, `${import.meta.dirname}/..`], env }
        : { executablePath: INSTALLED, args, env },
    );
    const page = await app.firstWindow();
    await page.setViewportSize({ width, height });
    await toBoard(page);
    const size = `${String(width)}x${String(height)}`;

    await page.getByTestId('nav.chat').click();
    const list = page.getByTestId('desktop.chat.list');
    const room = page.getByTestId('desktop.chat.room');

    // A sheet says its kind and size and is opened or saved with one press; a place says how sure
    // it is and opens in Maps, with no map drawn here.
    await list.getByText('Dewi Lestari').first().click();
    const sheet = room.getByTestId('desktop.chat.message').filter({ hasText: 'Isi kiriman' });
    await expect(sheet).toContainText('Excel');
    await sheet.getByRole('button', { name: 'Buka' }).scrollIntoViewIfNeeded();
    await check(page, `received-${size}`);
    await sheet.getByRole('button', { name: 'Simpan' }).click();
    await expect(sheet.getByText('File disimpan.')).toBeVisible();
    const place = room.getByTestId('desktop.chat.message').filter({ hasText: 'dijemput di sini' });
    await expect(place).toContainText('Bisa meleset sekitar 14 meter');
    await expect(place.locator('img')).toHaveCount(0);
    await place.getByRole('button', { name: 'Buka di Maps' }).scrollIntoViewIfNeeded();
    await check(page, `place-${size}`);
    await app.evaluate(({ shell }) => {
      const held = globalThis as unknown as { opened: string[] };
      held.opened = [];
      shell.openExternal = (url: string) => {
        held.opened.push(url);
        return Promise.resolve();
      };
    });
    await place.getByRole('button', { name: 'Buka di Maps' }).click();
    await expect
      .poll(() => app.evaluate(() => (globalThis as unknown as { opened: string[] }).opened.join()))
      .toBe('https://www.google.com/maps/search/?api=1&query=-0.876310,131.247820');

    // This PC cannot send its place, and offers a saved video and a document.
    await page.getByTestId('desktop.chat.photo.add').click();
    await expect(page.getByRole('menuitem', { name: 'Kirim lokasi' })).toHaveCount(0);
    await check(page, `sources-${size}`);
    await page.getByRole('menuitem', { name: 'Pilih video dari komputer' }).click();
    await expect(page.getByTestId('desktop.chat.staged')).toContainText('Video');
    await check(page, `video-staged-${size}`);
    await page.getByTestId('desktop.chat.composer.send').click();
    await expect(page.getByTestId('desktop.chat.staged')).toHaveCount(0);
    await expect(room.getByRole('button', { name: 'Putar video' })).toHaveCount(1);
    await check(page, `video-sent-${size}`);

    // A photo shown whole is opened and saved from there.
    await list.getByText('Teknisi Papua Barat').click();
    await room.getByRole('button', { name: 'Buka foto: 2 dari 5' }).click();
    const viewer = page.getByRole('dialog');
    await viewer.getByRole('button', { name: 'Simpan' }).click();
    await expect(viewer.getByText('File disimpan.')).toBeVisible();
    // The shared viewer draws over a see-through backdrop, which the layout rules cannot measure.
    await page.waitForTimeout(300);
    await shoot(page, { path: path.join(ARTIFACTS, `photo-viewer-${size}.png`) });
  });
}

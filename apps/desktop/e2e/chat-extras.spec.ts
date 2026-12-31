// What a chat on the PC offers around its messages: how a voice note is heard, and a recording heard
// before it is sent. Checked against the layout rules at the counter sizes. Screenshots go to
// e2e/artifacts/chat-extras/.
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
import { pointerAway } from './pointer.js';
import { shoot } from './shoot.js';
import { toBoard } from './sidebar.js';

const ARTIFACTS = path.join(import.meta.dirname, 'artifacts', 'chat-extras');
const LADDER = Object.values(desktopType).map((style) => style.size);
const INSTALLED = process.env['BOLUSI_E2E_EXECUTABLE'];

let app: ElectronApplication;

test.afterEach(async () => {
  await app
    .evaluate(({ app: electronApp }) => setImmediate(() => electronApp.exit(0)))
    .catch(() => undefined);
  await app.close().catch(() => undefined);
});

/** The demo at Chat, signed in as the owner. */
async function atChat(width: number, height: number): Promise<Page> {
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
  // Everything a chat holds is in one month: on the 1st its media would be split over two.
  await page.clock.install({ time: NOON_DEMO });
  await page.reload();
  await toBoard(page);
  await page.getByTestId('desktop.person').click();
  await page.getByRole('menuitem', { name: 'Andi Pratama' }).click();
  await page.getByTestId('nav.attention').waitFor();
  await page.getByTestId('nav.chat').click();
  await page.getByTestId('desktop.chat.notDoneSeen').click();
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

  test(`a voice note is heard as the person likes at ${size}`, async () => {
    test.setTimeout(120_000);
    const page = await atChat(width, height);
    await page.getByTestId('desktop.chat.list').getByText('Teknisi Papua Barat').click();
    const room = page.getByTestId('desktop.chat.room');
    const line = room.getByRole('slider', { name: 'Bagian pesan suara' }).first();
    await line.scrollIntoViewIfNeeded();
    const box = (await line.boundingBox())!;
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    await expect(line).toHaveValue(/^(4[89]|5[012])$/);
    // The installed app remembers the speed the test before this one chose.
    const speed = room.getByRole('button', { name: /^Kecepatan / }).first();
    await expect(async () => {
      if ((await speed.textContent()) !== '1x') await speed.click();
      await expect(speed).toHaveText('1x', { timeout: 500 });
    }).toPass();
    await speed.click();
    await expect(room.getByRole('button', { name: 'Kecepatan 1,5x' }).first()).toBeVisible();
    await expect(room.getByRole('switch', { name: 'Dengar di telinga' })).toHaveCount(0);
    await check(page, `voice-${size}`);

    await room.getByRole('button', { name: 'Rekam pesan suara' }).click();
    await page.waitForTimeout(1000);
    await check(page, `recording-${size}`);
    await page.getByTestId('desktop.chat.recordingAside').click();
    const held = page.getByTestId('desktop.chat.held');
    await held.getByRole('button', { name: 'Putar pesan suara' }).click();
    await held.getByRole('button', { name: 'Jeda' }).click();
    await check(page, `held-${size}`);
    await held.getByRole('button', { name: 'Hapus' }).click();
    await expect(held).toHaveCount(0);

    await room.getByRole('button', { name: 'Rekam pesan suara' }).click();
    await page.waitForTimeout(1000);
    await page.getByTestId('desktop.chat.recordingAside').click();
    await held.getByRole('button', { name: 'Kirim' }).click();
    await expect(held).toHaveCount(0);
    await expect(room.getByTestId('desktop.chat.message').last()).toContainText('1 detik');
  });

  test(`who a chat is with, its admins and what it holds at ${size}`, async () => {
    test.setTimeout(120_000);
    const page = await atChat(width, height);
    const list = page.getByTestId('desktop.chat.list');
    await list.getByText('Teknisi Papua Barat').click();
    await page.getByTestId('desktop.chat.info').click();
    const info = page.getByTestId('desktop.chat.infoDialog');
    await expect(info.getByText('Admin', { exact: true })).toHaveCount(2);
    await info.getByRole('button', { name: 'Pilihan untuk Eko Prasetyo' }).click();
    await check(page, `admin-menu-${size}`);
    await page.getByRole('menuitem', { name: 'Jadikan admin' }).click();
    await expect(info.getByText('Admin', { exact: true })).toHaveCount(3);
    await check(page, `group-info-${size}`);

    await page.getByTestId('desktop.chat.info.media').click();
    const media = page.getByTestId('desktop.chat.media');
    await expect(media.getByRole('button', { name: /^Video, / })).toBeVisible();
    await check(page, `media-${size}`);
    await media.getByRole('radio', { name: 'File' }).click();
    await expect(media.getByText('Daftar harga LCD Desember.pdf')).toBeVisible();
    await check(page, `files-${size}`);
    await media.getByRole('radio', { name: 'Link' }).click();
    await check(page, `links-${size}`);
    await media.getByRole('radio', { name: 'Foto dan video' }).click();
    // A tile opens the chat at its message.
    await media.getByRole('button', { name: /^Video, / }).click();
    await expect(media).toHaveCount(0);
    await expect(
      page.getByTestId('desktop.chat.room').getByText('Speakernya berbunyi seperti ini.'),
    ).toBeInViewport();

    await list.getByText('Ani Wijayanti', { exact: true }).click();
    await page.getByTestId('desktop.chat.info').click();
    await expect(info).toContainText('Jabatan');
    await check(page, `direct-info-${size}`);
  });
}

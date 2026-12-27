// What an open chat shows around its lines on the PC: where the unread messages start, who is there,
// the pinned messages, a message sent on, who has read one, and the wider choice of reactions.
// Checked against the layout rules at the counter sizes. Screenshots go to e2e/artifacts/chat-marks/.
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

const ARTIFACTS = path.join(import.meta.dirname, 'artifacts', 'chat-marks');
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
  test(`marks around a chat at ${String(width)}×${String(height)}`, async () => {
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
    await page.getByTestId('desktop.chat.notDoneSeen').click();
    const list = page.getByTestId('desktop.chat.list');
    const row = (name: string) => list.getByRole('listitem').filter({ hasText: name });
    const room = page.getByTestId('desktop.chat.room');

    // Who types shows in the list; a chat marked unread has a dot.
    await expect(row('Teknisi Papua Barat')).toContainText('Citra mengetik…');
    await expect(row('Dewi Lestari').getByTestId('desktop.chat.marked')).toBeVisible();
    await check(page, `list-${size}`);

    // Marked from the row: by its button, or by a right click.
    await row('Teknisi Papua Barat').hover();
    await row('Teknisi Papua Barat').getByTestId('desktop.chat.rowMore').click();
    await expect(page.getByTestId('desktop.chat.rowMark')).toHaveText('Tandai belum dibaca');
    await page.waitForTimeout(250);
    await shoot(page, { path: path.join(ARTIFACTS, `row-menu-${size}.png`) });
    await page.getByTestId('desktop.chat.rowMark').click();
    await expect(row('Teknisi Papua Barat').getByTestId('desktop.chat.marked')).toBeVisible();
    await row('Joseph').click({ button: 'right' });
    await expect(page.getByTestId('desktop.chat.rowMark')).toHaveText('Tandai sudah dibaca');
    await page.getByTestId('desktop.chat.rowMark').click();
    await expect(row('Joseph').getByTestId('desktop.chat.unread')).toHaveCount(0);

    // Opened with unread messages, the chat starts at the first of them.
    await list.getByText('Bolusi Sorong').click();
    await expect(room.getByTestId('desktop.chat.newLine')).toBeInViewport();
    await check(page, `new-line-${size}`);

    // Each press on the pins goes to the next one; a fourth pin asks which goes.
    const pins = page.getByTestId('desktop.chat.pinOpen');
    await expect(pins).toContainText('1 dari 3');
    await pins.click();
    await expect(pins).toContainText('1 dari 3');
    await pins.click();
    await pins.click();
    await expect(pins).toContainText('3 dari 3');
    await expect(
      room.getByTestId('desktop.chat.message').filter({ hasText: 'LCD iPhone 11' }).first(),
    ).toBeInViewport();
    await check(page, `pins-${size}`);
    const nota = room.getByTestId('desktop.chat.message').filter({ hasText: 'Mohon cetak ulang' });
    await nota.getByTestId('desktop.chat.more').click();
    await page.getByRole('menuitem', { name: 'Lainnya' }).click();
    await page.getByRole('menuitem', { name: 'Sematkan' }).click();
    await expect(page.getByRole('dialog')).toContainText('Ganti pesan yang disematkan?');
    await check(page, `pins-full-${size}`);
    await page.getByRole('dialog').getByRole('button', { name: 'Ganti', exact: true }).click();
    await expect(pins).toContainText('Mohon cetak ulang');
    // Taken off by a slip of the hand, it is put back; the note is over the list of chats.
    await page.getByTestId('desktop.chat.pinRemove').click();
    await expect(pins).not.toContainText('Mohon cetak ulang');
    const toast = page.getByTestId('toast');
    await expect(toast).toContainText('Sematan dilepas.');
    await check(page, `unpinned-${size}`);
    const beside = await room.boundingBox();
    const said = await toast.boundingBox();
    expect(said!.x + said!.width).toBeLessThanOrEqual(beside!.x);
    await toast.getByRole('button', { name: 'Batalkan' }).click();
    await expect(pins).toContainText('Mohon cetak ulang');

    // Who has read one of the person's own messages.
    const own = room
      .getByTestId('desktop.chat.message')
      .filter({ hasText: 'Rp\u00a085.000 sebuah' });
    await own.getByTestId('desktop.chat.more').click();
    await page.getByRole('menuitem', { name: 'Lainnya' }).click();
    await page.getByRole('menuitem', { name: 'Info pesan' }).click();
    await expect(page.getByTestId('desktop.chat.messageInfo.read')).toContainText('Dibaca (2)');
    await expect(page.getByTestId('desktop.chat.messageInfo.waiting')).toContainText('Joseph');
    await check(page, `info-${size}`);
    await page.keyboard.press('Escape');

    // The rest of the reactions behind "+".
    await nota.getByTestId('desktop.chat.react').click();
    await nota.getByTestId('desktop.chat.reactMore').click();
    await expect(nota.getByTestId('desktop.chat.reactPick').getByRole('button')).toHaveCount(36);
    await expect(nota.getByTestId('desktop.chat.reactPick')).toBeInViewport({ ratio: 1 });
    await check(page, `reactions-${size}`);
    await nota.getByRole('button', { name: 'Beri reaksi ✅' }).click();
    await expect(nota.getByTestId('desktop.chat.reactions')).toContainText('✅');

    // Sent on to the chats chosen for it.
    await nota.getByTestId('desktop.chat.more').click();
    await page.getByRole('menuitem', { name: 'Teruskan' }).click();
    await page.getByTestId('desktop.chat.forward.submit').click();
    await expect(page.getByRole('dialog')).toContainText('Pilih minimal satu tujuan.');
    const targets = page.getByRole('dialog').getByRole('checkbox');
    await targets.filter({ hasText: 'Ani Wijayanti' }).click();
    await targets.filter({ hasText: 'Joseph' }).click();
    // A colleague never chatted with is listed under the chats.
    await expect(page.getByRole('dialog')).toContainText('Belum pernah chat');
    await targets.filter({ hasText: 'Fitri' }).click();
    await check(page, `forward-${size}`);
    await page.getByTestId('desktop.chat.forward.submit').click();
    await expect(page.getByText('Pesan diteruskan.')).toBeVisible();
    await list.getByText('Ani Wijayanti', { exact: true }).click();
    await expect(page.getByTestId('desktop.chat.subtitle')).toHaveText('Sedang aktif');
    await expect(room.getByTestId('desktop.chat.forwarded').last()).toBeVisible();
    await check(page, `forwarded-${size}`);
    await list.getByText('Teknisi Papua Barat').click();
    await expect(page.getByTestId('desktop.chat.subtitle')).toHaveText('Citra mengetik…');
    await check(page, `typing-${size}`);
  });
}

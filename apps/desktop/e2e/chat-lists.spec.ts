// Several chats or messages at once on the PC (product-scope.md, "Internal chat"): only the unread
// chats, a chat kept at the top, starred messages, messages ticked together, and a day to go to.
// Checked against the layout rules at the counter sizes; screenshots go to
// e2e/artifacts/chat-lists/.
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

const ARTIFACTS = path.join(import.meta.dirname, 'artifacts', 'chat-lists');
const LADDER = Object.values(desktopType).map((style) => style.size);

let app: ElectronApplication;

test.afterEach(async () => {
  await app
    .evaluate(({ app: electronApp }) => setImmediate(() => electronApp.exit(0)))
    .catch(() => undefined);
  await app.close().catch(() => undefined);
});

for (const [width, height] of [
  [1024, 520],
  [1366, 768],
] as const) {
  test(`chats and messages handled together at ${String(width)}×${String(height)}`, async () => {
    test.setTimeout(120_000);
    const dataDir = mkdtempSync(path.join(tmpdir(), 'bolusi-e2e-'));
    const env = { ...process.env, BOLUSI_DESKTOP_DEMO: '1', BOLUSI_DESKTOP_DATA_DIR: dataDir };
    app = await electron.launch({ args: ['--no-sandbox', `${import.meta.dirname}/..`], env });
    const page: Page = await app.firstWindow();
    await page.setViewportSize({ width, height });
    // Yesterday is in the month the day picker opens on.
    await page.clock.install({ time: NOON_DEMO });
    await page.reload();
    await toBoard(page);
    const check = async (name: string): Promise<void> => {
      await pointerAway(page);
      await page.waitForTimeout(250);
      const file = `${name}-${String(width)}x${String(height)}`;
      await shoot(page, { path: path.join(ARTIFACTS, `${file}.png`) });
      await expectCleanLayout(
        page,
        {
          ladder: LADDER,
          fontScale: 1,
          minTarget: 24,
          primaryFill: themeVariables()['--b-primary'] ?? '',
        },
        file,
      );
    };
    const T = 'desktop.chat';
    const at = (id: string) => page.getByTestId(`${T}.${id}`);

    await page.getByTestId('nav.chat').click();
    const seen = at('notDoneSeen');
    if (await seen.isVisible()) await seen.click();
    const list = at('list');
    const rows = list.locator(`[data-testid^="${T}.row."]`);
    await expect(rows.first()).toBeVisible();
    const everything = await rows.count();
    if (height === 520) {
      // Even the lowest window has room for at least four whole chats under the search and chips.
      const box = (await list.boundingBox())!;
      const whole = await rows.evaluateAll(
        (all, bottom) => all.filter((row) => row.getBoundingClientRect().bottom <= bottom).length,
        Math.min(box.y + box.height, height),
      );
      expect(whole).toBeGreaterThanOrEqual(4);
    }
    await check('list');

    // One chat is at the top already. With three there the fourth is refused before it is asked.
    await expect(at('topMark')).toHaveCount(1);
    for (const kept of [2, 3]) {
      await rows.last().click({ button: 'right' });
      await at('rowTop').click();
      await expect(at('topMark')).toHaveCount(kept);
      await expect(page.getByRole('menu')).toHaveCount(0);
    }
    await check('kept-at-the-top');
    await rows.last().click({ button: 'right' });
    await expect(at('rowTop')).toContainText('Sudah ada 3 chat di atas.');
    await check('top-full');
    await page.keyboard.press('Escape');
    await expect(page.getByRole('menu')).toHaveCount(0);
    await rows.first().click({ button: 'right' });
    await at('rowTop').click();
    await expect(at('topMark')).toHaveCount(2);

    // Only the unread ones, with the way back under them and in their place when none is left.
    await at('onlyUnread').click();
    await expect.poll(() => rows.count()).toBeLessThan(everything);
    await check('unread-only');
    const waits = list.locator(`[data-testid="${T}.unread"], [data-testid="${T}.marked"]`);
    for (let left = await waits.count(); left > 0; left -= 1) {
      await waits.first().click();
      await expect(waits).toHaveCount(left - 1);
    }
    await at('onlyUnread').click();
    await expect(rows).toHaveCount(everything);
    await at('onlyUnread').click();
    await expect(at('unreadEnd')).toContainText('Semua chat sudah dibaca');
    await check('unread-none');
    await at('unreadAll').click();
    await expect(rows).toHaveCount(everything);

    // A star is given from a message's menu and seen beside its time and in the list of them.
    await list.getByText('Teknisi Papua Barat').click();
    const room = at('room');
    const message = (words: string) => room.getByTestId(`${T}.message`).filter({ hasText: words });
    await message('Terima kasih, Mas Budi').getByTestId(`${T}.more`).click();
    await expect(page.getByRole('menuitem', { name: 'Beri bintang' })).toBeVisible();
    await check('message-menu');
    await page.getByRole('menuitem', { name: 'Lainnya' }).hover();
    await expect(page.getByRole('menuitem', { name: 'Pilih beberapa pesan' })).toBeVisible();
    await page.waitForTimeout(250);
    await shoot(page, {
      path: path.join(ARTIFACTS, `message-rare-${String(width)}x${String(height)}.png`),
    });
    await page.getByRole('menuitem', { name: 'Beri bintang' }).click();
    await expect(message('Terima kasih, Mas Budi').getByTestId(`${T}.starred`)).toBeVisible();
    await at('starredOnly').click();
    await expect(at('find')).toHaveCount(2);
    await check('starred');
    await at('find').last().click();
    await expect(message('Pernah. Jumper dari kapasitor')).toBeInViewport({ ratio: 1 });
    await check('starred-opened');
    await at('kind.file').click();
    await expect(at('findNone')).toBeVisible();
    await at('kind.file').click();
    await at('starredOnly').click();

    // Several messages: ticked, forwarded together, and deleted after a question that says what
    // stays. A deleted one has no box.
    await list.getByText('Bolusi Sorong').click();
    await message('LCD iPhone 11 masih ada?').first().getByTestId(`${T}.more`).click();
    await page.getByRole('menuitem', { name: 'Lainnya' }).click();
    await page.getByRole('menuitem', { name: 'Pilih beberapa pesan' }).click();
    await expect(at('select.bar')).toContainText('1 dipilih');
    await expect(at('composer.field')).toHaveCount(0);
    await room.getByRole('checkbox', { name: /Masih dua\. Satu sudah/ }).click();
    await room.getByRole('checkbox', { name: /Sedang saya kerjakan/ }).click();
    await expect(at('select.bar')).toContainText('3 dipilih');
    await check('ticked');
    await at('select.delete').click();
    await expect(at('select.deleteAsk')).toContainText('Hapus 2 pesan?');
    await expect(at('select.deleteAsk')).toContainText('1 pesan orang lain tidak ikut terhapus.');
    await check('delete-ticked');
    await page.keyboard.press('Escape');
    await expect(at('select.deleteAsk')).toHaveCount(0);
    await expect(at('select.bar')).toContainText('3 dipilih');
    await at('select.forward').click();
    await expect(at('forward')).toContainText('3 pesan');
    await at('forward').getByText('Dewi Lestari').click();
    await check('forward-ticked');
    await at('forward.submit').click();
    await expect(page.getByText('3 pesan diteruskan.')).toBeVisible();
    // Over the list of chats: neither the top bar nor the field written in is under it.
    const note = (await page.getByTestId('toast').boundingBox())!;
    const beside = (await room.boundingBox())!;
    expect(note.x + note.width).toBeLessThanOrEqual(beside.x);
    expect(note.y).toBeGreaterThan(height / 2);
    await expect(at('select.bar')).toHaveCount(0);
    await check('forwarded');
    await message('Mulai Senin toko buka').getByTestId(`${T}.more`).click();
    await page.getByRole('menuitem', { name: 'Lainnya' }).click();
    await page.getByRole('menuitem', { name: 'Pilih beberapa pesan' }).click();
    await expect(room.getByRole('checkbox', { name: /Mulai Senin toko buka/ })).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(at('select.bar')).toHaveCount(0);
    await expect(at('composer.field')).toBeFocused();

    // Within one chat a day opens at its first message.
    await at('searchIn').click();
    await expect(at('day')).toBeVisible();
    await check('day-offered');
    await at('day').click();
    await page.waitForTimeout(300);
    await check('day-month');
    await page.getByRole('button', { name: /Kemarin/ }).click();
    await expect(room.getByText('Kemarin', { exact: true })).toBeInViewport();
    await expect(page.getByRole('grid')).toHaveCount(0);
    await check('day-opened');
  });
}

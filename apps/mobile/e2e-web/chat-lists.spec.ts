/**
 * Several chats or messages at once on the phone (product-scope.md, "Internal chat"): only the
 * unread chats, a chat kept at the top, starred messages, messages ticked together, and a day to
 * go to. Screenshots go to `artifacts/chat-lists/`.
 */
import type { Page } from '@playwright/test';

import { atRest, expect, sheetUp, shoot as check, type ShootOptions, test } from './qa';
import { pressHardwareBack, withHardwareBack } from './shell.js';

const shoot = (page: Page, name: string, options?: ShootOptions) =>
  check(page, 'chat-lists', name, options);
const tap = (page: Page, testID: string) => page.getByTestId(testID).first().click();
const open = async (page: Page, state: string): Promise<void> => {
  await page.goto(`/?screen=chat&state=${state}`);
  await expect(page.getByTestId(state === 'ready' ? 'chat-inbox' : 'chat-room')).toBeVisible();
  const seen = page.getByRole('button', { name: 'Mengerti' }).first();
  if (await seen.isVisible()) await seen.click();
};
/** The list of chats in the whole app, where the phone's back works. */
const openInApp = async (page: Page): Promise<void> => {
  await withHardwareBack(page);
  await page.goto('/?screen=repair&state=owner');
  await tap(page, 'shell-tabs.chat');
  await page.getByRole('button', { name: 'Mengerti' }).first().click();
};
const rows = (page: Page) => page.getByTestId(/^chat-row-[0-9a-f]{8}-/);
const message = (page: Page, words: string) =>
  page.locator('[data-testid^="chat-message-"]').filter({ hasText: words }).first();
/** Held long enough to be a long press, once nothing moves under it. */
const hold = async (page: Page, one: ReturnType<typeof message>): Promise<void> => {
  await one.scrollIntoViewIfNeeded();
  await atRest(one);
  await one.click({ delay: 700 });
};

test.use({ viewport: { width: 360, height: 640 } });

test('three chats at most are kept at the top, marked there', async ({ page }) => {
  await open(page, 'ready');
  await expect(page.getByTestId('chat-top-mark')).toHaveCount(1);
  for (const kept of [2, 3]) {
    await hold(page, rows(page).last());
    await sheetUp(page, 'chat-row-menu');
    if (kept === 2) await shoot(page, 'top-menu');
    await tap(page, 'chat-row-top');
    await expect(page.getByTestId('chat-top-mark')).toHaveCount(kept);
  }
  await rows(page).first().scrollIntoViewIfNeeded();
  await shoot(page, 'kept-at-the-top');
  await hold(page, rows(page).last());
  await expect(page.getByTestId('chat-row-top').first()).toContainText('Sudah ada 3 chat di atas.');
  await sheetUp(page, 'chat-row-menu');
  await shoot(page, 'top-full');
  await page.getByRole('button', { name: 'Tutup' }).last().click();
  await expect(page.getByTestId('chat-row-menu')).toHaveCount(0);
  await hold(page, rows(page).first());
  await sheetUp(page, 'chat-row-menu');
  await shoot(page, 'top-take-off');
  await tap(page, 'chat-row-top');
  await expect(page.getByTestId('chat-top-mark')).toHaveCount(2);
});

test('only the unread chats, with the way back', async ({ page }) => {
  await openInApp(page);
  const everything = await rows(page).count();
  await tap(page, 'chat-only-unread');
  await expect.poll(() => rows(page).count()).toBeLessThan(everything);
  await shoot(page, 'unread-only');
  // The phone's back shows every chat again before it leaves Chat.
  await pressHardwareBack(page);
  await expect(rows(page)).toHaveCount(everything);
  await tap(page, 'chat-only-unread');
  for (let left = await rows(page).count(); left > 0; left -= 1) {
    await hold(page, rows(page).first());
    await tap(page, 'chat-row-mark');
    await expect(rows(page)).toHaveCount(left - 1);
  }
  await expect(page.getByTestId('chat-unread-none').first()).toContainText(
    'Semua chat sudah dibaca',
  );
  await page.waitForTimeout(300);
  await shoot(page, 'unread-none');
  await page.getByRole('button', { name: 'Lihat semua chat' }).click();
  await expect(rows(page)).toHaveCount(everything);
});

test('a starred message is marked, listed, and opened from the list', async ({ page }) => {
  await open(page, 'group');
  await message(page, 'Terima kasih, Mas Budi').click();
  await sheetUp(page, 'chat-actions');
  await expect(page.getByTestId('chat-action-star').first()).toBeVisible();
  await shoot(page, 'message-menu');
  await tap(page, 'chat-action-star');
  await expect(message(page, 'Terima kasih, Mas Budi').getByTestId('chat-starred')).toBeVisible();
  await page.waitForTimeout(300);
  await shoot(page, 'star-given');
  await page.getByRole('button', { name: 'Kembali' }).first().click();
  await tap(page, 'chat-find-starred');
  await expect(page.getByTestId('chat-inbox').first()).toContainText('Pesan berbintang');
  await expect(
    page.getByTestId('chat-inbox').getByText('Jumper dari', { exact: false }),
  ).toBeVisible();
  await shoot(page, 'starred');
  await page.getByTestId('chat-inbox').getByText('Jumper dari', { exact: false }).click();
  await expect(message(page, 'Pernah. Jumper dari kapasitor')).toBeInViewport({ ratio: 1 });
  await shoot(page, 'starred-opened');

  // Taken away again, nothing with a star is left but the other one.
  for (const words of ['Terima kasih, Mas Budi', 'Pernah. Jumper dari kapasitor']) {
    await message(page, words).click();
    await sheetUp(page, 'chat-actions');
    await tap(page, 'chat-action-unstar');
    await expect(message(page, words).getByTestId('chat-starred')).toHaveCount(0);
  }
  await page.waitForTimeout(300);
  await shoot(page, 'star-removed');
  await page.getByRole('button', { name: 'Kembali' }).first().click();
  const inbox = page.getByTestId('chat-inbox');
  if (!(await inbox.getByText('Belum ada pesan berbintang').isVisible())) {
    if (!(await inbox.getByText('Pesan berbintang').first().isVisible()))
      await tap(page, 'chat-find-starred');
  }
  await expect(inbox.first()).toContainText('Belum ada pesan berbintang');
  await shoot(page, 'star-none');
});

test('messages are ticked by a long press, forwarded and deleted together', async ({ page }) => {
  await openInApp(page);
  await rows(page).filter({ hasText: 'Bolusi Sorong' }).click();
  await hold(page, message(page, 'Sedang saya kerjakan'));
  await expect(page.getByTestId('chat-select-bar').first()).toBeVisible();
  await expect(page.getByText('1 dipilih').first()).toBeVisible();
  // Nothing but the ticks and the bar answers a press meanwhile.
  await expect(page.getByTestId('chat-task-done')).toHaveCount(0);
  await expect(page.getByTestId('chat-pin-remove')).toHaveCount(0);
  await shoot(page, 'ticked-one');
  await page.getByRole('checkbox', { name: /menanyakan kapan selesai/ }).click();
  await expect(page.getByText('2 dipilih').first()).toBeVisible();
  await shoot(page, 'ticked');

  await tap(page, 'chat-select-delete');
  await sheetUp(page, 'chat-select-delete-ask');
  await expect(page.getByTestId('chat-select-delete-ask').first()).toContainText(
    '1 pesan orang lain tidak ikut terhapus.',
  );
  await shoot(page, 'delete-ticked');
  await page.getByRole('button', { name: 'Kembali' }).last().click();
  await expect(page.getByTestId('chat-select-delete-ask')).toHaveCount(0);

  await tap(page, 'chat-select-forward');
  await expect(page.getByText('2 pesan', { exact: true }).first()).toBeVisible();
  await page.waitForTimeout(400);
  await shoot(page, 'forward-ticked');
  await page.getByText('Dewi Lestari').last().click();
  await page
    .getByRole('button', { name: /^Teruskan/ })
    .last()
    .click();
  await expect(page.getByTestId('chat-room').first()).toContainText('2 pesan diteruskan.');
  await expect(page.getByTestId('chat-select-bar')).toHaveCount(0);
  await shoot(page, 'forwarded');

  // The phone's back ends the ticking first, and leaves the chat only after that.
  await hold(page, message(page, 'Sedang saya kerjakan'));
  await expect(page.getByTestId('chat-select-bar').first()).toBeVisible();
  await pressHardwareBack(page);
  await expect(page.getByTestId('chat-select-bar')).toHaveCount(0);
  await expect(page.getByTestId('chat-room').first()).toBeVisible();
});

test('twenty messages at most are ticked together, and the phone says so', async ({ page }) => {
  await open(page, 'many');
  await hold(page, message(page, 'Kiriman nomor 24 sudah'));
  for (let at = 23; at >= 5; at -= 1) {
    await page.getByRole('checkbox', { name: new RegExp(`Kiriman nomor ${String(at)} `) }).click();
  }
  await expect(page.getByText('20 dipilih').first()).toBeVisible();
  await page.getByRole('checkbox', { name: /Kiriman nomor 4 / }).click();
  await expect(page.getByText('20 dipilih').first()).toBeVisible();
  await expect(page.getByTestId('chat-select-full').first()).toBeVisible();
  // The way to the newest message stands aside while messages are ticked.
  await expect(page.getByTestId('chat-newest')).toHaveCount(0);
  await shoot(page, 'select-full');
});

test('a day opens the chat at its first message', async ({ page }) => {
  await open(page, 'store');
  await tap(page, 'chat-search-in');
  await shoot(page, 'day-offered');
  await tap(page, 'chat-day-open');
  await sheetUp(page, 'chat-day-sheet');
  await shoot(page, 'day-month');
  await page
    .getByTestId('chat-day-month')
    .getByRole('button', { name: /Kemarin/ })
    .click();
  await expect(page.getByTestId('chat-room').first()).toBeVisible();
  await expect(
    page.getByTestId('chat-room').getByText('Kemarin', { exact: true }),
  ).toBeInViewport();
  // The way back down shows while the list moves, then leaves the messages uncovered.
  await expect(page.getByTestId('chat-newest').first()).toBeVisible();
  await expect(page.getByTestId('chat-newest')).toHaveCount(0);
  await shoot(page, 'day-opened');
});

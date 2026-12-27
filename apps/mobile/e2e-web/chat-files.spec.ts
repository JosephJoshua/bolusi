/**
 * Files, saved videos and places in Chat on the phone, and what another app shares in. Screenshots
 * go to `artifacts/chat-files/`.
 */
import type { Page } from '@playwright/test';

import { expect, shoot as check, type ShootOptions, test } from './qa';

const shoot = (page: Page, name: string, options?: ShootOptions) =>
  check(page, 'chat-files', name, options);
const open = (page: Page, state: string, more = '') =>
  page.goto(`/?screen=chat&state=${state}${more}`);
const tap = (page: Page, testID: string) => page.getByTestId(testID).first().click();
const add = (page: Page) => page.getByRole('button', { name: 'Tambahkan ke pesan' }).click();

test.beforeEach(({ page }) => page.setViewportSize({ width: 360, height: 640 }));

test('an Excel file and a place in a chat: what they are, and what the phone does with them', async ({
  page,
}) => {
  await open(page, 'ready');
  await page.getByRole('button', { name: 'Mengerti' }).first().click();
  await page.locator('[data-testid^="chat-row-"]').getByText('Dewi Lestari').first().click();
  const room = page.getByTestId('chat-room').first();
  await expect(room).toContainText('Isi kiriman Desember.xlsx');
  await expect(room).toContainText('Excel · 84 KB');
  await room.getByText('Isi kiriman Desember.xlsx').scrollIntoViewIfNeeded();
  await shoot(page, 'excel');
  await page.locator('[data-testid^="chat-file-"][data-testid$="-save"]').first().click();
  await expect(room).toContainText('Disimpan di Unduhan.');
  await shoot(page, 'excel-saved');

  await expect(room).toContainText('Bisa meleset sekitar 14 meter');
  await page.getByRole('button', { name: 'Buka di Maps' }).first().scrollIntoViewIfNeeded();
  await shoot(page, 'place');
});

test('a file that does not open or is not saved says why, on the card itself', async ({ page }) => {
  const excel = page.locator('[data-testid^="chat-file-"]').filter({ hasText: 'Isi kiriman' });
  for (const [ends, step, says] of [
    ['failed', 'open', 'gagal dibuka'],
    ['noApp', 'open', 'aplikasi'],
    ['denied', 'save', 'ke Unduhan di Pengaturan HP'],
    ['failed', 'save', 'gagal disimpan'],
  ] as const) {
    await page.goto(`/?screen=chat&state=ready&hand=${ends}`);
    await page.getByRole('button', { name: 'Mengerti' }).first().click();
    await page.locator('[data-testid^="chat-row-"]').getByText('Dewi Lestari').first().click();
    const card = excel.first();
    await card.scrollIntoViewIfNeeded();
    // The card is pressed to open it: no third word stands beside "Simpan" and "Bagikan".
    await expect(card.getByText('Buka', { exact: true })).toHaveCount(0);
    await card.locator(`[data-testid$="-${step}"]`).click();
    await expect(card).toContainText(says);
    await expect(card.getByRole('button', { name: 'Buka pengaturan' })).toHaveCount(
      ends === 'denied' ? 1 : 0,
    );
    await card.scrollIntoViewIfNeeded();
    await shoot(page, `${step}-${ends}`);
  }
});

test('a sent video and photo are opened, kept and shared in one press', async ({ page }) => {
  await open(page, 'group');
  const save = page.locator('[data-testid^="chat-video-"][data-testid$="-save"]').first();
  await save.scrollIntoViewIfNeeded();
  await save.click();
  await expect(page.getByTestId('chat-room').first()).toContainText('Disimpan di galeri.');
  await shoot(page, 'video-saved');

  await open(page, 'left');
  await page.locator('[data-testid^="chat-photos-"][data-testid$=".0"]').first().click();
  // A photo that has not come yet has nothing to keep or share.
  await expect(page.getByText('Foto belum sampai').last()).toBeVisible();
  await expect(page.getByTestId('chat-viewer-hand-save')).toHaveCount(0);
  await shoot(page, 'photo-missing');

  await open(page, 'group');
  await page.locator('[data-testid^="chat-photos-"][data-testid$=".0"]').first().click();
  await expect(page.getByTestId('chat-viewer-hand-share').first()).toBeVisible();
  await tap(page, 'chat-viewer-hand-save');
  await expect(page.getByTestId('chat-viewer-hand-state').first()).toHaveText(
    'Disimpan di galeri.',
  );
  await shoot(page, 'photo-saved');
});

test('a video already on the phone is chosen, waits above the field, and is sent', async ({
  page,
}) => {
  await open(page, 'group');
  await add(page);
  await expect(page.getByTestId('chat-photo-source-location').first()).toBeAttached();
  await shoot(page, 'sources');
  await tap(page, 'chat-photo-source-savedVideo');
  await expect(page.getByTestId('chat-staged-video').first()).toContainText('24 detik');
  await shoot(page, 'saved-video-staged');
  await tap(page, 'chat-composer.send');
  await expect(page.getByTestId('chat-staged')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Putar video' })).toHaveCount(2);
});

test('where the person is goes out once, after they have seen how sure it is', async ({ page }) => {
  await open(page, 'direct');
  await page.getByRole('button', { name: 'Mengerti' }).first().click();
  await page.getByTestId('chat-composer.field').first().fill('Belum selesai');
  await add(page);
  await tap(page, 'chat-photo-source-location');
  await expect(page.getByTestId('chat-place').first()).toContainText(
    'Bisa meleset sekitar 12 meter',
  );
  await shoot(page, 'send-place');
  await tap(page, 'chat-place-send');
  await expect(page.getByTestId('chat-place')).toHaveCount(0);
  await expect(page.getByTestId('chat-room').first()).toContainText(
    'Bisa meleset sekitar 12 meter',
  );
  // What was being written stays in the field.
  await expect(page.getByTestId('chat-composer.field').first()).toHaveValue('Belum selesai');
  await page.waitForTimeout(400);
  await shoot(page, 'place-sent');
});

for (const [asked, says] of [
  ['finding', 'Mencari lokasi Anda'],
  ['rough', 'Bisa meleset sekitar 640 meter'],
  ['denied', 'Izinkan lokasi untuk Bolusi'],
  ['off', 'Lokasi di HP ini mati'],
  ['none', 'Lokasi tidak ditemukan'],
] as const) {
  test(`the place: ${asked}`, async ({ page }) => {
    await open(page, 'group', `&place=${asked}`);
    await add(page);
    await tap(page, 'chat-photo-source-location');
    await expect(page.getByTestId('chat-place').first()).toContainText(says);
    await shoot(page, `place-${asked}`);
  });
}

test('what another app shares in is given words and sent to the chosen chats', async ({ page }) => {
  await open(page, 'shared');
  const sheet = page.getByTestId('share-in').first();
  await expect(page.getByTestId('share-in-what').first()).toHaveText(/2\sfoto, 1\svideo, 1\sfile$/);
  await shoot(page, 'shared');
  // Nothing goes anywhere until a chat is chosen.
  await tap(page, 'share-in-composer.send');
  await expect(page.getByTestId('share-in-note').first()).toBeVisible();
  await shoot(page, 'shared-no-chat');
  const chats = sheet.getByRole('checkbox');
  await chats.nth(0).click();
  await chats.nth(1).click();
  await expect(
    page.getByTestId('share-in-composer').first().getByRole('button', { name: 'Kirim (2)' }),
  ).toBeVisible();
  await shoot(page, 'shared-chosen');
  await tap(page, 'share-in-composer.send');
  await expect(page.getByTestId('share-in')).toHaveCount(0);
  await expect(page.getByTestId('chat-room').first()).toContainText(
    'Daftar harga LCD Desember.xlsx',
  );
  // The chat stands at what was just sent, though it had unread messages.
  await expect(
    page.getByTestId('chat-room').getByText('Daftar harga LCD Desember.xlsx').first(),
  ).toBeInViewport();
  await expect(page.getByTestId('chat-newest')).toHaveCount(0);
  await page.waitForTimeout(600);
  await shoot(page, 'shared-sent');
});

test('what is shared in is being read, or goes in part', async ({ page }) => {
  await open(page, 'shared-loading');
  await expect(page.getByTestId('share-in').first()).toContainText('Menyiapkan kiriman');
  await shoot(page, 'shared-loading');
  await open(page, 'shared-some');
  await expect(page.getByTestId('share-in-what').first()).toContainText(
    'Daftar harga LCD Desember.xlsx',
  );
  await expect(page.getByTestId('share-in-refused').first()).toContainText('terlalu panjang');
  await expect(page.getByTestId('share-in-composer.send').first()).toBeVisible();
  await shoot(page, 'shared-some');
});

test('a video that is too long is not taken, and the chat says so', async ({ page }) => {
  await page.goto('/?screen=chat&state=group&video=long');
  await add(page);
  await tap(page, 'chat-photo-source-savedVideo');
  await expect(page.getByText('Video terlalu panjang. Maksimal 1 menit.').first()).toBeVisible();
  await expect(page.getByTestId('chat-staged')).toHaveCount(0);
  await shoot(page, 'video-too-long');
});

test('what the chat does not send is said, and there is nothing to send', async ({ page }) => {
  await open(page, 'shared-refused');
  const sheet = page.getByTestId('share-in').first();
  await expect(sheet).toContainText('aplikasi.apk tidak bisa dikirim');
  await expect(sheet).toContainText('Rekaman toko.mp4 terlalu panjang. Maksimal 1 menit.');
  await expect(page.getByTestId('share-in-composer.send')).toHaveCount(0);
  await shoot(page, 'shared-refused');
});

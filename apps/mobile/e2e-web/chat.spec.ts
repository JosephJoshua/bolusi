/**
 * Chat on the phone: the list of conversations, one of each kind, writing and answering a
 * message, and starting a chat or a group. Screenshots go to `artifacts/chat/`.
 */
import type { Page } from '@playwright/test';

import { atRest, expect, shoot as check, type ShootOptions, test } from './qa';
import { pressHardwareBack, withHardwareBack } from './shell.js';

const shoot = (page: Page, name: string, options?: ShootOptions) =>
  check(page, 'chat', name, options);
const open = (page: Page, state: string) => page.goto(`/?screen=chat&state=${state}`);
const tap = (page: Page, testID: string) => page.getByTestId(testID).first().click();

test('the list shows who wrote last, what is unread and what still waits', async ({
  page,
}, testInfo) => {
  await open(page, 'ready');
  await expect(page.getByTestId('chat-inbox').first()).toContainText('Bolusi Sorong');
  await expect(page.getByTestId('chat-unread').first()).toBeVisible();
  // A change the server turned down is said until the person has read it.
  await expect(page.getByTestId('chat-not-done').first()).toContainText('Gagal disimpan');
  await shoot(page, 'inbox-not-done');
  // On a short screen the notice leaves a chat on show under it, and goes as the list is scrolled.
  await page.setViewportSize({ width: 360, height: 640 });
  const newest = page.locator('[data-testid^="chat-row-"]').first();
  if (testInfo.project.name === 'phone') await expect(newest).toBeInViewport();
  await page.mouse.move(180, 400);
  await page.mouse.wheel(0, 400);
  await expect(page.getByTestId('chat-not-done').first()).not.toBeInViewport();
  await expect(newest).toBeInViewport({ ratio: 1 });
  await page.mouse.wheel(0, -400);
  await page.setViewportSize({ width: 360, height: 780 });
  await page.getByRole('button', { name: 'Mengerti' }).first().click();
  await expect(page.getByTestId('chat-not-done')).toHaveCount(0);
  await shoot(page, 'inbox');

  await open(page, 'offline');
  await page.getByRole('button', { name: 'Mengerti' }).first().click();
  await expect(page.getByTestId('chat-waiting').first()).toBeVisible();
  await shoot(page, 'inbox-offline');

  await open(page, 'empty');
  await expect(page.getByTestId('chat-inbox').first()).toContainText('Belum ada chat');
  await shoot(page, 'inbox-empty');
});

test('a message is written, answered and waits with a clock until it is sent', async ({ page }) => {
  await open(page, 'direct');
  await expect(page.getByTestId('chat-not-done').first()).toContainText('Gagal disimpan');
  await shoot(page, 'direct-not-done');
  await page.getByRole('button', { name: 'Mengerti' }).first().click();
  await expect(page.getByTestId('chat-not-done')).toHaveCount(0);
  await expect(page.getByTestId('chat-room').first()).toContainText('QRIS');
  await shoot(page, 'direct');

  await page.getByTestId('chat-composer.field').first().fill('Terima kasih, Ani.');
  await tap(page, 'chat-composer.send');
  await expect(page.getByTestId('chat-room').first()).toContainText('Terima kasih, Ani.');
  await expect(page.getByTestId('chat-tick-waiting').last()).toBeVisible();
  await shoot(page, 'direct-sent');

  // A pressed message offers what can be done with it.
  await page.getByText('Pelanggan membayar dengan QRIS', { exact: false }).first().click();
  await expect(page.getByTestId('chat-action-reply').first()).toBeVisible();
  await shoot(page, 'message-actions');
  await tap(page, 'chat-action-reply');
  await expect(page.getByTestId('chat-target').first()).toContainText('Membalas Ani Wijayanti');
  await shoot(page, 'replying');
  await page.getByTestId('chat-composer.field').first().fill('Baik.');
  await tap(page, 'chat-composer.send');
  await expect(page.getByTestId('chat-target')).toHaveCount(0);
  await shoot(page, 'reply-sent');

  // The person's own message can be changed for 15 minutes, and deleted after a question.
  await page.getByText('Sudah selesai, silakan diserahkan.').first().click();
  await expect(page.getByTestId('chat-action-edit').first()).toBeVisible();
  await shoot(page, 'own-message-actions');
  await tap(page, 'chat-action-delete');
  await expect(page.getByTestId('chat-delete').first()).toBeVisible();
  await shoot(page, 'delete-confirm');
});

test('a message swiped to the right is answered, and a pressed quote finds its message', async ({
  page,
}) => {
  await open(page, 'direct');
  const line = page.getByText('Pelanggan membayar dengan QRIS', { exact: false }).first();
  const box = (await line.boundingBox())!;
  const y = box.y + box.height / 2;
  await page.mouse.move(box.x + 20, y);
  await page.mouse.down();
  await page.mouse.move(box.x + 50, y, { steps: 4 });
  await page.mouse.move(box.x + 110, y, { steps: 6 });
  // The message under the finger is dragged past the edge on purpose.
  await shoot(page, 'swipe-reply', { allow: ['side-scroll'] });
  await page.mouse.up();
  await expect(page.getByTestId('chat-target').first()).toContainText('Membalas Ani Wijayanti');
  // The swipe did not also press the message.
  await expect(page.getByTestId('chat-action-reply')).toHaveCount(0);

  // A short swipe answers nothing.
  await tap(page, 'chat-target-close');
  await page.mouse.move(box.x + 20, y);
  await page.mouse.down();
  await page.mouse.move(box.x + 50, y, { steps: 4 });
  await page.mouse.up();
  await expect(page.getByTestId('chat-target')).toHaveCount(0);

  // Scrolled up, a button leads back to the newest line. The list is drawn upside down: its own
  // scroll position counts up from the newest line.
  await open(page, 'group');
  const lines = page.getByTestId('chat-lines').first();
  await lines.evaluate((node) => {
    node.scrollTop = 400;
  });
  await expect(page.getByTestId('chat-newest').first()).toBeVisible();
  await shoot(page, 'newest-button');
  await tap(page, 'chat-newest');
  await expect(page.getByTestId('chat-newest')).toHaveCount(0);

  await open(page, 'store');
  await page.locator('[data-testid^="chat-quote-"]').first().click();
  await expect(page.getByText('LCD iPhone 11 masih ada?').first()).toBeInViewport();
  await shoot(page, 'quote-found');
});

test('what is being written waits in its chat, and comes back after another is rewritten', async ({
  page,
}) => {
  await open(page, 'ready');
  // Words that were refused can be copied before the notice goes.
  await tap(page, 'chat-not-done-copy');
  await tap(page, 'chat-not-done-seen');
  await expect(page.getByTestId('chat-not-done')).toHaveCount(0);
  await expect(page.getByTestId('chat-inbox').first()).toContainText('Draf: Laporan minggu ini');
  // However long the draft, one line of it.
  const draft = page.getByText('Draf: Laporan minggu ini', { exact: false }).last();
  expect(
    await draft.evaluate(
      (node) => node.clientHeight / parseFloat(getComputedStyle(node).lineHeight),
    ),
  ).toBeLessThan(1.5);
  await shoot(page, 'inbox-draft');
  await page.getByText('Ani Wijayanti', { exact: true }).first().click();
  const field = page.getByTestId('chat-composer.field').first();
  await field.fill('Belum selesai');
  await page.getByText('Sudah selesai, silakan diserahkan.').first().click();
  await tap(page, 'chat-action-edit');
  await expect(field).toHaveValue('Sudah selesai, silakan diserahkan.');
  await tap(page, 'chat-target-close');
  await expect(field).toHaveValue('Belum selesai');
  await page.getByRole('button', { name: 'Kembali' }).first().click();
  await expect(page.getByTestId('chat-inbox').first()).toContainText('Draf: Belum selesai');
  await page.getByText('Ani Wijayanti', { exact: true }).first().click();
  await expect(field).toHaveValue('Belum selesai');
});

test('a colleague who left can be read and not written to', async ({ page }) => {
  await open(page, 'left');
  await expect(page.getByTestId('chat-closed').first()).toContainText('sudah tidak aktif');
  await expect(page.getByTestId('chat-composer.field')).toHaveCount(0);
  // The late line says when it was written, and the photo that it is still on its way.
  await expect(page.getByTestId('chat-room').first()).toContainText('Ditulis');
  await expect(page.getByTestId('chat-room').first()).toContainText('Foto masih dikirim ·');
  await expect(page.getByTestId('chat-room').first()).toContainText('Foto belum sampai');
  await shoot(page, 'left');
  await page.locator('[data-testid^="chat-photos-"][data-testid$=".0"]').first().click();
  await expect(page.getByTestId('chat-viewer-hand-share')).toHaveCount(0);
});

test('the send button stays in sight on a short screen with the keyboard up', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 360 });
  await open(page, 'direct');
  // The app has the whole window, as on a phone: the harness's own strip is taken out. The strip
  // marks every screenshot, so none is taken here.
  await page.addStyleTag({ content: '[data-testid="rnw-approx-label"] { display: none }' });
  await tap(page, 'chat-not-done-seen');
  await page.getByText('Pelanggan membayar dengan QRIS', { exact: false }).first().click();
  await tap(page, 'chat-action-reply');
  await page
    .getByTestId('chat-composer.field')
    .first()
    .fill(['Baik.', 'Satu', 'Dua', 'Tiga', 'Empat', 'Lima', 'Enam'].join('\n'));
  await expect(page.getByTestId('chat-composer.send').first()).toBeInViewport({ ratio: 1 });
});

test('a notice, the quote and the field all fit a short screen with the keyboard up', async ({
  page,
}) => {
  await open(page, 'direct');
  await expect(page.getByTestId('chat-not-done').first()).toBeVisible();
  await page.getByText('Pelanggan membayar dengan QRIS', { exact: false }).first().click();
  await tap(page, 'chat-action-reply');
  await page.setViewportSize({ width: 360, height: 360 });
  // The harness's own strip out, as in the test above, so no screenshot here either.
  await page.addStyleTag({ content: '[data-testid="rnw-approx-label"] { display: none }' });
  const field = page.getByTestId('chat-composer.field').first();
  await field.fill(['Baik.', 'Satu', 'Dua', 'Tiga'].join('\n'));
  await expect(page.getByTestId('chat-composer.send').first()).toBeInViewport({ ratio: 1 });
  await expect(page.getByTestId('chat-target').first()).toBeInViewport({ ratio: 1 });
  await expect(page.getByTestId('chat-not-done-seen').first()).toBeInViewport({ ratio: 1 });
});

test('the cursor goes to the field each time a message is answered, the same one too', async ({
  page,
}) => {
  await open(page, 'direct');
  const field = page.getByTestId('chat-composer.field').first();
  await expect(field).toBeVisible();
  await expect(field).not.toBeFocused();
  for (let time = 0; time < 2; time += 1) {
    await page.getByText('Pelanggan membayar dengan QRIS', { exact: false }).first().click();
    await tap(page, 'chat-action-reply');
    await expect(field).toBeFocused();
    await field.blur();
  }
});

test('back from the search for a record, the chat stands at its newest line', async ({ page }) => {
  await open(page, 'group');
  await page
    .getByTestId('chat-lines')
    .first()
    .evaluate((node) => {
      node.scrollTop = 400;
    });
  await expect(page.getByTestId('chat-newest').first()).toBeVisible();
  await tap(page, 'chat-composer.attach');
  await tap(page, 'chat-photo-source-card');
  await expect(page.getByTestId('chat-card-search').first()).toBeVisible();
  await page.getByRole('button', { name: 'Kembali' }).first().click();
  await expect(page.getByTestId('chat-lines').first()).toBeVisible();
  await expect(page.getByTestId('chat-newest')).toHaveCount(0);
});

test('a store chat and a group show who wrote each line', async ({ page }) => {
  await open(page, 'store');
  await expect(page.getByTestId('chat-room').first()).toContainText('Pesan dihapus');
  await expect(page.getByTestId('chat-room').first()).toContainText('Diedit');
  await shoot(page, 'store');

  await open(page, 'group');
  await expect(page.getByTestId('chat-refused').first()).toContainText('Pesan tidak terkirim');
  await expect(page.getByTestId('chat-refused-retry').first()).toBeVisible();
  await shoot(page, 'group');
  // Throwing a written message away asks first.
  await tap(page, 'chat-refused-discard');
  await expect(page.getByTestId('chat-discard').first()).toBeVisible();
  await shoot(page, 'discard-confirm');
  await page.getByRole('button', { name: 'Kembali' }).last().click();
  await expect(page.getByTestId('chat-refused').first()).toBeVisible();

  await tap(page, 'chat-info');
  await expect(page.getByTestId('chat-info-screen').first()).toContainText('Admin');
  await shoot(page, 'group-info');
});

test('a chat or a group starts from the list of colleagues', async ({ page }) => {
  await open(page, 'pick');
  await expect(page.getByTestId('chat-people-pick').first()).toContainText('Citra Rumbiak');
  await shoot(page, 'pick');
  await page.getByTestId('chat-people-search.field').first().fill('manokwari');
  await expect(page.getByTestId('chat-people-pick').first()).not.toContainText('Ani Wijayanti');
  await shoot(page, 'pick-search');

  await open(page, 'new-group');
  await tap(page, 'chat-people-submit');
  await expect(page.getByText('Tulis nama grup dulu.').first()).toBeVisible();
  await shoot(page, 'new-group-problem');
  await page.getByTestId('chat-group-name.field').first().fill('Kasir Sorong');
  await page.getByText('Ani Wijayanti').first().click();
  await page.getByText('Fitri Handayani').first().click();
  await shoot(page, 'new-group');
  await tap(page, 'chat-people-submit');
  await expect(page.getByTestId('chat-room').first()).toContainText('Kasir Sorong');
});

test("the phone's back closes a search before it leaves Chat", async ({ page }) => {
  await withHardwareBack(page);
  await page.goto('/?screen=repair&state=owner');
  await tap(page, 'shell-tabs.chat');
  const search = page.getByTestId('chat-search.field').first();
  await search.fill('masih dua');
  await expect(page.getByText('Masih dua.', { exact: false }).first()).toBeVisible();
  // The tabs stay under the finds.
  await expect(page.getByTestId('shell-tabs.chat').first()).toBeVisible();
  await pressHardwareBack(page);
  await expect(search).toHaveValue('');
  await expect(page.getByTestId('chat-inbox').first()).toContainText('Teknisi Papua Barat');
});

test('back out of a chat asks while a voice note is being recorded there', async ({ page }) => {
  await open(page, 'group');
  await tap(page, 'chat-composer.speak');
  await expect(page.getByTestId('chat-voice-recording').first()).toBeVisible();
  const back = page.getByRole('button', { name: 'Kembali' }).first();
  await back.click();
  await expect(page.getByText('Hapus rekaman ini?').first()).toBeVisible();
  await shoot(page, 'voice-leave');
  await tap(page, 'chat-voice-leave.discard.cancel');
  await expect(page.getByTestId('chat-voice-recording').first()).toBeVisible();
  await back.click();
  await tap(page, 'chat-voice-leave.discard.confirm');
  await expect(page.getByTestId('chat-inbox').first()).toBeVisible();
});

test('Chat is a tab of the app with its unread count, and a conversation takes the whole screen', async ({
  page,
}) => {
  await page.goto('/?screen=repair&state=owner');
  await expect(page.getByTestId('shell-tabs.chat.count').first()).toHaveText('4');
  await tap(page, 'shell-tabs.chat');
  await expect(page.getByTestId('chat-inbox').first()).toContainText('Teknisi Papua Barat');
  await shoot(page, 'tab');
  await page.getByText('Bolusi Sorong').first().click();
  await expect(page.getByTestId('chat-room').first()).toBeVisible();
  await expect(page.getByTestId('shell-tabs')).toHaveCount(0);
  await shoot(page, 'tab-room');
});

test('photos go out with a message, show in its bubble and open whole', async ({ page }) => {
  await open(page, 'group');
  // One photo with words, and five with none: four tiles, the last saying how many more.
  await expect(page.getByTestId('chat-room').first()).toContainText('Ini jalurnya.');
  await expect(page.getByText('+1', { exact: true }).first()).toBeVisible();
  await shoot(page, 'photos');

  await page.getByRole('button', { name: 'Buka foto, 2 dari 5' }).first().click();
  await expect(page.getByTestId('chat-viewer').first()).toContainText('2 dari 5');
  await shoot(page, 'photo-viewer');
  await page.getByRole('button', { name: 'Tutup' }).first().click();
  await expect(page.getByTestId('chat-viewer')).toHaveCount(0);

  // The camera or the gallery; the photo waits over the field and can be taken off again.
  await tap(page, 'chat-composer.attach');
  await expect(page.getByTestId('chat-photo-source-camera').first()).toBeVisible();
  await shoot(page, 'photo-sources');
  await tap(page, 'chat-photo-source-camera');
  await tap(page, 'chat-composer.attach');
  await tap(page, 'chat-photo-source-file');
  // Several are chosen from the gallery together.
  await expect(page.getByTestId('chat-staged').first().getByRole('button')).toHaveCount(4);
  await page.getByRole('button', { name: 'Hapus foto' }).first().click();
  await expect(page.getByTestId('chat-staged').first().getByRole('button')).toHaveCount(3);
  await shoot(page, 'photo-staged');

  // A photo needs no words to be sent.
  await tap(page, 'chat-composer.send');
  await expect(page.getByTestId('chat-staged')).toHaveCount(0);
  await expect(page.getByTestId('chat-tick-waiting').last()).toBeVisible();
  // The list settles on the new photo once its bubble has its height.
  await page.waitForTimeout(600);
  await shoot(page, 'photo-sent');
});

test('a voice note is recorded in place of the field, sent, and played from its bubble', async ({
  page,
}) => {
  await open(page, 'group');
  // Eko's note: a play button, a line and its length.
  await expect(page.getByRole('button', { name: 'Putar pesan suara' }).first()).toBeVisible();
  await expect(page.getByTestId('chat-room').first()).toContainText('7 detik');
  await shoot(page, 'voice');

  await page.getByRole('button', { name: 'Putar pesan suara' }).first().click();
  await expect(page.getByRole('button', { name: 'Jeda' }).first()).toBeVisible();
  await shoot(page, 'voice-playing');
  await page.getByRole('button', { name: 'Jeda' }).first().click();
  await expect(page.getByRole('button', { name: 'Jeda' })).toHaveCount(0);

  // With nothing typed the round button is the microphone; typing turns it back into send.
  await tap(page, 'chat-composer.speak');
  await expect(page.getByTestId('chat-voice-recording').first()).toContainText('Merekam');
  await page.waitForTimeout(1200);
  await shoot(page, 'voice-recording');
  await tap(page, 'chat-voice-cancel');
  await expect(page.getByTestId('chat-voice')).toHaveCount(0);
  await expect(page.getByTestId('chat-tick-waiting')).toHaveCount(0);

  await tap(page, 'chat-composer.speak');
  await page.waitForTimeout(1200);
  await tap(page, 'chat-voice-done');
  await expect(page.getByTestId('chat-voice')).toHaveCount(0);
  await expect(page.getByTestId('chat-tick-waiting').last()).toBeVisible();
  await page.waitForTimeout(600);
  await shoot(page, 'voice-sent');

  // Pressed beside its line, which skips, a voice note offers no copy and no edit.
  await page
    .getByRole('button', { name: /Eko Prasetyo, Pesan suara/ })
    .last()
    .getByText(/ detik$/)
    .click();
  await expect(page.getByTestId('chat-actions').first()).toBeVisible();
  await expect(page.getByTestId('chat-action-reply').first()).toBeVisible();
  await expect(page.getByTestId('chat-action-copy')).toHaveCount(0);
  await expect(page.getByTestId('chat-action-edit')).toHaveCount(0);
  await shoot(page, 'voice-actions');
});

test('a short video is recorded, staged above the field and sent with its words', async ({
  page,
}) => {
  await open(page, 'group');
  // Citra's video: one play button, the word and its length, her words under it.
  await expect(page.getByRole('button', { name: 'Putar video' }).first()).toBeVisible();
  await expect(page.getByTestId('chat-room').first()).toContainText('12 detik');
  await shoot(page, 'video');

  await page.getByRole('button', { name: 'Tambahkan ke pesan' }).click();
  await expect(page.getByTestId('chat-photo-sources').first()).toBeVisible();
  await shoot(page, 'video-sources');
  await tap(page, 'chat-photo-source-video');
  await expect(page.getByTestId('chat-staged-video').first()).toBeVisible();
  // A staged video leaves no room for a photo beside it.
  await expect(page.getByRole('button', { name: 'Tambahkan ke pesan' })).toHaveCount(0);
  await page.getByTestId('chat-composer.field').first().fill('Layarnya berkedip seperti ini.');
  await shoot(page, 'video-staged');
  await tap(page, 'chat-composer.send');
  await expect(page.getByTestId('chat-staged')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Putar video' })).toHaveCount(2);
  await page.waitForTimeout(600);
  await shoot(page, 'video-sent');
});

test('a PDF is chosen, staged above the field with its name, and sent', async ({ page }) => {
  await open(page, 'group');
  // Eko's document: the file's name, kind and size, and what the phone can do with it.
  const documents = page.locator('[data-testid^="chat-file-"][data-testid$="-open"]');
  await expect(documents).toHaveCount(1);
  await expect(page.getByTestId('chat-room').first()).toContainText(
    'Daftar harga LCD Desember.pdf',
  );
  await expect(page.getByTestId('chat-room').first()).toContainText('410 KB');
  await shoot(page, 'file');

  await page.getByRole('button', { name: 'Tambahkan ke pesan' }).click();
  await expect(page.getByTestId('chat-photo-sources').first()).toBeVisible();
  await shoot(page, 'file-sources');
  await tap(page, 'chat-photo-source-pdf');
  await expect(page.getByTestId('chat-staged-file').first()).toContainText(
    'Nota supplier 14 Desember.pdf',
  );
  // A staged document leaves no room for anything else beside it.
  await expect(page.getByRole('button', { name: 'Tambahkan ke pesan' })).toHaveCount(0);
  await shoot(page, 'file-staged');
  // A document needs no words to be sent.
  await tap(page, 'chat-composer.send');
  await expect(page.getByTestId('chat-staged')).toHaveCount(0);
  await expect(documents).toHaveCount(2);
  await page.waitForTimeout(600);
  await shoot(page, 'file-sent');
});

test('a servisan or an item is found, staged as a card above the field, and sent', async ({
  page,
}) => {
  await open(page, 'direct');
  // Ani's card: what it is, its number, and what this person may read of it here.
  const card = page.getByRole('button', { name: /Buka Servisan K7Q-0012/ }).first();
  await expect(card).toContainText('Yohanis Wenda');
  await card.scrollIntoViewIfNeeded();
  await shoot(page, 'card');

  await page.getByRole('button', { name: 'Tambahkan ke pesan' }).click();
  await shoot(page, 'card-sources');
  await tap(page, 'chat-photo-source-card');
  await page.getByTestId('chat-card-search.field.field').first().fill('LCD');
  await expect(page.getByTestId('chat-card-search.group.inventory.items').first()).toBeVisible();
  await shoot(page, 'card-search');
  await tap(page, 'chat-card-search.hit.item-demo-lcd-a12');
  await expect(page.getByTestId('chat-staged-card').first()).toContainText(
    'LCD Samsung Galaxy A12',
  );
  await shoot(page, 'card-staged');
  // A card needs no words to be sent.
  await tap(page, 'chat-composer.send');
  await expect(page.getByTestId('chat-staged')).toHaveCount(0);
  await expect(
    page.getByRole('button', { name: /Buka Barang LCD Samsung Galaxy A12/ }),
  ).toHaveCount(1);
  await page.waitForTimeout(600);
  await shoot(page, 'card-sent');
});

test('a servisan of another store reads as its number and its store, and opens nothing', async ({
  page,
}) => {
  await open(page, 'ready');
  await page.getByTestId('chat-inbox').first().getByText('Joseph').first().click();
  await expect(page.getByText('M4P-0031').first()).toBeVisible();
  await expect(page.getByText('Bolusi Manokwari').first()).toBeVisible();
  await expect(page.getByRole('button', { name: /Buka Servisan M4P-0031/ })).toHaveCount(0);
  await page.waitForTimeout(600);
  await shoot(page, 'card-readonly');
});

test('a customer, a sale, a bill and a Kiriman go as cards too, each read by what the reader may', async ({
  page,
}) => {
  await open(page, 'ready');
  // In the store chat: a customer shows the name and number only because this person reads
  // customers here; a sale shows who bought and for how much.
  await page.getByTestId('chat-inbox').first().getByText('Bolusi Sorong').first().click();
  const customer = page.getByRole('button', { name: /Buka Pelanggan Yance Wanggai/ }).first();
  await expect(customer).toContainText('0812-4455-7781');
  await expect(
    page.getByRole('button', { name: /Buka Penjualan J-SRG-0231/ }).first(),
  ).toContainText('Rp\u00A0185.000');
  await customer.scrollIntoViewIfNeeded();
  await page.waitForTimeout(400);
  await shoot(page, 'card-customer-sale');

  // One is found to send by a name, like a servisan.
  await page.getByRole('button', { name: 'Tambahkan ke pesan' }).click();
  await tap(page, 'chat-photo-source-card');
  await page.getByTestId('chat-card-search.field.field').first().fill('yance');
  await expect(page.getByTestId('chat-card-search.group.repair.customers').first()).toBeVisible();
  await expect(page.getByTestId('chat-card-search.group.sales.sales').first()).toBeVisible();
  await shoot(page, 'card-search-kinds');
  await tap(page, 'chat-card-search.hit.cust-demo-yance');
  await expect(page.getByTestId('chat-staged-card').first()).toContainText('Yance Wanggai');
  await tap(page, 'chat-composer.send');
  await expect(page.getByRole('button', { name: /Buka Pelanggan Yance Wanggai/ })).toHaveCount(2);
  await page.getByRole('button', { name: 'Kembali' }).first().click();

  // From the Gudang: a Kiriman this store is sent opens; a supplier's bill, which a technician
  // does not read, says its number and its store and opens nothing.
  await page.getByTestId('chat-inbox').first().getByText('Dewi Lestari').first().click();
  await expect(page.getByRole('button', { name: /Buka Kiriman KR-GJ-0045/ }).first()).toContainText(
    'Dalam perjalanan',
  );
  await expect(page.getByText('TG-GJ-0018').first()).toBeVisible();
  await expect(page.getByRole('button', { name: /Buka Tagihan supplier/ })).toHaveCount(0);
  // Another store's customer: nobody here reads the name, only whose store's customer it is.
  await expect(page.getByRole('button', { name: /Buka Pelanggan/ })).toHaveCount(0);
  await expect(page.getByText('Bolusi Manokwari').first()).toBeVisible();
  await expect(page.getByLabel('Tidak bisa dibuka').first()).toBeVisible();
  await page.waitForTimeout(400);
  await shoot(page, 'card-transfer-bill');
});

test('one search finds conversations and every message, by words with a slip or by what it carries', async ({
  page,
}) => {
  await open(page, 'ready');
  await shoot(page, 'search-idle');
  // A slip in a word still finds the message, and the conversation it is in is said.
  await page.getByTestId('chat-search.field').first().fill('spekernya');
  await expect(
    page.getByText('Speakernya berbunyi seperti ini.', { exact: false }).first(),
  ).toBeVisible();
  // While searching, the thing to press is a find: the bar under the list steps aside.
  await expect(page.getByTestId('chat-new')).toHaveCount(0);
  await shoot(page, 'search-typo');

  // A name finds the conversation and the messages that say it.
  await page.getByTestId('chat-search.field').first().fill('ani');
  await expect(page.getByText('Percakapan', { exact: true }).first()).toBeVisible();
  await shoot(page, 'search-name');

  // A kind alone lists everything of that kind.
  await page.getByTestId('chat-search.field').first().fill('');
  await tap(page, 'chat-find-kind-card');
  await expect(page.getByText('mohon didahulukan', { exact: false }).first()).toBeVisible();
  await shoot(page, 'search-cards');
  await tap(page, 'chat-find-kind-card');
  await tap(page, 'chat-find-kind-file');
  await expect(
    page.getByText('Daftar harga LCD Desember.pdf', { exact: false }).first(),
  ).toBeVisible();
  await shoot(page, 'search-files');

  // A find opens its conversation at the message, and the search is still there on the way back.
  await tap(page, 'chat-find-kind-file');
  await page.getByTestId('chat-search.field').first().fill('masih dua');
  await page.getByText('Masih dua.', { exact: false }).first().click();
  await expect(page.getByTestId('chat-room').first()).toContainText('Masih dua. Satu sudah');
  await page.waitForTimeout(400);
  await shoot(page, 'search-opened');
  await page.getByRole('button', { name: 'Kembali' }).first().click();
  await expect(page.getByTestId('chat-search.field').first()).toHaveValue('masih dua');

  await page.getByTestId('chat-search.field').first().fill('zzzqqq');
  await expect(page.getByTestId('chat-find-none').first()).toContainText('Tidak ditemukan');
  await shoot(page, 'search-none');
});

test('a search inside one conversation finds only there, and the last searches are offered again', async ({
  page,
}) => {
  await open(page, 'ready');
  const field = page.getByTestId('chat-search.field').first();
  await field.fill('masih dua');
  await page.getByText('Masih dua.', { exact: false }).first().click();
  await expect(page.getByTestId('chat-room').first()).toContainText('Masih dua. Satu sudah');
  await page.getByRole('button', { name: 'Kembali' }).first().click();

  // What was searched and opened is offered again once the person goes to the field.
  await page.getByTestId('chat-search.field').first().fill('');
  await page.getByTestId('chat-search.field').first().click();
  await expect(page.getByTestId('chat-recent').first()).toContainText('masih dua');
  await page.waitForTimeout(300);
  await shoot(page, 'search-recent');
  await tap(page, 'chat-recent');
  await expect(page.getByTestId('chat-search.field').first()).toHaveValue('masih dua');
  await page.getByText('Masih dua.', { exact: false }).first().click();

  // From the conversation: its own search, which names who wrote each find.
  await tap(page, 'chat-search-in');
  await expect(page.getByTestId('chat-search.placeholder').first()).toContainText(
    'Cari di chat ini',
  );
  await expect(page.getByTestId('chat-recent').first()).toContainText('masih dua');
  await page.waitForTimeout(300);
  await shoot(page, 'search-in-idle');
  await page.getByTestId('chat-search.field').first().fill('dua');
  await expect(page.getByText('Masih dua.', { exact: false }).first()).toBeVisible();
  await page.waitForTimeout(500);
  await shoot(page, 'search-in-finds');
  await page.getByTestId('chat-search.field').first().fill('zzzqqq');
  await expect(page.getByTestId('chat-find-none').first()).toContainText('Tidak ditemukan');
  await page.getByTestId('chat-search.field').first().fill('masih');
  await page.getByText('Masih dua.', { exact: false }).first().click();
  await expect(page.getByTestId('chat-room').first()).toContainText('Masih dua. Satu sudah');
  // Back goes to the search as it was, then to the conversation.
  await page.getByRole('button', { name: 'Kembali' }).first().click();
  await expect(page.getByTestId('chat-search.field').first()).toHaveValue('masih');
  await page.getByRole('button', { name: 'Kembali' }).first().click();
  await expect(page.getByTestId('chat-room').first()).toBeVisible();
  await page.getByRole('button', { name: 'Kembali' }).first().click();

  // The list of recent searches is emptied only after asking.
  await page.getByTestId('chat-search.field').first().fill('');
  await page.getByTestId('chat-search.field').first().click();
  await tap(page, 'chat-recent-forget');
  await page.waitForTimeout(300);
  await shoot(page, 'search-recent-forget');
  await page.getByRole('button', { name: 'Hapus' }).last().click();
  await expect(page.getByTestId('chat-recent')).toHaveCount(0);
});

test('a message is answered with one reaction, which shows under it with who gave it', async ({
  page,
}) => {
  await open(page, 'ready');
  await page.getByRole('button', { name: 'Mengerti' }).first().click();
  await page.getByTestId('chat-inbox').first().getByText('Bolusi Sorong').first().click();
  // Others' reactions are counted under the message they were given to.
  const counted = page.getByTestId('chat-reactions').filter({ hasText: '👍 2' }).first();
  await counted.scrollIntoViewIfNeeded();
  await page.waitForTimeout(300);
  await shoot(page, 'reactions');
  // The row lists who gave what.
  await counted.click();
  await expect(page.getByTestId('chat-reacted-row')).toHaveCount(3);
  await expect(page.getByTestId('chat-reacted').first()).toContainText('Ani Wijayanti');
  await page.waitForTimeout(300);
  await shoot(page, 'reaction-who-others');
  await page.getByRole('button', { name: 'Tutup' }).first().click();

  // A pressed message offers the reactions above what else can be done with it.
  await page
    .locator('[data-testid^="chat-message-"]')
    .filter({ hasText: 'LCD iPhone 11 masih ada?' })
    .filter({ hasNotText: 'Masih dua' })
    .first()
    .click();
  await expect(page.getByTestId('chat-react').first()).toBeVisible();
  await page.waitForTimeout(300);
  await shoot(page, 'reaction-pick');
  await tap(page, 'chat-react-1');
  const given = page.getByTestId('chat-reactions').filter({ hasText: '❤️' }).first();
  await expect(given).toBeVisible();
  await page.waitForTimeout(300);
  await shoot(page, 'reaction-given');

  // The row under the message lists who reacted, and the person takes their own back there.
  await given.click();
  await expect(page.getByTestId('chat-reacted').first()).toContainText('Anda');
  await page.waitForTimeout(300);
  await shoot(page, 'reaction-who');
  await tap(page, 'chat-reacted-own');
  await expect(page.getByTestId('chat-room').first()).not.toContainText('❤️');
});

test('a chat is muted from its row or its info, marked in the list and left off the Chat count', async ({
  page,
}) => {
  await page.goto('/?screen=repair&state=owner');
  await expect(page.getByTestId('shell-tabs.chat.count').first()).toHaveText('4');
  await tap(page, 'shell-tabs.chat');
  await page.getByRole('button', { name: 'Mengerti' }).first().click();
  // A long press on a row offers what can be done with the whole chat.
  const row = page
    .locator('[data-testid^="chat-row-"]')
    .filter({ hasText: 'Bolusi Sorong' })
    .first();
  // In view and still first: a list that scrolls under a held finger takes the press for a scroll.
  await row.scrollIntoViewIfNeeded();
  await atRest(row);
  await row.click({ delay: 700 });
  await expect(page.getByTestId('chat-row-menu').first()).toBeVisible();
  await page.waitForTimeout(300);
  await shoot(page, 'mute-menu');
  await tap(page, 'chat-row-mute');
  await expect(row).toHaveAccessibleName(/Dibisukan/);
  await expect(page.getByTestId('chat-room')).toHaveCount(0);
  // Of its two unread messages only the one that names the person still counts.
  await expect(page.getByTestId('shell-tabs.chat.count').first()).toHaveText('3');
  await page.waitForTimeout(300);
  await shoot(page, 'mute-inbox');

  // The same choice sits in the chat's info, where it is turned back on.
  await row.click();
  await tap(page, 'chat-info');
  await expect(page.getByTestId('chat-mute').first().getByRole('switch')).toBeChecked();
  await shoot(page, 'mute-info');
  await tap(page, 'chat-mute');
  await expect(page.getByTestId('chat-mute').first().getByRole('switch')).not.toBeChecked();
});

test('a person is named with "@": offered above the field, marked in the message and in the list', async ({
  page,
}) => {
  await open(page, 'ready');
  // A message that names the person is marked on its chat in the list.
  await expect(page.getByTestId('chat-mentioned')).toHaveCount(1);
  await shoot(page, 'mention-inbox');
  await page.getByTestId('chat-inbox').first().getByText('Bolusi Sorong').first().click();
  await expect(page.getByTestId('chat-room').first()).toContainText('@Budi Santoso');

  // An "@" offers the people of the chat; more letters narrow them, a press writes the name.
  const field = page.getByTestId('chat-composer.field').first();
  await field.fill('Tolong @');
  await expect(page.locator('[data-testid^="chat-name-"]')).toHaveCount(3);
  await page.waitForTimeout(300);
  await shoot(page, 'mention-pick');
  await field.fill('Tolong @fi');
  await expect(page.locator('[data-testid^="chat-name-"]')).toHaveCount(1);
  await page.waitForTimeout(300);
  await shoot(page, 'mention-narrowed');
  await page.locator('[data-testid^="chat-name-"]').first().click();
  await expect(field).toHaveValue('Tolong @Fitri Handayani ');
  await expect(page.getByTestId('chat-naming')).toHaveCount(0);
  await field.fill('Tolong @Fitri Handayani cek stok LCD.');
  await tap(page, 'chat-composer.send');
  await expect(page.getByTestId('chat-room').first()).toContainText('cek stok LCD.');
  await page.waitForTimeout(300);
  await shoot(page, 'mention-sent');
});

test('an announcement is confirmed with a small "Sudah dibaca", and its writer sees who has', async ({
  page,
}) => {
  await open(page, 'ready');
  await page.getByTestId('chat-inbox').first().getByText('Bolusi Sorong').first().click();
  await expect(page.getByTestId('chat-room').first()).toContainText('Pengumuman');
  await page.getByTestId('chat-ack').first().scrollIntoViewIfNeeded();
  await page.waitForTimeout(300);
  await shoot(page, 'announcement');
  await tap(page, 'chat-ack');
  await expect(page.getByTestId('chat-acked').first()).toBeVisible();
  await expect(page.getByTestId('chat-ack')).toHaveCount(0);
  await page.waitForTimeout(300);
  await shoot(page, 'announcement-acked');

  // Someone whose role allows it sends one from the adding sheet.
  await tap(page, 'chat-composer.attach');
  await expect(page.getByTestId('chat-announce').first()).toBeVisible();
  await shoot(page, 'announcement-offer');
  await tap(page, 'chat-announce');
  await expect(page.getByTestId('chat-announcing').first()).toBeVisible();
  await page
    .getByTestId('chat-composer.field')
    .first()
    .fill('Besok toko tutup pukul 17.00 untuk stok opname.');
  await shoot(page, 'announcement-staged');
  await tap(page, 'chat-composer.send');
  await expect(page.getByTestId('chat-announcing')).toHaveCount(0);
  await expect(page.getByTestId('chat-readers').first()).toContainText('2 dari 3 sudah membaca');
  await page.waitForTimeout(300);
  await shoot(page, 'announcement-sent');
  await tap(page, 'chat-readers');
  await expect(page.getByTestId('chat-readers-waiting').first()).toContainText('Joseph');
  await shoot(page, 'announcement-readers');
});

test('a message becomes a task for someone, is marked done, and the tasks are listed in one place', async ({
  page,
}) => {
  await open(page, 'ready');
  // The list of chats says how many tasks wait for the person.
  await expect(page.getByTestId('chat-tasks-open').first()).toHaveAccessibleName(
    'Tugas, 2 tugas untuk Anda',
  );
  await shoot(page, 'task-inbox');
  await tap(page, 'chat-tasks-open');
  await expect(page.getByTestId('chat-tasks-mine').first()).toContainText('Pak Yance');
  await expect(page.getByTestId('chat-tasks-asked').first()).toContainText('Untuk Dewi Lestari');
  await expect(page.getByTestId('chat-tasks-done').first()).toContainText('Redmi Note 12');
  await shoot(page, 'task-list');
  // The round mark finishes one; it moves to the finished ones.
  await page.getByTestId('chat-tasks-mine').first().getByTestId('chat-task-mark').first().click();
  await expect(page.getByTestId('chat-tasks-mine').first()).not.toContainText('Pak Yance');
  await expect(page.getByTestId('chat-tasks-done').first()).toContainText('Pak Yance');
  await shoot(page, 'task-list-done');
  // A row opens its message, where the task stands under it.
  await page.getByTestId('chat-tasks-mine').first().getByTestId('chat-task-open').first().click();
  await expect(page.getByTestId('chat-task').first()).toBeVisible();
  await page.waitForTimeout(400);
  await shoot(page, 'task-in-chat');

  // Any message is made a task from its menu: for whom, and by when.
  await page.getByText('Sudah saya catat di Belanja.').first().click();
  await expect(page.getByTestId('chat-task-make').first()).toBeVisible();
  await shoot(page, 'task-offer');
  await tap(page, 'chat-task-make');
  await expect(page.getByTestId('chat-task-save').first()).toBeDisabled();
  await page.getByTestId('chat-task-form').first().getByText('Fitri Handayani').first().click();
  await tap(page, 'chat-task-due.tomorrow');
  await shoot(page, 'task-form');
  await tap(page, 'chat-task-save');
  await expect(page.getByTestId('chat-task-form')).toHaveCount(0);
  await expect(page.getByTestId('chat-room').first()).toContainText('Paling lambat besok');
  await page.waitForTimeout(300);
  await shoot(page, 'task-made');
});

test('an owner reads every conversation, with what was deleted and what was written before an edit', async ({
  page,
}) => {
  await open(page, 'ready');
  await expect(page.getByTestId('chat-all-open').first()).toContainText('Semua percakapan');
  await shoot(page, 'all-inbox');
  await tap(page, 'chat-all-open');
  // A chat between two other people is listed, and says that something in it was deleted.
  const list = page.getByTestId('chat-all').first();
  await expect(list).toContainText('Ani Wijayanti dan Citra Rumbiak');
  await expect(list.getByTestId('chat-all-row-deleted').first()).toBeVisible();
  await shoot(page, 'all-list');
  await page.getByTestId('chat-all-search.field').first().fill('citra');
  await expect(list).toContainText('Ani Wijayanti dan Citra Rumbiak');
  await shoot(page, 'all-list-search');
  // Words are searched in deleted messages and in what was edited away, and open there.
  await page.getByTestId('chat-all-search.field').first().fill('280 ribu');
  const find = list.locator('[data-testid^="chat-find-"][role="button"]');
  await expect(find).toHaveCount(1);
  await expect(find).toContainText('Sebelum diedit');
  await shoot(page, 'all-search-words');
  await page.getByTestId('chat-all-search.field').first().fill('zzzz');
  await expect(list.getByTestId('chat-all-note').first()).toHaveText('Tidak ditemukan');
  await shoot(page, 'all-search-none');
  await page.getByTestId('chat-all-search.field').first().fill('');
  await tap(page, 'chat-all-deleted-only');
  await expect(find.first()).toContainText('Dihapus');
  await shoot(page, 'all-deleted-only');
  await find.filter({ hasText: 'tanpa dicatat' }).click();
  // The deleted message reads as it was written, and the edited one shows its first words.
  const room = page.getByTestId('chat-all-room').first();
  await expect(room).toContainText('Satu saya bawa dulu tanpa dicatat, besok saya ganti.');
  await expect(room.getByTestId('chat-removed').first()).toContainText('Dihapus');
  await expect(room.getByTestId('chat-all-earlier').first()).toContainText('280 ribu');
  await expect(room.getByTestId('chat-all-read-only').first()).toContainText(
    'Anda hanya bisa membaca',
  );
  // Nothing is written from here.
  await expect(page.getByTestId('chat-composer')).toHaveCount(0);
  await page.waitForTimeout(300);
  await shoot(page, 'all-room');
});

test('a chat with unread messages opens at "Pesan baru", who is there under its name', async ({
  page,
}) => {
  await open(page, 'store');
  const line = page.getByTestId('chat-new-line').first();
  await expect(line).toBeVisible();
  await expect(line).toHaveText('Pesan baru');
  await atRest(line);
  await shoot(page, 'new-line');
  // It stays there while the messages under it are read.
  await expect(page.getByTestId('chat-room.subtitle').first()).toHaveText('4 anggota');

  await open(page, 'direct');
  await expect(page.getByTestId('chat-room.subtitle').first()).toHaveText('Sedang aktif');
  await expect(page.getByTestId('chat-new-line')).toHaveCount(0);
  await open(page, 'group');
  await expect(page.getByTestId('chat-room.subtitle').first()).toHaveText('Citra mengetik…');
  await shoot(page, 'typing');
});

test('the pins of a chat are gone through one by one, and a fourth asks which goes', async ({
  page,
}) => {
  await open(page, 'store');
  const bar = page.getByTestId('chat-pin-open').first();
  await expect(bar).toContainText('1 dari 3');
  await bar.click();
  await expect(bar).toContainText('1 dari 3');
  await bar.click();
  await expect(bar).toContainText('2 dari 3');
  await bar.click();
  await expect(bar).toContainText('3 dari 3');
  await page.waitForTimeout(500);
  await shoot(page, 'pin-gone-to');

  await tap(page, 'chat-newest');
  await page.waitForTimeout(400);
  await page.getByText('Mohon cetak ulang notanya.').first().click();
  await tap(page, 'chat-action-more');
  await tap(page, 'chat-action-pin');
  await expect(page.getByTestId('chat-pins-full').first()).toContainText(
    'Ganti pesan yang disematkan?',
  );
  await shoot(page, 'pin-full');
  await tap(page, 'chat-pins-full.confirm');
  await expect(page.getByTestId('chat-pin-text').first()).toContainText('Mohon cetak ulang');
  await expect(bar).toContainText('1 dari 3');
  await tap(page, 'chat-pin-remove');
  await expect(page.getByTestId('chat-room').first()).toContainText('Sematan dilepas.');
  // Taken back before it was sent, so the one it was to replace is still there.
  await expect(page.getByTestId('chat-pin-text').first()).not.toContainText('Mohon cetak ulang');
  await expect(bar).toContainText('1 dari 3');
});

test('a message is sent on to the chats chosen for it, five at most', async ({ page }) => {
  await open(page, 'group');
  await expect(page.getByTestId('chat-forwarded').first()).toBeVisible();
  await page.getByText('Speakernya berbunyi seperti ini.').first().click();
  await tap(page, 'chat-action-forward');
  await tap(page, 'chat-forward-submit');
  await expect(page.getByTestId('chat-forward-note').first()).toHaveText(
    'Pilih minimal satu tujuan.',
  );
  await page.getByTestId('chat-forward-search').first().locator('input').fill('Ani Wij');
  const ani = page.getByTestId('chat-forward').getByRole('checkbox');
  await expect(ani).toHaveCount(1);
  await ani.click();
  await page.getByTestId('chat-forward-search').first().locator('input').fill('Yohana');
  await expect(ani).toHaveCount(0);
  await expect(page.getByTestId('chat-forward-chosen').first()).toHaveText(
    'Dipilih: Ani Wijayanti',
  );
  await shoot(page, 'forward-none');
  await page.getByTestId('chat-forward-search').first().locator('input').fill('');
  await page
    .getByTestId('chat-forward')
    .getByRole('checkbox', { name: /Joseph/ })
    .click();
  await expect(page.getByTestId('chat-forward-submit').first()).toContainText('Teruskan (2)');
  await shoot(page, 'forward');
  // A colleague never chatted with is listed under the chats.
  const never = page.getByTestId('chat-forward').getByRole('checkbox', { name: /Fitri/ });
  await never.scrollIntoViewIfNeeded();
  await expect(page.getByTestId('chat-forward').first()).toContainText('Belum pernah chat');
  await never.click();
  await expect(page.getByTestId('chat-forward-submit').first()).toContainText('Teruskan (3)');
  await shoot(page, 'forward-people');
  await tap(page, 'chat-forward-submit');
  await expect(page.getByTestId('chat-forward')).toHaveCount(0);
  await expect(page.getByTestId('chat-room').first()).toContainText('Pesan diteruskan.');
  await page.waitForTimeout(300);
  await shoot(page, 'forwarded');
});

test("who has read one of the person's own messages is listed", async ({ page }) => {
  await open(page, 'store');
  // By its edge: the address in it opens the browser.
  await page
    .locator('[data-testid^="chat-message-"]')
    .filter({ hasText: 'Rp 85.000 sebuah' })
    .click({ position: { x: 4, y: 4 } });
  await tap(page, 'chat-action-more');
  await shoot(page, 'message-rare');
  await tap(page, 'chat-action-info');
  await expect(page.getByTestId('chat-info-read').first()).toContainText('Dibaca (2)');
  await expect(page.getByTestId('chat-info-waiting').first()).toContainText('Joseph');
  await shoot(page, 'message-info');
});

test('more reactions are behind "+", and one of them is given', async ({ page }) => {
  await open(page, 'group');
  await page.getByText('Speakernya berbunyi seperti ini.').first().click();
  await shoot(page, 'reaction-usual');
  await tap(page, 'chat-react-open');
  await expect(
    page.getByTestId('chat-react-all').getByRole('button', { name: /^Beri/ }),
  ).toHaveCount(30);
  await shoot(page, 'reaction-more');
  await tap(page, 'chat-react-more-0');
  await expect(page.getByTestId('chat-reactions').last()).toContainText('✅');
  await page.getByText('Speakernya berbunyi seperti ini.').first().click();
  await tap(page, 'chat-react-1');
  await page.getByText('Speakernya berbunyi seperti ini.').first().click();
  await shoot(page, 'reaction-own');
});

test('a chat is marked unread and read from its row, and who types shows in the list', async ({
  page,
}) => {
  await open(page, 'ready');
  await page.getByRole('button', { name: 'Mengerti' }).first().click();
  const row = (name: string) =>
    page.locator('[data-testid^="chat-row-"]').filter({ hasText: name }).first();
  await expect(row('Teknisi Papua Barat')).toContainText('Citra mengetik…');
  await expect(row('Dewi Lestari').getByTestId('chat-marked')).toBeVisible();
  await shoot(page, 'inbox-typing');
  const press = async (name: string) => {
    await row(name).scrollIntoViewIfNeeded();
    await atRest(row(name));
    await row(name).click({ delay: 700 });
    await expect(page.getByTestId('chat-row-mark').first()).toBeVisible();
    await page.waitForTimeout(300);
  };
  await press('Teknisi Papua Barat');
  await expect(page.getByTestId('chat-row-mark').first()).toContainText('Tandai belum dibaca');
  await shoot(page, 'mark-menu');
  await tap(page, 'chat-row-mark');
  await expect(row('Teknisi Papua Barat').getByTestId('chat-marked')).toBeVisible();
  await expect(page.getByTestId('chat-row-menu')).toHaveCount(0);
  await shoot(page, 'inbox-marked');
  await press('Bolusi Sorong');
  await expect(page.getByTestId('chat-row-mark').first()).toContainText('Tandai sudah dibaca');
  await tap(page, 'chat-row-mark');
  await expect(row('Bolusi Sorong').getByTestId('chat-unread')).toHaveCount(0);
  // Not here now: when they last were.
  await row('Joseph').click();
  await expect(page.getByTestId('chat-room.subtitle').first()).toContainText('Aktif ');
  await shoot(page, 'last-seen');
});

test('ten photos are as many as a message takes, and the phone says so', async ({ page }) => {
  await open(page, 'group');
  for (let round = 0; round < 4; round += 1) {
    await tap(page, 'chat-composer.attach');
    await tap(page, 'chat-photo-source-file');
    await expect(page.getByTestId('chat-photo-sources')).toHaveCount(0);
    await expect(page.locator('[data-testid^="chat-staged-remove-"]')).toHaveCount(
      Math.min(10, (round + 1) * 3),
    );
  }
  await expect(page.getByTestId('chat-photos-full').first()).toHaveText('10 foto (maksimal)');
  await shoot(page, 'photos-full');
  await tap(page, 'chat-composer.send');
  await expect(page.getByTestId('chat-photos-full')).toHaveCount(0);
  await page.waitForTimeout(500);
  await shoot(page, 'photos-sent');
});

test('a message that waits is changed before anyone reads it', async ({ page }) => {
  await open(page, 'direct');
  await page.getByRole('button', { name: 'Mengerti' }).first().click();
  await page.getByText('Notanya saya cetak sekarang.').first().click();
  await expect(page.getByTestId('chat-action-discard').first()).toBeVisible();
  await shoot(page, 'waiting-actions');
  await tap(page, 'chat-action-edit');
  await expect(page.getByTestId('chat-target').first()).toContainText('Notanya saya cetak');
  await page.getByTestId('chat-composer.field').first().fill('Notanya saya cetak nanti sore.');
  await tap(page, 'chat-composer.send');
  const room = page.getByTestId('chat-room').first();
  await expect(room).toContainText('Notanya saya cetak nanti sore.');
  await expect(room).not.toContainText('Notanya saya cetak sekarang.');
  await expect(page.getByTestId('chat-tick-waiting').last()).toBeVisible();
  await shoot(page, 'waiting-changed');
});

test('a photo that will never come is said on its message, to its writer and to others', async ({
  page,
}) => {
  await open(page, 'left');
  const lost = page.getByTestId('chat-lost');
  // The newest is drawn first.
  await expect(lost.first()).toHaveText('Foto gagal dikirim. Kirim lagi sebagai pesan baru.');
  await expect(lost.last()).toHaveText('Foto gagal dikirim.');
  await expect(page.getByTestId('chat-tick-lost').first()).toBeVisible();
  await atRest(lost.last());
  await shoot(page, 'lost-photo');
});

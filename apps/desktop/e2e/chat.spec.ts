// Chat on the PC: the list of conversations beside the open one, writing and answering a message,
// starting a chat or a group, and who is in a group. Checked against the layout rules at the
// counter sizes. Screenshots go to e2e/artifacts/chat/.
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

const ARTIFACTS = path.join(import.meta.dirname, 'artifacts', 'chat');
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
  test(`staff chat with each other at ${String(width)}×${String(height)}`, async () => {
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

    // A Kasir reads their own conversations; the owner reads every one and announces.
    await page.getByTestId('nav.chat').click();
    await expect(page.getByTestId('desktop.chat.none')).toBeVisible();
    await expect(page.getByText('Semua percakapan')).toHaveCount(0);
    await page.getByTestId('desktop.person').click();
    await page.getByRole('menuitem', { name: 'Andi Pratama' }).click();
    await page.getByTestId('nav.attention').waitFor();

    // The sidebar counts what is unread before Chat is opened.
    await expect(page.getByTestId('nav.chat.count')).toHaveText('4');
    await page.getByTestId('nav.chat').click();
    await expect(page.getByTestId('desktop.chat.none')).toBeVisible();
    // A change the server turned down is said until the person has read it.
    await expect(page.getByTestId('desktop.chat.notDone')).toContainText('Gagal disimpan');
    await check(page, `not-done-${size}`);
    await page.getByTestId('desktop.chat.notDoneSeen').click();
    await expect(page.getByTestId('desktop.chat.notDone')).toHaveCount(0);
    await check(page, `list-${size}`);

    // The store's chat: reading it clears its count.
    const list = page.getByTestId('desktop.chat.list');
    await list.getByText('Bolusi Sorong').click();
    const room = page.getByTestId('desktop.chat.room');
    await expect(page.getByTestId('nav.chat.count')).toHaveText('2');
    await check(page, `store-${size}`);

    // A message is written and shows at once, newest at the bottom.
    const field = room.getByRole('textbox', { name: 'Pesan' });
    await field.fill('Stok LCD A12 tinggal dua.');
    await field.press('Enter');
    const sent = room.getByTestId('desktop.chat.message').last();
    await expect(sent).toContainText('Stok LCD A12 tinggal dua.');
    await expect(field).toHaveValue('');

    // Answering a message keeps what it answers over the field until it is sent.
    await room.getByTestId('desktop.chat.more').first().click();
    await page.getByRole('menuitem', { name: 'Balas' }).click();
    await expect(page.getByTestId('desktop.chat.target')).toBeVisible();
    await expect(field).toBeFocused();
    await field.fill('Siap.');
    await check(page, `reply-${size}`);
    await field.press('Enter');
    await expect(page.getByTestId('desktop.chat.target')).toHaveCount(0);

    // What is half written stays with its conversation, and the list says so.
    await field.fill('Besok saya cek');
    await list.getByText('Gita Maharani').click();
    await expect(list.getByText('Draf: Besok saya cek')).toBeVisible();
    // A colleague who has left can be read and not written to; a late message says when it is from.
    await expect(page.getByTestId('desktop.chat.closed')).toContainText('sudah tidak aktif');
    await expect(field).toHaveCount(0);
    await expect(room.getByText('Ditulis', { exact: false })).toBeVisible();
    await expect(room.getByText('Foto masih dikirim')).toBeVisible();
    await check(page, `left-${size}`);
    await list.getByText('Bolusi Sorong').click();
    await expect(field).toHaveValue('Besok saya cek');
    await field.fill('');

    // A changed message shows what it said before; the person's own can be deleted, after asking.
    const own = room
      .getByTestId('desktop.chat.message')
      .filter({ hasText: 'Sedang saya kerjakan' });
    await own.getByTestId('desktop.chat.more').click();
    await expect(page.getByRole('menuitem', { name: 'Hapus pesan' })).toBeVisible();
    await check(page, `own-menu-${size}`);
    await page.getByRole('menuitem', { name: 'Lainnya' }).click();
    await page.getByRole('menuitem', { name: 'Lihat sebelum diedit' }).click();
    await expect(page.getByTestId('desktop.chat.versions')).toContainText('selesai pukul 15.00');
    await check(page, `versions-${size}`);
    await page.getByTestId('desktop.chat.versions').getByRole('button', { name: 'Tutup' }).click();
    await own.getByTestId('desktop.chat.more').click();
    await page.getByRole('menuitem', { name: 'Hapus pesan' }).click();
    await expect(page.getByTestId('desktop.chat.delete')).toBeVisible();
    await check(page, `delete-${size}`);
    await page
      .getByTestId('desktop.chat.delete')
      .getByRole('button', { name: 'Hapus pesan' })
      .click();
    await expect(own).toHaveCount(0);
    await expect(room.getByText('Pesan dihapus')).toHaveCount(2);

    // A group: its people, and a message the server refused with what to do about it.
    await list.getByText('Teknisi Papua Barat').click();
    await expect(room.getByTestId('desktop.chat.refused')).toBeVisible();
    await check(page, `group-${size}`);

    // Photos sit in their message and open whole, one at a time.
    await expect(room.getByTestId('desktop.chat.photo')).toHaveCount(5);
    // Scrolled up, one press leads back to the newest.
    await room.getByTestId('desktop.chat.lines').evaluate((lines) => lines.scrollTo(0, 0));
    await expect(room.getByTestId('desktop.chat.newest')).toBeVisible();
    await check(page, `scrolled-up-${size}`);
    await room.getByTestId('desktop.chat.newest').click();
    await expect(room.getByTestId('desktop.chat.newest')).toHaveCount(0);
    await room.getByRole('button', { name: 'Buka foto: 2 dari 5' }).click();
    await expect(page.getByRole('dialog')).toContainText('2 dari 5');
    // The shared viewer draws over a see-through backdrop, which the layout rules cannot measure.
    await page.waitForTimeout(500);
    await shoot(page, { path: path.join(ARTIFACTS, `photo-viewer-${size}.png`) });
    await page.getByRole('dialog').getByRole('button', { name: 'Tutup' }).click();

    // A photo from the camera or this PC waits over the field; it needs no words to be sent.
    await page.getByTestId('desktop.chat.photo.add').click();
    await expect(page.getByRole('menuitem', { name: 'Ambil foto' })).toBeVisible();
    await check(page, `photo-sources-${size}`);
    await page.getByRole('menuitem', { name: 'Pilih foto dari komputer' }).click();
    await expect(page.getByTestId('desktop.chat.staged').getByRole('listitem')).toHaveCount(1);
    await expect(page.getByRole('menu')).toHaveCount(0);
    await page.getByTestId('desktop.chat.photo.add').click();
    await page.getByRole('menuitem', { name: 'Pilih foto dari komputer' }).click();
    await expect(page.getByTestId('desktop.chat.staged').getByRole('listitem')).toHaveCount(2);
    await page.getByTestId('desktop.chat.staged.remove').first().click();
    await expect(page.getByTestId('desktop.chat.staged').getByRole('listitem')).toHaveCount(1);
    await check(page, `photo-staged-${size}`);
    await page.getByTestId('desktop.chat.composer.send').click();
    await expect(page.getByTestId('desktop.chat.staged')).toHaveCount(0);
    await expect(room.getByTestId('desktop.chat.photo')).toHaveCount(6);
    await check(page, `photo-sent-${size}`);

    // A voice note plays from its bubble; one is recorded where the field is and sent at once.
    await room.getByRole('button', { name: 'Putar pesan suara' }).first().click();
    await expect(room.getByRole('button', { name: 'Jeda' })).toHaveCount(1);
    await check(page, `voice-playing-${size}`);
    await room.getByRole('button', { name: 'Jeda' }).click();
    await page.getByRole('button', { name: 'Rekam pesan suara' }).click();
    await expect(page.getByTestId('desktop.chat.recording')).toContainText('Merekam');
    await page.waitForTimeout(1200);
    await check(page, `voice-recording-${size}`);
    await page.getByTestId('desktop.chat.recordingDone').click();
    await expect(page.getByTestId('desktop.chat.recording')).toHaveCount(0);
    await expect(room.getByRole('button', { name: 'Putar pesan suara' })).toHaveCount(2);
    await check(page, `voice-sent-${size}`);

    // A short video sits in its bubble as a row with one play button, and recording one is
    // offered beside the photo sources (the recorder itself needs a real camera).
    await expect(room.getByRole('button', { name: 'Putar video' })).toHaveCount(1);
    await room.getByRole('button', { name: 'Putar video' }).scrollIntoViewIfNeeded();
    await check(page, `video-${size}`);
    await page.getByTestId('desktop.chat.photo.add').click();
    await expect(page.getByRole('menuitem', { name: 'Rekam video' })).toBeVisible();
    await check(page, `video-sources-${size}`);

    // A document: chosen from the same menu, it waits above the field with its name and size, goes
    // alone with the words beside it, and a sent one is saved from its bubble.
    await page.getByRole('menuitem', { name: 'Pilih dokumen' }).click();
    const staged = page.getByTestId('desktop.chat.staged.file');
    await expect(staged).toContainText('Nota supplier 14 Desember.pdf');
    await expect(staged).toContainText('1,2 MB');
    await field.fill('Nota dari supplier kemarin');
    await check(page, `file-staged-${size}`);
    await page.getByTestId('desktop.chat.composer.send').click();
    await expect(page.getByTestId('desktop.chat.staged')).toHaveCount(0);
    const document = room.getByTestId('desktop.chat.message').last();
    await document.getByRole('button', { name: 'Simpan' }).click();
    await expect(document.getByText('File disimpan.')).toBeVisible();
    await check(page, `file-sent-${size}`);

    await page.getByTestId('desktop.chat.info').click();
    await expect(page.getByTestId('desktop.chat.infoDialog')).toBeVisible();
    await check(page, `group-info-${size}`);
    await page
      .getByTestId('desktop.chat.infoDialog')
      .getByRole('button', { name: 'Tutup' })
      .click();

    // A new chat: everyone by name with their store; a group needs a name and someone in it.
    await page.getByTestId('desktop.chat.new').click();
    await expect(page.getByTestId('desktop.chat.people.pick')).toBeVisible();
    await check(page, `new-chat-${size}`);
    await page.getByTestId('desktop.chat.newGroup').click();
    await page.getByTestId('desktop.chat.people.submit').click();
    await expect(page.getByText('Tulis nama grup dulu.')).toBeVisible();
    await page.getByTestId('desktop.chat.group.name').fill('Kasir Sorong');
    await page.getByTestId('desktop.chat.people.group').getByText('Fitri Handayani').click();
    await page.getByTestId('desktop.chat.people.group').getByText('Dewi Lestari').click();
    await check(page, `new-group-${size}`);
    await page.getByTestId('desktop.chat.people.submit').click();
    await expect(room.getByRole('heading', { name: 'Kasir Sorong' })).toBeVisible();
    await expect(list.getByText('Kasir Sorong')).toBeVisible();

    // A servisan sent as a card shows what this person may read of it here, and opens it. One is
    // found to send by the same search as everywhere else, and waits over the field first.
    // One search finds conversations and every message: a slip in a word still finds it, a kind
    // alone lists everything of that kind, and a find opens its conversation at the message.
    await page.getByTestId('desktop.chat.search').fill('spekernya');
    await expect(
      list.getByText('Speakernya berbunyi seperti ini.', { exact: false }),
    ).toBeVisible();
    // The word it was found by is marked, slip and all.
    await expect(list.locator('strong')).toHaveText('Speakernya');
    await check(page, `search-typo-${size}`);
    await page.getByTestId('desktop.chat.search').fill('');
    await page.getByTestId('desktop.chat.kind.file').click();
    await expect(list.getByText('Daftar harga LCD Desember.pdf', { exact: false })).toBeVisible();
    await check(page, `search-files-${size}`);
    await page.getByTestId('desktop.chat.kind.file').click();
    await page.getByTestId('desktop.chat.search').fill('masih dua');
    await page.getByTestId('desktop.chat.find').first().click();
    await expect(room.getByText('Masih dua. Satu sudah', { exact: false })).toBeVisible();
    // The found message is brought whole into view, wherever the conversation was.
    await expect(room.getByText('Masih dua. Satu sudah', { exact: false })).toBeInViewport({
      ratio: 1,
    });
    await check(page, `search-opened-${size}`);
    await page.getByTestId('desktop.chat.search').fill('zzzqqq');
    await expect(page.getByTestId('desktop.chat.findNone')).toContainText('Tidak ditemukan');
    await check(page, `search-none-${size}`);
    await page.getByTestId('desktop.chat.search').fill('');

    // What was searched and opened is offered again at the field, and the conversation's own
    // search keeps the finds to that conversation, each headed by who wrote it.
    await page.getByTestId('desktop.chat.search').focus();
    await expect(page.getByTestId('desktop.chat.recent').first()).toContainText('masih dua');
    await check(page, `search-recent-${size}`);
    await page.getByTestId('desktop.chat.searchIn').click();
    await expect(page.getByTestId('desktop.chat.scope')).toContainText('Hanya di');
    await expect(page.getByTestId('desktop.chat.search')).toBeFocused();
    await page.getByTestId('desktop.chat.recent').first().click();
    await expect(page.getByTestId('desktop.chat.search')).toHaveValue('masih dua');
    await expect(page.getByTestId('desktop.chat.find')).toHaveCount(1);
    await check(page, `search-in-${size}`);

    // A message is answered with one reaction: counted under it, named on hover, taken back by
    // pressing it again.
    const asked = room
      .getByTestId('desktop.chat.message')
      .filter({ hasText: 'LCD iPhone 11 masih ada?' })
      .first();
    await expect(room.getByTestId('desktop.chat.reactions').first()).toContainText('👍 2');
    await asked.getByTestId('desktop.chat.react').click();
    await expect(asked.getByTestId('desktop.chat.reactPick')).toBeVisible();
    await check(page, `reaction-pick-${size}`);
    await asked.getByRole('button', { name: 'Beri reaksi ❤️' }).click();
    await expect(asked.getByTestId('desktop.chat.reactions')).toContainText('❤️');
    await check(page, `reaction-given-${size}`);
    await asked.getByRole('button', { name: 'Hapus reaksi ❤️' }).click();
    await expect(asked.getByTestId('desktop.chat.reactions')).toHaveCount(0);
    await page.getByTestId('desktop.chat.scopeClear').click();
    await expect(page.getByTestId('desktop.chat.scope')).toHaveCount(0);
    await page.getByTestId('desktop.chat.search').fill('');
    await page.getByTestId('desktop.chat.recentForget').click();
    await page.getByRole('dialog').getByRole('button', { name: 'Hapus' }).click();
    await expect(page.getByTestId('desktop.chat.recent')).toHaveCount(0);

    // A person is named with "@": offered above the field, Enter takes the first, and the name
    // is marked in the message.
    const write = page.getByTestId('desktop.chat.composer.field');
    await write.fill('Tolong @');
    await expect(page.getByTestId('desktop.chat.name')).toHaveCount(3);
    await check(page, `mention-pick-${size}`);
    await write.fill('Tolong @fi');
    await expect(page.getByTestId('desktop.chat.name')).toHaveCount(1);
    await write.press('Enter');
    await expect(write).toHaveValue('Tolong @Fitri Handayani ');
    await write.pressSequentially('cek stok LCD.');
    await write.press('Enter');
    await expect(room.locator('strong', { hasText: '@Fitri Handayani' })).toBeVisible();
    await check(page, `mention-sent-${size}`);

    // An announcement is confirmed with a small "Sudah dibaca"; its writer sees who has.
    await expect(room.getByTestId('desktop.chat.announcement')).toHaveCount(2);
    await room.getByTestId('desktop.chat.ack').scrollIntoViewIfNeeded();
    await check(page, `announcement-${size}`);
    await room.getByTestId('desktop.chat.ack').click();
    await expect(room.getByTestId('desktop.chat.acked')).toBeVisible();
    await expect(room.getByTestId('desktop.chat.ack')).toHaveCount(0);
    await page.getByTestId('desktop.chat.photo.add').click();
    await page.getByRole('menuitem', { name: 'Kirim sebagai pengumuman' }).click();
    await expect(page.getByTestId('desktop.chat.announcing')).toBeVisible();
    await write.fill('Besok toko tutup pukul 17.00 untuk stok opname.');
    // The adding button's name went with its menu: it does not cover the bar.
    await expect(page.getByRole('tooltip')).toHaveCount(0);
    await check(page, `announcement-staged-${size}`);
    await write.press('Enter');
    await expect(page.getByTestId('desktop.chat.announcing')).toHaveCount(0);
    await expect(room.getByTestId('desktop.chat.announcement')).toHaveCount(3);
    await check(page, `announcement-sent-${size}`);
    await expect(room.getByTestId('desktop.chat.readers')).toContainText('2 dari 3 sudah membaca');
    await room.getByTestId('desktop.chat.readers').click();
    await expect(page.getByTestId('desktop.chat.readers.waiting')).toContainText('Joseph');
    await check(page, `announcement-readers-${size}`);
    await page.keyboard.press('Escape');

    // The person's tasks from chat are one press away: theirs, the ones they asked, the finished.
    await expect(page.getByTestId('desktop.chat.tasksOpen')).toHaveAttribute(
      'aria-label',
      '2 tugas untuk Anda',
    );
    await page.getByTestId('desktop.chat.tasksOpen').click();
    const tasks = page.getByTestId('desktop.chat.tasks');
    await expect(tasks.getByTestId('desktop.chat.tasks.mine')).toContainText('Pak Yance');
    await expect(tasks.getByTestId('desktop.chat.tasks.asked')).toContainText('Untuk Dewi Lestari');
    await check(page, `tasks-${size}`);
    await tasks
      .getByTestId('desktop.chat.tasks.mine')
      .getByTestId('desktop.chat.task.mark')
      .first()
      .click();
    await expect(tasks.getByTestId('desktop.chat.tasks.done')).toContainText('Pak Yance');
    await expect(page.getByTestId('desktop.chat.tasksOpen')).toHaveAttribute(
      'aria-label',
      '1 tugas untuk Anda',
    );
    // A row opens the message the task was made from.
    await tasks
      .getByTestId('desktop.chat.tasks.mine')
      .getByTestId('desktop.chat.task.open')
      .first()
      .click();
    await expect(tasks).toHaveCount(0);
    await expect(room.getByTestId('desktop.chat.task').first()).toBeVisible();
    await check(page, `task-in-chat-${size}`);
    await room.getByTestId('desktop.chat.task.done').first().click();
    await expect(room.getByTestId('desktop.chat.task.done')).toHaveCount(0);
    // Any message becomes a task from its menu: for whom, and by when.
    await room
      .getByTestId('desktop.chat.message')
      .filter({ hasText: 'Pelanggan ini minta dikabari' })
      .getByTestId('desktop.chat.more')
      .click();
    await page.getByRole('menuitem', { name: 'Jadikan tugas' }).click();
    const form = page.getByTestId('desktop.chat.task.form');
    await expect(page.getByTestId('desktop.chat.task.save')).toBeDisabled();
    await form.getByText('Fitri Handayani').click();
    await page.getByTestId('desktop.chat.task.due.tomorrow').click();
    await check(page, `task-form-${size}`);
    await page.getByTestId('desktop.chat.task.save').click();
    await expect(form).toHaveCount(0);
    await expect(room.getByText('Tugas untuk Fitri Handayani')).toBeVisible();
    await expect(room.getByText('Paling lambat besok')).toBeVisible();
    await check(page, `task-made-${size}`);

    // An owner reads every conversation, one they are not in too: a deleted message reads as it
    // was written, an edited one shows its first words, and nothing is written from there.
    await page.getByTestId('desktop.chat.allOpen').click();
    const all = page.getByTestId('desktop.chat.all');
    await expect(all.getByTestId('desktop.chat.all.pick')).toBeVisible();
    await expect(all.getByTestId('desktop.chat.all.row.deleted').first()).toBeVisible();
    await check(page, `all-list-${size}`);
    // Words are searched in what was edited away too; "Pesan dihapus" lists the deleted ones.
    await all.getByTestId('desktop.chat.all.search').fill('280 ribu');
    await expect(all.getByTestId('desktop.chat.find')).toHaveCount(1);
    await expect(all.getByTestId('desktop.chat.find.note')).toContainText('Sebelum diedit');
    await check(page, `all-search-${size}`);
    await all.getByTestId('desktop.chat.all.search').fill('');
    await all.getByTestId('desktop.chat.all.deletedOnly').click();
    await all.getByTestId('desktop.chat.find').filter({ hasText: 'tanpa dicatat' }).click();
    await expect(all.getByTestId('desktop.chat.all.room')).toContainText('tanpa dicatat');
    await check(page, `all-deleted-${size}`);
    await all.getByTestId('desktop.chat.all.deletedOnly').click();
    await all.getByTestId('desktop.chat.all.search').fill('citra');
    await all.getByText('Ani Wijayanti dan Citra Rumbiak').first().click();
    const read = all.getByTestId('desktop.chat.all.room');
    await expect(read).toContainText('Satu saya bawa dulu tanpa dicatat, besok saya ganti.');
    await expect(read.getByTestId('desktop.chat.removed')).toContainText('Dihapus');
    await expect(read.getByTestId('desktop.chat.all.earlier')).toContainText('280 ribu');
    await expect(read.getByTestId('desktop.chat.all.readOnly')).toBeVisible();
    await expect(page.getByTestId('desktop.chat.composer.send')).toHaveCount(0);
    await expect(read.getByTestId('desktop.chat.more')).toHaveCount(0);
    await check(page, `all-room-${size}`);
    await all.getByTestId('desktop.chat.all.back').click();
    await expect(all).toHaveCount(0);

    // A chat is muted from its header: marked in the list, and turned back on the same way.
    await page.getByTestId('desktop.chat.mute').click();
    await expect(list.getByTestId('desktop.chat.muted')).toHaveCount(1);
    await expect(page.getByTestId('desktop.chat.mutedHere')).toBeVisible();
    await expect(page.getByTestId('desktop.chat.mute')).toContainText('Bunyikan');
    await check(page, `muted-${size}`);
    await page.getByTestId('desktop.chat.mute').click();
    await expect(list.getByTestId('desktop.chat.muted')).toHaveCount(0);

    // A servisan of another store reads as its number and its store, and opens nothing.
    await list.getByText('Joseph').first().click();
    await expect(room.getByText('M4P-0031')).toBeVisible();
    await expect(room.getByText('Bolusi Manokwari')).toBeVisible();
    await expect(room.getByRole('button', { name: /Buka Servisan M4P-0031/ })).toHaveCount(0);
    await check(page, `card-readonly-${size}`);
    // A Kiriman and a supplier's bill from the Gudang read the same way: what it is, its number,
    // and where it is kept, for someone this PC holds nothing more for.
    await list.getByText('Dewi Lestari').click();
    await expect(room.getByText('KR-GJ-0045')).toBeVisible();
    await expect(room.getByText('TG-GJ-0018')).toBeVisible();
    await check(page, `card-kinds-${size}`);
    await list.getByText('Ani Wijayanti').click();
    const card = room.getByRole('button', { name: /Buka Servisan K7Q-0012/ });
    await expect(card).toContainText('Yohanis Wenda');
    await page.getByTestId('desktop.chat.photo.add').click();
    await page.getByRole('menuitem', { name: 'Pilih data toko' }).click();
    await expect(page.getByTestId('everywhere.field')).toBeFocused();
    await page.getByTestId('everywhere.field').fill('IC power');
    await expect(page.getByTestId('everywhere.group.inventory.items')).toBeVisible();
    await check(page, `card-pick-${size}`);
    await page.getByTestId('everywhere.group.inventory.items').getByRole('button').first().click();
    await expect(page.getByTestId('desktop.chat.staged.card')).toContainText('IC power');
    await check(page, `card-staged-${size}`);
    await page.getByTestId('desktop.chat.composer.send').click();
    await expect(page.getByTestId('desktop.chat.staged')).toHaveCount(0);
    await expect(room.getByRole('button', { name: /Buka Barang IC power/ })).toHaveCount(1);
    await check(page, `card-sent-${size}`);
    await card.click();
    await expect(page.getByText('K7Q-0012').first()).toBeVisible();
    await expect(page.getByTestId('desktop.chat.room')).toHaveCount(0);
  });
}

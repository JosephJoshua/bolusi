/**
 * The react-native-web visual + interaction suite (task 116).
 *
 * It navigates the exported web build to each screen-state (`?screen=&state=`), makes REAL role/text
 * assertions about the rendered DOM (never merely "a page loaded" — T-14), captures a screenshot per
 * state into `artifacts/`, and drives five genuine interactions (PIN key press, ID↔EN language
 * toggle, discard ConfirmSheet, the running shell's Settings entry point — task 124 — and the note
 * body wrapping instead of clipping — task 128). Every state
 * also asserts the mandatory "RNW browser approximation —
 * NOT device-verified" label is present, so no artifact can be mistaken for the device lane.
 *
 * HONEST CEILING: this is a browser approximation. It does not replace the device gates (27a/27b) or
 * native E2E (117); it is a fast visual feedback loop below them.
 */
import type { Page } from '@playwright/test';

import { atRest, expect, shoot as check, test } from './qa';
import { openReport } from './shell.js';

import * as tokens from '@bolusi/ui/tokens';

const APPROX_LABEL = 'RNW browser approximation — NOT device-verified';

/** The distinctively-named seed user (mirrors `src/web/seed.ts` PROBE_USER_NAME) — the data probe. */
const PROBE_USER = 'Andi Pratama';

async function open(page: Page, screen: string, state: string): Promise<void> {
  await page.goto(`/?screen=${screen}&state=${state}`);
  await expect(page.getByTestId(`web-harness-${screen}-${state}`)).toBeVisible();
  // The label is on every screen — assert it every time (the artifact-labelling requirement).
  await expect(page.getByTestId('rnw-approx-label').getByText(APPROX_LABEL)).toBeVisible();
}

const shoot = (page: Page, name: string) => check(page, 'screens', name, { fullPage: true });

/**
 * The four-states-plus screenshot matrix. Each row asserts a screen-SPECIFIC testID AND (where a
 * stable label exists) an i18n text, so a blank/stub page would red — that is the falsification T-14
 * demands, wired into the committed suite rather than left to a one-off.
 */
interface Row {
  readonly screen: string;
  readonly state: string;
  readonly testId: string;
  readonly text?: string;
}

const MATRIX: readonly Row[] = [
  // A read the phone cannot answer: offline, or the server did not take the person's PIN.
  {
    screen: 'read',
    state: 'notOnDevice',
    testId: 'ui.errorState.retry',
    text: 'Perlu internet untuk membuka ini.',
  },
  { screen: 'read', state: 'pinRefused', testId: 'ui.errorState.signInAgain', text: 'Masuk lagi' },
  // A record still on its way here, and a list on a new phone whose first syncs fail.
  { screen: 'read', state: 'notYetHere', testId: 'read.empty' },
  { screen: 'read', state: 'stalled', testId: 'read-list.empty', text: 'Data toko belum masuk' },

  // Switcher — the four §5 states + the data-backed happy path + the idle lock.
  { screen: 'switcher', state: 'loading', testId: 'switcher-screen', text: 'Pilih nama Anda' },
  { screen: 'switcher', state: 'empty', testId: 'switcher-empty' },
  { screen: 'switcher', state: 'error', testId: 'switcher-error' },
  { screen: 'switcher', state: 'unauthorized', testId: 'switcher-unauthorized' },
  { screen: 'switcher', state: 'ready', testId: 'switcher-screen', text: PROBE_USER },
  { screen: 'switcher', state: 'lock', testId: 'switcher-lock-banner' },
  { screen: 'switcher', state: 'lockDropped', testId: 'switcher-lock-banner' },
  { screen: 'switcher', state: 'lockManual', testId: 'switcher-lock-banner' },
  { screen: 'switcher', state: 'lockEnded', testId: 'switcher-lock-banner' },
  { screen: 'switcher', state: 'lockRemoved', testId: 'switcher-lock-banner' },

  // PIN — the pad's real states.
  { screen: 'pin', state: 'entry', testId: 'pin-pad', text: PROBE_USER },
  { screen: 'pin', state: 'wrong', testId: 'pin-pad.message' },
  { screen: 'pin', state: 'notChecked', testId: 'pin-pad.message' },
  { screen: 'pin', state: 'delayed', testId: 'pin-pad.message' },
  { screen: 'pin', state: 'lockedOut', testId: 'pin-locked-out' },
  {
    screen: 'pin',
    state: 'lockedOutOwnPhone',
    testId: 'pin-replace-forgotten',
    text: 'Buat PIN baru',
  },
  { screen: 'pin', state: 'needsFirstPin', testId: 'pin-needs-first', text: 'Belum ada PIN' },

  // First PIN for a colleague with none, and the owner's staff PIN list (with a locked colleague).
  { screen: 'pin-setup', state: 'interactive', testId: 'pin-setup-pad' },
  { screen: 'staff-pins', state: 'ready', testId: 'staff-pin-list' },
  { screen: 'staff-pins', state: 'many', testId: 'staff-pin-search' },
  { screen: 'staff-pins', state: 'unauthorized', testId: 'staff-pin-screen' },
  { screen: 'switcher', state: 'many', testId: 'switcher-search' },

  // Settings — the language surface (interaction covered separately).
  { screen: 'settings', state: 'ready', testId: 'settings-screen', text: 'Bahasa' },

  // Sync-status — healthy / saved-here / photos-pending / offline / actively-syncing / needs-attention.
  // Perangkat: the list, and the calm offline state (it needs the internet to open).
  { screen: 'devices', state: 'ready', testId: 'devices-list', text: 'Komputer Kasir' },
  {
    screen: 'devices',
    state: 'offline',
    testId: 'devices-list.error',
    text: 'Tidak ada internet',
  },
  // Batas biaya AI: the month against the limit, where it went, and offline.
  { screen: 'ai-limits', state: 'ready', testId: 'ai-limits-list', text: 'Biaya November 2026' },
  {
    screen: 'ai-limits',
    state: 'offline',
    testId: 'ai-limits-list.error',
    text: 'Tidak ada internet',
  },
  // Tanya AI: examples to start from; asking with no connection says so.
  {
    screen: 'assistant',
    state: 'ready',
    testId: 'assistant-screen',
    text: 'Berapa pembayaran masuk bulan ini?',
  },
  { screen: 'assistant', state: 'offline', testId: 'assistant-screen', text: 'Tanya AI' },
  // Opened from the evening summary's notification: the summary first.
  { screen: 'assistant', state: 'summary', testId: 'assistant-summary', text: 'Perlu perhatian' },
  // Beranda: the cards and saved charts counted now; no chart kept yet; with no connection it says so.
  { screen: 'beranda', state: 'ready', testId: 'beranda-screen', text: 'Pembayaran masuk' },
  {
    screen: 'beranda',
    state: 'empty',
    testId: 'beranda-empty',
    text: 'Tanyakan di Tanya AI, lalu simpan grafiknya ke sini.',
  },
  {
    screen: 'beranda',
    state: 'offline',
    testId: 'beranda-screen',
    text: 'Tidak ada internet.',
  },
  // Perkiraan uang: short, enough, too few records to estimate, and no connection.
  { screen: 'ahead', state: 'short', testId: 'ahead-steps', text: 'Yang bisa Anda lakukan' },
  { screen: 'ahead', state: 'enough', testId: 'ahead-chart', text: 'Batas aman' },
  { screen: 'ahead', state: 'early', testId: 'ahead-unset', text: 'Perkiraan belum siap' },
  {
    screen: 'ahead',
    state: 'offline',
    testId: 'ahead-failure',
    text: 'Tidak ada internet.',
  },
  // Laporan: each store beside last month; money by method and age; with no connection it says so.
  { screen: 'reports', state: 'stores', testId: 'reports-table-stores', text: 'Toko Abepura' },
  { screen: 'reports', state: 'money', testId: 'reports-table-methods', text: 'QRIS' },
  {
    screen: 'reports',
    state: 'sales',
    testId: 'reports-table-items',
    text: 'Tempered glass 9D Samsung A15',
  },
  {
    screen: 'reports',
    state: 'repairs',
    testId: 'reports-table-technicians',
    text: 'Yohanis Wenda',
  },
  {
    screen: 'reports',
    state: 'returns',
    testId: 'reports-table-returnTechnicians',
    text: 'Ganti LCD',
  },
  { screen: 'reports', state: 'staff', testId: 'reports-table-staff', text: 'Maria Kaisiepo' },
  { screen: 'reports', state: 'stock', testId: 'reports-table-stockStores', text: 'Nilai stok' },
  { screen: 'reports', state: 'profit', testId: 'reports-table-profit', text: 'Untung bersih' },
  { screen: 'reports', state: 'months', testId: 'reports-table-months', text: 'Januari' },
  {
    screen: 'reports',
    state: 'balance',
    testId: 'reports-table-equity',
    text: 'Harta dikurangi utang',
  },
  { screen: 'reports', state: 'cashflow', testId: 'reports-table-cashflow', text: 'Saldo akhir' },
  { screen: 'reports', state: 'accountant', testId: 'reports-table-trial', text: 'Neraca saldo' },
  {
    screen: 'reports',
    state: 'offline',
    testId: 'reports-screen',
    text: 'Tidak ada internet. Laporan perlu internet.',
  },
  { screen: 'sync-status', state: 'allSent', testId: 'sync-reassurance' },
  { screen: 'sync-status', state: 'savedHere', testId: 'sync-counter-ops' },
  // task 147: ops sent, 3 photos queued. The headline reads "Foto & video belum disinkronkan" (Photos and videos not synced
  // yet), NOT "Semua sudah disinkronkan" — the exact string the browser lane now witnesses over the counter.
  {
    screen: 'sync-status',
    state: 'photosPending',
    testId: 'sync-counter-media',
    text: 'Foto\u00a0&\u00a0video belum disinkronkan',
  },
  { screen: 'sync-status', state: 'offline', testId: 'sync-reassurance' },
  { screen: 'sync-status', state: 'offlineForDays', testId: 'sync-last-synced' },
  { screen: 'sync-status', state: 'photosFailed', testId: 'sync-reassurance' },
  { screen: 'sync-status', state: 'halted', testId: 'sync-reassurance' },
  { screen: 'sync-status', state: 'quarantined', testId: 'sync-reassurance' },
  { screen: 'sync-status', state: 'updateNeeded', testId: 'sync-update-check' },
  { screen: 'sync-status', state: 'severalProblems', testId: 'sync-problem-quarantined' },
  { screen: 'sync-status', state: 'unreached', testId: 'sync-reassurance' },
  { screen: 'sync-status', state: 'stalled', testId: 'sync-counter-ops' },
  // task 144 item 5: the loop actively pushing — the fifth chip state, previously never screenshotted.
  // Keyed on the syncing-specific headline ("Menyinkronkan"), so a title regression (the 126/147
  // bug class) reds this row rather than passing on a bare testID.
  {
    screen: 'sync-status',
    state: 'syncing',
    testId: 'sync-reassurance',
    text: 'Menyinkronkan',
  },
  { screen: 'sync-status', state: 'attention', testId: 'sync-rejected-section' },
  { screen: 'sync-status', state: 'clockFast', testId: 'sync-reassurance' },
  { screen: 'sync-status', state: 'clockFastRefused', testId: 'sync-problem-clockWrong' },
  { screen: 'sync-status', state: 'colleagueRefused', testId: 'sync-colleague-refusals' },
  { screen: 'sync-status', state: 'colleagueAndOwnRefused', testId: 'sync-colleague-refusals' },
  {
    screen: 'sync-status',
    state: 'unrecognised',
    testId: 'sync-headline',
    text: 'HP ini perlu didaftarkan ulang',
  },
  // The §8.4-item-4 disclosure (task 130), probed on the sheet itself: the section is already
  // visible in `attention`. The code and the server's words stay behind "Lihat detail untuk laporan".
  {
    screen: 'sync-status',
    state: 'rejectedDetail',
    testId: 'sync-rejected-detail-op_9f3a',
  },

  // Enrollment — steps + revoked banner.
  { screen: 'enrollment', state: 'credentials', testId: 'enroll-step-credentials' },
  { screen: 'enrollment', state: 'confirm', testId: 'enroll-step-confirm' },
  { screen: 'enrollment', state: 'confirmPersonal', testId: 'enroll-owner-choice.staff-yosua' },
  { screen: 'enrollment', state: 'done', testId: 'enroll-step-done' },
  { screen: 'enrollment', state: 'revoked', testId: 'enroll-revoked-banner' },
  {
    screen: 'enrollment',
    state: 'reenrolWithChanges',
    testId: 'enroll-unsynced',
    text: 'Perubahan yang belum disinkronkan',
  },

  // Capture (media) — camera is a labelled placeholder, never a faked photo.
  { screen: 'capture', state: 'loading', testId: 'capture-loading' },
  {
    screen: 'capture',
    state: 'unauthorized',
    testId: 'capture-unauthorized',
    text: 'Kamera belum diizinkan',
  },
  { screen: 'capture', state: 'ready', testId: 'capture-web-placeholder' },
  { screen: 'capture', state: 'error', testId: 'capture-failed' },
  { screen: 'capture', state: 'ofSelf', testId: 'capture-switch-camera', text: 'Ganti kamera' },
  {
    screen: 'capture',
    state: 'noFrontCamera',
    testId: 'capture-switch-camera',
    text: 'Ganti kamera',
  },
  { screen: 'capture', state: 'lowStorage', testId: 'capture-refused' },

  // Signature (media) — loading / unauthorized / ready / error.
  { screen: 'signature', state: 'loading', testId: 'signature-loading' },
  { screen: 'signature', state: 'unauthorized', testId: 'signature-unauthorized' },
  { screen: 'signature', state: 'ready', testId: 'signature-pad' },
  { screen: 'signature', state: 'error', testId: 'signature-failed' },

  // App-mode — the full RootNavigator gate over the demo seed. The shell asserts the notes list
  // HEADER in Indonesian ("Catatan", not the "Title" key-fallback): the web entry must register the
  // module catalog after initI18n (task 122), and this row is what goes red if it stops.
  { screen: 'app', state: 'switcher', testId: 'switcher-screen', text: PROBE_USER },
  { screen: 'app', state: 'shell', testId: 'bolusi-app-shell', text: 'Catatan' },
];

for (const row of MATRIX) {
  test(`renders ${row.screen}/${row.state}`, async ({ page }) => {
    await open(page, row.screen, row.state);
    await expect(page.getByTestId(row.testId)).toBeVisible();
    if (row.text !== undefined) {
      await expect(page.getByText(row.text, { exact: true }).first()).toBeVisible();
    }
    await shoot(page, `${row.screen}-${row.state}`);
  });
}

test('an owner opens what was refused of someone who left, and only theirs', async ({ page }) => {
  await open(page, 'sync-status', 'leaverRefused');
  await shoot(page, 'sync-status-leaverRefused');
  // A colleague who still works here has nothing to open.
  await page.getByTestId('sync-colleague-refusals-u-yohanis').click();
  await expect(page.getByTestId('sync-leaver')).toHaveCount(0);
  await page.getByTestId('sync-colleague-refusals-u-rina').click();
  await expect(page.getByTestId('sync-leaver-handled')).toBeVisible();
  await page.waitForTimeout(400);
  await shoot(page, 'sync-status-leaverOpen');
  // It closes at once, so a second tap cannot clear what was not on screen.
  await page.getByTestId('sync-leaver-handled').click();
  await expect(page.getByTestId('sync-leaver')).toHaveCount(0);
});

// ── DATA PROBE: the fake feed drives the render (not a page that renders empty regardless) ─────────

test('switcher/ready renders every seeded user (data feeds the DOM)', async ({ page }) => {
  await open(page, 'switcher', 'ready');
  for (const name of [PROBE_USER, 'Siti Rahayu', 'Budi Santoso']) {
    await expect(page.getByText(name, { exact: true }).first()).toBeVisible();
  }
});

test('switcher/empty renders the empty state, not a crash and not a user card', async ({
  page,
}) => {
  await open(page, 'switcher', 'empty');
  await expect(page.getByTestId('switcher-empty')).toBeVisible();
  // The seeded names are absent when the roster is empty — the render tracks the (empty) data.
  await expect(page.getByText(PROBE_USER, { exact: true })).toHaveCount(0);
});

// ── INTERACTION 1: the PIN pad responds to a key press, and completes on the 6th digit ────────────

test('PIN pad responds to key presses and fires its one egress on the 6th digit', async ({
  page,
}) => {
  await open(page, 'pin', 'interactive');
  const dot0 = page.getByTestId('pin-pad.dot.0');
  const emptyFill = 'rgb(255, 255, 255)';
  const filledFill = 'rgb(24, 24, 27)';

  await expect(dot0).toHaveCSS('background-color', emptyFill);
  await page.getByTestId('pin-pad.key.1').click();
  // The first dot fills — the browser-rendered pad genuinely reacted to the tap.
  await expect(dot0).toHaveCSS('background-color', filledFill);

  // The entered value's ONE egress: onComplete on the 6th digit. The PIN itself is never rendered.
  await expect(page.getByTestId('pin-submitted')).toHaveCount(0);
  for (const key of ['2', '3', '4', '5', '6']) {
    await page.getByTestId(`pin-pad.key.${key}`).click();
  }
  await expect(page.getByTestId('pin-submitted')).toBeVisible();
});

// ── INTERACTION 2: the ID↔EN language toggle switches every label live ────────────────────────────

test('Settings language toggle switches labels between Indonesian and English', async ({
  page,
}) => {
  await open(page, 'settings', 'ready');
  await expect(page.getByText('Bahasa', { exact: true }).first()).toBeVisible();
  await expect(page.getByText('Language', { exact: true })).toHaveCount(0);
  await expect(page.getByTestId('settings-locale-id.check')).toBeVisible();

  await page.getByTestId('settings-locale-en').click();

  await expect(page.getByText('Language', { exact: true }).first()).toBeVisible();
  await expect(page.getByText('Bahasa', { exact: true })).toHaveCount(0);
  await expect(page.getByTestId('settings-locale-en.check')).toBeVisible();
  await shoot(page, 'settings-ready-en');
});

// The notification rows: requests from staff sit with the others and open the phone's own setting;
// where muting lives is said once, at the top of their page.
test('Settings lists requests from staff among the notifications', async ({ page }) => {
  await open(page, 'settings', 'ready');
  await page.getByTestId('settings-notifications').click();
  const row = page.getByTestId('settings-notifications-approval');
  await expect(row).toBeVisible();
  await expect(row).toContainText('Permintaan dari karyawan');
  await expect(page.getByTestId('settings-notifications-conflict')).toContainText(
    'Perubahan yang perlu dicek',
  );
  await expect(page.getByText('Semua notifikasi sekaligus')).toHaveCount(1);
  await check(page, 'push', 'settings-notifications');
});

test('"Nada pesan" lists the tones, and stays open to hear one after the other', async ({
  page,
}) => {
  await page.setViewportSize({ width: 360, height: 640 });
  await open(page, 'settings', 'ready');
  await page.getByTestId('settings-notifications').click();
  const row = page.getByTestId('settings-chat-tone');
  await expect(row).toContainText('Ting');
  await row.click();
  await page.getByTestId('settings-chat-tone-ketuk').click();
  await expect(page.getByTestId('settings-chat-tone-ketuk.check')).toBeVisible();
  await check(page, 'push', 'settings-chat-tones');
  await page.getByTestId('settings-chat-tones.close').click();
  await expect(row).toContainText('Ketukan');
  // Right under the notification it is the tone of.
  await row.evaluate((one) => one.scrollIntoView({ block: 'center' }));
  await check(page, 'push', 'settings-chat-tone-row');
});

// ── INTERACTION 3: the discard ConfirmSheet opens on a back press over typed input ────────────────

test('Enrollment back over typed input opens the real discard ConfirmSheet', async ({ page }) => {
  await open(page, 'enrollment', 'credentials');
  await expect(page.getByTestId('enroll-discard-sheet')).toHaveCount(0);

  await page.getByTestId('enroll-identifier.field').fill('owner@maju');
  // Escape is the harness's stand-in for Android back (sent to the document, as a focused field
  // keeps the key to itself).
  await page.evaluate(() =>
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })),
  );

  await expect(page.getByTestId('enroll-discard-sheet')).toBeVisible();
  await shoot(page, 'enrollment-discard-sheet');

  // Cancel dismisses it — the real handler, not a stub.
  await page.getByTestId('enroll-discard-sheet.cancel').click();
  await expect(page.getByTestId('enroll-discard-sheet')).toHaveCount(0);
});

// ── INTERACTION 4: Settings is REACHABLE from the running shell (task 124) ────────────────────────

test('the running shell opens Settings from its header — the language escape hatch is reachable', async ({
  page,
}) => {
  // The browser twin of `test/live-shell-settings.test.tsx`. `app/shell` is the FULL `App` over the
  // demo seed, so this clicks the same node a thumb hits on a device.
  await open(page, 'app', 'shell');
  await expect(page.getByTestId('settings-screen')).toHaveCount(0);

  // Settings sits in the avatar's account menu.
  await page.getByTestId('ui.avatarButton').click();
  await page.getByTestId('shell-open-settings').click();

  await expect(page.getByTestId('settings-screen')).toBeVisible();
  // REAL content, not merely a testID: the active-locale marker plus the device-identity readout the
  // screen exists to show ("so the shop can read its own device's identity to an owner over the
  // phone"). A blank Settings would satisfy the testID and fail these.
  await expect(page.getByTestId('settings-locale-id.check')).toBeVisible();
  await expect(page.getByText('dev_7Q2K9Z4M', { exact: true }).first()).toBeVisible();
  await expect(page.getByText('Servis Ponsel Maju', { exact: true }).first()).toBeVisible();
  await shoot(page, 'app-settings');
});

test('an owner renames this phone from Settings', async ({ page }) => {
  await open(page, 'app', 'shell');
  await page.getByTestId('ui.avatarButton').click();
  await page.getByTestId('shell-open-settings').click();
  await page.getByTestId('settings-device-rename').scrollIntoViewIfNeeded();
  await shoot(page, 'app-settings-device');
  await page.getByTestId('settings-device-rename').click();
  const field = page.getByTestId('rename-device-name.field');
  await expect(field).toBeFocused();
  await field.fill('HP Kasir depan');
  await shoot(page, 'app-rename-device');
  await page.getByTestId('rename-device-save').click();
  await expect(page.getByTestId('settings-device-name')).toHaveText('HP Kasir depan');
  await page.getByTestId('settings-device-name').scrollIntoViewIfNeeded();
  await shoot(page, 'app-settings-renamed');
});

test('a new phone opens on its setup: permissions, paper with a test page, then what is ready', async ({
  page,
}) => {
  await open(page, 'app', 'setup');
  await expect(page.getByTestId('setup.permissions')).toBeVisible();
  // The camera can still be asked; notifications were refused, so only the OS settings help.
  await expect(page.getByTestId('setup.notifications.settings')).toBeVisible();
  await shoot(page, 'app-setup-permissions');
  await page.getByTestId('setup.camera.allow').click();
  await expect(page.getByTestId('setup.camera.allowed')).toBeVisible();
  await shoot(page, 'app-setup-permissions-allowed');

  await page.getByTestId('setup.next').click();
  await expect(page.getByTestId('setup.paper')).toBeVisible();
  // A size none of the presets fits is typed in.
  await page.getByTestId('setup.paper.choice.custom').click();
  await expect(page.getByTestId('setup.paper.size.range')).toBeVisible();
  await shoot(page, 'app-setup-paper-custom');
  await page.getByTestId('setup.paper.choice.a5').click();
  await shoot(page, 'app-setup-paper');

  await page.getByTestId('setup.next').click();
  await expect(page.getByTestId('setup.done')).toBeVisible();
  // Still refused: said, with the way to turn it on, instead of a tick.
  await expect(page.getByTestId('setup.notifications.settings')).toBeVisible();
  await expect(page.getByTestId('setup.basics')).toBeVisible();
  await shoot(page, 'app-setup-done');

  // Starting leaves the setup for the home screen, and it does not come back by itself.
  await page.getByTestId('setup.start').click();
  await expect(page.getByTestId('setup.done')).toHaveCount(0);
  await expect(page.getByTestId('setup.permissions')).toHaveCount(0);

  // Settings opens it again.
  await page.getByTestId('ui.avatarButton').locator('visible=true').first().click();
  await page.getByTestId('shell-open-settings').click();
  await page.getByTestId('settings-setup').scrollIntoViewIfNeeded();
  await expect(page.getByTestId('settings-setup')).toBeVisible();
  await shoot(page, 'app-setup-settings');
  await page.getByTestId('settings-setup').click();
  await expect(page.getByTestId('setup.permissions')).toBeVisible();

  // What the store still lacks leads to the setting that fills it.
  await page.getByTestId('setup.next').click();
  await page.getByTestId('setup.next').click();
  await page.getByTestId('setup.basics.logo').click();
  await expect(page.getByTestId('repair.printSettings')).toBeVisible();
});

// ── INTERACTION 5: the note BODY wraps instead of clipping (task 128) ─────────────────────────────
//
// THE ONLY LANE THAT CAN SEE THIS. The unit lanes read declared props and styles; nothing there
// measures a rendered box, which is why a body clipping at ~35 characters sat behind green tests.
// Here the field is real DOM with a real height: RNW renders `multiline` as a <textarea> and a
// single-line field as an <input>, and the measured height separates "wraps" from "one strip".
// This is the QA repro path walked end to end — app shell → note row → Ubah → the body field.

test('the note editor body wraps a long note instead of clipping it to one line', async ({
  page,
}) => {
  await open(page, 'app', 'shell');
  await page.getByTestId('notes.list.row.note-demo-1').click();
  await page.getByTestId('notes.detail.edit').click();

  const body = page.getByTestId('notes.editor.body.field');
  const title = page.getByTestId('notes.editor.title.field');
  await expect(body).toBeVisible();

  // The element RNW chose IS the wrap: <textarea> soft-wraps, <input> does not, at any width.
  expect(await body.evaluate((el) => el.tagName)).toBe('TEXTAREA');
  // The title is set once at creation (01 §9) and stays a one-line control — the variant is additive.
  expect(await title.evaluate((el) => el.tagName)).toBe('INPUT');

  // A note longer than the ~35 characters the single-line field showed. Typed through the real
  // onChangeText path, so this is the running screen, not a seeded string.
  const longNote =
    'Sisa 4 karung di gudang belakang. Pesan ulang sebelum akhir minggu, lalu cek rak atas ' +
    'dan catat nomor seri unit yang ditinggal pelanggan kemarin sore.';
  await body.fill(longNote);
  await expect(body).toHaveValue(longNote);

  // MEASURED, not declared: the box is several lines of `type.body` tall. The defect rendered this
  // whole note inside one 56 dp strip, so a >= 2-line box is the separation. The threshold reads the
  // token, so it tracks the type scale instead of a hardcoded lineHeight (task 146 item 10).
  const box = await body.boundingBox();
  expect(box).not.toBeNull();
  const twoLines = 2 * tokens.type.body.lineHeight;
  expect(box!.height).toBeGreaterThan(twoLines);
  // And the text genuinely occupies more than one line inside it (scrollHeight tracks wrapped rows).
  expect(await body.evaluate((el) => el.scrollHeight)).toBeGreaterThan(twoLines);

  await shoot(page, 'notes-editor-long-body');
});

test('Tanya AI: an example question is answered beside the figures it came from', async ({
  page,
}) => {
  await open(page, 'assistant', 'ready');
  await check(page, 'screens', 'assistant-start');
  // An example asks at once.
  await page.getByTestId('assistant-example-week').click();
  // What it is doing shows first, then the answer is written out as it comes.
  await expect(page.getByTestId('assistant-asking')).toContainText('Memeriksa servisan masuk');
  await check(page, 'screens', 'assistant-looking');
  await expect(page.getByTestId('assistant-writing')).toBeVisible();
  await check(page, 'screens', 'assistant-writing');
  const answer = () => page.getByTestId('assistant-answer').last();
  await expect(answer()).toContainText('Rp\u00A05.185.000');
  await check(page, 'screens', 'assistant-answered');
  // The figure the answer does not name waits behind its name.
  await page.getByTestId('assistant-other-sources').click();
  await page.locator('[data-testid^="assistant-figure-"]').last().scrollIntoViewIfNeeded();
  await check(page, 'screens', 'assistant-figures');
  // Questions to ask next, under the answer.
  await page.getByTestId('assistant-follow-ups').scrollIntoViewIfNeeded();
  await expect(page.getByTestId('assistant-follow-up-2')).toBeVisible();
  await check(page, 'screens', 'assistant-follow-ups');
  // A month's costs by category, and the parts used most, each one figure with its rows, asked on
  // in the same conversation.
  for (const [example, question, said] of [
    ['month', 'Berapa pembayaran masuk bulan ini?', '27 November'],
    ['costs', 'Biaya toko bulan ini untuk apa saja?', 'listrik'],
    ['parts', 'Sparepart apa yang paling banyak terpakai bulan ini?', 'LCD iPhone 11'],
    // Stock on hand of one part: the card says what it was narrowed to, and on which day.
    ['stock', 'Berapa stok LCD iPhone 11 di tiap toko?', '14 LCD iPhone 11'],
  ] as const) {
    await page.getByTestId('assistant-composer.field').first().fill(question);
    await page.getByTestId('assistant-composer.send').click();
    await expect(answer()).toContainText(said);
    await page.getByTestId('assistant-asked').last().scrollIntoViewIfNeeded();
    await check(page, 'screens', `assistant-${example}-answer`);
    await page.locator('[data-testid^="assistant-figure-"]').last().scrollIntoViewIfNeeded();
    await check(page, 'screens', `assistant-${example}`);
    if (example === 'month') {
      // Pressing the chart reads the day under the finger; sliding moves the readout along.
      const plot = page.locator('[data-testid$=".plot"]').last();
      await plot.scrollIntoViewIfNeeded();
      const box = await plot.boundingBox();
      if (box === null) throw new Error('the month chart is not drawn');
      await page.mouse.move(box.x + box.width * 0.2, box.y + box.height / 2);
      await page.mouse.down();
      await page.mouse.move(box.x + box.width * 0.86, box.y + box.height / 2, { steps: 6 });
      await page.mouse.up();
      await expect(page.locator('[data-testid$=".tip"]').last()).toContainText('November 2026');
      await check(page, 'screens', 'assistant-month-touched');
      // The days' own rows open under the chart.
      await page.locator('[data-testid^="assistant-day-rows-"]').last().click();
      await expect(page.getByText('27 Nov', { exact: true }).last()).toBeVisible();
      await check(page, 'screens', 'assistant-month-rows');
      // The end of the list, 30 rows down.
      await page.getByText('30 Nov', { exact: true }).last().scrollIntoViewIfNeeded();
      await check(page, 'screens', 'assistant-month-rows-end');
    }
    if (example === 'stock') {
      await expect(page.getByText('LCD iPhone 11', { exact: true }).last()).toBeVisible();
      await expect(page.getByText('Per 30 November 2026', { exact: true })).toBeVisible();
    }
  }
  await expect(page.getByTestId('assistant-turn')).toHaveCount(5);
});

test('Klaim garansi: the claims behind a repair type open', async ({ page }) => {
  await open(page, 'reports', 'returns');
  const types = page.getByTestId('reports-table-returnTypes');
  await expect(types).toContainText('Persen kembali');
  await types.scrollIntoViewIfNeeded();
  await types.getByText('Ganti LCD').click();
  await check(page, 'screens', 'reports-returns-open');
});

test('Tanya AI: records and a report are read in the answer that names them', async ({ page }) => {
  await open(page, 'assistant', 'ready');
  for (const [question, name] of [
    ['Servisan mana yang terlambat?', 'records'],
    ['Bagaimana usaha saya bulan ini?', 'report'],
  ] as const) {
    await page.getByTestId('assistant-composer.field').first().fill(question);
    await page.getByTestId('assistant-composer.send').click();
    const turn = page.getByTestId('assistant-turn').last();
    await expect(turn.getByTestId('assistant-list')).toBeVisible();
    await check(page, 'screens', `assistant-${name}`);
    if (name === 'records') {
      // The first few, the rest behind "Lihat semua (7)".
      await expect(turn.getByTestId('assistant-list-row')).toHaveCount(4);
      await turn.getByTestId('assistant-list-more').click();
      await expect(turn.getByTestId('assistant-list-row')).toHaveCount(7);
      await turn.getByTestId('assistant-list-more').scrollIntoViewIfNeeded();
    } else {
      await turn.getByTestId('assistant-other-sources').click();
      await expect(turn.getByTestId('assistant-list')).toHaveCount(2);
      await turn.getByTestId('assistant-list').last().scrollIntoViewIfNeeded();
    }
    await check(page, 'screens', `assistant-${name}-open`);
  }
});

test('Tanya AI: pay, attendance, goods on their way, changes and chats are read in the answer', async ({
  page,
}) => {
  await open(page, 'assistant', 'ready');
  for (const [question, name, lists] of [
    ['Gaji karyawan bulan ini?', 'pay', 1],
    ['Siapa yang terlambat absen?', 'attendance', 2],
    ['Kiriman mana yang belum sampai?', 'goods', 3],
    ['Siapa yang mengubah harga LCD?', 'changes', 2],
    ['Siapa yang belum dibalas di WhatsApp?', 'whatsapp', 2],
    ['Apa kata chat soal LCD?', 'chat', 2],
  ] as const) {
    await page.getByTestId('assistant-composer.field').first().fill(question);
    await page.getByTestId('assistant-composer.send').click();
    const turn = page.getByTestId('assistant-turn').last();
    await expect(turn.getByTestId('assistant-list')).toHaveCount(lists);
    for (let at = 0; at < lists; at += 1) {
      await turn.getByTestId('assistant-list').nth(at).scrollIntoViewIfNeeded();
      await check(page, 'screens', `assistant-${name}-${String(at + 1)}`);
    }
  }
});

test('Tanya AI: a price list goes with the question and is held against what was paid', async ({
  page,
}) => {
  await open(page, 'assistant', 'ready');
  const add = async (source: 'file' | 'document'): Promise<void> => {
    await page.getByTestId('assistant-composer.attach').click();
    await page.getByTestId(`assistant-photo-source-${source}`).click();
  };
  await page.getByTestId('assistant-composer.attach').click();
  await expect(page.getByTestId('assistant-photo-source-document')).toBeVisible();
  await check(page, 'screens', 'assistant-file-sources');
  await page.getByTestId('assistant-photo-source-document').click();
  await expect(page.getByTestId('assistant-staged-file-0')).toBeVisible();
  await check(page, 'screens', 'assistant-file-staged');
  await add('file');
  await add('document');
  await expect(page.getByTestId('assistant-composer.attach')).toHaveCount(0);
  await check(page, 'screens', 'assistant-file-most');
  await page.getByTestId('assistant-staged-file-remove-1').click();
  await page.getByTestId('assistant-staged-remove-0').click();
  await page.getByTestId('assistant-composer.field').first().fill('Apa saja yang naik?');
  await page.getByTestId('assistant-composer.send').click();
  const turn = page.getByTestId('assistant-turn').last();
  await expect(turn.getByTestId('assistant-asked-files')).toBeVisible();
  await expect(turn.getByTestId('assistant-list')).toBeVisible();
  await check(page, 'screens', 'assistant-file-answer');
  await turn.getByText('jika barangnya sama').scrollIntoViewIfNeeded();
  await check(page, 'screens', 'assistant-file-doubt');
  await add('document');
  await add('document');
  await page.getByTestId('assistant-staged-file-remove-0').click();
  await page.getByTestId('assistant-composer.send').click();
  await expect(page.getByTestId('assistant-turn').last()).toContainText('kata sandi');
  await check(page, 'screens', 'assistant-file-locked');
});

test('Tanya AI: a photo goes with the question and opens whole from it', async ({ page }) => {
  await open(page, 'assistant', 'ready');
  const add = async (source: 'camera' | 'file'): Promise<void> => {
    await page.getByTestId('assistant-composer.attach').click();
    await page.getByTestId(`assistant-photo-source-${source}`).click();
  };
  await page.getByTestId('assistant-composer.attach').click();
  await expect(page.getByTestId('assistant-photo-source-camera')).toBeVisible();
  await check(page, 'screens', 'assistant-photo-sources');
  await page.getByTestId('assistant-photo-source-camera').click();
  await expect(page.getByTestId('assistant-staged-remove-0')).toBeVisible();
  await add('file');
  await expect(page.getByTestId('assistant-staged-remove-1')).toBeVisible();
  await check(page, 'screens', 'assistant-photo-staged');
  // The most a question holds, said; one opens whole before it is sent.
  await add('file');
  await expect(page.getByTestId('assistant-staged-remove-2')).toBeVisible();
  await expect(page.getByTestId('assistant-composer.attach')).toHaveCount(0);
  await check(page, 'screens', 'assistant-photo-most');
  await page.getByTestId('assistant-staged-open-1').click();
  await expect(page.getByTestId('assistant-viewer.position')).toHaveText('2 dari 3');
  await page.getByTestId('assistant-viewer').getByRole('button', { name: 'Tutup' }).click();
  await page.getByTestId('assistant-staged-remove-2').click();
  await page.getByTestId('assistant-staged-remove-1').click();
  await expect(page.getByTestId('assistant-staged-remove-1')).toHaveCount(0);
  // The photo alone is a question.
  await page.getByTestId('assistant-composer.send').click();
  await expect(page.getByTestId('assistant-answer')).toBeVisible();
  await expect(page.getByTestId('assistant-staged')).toHaveCount(0);
  await check(page, 'screens', 'assistant-photo-answer');
  await page.getByTestId('assistant-asked-photo-0').click();
  await expect(page.getByTestId('assistant-viewer').getByRole('img').first()).toBeVisible();
  await check(page, 'screens', 'assistant-photo-open');
});

test('Tanya AI: a store cost asked for with its nota keeps that photo on the card', async ({
  page,
}) => {
  await page.goto('/?screen=repair&state=owner-ai');
  await page.getByTestId('beranda-sections.summary').first().click();
  await page.getByTestId('beranda-ask').click();
  await page.getByTestId('assistant-composer.attach').click();
  await page.getByTestId('assistant-photo-source-camera').click();
  await expect(page.getByTestId('assistant-staged-remove-0')).toBeVisible();
  await page
    .getByTestId('assistant-composer.field')
    .first()
    .fill('Catat biaya token listrik 350 ribu');
  await page.getByTestId('assistant-composer.send').click();
  await expect(page.getByTestId('assistant-draft')).toContainText('Rp 350.000');
  await check(page, 'screens', 'assistant-draft-nota');
});

test('Tanya AI: asking back, stopping, rating and the history of conversations', async ({
  page,
}) => {
  await open(page, 'assistant', 'ready');
  // A question that could be read several ways is asked back, its choices to tap.
  await page.getByTestId('assistant-composer.field').first().fill('Servisan?');
  await page.getByTestId('assistant-composer.send').click();
  await expect(page.getByTestId('assistant-answer').last()).toContainText('Servisan mana');
  await expect(page.getByTestId('assistant-choice-2')).toBeVisible();
  // It is answered, not rated.
  await expect(page.getByTestId('assistant-helpful')).toHaveCount(0);
  await check(page, 'screens', 'assistant-clarify');
  // A question stopped before its answer never gets one.
  await page.getByTestId('assistant-choice-0').click();
  await expect(page.getByTestId('assistant-composer.stop')).toBeVisible();
  await check(page, 'screens', 'assistant-asking');
  // Stop listens a second after sending, once a tap on it cannot be the end of a double tap.
  await expect(async () => {
    await page.getByTestId('assistant-composer.stop').click({ timeout: 200 });
    await expect(page.getByTestId('assistant-stopped')).toBeVisible({ timeout: 100 });
  }).toPass({ intervals: [50], timeout: 5_000 });
  await page.waitForTimeout(800);
  await expect(page.getByTestId('assistant-answer')).toHaveCount(1);
  await check(page, 'screens', 'assistant-stopped');
  // Earlier conversations, newest first; one opens with its questions and answers.
  await page.getByTestId('assistant-history').click();
  await expect(page.getByTestId('assistant-conversation')).toHaveCount(4);
  await check(page, 'screens', 'assistant-history');
  // Found by a question inside it, which is said under its title.
  await page.getByTestId('assistant-history-search.field').fill('sparepart');
  await expect(page.getByTestId('assistant-conversation')).toHaveCount(1);
  await expect(page.getByTestId('assistant-conversation')).toContainText('Di dalamnya');
  await check(page, 'screens', 'assistant-history-search');
  await page.getByTestId('assistant-history-search.field').fill('');
  await expect(page.getByTestId('assistant-conversation')).toHaveCount(4);
  await page.getByTestId('assistant-conversation').last().click();
  await expect(page.getByTestId('assistant-turn')).toHaveCount(2);
  await expect(page.getByTestId('assistant-answer').last()).toContainText('Baterai Samsung A55');
  await check(page, 'screens', 'assistant-reopened');
  // Thumbs up, thanked once.
  await page.getByTestId('assistant-helpful').last().click();
  await expect(page.getByText('Terima kasih.')).toBeVisible();
  // Deleting one asks first.
  await page.getByTestId('assistant-history').click();
  await page.getByTestId('assistant-delete').first().click();
  await expect(page.getByTestId('assistant-confirm-delete')).toBeVisible();
  await check(page, 'screens', 'assistant-delete');
  await page.getByTestId('assistant-confirm-delete.confirm').click();
  await expect(page.getByTestId('assistant-conversation')).toHaveCount(3);
});

test('Tanya AI: a reminder is switched on under its answer, told as news, and switched off in its list', async ({
  page,
}) => {
  await open(page, 'assistant', 'ready');
  const ask = async (question: string) => {
    await page.getByTestId('assistant-composer.field').first().fill(question);
    await page.getByTestId('assistant-composer.send').click();
  };
  // What one told since they last looked stands first, and opens on its words.
  await expect(page.getByTestId('assistant-news')).toContainText('Pengembalian dana besar');
  await check(page, 'screens', 'assistant-reminder-news');
  await page.getByTestId('assistant-news-item').click();
  await expect(page.getByTestId('assistant-reminded')).toContainText('Pengingat · ');
  await expect(page.getByTestId('assistant-asked')).toHaveCount(0);
  await check(page, 'screens', 'assistant-reminder-told');
  await page.getByTestId('assistant-new').click();
  await expect(page.getByTestId('assistant-points')).toBeVisible();
  await expect(page.getByTestId('assistant-news')).toHaveCount(0);
  for (const [question, name] of [
    ['Kabari jika ada pengembalian dana di atas 500 ribu', 'event'],
    ['Setiap Senin pagi, kirim pembayaran masuk minggu lalu', 'week'],
  ] as const) {
    await ask(question);
    await expect(page.getByTestId('assistant-reminder-card.primary').last()).toBeVisible();
    await page.waitForTimeout(400);
    await check(page, 'screens', `assistant-reminder-${name}`);
  }
  await page.getByTestId('assistant-reminder-card.primary').last().click();
  await expect(page.getByTestId('assistant-reminder-card.outcome')).toContainText('Aktif');
  await page.waitForTimeout(400);
  await check(page, 'screens', 'assistant-reminder-on');
  await page.getByTestId('assistant-reminder-card.open').click();
  await expect(page.getByTestId('assistant-reminder')).toHaveCount(4);
  await check(page, 'screens', 'assistant-reminders');
  await page.getByTestId('assistant-reminder-switch').first().click();
  await expect(page.getByTestId('assistant-reminder').first()).not.toContainText('Berikutnya');
  await page.getByTestId('assistant-reminder-delete').first().click();
  await check(page, 'screens', 'assistant-reminder-delete');
  await page.getByTestId('assistant-confirm-reminder.confirm').click();
  for (let left = 3; left > 0; left -= 1) {
    await expect(page.getByTestId('assistant-reminder')).toHaveCount(left);
    await page.getByTestId('assistant-reminder-delete').first().click();
    await page.getByTestId('assistant-confirm-reminder.confirm').click();
  }
  await expect(page.getByTestId('assistant-reminders-empty')).toBeVisible();
  await check(page, 'screens', 'assistant-reminders-empty');
  await page.getByTestId('assistant-reminder-example-week').click();
  await expect(page.getByTestId('assistant-reminder-card.primary')).toBeVisible();
  // The list is a tap from the history too.
  await page.getByTestId('assistant-history').click();
  await check(page, 'screens', 'assistant-history-entries');
  await page.getByTestId('assistant-reminders-open').click();
  await expect(page.getByTestId('assistant-reminders-empty')).toBeVisible();
});

test('Tanya AI: it speaks first, and what needs a look is asked about with a tap', async ({
  page,
}) => {
  await open(page, 'assistant', 'ready');
  await expect(page.getByTestId('assistant-examples')).toContainText(
    /Selamat\s(pagi|siang|sore|malam)/,
  );
  await expect(page.getByTestId('assistant-point')).toHaveCount(3);
  // What it learned by itself is said here, to keep or to have forgotten.
  await expect(
    page.getByTestId('assistant-learned').getByTestId('assistant-remembered'),
  ).toHaveCount(1);
  await check(page, 'screens', 'assistant-opening');
  await page.getByTestId('assistant-learned').scrollIntoViewIfNeeded();
  await page.mouse.move(180, 400);
  await page.mouse.wheel(0, 2000);
  await check(page, 'screens', 'assistant-opening-end');
  await page.getByTestId('assistant-share').scrollIntoViewIfNeeded();
  await check(page, 'screens', 'assistant-opening-asked');
  await page.getByTestId('assistant-share').click();
  // Answered, it is one of the things just remembered.
  await expect(page.getByTestId('assistant-proposals')).toHaveCount(0);
  await expect(page.getByTestId('assistant-learned')).toContainText('Diingat untuk semua pemilik');
  await check(page, 'screens', 'assistant-opening-agreed');
  await page.getByTestId('assistant-point').first().click();
  await expect(page.getByTestId('assistant-asked')).toHaveText('Servisan mana yang terlambat?');
  await expect(page.getByTestId('assistant-answer')).toBeVisible();
});

test('Tanya AI: what it is told to remember shows under the answer and in its list, and is forgotten', async ({
  page,
}) => {
  await open(page, 'assistant', 'ready');
  const ask = async (question: string) => {
    await page.getByTestId('assistant-composer.field').first().fill(question);
    await page.getByTestId('assistant-composer.send').click();
  };
  await ask('Ingat, toko pusat berarti Toko Sorong Kota');
  await expect(page.getByTestId('assistant-remembered')).toContainText(
    'Toko pusat berarti Toko Sorong Kota.',
  );
  await check(page, 'screens', 'assistant-remembered');
  // Everything it remembers is a tap from the history; forgetting asks first.
  await page.getByTestId('assistant-history').click();
  await page.getByTestId('assistant-memories-open').click();
  await expect(page.getByTestId('assistant-memory')).toHaveCount(5);
  await check(page, 'screens', 'assistant-memories');
  await page.getByTestId('assistant-forget').first().click();
  await expect(page.getByTestId('assistant-confirm-forget')).toBeVisible();
  await check(page, 'screens', 'assistant-memory-forget');
  await page.getByRole('button', { name: 'Kembali' }).last().click();
  // A note for everyone waits for the owner's yes, and learning can be switched off.
  await page.getByTestId('assistant-share').click();
  await expect(page.getByTestId('assistant-share')).toHaveCount(0);
  await page.getByTestId('assistant-learns').click();
  await check(page, 'screens', 'assistant-memories-agreed');
  for (let left = 4; left >= 0; left -= 1) {
    await page.getByTestId('assistant-forget').first().click();
    await page.getByTestId('assistant-confirm-forget.confirm').click();
    await expect(page.getByTestId('assistant-memory')).toHaveCount(left);
  }
  await expect(page.getByTestId('assistant-memories-empty')).toBeVisible();
  await check(page, 'screens', 'assistant-memories-empty');
  // Back through the history to the conversation, whose answer says it is forgotten.
  await page.getByRole('button', { name: 'Kembali' }).click();
  await expect(page.getByTestId('assistant-conversation').first()).toBeVisible();
  await page.getByRole('button', { name: 'Kembali' }).click();
  await expect(page.getByTestId('assistant-remembered')).toContainText('Dilupakan');
  await check(page, 'screens', 'assistant-forgotten');
});

test("Tanya AI: today's summary opens as a conversation, what needs a look first", async ({
  page,
}) => {
  await open(page, 'assistant', 'ready');
  await page.getByTestId('assistant-summary-open').click();
  const summary = page.getByTestId('assistant-summary');
  await expect(summary).toBeVisible();
  await expect(page.getByTestId('assistant-summary-look')).toHaveCount(4);
  await expect(summary).toContainText('Pengembalian dana');
  await check(page, 'screens', 'assistant-summary');
  // The weekly check first: each finding opens the records it was found in.
  const week = page.getByTestId('assistant-week');
  await expect(week.getByTestId('assistant-finding')).toHaveCount(5);
  await week.getByTestId('assistant-finding-records').first().click();
  await expect(week.getByTestId('assistant-list')).toHaveCount(2);
  await week.getByTestId('assistant-finding-useful').first().click();
  await week.getByTestId('assistant-finding-useful').first().scrollIntoViewIfNeeded();
  await check(page, 'screens', 'assistant-week-records');
  await week.getByTestId('assistant-finding-records').first().click();
  await week.getByTestId('assistant-finding-records').nth(2).click();
  await week.getByTestId('assistant-list').last().scrollIntoViewIfNeeded();
  await check(page, 'screens', 'assistant-week-counts');
  // The five most important stand in view; the others open with a press, and close again.
  const more = week.getByTestId('assistant-week-more');
  await expect(more).toContainText('Lihat 3 lainnya');
  await more.scrollIntoViewIfNeeded();
  await check(page, 'screens', 'assistant-week-more');
  await more.click();
  await expect(week.getByTestId('assistant-finding')).toHaveCount(8);
  await more.scrollIntoViewIfNeeded();
  await check(page, 'screens', 'assistant-week-all');
  await more.click();
  await expect(week.getByTestId('assistant-finding')).toHaveCount(5);
  // What the nightly AI look found, each with the owner's word on it.
  const findings = page.getByTestId('assistant-findings');
  await expect(findings.getByTestId('assistant-finding')).toHaveCount(2);
  await findings.getByTestId('assistant-finding').first().scrollIntoViewIfNeeded();
  await findings.getByTestId('assistant-finding-not-issue').first().click();
  await check(page, 'screens', 'assistant-findings');
  await page.getByTestId('assistant-summary-store').last().scrollIntoViewIfNeeded();
  await check(page, 'screens', 'assistant-summary-stores');
  // A follow-up is asked in the same conversation.
  await page
    .getByTestId('assistant-composer.field')
    .first()
    .fill('Berapa servisan masuk minggu ini?');
  await page.getByTestId('assistant-composer.send').click();
  await expect(page.getByTestId('assistant-turn')).toHaveCount(2);
});

test('Tanya AI: a question asked out loud lands in the field to check before asking', async ({
  page,
}) => {
  await open(page, 'assistant', 'ready');
  await page.getByTestId('assistant-composer.speak').click();
  await expect(page.getByTestId('assistant-voice-recording')).toBeVisible();
  await page.waitForTimeout(1_200);
  await check(page, 'screens', 'assistant-voice');
  await page.getByTestId('assistant-voice-done').click();
  await expect(page.getByTestId('assistant-voice-writing')).toBeVisible();
  await check(page, 'screens', 'assistant-voice-writing');
  const field = page.getByTestId('assistant-composer.field').first();
  await expect(field).toHaveValue('Berapa servisan masuk minggu ini?');
  // Nothing is asked until the person sends it.
  await expect(page.getByTestId('assistant-turn')).toHaveCount(0);
  await check(page, 'screens', 'assistant-voice-written');
  // A tap is not a question. Selesai listens at once only when no bottom button was just tapped
  // (`useFreshAction`).
  await field.fill('');
  await page.waitForTimeout(1_600);
  await page.getByTestId('assistant-composer.speak').click();
  await page.getByTestId('assistant-voice-done').click();
  await expect(page.getByTestId('assistant-voice-problem')).toBeVisible();
  await check(page, 'screens', 'assistant-voice-short');
});

test('Tanya AI: a figure is kept on Beranda, and Beranda takes one off after asking', async ({
  page,
}) => {
  await open(page, 'assistant', 'ready');
  const field = page.getByTestId('assistant-composer.field').first();
  await field.fill('Biaya toko bulan ini untuk apa saja?');
  await page.getByTestId('assistant-composer.send').click();
  await expect(page.getByTestId('assistant-answer')).toContainText('listrik');
  const save = page.locator('[data-testid^="assistant-save-"]').first();
  await save.scrollIntoViewIfNeeded();
  await save.click();
  await expect(page.locator('[data-testid$=".saved"]').first()).toContainText(
    'Tersimpan di Beranda',
  );
  await check(page, 'screens', 'assistant-saved');

  await open(page, 'beranda', 'ready');
  // The latest evening summary leads: what needs a look, three at most.
  await expect(page.getByTestId('beranda-summary')).toContainText('Yang menonjol, 30');
  await expect(page.getByTestId('beranda-summary-look')).toHaveCount(3);
  await expect(page.getByTestId('beranda-summary')).toContainText('1 hal lain');
  // Today's cards lead, each said against last Monday.
  await expect(page.getByTestId('assistant-comparison-payments')).toContainText('Senin lalu');
  await check(page, 'screens', 'beranda-today');
  // A figure opens the records it counts, and a store's row under it only that store's.
  const openFigure = async (testID: string, says: string, name: string) => {
    await page.getByTestId(testID).scrollIntoViewIfNeeded();
    await page.getByTestId(testID).click();
    await expect(page.getByTestId('beranda-records')).toContainText(says);
    await expect(page.getByTestId('beranda-records-r0')).toBeVisible();
    await check(page, 'screens', name);
    await page.getByTestId('beranda-records.close').click();
  };
  await openFigure('assistant-open-payments', '3 catatan', 'beranda-records');
  await openFigure('assistant-aside-open', '4 catatan', 'beranda-records-late');
  await page.getByTestId('assistant-figure-owed').scrollIntoViewIfNeeded();
  await expect(page.getByTestId('assistant-aside-owed')).toContainText('lewat jatuh tempo');
  await check(page, 'screens', 'beranda-owed');
  // Laba rugi counts the month whatever the period: each store's result, beside last month.
  await page.getByTestId('assistant-figure-profit').scrollIntoViewIfNeeded();
  await expect(page.getByTestId('assistant-comparison-profit')).toHaveText(
    'Oktober 2026: untung Rp\u00a05.162.000',
  );
  await expect(page.getByTestId('assistant-figure-profit')).toContainText('Rugi Rp\u00a0500.000');
  await expect(page.getByTestId('assistant-aside-profit')).toContainText('belum ada harga beli');
  await expect(page.getByTestId('beranda-unpriced')).toContainText('Pilih Toko Sorong Kota');
  await check(page, 'screens', 'beranda-profit');
  // The month draws money in day by day, with last month in grey.
  await page.getByTestId('beranda-period').getByText('Bulan ini').click();
  await expect(page.getByTestId('assistant-comparison-payments')).toContainText('dari bulan lalu');
  await page.getByTestId('assistant-figure-payments').scrollIntoViewIfNeeded();
  await check(page, 'screens', 'beranda-month');
  // One store's cards only.
  await page.getByTestId('beranda-store').getByText('Toko Sorong Kota').click();
  await expect(page.getByTestId('assistant-figure-cash')).not.toContainText('Toko Abepura');
  await expect(page.getByTestId('assistant-aside-payments')).toContainText(
    'Rp\u00a0150.000 dikembalikan ke pelanggan',
  );
  // This device's own store: each card opens the list it counts.
  await check(page, 'screens', 'beranda-store');
  // One store reads its month line by line.
  await page.getByTestId('assistant-figure-profit').scrollIntoViewIfNeeded();
  await expect(page.getByTestId('assistant-figure-profit')).toContainText('Modal sparepart');
  await check(page, 'screens', 'beranda-profit-store');
  // Its warning names every part to price, each opening in Barang.
  await expect(page.getByTestId('beranda-unpriced-part')).toHaveCount(2);
  await expect(page.getByTestId('beranda-unpriced')).toContainText('LCD iPhone 11');
  await expect(page.getByTestId('beranda-unpriced')).toContainText(/Konektor cas Type-\u2060?C/);
  await page.getByTestId('beranda-unpriced').scrollIntoViewIfNeeded();
  await check(page, 'screens', 'beranda-price');
  await expect(page.getByTestId('beranda-open-open')).toHaveText('Buka Servisan');
  await page.getByTestId('beranda-open-open').scrollIntoViewIfNeeded();
  await check(page, 'screens', 'beranda-open');
  await page
    .getByTestId('beranda-empty')
    .or(page.locator('[data-testid^="beranda-remove-"]').first())
    .scrollIntoViewIfNeeded();
  await check(page, 'screens', 'beranda-charts');
  // The lower card's rows and its footer, scrolled into view.
  await page.getByText('Lainnya', { exact: true }).scrollIntoViewIfNeeded();
  await check(page, 'screens', 'beranda-lower');
  const remove = page.locator('[data-testid^="beranda-remove-"]').first();
  const removing = await remove.getAttribute('data-testid');
  await remove.click();
  await expect(page.getByTestId('beranda-remove-confirm')).toBeVisible();
  // The sheet slides up; shoot it once its last button has settled inside the screen.
  const cancel = page.getByTestId('beranda-remove-confirm.cancel');
  await expect
    .poll(async () => {
      const before = (await cancel.boundingBox())?.y;
      await page.waitForTimeout(100);
      return before === (await cancel.boundingBox())?.y;
    })
    .toBe(true);
  await check(page, 'screens', 'beranda-remove');
  await page.getByTestId('beranda-remove-confirm.confirm').click();
  // The saved chart goes; Beranda's own card of the same name stays.
  await expect(page.getByTestId(removing ?? '')).toHaveCount(0);
});

test('Pajak: off until the owner turns it on, then each month’s omzet and PPh final', async ({
  page,
}) => {
  await open(page, 'reports', 'tax');
  await expect(page.getByTestId('reports-tax')).toContainText('Pajak belum dihitung');
  await expect(page.getByTestId('reports-empty')).toHaveCount(0);
  await check(page, 'screens', 'reports-tax-off');
  await page.getByTestId('reports-tax-on').click();
  await page.getByTestId('reports-tax-form-cv').click();
  await expect(page.getByTestId('reports-tax-finalUntil')).toBeVisible();
  await check(page, 'screens', 'reports-tax-form');
  await page.getByTestId('reports-tax-form-person').click();
  await page.getByTestId('reports-tax-save').click();
  await expect(page.getByTestId('reports-tax')).toContainText('Perorangan · Bukan PKP');
  await expect(page.getByTestId('reports-table-tax')).toContainText('PPh final');
  await check(page, 'screens', 'reports-tax-on');
  // The end of the year so far: the last month, then what the figures count and when PPh is paid.
  await page.getByText(/tanggal 15 bulan\sberikutnya/).scrollIntoViewIfNeeded();
  await check(page, 'screens', 'reports-tax-total');
  // Last year, whole.
  await page.getByTestId('reports-tax-year').getByText('2025').click();
  await expect(page.getByTestId('reports-range')).toContainText('Desember 2025');
});

test('Kartu stok: one store’s parts over any days, searched, and a figure’s records', async ({
  page,
}) => {
  await open(page, 'reports', 'stock');
  const card = page.getByTestId('reports-table-stockCard');
  // Every store together says how each moved, and to pick one for its parts.
  await expect(card).toContainText('Pilih satu toko');
  await card.scrollIntoViewIfNeeded();
  await check(page, 'screens', 'reports-stock-card-stores');
  await page.getByTestId('reports-store').click();
  await page.getByTestId('reports-stores').getByText('Toko Abepura').click();
  await page.getByTestId('reports-period').click();
  await page.getByTestId('reports-period-days').scrollIntoViewIfNeeded();
  await check(page, 'screens', 'reports-periods-days');
  await page.getByTestId('reports-period-days').click();
  await expect(page.getByTestId('reports-days-show')).toBeDisabled();
  await page.getByTestId('reports-days-from.field').click();
  await check(page, 'screens', 'reports-days');
  // Last month, so both days are past on any day the test runs.
  await page.getByTestId('reports-days-from.month.previous').click();
  await page.getByTestId('reports-days-from.month.day.3').click();
  await page.getByTestId('reports-days-to.field').click();
  await page.getByTestId('reports-days-to.month.previous').click();
  await page.getByTestId('reports-days-to.month.day.10').click();
  await check(page, 'screens', 'reports-days-picked');
  await page.getByTestId('reports-days-show').click();
  await expect(page.getByTestId('reports-range')).toContainText(/^3\u2060–\u206010\u00a0/);
  await expect(card).toContainText('20 dari 64');
  await card.scrollIntoViewIfNeeded();
  await check(page, 'screens', 'reports-stock-card');
  await page.getByTestId('reports-table-stockCard-more').scrollIntoViewIfNeeded();
  await check(page, 'screens', 'reports-stock-card-more');
  await page.getByTestId('reports-table-stockCard-more').click();
  await expect(page.getByTestId('reports-table-stockCard-more')).toHaveCount(0);
  await page.getByTestId('reports-table-stockCard-search').locator('input').fill('lcd samsung');
  await expect(card).toContainText('LCD Samsung A55 OLED');
  await expect(card).not.toContainText('Kabel data');
  await check(page, 'screens', 'reports-stock-card-search');
  await page.getByTestId('reports-table-stockCard-c1').click();
  await expect(page.getByTestId('reports-records')).toContainText('Barang diterima');
  await check(page, 'screens', 'reports-stock-card-records');
});

test('Tutup bulan: an owner closes the first open month, and opens it again with a reason', async ({
  page,
}) => {
  await open(page, 'reports', 'profit');
  // Part of a month is not a month to close.
  await page.getByTestId('reports-period').click();
  await page.getByTestId('reports-period-today').click();
  await expect(page.getByTestId('reports-period')).toContainText('Hari ini');
  await check(page, 'screens', 'reports-today');
  await page.getByTestId('reports-period').click();
  await page.getByTestId('reports-period-last7').click();
  await expect(page.getByTestId('reports-table-profit')).toBeVisible();
  await expect(page.getByTestId('reports-month')).toHaveCount(0);
  // The demo's today is 30 November: November cannot close before 5 December.
  await page.getByTestId('reports-period').click();
  await page.getByTestId('reports-period-thisMonth').click();
  await expect(page.getByTestId('reports-month')).toContainText('Bisa ditutup mulai 5');
  // July is before the business began: nothing to close there, and no earlier month to close first.
  await page.getByTestId('reports-period').click();
  await page.getByTestId('reports-period-month:2026-07').click();
  await expect(page.getByTestId('reports-table-profit')).toBeVisible();
  await expect(page.getByTestId('reports-month')).toHaveCount(0);
  await page.getByTestId('reports-period').click();
  await page.getByTestId('reports-period-month:2026-10').click();
  // October, the first open month, carries the closed months' late change on a line of its own.
  await expect(page.getByTestId('reports-month')).toContainText('Belum ditutup');
  await expect(page.getByTestId('reports-table-profit')).toContainText('Koreksi bulan lalu');
  await check(page, 'screens', 'reports-month-open');
  await page.getByTestId('reports-table-profit-correction').scrollIntoViewIfNeeded();
  await check(page, 'screens', 'reports-month-correction');
  await page.getByTestId('reports-month').scrollIntoViewIfNeeded();
  const profit = await page.getByTestId('reports-headline-profit').textContent();
  await page.getByTestId('reports-month-close').click();
  await expect(page.getByTestId('reports-month-sheet')).toContainText('Tutup Oktober 2026?');
  await check(page, 'screens', 'reports-month-close');
  await page.getByTestId('reports-month-submit').click();
  await expect(page.getByText('Oktober 2026 ditutup.', { exact: true })).toBeVisible();
  await expect(page.getByTestId('reports-month')).toContainText('Ditutup');
  // Closed as it was shown.
  await expect(page.getByTestId('reports-headline-profit')).toHaveText(profit ?? '');
  await check(page, 'screens', 'reports-month-closed');
  // Opening it again asks why; nothing goes without one.
  await page.getByTestId('reports-month-reopen').click();
  await expect(page.getByTestId('reports-month-submit')).toBeDisabled();
  await page
    .getByTestId('reports-month-reason')
    .locator('input')
    .fill('Nota supplier datang telat');
  await check(page, 'screens', 'reports-month-reopen');
  await page.getByTestId('reports-month-submit').click();
  await expect(page.getByText('Oktober 2026 dibuka lagi.', { exact: true })).toBeVisible();
  await expect(page.getByTestId('reports-month')).toContainText('Belum ditutup');
});

test('Untuk akuntan: the jurnal and buku besar are one Excel file under the table', async ({
  page,
}) => {
  await open(page, 'reports', 'accountant');
  await page.getByTestId('reports-journal').scrollIntoViewIfNeeded();
  await check(page, 'screens', 'reports-journal');
  await page.getByTestId('reports-journal-download').click();
  await expect(page.getByText('disimpan di Unduhan')).toBeVisible();
});

test('Laporan: a report for a period and a store, each figure beside the period before', async ({
  page,
}) => {
  await open(page, 'reports', 'stores');
  await expect(page.getByTestId('reports-range')).toContainText('Dibanding');
  await expect(page.getByTestId('reports-table-stores-total-payments')).toContainText('Rp');
  await check(page, 'screens', 'reports-stores');
  await page.getByTestId('reports-table-stores-total').scrollIntoViewIfNeeded();
  await check(page, 'screens', 'reports-stores-total');
  // Another month from the list.
  await page.getByTestId('reports-period').click();
  await expect(page.getByTestId('reports-periods')).toBeVisible();
  await check(page, 'screens', 'reports-months');
  await page.getByTestId('reports-period-month:2026-09').click();
  await expect(page.getByTestId('reports-range')).toContainText(
    '1\u2060–\u206030\u00a0September\u00a02026',
  );
  // One store only: its own figures, no total.
  await page.getByTestId('reports-store').click();
  await page.getByTestId('reports-store-01920000-0000-7000-8000-00000000d001').click();
  await expect(page.getByTestId('reports-table-stores-total')).toHaveCount(0);
  await check(page, 'screens', 'reports-one-store');
  // Uang: how customers paid, what is still owed, by age.
  await openReport(page, 'money');
  await expect(page.getByTestId('reports-table-methods')).toContainText('Tunai');
  await check(page, 'screens', 'reports-money');
  await page.getByTestId('reports-table-suppliers').scrollIntoViewIfNeeded();
  await expect(page.getByTestId('reports-table-suppliers')).toContainText(
    /Terlambat 1\u2060?–\u2060?30\u00a0hari/,
  );
  await check(page, 'screens', 'reports-suppliers');
  // What is still owed opens the bills behind it.
  await page.getByTestId('reports-table-suppliers-total').click();
  await expect(page.getByTestId('reports-records')).toContainText('INV-5531');
  await check(page, 'screens', 'reports-records-bills');
  await page.getByTestId('reports-records.close').click();
});

test('Laporan: each store by payment method, and where its cash went', async ({ page }) => {
  await open(page, 'reports', 'money');
  await page.getByTestId('reports-table-methodStores').scrollIntoViewIfNeeded();
  await expect(page.getByTestId('reports-table-methodStores')).toContainText('QRIS');
  await check(page, 'screens', 'reports-method-stores');
  await page.getByTestId('reports-table-storeCash').scrollIntoViewIfNeeded();
  await expect(page.getByTestId('reports-table-storeCash')).toContainText('Sisa di laci');
  await check(page, 'screens', 'reports-store-cash');
  await page.getByTestId('reports-table-storeCredit').scrollIntoViewIfNeeded();
  await expect(page.getByTestId('reports-table-storeCredit')).toContainText('Belum lunas');
  await check(page, 'screens', 'reports-store-credit');
  await page.getByTestId('reports-table-storeCash-total-cashToOwner').click();
  await expect(page.getByTestId('reports-records')).toBeVisible();
  await check(page, 'screens', 'reports-records-cash');
});

test('Laporan: the sales and what each person did, down to the records behind a line', async ({
  page,
}) => {
  await open(page, 'reports', 'stores');
  // Many parts read one line each under their total.
  await openReport(page, 'sales');
  await page.getByTestId('reports-table-items-i1').scrollIntoViewIfNeeded();
  await expect(page.getByTestId('reports-table-items-i1')).toContainText('Terjual');
  await check(page, 'screens', 'reports-sales-rows');
  // A part's line opens the sales behind it, newest first.
  await page.getByTestId('reports-table-items-i1').click();
  await expect(page.getByTestId('reports-records')).toContainText('J-4410');
  await check(page, 'screens', 'reports-records');
  await page.getByTestId('reports-records.close').click();
  await expect(page.getByTestId('reports-records')).toHaveCount(0);

  // The same sales by who bought, who sold and at what hour; a customer's line opens their sales.
  await page.getByTestId('reports-table-customers').scrollIntoViewIfNeeded();
  await expect(page.getByTestId('reports-table-customers-none')).toContainText('Tanpa nama');
  await check(page, 'screens', 'reports-sales-customers');
  await page.getByTestId('reports-table-cashiers-t1').scrollIntoViewIfNeeded();
  await check(page, 'screens', 'reports-sales-cashiers');
  await page.getByTestId('reports-table-hours-20').scrollIntoViewIfNeeded();
  await expect(page.getByTestId('reports-table-hours-08')).toContainText('08.00');
  await check(page, 'screens', 'reports-sales-hours');
  await page.getByTestId('reports-table-customers-b1').click();
  await expect(page.getByTestId('reports-records')).toContainText('J-4410');
  await page.getByTestId('reports-records.close').click();
  await expect(page.getByTestId('reports-records')).toHaveCount(0);

  // Kontrol karyawan: each person on one line, only what they did.
  await openReport(page, 'staff');
  await page.getByTestId('reports-table-staff-t1').scrollIntoViewIfNeeded();
  await expect(page.getByTestId('reports-table-staff-t1')).toContainText('Barang rusak');
  await check(page, 'screens', 'reports-staff-rows');
  // A person's line opens what they did, one figure at a time.
  await page.getByTestId('reports-table-staff-t1').click();
  await expect(page.getByTestId('reports-records-figures')).toBeVisible();
  await expect(page.getByTestId('reports-records')).toContainText('K-01290');
  await check(page, 'screens', 'reports-records-staff');
  await page.getByTestId('reports-records.close').click();
});

test('Laporan: the profit, what the business holds and owes, and its stock', async ({ page }) => {
  await open(page, 'reports', 'stores');
  // Laba rugi: each line beside the period before, then the profit; a line opens its records.
  await openReport(page, 'profit');
  await expect(page.getByTestId('reports-table-profit')).toContainText('Untung bersih');
  await check(page, 'screens', 'reports-profit');
  await page.getByTestId('reports-table-profit-parts').click();
  await expect(page.getByTestId('reports-records')).toContainText('LCD Samsung A10 OLED');
  await check(page, 'screens', 'reports-records-profit');
  await page.getByTestId('reports-records.close').click();
  // Selisih stok names what each record is: a count, a part sold before its stock came in, a credit.
  await page.getByTestId('reports-table-profit-stock').click();
  await expect(page.getByTestId('reports-records')).toContainText('Selisih harga beli');
  await check(page, 'screens', 'reports-records-profit-stock');
  await page.getByTestId('reports-records.close').click();

  // Costs by category, under the profit: a category opens its records.
  await page.getByTestId('reports-table-costs').scrollIntoViewIfNeeded();
  await check(page, 'screens', 'reports-costs');
  // Every month of the year: a month opens its lines.
  await openReport(page, 'months');
  await expect(page.getByTestId('reports-table-months')).toContainText('Januari');
  await check(page, 'screens', 'reports-by-month');
  await page
    .locator('[data-testid^="reports-table-months-"]:not([data-testid*="-download"])')
    .nth(1)
    .click();
  await expect(page.getByTestId('reports-month-lines')).toContainText('Untung bersih');
  await check(page, 'screens', 'reports-month-lines');
  await page.getByTestId('reports-month-lines.close').click();

  // Neraca: what the business holds and owes at the end of the month, and what is the owner's.
  await openReport(page, 'balance');
  await expect(page.getByTestId('reports-table-assets')).toContainText('Total harta');
  await expect(page.getByTestId('reports-table-debts')).toContainText('Titipan pelanggan');
  await check(page, 'screens', 'reports-balance');
  await page.getByTestId('reports-table-debts').scrollIntoViewIfNeeded();
  await check(page, 'screens', 'reports-balance-debts');
  await page.getByTestId('reports-table-equity').scrollIntoViewIfNeeded();
  await check(page, 'screens', 'reports-balance-equity');

  // Arus kas: the money there was, what came in and went out, and what was left.
  await openReport(page, 'cashflow');
  await expect(page.getByTestId('reports-table-cashflow')).toContainText('Saldo akhir');
  await check(page, 'screens', 'reports-cashflow');

  // Untuk akuntan: every account with its debit or credit, both adding up the same.
  await openReport(page, 'accountant');
  await expect(page.getByTestId('reports-table-trial')).toContainText('Modal awal');
  await check(page, 'screens', 'reports-accountant');

  // Stok: the parts that sat longest, with how long.
  await openReport(page, 'stock');
  await page.getByTestId('reports-table-slowItems').scrollIntoViewIfNeeded();
  await expect(page.getByTestId('reports-table-slowItems')).toContainText('214 hari');
  await check(page, 'screens', 'reports-slow');
  // What went missing opens each count, lost Kiriman part and supplier credit.
  const loss = page
    .locator('[data-testid^="reports-table-stockLosses-"]:not([data-testid*="-download"])')
    .first();
  await loss.scrollIntoViewIfNeeded();
  await loss.click();
  await expect(page.getByTestId('reports-records')).toContainText('Stok opname');
  await expect(page.getByTestId('reports-records')).toContainText('Hilang saat dikirim');
  await check(page, 'screens', 'reports-records-stock');
  await page.getByTestId('reports-records.close').click();
});

test('Batas biaya AI: the limit opens, and the saved amount is what the page then says', async ({
  page,
}) => {
  await open(page, 'ai-limits', 'ready');
  await expect(page.getByTestId('ai-limits-limit')).toContainText('Mode hemat aktif');
  await page.getByTestId('ai-limits-spent-people').scrollIntoViewIfNeeded();
  await check(page, 'screens', 'ai-limits-spent');
  await page.getByTestId('ai-limits-limit').click();
  await expect(page.getByTestId('ai-limits-form')).toBeVisible();
  await page.getByTestId('ai-limits-amount').locator('input').fill('750000');
  await check(page, 'screens', 'ai-limits-edit');
  await page.getByTestId('ai-limits-save').click();
  await expect(page.getByTestId('ai-limits-limit')).toContainText(
    'terpakai dari Rp\u00a0750.000 · 55%',
  );
  await expect(
    page.getByText('Batas biaya AI sekarang Rp\u00a0750.000 per bulan.').first(),
  ).toBeVisible();
});

test('Tanya AI: a servisan in an answer opens, and back returns to the conversation', async ({
  page,
}) => {
  await page.goto('/?screen=repair&state=owner-ai');
  await page.getByTestId('beranda-sections.summary').first().click();
  await page.getByTestId('beranda-ask').click();
  await page.getByTestId('assistant-composer.field').first().fill('Servisan mana yang terlambat?');
  await page.getByTestId('assistant-composer.send').click();
  // Only the servisan this phone holds opens; the others are read in the list.
  await expect(page.getByTestId('assistant-list-open')).toHaveCount(1);
  await check(page, 'screens', 'assistant-records-held');
  await page.getByTestId('assistant-list-open').click();
  await expect(page.getByTestId('assistant-screen')).toHaveCount(0);
  await expect(page.getByText('K7Q-0012').first()).toBeVisible();
  await page.getByRole('button', { name: 'Kembali', exact: true }).first().click();
  await expect(page.getByTestId('assistant-turn')).toHaveCount(1);
  await expect(page.getByTestId('assistant-answer')).toContainText('7 servisan');
});

test('Tanya AI: a chat message in an answer opens at its place, and back returns to the answer', async ({
  page,
}) => {
  await page.goto('/?screen=repair&state=owner-ai');
  await page.getByTestId('beranda-sections.summary').first().click();
  await page.getByTestId('beranda-ask').click();
  await page.getByTestId('assistant-composer.field').first().fill('Apa kata chat soal LCD?');
  await page.getByTestId('assistant-composer.send').click();
  await expect(page.getByTestId('assistant-list-open').first()).toBeVisible();
  await check(page, 'screens', 'assistant-chat-list');
  // One that two others wrote, read as an owner.
  await page.getByTestId('assistant-list-open').filter({ hasText: 'Masih 2.' }).click();
  await expect(page.getByTestId('chat-all-room').first()).toContainText('310 ribu');
  await atRest(
    page
      .getByTestId('chat-all-room')
      .getByText(/310\sribu/)
      .first(),
  );
  await check(page, 'screens', 'assistant-chat-overseen');
  await page.getByRole('button', { name: 'Kembali ke daftar' }).first().click();
  await expect(page.getByTestId('assistant-turn')).toHaveCount(1);
  // One of the person's own.
  await page.getByTestId('assistant-list-open').filter({ hasText: 'Masih dua.' }).click();
  await expect(page.getByTestId('chat-room').first()).toContainText('Masih dua.');
  await atRest(page.getByTestId('chat-room').getByText('Masih dua.').first());
  await check(page, 'screens', 'assistant-chat-own');
  await page.getByRole('button', { name: 'Kembali', exact: true }).first().click();
  await expect(page.getByTestId('assistant-turn')).toHaveCount(1);
  // Closing the answer is back on Beranda, and Chat opens on its list, not on that message again.
  await page.getByRole('button', { name: 'Kembali', exact: true }).first().click();
  await expect(page.getByTestId('beranda-ask')).toBeVisible();
  await page.getByTestId('shell-tabs.chat').click();
  await expect(page.getByTestId('chat-room')).toHaveCount(0);
  await expect(page.getByTestId('chat-all-room')).toHaveCount(0);
});

test('Tanya AI: a store cost asked for is photographed and saved inside the chat, once', async ({
  page,
}) => {
  await page.goto('/?screen=repair&state=owner-ai');
  // Owners land on Perlu dicek, Beranda's first section; Tanya AI asks from Ringkasan.
  await page.getByTestId('beranda-sections.summary').first().click();
  await page.getByTestId('beranda-ask').click();
  await page
    .getByTestId('assistant-composer.field')
    .first()
    .fill('Catat biaya token listrik 350 ribu');
  await page.getByTestId('assistant-composer.send').click();
  const draft = page.getByTestId('assistant-draft');
  await expect(draft).toContainText('Rp 350.000');
  await expect(draft).toContainText('Token listrik');
  await expect(draft).toContainText('Listrik & air');
  await check(page, 'screens', 'assistant-draft');
  // "Ubah" opens its fields in place.
  await page.getByTestId('money.draft.edit').click();
  await expect(page.getByTestId('money.draft.amount.field')).toHaveValue('350.000');
  await page.getByTestId('money.draft.amount.field').fill('345000');
  await check(page, 'screens', 'assistant-draft-edit');
  // The one button is the next step: the receipt's photo, then saving.
  await page.getByTestId('money.draft.primary').click();
  await expect(page.getByTestId('money.draft.receipt')).toBeVisible();
  await check(page, 'screens', 'assistant-draft-photo');
  await page.getByTestId('money.draft.primary').click();
  await expect(page.getByTestId('money.draft.outcome')).toContainText('Tersimpan');
  await expect(draft).toContainText('Rp 345.000');
  await check(page, 'screens', 'assistant-draft-saved');
  // Kas holds it, and the conversation opened again says it is saved instead of offering it again.
  await page.getByTestId('money.draft.open').click();
  await expect(page.getByText('Token listrik').first()).toBeVisible();
  await page.goBack().catch(() => undefined);
});

test('Tanya AI: a corrected store cost takes the place of the first, so one is saved', async ({
  page,
}) => {
  await page.goto('/?screen=repair&state=owner-ai');
  await page.getByTestId('beranda-sections.summary').first().click();
  await page.getByTestId('beranda-ask').click();
  const ask = async (words: string) => {
    await page.getByTestId('assistant-composer.field').first().fill(words);
    await page.getByTestId('assistant-composer.send').click();
  };
  const drafts = page.getByTestId('assistant-draft');
  await ask('Catat biaya token listrik 350 ribu');
  await expect(drafts).toHaveCount(1);
  await ask('Jadi 400 ribu');
  await expect(drafts).toHaveCount(2);
  await expect(drafts.first()).toContainText('Sudah diganti');
  await expect(page.getByTestId('money.draft.primary')).toHaveCount(1);
  await check(page, 'screens', 'assistant-draft-corrected');
  await page.getByTestId('money.draft.primary').click();
  await page.getByTestId('money.draft.primary').click();
  await expect(page.getByTestId('money.draft.outcome').last()).toContainText('Tersimpan');
  // Corrected once more: the saved one is cancelled in Kas first.
  await ask('Jadi 450 ribu');
  await expect(drafts).toHaveCount(3);
  await expect(drafts.last()).toContainText('sudah di Kas');
  await check(page, 'screens', 'assistant-draft-earlier');
});

test('Tanya AI: a supplier order asked for is checked and placed inside the chat', async ({
  page,
}) => {
  await page.goto('/?screen=repair&state=owner-ai');
  // Owners land on Perlu dicek, Beranda's first section; Tanya AI asks from Ringkasan.
  await page.getByTestId('beranda-sections.summary').first().click();
  await page.getByTestId('beranda-ask').click();
  await page
    .getByTestId('assistant-composer.field')
    .first()
    .fill('Pesan 5 LCD A14, 2 LCD iPhone 11 dan 3 baterai Vivo Y12 ke Sumber Jaya');
  await page.getByTestId('assistant-composer.send').click();
  const draft = page.getByTestId('assistant-draft');
  await expect(draft).toContainText('Sumber Jaya Sparepart');
  await expect(draft).toContainText('Barang belum jelas, tidak ikut dipesan:');
  await expect(draft).toContainText('2 × LCD iPhone 11');
  await check(page, 'screens', 'assistant-draft-order');
  await page.getByTestId('purchasing.draft.edit').click();
  await check(page, 'screens', 'assistant-draft-order-edit');
  await page.getByTestId('purchasing.draft.primary').click();
  await expect(page.getByTestId('purchasing.draft.outcome')).toContainText('Tercatat');
  await check(page, 'screens', 'assistant-draft-order-saved');
  // The order it became says Tanya AI drafted it.
  await page.getByTestId('purchasing.draft.open').click();
  await expect(page.getByText('Diisi Tanya AI').first()).toBeVisible();
  await check(page, 'screens', 'assistant-draft-order-placed');
});

test('Tanya AI: goods for another store are checked and sent in the chat', async ({ page }) => {
  await page.goto('/?screen=repair&state=owner-ai');
  await page.getByTestId('beranda-sections.summary').first().click();
  await page.getByTestId('beranda-ask').click();
  await page
    .getByTestId('assistant-composer.field')
    .first()
    .fill('Kirim 2 LCD A14, 2 LCD A57 dan 1 baterai Vivo Y12 ke Manokwari');
  await page.getByTestId('assistant-composer.send').click();
  const draft = page.getByTestId('assistant-draft');
  await expect(draft).toContainText('Ke Toko Manokwari');
  await expect(draft).toContainText('Stok di sini hanya 1');
  await expect(draft).toContainText('1 × baterai Vivo Y12');
  await check(page, 'screens', 'assistant-draft-transfer');
  await page.getByTestId('inventory.aiTransfer.edit').click();
  await check(page, 'screens', 'assistant-draft-transfer-edit');
  await page.getByTestId('inventory.aiTransfer.line.item-1.remove').click();
  await page.getByTestId('inventory.aiTransfer.primary').click();
  await expect(page.getByTestId('inventory.aiTransfer.outcome')).toContainText('Sudah dikirim');
  await expect(draft).not.toContainText('LCD Samsung');
  await expect(draft).toContainText('2 × LCD Oppo A57');
  await check(page, 'screens', 'assistant-draft-transfer-sent');
  await page.getByTestId('inventory.aiTransfer.open').click();
  await expect(page.getByText('Toko Manokwari').first()).toBeVisible();
  await check(page, 'screens', 'assistant-draft-transfer-opened');
});

test('Tanya AI: how something is done opens its screen, and back from a page returns to the answer', async ({
  page,
}) => {
  await page.goto('/?screen=repair&state=owner-ai');
  await page.getByTestId('beranda-sections.summary').first().click();
  await page.getByTestId('beranda-ask').click();
  const ask = async (question: string): Promise<void> => {
    await page.getByTestId('assistant-composer.field').first().fill(question);
    await page.getByTestId('assistant-composer.send').click();
  };
  await ask('Bagaimana cara ganti printer struk?');
  await page.getByTestId('assistant-open-device').click();
  await expect(page.getByTestId('assistant-open-device')).not.toBeVisible();
  await check(page, 'screens', 'assistant-app-help-page');
  await page.getByRole('button', { name: 'Kembali' }).first().click();
  await expect(page.getByTestId('assistant-open-device')).toBeVisible();
  await ask('Bagaimana cara retur barang ke supplier?');
  await expect(page.getByTestId('assistant-open-supplierReturns')).toContainText('Buka Retur');
  await check(page, 'screens', 'assistant-app-help');
  // A place has no back of its own: the way back stands over it.
  await page.getByTestId('assistant-open-supplierReturns').click();
  await expect(page.getByText('Retur baru').first()).toBeVisible();
  await check(page, 'screens', 'assistant-app-help-opened');
  await page.getByTestId('assistant-back-to').click();
  await expect(page.getByTestId('assistant-open-supplierReturns')).toBeVisible();
});

test('Tanya AI: a task for a colleague is checked and sent to their chat', async ({ page }) => {
  await page.goto('/?screen=repair&state=owner-ai');
  await page.getByTestId('beranda-sections.summary').first().click();
  await page.getByTestId('beranda-ask').click();
  await page
    .getByTestId('assistant-composer.field')
    .first()
    .fill('Suruh Ani hitung stok LCD besok');
  await page.getByTestId('assistant-composer.send').click();
  const card = page.getByTestId('assistant-task-card');
  await expect(card).toContainText('Ani Wijayanti');
  await expect(card).toContainText('Paling lambat besok');
  await check(page, 'screens', 'assistant-draft-task');
  await page.getByTestId('assistant-task-card.edit').click();
  await check(page, 'screens', 'assistant-draft-task-edit');
  await page.getByTestId('assistant-task-card.primary').click();
  await expect(page.getByTestId('assistant-task-card.outcome')).toContainText('dikirim');
  await check(page, 'screens', 'assistant-draft-task-sent');
  await page.getByTestId('assistant-task-card.open').click();
  await expect(page.getByText('Tugas untuk Ani Wijayanti').first()).toBeVisible();
  await check(page, 'screens', 'assistant-draft-task-opened');
});

test('Tanya AI: new prices stand beside the old ones, and are saved in the chat', async ({
  page,
}) => {
  await page.goto('/?screen=repair&state=owner-ai');
  await page.getByTestId('beranda-sections.summary').first().click();
  await page.getByTestId('beranda-ask').click();
  const ask = async (question: string): Promise<void> => {
    await page.getByTestId('assistant-composer.field').first().fill(question);
    await page.getByTestId('assistant-composer.send').click();
  };
  await ask('Harga reseller kabel data Vivan naik 5 ribu');
  await expect(page.getByTestId('sales.aiPrices')).toContainText('Reseller');
  await check(page, 'screens', 'assistant-draft-price');
  await page.getByTestId('sales.aiPrices.primary').click();
  await expect(page.getByTestId('sales.aiPrices.outcome')).toContainText('Harga disimpan');
  await check(page, 'screens', 'assistant-draft-price-saved');
  await ask('Naikkan harga semua ganti layar 10%');
  await page.getByTestId('repair.aiPrices.all').click();
  await expect(page.getByTestId('repair.aiPrices')).toContainText('A16');
  await check(page, 'screens', 'assistant-draft-prices');
  await page.getByTestId('repair.aiPrices.primary').scrollIntoViewIfNeeded();
  await check(page, 'screens', 'assistant-draft-prices-end');
  await page.getByTestId('repair.aiPrices.primary').click();
  await expect(page.getByTestId('repair.aiPrices.outcome')).toContainText('Harga disimpan');
});

test('Tanya AI: a new servisan told in a sentence is finished on the usual form', async ({
  page,
}) => {
  await page.goto('/?screen=repair&state=owner-ai');
  await page.getByTestId('beranda-sections.summary').first().click();
  await page.getByTestId('beranda-ask').click();
  await page
    .getByTestId('assistant-composer.field')
    .first()
    .fill(
      'Servisan baru: Yohana Rumbiak 0812 3456 7890, Samsung A14 hitam, layar retak, sentuhan tidak merespons, ganti layar original 450rb, DP 100rb',
    );
  await page.getByTestId('assistant-composer.send').click();
  const draft = page.getByTestId('assistant-draft');
  await expect(draft).toContainText('Yohana');
  await expect(draft).toContainText('Ganti layar (Original)');
  await check(page, 'screens', 'assistant-draft-intake');
  await page.getByTestId('repair.newServisan.primary').click();
  await expect(page.locator('input[value="Yohana Rumbiak"]').first()).toBeVisible();
  await check(page, 'screens', 'assistant-draft-intake-form');
  // The repair, its grade and the price told are on their steps already.
  await page.getByText('Lanjut', { exact: true }).last().click();
  await check(page, 'screens', 'assistant-draft-intake-device');
});

test('Tanya AI: a message to a customer is written, and opens in WhatsApp on their number to send', async ({
  page,
}) => {
  await page.goto('/?screen=repair&state=owner-ai');
  // Owners land on Perlu dicek, Beranda's first section; Tanya AI asks from Ringkasan.
  await page.getByTestId('beranda-sections.summary').first().click();
  await page.getByTestId('beranda-ask').click();
  await page
    .getByTestId('assistant-composer.field')
    .first()
    .fill('Kabari pelanggan servisan 12, LCD masih dikirim supplier');
  await page.getByTestId('assistant-composer.send').click();
  const draft = page.getByTestId('assistant-draft');
  await expect(draft).toContainText('Yohanis Wenda');
  await expect(draft).toContainText('Servisan K7Q-0012');
  // The whole message as the customer reads it, and the number it goes to.
  await expect(draft).toContainText('Halo Yohanis');
  await expect(draft).toContainText('0812');
  await check(page, 'screens', 'assistant-draft-message');
  // WhatsApp opens on the customer's number with the greeting, the news and the servisan number;
  // nothing is sent until the person presses send there.
  await page.context().route('https://wa.me/**', (route) => route.fulfill({ body: '' }));
  const opened = page
    .context()
    .waitForEvent('request', (r) => r.url().startsWith('https://wa.me/'));
  await page.getByTestId('repair.messageDraft.primary').click();
  const url = decodeURIComponent((await opened).url());
  expect(url).toContain('6281244556677');
  expect(url).toContain('Halo Yohanis');
  expect(url).toContain('LCD pengganti masih dalam pengiriman');
  expect(url).toContain('No. servisan: K7Q-0012');
});

test('Kontrol staf reads person by person, with everyone together last', async ({ page }) => {
  await open(page, 'reports', 'staff');
  const last = await page.getByTestId('reports-table-staff').evaluate((table) => {
    const rows = [...table.querySelectorAll('[data-testid^="reports-table-staff-"]')];
    const total = table.querySelector('[data-testid^="reports-table-staff-total"]');
    return (
      total !== null &&
      rows
        .filter((row) => !row.getAttribute('data-testid')!.startsWith('reports-table-staff-total'))
        .every(
          (row) => (row.compareDocumentPosition(total) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0,
        )
    );
  });
  expect(last).toBe(true);
});

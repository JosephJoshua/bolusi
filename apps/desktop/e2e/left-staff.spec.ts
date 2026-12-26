// Staff who leave, on the counter PC over the seeded demo: deactivating someone names the store
// device that has not synced since, and a former cashier's changes wait in the owner's Perlu dicek
// as "Catatan tertahan", taken in or turned down. The server's side has its own
// integration tests (held-work, unsynced-devices).
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
  _electron as electron,
  expect,
  test,
  type ElectronApplication,
  type Page,
} from '@playwright/test';
import { shoot } from './shoot.js';

import { openPlace, toBoard } from './sidebar.js';

const DATA_DIR = mkdtempSync(join(tmpdir(), 'bolusi-e2e-'));
const ARTIFACTS = join(import.meta.dirname, 'artifacts', 'left-staff');
const HELD_ROW = 'repair.desk.attention.heldWork.00000000-0000-4000-8000-0000000000a1';
const ROLES_ROW = 'repair.desk.attention.heldWork.00000000-0000-4000-8000-0000000000a2';

let app: ElectronApplication;
let page: Page;

test.beforeEach(async () => {
  const env = { ...process.env, BOLUSI_DESKTOP_DEMO: '1', BOLUSI_DESKTOP_DATA_DIR: DATA_DIR };
  app = await electron.launch({ args: ['--no-sandbox', `${import.meta.dirname}/..`], env });
  page = await app.firstWindow();
  page.on('dialog', (dialog) => void dialog.dismiss().catch(() => undefined));
  await toBoard(page);
  await page.evaluate(() => window.localStorage.clear());
  await page.reload();
  await toBoard(page);
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.getByTestId('desktop.person').click();
  await page.getByRole('menuitem', { name: 'Andi Pratama' }).click();
});

test.afterEach(async () => {
  await app
    .evaluate(({ app: electronApp }) => setImmediate(() => electronApp.exit(0)))
    .catch(() => undefined);
  await app.close().catch(() => undefined);
});

test('deactivating someone names the store device that has not synced since', async () => {
  // Karyawan is Tim's.
  await openPlace(page, 'Tim');
  await page.getByTestId('nav.team').click();
  await page.getByTestId('desktop.settings.nav.staff').click();
  await page.getByTestId('desktop.settings.staff.open.u-maria').click();
  await page.getByTestId('desktop.staff.deactivate').click();
  const confirm = page.getByTestId('desktop.staff.deactivateConfirm');
  await expect(confirm).toContainText('Komputer Kasir belum disinkronkan sejak');
  await expect(confirm).toContainText('Karyawan ini tidak bisa masuk lagi');
  await page.waitForTimeout(300);
  await shoot(page, { path: join(ARTIFACTS, 'deactivate-unsynced.png') });
});

test('deactivating a technician says how many servisan wait for someone else', async () => {
  await openPlace(page, 'Tim');
  await page.getByTestId('nav.team').click();
  await page.getByTestId('desktop.settings.nav.staff').click();
  await page.getByTestId('desktop.settings.staff.open.u-budi').click();
  await page.getByTestId('desktop.staff.deactivate').click();
  const confirm = page.getByTestId('desktop.staff.deactivateConfirm');
  await expect(confirm).toContainText(/\d+ servisannya masuk ke “Belum ada teknisi”/);
  await page.waitForTimeout(300);
  await shoot(page, { path: join(ARTIFACTS, 'deactivate-holds.png') });
});

test('deactivating someone names cash they took for the owner that nobody confirmed', async () => {
  await openStaff();
  await page.getByTestId('desktop.settings.staff.open.u-siti').click();
  await page.getByTestId('desktop.staff.deactivate').click();
  const confirm = page.getByTestId('desktop.staff.deactivateConfirm');
  await expect(confirm).toContainText('470.000 yang disetor ke pemilik belum dikonfirmasi');
  await page.waitForTimeout(300);
  await shoot(page, { path: join(ARTIFACTS, 'deactivate-handed-cash.png') });
});

test('the owner reads a former cashier’s changes and takes them in', async () => {
  await page.getByTestId('nav.attention').click();
  const row = page.getByTestId(HELD_ROW);
  await expect(row).toContainText('Selfina Ayomi');
  await expect(row).toContainText('5 catatan');
  // Two changes on one servisan count it once.
  await expect(row).toContainText('1 servisan · 2 kas · 1 stok');
  await shoot(page, { path: join(ARTIFACTS, 'attention-held.png') });

  await row.click();
  const changes = page.getByTestId('repair.desk.attention.heldWork.open.changes');
  await expect(changes).toContainText('Servisan diterima');
  await expect(changes).toContainText('Pembayaran');
  await expect(changes).toContainText('K7Q-0031');
  await expect(changes).toContainText('LCD Samsung A14\u00A0×\u00A01');
  await expect(changes).toContainText('150.000');
  await page.waitForTimeout(300);
  await shoot(page, { path: join(ARTIFACTS, 'attention-held-open.png') });

  await page.getByTestId('repair.desk.attention.heldWork.accept').click();
  await expect(page.getByTestId(HELD_ROW)).toHaveCount(0);
  await expect(page.getByText('Catatan Selfina Ayomi diterima.')).toBeVisible();
  await shoot(page, { path: join(ARTIFACTS, 'attention-held-accepted.png') });
});

test('a sale made before the owner changed a cashier’s role waits beside a leaver’s work', async () => {
  await page.getByTestId('nav.attention').click();
  const row = page.getByTestId(ROLES_ROW);
  await expect(row).toContainText('Maria Kambu');
  await expect(row).toContainText('Jabatan diubah');
  await row.click();
  await expect(page.getByTestId('repair.desk.attention.heldWork.open')).toContainText(
    'sebelum jabatannya diubah',
  );
  await page.waitForTimeout(300);
  await shoot(page, { path: join(ARTIFACTS, 'attention-held-roles-open.png') });
  await page.keyboard.press('Escape');
});

test('turning the changes down asks first', async () => {
  await page.getByTestId('nav.attention').click();
  await page.getByTestId(HELD_ROW).click();
  await page.getByTestId('repair.desk.attention.heldWork.decline').click();
  const ask = page.getByTestId('repair.desk.attention.heldWork.declineAsk');
  await expect(ask).toContainText('Tolak catatan Selfina Ayomi?');
  await page.waitForTimeout(300);
  await shoot(page, { path: join(ARTIFACTS, 'attention-held-decline-ask.png') });
  await ask.getByRole('button', { name: 'Tolak' }).click();
  await expect(page.getByTestId(HELD_ROW)).toHaveCount(0);
  await expect(page.getByText('Catatan Selfina Ayomi ditolak.')).toBeVisible();
});

async function openStaff(): Promise<void> {
  await openPlace(page, 'Tim');
  await page.getByTestId('nav.team').click();
  await page.getByTestId('desktop.settings.nav.staff').click();
}

test('moving someone to another store asks first, then takes them off the list', async () => {
  await openStaff();
  await page.getByTestId('desktop.settings.staff.open.u-maria').click();
  await page.getByTestId('desktop.staff.place.s-demo').click();
  await page.getByTestId('desktop.staff.place.st-demo-jayapura').click();
  await page.getByTestId('desktop.staff.places').scrollIntoViewIfNeeded();
  await shoot(page, { path: join(ARTIFACTS, 'move-places.png') });
  await page.setViewportSize({ width: 1024, height: 520 });
  await page.getByTestId('desktop.staff.places').scrollIntoViewIfNeeded();
  await shoot(page, { path: join(ARTIFACTS, 'move-places-short.png') });
  await page.getByTestId('desktop.staff.edit.save').click();
  const confirm = page.getByTestId('desktop.staff.moveConfirm');
  await expect(confirm).toContainText('Komputer Kasir belum disinkronkan sejak');
  await page.waitForTimeout(300);
  await shoot(page, { path: join(ARTIFACTS, 'move-confirm-short.png') });
  await page.setViewportSize({ width: 1366, height: 768 });
  // The sidebar opens out again.
  await page.waitForTimeout(400);
  await shoot(page, { path: join(ARTIFACTS, 'move-confirm.png') });
  await confirm.getByRole('button', { name: 'Pindahkan' }).click();
  await expect(page.getByText('sekarang bekerja di Toko Jayapura Abepura')).toBeVisible();
  await expect(page.getByTestId('desktop.settings.staff.row.u-maria')).toHaveCount(0);
  await page.waitForTimeout(300);
  await shoot(page, { path: join(ARTIFACTS, 'moved.png') });
});

test('someone of another store is picked to work here too, not added again', async () => {
  await openStaff();
  await page.getByTestId('desktop.settings.staff.add').click();
  await page.waitForTimeout(300);
  await shoot(page, { path: join(ARTIFACTS, 'add-or-elsewhere.png') });
  await page.getByTestId('desktop.staff.elsewhere').click();
  await page.waitForTimeout(300);
  await shoot(page, { path: join(ARTIFACTS, 'elsewhere.png') });
  await page.getByTestId('desktop.staff.elsewhere.u-demo-away-1').click();
  await page.waitForTimeout(300);
  await shoot(page, { path: join(ARTIFACTS, 'bring.png') });
  // Leaving the store they come from says what they still hold there.
  await page.getByTestId('desktop.staff.place.st-demo-jayapura').click();
  await page.getByTestId('desktop.staff.edit.save').click();
  const leaves = page.getByTestId('desktop.staff.moveConfirm');
  await expect(leaves).toContainText('Di Toko Jayapura Abepura: 2 servisannya masuk');
  await page.waitForTimeout(300);
  await shoot(page, { path: join(ARTIFACTS, 'bring-leaves.png') });
  await leaves.getByRole('button', { name: 'Kembali' }).click();
  await page.getByTestId('desktop.staff.place.st-demo-jayapura').click();
  await page.getByTestId('desktop.staff.edit.save').click();
  await expect(page.getByTestId('desktop.settings.staff.row.u-demo-away-1')).toBeVisible();
});

test('someone who also works at a store this owner does not run is only looked at', async () => {
  await page.getByTestId('desktop.person').click();
  await page.getByRole('menuitem', { name: 'Yosua Wonda' }).click();
  await openPlace(page, 'Tim');
  await page.getByTestId('nav.team').click();
  await page.getByTestId('desktop.settings.nav.staff').click();
  await page.getByTestId('desktop.settings.staff.open.u-budi').click();
  await expect(page.getByTestId('desktop.staff.readOnly')).toContainText('Toko Manokwari');
  await page.waitForTimeout(300);
  await shoot(page, { path: join(ARTIFACTS, 'read-only.png') });
});

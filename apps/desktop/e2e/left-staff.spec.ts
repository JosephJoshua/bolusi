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

import { openPlace } from './sidebar.js';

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
  await page.getByTestId('repair.desk.board').waitFor();
  await page.evaluate(() => window.localStorage.clear());
  await page.reload();
  await page.getByTestId('repair.desk.board').waitFor();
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
  await expect(confirm).toContainText('Karyawan ini tidak dapat masuk lagi');
  await page.waitForTimeout(300);
  await shoot(page, { path: join(ARTIFACTS, 'deactivate-unsynced.png') });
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

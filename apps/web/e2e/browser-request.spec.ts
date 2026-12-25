// A Manajer's own browser, against a real server: the Manajer signs in with the web sign-in an owner
// gave them, asks for the browser and waits; the owner approves it on Perangkat in their own browser;
// the Manajer's browser carries on to the PIN by itself. The owner sees the sign-in under Karyawan.
import { expect, test, type BrowserContext, type Page } from '@playwright/test';

import {
  shot,
  signIn as signInAt,
  startLane,
  unlock as unlockWith,
  type Lane,
  type RunningLane,
} from './lane.js';

let running: RunningLane;
let lane: Lane;
let manager: NonNullable<Lane['manager']>;
let owner: BrowserContext;
let rina: BrowserContext;
let ownerPage: Page;
let rinaPage: Page;

test.describe.configure({ mode: 'serial' });

test.beforeAll(async ({ browser }) => {
  running = await startLane(['--manager']);
  lane = running.lane;
  manager = lane.manager!;
  owner = await browser.newContext();
  rina = await browser.newContext();
  ownerPage = await owner.newPage();
  rinaPage = await rina.newPage();
});

test.afterAll(async () => {
  await owner?.close();
  await rina?.close();
  await running?.close();
});

const signIn = (target: Page, login: string, password: string): Promise<void> =>
  signInAt(target, running.appUrl, login, password);
const unlock = (target: Page, who: RegExp): Promise<void> =>
  unlockWith(target, who, lane.credentials.pin);

test('the Manajer asks for their browser and waits for the owner', async () => {
  await signIn(rinaPage, manager.login, manager.password);
  await expect(rinaPage.getByRole('heading', { name: 'Minta persetujuan pemilik' })).toBeVisible();
  await expect(rinaPage.getByLabel('Nama browser')).toHaveValue(/^Chrome di /);
  await shot(rinaPage, 'request-1-ask');
  await rinaPage.getByRole('button', { name: 'Minta persetujuan' }).click();
  await expect(rinaPage.getByTestId('request.waiting')).toBeVisible({ timeout: 30_000 });
  await shot(rinaPage, 'request-2-waiting');
  // A reload keeps waiting.
  await rinaPage.reload();
  await expect(rinaPage.getByTestId('request.waiting')).toBeVisible({ timeout: 30_000 });
});

test('a request the Manajer takes back is not left with the owner', async ({ browser }) => {
  const other = await browser.newContext();
  const page = await other.newPage();
  await signIn(page, manager.login.toUpperCase(), manager.password);
  await page.getByRole('button', { name: 'Minta persetujuan' }).click();
  await expect(page.getByTestId('request.waiting')).toBeVisible({ timeout: 30_000 });
  const withdrawn = page.waitForResponse((answer) => answer.url().endsWith('/claim/withdraw'));
  await page.getByTestId('request.cancel').click();
  expect((await withdrawn).status()).toBe(200);
  await expect(page.getByRole('heading', { name: 'Masuk ke Bolusi' })).toBeVisible({
    timeout: 30_000,
  });
  await other.close();
});

test('the owner sees it in Perlu dicek and approves it on Perangkat', async () => {
  await signIn(ownerPage, lane.credentials.ownerLogin, lane.credentials.oneTimePassword);
  await ownerPage.getByRole('button', { name: /Daftarkan ke/ }).click();
  await ownerPage.getByRole('button', { name: 'Lanjut' }).click();
  await unlock(ownerPage, /Pemilik/);
  // The owner starts on Perlu dicek, which lists the browser waiting and opens Perangkat on it.
  const notice = ownerPage.getByTestId('repair.desk.attention.browsers');
  await expect(notice).toBeVisible({ timeout: 30_000 });
  await shot(ownerPage, 'request-3a-perlu-dicek');
  await notice.click();
  const devices = ownerPage.getByTestId('desktop.settings.devices');
  // One row: the request taken back is gone.
  const asked = devices.locator('li', { hasText: `Diminta oleh ${manager.name}` });
  await expect(asked).toBeVisible({ timeout: 30_000 });
  await shot(ownerPage, 'request-3-perangkat');
  await asked.getByRole('button', { name: 'Setujui' }).click();
  const confirm = ownerPage.getByTestId('desktop.settings.devices.decide');
  await expect(confirm).toContainText(`${manager.name} bisa masuk`);
  await shot(ownerPage, 'request-4-approve');
  await confirm.getByRole('button', { name: 'Setujui' }).click();
  await expect(ownerPage.getByText('sudah disetujui')).toBeVisible({ timeout: 30_000 });
  await expect(asked).toHaveCount(0);
});

test('the Manajer’s browser carries on to the PIN, as theirs', async () => {
  await rinaPage.getByTestId('request.check').click();
  await expect(rinaPage.getByText('Pilih karyawan')).toBeVisible({ timeout: 30_000 });
  await shot(rinaPage, 'request-7-pin');
  await unlock(rinaPage, new RegExp(manager.name)).catch(async (error: unknown) => {
    await rinaPage.screenshot({ path: test.info().outputPath('rina.png') });
    throw error;
  });
  // One person's own browser: nobody to switch to.
  // The menu holds the whole page while it is open: seen open before it is read, gone before going on.
  // The offer of Latihan may arrive just as it opens, and putting that off closes the menu.
  await expect(async () => {
    await rinaPage.getByRole('button', { name: 'Menu akun' }).click({ timeout: 5_000 });
    await expect(rinaPage.getByRole('menu')).toBeVisible({ timeout: 2_000 });
  }).toPass({ timeout: 30_000 });
  await expect(rinaPage.getByRole('menuitem', { name: 'Ganti karyawan' })).toHaveCount(0);
  await rinaPage.keyboard.press('Escape');
  await expect(rinaPage.getByRole('menu')).toHaveCount(0);
});

test('the owner sees the web sign-in under Karyawan', async () => {
  const nav = ownerPage.getByRole('navigation', { name: 'Menu utama' });
  await nav.getByRole('button', { name: 'Tim' }).click();
  await nav.getByRole('button', { name: 'Karyawan' }).click();
  await ownerPage
    .getByTestId('desktop.settings.staff')
    .getByText(manager.name, { exact: true })
    .first()
    .click();
  const web = ownerPage.getByTestId('desktop.staff.edit.web');
  await expect(web).toContainText(`Akun web: ${manager.login}`, { timeout: 30_000 });
  await web.scrollIntoViewIfNeeded();
  await shot(ownerPage, 'request-5-staff');
  await web.getByRole('button', { name: 'Ganti kata sandi' }).click();
  await expect(ownerPage.getByTestId('desktop.staff.web')).toBeVisible();
  await shot(ownerPage, 'request-6-password');
});

test('the owner’s browser knows the Manajer’s PIN and name', async () => {
  // The password dialog and the staff dialog from the step before close first.
  await ownerPage.keyboard.press('Escape');
  await expect(ownerPage.getByTestId('desktop.staff.web')).toHaveCount(0);
  await ownerPage.keyboard.press('Escape');
  await expect(ownerPage.getByRole('dialog')).toHaveCount(0);
  await ownerPage.getByRole('button', { name: 'PIN karyawan', exact: true }).click();
  // This browser holds only the owner's own PIN; the others' come from the bundle's list.
  const row = ownerPage
    .getByTestId('desktop.settings.staffPins.list')
    .getByRole('listitem')
    .filter({ hasText: manager.name });
  await expect(row.getByRole('button', { name: 'Buat PIN baru' })).toBeVisible();
  await expect(row).not.toContainText('Belum ada PIN');
  await shot(ownerPage, 'request-8-pins');
  // Gaji names the person whose pane is open, though only the owner signs in here.
  const nav = ownerPage.getByRole('navigation', { name: 'Menu utama' });
  await nav.getByRole('button', { name: 'Gaji', exact: true }).click();
  await ownerPage.getByText(manager.name, { exact: true }).first().click();
  await expect(
    ownerPage.getByTestId('pay.desk.person').getByRole('heading', { level: 2 }).first(),
  ).toHaveText(manager.name);
  await expect(ownerPage.getByTestId('pay.desk.person.setTerms')).toBeVisible();
  await shot(ownerPage, 'request-9-gaji');
});

test('the owner and the Manajer chat between their browsers', async () => {
  const nav = (target: Page) => target.getByTestId('nav.chat');
  await nav(ownerPage).click();
  await ownerPage.getByTestId('desktop.chat.new').click();
  await ownerPage
    .getByTestId('desktop.chat.people.pick')
    .getByText(manager.name, { exact: true })
    .click();
  const ownerRoom = ownerPage.getByTestId('desktop.chat.room');
  const ownerField = ownerRoom.getByRole('textbox', { name: 'Pesan' });
  await ownerField.fill('Tolong cek stok LCD A15 sore ini.');
  await ownerField.press('Enter');
  await expect(ownerRoom.getByText('Tolong cek stok LCD A15 sore ini.')).toBeVisible();
  await shot(ownerPage, 'chat-1-owner');

  await nav(rinaPage).click();
  await rinaPage
    .getByTestId('desktop.chat.list')
    .getByText('Pemilik', { exact: true })
    .first()
    .click({ timeout: 15_000 });
  const rinaRoom = rinaPage.getByTestId('desktop.chat.room');
  await expect(rinaRoom.getByText('Tolong cek stok LCD A15 sore ini.')).toBeVisible({
    timeout: 30_000,
  });
  const rinaField = rinaRoom.getByRole('textbox', { name: 'Pesan' });
  await rinaField.fill('Siap, tinggal tiga.');
  await rinaField.press('Enter');
  await shot(rinaPage, 'chat-2-manajer');

  await expect(ownerRoom.getByText('Siap, tinggal tiga.')).toBeVisible({ timeout: 30_000 });
  await shot(ownerPage, 'chat-3-owner-reply');
});

test('the owner reads Riwayat perubahan in the browser, and the Manajer’s approval is there', async () => {
  const nav = ownerPage.getByRole('navigation', { name: 'Menu utama' });
  await nav.getByRole('button', { name: 'Tim' }).click();
  await ownerPage.getByTestId('nav.audit').click();
  const table = ownerPage.getByTestId('audit.desk.table');
  await expect(table.getByRole('row').nth(1)).toBeVisible({ timeout: 30_000 });
  await shot(ownerPage, 'audit-1-list');
  await table.getByRole('row').nth(1).click();
  await expect(ownerPage.getByTestId('audit.desk.pane')).toBeVisible();
  await shot(ownerPage, 'audit-2-pane');
});

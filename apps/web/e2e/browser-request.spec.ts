// A Manajer's own browser, against a real server: the Manajer signs in with the web sign-in an owner
// gave them, asks for the browser and waits; the owner approves it on Perangkat in their own browser;
// the Manajer's browser carries on to the PIN by itself. The owner sees the sign-in under Karyawan.
import { expect, test, type BrowserContext, type Page } from '@playwright/test';

import { startLane, type Lane, type RunningLane } from './lane.js';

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

async function shot(target: Page, name: string): Promise<void> {
  const dir = process.env.BOLUSI_SHOTS;
  if (!dir) return;
  await target.waitForTimeout(800);
  await target.screenshot({ path: `${dir}/${name}.png` });
}

async function signIn(target: Page, login: string, password: string): Promise<void> {
  await target.goto(running.appUrl);
  await expect(target.getByRole('heading', { name: 'Masuk ke Bolusi' })).toBeVisible({
    timeout: 30_000,
  });
  await target.getByLabel('Nama akun').fill(login);
  await target.getByTestId('enrol.password').fill(password);
  await target.getByRole('button', { name: 'Masuk' }).click();
}

async function unlock(target: Page, who: RegExp): Promise<void> {
  await target.getByRole('button', { name: who }).first().click();
  await target.keyboard.type(lane.credentials.pin);
  await expect(target.getByRole('navigation').first()).toBeVisible({ timeout: 30_000 });
}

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

test('the owner approves it on Perangkat', async () => {
  await signIn(ownerPage, lane.credentials.ownerLogin, lane.credentials.oneTimePassword);
  await ownerPage.getByRole('button', { name: /Daftarkan ke/ }).click();
  await ownerPage.getByRole('button', { name: 'Lanjut' }).click();
  await unlock(ownerPage, /Pemilik/);
  await ownerPage.getByTestId('nav.settings').click();
  await ownerPage.getByTestId('desktop.settings.nav.devices').click();
  const devices = ownerPage.getByTestId('desktop.settings.devices');
  const asked = devices.locator('li', { hasText: `Diminta ${manager.name}` });
  await expect(asked).toBeVisible({ timeout: 30_000 });
  await shot(ownerPage, 'request-3-perangkat');
  await asked.getByRole('button', { name: 'Setujui' }).click();
  const confirm = ownerPage.getByTestId('desktop.settings.devices.decide');
  await expect(confirm).toContainText(`${manager.name} dapat masuk`);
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
  await rinaPage.getByRole('button', { name: 'Menu akun' }).click();
  await expect(rinaPage.getByRole('menuitem', { name: 'Ganti karyawan' })).toHaveCount(0);
  await rinaPage.keyboard.press('Escape');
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
  await expect(web).toContainText(`Nama akun web: ${manager.login}`, { timeout: 30_000 });
  await web.scrollIntoViewIfNeeded();
  await shot(ownerPage, 'request-5-staff');
  await web.getByRole('button', { name: 'Ganti kata sandi' }).click();
  await expect(ownerPage.getByTestId('desktop.staff.web')).toBeVisible();
  await shot(ownerPage, 'request-6-password');
});

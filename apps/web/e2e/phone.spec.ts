// The back office on a phone, against a real server: the phone app's own screens in the phone's
// browser. An owner registers the browser and works with its camera, its files, its Back button and
// no internet; a Manajer asks for theirs; a turned phone keeps the app it opened.
import { devices, expect, test, type BrowserContext, type Page } from '@playwright/test';

import { shot, startLane, type RunningLane } from './lane.js';

const PHONE = { ...devices['Pixel 7'], locale: 'id-ID' };
/** The store, in Jayapura. */
const STORE = { latitude: -2.5916, longitude: 140.669, accuracy: 20 };

let running: RunningLane;
let phone: BrowserContext;
let page: Page;

test.describe.configure({ mode: 'serial' });

const on = (target: Page, testId: string) =>
  target.locator(`[data-testid="${testId}"]:visible`).first();

async function signIn(target: Page, login: string, password: string): Promise<void> {
  await target.goto(running.appUrl);
  await on(target, 'enroll-identifier.field').fill(login);
  await on(target, 'enroll-password.field').fill(password);
  await on(target, 'enroll-submit').click();
}

async function unlock(target: Page, who: string): Promise<void> {
  await target.locator('[data-testid^="switcher-user-"]', { hasText: who }).first().click();
  for (const digit of running.lane.credentials.pin)
    await on(target, `pin-pad.key.${digit}`).click();
  await expect(on(target, 'shell-tabs')).toBeVisible({ timeout: 30_000 });
}

test.beforeAll(async ({ browser }) => {
  running = await startLane(['--manager']);
  phone = await browser.newContext({
    ...PHONE,
    geolocation: STORE,
    permissions: ['geolocation', 'camera', 'microphone'],
  });
  page = await phone.newPage();
  // Latihan is offered once, whenever the sign-in settles.
  await page.addLocatorHandler(page.getByTestId('repair.practice.offer.cancel'), (later) =>
    later.click(),
  );
});

test.afterAll(async () => {
  await phone?.close();
  await running?.close();
});

test('the owner registers the browser and opens it with their PIN', async () => {
  const { ownerLogin, oneTimePassword } = running.lane.credentials;
  await signIn(page, ownerLogin, oneTimePassword);
  await expect(on(page, 'enroll-device-name.field')).toHaveValue('Chrome di Android');
  await shot(page, 'phone-1-register');
  await on(page, 'enroll-bind').click();
  await on(page, 'enroll-finish').click();
  await expect(on(page, 'switcher-list')).toBeVisible();
  await expect(page.getByTestId('switcher-screen.back')).toHaveCount(0);
  await unlock(page, 'Pemilik');
  await expect(on(page, 'attention.title')).toBeVisible();
  await shot(page, 'phone-2-beranda');
});

test('Back closes what is open, then goes up a page', async () => {
  await on(page, 'ui.avatarButton').click();
  await on(page, 'shell-open-settings').click();
  await on(page, 'settings-print-paper').click();
  await expect(page.getByText('Simpan sebagai PDF')).toBeVisible();
  // On paper the tab is the page alone, whenever the browser draws it.
  await page.evaluate(() => {
    window.print = () => undefined;
  });
  await page.getByRole('button', { name: 'Cetak halaman uji' }).click();
  await expect(page.locator('body > [data-print-page]')).toHaveCount(1);
  await page.emulateMedia({ media: 'print' });
  await expect(page.locator('body > [data-print-page] .copy')).toBeVisible();
  await expect(page.locator('#root')).toBeHidden();
  await shot(page, 'phone-print');
  await page.emulateMedia({ media: null });
  await expect(page.locator('#root')).toBeVisible();
  await page.goBack();
  await expect(on(page, 'settings-print-paper')).toBeVisible();
  // A folded section is a page of its own: Back returns to Settings, not out of it.
  await shot(page, 'phone-9-settings');
  await on(page, 'settings-section-repair').click();
  await expect(page.getByTestId('settings-print-paper').filter({ visible: true })).toHaveCount(0);
  await page.goBack();
  await expect(on(page, 'settings-print-paper')).toBeVisible();
  await on(page, 'ui.avatarButton').click();
  await on(page, 'account-menu-sign-out').click();
  await expect(on(page, 'web-sign-out-confirm')).toBeVisible();
  await shot(page, 'phone-3-sign-out');
  await page.goBack();
  await expect(page.getByTestId('web-sign-out-confirm')).toHaveCount(0);
  await expect(on(page, 'settings-screen')).toBeVisible();
  await page.goBack();
  await expect(on(page, 'shell-tabs')).toBeVisible();
});

test('Absen takes a photo with the phone’s camera', async () => {
  await on(page, 'ui.avatarButton').click();
  await on(page, 'account-menu-clock').click();
  await on(page, 'pay.clock.primary').click();
  await on(page, 'capture-shutter').click();
  await on(page, 'capture-use').click();
  await expect(on(page, 'pay.clock.status')).toContainText('Masuk');
  await shot(page, 'phone-4-absen');
  await page.goBack();
});

test('a list is saved as Excel, and a photo and a document are sent in Chat', async () => {
  await on(page, 'shell-tabs.items').click();
  await page.getByRole('button', { name: 'Tambah barang' }).first().click();
  await on(page, 'inventory.form.name.field').fill('Charger Samsung 25W');
  await on(page, 'inventory.form.primary').click();
  await expect(on(page, 'inventory.part.stock')).toBeVisible();
  await page.goBack();
  const saved = page.waitForEvent('download');
  await on(page, 'inventory.list.download').click();
  expect((await saved).suggestedFilename()).toMatch(/^Barang .*\.xlsx$/);

  await on(page, 'shell-tabs.chat').click();
  await page.locator('[data-testid^="chat-row-"]:visible').first().click();
  const attach = async (
    source: string,
    file: { name: string; mimeType: string; buffer: Buffer },
  ) => {
    await on(page, 'chat-composer.attach').click();
    const chooser = page.waitForEvent('filechooser');
    await on(page, `chat-photo-source-${source}`).click();
    await (await chooser).setFiles(file);
    await on(page, 'chat-composer.send').click();
  };
  await attach('pdf', {
    name: 'nota.pdf',
    mimeType: 'application/pdf',
    buffer: Buffer.from('%PDF-1.4\n%%EOF'),
  });
  await expect(page.getByText('nota.pdf')).toBeVisible();
  await attach('file', {
    name: 'foto.png',
    mimeType: 'image/png',
    buffer: await page.screenshot(),
  });
  await expect(page.locator('[data-testid^="chat-"] img:visible').first()).toBeVisible();
  await shot(page, 'phone-5-chat');
  // An open chat is written on the page, so no notification is shown for it.
  await expect(page.locator('[data-conversation]')).toHaveCount(1);
  await page.goBack();
  await expect(page.locator('[data-conversation]')).toHaveCount(0);
});

test('a Manajer asks for their browser, and the owner lets it in from theirs', async ({
  browser,
}) => {
  const theirs = await browser.newContext(PHONE);
  const rina = await theirs.newPage();
  const manager = running.lane.manager!;
  await signIn(rina, manager.login, manager.password);
  await on(rina, 'enroll-bind').click();
  await expect(on(rina, 'request-waiting')).toBeVisible();
  await shot(rina, 'phone-6-waiting');

  await on(page, 'ui.avatarButton').click();
  await on(page, 'shell-open-settings').click();
  await on(page, 'settings-devices').click();
  await page.locator('[data-testid^="devices-approve-"]:visible').first().click();
  await on(page, 'devices-decide.confirm').click();
  await on(rina, 'request-check').click();
  await unlock(rina, manager.name);
  await theirs.close();
  await page.goBack();
  await page.goBack();
});

test('every place is in view on a very narrow phone', async () => {
  await page.setViewportSize({ width: 320, height: 568 });
  await expect(on(page, 'shell-tabs.chat')).toBeInViewport({ ratio: 1 });
  await shot(page, 'phone-8-narrow');
  await page.setViewportSize(PHONE.viewport);
});

test('turned sideways it stays the phone app, with every place in view', async () => {
  await page.setViewportSize({ width: 839, height: 340 });
  await expect(on(page, 'shell-tabs.chat')).toBeInViewport({ ratio: 1 });
  await shot(page, 'phone-7-sideways');
  await page.reload();
  await unlock(page, 'Pemilik');
  await page.setViewportSize(PHONE.viewport);
});

test('it opens and works without internet', async () => {
  await page.evaluate(() => navigator.serviceWorker.ready);
  await phone.setOffline(true);
  await page.reload();
  await unlock(page, 'Pemilik');
  await on(page, 'shell-tabs.items').click();
  await expect(page.getByText('Charger Samsung 25W').first()).toBeVisible();
  // Loaded again, it opens on the place this person was.
  await page.reload();
  await unlock(page, 'Pemilik');
  await expect(page.getByText('Charger Samsung 25W').first()).toBeVisible();
  await phone.setOffline(false);
});

test('it installs as an app from Pengaturan, when the browser can', async () => {
  await on(page, 'ui.avatarButton').click();
  await on(page, 'shell-open-settings').click();
  await page.evaluate(() => {
    const event = new Event('beforeinstallprompt', { cancelable: true });
    window.dispatchEvent(Object.assign(event, { prompt: () => Promise.resolve() }));
  });
  await on(page, 'settings-install').scrollIntoViewIfNeeded();
  await shot(page, 'phone-9-install');
  await on(page, 'settings-install').click();
  await expect(page.getByTestId('settings-install')).toHaveCount(0);
  await page.goBack();
});

test('a forgotten PIN is replaced with the account password', async () => {
  await page.reload();
  await page.locator('[data-testid^="switcher-user-"]', { hasText: 'Pemilik' }).first().click();
  await on(page, 'pin-forgot').click();
  await on(page, 'forgotten-pin-password.field').fill(running.lane.credentials.oneTimePassword);
  await shot(page, 'phone-10-forgotten-pin');
  await on(page, 'forgotten-pin-next').click();
  // The new PIN, then once more.
  for (const digit of '604817604817') await on(page, `forgotten-pin-pad.key.${digit}`).click();
  await expect(on(page, 'shell-tabs')).toBeVisible({ timeout: 30_000 });
});

test('"Keluar" erases the browser', async () => {
  await on(page, 'ui.avatarButton').click();
  await on(page, 'account-menu-sign-out').click();
  await on(page, 'web-sign-out-confirm').click();
  await expect(on(page, 'enroll-identifier.field')).toBeVisible({ timeout: 30_000 });
});

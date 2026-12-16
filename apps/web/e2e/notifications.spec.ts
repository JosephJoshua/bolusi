// A browser's notifications against a real server (owner decision 2026-12-16): the owner turns
// them on from Perlu dicek, Pengaturan shows them on and turns them off, the service worker shows a
// push and its click opens the place it is about, and a notification that opened the app lands
// there once the PIN is in. A test browser cannot reach a real push service, so the subscription
// itself is the one stand-in; the server keeps it as for a real one.
import { expect, test, type BrowserContext, type Page } from '@playwright/test';

import { ownerBrowser, shot, startLane, unlock, type RunningLane } from './lane.js';

let running: RunningLane;
let context: BrowserContext;
let page: Page;

test.describe.configure({ mode: 'serial' });

test.beforeAll(async ({ browser }) => {
  running = await startLane(['--web-push']);
  context = await browser.newContext();
  await context.grantPermissions(['notifications'], { origin: new URL(running.appUrl).origin });
  // The browser's push service, as a subscription the server accepts (FCM's address).
  await context.addInitScript(() => {
    let current: PushSubscription | null = null;
    PushManager.prototype.subscribe = function (options?: PushSubscriptionOptionsInit) {
      const key = options?.applicationServerKey as Uint8Array;
      const p256dh = 'B' + 'A'.repeat(86);
      current = {
        endpoint: 'https://fcm.googleapis.com/fcm/send/e2e-browser',
        options: { applicationServerKey: key.buffer, userVisibleOnly: true },
        toJSON: () => ({ keys: { p256dh, auth: 'A'.repeat(22) } }),
        unsubscribe: () => {
          current = null;
          return Promise.resolve(true);
        },
      } as unknown as PushSubscription;
      return Promise.resolve(current);
    };
    PushManager.prototype.getSubscription = () => Promise.resolve(current);
  });
  page = await context.newPage();
  await ownerBrowser(page, running);
});

test.afterAll(async () => {
  await running?.close();
});

test('Perlu dicek offers notifications, and turning them on keeps the offer away', async () => {
  await page.getByTestId('nav.attention').click();
  await expect(page.getByTestId('repair.desk.attention')).toBeVisible();
  const offer = page.getByTestId('desktop.push.offer');
  await expect(offer).toBeVisible({ timeout: 15_000 });
  await expect(offer).toContainText('Dapatkan notifikasi');
  await shot(page, 'push-1-offer');
  await offer.getByRole('button', { name: 'Nyalakan' }).click();
  await expect(offer).toHaveCount(0);
  await shot(page, 'push-2-on');
});

test('Pengaturan › Browser ini shows them on, and turns them off and on', async () => {
  await page.getByTestId('nav.settings').click();
  await page.getByRole('button', { name: 'Browser ini' }).click();
  const alerts = page.getByTestId('desktop.settings.push');
  await expect(alerts.getByTestId('desktop.settings.push.status')).toContainText(
    'Aktif. Anda diberi tahu',
  );
  await shot(page, 'push-3-settings-on');
  await alerts.getByRole('button', { name: 'Matikan' }).click();
  await expect(alerts.getByRole('button', { name: 'Nyalakan' })).toBeVisible();
  await expect(alerts.getByTestId('desktop.settings.push.status')).toContainText('Mati.');
  await shot(page, 'push-4-settings-off');
  await alerts.getByRole('button', { name: 'Nyalakan' }).click();
  await expect(alerts.getByRole('button', { name: 'Matikan' })).toBeVisible();
});

test('the service worker shows a push, and its click opens the place it is about', async () => {
  const worker =
    context.serviceWorkers()[0] ??
    (await context.waitForEvent('serviceworker', { timeout: 15_000 }));
  await page.getByTestId('nav.attention').click();
  // A push as the server sends it: a browser waiting for approval opens Perangkat.
  await worker.evaluate(async () => {
    // The worker's own globals, which the page's typings do not describe.
    const scope = self as unknown as {
      dispatchEvent(event: Event): boolean;
      registration: { getNotifications(): Promise<{ title: string }[]> };
      PushEvent: new (type: string, init: { data: Uint8Array }) => Event;
      NotificationEvent: new (type: string, init: { notification: unknown }) => Event;
    };
    const payload = JSON.stringify({
      title: 'Browser menunggu persetujuan',
      body: 'Ada browser baru yang menunggu persetujuan Anda. Ketuk untuk melihat.',
      data: {
        category: 'device',
        route: 'devices',
        params: { deviceId: '01920000-0000-7000-8000-0000000000d1' },
      },
    });
    scope.dispatchEvent(new scope.PushEvent('push', { data: new TextEncoder().encode(payload) }));
    await new Promise((resolve) => setTimeout(resolve, 500));
    const [shown] = await scope.registration.getNotifications();
    if (shown === undefined) throw new Error('no notification shown');
    if (shown.title !== 'Browser menunggu persetujuan') throw new Error(shown.title);
    scope.dispatchEvent(new scope.NotificationEvent('notificationclick', { notification: shown }));
  });
  await expect(page.getByTestId('desktop.settings.devices')).toBeVisible({ timeout: 15_000 });
  await shot(page, 'push-5-opened-devices');
});

test('a notification that opened the app lands on its place once the PIN is in', async () => {
  const opened = encodeURIComponent(
    JSON.stringify({ category: 'summary', route: 'summary', params: { day: '2026-12-15' } }),
  );
  await page.goto(`${running.appUrl}?open=${opened}`);
  await unlock(page, /Pemilik/, running.lane.credentials.pin);
  await expect(page).not.toHaveURL(/open=/);
  await expect(page.getByTestId('desktop.assistant')).toBeVisible({ timeout: 15_000 });
  await shot(page, 'push-6-opened-summary');
});

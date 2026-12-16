// The back office's service worker, at /app/sw.js with the scope /app/. It only shows the
// notifications the server sends (apps/server push/web-push.ts) and, on a click, brings the app to
// the place one is about. It caches nothing: the app's own files come from the server as before.
/* eslint-env serviceworker */

self.addEventListener('install', () => {
  void self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener('push', (event) => {
  let message = null;
  try {
    message = event.data ? event.data.json() : null;
  } catch {
    message = null;
  }
  if (message === null || typeof message.title !== 'string') return;
  const data = message.data ?? null;
  const params = data !== null && typeof data.params === 'object' ? data.params : {};
  event.waitUntil(
    self.registration.showNotification(message.title, {
      body: typeof message.body === 'string' ? message.body : '',
      data,
      icon: 'icon-192.png',
      lang: 'id',
      // One notification per thing: a second push about it replaces the first.
      tag: [data?.category ?? 'bolusi', ...Object.values(params)].join(':'),
    }),
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const data = event.notification.data ?? null;
  event.waitUntil(
    (async () => {
      const scope = new URL(self.registration.scope);
      const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      const open = windows.find((client) =>
        new URL(client.url).pathname.startsWith(scope.pathname),
      );
      if (open !== undefined) {
        open.postMessage({ type: 'bolusi.push.open', data });
        // A browser may refuse the focus (no click behind it); the app still moves to the place.
        await open.focus().catch(() => undefined);
        return;
      }
      const url = new URL(scope.href);
      if (data !== null) url.searchParams.set('open', JSON.stringify(data));
      await self.clients.openWindow(url.href);
    })(),
  );
});

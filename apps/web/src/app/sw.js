// The back office's service worker, at /app/sw.js with the scope /app/. It keeps this build's own
// files, so the app opens without internet as the PC app does, and shows the notifications the
// server sends (apps/server push/web-push.ts); a click brings the app to the place one is about.
// The build (vite.app.config.ts) puts in the build's id and the files it made: a new build is a new
// worker, which keeps its own files and drops the last build's.
/* eslint-env serviceworker */

const BUILD = '__BOLUSI_BUILD__';
const FILES = __BOLUSI_FILES__;
const CACHE = `bolusi-app-${BUILD}`;
const SCOPE = new URL(self.registration.scope);
const PAGE = new URL('./', SCOPE).href;

self.addEventListener('install', (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(CACHE);
      await cache.addAll([PAGE, ...FILES.map((file) => new URL(file, SCOPE).href)]);
      await self.skipWaiting();
    })(),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      for (const name of await caches.keys()) {
        if (name.startsWith('bolusi-app-') && name !== CACHE) await caches.delete(name);
      }
      await self.clients.claim();
    })(),
  );
});

// The page from the server when it answers (a new build shows at once), else the kept one; the
// build's files, named by their content, from what was kept. Anything else (the server's API) is
// the browser's own business.
self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== SCOPE.origin || !url.pathname.startsWith(SCOPE.pathname)) return;
  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request).catch(async () => (await caches.match(PAGE)) ?? Response.error()),
    );
    return;
  }
  event.respondWith(
    caches.match(request, { ignoreSearch: true }).then((kept) => kept ?? fetch(request)),
  );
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

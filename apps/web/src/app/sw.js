// The back office's service worker, at /app/sw.js with the scope /app/. It keeps this build's own
// files, so the app opens without internet as the PC app does, and shows the notifications the
// server sends (apps/server push/web-push.ts); a click brings the app to the place one is about.
// The build (vite.app.config.ts) puts in the build's id and the files it made: a new build is a new
// worker, which takes over once it holds all its own files. The last build's stay for the windows
// still showing it; the ones before go.
/* eslint-env serviceworker */

const BUILD = '__BOLUSI_BUILD__';
const FILES = __BOLUSI_FILES__;
const CACHE = `bolusi-app-${BUILD}`;
const SCOPE = new URL(self.registration.scope);
const PAGE = new URL('./', SCOPE).href;
/** How long an open window may take to say whether it is showing a chat. */
const SHOWING_WAIT_MS = 1_000;

/** Resolves with `none` after `ms`, for racing an answer that may never come. */
const after = (ms, none) => new Promise((resolve) => setTimeout(() => resolve(none), ms));

self.addEventListener('install', (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(CACHE);
      try {
        await cache.addAll([PAGE, ...FILES.map((file) => new URL(file, SCOPE).href)]);
        // The page of a build published meanwhile asks for files that are not here.
        const page = await (await cache.match(PAGE)).text();
        const asked = [...page.matchAll(/assets\/[\w.-]+/g)].map(([file]) => file);
        if (!asked.every((file) => FILES.includes(file))) throw new Error('another build');
      } catch (error) {
        await caches.delete(CACHE);
        throw error;
      }
      await self.skipWaiting();
    })(),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const others = (await caches.keys()).filter(
        (name) => name.startsWith('bolusi-app-') && name !== CACHE,
      );
      const whole = [];
      for (const name of others) {
        if (await caches.match(PAGE, { cacheName: name })) whole.push(name);
      }
      const last = whole.at(-1);
      for (const name of others) if (name !== last) await caches.delete(name);
      await self.clients.claim();
    })(),
  );
});

/**
 * The kept page, whose files are all here, so it opens on any line. The browser looks for a new
 * worker at every visit; a new build's page opens on the visit after that one holds its files.
 */
async function pageFor(request) {
  return (await caches.match(PAGE, { cacheName: CACHE })) ?? fetch(request);
}

/** A file as this build kept it, else as the last one did, for a window still showing that. */
async function fileFor(request) {
  const options = { ignoreSearch: true };
  return (
    (await caches.match(request, { ...options, cacheName: CACHE })) ??
    (await caches.match(request, options)) ??
    fetch(request)
  );
}

// The page as `pageFor` finds it; the build's files, named by their content, from what was kept.
// Anything else (the server's API) is the browser's own business.
self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== SCOPE.origin || !url.pathname.startsWith(SCOPE.pathname)) return;
  if (request.mode === 'navigate') {
    event.respondWith(pageFor(request));
    return;
  }
  event.respondWith(fileFor(request));
});

/** What an open window says of a chat push: its chat is on that page, and the page sounds for it. */
async function asked(client, data) {
  const { port1, port2 } = new MessageChannel();
  const answer = new Promise((resolve) => {
    port1.onmessage = (event) => resolve(event.data);
  });
  client.postMessage({ type: 'bolusi.push.showing', data }, [port2]);
  const said = await Promise.race([answer, after(SHOWING_WAIT_MS, null)]);
  port1.close();
  return { shown: said?.shown === true, sounds: said?.sounds === true, front: client.focused };
}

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
    (async () => {
      const pages =
        data?.category === 'chat'
          ? await Promise.all(
              (await self.clients.matchAll({ type: 'window' })).map((page) => asked(page, data)),
            )
          : [];
      // In view already, in the window in front.
      if (pages.some((page) => page.front && page.shown)) return;
      await self.registration.showNotification(message.title, {
        body: typeof message.body === 'string' ? message.body : '',
        data,
        icon: 'icon-192.png',
        lang: 'id',
        // A page with someone signed in plays Chat's own sound, or none where they turned it off.
        silent: pages.some((page) => page.sounds),
        // One notification per thing: a second push about it replaces the first.
        tag: [data?.category ?? 'bolusi', ...Object.values(params)].join(':'),
      });
    })(),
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

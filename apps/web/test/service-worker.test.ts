// @vitest-environment node
// The back office's service worker (src/app/sw.js) run with a browser's globals stood in for: which
// page a visit gets, and which pushes show.
import { readFileSync } from 'node:fs';

import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

const SOURCE = readFileSync(new URL('../src/app/sw.js', import.meta.url), 'utf8');
const SCOPE = 'https://bolusi.test/app/';
const CHAT = { category: 'chat', route: 'chat', params: { conversationId: 'c1' } };

type Listener = (event: Record<string, unknown>) => void;

function worker(options: {
  readonly fetch?: (url: string) => Promise<Response>;
  /** What the browser keeps, by cache name; shared between the workers of two builds. */
  readonly store?: Map<string, Map<string, string>>;
  readonly build?: string;
  readonly windows?: readonly {
    focused: boolean;
    postMessage: (m: unknown, t: unknown[]) => void;
  }[];
}) {
  const listeners = new Map<string, Listener>();
  const shown: string[] = [];
  const silent: boolean[] = [];
  const self = {
    registration: {
      scope: SCOPE,
      showNotification: (title: string, options: { readonly silent: boolean }) => {
        shown.push(title);
        silent.push(options.silent);
        return Promise.resolve();
      },
    },
    clients: {
      matchAll: () => Promise.resolve(options.windows ?? []),
      claim: () => Promise.resolve(),
    },
    skipWaiting: () => Promise.resolve(),
    addEventListener: (type: string, listener: Listener) => listeners.set(type, listener),
  };
  const build = options.build ?? 'a';
  const store = options.store ?? new Map<string, Map<string, string>>();
  const urlOf = (request: string | { url: string }) =>
    typeof request === 'string' ? request : request.url;
  const found = (files: Map<string, string> | undefined, url: string) =>
    files?.has(url) === true ? new Response(files.get(url)) : undefined;
  const caches = {
    keys: () => Promise.resolve([...store.keys()]),
    delete: (name: string) => Promise.resolve(store.delete(name)),
    match: (request: string | { url: string }, { cacheName }: { cacheName?: string } = {}) =>
      Promise.resolve(
        [...store]
          .filter(([name]) => cacheName === undefined || name === cacheName)
          .map(([, files]) => found(files, urlOf(request)))
          .find((answer) => answer !== undefined),
      ),
    open: (name: string) => {
      const files = store.get(name) ?? new Map<string, string>();
      store.set(name, files);
      return Promise.resolve({
        match: (url: string) => Promise.resolve(found(files, url)),
        addAll: async (urls: string[]) => {
          const answers = await Promise.all(urls.map((url) => options.fetch!(url)));
          if (answers.some((answer) => !answer.ok)) throw new TypeError('not all here');
          for (const [at, url] of urls.entries()) files.set(url, await answers[at]!.text());
        },
      });
    },
  };
  const source = SOURCE.replace('__BOLUSI_BUILD__', build).replace(
    '__BOLUSI_FILES__',
    JSON.stringify([`assets/main-${build}.js`]),
  );
  new Function('self', 'caches', 'fetch', source)(self, caches, (request: { url: string }) =>
    options.fetch!(urlOf(request)),
  );
  const lifecycle = (type: string): Promise<void> =>
    new Promise((resolve) =>
      listeners.get(type)!({ waitUntil: (work: Promise<void>) => resolve(work) }),
    );
  return {
    shown,
    silent,
    install: () => lifecycle('install'),
    activate: () => lifecycle('activate'),
    file: (name: string): Promise<Response> =>
      new Promise((resolve) =>
        listeners.get('fetch')!({
          request: { method: 'GET', mode: 'cors', url: `${SCOPE}${name}` },
          respondWith: (answer: Promise<Response>) => resolve(answer),
        }),
      ),
    visit: (): Promise<Response> =>
      new Promise((resolve) =>
        listeners.get('fetch')!({
          request: { method: 'GET', mode: 'navigate', url: SCOPE },
          respondWith: (answer: Promise<Response>) => resolve(answer),
        }),
      ),
    push: (data: unknown): Promise<void> =>
      new Promise((resolve) =>
        listeners.get('push')!({
          data: { json: () => ({ title: 'Pesan baru', data }) },
          waitUntil: (work: Promise<void>) => resolve(work),
        }),
      ),
  };
}

beforeEach(() => vi.useFakeTimers({ toFake: ['setTimeout'] }));
afterEach(() => vi.useRealTimers());

/** A server holding one build: its page asks for its main file. */
const serving = (build: string) => (url: string) =>
  Promise.resolve(
    url === SCOPE
      ? new Response(`<script src="/app/assets/main-${build}.js">`)
      : url.endsWith(`main-${build}.js`)
        ? new Response(`code of ${build}`)
        : new Response('', { status: 404 }),
  );

describe('opening the page', () => {
  const textOf = async (answer: Promise<Response>) => (await answer).text();

  test('a first visit gets the server’s page', async () => {
    expect(await textOf(worker({ fetch: serving('a') }).visit())).toContain('main-a.js');
  });

  test('a new build’s page opens only once all its files are here', async () => {
    const store = new Map<string, Map<string, string>>();
    const old = worker({ store, fetch: serving('a') });
    await old.install();
    await old.activate();

    // The new page answers; its main file hangs, then fails.
    let fail: (reason: Error) => void = () => undefined;
    const slow = (url: string) =>
      url === SCOPE
        ? serving('b')(url)
        : new Promise<Response>((_, reject) => {
            fail = reject;
          });
    const loading = worker({ store, build: 'b', fetch: slow });
    const installing = loading.install();
    const visitor = worker({ store, fetch: slow });
    expect(await textOf(visitor.visit())).toContain('main-a.js');
    expect(await textOf(visitor.file('assets/main-a.js'))).toBe('code of a');
    await vi.waitFor(() => expect(store.size).toBe(2));
    fail(new TypeError('dropped'));
    await expect(installing).rejects.toThrow('dropped');
    expect([...store.keys()]).toEqual(['bolusi-app-a']);

    // The line is back: the new build takes over, and a window showing the old one still works.
    const next = worker({ store, build: 'b', fetch: serving('b') });
    await next.install();
    await next.activate();
    expect(await textOf(next.visit())).toContain('main-b.js');
    expect(await textOf(next.file('assets/main-a.js'))).toBe('code of a');

    // The build before the last goes.
    const third = worker({ store, build: 'c', fetch: serving('c') });
    await third.install();
    await third.activate();
    expect([...store.keys()]).toEqual(['bolusi-app-b', 'bolusi-app-c']);
  });

  test('a page of yet another build is not kept with these files', async () => {
    const store = new Map<string, Map<string, string>>();
    const mixed = worker({
      store,
      build: 'b',
      fetch: (url) =>
        url === SCOPE ? serving('c')(url) : Promise.resolve(new Response('code of b')),
    });
    await expect(mixed.install()).rejects.toThrow('another build');
    expect(store.size).toBe(0);
  });
});

describe('a chat push', () => {
  const windowThatSays = (shown: boolean, focused = true, sounds = false) => ({
    focused,
    postMessage: (_message: unknown, [port]: unknown[]) =>
      (port as MessagePort).postMessage({ shown, sounds }),
  });

  test('is silent only when a page with someone signed in sounds for it itself', async () => {
    const silentWith = async (windows: Parameters<typeof worker>[0]['windows']) => {
      const { push, silent } = worker({ windows: windows ?? [] });
      const done = push(CHAT);
      await vi.advanceTimersByTimeAsync(1_000);
      await done;
      return silent;
    };
    expect(await silentWith([])).toEqual([false]);
    // Open on the sign-in page, or a page that does not answer.
    expect(await silentWith([windowThatSays(false, false)])).toEqual([false]);
    expect(await silentWith([{ focused: false, postMessage: () => undefined }])).toEqual([false]);
    expect(
      await silentWith([windowThatSays(false, false), windowThatSays(false, false, true)]),
    ).toEqual([true]);
  });

  test('says nothing while its chat is open in front', async () => {
    const { push, shown } = worker({ windows: [windowThatSays(true)] });
    await push(CHAT);
    expect(shown).toEqual([]);
  });

  test('shows when another page or program is in front, or the window does not answer', async () => {
    for (const windows of [
      [],
      [windowThatSays(false)],
      [windowThatSays(true, false)],
      [{ focused: true, postMessage: () => undefined }],
    ]) {
      const { push, shown } = worker({ windows });
      const done = push(CHAT);
      await vi.advanceTimersByTimeAsync(1_000);
      await done;
      expect(shown).toEqual(['Pesan baru']);
    }
  });

  test('any other push shows, whatever is open', async () => {
    const { push, shown } = worker({ windows: [windowThatSays(true)] });
    await push({ ...CHAT, category: 'approval' });
    expect(shown).toEqual(['Pesan baru']);
  });
});

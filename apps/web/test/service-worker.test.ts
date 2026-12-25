// @vitest-environment node
// The back office's service worker (src/app/sw.js) run with a browser's globals stood in for: which
// page a visit gets, and which pushes show.
import { readFileSync } from 'node:fs';

import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

const SOURCE = readFileSync(new URL('../src/app/sw.js', import.meta.url), 'utf8').replace(
  '__BOLUSI_FILES__',
  '[]',
);
const SCOPE = 'https://bolusi.test/app/';
const CHAT = { category: 'chat', route: 'chat', params: { conversationId: 'c1' } };

type Listener = (event: Record<string, unknown>) => void;

function worker(options: {
  readonly fetch?: () => Promise<Response>;
  readonly kept?: string;
  readonly windows?: readonly {
    focused: boolean;
    postMessage: (m: unknown, t: unknown[]) => void;
  }[];
}) {
  const listeners = new Map<string, Listener>();
  const shown: string[] = [];
  const self = {
    registration: {
      scope: SCOPE,
      showNotification: (title: string) => {
        shown.push(title);
        return Promise.resolve();
      },
    },
    clients: { matchAll: () => Promise.resolve(options.windows ?? []) },
    addEventListener: (type: string, listener: Listener) => listeners.set(type, listener),
  };
  const caches = {
    match: () =>
      Promise.resolve(options.kept === undefined ? undefined : new Response(options.kept)),
  };
  new Function('self', 'caches', 'fetch', SOURCE)(self, caches, options.fetch);
  return {
    shown,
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

describe('opening the page', () => {
  test('a server that answers gives its own page', async () => {
    const { visit } = worker({ kept: 'kept', fetch: () => Promise.resolve(new Response('new')) });
    expect(await (await visit()).text()).toBe('new');
  });

  test('a line that never answers opens the kept page after a few seconds', async () => {
    const { visit } = worker({ kept: 'kept', fetch: () => new Promise(() => undefined) });
    const page = visit();
    await vi.advanceTimersByTimeAsync(3_000);
    expect(await (await page).text()).toBe('kept');
  });

  test('no internet or a failing server opens the kept page at once', async () => {
    const offline = worker({ kept: 'kept', fetch: () => Promise.reject(new TypeError('offline')) });
    expect(await (await offline.visit()).text()).toBe('kept');
    const failing = worker({
      kept: 'kept',
      fetch: () => Promise.resolve(new Response('bad gateway', { status: 502 })),
    });
    expect(await (await failing.visit()).text()).toBe('kept');
  });
});

describe('a chat push', () => {
  const windowThatSays = (showing: boolean, focused = true) => ({
    focused,
    postMessage: (_message: unknown, [port]: unknown[]) =>
      (port as MessagePort).postMessage(showing),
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

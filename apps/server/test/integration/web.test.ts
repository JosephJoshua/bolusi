// The web app at the site root (web.ts): built assets cached for good, every other page path gets
// index.html never cached, nothing outside the build is reachable, and the API is untouched.
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { brotliCompressSync, brotliDecompressSync } from 'node:zlib';

import { describe, expect, test } from 'vitest';

import { makeTestApp } from '../helpers/app.js';

function build(): string {
  const dir = mkdtempSync(join(tmpdir(), 'bolusi-web-'));
  mkdirSync(join(dir, 'assets'));
  writeFileSync(join(dir, 'index.html'), '<!doctype html><title>Bolusi</title>');
  writeFileSync(join(dir, 'assets', 'index-abc123.js'), 'console.log(1)');
  mkdirSync(join(dir, 'app', 'assets'), { recursive: true });
  writeFileSync(join(dir, 'app', 'index.html'), '<!doctype html><title>Bolusi kantor</title>');
  writeFileSync(
    join(dir, 'app', 'assets', 'sqlite3-abc123.wasm'),
    new Uint8Array([0, 97, 115, 109]),
  );
  writeFileSync(join(dir, 'app', 'sw.js'), "self.addEventListener('push', () => {});");
  writeFileSync(join(dir, 'app', 'app.webmanifest'), '{"name":"Bolusi"}');
  writeFileSync(join(dir, 'app', 'icon-ios-180.png'), new Uint8Array([137, 80, 78, 71]));
  writeFileSync(join(dir, '..', 'secret.txt'), 'not for the web');
  return dir;
}

describe('the web app', () => {
  test('a status link gets the page, not cached and not indexed', async () => {
    const { app } = makeTestApp({ webDir: build() });

    for (const path of ['/c/K7M2Q9XA4BRS', '/C/K7M2-Q9XA-4BRS', '/']) {
      const res = await app.request(`http://srv.test${path}`);
      expect(res.status, path).toBe(200);
      expect(res.headers.get('content-type')).toBe('text/html; charset=utf-8');
      expect(res.headers.get('cache-control')).toBe('no-cache');
      expect(res.headers.get('x-robots-tag')).toBe('noindex');
      expect(await res.text()).toContain('<title>Bolusi</title>');
    }
  });

  test('none of the server’s own paths is answered with the page', async () => {
    const { app } = makeTestApp({ webDir: build() });
    const own = new Set(
      app.routes.map(({ path }) => path.split('/')[1]!).filter((part) => /^[a-z0-9]+$/.test(part)),
    );
    own.delete('app');
    expect([...own]).toContain('whatsapp');

    for (const part of own) {
      const res = await app.request(`http://srv.test/${part}/x`);
      // Its own answers may be pages too (a phone's old handoff code): only the web app's build starts so.
      expect(await res.text(), part).not.toContain('<!doctype html><title>Bolusi');
    }
  });

  test('a link code, the page’s only credential, never reaches the access log', async () => {
    const { app, accessLogs } = makeTestApp({ webDir: build() });

    for (const path of ['/c/K7M2Q9XA4BRS', '/C/K7M2-Q9XA-4BRS', '/v1/public/status/K7M2Q9XA4BRS']) {
      await app.request(`http://srv.test${path}`);
    }

    expect(accessLogs.map((log) => log.path)).toEqual([
      '/c/:code',
      '/c/:code',
      '/v1/public/status/:code',
    ]);
  });

  test('built assets are cached for good; a missing one is a 404', async () => {
    const { app } = makeTestApp({ webDir: build() });

    const js = await app.request('http://srv.test/assets/index-abc123.js');
    expect(js.status).toBe(200);
    expect(js.headers.get('content-type')).toBe('text/javascript; charset=utf-8');
    expect(js.headers.get('cache-control')).toBe('public, max-age=31536000, immutable');

    expect((await app.request('http://srv.test/assets/gone.js')).status).toBe(404);
  });

  test('a browser that takes Brotli gets the smaller copy the build made', async () => {
    const dir = build();
    const code = 'console.log(1)';
    writeFileSync(join(dir, 'assets', 'index-abc123.js.br'), brotliCompressSync(code));
    const { app } = makeTestApp({ webDir: dir });
    const get = (accepts: string) =>
      app.request('http://srv.test/assets/index-abc123.js', {
        headers: { 'accept-encoding': accepts },
      });

    const small = await get('gzip, deflate, br, zstd');
    expect(small.headers.get('content-encoding')).toBe('br');
    expect(small.headers.get('content-type')).toBe('text/javascript; charset=utf-8');
    expect(small.headers.get('vary')).toContain('Accept-Encoding');
    expect(brotliDecompressSync(await small.arrayBuffer()).toString()).toBe(code);

    const plain = await get('identity');
    expect(plain.headers.get('content-encoding')).toBeNull();
    expect(await plain.text()).toBe(code);
  });

  test('the back office gets its own page and assets under /app', async () => {
    const { app } = makeTestApp({ webDir: build() });

    for (const path of ['/app/', '/app/servisan/123']) {
      const res = await app.request(`http://srv.test${path}`);
      expect(res.status, path).toBe(200);
      expect(res.headers.get('cache-control')).toBe('no-cache');
      expect(await res.text(), path).toContain('Bolusi kantor');
    }
    // Without its last slash the page would sit outside its service worker's reach.
    const bare = await app.request('http://srv.test/app?open=x');
    expect(bare.status).toBe(302);
    expect(bare.headers.get('location')).toBe('/app/?open=x');
    // A path that only starts with the same letters is the customer's site.
    expect(await (await app.request('http://srv.test/apple')).text()).not.toContain('kantor');

    const wasm = await app.request('http://srv.test/app/assets/sqlite3-abc123.wasm');
    expect(wasm.status).toBe(200);
    expect(wasm.headers.get('content-type')).toBe('application/wasm');
    expect(wasm.headers.get('cache-control')).toBe('public, max-age=31536000, immutable');
    expect((await app.request('http://srv.test/app/assets/gone.js')).status).toBe(404);
    for (const path of [
      '/app/assets/../../../secret.txt',
      '/app/assets/%2e%2e/%2e%2e/%2e%2e/secret.txt',
    ]) {
      expect(await (await app.request(`http://srv.test${path}`)).text(), path).not.toContain(
        'not for the web',
      );
    }
  });

  test('the back office’s service worker sits beside its page as script, never cached', async () => {
    const { app } = makeTestApp({ webDir: build() });
    const worker = await app.request('http://srv.test/app/sw.js');
    expect(worker.status).toBe(200);
    expect(worker.headers.get('content-type')).toBe('text/javascript; charset=utf-8');
    expect(worker.headers.get('cache-control')).toBe('no-cache');
    expect(await worker.text()).toContain("addEventListener('push'");
    // Its icon is not in this build: a missing file, not the page.
    expect((await app.request('http://srv.test/app/icon-192.png')).status).toBe(404);
  });

  test('what a browser needs to install the back office is sent as files, not as the page', async () => {
    const { app } = makeTestApp({ webDir: build() });
    const manifest = await app.request('http://srv.test/app/app.webmanifest');
    expect(manifest.status).toBe(200);
    expect(manifest.headers.get('content-type')).toBe('application/manifest+json');
    expect(manifest.headers.get('cache-control')).toBe('no-cache');
    expect(await manifest.json()).toEqual({ name: 'Bolusi' });
    const icon = await app.request('http://srv.test/app/icon-ios-180.png');
    expect(icon.headers.get('content-type')).toBe('image/png');
  });

  test('nothing outside the build is served', async () => {
    const { app } = makeTestApp({ webDir: build() });

    for (const path of ['/assets/../../secret.txt', '/assets/%2e%2e/%2e%2e/secret.txt']) {
      const res = await app.request(`http://srv.test${path}`);
      expect(await res.text(), path).not.toContain('not for the web');
    }
  });

  test('the API keeps its own answers, and without a build there is no site', async () => {
    const { app } = makeTestApp({ webDir: build() });
    const res = await app.request('http://srv.test/v1/nope');
    expect(res.status).toBe(401);
    // The phones' update manifest is the server's, not a page of the site.
    const manifest = await app.request('http://srv.test/updates/manifest');
    expect(manifest.headers.get('content-type') ?? '').not.toContain('text/html');

    const apiOnly = makeTestApp().app;
    expect((await apiOnly.request('http://srv.test/c/K7M2Q9XA4BRS')).status).toBe(404);
  });
});

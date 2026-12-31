// The web app (apps/web) served from this server, so one deployment answers the slip's QR link,
// the page, and the API it reads. Set WEB_DIR to the app's build (apps/web/dist); unset, the server
// serves the API only.
//
// Built assets carry a content hash in their name and are cached for good; every other path gets
// index.html (the app picks its page by path, e.g. /c/<code>), never cached, so a new build reaches
// customers on their next visit. The back office is its own build under /app/: its assets are
// /app/assets/*, its service worker and notification icon sit beside its page (never cached, so a
// new worker is picked up), and every other path under /app/ gets app/index.html; /app itself goes to
// /app/, where the service worker that opens the page offline reaches. The server's own paths
// (API, handoff, updates) are never answered here.
import { readFile } from 'node:fs/promises';
import { extname, join, normalize, sep } from 'node:path';

import type { MiddlewareHandler } from 'hono';

import type { AppEnv } from './env.js';

const TYPES: Readonly<Record<string, string>> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.webmanifest': 'application/manifest+json',
  '.woff2': 'font/woff2',
  '.wasm': 'application/wasm',
};

/** The assets a build also leaves compressed, as `<name>.br`. */
const COMPRESSED: ReadonlySet<string> = new Set(['.js', '.css', '.wasm']);

/** The back office's own build, under this path. */
const APP_PREFIX = '/app';

/** Files of the back office's build that sit beside its page rather than under assets/. */
const APP_ROOT_FILES = new Set([`${APP_PREFIX}/sw.js`, `${APP_PREFIX}/icon-192.png`]);

const PAGE_HEADERS = {
  'Cache-Control': 'no-cache',
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'no-referrer',
  'X-Robots-Tag': 'noindex',
} as const;

/**
 * The server's own top-level paths (app.ts): the API, the phone handoff, the phones' updates,
 * and what WhatsApp posts.
 */
const SERVER_PATHS = ['/v1', '/h', '/updates', '/whatsapp'] as const;

function isApi(path: string): boolean {
  return SERVER_PATHS.some((prefix) => path === prefix || path.startsWith(`${prefix}/`));
}

/** The file under `root` a request path names, or null for anything that would leave it. */
function fileUnder(root: string, path: string): string | null {
  let decoded: string;
  try {
    decoded = decodeURIComponent(path);
  } catch {
    return null;
  }
  if (decoded.includes('\0')) return null;
  const file = normalize(join(root, decoded));
  return file.startsWith(root.endsWith(sep) ? root : root + sep) ? file : null;
}

async function readOrNull(file: string): Promise<Buffer | null> {
  try {
    return await readFile(file);
  } catch {
    return null;
  }
}

export function webSite(dir: string): MiddlewareHandler<AppEnv> {
  const root = normalize(dir);
  return async (c, next) => {
    const method = c.req.method;
    if ((method !== 'GET' && method !== 'HEAD') || isApi(c.req.path)) {
      await next();
      return;
    }
    const path = c.req.path;
    if (path === APP_PREFIX) {
      for (const [name, value] of Object.entries(PAGE_HEADERS)) c.header(name, value);
      return c.redirect(`${APP_PREFIX}/${new URL(c.req.url).search}`, 302);
    }
    const inApp = path.startsWith(`${APP_PREFIX}/`);
    const assets = inApp ? `${APP_PREFIX}/assets/` : '/assets/';
    const asset = path.startsWith(assets) ? fileUnder(root, path) : null;
    // The build's own smaller copy (apps/web/brotli.ts), for a browser that takes it.
    const small =
      asset !== null &&
      COMPRESSED.has(extname(asset)) &&
      /\bbr\b/.test(c.req.header('accept-encoding') ?? '')
        ? await readOrNull(`${asset}.br`)
        : null;
    const assetBytes = small ?? (asset === null ? null : await readOrNull(asset));
    if (asset !== null && assetBytes !== null) {
      if (small !== null) c.header('Content-Encoding', 'br');
      if (COMPRESSED.has(extname(asset))) c.header('Vary', 'Accept-Encoding');
      c.header('Content-Type', TYPES[extname(asset)] ?? 'application/octet-stream');
      c.header('Cache-Control', 'public, max-age=31536000, immutable');
      c.header('X-Content-Type-Options', 'nosniff');
      return c.body(new Uint8Array(assetBytes));
    }
    if (path.startsWith(assets)) {
      await next();
      return;
    }
    if (APP_ROOT_FILES.has(path)) {
      const file = fileUnder(root, path);
      const bytes = file === null ? null : await readOrNull(file);
      if (file === null || bytes === null) {
        await next();
        return;
      }
      for (const [name, value] of Object.entries(PAGE_HEADERS)) c.header(name, value);
      c.header('Content-Type', TYPES[extname(file)] ?? 'application/octet-stream');
      return c.body(new Uint8Array(bytes));
    }
    const page = await readOrNull(join(root, inApp ? 'app' : '', 'index.html'));
    if (page === null) {
      await next();
      return;
    }
    for (const [name, value] of Object.entries(PAGE_HEADERS)) c.header(name, value);
    c.header('Content-Type', TYPES['.html']);
    return c.body(new Uint8Array(page));
  };
}

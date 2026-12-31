import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig, type Plugin } from 'vite';

import { brotliAssets } from './brotli.js';
import { PHONE_ALIASES, PHONE_EXTENSIONS, phoneIcons } from './phone-screens.js';

// The back office, served at /app/: the PC app's window and core code, with the core in a worker of
// the tab. The built page runs SQLite's WebAssembly ('wasm-unsafe-eval') and shows photos and
// videos from `blob:` and `data:` URLs; it talks only to its own server.
const CONTENT_SECURITY_POLICY =
  "default-src 'self'; img-src 'self' data: blob:; media-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'none'; form-action 'none'";

function contentSecurityPolicy(): Plugin {
  return {
    name: 'bolusi-csp',
    apply: 'build',
    transformIndexHtml: () => [
      {
        tag: 'meta',
        attrs: { 'http-equiv': 'Content-Security-Policy', content: CONTENT_SECURITY_POLICY },
        injectTo: 'head-prepend',
      },
    ],
  };
}

/**
 * The service worker (src/app/sw.js), written out with this build's id and every file the build
 * made, so the browser keeps exactly these for opening the app offline.
 */
function serviceWorker(): Plugin {
  return {
    name: 'bolusi-service-worker',
    apply: 'build',
    generateBundle: {
      // After Vite's own step, which writes the page out.
      order: 'post',
      handler(_options, bundle) {
        const page = bundle['index.html'];
        if (page?.type !== 'asset') throw new Error('the build made no index.html');
        const files = Object.keys(bundle)
          .filter((name) => name !== 'index.html')
          .sort();
        const worker = readFileSync(new URL('src/app/sw.js', import.meta.url), 'utf8');
        // The page and the worker too: a build that changes only one of them is still a new one.
        const build = createHash('sha256')
          .update(files.join('\n'))
          .update(page.source)
          .update(worker)
          .digest('hex')
          .slice(0, 16);
        const source = worker
          .replace("'__BOLUSI_BUILD__'", JSON.stringify(build))
          .replace('__BOLUSI_FILES__', JSON.stringify(files));
        this.emitFile({ type: 'asset', fileName: 'sw.js', source });
      },
    },
  };
}

const version = (
  JSON.parse(readFileSync(new URL('package.json', import.meta.url), 'utf8')) as { version: string }
).version;

export default defineConfig({
  root: 'src/app',
  base: '/app/',
  plugins: [
    react(),
    tailwindcss(),
    phoneIcons(),
    contentSecurityPolicy(),
    serviceWorker(),
    brotliAssets(),
  ],
  resolve: {
    // Shared with the PC app and the phone app rather than copied.
    alias: [
      {
        find: '@desktop',
        replacement: fileURLToPath(new URL('../desktop/src', import.meta.url)),
      },
      ...PHONE_ALIASES,
    ],
    extensions: [...PHONE_EXTENSIONS],
  },
  // react-native-web's animations name React Native's global object.
  define: { __APP_VERSION__: JSON.stringify(version), global: 'globalThis' },
  // SQLite's loader finds its .wasm next to itself; pre-bundling would move it away.
  optimizeDeps: { exclude: ['@sqlite.org/sqlite-wasm'] },
  worker: { format: 'es' },
  build: {
    outDir: '../../dist/app',
    emptyOutDir: true,
    // OPFS sync access handles and top-level await: browsers from 2023 on.
    target: 'es2022',
    // Kept by the browser after the first visit, and the core runs offline from it.
    chunkSizeWarningLimit: 5000,
  },
  server: {
    port: 5185,
    strictPort: true,
    proxy: { '/v1': process.env['BOLUSI_API_URL'] ?? 'http://localhost:3000' },
  },
});

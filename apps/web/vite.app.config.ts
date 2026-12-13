import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig, type Plugin } from 'vite';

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

const version = (
  JSON.parse(readFileSync(new URL('package.json', import.meta.url), 'utf8')) as { version: string }
).version;

export default defineConfig({
  root: 'src/app',
  base: '/app/',
  plugins: [react(), tailwindcss(), contentSecurityPolicy()],
  resolve: {
    // Shared with the PC app rather than copied.
    alias: { '@desktop': fileURLToPath(new URL('../desktop/src', import.meta.url)) },
  },
  define: { __APP_VERSION__: JSON.stringify(version) },
  // SQLite's loader finds its .wasm next to itself; pre-bundling would move it away.
  optimizeDeps: { exclude: ['@sqlite.org/sqlite-wasm'] },
  worker: { format: 'es' },
  build: {
    outDir: '../../dist/app',
    emptyOutDir: true,
    // OPFS sync access handles and top-level await: browsers from 2023 on.
    target: 'es2022',
    // Kept by the browser after the first visit, and the core runs offline from it.
    chunkSizeWarningLimit: 3500,
  },
  server: {
    port: 5185,
    strictPort: true,
    proxy: { '/v1': process.env['BOLUSI_API_URL'] ?? 'http://localhost:3000' },
  },
});

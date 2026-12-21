import { fileURLToPath } from 'node:url';

import { defineConfig } from 'vitest/config';

import { loadCompiledModules } from '../../vitest.shared.js';

export default defineConfig({
  resolve: {
    alias: { '@desktop': fileURLToPath(new URL('../desktop/src', import.meta.url)) },
  },
  define: { __APP_VERSION__: JSON.stringify('0.0.0-test') },
  test: {
    name: 'web',
    environment: 'jsdom',
    server: loadCompiledModules,
    include: ['test/**/*.test.{ts,tsx}'],
  },
});

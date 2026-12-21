import { defineConfig } from 'vitest/config';

import { loadCompiledModules } from '../../vitest.shared.js';

export default defineConfig({
  test: {
    name: 'desktop',
    environment: 'jsdom',
    server: loadCompiledModules,
    globalSetup: ['@bolusi/harness/vitest-setup'],
    include: ['test/**/*.test.{ts,tsx}'],
    setupFiles: ['./test/setup.ts'],
    // Most files render the whole window over the demo store: a file's first test pays for the
    // App import and the demo seeding, which takes about 1.5 s here and four times that on a busy
    // CI shard, past vitest's 5 s default. A hang still fails, only later.
    testTimeout: 20_000,
  },
});

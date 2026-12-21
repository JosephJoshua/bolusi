import { defineConfig } from 'vitest/config';

import { activeVolumes } from './src/volumes.js';

import { loadCompiledModules } from '../../vitest.shared.js';

const CHAOS_TIMEOUT = 120_000 * activeVolumes().scale;

export default defineConfig({
  test: {
    name: 'harness',
    environment: 'node',
    server: loadCompiledModules,
    globalSetup: ['./src/vitest-setup.ts'],
    include: ['src/**/*.test.{ts,tsx}', 'test/**/*.test.{ts,tsx}', 'scenarios/**/*.test.{ts,tsx}'],
    testTimeout: CHAOS_TIMEOUT,
    hookTimeout: CHAOS_TIMEOUT,
  },
});

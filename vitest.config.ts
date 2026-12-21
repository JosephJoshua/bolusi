import { defineConfig } from 'vitest/config';

// Run every behavioral suite once, including the cross-module security probes.
export default defineConfig({
  test: {
    // Every core: nothing else runs beside a test run.
    maxWorkers: '100%',
    projects: [
      'apps/*/vitest.config.ts',
      'packages/*/vitest.config.ts',
      'tooling/*/vitest.config.ts',
    ],
  },
});

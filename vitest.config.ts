import { defineConfig } from 'vitest/config';

import DealtSequencer from './vitest.sequencer.js';

// Run every behavioral suite once, including the cross-module security probes.
export default defineConfig({
  test: {
    // Every core: nothing else runs beside a test run.
    maxWorkers: '100%',
    sequence: { sequencer: DealtSequencer },
    projects: [
      'apps/*/vitest.config.ts',
      'packages/*/vitest.config.ts',
      'tooling/*/vitest.config.ts',
    ],
  },
});

import { defineConfig } from 'vitest/config';

import DealtSequencer from './vitest.sequencer.js';
import { WORKERS } from './vitest.shared.js';

// Run every behavioral suite once, including the cross-module security probes.
export default defineConfig({
  test: {
    maxWorkers: WORKERS,
    sequence: { sequencer: DealtSequencer },
    projects: [
      'apps/*/vitest.config.ts',
      'packages/*/vitest.config.ts',
      'tooling/*/vitest.config.ts',
    ],
  },
});

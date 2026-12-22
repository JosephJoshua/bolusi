// Drives the Electron app, built fresh by `build.ts` before every run. On Linux the tests run
// side by side, each worker on a virtual screen of its own (needs Xvfb installed); elsewhere there is
// one desktop, whose focus the windows would take from each other, so they run one by one.
import { defineConfig } from '@playwright/test';

import { useOwnDisplay } from './displays.js';
import { LAYOUT_WALK_SIZES, layoutWalkTitle } from './screen-sizes.js';

const exactly = (title: string): RegExp =>
  new RegExp(`${title.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`);

useOwnDisplay();

export default defineConfig({
  testDir: import.meta.dirname,
  globalSetup: `${import.meta.dirname}/build.ts`,
  outputDir: `${import.meta.dirname}/test-results`,
  // Each test opens the app afresh, so tests of one file run side by side too, and `--shard` deals
  // tests, not files. A file whose tests build on each other says `mode: 'serial'`.
  fullyParallel: true,
  workers: process.platform === 'linux' ? 4 : 1,
  timeout: 60_000,
  reporter: [['list']],
  // Each layout walk takes minutes, so it is a project of its own that CI can place
  // (`--project`); everything else is `rest`. A plain run runs them all.
  projects: [
    ...LAYOUT_WALK_SIZES.map(([width, height]) => ({
      name: `layout-${String(width)}x${String(height)}`,
      grep: exactly(layoutWalkTitle(width, height)),
    })),
    {
      name: 'rest',
      grepInvert: LAYOUT_WALK_SIZES.map(([width, height]) =>
        exactly(layoutWalkTitle(width, height)),
      ),
    },
  ],
});

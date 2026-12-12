// Drives the Electron app, built fresh by `build.ts` before every run. On Linux it needs a
// display: run it under xvfb-run.
import { defineConfig } from '@playwright/test';

import { LAYOUT_WALK_SIZES, layoutWalkTitle } from './screen-sizes.js';

const exactly = (title: string): RegExp =>
  new RegExp(`${title.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`);

export default defineConfig({
  testDir: import.meta.dirname,
  globalSetup: `${import.meta.dirname}/build.ts`,
  outputDir: `${import.meta.dirname}/test-results`,
  fullyParallel: false,
  workers: 1,
  timeout: 60_000,
  reporter: [['list']],
  // Each layout walk takes minutes, so it is a project of its own and CI gives each one a runner
  // (`--project`); everything else is `rest`, split by `--shard`. A plain run runs them all.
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

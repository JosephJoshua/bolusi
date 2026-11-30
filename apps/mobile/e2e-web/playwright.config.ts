/**
 * Playwright config for the react-native-web visual harness (task 116).
 *
 * Serves the exported web bundle (`dist/`, produced by `expo export --platform web`) with the
 * tiny dependency-free static server, then drives it headless in Chromium. This is the browser
 * APPROXIMATION lane — it never replaces the device gates (27a/27b) or native E2E (117).
 *
 * The server's command runs `build:web` (`tsc -b`, then `expo export`) first, so every run checks
 * the current source, however it is started. Playwright starts the server before any global setup.
 */
import path from 'node:path';

import { defineConfig } from '@playwright/test';

const MOBILE_ROOT = path.resolve(__dirname, '..');
const PORT = Number(process.env['VISUAL_PORT'] ?? 4599);
const BASE_URL = `http://localhost:${PORT}`;

export default defineConfig<{ fontScale: number }>({
  testDir: __dirname,
  outputDir: path.join(__dirname, 'test-results'),
  // A phone-shaped viewport at the 360 dp floor the screens target (design-system §0). Each page runs
  // its own demo with its own fixed clock, so files run side by side; tests in a file stay in order.
  fullyParallel: false,
  workers: 4,
  timeout: 30_000,
  reporter: [['list']],
  projects: [
    { name: 'phone', use: { fontScale: 1 } },
    // The same screens with the system font at 1.3x, the largest the design guide supports.
    { name: 'large-font', use: { fontScale: 1.3 } },
  ],
  use: {
    baseURL: BASE_URL,
    ...(process.env['PLAYWRIGHT_CHROMIUM_PATH'] === undefined
      ? {}
      : { launchOptions: { executablePath: process.env['PLAYWRIGHT_CHROMIUM_PATH'] } }),
    browserName: 'chromium',
    headless: true,
    viewport: { width: 360, height: 780 },
    deviceScaleFactor: 2,
  },
  webServer: {
    command: `pnpm run build:web && node ${path.join(__dirname, 'static-server.mjs')} ${path.join(MOBILE_ROOT, 'dist')}`,
    cwd: MOBILE_ROOT,
    url: BASE_URL,
    // Always start a FRESH server bound to `dist`. `reuseExistingServer: true` is a footgun here:
    // a leftover static-server from an earlier run (a spike bundle, a stale dist) silently answers on
    // the port and the whole suite validates the WRONG bytes — a real green with fictional provenance
    // (CLAUDE.md §2.1). `false` makes a port collision fail loud instead.
    reuseExistingServer: false,
    // A cold `tsc -b` of the workspace plus the export.
    timeout: 300_000,
    env: { PORT: String(PORT) },
  },
});

// The back office in a real Chromium against a real server: the harness's lane server, and the
// built app served by `vite preview` with its API calls passed to that server. Build first
// (`pnpm --filter @bolusi/web build`).
import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: import.meta.dirname,
  outputDir: `${import.meta.dirname}/test-results`,
  fullyParallel: false,
  workers: 1,
  timeout: 90_000,
  reporter: [['list']],
  use: {
    // The full Chromium in its new headless mode, not the headless shell: the shell has no
    // notifications (Notification.permission stays denied), which the web app's alerts need.
    channel: 'chromium',
    viewport: { width: 1366, height: 768 },
    launchOptions: {
      // A webcam that is always there and always allowed: Chromium's test pattern.
      args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'],
      // A machine with its own Chromium (a cloud box) names it here instead of installing one.
      ...(process.env['BOLUSI_CHROMIUM'] === undefined
        ? {}
        : { executablePath: process.env['BOLUSI_CHROMIUM'] }),
    },
  },
});

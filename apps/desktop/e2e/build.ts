// Before every run: a display for each worker on Linux, and a fresh build, so no run ever drives a
// stale app: the workspace packages (`tsc -b`), then the app itself. Both skip what is already
// current, so a rerun costs a few seconds.
import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import { createRequire } from 'node:module';
import { join } from 'node:path';

import type { FullConfig } from '@playwright/test';

import { setDisplays } from './displays.js';

export default async function setup(config: FullConfig): Promise<() => void> {
  const screens = process.platform === 'linux' ? await startScreens(config.workers) : [];
  // The installed app in the Windows job is built and installed before the run.
  if (process.env['BOLUSI_E2E_EXECUTABLE'] === undefined) build();
  return () => {
    for (const screen of screens) screen.kill();
  };
}

function build(): void {
  const app = join(import.meta.dirname, '..');
  const run = (args: string[]) =>
    execFileSync('pnpm', args, { cwd: app, stdio: 'inherit', shell: process.platform === 'win32' });
  run(['exec', 'tsc', '-b', '../..']);
  run(['run', 'build']);
  // Electron downloads itself at its first launch: here, before two workers launch it at once.
  execFileSync(process.execPath, [createRequire(import.meta.url).resolve('electron/install.js')], {
    stdio: 'inherit',
  });
}

/** One virtual screen a worker, each on a display number the server found free. */
async function startScreens(count: number): Promise<ChildProcess[]> {
  const started = await Promise.all(
    Array.from({ length: count }, async () => {
      const screen = spawn(
        'Xvfb',
        ['-displayfd', '1', '-screen', '0', '1920x1200x24', '-nolisten', 'tcp'],
        { stdio: ['ignore', 'pipe', 'ignore'] },
      );
      // Its first output is the number, once it takes connections; without Xvfb this rejects.
      const [number] = (await once(screen.stdout, 'data')) as [Buffer];
      return { screen, display: `:${number.toString().trim()}` };
    }),
  );
  setDisplays(started.map((one) => one.display));
  return started.map((one) => one.screen);
}

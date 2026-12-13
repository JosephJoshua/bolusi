// A real server (the harness lane) and the built web app in front of it, for one spec file.
import { spawn, type ChildProcess } from 'node:child_process';
import { join } from 'node:path';
import { createInterface } from 'node:readline';

import { preview, type PreviewServer } from 'vite';

const ROOT = join(import.meta.dirname, '../../..');

export interface Lane {
  readonly url: string;
  readonly credentials: {
    readonly ownerLogin: string;
    readonly oneTimePassword: string;
    readonly pin: string;
  };
  /** With `--manager`: a Manajer at the store with a web sign-in and the same PIN. */
  readonly manager?: { readonly name: string; readonly login: string; readonly password: string };
}

export interface RunningLane {
  readonly lane: Lane;
  /** The back office's address, `/app/` on the preview server. */
  readonly appUrl: string;
  close(): Promise<void>;
}

export async function startLane(args: readonly string[] = []): Promise<RunningLane> {
  const server: ChildProcess = spawn(
    process.execPath,
    ['scripts/harness-serve-lane.mjs', '--port', '0', ...args],
    { cwd: ROOT, stdio: ['ignore', 'pipe', 'inherit'] },
  );
  const lane = await new Promise<Lane>((resolve, reject) => {
    const lines = createInterface({ input: server.stdout! });
    lines.on('line', (line) => {
      const marker = 'BOLUSI_LANE_READY: ';
      if (line.startsWith(marker)) resolve(JSON.parse(line.slice(marker.length)) as Lane);
    });
    server.once('exit', (code) => reject(new Error(`the test server exited (${String(code)})`)));
  });
  const site: PreviewServer = await preview({
    configFile: join(import.meta.dirname, '../vite.app.config.ts'),
    preview: { port: 0, strictPort: false, proxy: { '/v1': lane.url } },
  });
  return {
    lane,
    appUrl: `${site.resolvedUrls!.local[0]!.replace(/\/$/, '')}/app/`,
    async close() {
      await site.close();
      server.kill('SIGTERM');
    },
  };
}

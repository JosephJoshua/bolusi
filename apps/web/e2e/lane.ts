// A real server (the harness lane) and the built web app in front of it, for one spec file.
import { spawn, type ChildProcess } from 'node:child_process';
import { join } from 'node:path';
import { createInterface } from 'node:readline';

import { expect, type Page } from '@playwright/test';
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

/** Saves a screenshot under `BOLUSI_SHOTS` when it is set, after the page has settled. */
export async function shot(target: Page, name: string): Promise<void> {
  const dir = process.env.BOLUSI_SHOTS;
  if (!dir) return;
  await target.waitForTimeout(800);
  await target.screenshot({ path: `${dir}/${name}.png` });
}

/** Latihan is offered once to each person who signs in; from here on whoever is asked works on. */
export async function putOffPractice(target: Page): Promise<void> {
  await target.addLocatorHandler(target.getByTestId('repair.desk.practice.offer'), async () => {
    // A menu opened in the same moment lies over the offer and takes its clicks.
    if (await target.getByRole('menu').isVisible()) await target.keyboard.press('Escape');
    await target.getByTestId('repair.desk.practice.offer.later').click();
  });
}

/** Signs in to the back office with an account name and password, up to the next step. */
export async function signIn(
  target: Page,
  appUrl: string,
  login: string,
  password: string,
): Promise<void> {
  await putOffPractice(target);
  await target.goto(appUrl);
  await expect(target.getByRole('heading', { name: 'Masuk ke Bolusi' })).toBeVisible({
    timeout: 30_000,
  });
  await target.getByLabel('Nama akun').fill(login);
  await target.getByTestId('enrol.password').fill(password);
  await target.getByRole('button', { name: 'Masuk' }).click();
}

/** Picks the person and types their PIN, until the app's menu shows. */
export async function unlock(target: Page, who: RegExp, pin: string): Promise<void> {
  await target.getByRole('button', { name: who }).first().click();
  await target.keyboard.type(pin);
  await expect(target.getByRole('navigation').first()).toBeVisible({ timeout: 30_000 });
}

/** The owner registers this browser and opens it with their PIN. */
export async function ownerBrowser(target: Page, running: RunningLane): Promise<void> {
  const { credentials } = running.lane;
  await signIn(target, running.appUrl, credentials.ownerLogin, credentials.oneTimePassword);
  await target.getByRole('button', { name: /Daftarkan ke/ }).click();
  await target.getByRole('button', { name: 'Lanjut' }).click();
  await unlock(target, /Pemilik/, credentials.pin);
}

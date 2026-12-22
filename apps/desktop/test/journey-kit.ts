// What the journey tests share: a real server on a socket, and devices that each run the real
// offline core in their own worker (journey-device.ts), driven through the app's own window-to-core
// protocol. A test opens devices, signs people in, runs module commands as the screens do, cuts the
// network and waits for sync to settle.
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Worker } from 'node:worker_threads';

import {
  provisionLaneOwner,
  startHarnessServer,
  systemSignerKeyStore,
  type LaneCredentials,
  type RunningHarnessServer,
} from '@bolusi/harness';
import type { MediaRef, VideoRef } from '@bolusi/schemas';
import { expect } from 'vitest';

import type { CoreState } from '../src/core/api.js';
import { connect, type Client } from '../src/main/rpc.js';
import type { Drop, JourneyDeviceData } from './journey-device.js';

/** A 4×4 JPEG: the core stores and uploads what the window already compressed. */
const JPEG = Buffer.from(
  '/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/2wBDAQkJCQwLDBgNDRgyIRwhMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjL/wAARCAAEAAQDASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwCKiiiuM+LP/9k=',
  'base64',
);

/** The EBML header a WebM clip starts with, and a little after it: what the webcam recorder gives. */
export const WEBM = new Uint8Array([
  0x1a,
  0x45,
  0xdf,
  0xa3,
  ...Array.from({ length: 2048 }, (_, i) => i % 251),
]);

/** The owner's approval PIN, which only the server checks: it proves their decisions on the PC. */
export const OWNER_APPROVAL = '864209';

export interface Device {
  readonly name: string;
  readonly dataDir: string;
  readonly worker: Worker;
  readonly client: Client;
  state(): Promise<CoreState>;
  call<T = unknown>(method: string, ...args: readonly unknown[]): Promise<T>;
  setOnline(online: boolean): Promise<void>;
  /** Cut off the next request whose path matches. */
  dropNext(match: RegExp, how: Drop): Promise<void>;
  dropped(): Promise<string[]>;
}

export type Row = Record<string, unknown>;

export async function until<T>(
  read: () => T | Promise<T>,
  ok: (value: T) => boolean,
  what: string,
  timeoutMs = 30_000,
): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  let last: T | undefined;
  while (Date.now() < deadline) {
    last = await read();
    if (ok(last)) return last;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error(`timed out waiting for ${what}; last: ${JSON.stringify(last)}`);
}

/** The server and every device a journey started; `start` in `beforeAll`, `close` in `afterAll`. */
export class JourneyRig {
  #running: RunningHarnessServer | undefined;
  #lane: LaneCredentials | undefined;
  readonly devices: Device[] = [];

  constructor(
    private readonly options: {
      /** Per-device request caps for a journey that syncs far faster than a real shop. */
      readonly deviceRateLimits?: NonNullable<
        Parameters<typeof startHarnessServer>[0]
      >['deviceRateLimits'];
      /** QRIS through a stand-in Xendit in test mode, for this journey's business. */
      readonly qris?: boolean;
    } = {},
  ) {}

  get running(): RunningHarnessServer {
    return this.#running!;
  }

  get lane(): LaneCredentials {
    return this.#lane!;
  }

  async start(): Promise<void> {
    // With the tenant's system key, as production runs: the server writes its own records after a
    // push (an arrival priced at harga kirim, a delivery at its bill's price).
    const systemSecrets = new Map<string, Uint8Array>();
    const qrisTenants = new Set<string>();
    this.#running = await startHarnessServer({
      productionAuth: true,
      wallClock: true,
      port: 0,
      systemKeyStore: systemSignerKeyStore(systemSecrets),
      ...(this.options.deviceRateLimits === undefined
        ? {}
        : { deviceRateLimits: this.options.deviceRateLimits }),
      ...(this.options.qris === true ? { qrisTestTenants: qrisTenants } : {}),
    });
    this.#lane = await provisionLaneOwner(this.#running.server, (tenantId, seed) =>
      systemSecrets.set(tenantId, seed),
    );
    qrisTenants.add(this.#lane.tenantId);
  }

  async close(): Promise<void> {
    for (const device of this.devices) {
      await device.call('test.stop').catch(() => undefined);
      device.client.close();
      await device.worker.terminate();
    }
    for (const dir of new Set(this.devices.map((device) => device.dataDir))) {
      rmSync(dir, { recursive: true, force: true });
    }
    await this.#running?.close();
  }

  /** Start a device's core in its own worker over `dataDir` (new, or left by an earlier run). */
  async startDevice(name: string, dataDir: string, offline = false): Promise<Device> {
    // The worker loads the device's TypeScript through tsx, as the test runner does for this file.
    const entry = JSON.stringify(new URL('./journey-device.ts', import.meta.url).href);
    const worker = new Worker(
      `import('tsx/esm/api').then(({ register }) => { register(); return import(${entry}); })`,
      {
        eval: true,
        workerData: {
          dataDir,
          apiBaseUrl: this.running.url,
          offline,
        } satisfies JourneyDeviceData,
      },
    );
    const client = connect({
      send: (message) => worker.postMessage(message),
      listen(onMessage) {
        worker.on('message', onMessage);
        return () => worker.off('message', onMessage);
      },
    });
    // A device that dies fails the test at once instead of leaving its calls hanging.
    let stopped: unknown = null;
    worker.once('error', (error) => {
      console.error(`${name} stopped:`, error);
      stopped = error;
      client.close();
    });
    const call = <T>(method: string, ...args: readonly unknown[]) =>
      stopped === null
        ? client.call<T>(method, ...args)
        : Promise.reject(new Error(`${name} stopped: ${String(stopped)}`));
    const device: Device = {
      name,
      dataDir,
      worker,
      client,
      call,
      state: () => call<CoreState>('test.state'),
      setOnline: (online) => call('test.setOnline', online),
      dropNext: (match, how) => call('test.dropNext', match, how),
      dropped: () => call<string[]>('test.dropped'),
    };
    this.devices.push(device);
    await call('test.start');
    return device;
  }

  /** A new device, registered by the owner to the lane's store or to another of theirs. */
  async openDevice(name: string, storeId: string = this.lane.storeId): Promise<Device> {
    const device = await this.startDevice(name, mkdtempSync(join(tmpdir(), 'bolusi-journey-')));
    await device.call('enrollment.login', {
      loginIdentifier: this.lane.ownerLogin,
      password: this.lane.oneTimePassword,
    });
    await device.call('enrollment.enroll', { storeId, deviceName: name });
    await device.call('enrollment.finish');
    await waitForPeople(device);
    return device;
  }

  /**
   * The power goes: the device stops with no chance to finish anything, then starts again, still
   * without a connection.
   */
  async powerCut(device: Device): Promise<Device> {
    device.client.close();
    await device.worker.terminate();
    this.devices.splice(this.devices.indexOf(device), 1);
    const restarted = await this.startDevice(device.name, device.dataDir, true);
    await waitForPeople(restarted);
    return restarted;
  }
}

export async function waitForPeople(device: Device): Promise<void> {
  await until(
    async () => (await device.state()).session?.users ?? null,
    (users) => users !== null && users.length > 0,
    `${device.name} to list people`,
  );
}

export async function signIn(device: Device, userId: string, pin: string): Promise<void> {
  // A PIN set on another device a moment ago may still be on its way to the server.
  const outcome = await until(
    async () => {
      const answer = await device.call<{ kind: string }>('session.submitPin', userId, pin);
      if (answer.kind === 'needs_first_pin') await settle(device);
      return answer;
    },
    (answer) => answer.kind !== 'needs_first_pin',
    `the PIN of ${userId} to reach ${device.name}`,
  );
  expect(outcome).toMatchObject({ kind: 'opened' });
  await until(
    async () => (await device.state()).session,
    (s) => s?.active?.userId === userId && s.permissions.length > 0,
    `${device.name} to sign ${userId} in`,
  );
}

export async function switchTo(device: Device, userId: string, pin: string): Promise<void> {
  await device.call('session.lock');
  await signIn(device, userId, pin);
}

/**
 * Sync now and wait until nothing is left to send (changes and photos) and a cycle that ended after
 * the request has pushed and pulled: an idle loop read right after the request may not have started.
 */
export async function settle(device: Device): Promise<void> {
  const before = (await device.state()).sync?.state.lastSuccessfulSyncAt ?? null;
  await device.call('test.requestSync');
  await until(
    async () => (await device.state()).sync,
    (sync) =>
      sync !== null &&
      sync.state.lastSuccessfulSyncAt !== null &&
      sync.state.lastSuccessfulSyncAt !== before &&
      sync.pendingOperationCount === 0 &&
      sync.pendingMediaCount === 0 &&
      sync.loopState === 'idle' &&
      !sync.manualSyncBusy,
    `${device.name} to finish syncing`,
    60_000,
  );
}

async function activeUser(device: Device): Promise<string> {
  const userId = (await device.state()).session?.active?.userId;
  if (userId === undefined) throw new Error(`nobody is signed in on ${device.name}`);
  return userId;
}

/** Run a module's command on a device as the person signed in there, as its screen does. */
export function act(device: Device, module: string) {
  return async (name: string, input: unknown): Promise<Row> =>
    named(
      `${module}.${name} on ${device.name}`,
      device.call<Row>(`${module}.run`, await activeUser(device), name, input),
    );
}

/** A failed call says which command on which device, so a journey's break reads at once. */
async function named<T>(what: string, call: Promise<T>): Promise<T> {
  try {
    return await call;
  } catch (error) {
    if (error instanceof Error) error.message = `${what}: ${error.message}`;
    throw error;
  }
}

/**
 * Read a module's query on a device as the person signed in there. When the device comes to hold
 * less (the store's first staff person was just added), the person's extra takes a moment to come
 * down: the read runs again until it is here, as a screen's does.
 */
export async function read(
  device: Device,
  module: string,
  name: string,
  input: unknown,
): Promise<Row[]> {
  const deadline = Date.now() + 30_000;
  for (;;) {
    try {
      const { rows } = await named(
        `${module}.${name} on ${device.name}`,
        device.call<{ rows: Row[] }>(`${module}.query`, await activeUser(device), name, input),
      );
      return rows;
    } catch (error) {
      if ((error as { code?: unknown }).code !== 'NOT_ON_DEVICE' || Date.now() > deadline) {
        throw error;
      }
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
  }
}

/** A photo as the window gives it; `salt` makes it another picture (a receipt is used once). */
export async function photo(device: Device, salt?: number): Promise<MediaRef> {
  const bytes =
    salt === undefined
      ? new Uint8Array(JPEG)
      : new Uint8Array([...JPEG, ...new TextEncoder().encode(String(salt))]);
  const outcome = await device.call<{ kind: string; mediaRef: MediaRef }>(
    'media.importImage',
    await activeUser(device),
    { bytes, mime: 'image/jpeg' },
  );
  expect(outcome.kind).toBe('captured');
  return outcome.mediaRef;
}

export async function video(device: Device): Promise<VideoRef> {
  const outcome = await device.call<{ kind: string; videoRef: VideoRef }>(
    'media.importVideo',
    await activeUser(device),
    { bytes: new Uint8Array(WEBM), mime: 'video/webm' },
  );
  expect(outcome.kind).toBe('captured');
  return outcome.videoRef;
}

export async function signature(device: Device): Promise<MediaRef> {
  const stroke = [
    { x: 20, y: 80 },
    { x: 120, y: 30 },
    { x: 220, y: 90 },
  ];
  const outcome = await device.call<{ kind: string; mediaRef: MediaRef }>(
    'media.captureSignature',
    await activeUser(device),
    [stroke],
    { width: 300, height: 120 },
  );
  expect(outcome.kind).toBe('captured');
  return outcome.mediaRef;
}

/** Open a decision session for the person signed in on `device`, as the approval prompt does. */
export async function approve(device: Device): Promise<string> {
  const opened = await device.call<string>(
    'session.openDecision',
    await activeUser(device),
    OWNER_APPROVAL,
  );
  // What an owner reads beyond the device (supplier bills) comes down after their PIN opens, in one
  // pull, and their screens wait for it before anything can be done with it. A command run before
  // it is here is refused as not on this device, so a journey waits as the screens do. The
  // approval is checked online, so the pull can always finish.
  const permissions = (await device.state()).session?.permissions ?? [];
  if (opened === 'opened' && permissions.includes(OWNER_EXTRA_READ)) {
    await until(
      () =>
        read(device, 'purchasing', 'listBills', {}).then(
          () => true,
          () => false,
        ),
      (here) => here,
      `${device.name} to hold what the owner reads beyond it`,
    );
  }
  return opened;
}

/** A read only an owner's own pull brings to a shop device (least-privilege sync). */
const OWNER_EXTRA_READ = 'purchasing.bills';

/** Nothing this device sent was refused or set aside by the server. */
export async function expectNothingRefused(device: Device): Promise<void> {
  const sync = (await device.state()).sync!;
  expect({ device: device.name, rejected: sync.rejected, quarantined: sync.quarantined }).toEqual({
    device: device.name,
    rejected: [],
    quarantined: [],
  });
}

/** A fresh UUIDv7, as a device mints its record ids. */
export function uuidv7(): string {
  const hex = Date.now().toString(16).padStart(12, '0');
  const rand = [...crypto.getRandomValues(new Uint8Array(10))]
    .map((byte) => byte.toString(16).padStart(2, '0'))
    .join('');
  const variant = ((parseInt(rand.slice(3, 4), 16) & 0x3) | 0x8).toString(16);
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-7${rand.slice(0, 3)}-${variant}${rand.slice(4, 7)}-${rand.slice(7, 19)}`;
}

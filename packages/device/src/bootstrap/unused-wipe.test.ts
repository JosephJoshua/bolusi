// A personal browser nobody signed in on for too long erases itself at its next start.
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { DEVICE_ID_META_KEY, readMeta, writeMeta } from '@bolusi/core';
import { nodeColumnAead, noblePort } from '@bolusi/test-support';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';

import { openBetterSqlite3Driver } from '../../test/better-sqlite3-driver.js';
import { memorySecretItem, SecretDbKeyStore, type SecretsPort } from '../ports/secret-keystores.js';
import { bootstrap, type Bootstrapped } from './bootstrap.js';
import { bootErasingUnused, LAST_SIGN_IN_META_KEY, recordSignIn } from './unused-wipe.js';

const DAY = 24 * 60 * 60 * 1000;
let now = 1_765_000_000_000;
const clock = { now: () => now };

let dir: string;
let dbPath: string;
let dbKeys: SecretDbKeyStore;
let open: Bootstrapped[];
let erased: number;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'bolusi-unused-'));
  dbPath = join(dir, 'bolusi.db');
  const map = new Map<string, string>();
  const secrets: SecretsPort = {
    get: (name) => Promise.resolve(map.get(name) ?? null),
    set: (name, value) => Promise.resolve(void map.set(name, value)),
    delete: (name) => Promise.resolve(void map.delete(name)),
  };
  dbKeys = new SecretDbKeyStore(secrets, noblePort);
  open = [];
  erased = 0;
});

afterEach(async () => {
  for (const app of open) await app.close().catch(() => undefined);
  rmSync(dir, { recursive: true, force: true });
});

async function boot(): Promise<Bootstrapped> {
  const app = await bootstrap({
    driverFactory: openBetterSqlite3Driver,
    keyStore: dbKeys,
    aead: nodeColumnAead,
    crypto: noblePort,
    clock,
    heldDecisions: memorySecretItem(),
    databaseLocation: dbPath,
  });
  open.push(app);
  return app;
}

async function erase(): Promise<void> {
  erased += 1;
  for (const suffix of ['', '-wal', '-shm']) rmSync(`${dbPath}${suffix}`, { force: true });
  await dbKeys.wipe();
}

const start = () => bootErasingUnused({ boot, eraseDevice: erase, clock, forgetAfterMs: 30 * DAY });

async function registered(): Promise<Bootstrapped> {
  const app = await boot();
  await writeMeta(app.db.db as never, DEVICE_ID_META_KEY, '019a0000-0000-7000-8000-000000000001');
  return app;
}

describe('bootErasingUnused', () => {
  test('a device used within the time keeps its data', async () => {
    const app = await registered();
    await recordSignIn(app, clock);
    await app.close();
    now += 30 * DAY;

    const again = await start();
    expect(again.deviceId).not.toBeNull();
    expect(erased).toBe(0);
  });

  test('a device unused for longer is erased and starts unregistered', async () => {
    const app = await registered();
    await recordSignIn(app, clock);
    await app.close();
    now += 30 * DAY + 1;

    const fresh = await start();
    expect(erased).toBe(1);
    expect(fresh.deviceId).toBeNull();
  });

  test('a device from before the stamp is counted from its first start', async () => {
    const app = await registered();
    await app.close();

    const first = await start();
    expect(erased).toBe(0);
    expect(await readMeta(first.db.db as never, LAST_SIGN_IN_META_KEY)).toBe(String(now));
    await first.close();

    now += 31 * DAY;
    expect((await start()).deviceId).toBeNull();
    expect(erased).toBe(1);
  });

  test('an unregistered device has nothing to erase', async () => {
    await (await boot()).close();
    now += 365 * DAY;
    expect((await start()).deviceId).toBeNull();
    expect(erased).toBe(0);
  });
});

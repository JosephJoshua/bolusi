// A blocked device erases itself at its next start, but only once the server confirms the block.
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
  DEVICE_ID_META_KEY,
  DEVICE_REVOKED_REASON,
  insertOpLogRow,
  markRejectionsHandled,
  markSyncResult,
  readSyncState,
  STORE_ID_META_KEY,
  StaffAdminError,
  writeMeta,
  writeSyncState,
} from '@bolusi/core';
import { sql } from 'kysely';
import { ChainBuilder, makeWorld, nodeColumnAead, noblePort, opRowOf } from '@bolusi/test-support';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import { openBetterSqlite3Driver } from '../../test/better-sqlite3-driver.js';
import { SecretDbKeyStore, type SecretsPort } from '../ports/secret-keystores.js';
import {
  bootErasingBlocked,
  createBlockProbe,
  isBlockedSyncState,
  type BlockCheck,
} from './blocked-wipe.js';
import { bootstrap, type Bootstrapped } from './bootstrap.js';
import { leaveStore, wasLeavingStore } from './leave-store.js';
import { resolveShellInputs } from './shell-inputs.js';
import { memorySecretItem } from '../ports/secret-keystores.js';

const clock = { now: () => 1_765_000_000_000 };

function memorySecrets(): SecretsPort & { readonly map: Map<string, string> } {
  const map = new Map<string, string>();
  return {
    map,
    get: (name) => Promise.resolve(map.get(name) ?? null),
    set: (name, value) => {
      map.set(name, value);
      return Promise.resolve();
    },
    delete: (name) => {
      map.delete(name);
      return Promise.resolve();
    },
  };
}

let dir: string;
let dbPath: string;
let secrets: ReturnType<typeof memorySecrets>;
let dbKeys: SecretDbKeyStore;
let open: Bootstrapped[];

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'bolusi-blocked-'));
  dbPath = join(dir, 'bolusi.db');
  secrets = memorySecrets();
  dbKeys = new SecretDbKeyStore(secrets, noblePort);
  open = [];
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

/** A registered device whose sync loop recorded DEVICE_REVOKED, then closed. */
async function blockedDevice(): Promise<void> {
  const app = await boot();
  await writeMeta(app.db.db as never, DEVICE_ID_META_KEY, '019a0000-0000-7000-8000-000000000001');
  await writeSyncState(app.db.db as never, {
    syncDisabled: true,
    syncDisabledReason: DEVICE_REVOKED_REASON,
    lastSyncError: 'DEVICE_REVOKED',
  });
  secrets.map.set('bolusi.device_token', 'bdt_test');
  await app.close();
}

function eraser(steps: string[]) {
  return async () => {
    steps.push('media');
    secrets.map.delete('bolusi.device_token');
    steps.push('keys');
    for (const suffix of ['', '-wal', '-shm']) rmSync(`${dbPath}${suffix}`, { force: true });
    await dbKeys.wipe();
    steps.push('database');
  };
}

describe('bootErasingBlocked', () => {
  test('an unblocked device boots untouched and the server is not asked', async () => {
    const probe = vi.fn(async (): Promise<BlockCheck> => 'blocked');
    const erase = vi.fn(async () => undefined);
    const app = await bootErasingBlocked({ boot, probe, eraseDevice: erase, clock });
    expect(app.wipedAfterBlock).toBe(false);
    expect(probe).not.toHaveBeenCalled();
    expect(erase).not.toHaveBeenCalled();
  });

  test('a confirmed block erases the device and setup says why, also after a restart', async () => {
    await blockedDevice();
    const steps: string[] = [];
    const app = await bootErasingBlocked({
      boot,
      probe: async () => 'blocked',
      eraseDevice: eraser(steps),
      clock,
    });

    expect(steps).toEqual(['media', 'keys', 'database']);
    expect(app.deviceId).toBeNull();
    expect(app.wipedAfterBlock).toBe(true);
    expect(isBlockedSyncState(app.syncState)).toBe(false);
    expect(resolveShellInputs(app, null, clock.now()).device).toBe('revoked');
    expect(secrets.map.has('bolusi.device_token')).toBe(false);

    await app.close();
    const again = await boot();
    expect(again.wipedAfterBlock).toBe(true);
    expect(resolveShellInputs(again, null, clock.now()).device).toBe('revoked');
  });

  describe('taken to another store', () => {
    /** A registered device in use, with one record of a sale `status` says how it stands. */
    async function working(status: 'local' | 'synced') {
      const app = await boot();
      const db = app.db.db as never;
      await writeMeta(db, DEVICE_ID_META_KEY, '019a0000-0000-7000-8000-000000000001');
      await writeMeta(db, STORE_ID_META_KEY, 's-1');
      const builder = new ChainBuilder(makeWorld(7, noblePort), noblePort);
      builder.genesis();
      const record = () =>
        builder.append({
          type: 'repair.ticket_cancelled',
          entityType: 'repair_ticket',
          entityId: '019a0000-0000-7000-8000-000000000002',
          payload: { reason: 'x', fee: 0 },
        });
      const add = async () => {
        const op = record();
        await insertOpLogRow(db, opRowOf(op), {
          syncStatus: status,
          syncedAt: null,
          arrivalSeq: null,
        });
        return op;
      };
      const first = await add();
      const syncNow = vi.fn(() => Promise.resolve<string | null>(null));
      const restart = vi.fn();
      const locked = async () => isBlockedSyncState(await readSyncState(db));
      const device = { db: app.db, syncNow, restart };
      return { app, db, add, device, first, locked, restart, syncNow };
    }
    const leaves = () => vi.fn(() => Promise.resolve());
    const SENT = { unsent: 0, refused: 0 };

    test('it restarts, erases itself and opens setup as a new one', async () => {
      const { app, device, restart } = await working('synced');
      const leave = leaves();
      expect(await leaveStore(device, leave)).toEqual(SENT);
      expect(leave).toHaveBeenCalledOnce();
      expect(restart).toHaveBeenCalledOnce();
      await app.close();
      const fresh = await bootErasingBlocked({
        boot,
        probe: async () => 'blocked',
        eraseDevice: eraser([]),
        clock,
      });
      expect(fresh.deviceId).toBeNull();
      expect(resolveShellInputs(fresh, null, clock.now()).device).toBe('unenrolled');
    });

    test('what only it holds keeps it here, and work goes on', async () => {
      const { db, add, device, first, locked, restart, syncNow } = await working('local');
      const leave = leaves();
      expect(await leaveStore(device, leave)).toEqual({ unsent: 1, refused: 0 });
      await markSyncResult(db, {
        id: first.id,
        currentStatus: 'local',
        event: { kind: 'rejected', rejectionCode: 'RULE_VIOLATED', rejectionReason: 'x' },
      });
      expect(await leaveStore(device, leave)).toEqual({ unsent: 0, refused: 1 });
      await markRejectionsHandled(db, { makers: [first.userId], opIds: [first.id], at: 1 });

      await sql`INSERT INTO media_items (id, tenant_id, store_id, captured_by_user_id,
        device_id, type, mime_type, byte_size, sha256, captured_at, upload_status,
        attached_to_operation_id)
        VALUES ('m-1', 't', 's-1', 'u', 'd', 'image', 'image/jpeg', 10, ${'0'.repeat(64)}, 1, 'pending', 'op-1')`.execute(
        db,
      );
      expect(await leaveStore(device, leave)).toEqual({ unsent: 1, refused: 0 });
      await sql`UPDATE media_items SET upload_status = 'uploaded'`.execute(db);

      const outbox = [
        {
          change: {
            type: 'direct.open',
            changeId: '019a0000-0000-7000-8000-000000000003',
            peerId: '019a0000-0000-7000-8000-000000000004',
          },
          refused: null,
        },
      ];
      await sql`INSERT INTO chat_cache (user_id, body, updated_at)
        VALUES ('u', ${JSON.stringify({ cursor: 0, outbox })}, 1)`.execute(db);
      expect(await leaveStore(device, leave)).toEqual({ unsent: 1, refused: 0 });
      await sql`DELETE FROM chat_cache`.execute(db);

      syncNow.mockResolvedValue('NETWORK');
      await expect(leaveStore(device, leave)).rejects.toThrow(StaffAdminError);
      await add();
      expect(leave).not.toHaveBeenCalled();
      expect(restart).not.toHaveBeenCalled();
      expect(await locked()).toBe(false);
    });

    test('nothing new is recorded once it is leaving', async () => {
      const { db, device } = await working('synced');
      const local = async () => {
        const builder = new ChainBuilder(makeWorld(8, noblePort), noblePort);
        await insertOpLogRow(db, opRowOf(builder.genesis()), {
          syncStatus: 'local',
          syncedAt: null,
          arrivalSeq: null,
        });
      };
      const leave = vi.fn(async () => {
        await expect(local()).rejects.toThrow(/leaving its store/);
      });
      await leaveStore(device, leave);
      expect(leave).toHaveBeenCalledOnce();
    });

    test('a refusal lets work go on, and a later block is a block', async () => {
      const { db, add, device, locked, restart } = await working('synced');
      const leave = vi.fn(() => Promise.reject(new StaffAdminError('denied')));
      await expect(leaveStore(device, leave)).rejects.toThrow(StaffAdminError);
      expect(await locked()).toBe(false);
      expect(await wasLeavingStore(db)).toBe(false);
      expect(restart).not.toHaveBeenCalled();
      await add();
    });

    test('with no answer nobody works on it until the server says whether it left', async () => {
      vi.useFakeTimers();
      try {
        const { app, device, locked, restart } = await working('synced');
        const leave = vi.fn(() => Promise.reject(new StaffAdminError('offline')));
        const leaving = leaveStore(device, leave);
        await vi.waitFor(async () => {
          await vi.advanceTimersByTimeAsync(5_000);
          expect(restart).toHaveBeenCalledOnce();
        });
        await leaving;
        expect(leave).toHaveBeenCalledTimes(3);
        expect(await locked()).toBe(true);
        await app.close();
        const back = await bootErasingBlocked({
          boot,
          probe: async () => 'not_blocked',
          eraseDevice: eraser([]),
          clock,
        });
        expect(resolveShellInputs(back, null, clock.now()).device).toBe('active');
        expect(await wasLeavingStore(back.db.db)).toBe(false);
      } finally {
        vi.useRealTimers();
      }
    });
  });

  test('an erase that fails part way is not cached: the next start erases again', async () => {
    await blockedDevice();
    const forgetBoot = vi.fn();
    const failing = vi.fn(async () => {
      // The token went, then the storage failed before the database.
      secrets.map.delete('bolusi.device_token');
      throw new Error('storage busy');
    });
    await expect(
      bootErasingBlocked({
        boot,
        forgetBoot,
        probe: async () => 'blocked',
        eraseDevice: failing,
        clock,
      }),
    ).rejects.toThrow('storage busy');
    expect(forgetBoot).toHaveBeenCalledOnce();

    // The database still says blocked and no token is left: the probe counts that as blocked.
    const steps: string[] = [];
    const app = await bootErasingBlocked({
      boot,
      probe: createBlockProbe({
        baseUrl: 'https://api.test',
        deviceToken: async () => secrets.map.get('bolusi.device_token') ?? null,
        fetchImpl: vi.fn() as unknown as typeof fetch,
      }),
      eraseDevice: eraser(steps),
      clock,
    });
    expect(steps).toEqual(['media', 'keys', 'database']);
    expect(app.wipedAfterBlock).toBe(true);
  });

  test('no answer from the server erases nothing and keeps the device locked', async () => {
    await blockedDevice();
    const erase = vi.fn(async () => undefined);
    const app = await bootErasingBlocked({
      boot,
      probe: async () => 'unknown',
      eraseDevice: erase,
      clock,
    });
    expect(erase).not.toHaveBeenCalled();
    expect(app.deviceId).not.toBeNull();
    expect(isBlockedSyncState(app.syncState)).toBe(true);
    expect(resolveShellInputs(app, null, clock.now()).device).toBe('revoked');
    expect(existsSync(dbPath)).toBe(true);
  });

  test('a probe that throws counts as no answer', async () => {
    await blockedDevice();
    const erase = vi.fn(async () => undefined);
    await bootErasingBlocked({
      boot,
      probe: () => Promise.reject(new Error('boom')),
      eraseDevice: erase,
      clock,
    });
    expect(erase).not.toHaveBeenCalled();
  });

  test('a server that still knows the device clears the record and sync resumes', async () => {
    await blockedDevice();
    const erase = vi.fn(async () => undefined);
    const app = await bootErasingBlocked({
      boot,
      probe: async () => 'not_blocked',
      eraseDevice: erase,
      clock,
    });
    expect(erase).not.toHaveBeenCalled();
    expect(isBlockedSyncState(app.syncState)).toBe(false);
    expect(app.syncState.lastSyncError).toBeNull();
    expect(resolveShellInputs(app, null, clock.now()).device).toBe('active');
  });

  test('an unrecognised device is not erased', async () => {
    const app = await boot();
    await writeSyncState(app.db.db as never, {
      syncDisabled: true,
      syncDisabledReason: 'device_unrecognised',
    });
    await app.close();
    const probe = vi.fn(async (): Promise<BlockCheck> => 'blocked');
    await bootErasingBlocked({ boot, probe, eraseDevice: async () => undefined, clock });
    expect(probe).not.toHaveBeenCalled();
  });
});

describe('createBlockProbe', () => {
  const answer = (status: number, body: unknown) =>
    vi.fn(async () =>
      typeof body === 'string'
        ? new Response(body, { status })
        : new Response(JSON.stringify(body), {
            status,
            headers: { 'Content-Type': 'application/json' },
          }),
    );
  const probeWith = (fetchImpl: typeof fetch, token: string | null = 'bdt_x') =>
    createBlockProbe({
      baseUrl: 'https://api.test',
      deviceToken: async () => token,
      fetchImpl,
    });

  test('only the server saying DEVICE_REVOKED is a block', async () => {
    const revoked = answer(401, { error: { code: 'DEVICE_REVOKED', message: 'Device revoked' } });
    expect(await probeWith(revoked as unknown as typeof fetch)('d-1')).toBe('blocked');
    expect(revoked).toHaveBeenCalledWith(
      'https://api.test/v1/devices/me',
      expect.objectContaining({ headers: { Authorization: 'Bearer bdt_x' } }),
    );
  });

  test.each([
    ['another 401 code', 401, { error: { code: 'AUTH_TOKEN_INVALID', message: 'x' } }],
    ['a portal page', 401, '<html>login</html>'],
    ['a server error', 500, { error: { code: 'INTERNAL', message: 'x' } }],
  ])('%s is no answer', async (_name, status, body) => {
    expect(await probeWith(answer(status, body) as unknown as typeof fetch)('d-1')).toBe('unknown');
  });

  test("only the server's answer about this very device unblocks it", async () => {
    const ok = (body: unknown) => probeWith(answer(200, body) as unknown as typeof fetch);
    expect(await ok({ deviceId: 'd-1', status: 'active' })('d-1')).toBe('not_blocked');
    // A portal or proxy answering 200 with anything else is no answer.
    expect(await ok('<html>welcome</html>')('d-1')).toBe('unknown');
    expect(await ok({ deviceId: 'd-2', status: 'active' })('d-1')).toBe('unknown');
    expect(await ok({ deviceId: 'd-1', status: 'revoked' })('d-1')).toBe('unknown');
    expect(await ok({ deviceId: 'd-1', status: 'active' })(null)).toBe('unknown');
  });

  test('a network failure is no answer', async () => {
    const down = vi.fn(async () => {
      throw new TypeError('network down');
    });
    expect(await probeWith(down as unknown as typeof fetch)('d-1')).toBe('unknown');
  });

  test('a recorded block with no token left finishes an interrupted erase', async () => {
    const fetchImpl = vi.fn();
    expect(await probeWith(fetchImpl as unknown as typeof fetch, null)('d-1')).toBe('blocked');
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});

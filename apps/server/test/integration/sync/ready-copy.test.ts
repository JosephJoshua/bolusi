// A new device set up from the server's ready copy (sync/copy) holds exactly what a device that
// pulled every change holds. Real PostgreSQL, the real app and routes, the copy built in its real
// worker thread: a store device pushes a history, a new device of the same store installs the copy
// over HTTP and pulls the rest, and a second new device replays everything. Every table of the two
// must match, sealed columns sealed under each device's own key.
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { openColumnValue, registerModules, runCopyPhase, CopyGoneError } from '@bolusi/core';
import { clearCopy, finishCopy, installCopyChunks } from '@bolusi/db-client';
import {
  zCopyOffer,
  zCopyPart,
  type CopyOffer,
  type PullRequest,
  type PullResponse,
  type SignedOperation,
} from '@bolusi/schemas';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';

import { openDeviceDatabase } from '../../../src/sync/copy/builder.js';
import { COPY_WARM_MS, CopyService } from '../../../src/sync/copy/service.js';
import { SERVER_MODULES } from '../../../src/deps.js';
import { makeSyncHarness, type PullBody, type SeededDevice, type SyncHarness } from './helpers.js';

type Device = Awaited<ReturnType<typeof openDeviceDatabase>>;

/** The device's own tables, never pulled or copied. */
const DEVICE_OWN = new Set([
  'migrations',
  'meta_kv',
  'sync_state',
  'media_items',
  'pending_pin_verifiers',
  'pin_attempt_state',
  'phone_models',
  'roles_directory',
  'user_pin_verifiers',
  'user_roles_directory',
  'user_work',
  'users_directory',
]);

let h: SyncHarness;
let writer: SeededDevice;
const dirs: string[] = [];
let written: SignedOperation[] = [];

function folder(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  dirs.push(dir);
  return dir;
}

const note = (index: number) => ({
  type: 'notes.note_created',
  entityType: 'note',
  payload: { title: `Catatan ${index}`, body: `Isi catatan nomor ${index}` },
});

async function pushAll(ops: readonly SignedOperation[]): Promise<void> {
  for (let start = 0; start < ops.length; start += 400) {
    const res = await h.push(writer.auth, writer.world.deviceId, ops.slice(start, start + 400));
    expect(res.status).toBe(200);
    const body = (await res.json()) as { results: { status: string }[] };
    expect(body.results.every((result) => result.status === 'accepted')).toBe(true);
  }
}

/** The device's HTTP sync, against the real app. */
function transportOf(auth: string) {
  return {
    async pull(request: PullRequest): Promise<PullResponse> {
      const res = await h.pull(auth, JSON.parse(JSON.stringify(request)) as PullBody);
      expect(res.status).toBe(200);
      return (await res.json()) as PullResponse;
    },
    async copyOffer(): Promise<CopyOffer> {
      const res = await h.app.request('/v1/sync/copy', {
        method: 'POST',
        headers: { Authorization: auth },
      });
      expect(res.status).toBe(200);
      return zCopyOffer.parse(await res.json());
    },
    async copyPart(id: string, part: number) {
      const res = await h.app.request(`/v1/sync/copy/${id}/${part}`, {
        headers: { Authorization: auth, 'Accept-Encoding': 'gzip' },
      });
      if (res.status === 404) throw new CopyGoneError(id);
      expect(res.status).toBe(200);
      expect(res.headers.get('Content-Encoding')).toBe('gzip');
      const text = await new Response(
        res.body?.pipeThrough(new DecompressionStream('gzip')),
      ).text();
      return zCopyPart.parse(JSON.parse(text));
    },
  };
}

/** Every row of every table, opened and sorted. */
async function dump(device: Device): Promise<Record<string, string[]>> {
  const tables = await device.conn.driver.execute(
    "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'",
  );
  const out: Record<string, string[]> = {};
  for (const { name } of tables.rows) {
    const table = String(name);
    if (DEVICE_OWN.has(table)) continue;
    const rows = await device.conn.driver.execute(`SELECT * FROM "${table}"`);
    out[table] = rows.rows
      .map((row) =>
        JSON.stringify(
          Object.entries(row).map(([column, value]) => [
            column,
            column === 'synced_at' ? null : openColumnValue(device.conn.db, value).value,
          ]),
        ),
      )
      .sort();
  }
  return out;
}

let copied: Record<string, string[]>;
let replayed: Record<string, string[]>;
const offers: CopyOffer['status'][] = [];
let titleSealed: boolean[] = [];
let smallOffer: CopyOffer['status'] | undefined;
let copyDir = '';
let copyId = '';

beforeAll(async () => {
  copyDir = folder('copies-');
  h = await makeSyncHarness({
    overrides: {
      copyDir,
      // The test asks for the copy far faster than a device, which waits seconds between asks.
      deviceRateLimits: {
        perRoutePerMinute: 100_000,
        realtimePerMinute: 10,
        aggregatePerMinute: 100_000,
      },
    },
  });
  writer = await h.seedDevice(1);
  written = [
    writer.builder.genesis(),
    ...Array.from({ length: 5_400 }, (_, i) => writer.builder.append(note(i))),
  ];
  // A business this small replays quickly: no copy.
  await pushAll(written.slice(0, 1_000));
  const small = await h.seedDeviceIn(writer.world.tenantId, writer.world.storeId, 5);
  smallOffer = (await transportOf(small.auth).copyOffer()).status;
  await pushAll(written.slice(1_000, 5_100));

  // Two new devices of the store. One asks until the copy is ready, installs it, then pulls the
  // rest; the other replays every change.
  const fresh = await h.seedDeviceIn(writer.world.tenantId, writer.world.storeId, 2);
  const other = await h.seedDeviceIn(writer.world.tenantId, writer.world.storeId, 3);
  const transport = transportOf(fresh.auth);
  const offer = await transport.copyOffer();
  offers.push(offer.status);
  for (let tries = 0; tries < 600; tries += 1) {
    const next = await transport.copyOffer();
    if (next.status === 'ready') {
      copyId = next.id;
      break;
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  // The rest arrives after the copy was made, and the store enrolls another device.
  await pushAll(written.slice(5_100));
  await h.seedDeviceIn(writer.world.tenantId, writer.world.storeId, 4);

  const device = await openDeviceDatabase({
    dir: folder('copied-'),
    name: 'bolusi.db',
    key: 'cd'.repeat(32),
  });
  const result = await runCopyPhase({
    db: device.conn.db,
    transaction: (fn) => device.conn.transaction(() => fn()),
    transport,
    store: {
      install: (chunks) => installCopyChunks(device.conn, device.tables, chunks),
      finish: (head) => finishCopy(device.conn, head),
      clear: () => clearCopy(device.conn, device.tables),
    },
    timer: { schedule: (_ms, fn) => (setTimeout(fn, 50), () => undefined) },
    refoldEntityOf: (op) => device.engine.refoldEntityOf(op),
    onInstalled: (head) => device.deviceReads.set(head.readSet ?? []),
  });
  offers.push(result === 'installed' ? 'ready' : 'unavailable');
  await device.pullAll(transport);
  copied = await dump(device);
  const titles = await device.conn.driver.execute('SELECT title FROM notes');
  titleSealed = titles.rows.map((row) => openColumnValue(device.conn.db, row['title']).sealed);
  await device.conn.close();

  const replaying = await openDeviceDatabase({
    dir: folder('replayed-'),
    name: 'bolusi.db',
    key: 'ef'.repeat(32),
  });
  await replaying.pullAll(transportOf(other.auth));
  replayed = await dump(replaying);
  await replaying.conn.close();
}, 300_000);

afterAll(async () => {
  await h?.close();
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
});

describe('a new device set up from the ready copy', () => {
  test('is offered a copy being prepared, then installs it', () => {
    expect(offers).toEqual(['preparing', 'ready']);
  });

  test('gets none while the business is small enough to replay quickly', () => {
    expect(smallOffer).toBe('unavailable');
  });

  test('holds exactly what a device that replayed every change holds', () => {
    expect(replayed['notes']).toHaveLength(5_400);
    expect(replayed['device_registry']).toHaveLength(5);
    expect(Object.keys(copied).sort()).toEqual(Object.keys(replayed).sort());
    for (const table of Object.keys(replayed))
      expect(copied[table], table).toEqual(replayed[table]);
  });

  test('seals what it copied under its own key', () => {
    expect(titleSealed).toHaveLength(5_400);
    expect(titleSealed.every(Boolean)).toBe(true);
  });

  test('another business cannot download the copy', async () => {
    const stranger = await h.seedDevice(9);
    const offer = await transportOf(writer.auth).copyOffer();
    expect(offer.status).toBe('ready');
    if (offer.status !== 'ready') return;
    const res = await h.app.request(`/v1/sync/copy/${offer.id}/0`, {
      headers: { Authorization: stranger.auth },
    });
    expect(res.status).toBe(404);
  });

  test('a restarted server offers the copy it already built at once', async () => {
    const restarted = new CopyService({
      dir: copyDir,
      pull: {
        forTenant: h.forTenant,
        now: () => h.clock.now(),
        readScope: registerModules(SERVER_MODULES).operations,
      },
      now: () => h.clock.now(),
      runBuild: () => Promise.reject(new Error('no build is needed')),
    });
    const device = {
      tenantId: writer.world.tenantId,
      deviceId: writer.world.deviceId,
      storeId: writer.world.storeId,
    };
    const offer = await restarted.offer(device);
    expect(offer.status).toBe('ready');
    if (offer.status !== 'ready') return;
    expect(offer.id).toBe(copyId);
    expect(await restarted.part(device, copyId, 0)).not.toBeNull();
    await restarted.close();
  });

  test("the store's devices keep its copy warm, at most every few hours", async () => {
    let now = h.clock.now();
    let builds = 0;
    const service = new CopyService({
      dir: copyDir,
      pull: {
        forTenant: h.forTenant,
        now: () => now,
        readScope: registerModules(SERVER_MODULES).operations,
      },
      now: () => now,
      runBuild: () => {
        builds += 1;
        return Promise.reject(new Error('counted only'));
      },
    });
    const device = {
      tenantId: writer.world.tenantId,
      deviceId: writer.world.deviceId,
      storeId: writer.world.storeId,
    };
    // The copy on disk is new: nothing to do.
    await service.warm(device);
    await service.settle();
    expect(builds).toBe(0);
    // Hours later, the next pull brings it up to date, once.
    now += COPY_WARM_MS;
    await service.warm(device);
    await service.warm(device);
    await service.settle();
    expect(builds).toBe(1);
    await service.close();
  });
});

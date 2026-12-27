// A device set up from a ready copy ends up exactly like one that pulled and folded every change.
// A few days of a busy store (servisan, sales, Kas days, a delivery) are written through the real
// commands. One device pulls the first part, as the server's copy does; a second device installs
// that copy under its own key; a third pulls everything. The copied device then pulls the rest, and
// every table of the two, op log included, must hold the same rows.
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterAll, beforeAll, describe, expect, test } from 'vitest';

import {
  CopyGoneError,
  insertOpLogRow,
  openColumnValue,
  runCopyPhase,
  runPullPhase,
  signedCoreJcsOf,
  writePinAttempt,
  type CopyTransportPort,
} from '@bolusi/core';
import {
  checkCopiedOps,
  clearCopy,
  copyCheckPending,
  copyTables,
  finishCopy,
  installCopyChunks,
  readCopyChunks,
  readCopyHead,
  reclaimFreePages,
} from '@bolusi/db-client';
import {
  MAX_PULL_LIMIT,
  type CopyChunk,
  type CopyHead,
  type CopyOffer,
  type CopyPart,
  type SignedOperation,
} from '@bolusi/schemas';
import { opensslPort } from '@bolusi/test-support';
import { SILENT_SURFACE } from '@bolusi/test-support/chaos';

import { openFreshDevice, ReplayTransport } from '../scripts/replay-device.js';
import { writeStoreHistory } from '../scripts/store-history.js';

type Device = Awaited<ReturnType<typeof openFreshDevice>>;

/** Tables that are the device's own and never come from a pull or a copy. */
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
  'visited_people',
  'paid_elsewhere',
]);

const dirs: string[] = [];
let ops: readonly SignedOperation[] = [];
let transportFor: (count: number, served?: readonly SignedOperation[]) => ReplayTransport;

function folder(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  dirs.push(dir);
  return dir;
}

async function pull(device: Device, transport: ReplayTransport, quarantined = 0): Promise<void> {
  const result = await runPullPhase({
    db: device.conn.db,
    transaction: (fn) => device.conn.transaction(() => fn()),
    transport,
    surface: SILENT_SURFACE,
    crypto: opensslPort,
    clock: { now: () => 1 },
    applyPulledOp: (op) => device.engine.applyPulledOp(op),
    limit: MAX_PULL_LIMIT,
  });
  expect(result.quarantined).toBe(quarantined);
}

/** Run the background check of the copied op log to its end, as the device does between pauses. */
async function checkAll(device: Device): Promise<number> {
  let quarantined = 0;
  for (;;) {
    const batch = await device.conn.transaction(() =>
      checkCopiedOps(device.conn, {
        crypto: opensslPort,
        clock: { now: () => 1 },
        refoldEntityOf: (op) => device.engine.refoldEntityOf(op),
        batchSize: 50,
      }),
    );
    quarantined += batch.quarantined;
    if (!batch.left) return quarantined;
  }
}

/** Whether every op-log row's signed text is sealed compressed, as the pull stores it. */
async function allCompressed(device: Device): Promise<boolean> {
  const rows = await device.conn.driver.execute('SELECT signed_core_jcs FROM operations');
  return rows.rows.every((row) => String(row['signed_core_jcs']).startsWith('\u0001gcz1:'));
}

/** Bookkeeping of the device's own: when and in what order it received each change. */
const BOOKKEEPING: Readonly<Record<string, readonly string[]>> = {
  operations: ['arrival_seq', 'sync_status', 'synced_at'],
  projection_watermarks: ['applied_server_seq', 'applied_local_seq'],
};

function strip(table: string, row: string): string {
  const drop = BOOKKEEPING[table] ?? [];
  return JSON.stringify(
    (JSON.parse(row) as [string, unknown][]).filter(([column]) => !drop.includes(column)),
  );
}

/** Every row of every table, opened, keyed and sorted, so two devices compare cell by cell. */
async function dump(
  device: Device,
  options: { readonly bookkeeping: boolean } = { bookkeeping: true },
): Promise<Record<string, string[]>> {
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
            // Pulled-at times differ between the two runs; what was pulled must not.
            column === 'synced_at' ? null : openColumnValue(device.conn.db, value).value,
          ]),
        ),
      )
      .map((row) => (options.bookkeeping ? row : strip(table, row)))
      .sort();
  }
  return out;
}

/**
 * Each column holding sealed values, with whether every non-empty value in it is sealed under the
 * device's own key. A copied device must seal exactly the columns a replaying one does.
 */
async function sealedColumns(device: Device): Promise<Record<string, boolean>> {
  const tables = await device.conn.driver.execute(
    "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'",
  );
  const out: Record<string, boolean> = {};
  for (const { name } of tables.rows) {
    const table = String(name);
    if (DEVICE_OWN.has(table)) continue;
    const rows = await device.conn.driver.execute(`SELECT * FROM "${table}"`);
    const seen = new Map<string, { sealed: number; plain: number }>();
    for (const row of rows.rows) {
      for (const [column, value] of Object.entries(row)) {
        if (value === null || value === '') continue;
        const count = seen.get(column) ?? { sealed: 0, plain: 0 };
        if (openColumnValue(device.conn.db, value).sealed) count.sealed += 1;
        else count.plain += 1;
        seen.set(column, count);
      }
    }
    for (const [column, { sealed, plain }] of seen) {
      if (sealed > 0) out[`${table}.${column}`] = plain === 0;
    }
  }
  return out;
}

/** The server's side: a device that pulled the first part, read out as a copy in parts. */
let offer: CopyOffer;
const parts: CopyPart[] = [];
let tables: readonly string[] = [];
let pulled: Record<string, string[]>;
let replayedSealed: Record<string, boolean>;
/** Ops of records begun after the copy's cursor and before it, written by the copied device itself. */
let ownOps: SignedOperation[] = [];

class CopyServer implements CopyTransportPort {
  partsServed = 0;
  failAt: number | null = null;
  constructor(private readonly served: readonly CopyPart[] = parts) {}
  copyOffer(): Promise<CopyOffer> {
    return Promise.resolve(offer);
  }
  copyPart(id: string, part: number): Promise<CopyPart> {
    if (offer.status !== 'ready' || id !== offer.id) return Promise.reject(new CopyGoneError(id));
    if (part === this.failAt) {
      this.failAt = null;
      return Promise.reject(new Error('connection lost'));
    }
    this.partsServed += 1;
    // Through JSON, as it travels.
    return Promise.resolve(JSON.parse(JSON.stringify(this.served[part])) as CopyPart);
  }
}

/** The copy phase on `device`, which knows `known` of the copy's tables. */
function phaseDeps(device: Device, server: CopyServer, known: readonly string[] = tables) {
  return {
    db: device.conn.db,
    transaction: <T>(fn: () => Promise<T>) => device.conn.transaction(() => fn()),
    transport: server,
    store: {
      install: (chunks: readonly CopyChunk[]) => installCopyChunks(device.conn, known, chunks),
      finish: (head: CopyHead) => finishCopy(device.conn, head),
      clear: () => clearCopy(device.conn, tables),
    },
    timer: { schedule: (_ms: number, fn: () => void) => (setTimeout(fn, 0), () => undefined) },
    refoldEntityOf: (op: Pick<SignedOperation, 'type' | 'entityType' | 'entityId'>) =>
      device.engine.refoldEntityOf(op),
  };
}

/** A new device under its own key, set up from the copy, then pulling the rest. */
async function copiedDevice(options: {
  readonly own: readonly SignedOperation[];
  readonly server: CopyServer;
}) {
  const device = await openFreshDevice(folder('copy-device-'), 'cd'.repeat(32));
  // Its own changes, made before its first sync (as its enrollment is).
  for (const op of options.own) {
    await device.conn.transaction(async () => {
      await insertOpLogRow(
        device.conn.db,
        { op, signedCoreJcs: signedCoreJcsOf(op, opensslPort) },
        { syncStatus: 'synced', syncedAt: 1, arrivalSeq: null },
      );
      await device.engine.applyAppendedOp(op);
    });
  }
  const deps = phaseDeps(device, options.server);
  const result = await runCopyPhase(deps).catch((error: unknown) => error);
  if (result instanceof Error) {
    expect(result.message).toBe('connection lost');
    expect(await runCopyPhase(deps)).toBe('installed');
  } else {
    expect(result).toBe('installed');
  }
  await pull(device, transportFor(ops.length));
  return device;
}

beforeAll(async () => {
  const history = await writeStoreHistory({
    days: 4,
    ticketsPerDay: 8,
    salesPerDay: 15,
    catalogItems: 60,
    seed: 5,
  });
  ops = history.ops;
  const { writer } = history;
  await writer.close();
  const devices = [
    {
      id: writer.deviceId,
      storeId: writer.storeId,
      kind: 'member' as const,
      signingKeyPublic: writer.signingKeyPublic,
      status: 'active' as const,
      revokedAt: null,
    },
  ];
  transportFor = (count, served = ops) => new ReplayTransport(served.slice(0, count), devices);
  const cut = Math.floor(ops.length * 0.7);
  // Changes of the device's own: one beginning a record inside the copy, one beginning a record
  // after it, and one changing a record the copy holds (as a re-enrolled phone's carried changes).
  const beganBefore = (index: number) =>
    ops.slice(0, index).some((earlier) => earlier.entityId === ops[index]?.entityId);
  const find = (from: number, test: (index: number) => boolean) => {
    for (let index = from; index < ops.length; index += 1) {
      const op = ops[index];
      if (op !== undefined && test(index)) return op;
    }
    throw new Error('no such change');
  };
  ownOps = [
    find(Math.floor(cut / 2), (index) => !beganBefore(index)),
    find(cut + 5, (index) => !beganBefore(index)),
    find(cut, (index) =>
      ops.slice(0, cut).some((earlier) => earlier.entityId === ops[index]?.entityId),
    ),
  ];

  const source = await openFreshDevice(folder('copy-source-'));
  await pull(source, transportFor(cut));
  tables = copyTables(
    source.registry.projections.modules().flatMap((module) => Object.keys(module.tables)),
  );
  const chunks: CopyChunk[] = [];
  let head: CopyHead | undefined;
  await source.conn.transaction(async () => {
    head = await readCopyHead(source.conn);
    for await (const chunk of readCopyChunks(source.conn, tables, 300)) chunks.push(chunk);
  });
  await source.conn.close();
  if (head === undefined) throw new Error('no head');
  for (let i = 0; i < chunks.length; i += 3) parts.push({ chunks: chunks.slice(i, i + 3) });
  offer = {
    status: 'ready',
    id: '0193a2b4-0000-7000-8000-000000000001',
    head,
    parts: parts.length,
    bytes: 0,
  };

  const replayed = await openFreshDevice(folder('copy-replay-'));
  await pull(replayed, transportFor(ops.length));
  pulled = await dump(replayed);
  replayedSealed = await sealedColumns(replayed);
  await replayed.conn.close();
}, 300_000);

afterAll(() => {
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
});

describe('a device set up from a ready copy', () => {
  test('holds exactly the rows of a device that replayed every change, table by table', async () => {
    const server = new CopyServer();
    server.failAt = 2;
    const device = await copiedDevice({ own: [], server });
    const copied = await dump(device);
    const sealed = await sealedColumns(device);
    await device.conn.close();

    expect(ops.length).toBeGreaterThan(600);
    expect(parts.length).toBeGreaterThan(3);
    expect(server.partsServed).toBe(parts.length);
    expect(Object.keys(copied).sort()).toEqual(Object.keys(pulled).sort());
    for (const table of Object.keys(pulled)) expect(copied[table], table).toEqual(pulled[table]);
    expect(pulled['operations']).toHaveLength(ops.length);
    // Sealed again under the device's own key: the same columns as a replaying device, whole.
    expect(sealed).toEqual(replayedSealed);
    expect(Object.keys(sealed)).toEqual(
      expect.arrayContaining(['repair_customers.name', 'operations.signed_core_jcs']),
    );
    expect(Object.values(sealed).every(Boolean)).toBe(true);
  });

  test('its background check finds every copied change sound and stores them compressed', async () => {
    const device = await copiedDevice({ own: [], server: new CopyServer() });
    expect(await copyCheckPending(device.conn)).toBe(true);
    expect(await allCompressed(device)).toBe(false);
    expect(await checkAll(device)).toBe(0);
    expect(await copyCheckPending(device.conn)).toBe(false);
    expect(await allCompressed(device)).toBe(true);
    // The room the compression freed goes back to the phone's storage.
    const count = async (pragma: string) =>
      Number(
        Object.values((await device.conn.driver.execute(`PRAGMA ${pragma}`)).rows[0] ?? {})[0],
      );
    expect(await count('auto_vacuum')).toBe(2);
    const before = await count('page_count');
    expect(await count('freelist_count')).toBeGreaterThan(0);
    while (await device.conn.transaction(() => reclaimFreePages(device.conn, 64)));
    expect(await count('freelist_count')).toBe(0);
    expect(await count('page_count')).toBeLessThan(before);
    const checked = await dump(device);
    await device.conn.close();
    for (const table of Object.keys(pulled)) expect(checked[table], table).toEqual(pulled[table]);
  });

  // 2026-12-16, on a phone: a PIN entered while the copy installed or was checked froze the app and
  // the setup with it. The PIN's own write waited its turn behind the copy's transaction, holding a
  // lock that transaction then needed.
  test('takes PINs while it installs the copy and checks it', async () => {
    const device = await openFreshDevice(folder('copy-pin-'), 'cd'.repeat(32));
    const enterPinsDuring = async <T>(setup: Promise<T>): Promise<T> => {
      let going = true;
      const done = setup.finally(() => (going = false));
      let entered = 0;
      while (going) {
        await writePinAttempt(device.conn.db, {
          userId: 'siti',
          deviceId: 'hp',
          consecutiveFailures: entered,
          windowStartedAt: null,
          notBefore: null,
        });
        entered += 1;
      }
      expect(entered).toBeGreaterThan(3);
      return done;
    };
    expect(await enterPinsDuring(runCopyPhase(phaseDeps(device, new CopyServer())))).toBe(
      'installed',
    );
    expect(await enterPinsDuring(checkAll(device))).toBe(0);
    await device.conn.close();
  });

  test('its background check holds aside a copied change that fails, as the pull would', async () => {
    // A change in the middle of the copy whose record goes on changing afterwards.
    const cut = Math.floor(ops.length * 0.7);
    const index = ops.findIndex(
      (op, at) =>
        at > cut / 2 &&
        at < cut &&
        ops.slice(0, at).some((earlier) => earlier.entityId === op.entityId) &&
        ops.slice(at + 1).some((later) => later.entityId === op.entityId),
    );
    const bad = ops[index];
    if (bad === undefined) throw new Error('no such change');
    const forged = `${bad.signature.startsWith('A') ? 'B' : 'A'}${bad.signature.slice(1)}`;
    const tampered = parts.map((part) => ({
      chunks: part.chunks.map((chunk) => {
        if (chunk.table !== 'operations') return chunk;
        const id = chunk.columns.indexOf('id');
        const signature = chunk.columns.indexOf('signature');
        return {
          ...chunk,
          rows: chunk.rows.map((row) =>
            row[id] === bad.id ? row.map((value, at) => (at === signature ? forged : value)) : row,
          ),
        };
      }),
    }));
    const device = await copiedDevice({ own: [], server: new CopyServer(tampered) });
    expect(await checkAll(device)).toBe(1);
    const checked = await dump(device, { bookkeeping: false });
    await device.conn.close();

    // A device that pulled the same forged change from the server.
    const served = ops.map((op, at) => (at === index ? { ...op, signature: forged } : op));
    const replayed = await openFreshDevice(folder('copy-forged-'), 'fe'.repeat(32));
    await pull(replayed, transportFor(ops.length, served), 1);
    const expected = await dump(replayed, { bookkeeping: false });
    await replayed.conn.close();

    const held = (rows: readonly string[] | undefined) =>
      (rows ?? []).map((row) => (JSON.parse(row) as [string, unknown][])[0]?.[1]);
    expect(held(checked['quarantined_ops'])).toEqual([bad.id]);
    expect(held(expected['quarantined_ops'])).toEqual([bad.id]);
    for (const table of Object.keys(expected)) {
      if (table === 'quarantined_ops') continue;
      expect(checked[table], table).toEqual(expected[table]);
    }
  });

  test('its background check holds aside a copied change whose stored time or chain link was changed', async () => {
    const [early, late] = [ops[Math.floor(ops.length * 0.2)], ops[Math.floor(ops.length * 0.4)]];
    if (early === undefined || late === undefined) throw new Error('no such change');
    const forge: Record<string, readonly [string, unknown]> = {
      [early.id]: ['timestamp_ms', early.timestamp - 86_400_000],
      [late.id]: ['previous_hash', '0'.repeat(64)],
    };
    const tampered = parts.map((part) => ({
      chunks: part.chunks.map((chunk) => {
        if (chunk.table !== 'operations') return chunk;
        const id = chunk.columns.indexOf('id');
        return {
          ...chunk,
          rows: chunk.rows.map((row) => {
            const change = forge[String(row[id])];
            if (change === undefined) return row;
            const column = chunk.columns.indexOf(change[0]);
            return row.map((value, at) => (at === column ? change[1] : value));
          }),
        };
      }),
    }));
    const device = await copiedDevice({ own: [], server: new CopyServer(tampered) });
    expect(await checkAll(device)).toBe(2);
    const checked = await dump(device, { bookkeeping: false });
    await device.conn.close();
    const held = (checked['quarantined_ops'] ?? []).map(
      (row) => (JSON.parse(row) as [string, unknown][])[0]?.[1],
    );
    expect([...held].sort()).toEqual([early.id, late.id].sort());
  });

  test('folds its own changes made before setup over the copy', async () => {
    expect(ownOps).toHaveLength(3);
    const device = await copiedDevice({ own: ownOps, server: new CopyServer() });
    const copied = await dump(device, { bookkeeping: false });
    await device.conn.close();
    const replayed = Object.fromEntries(
      Object.entries(pulled).map(([table, rows]) => [table, rows.map((row) => strip(table, row))]),
    );
    for (const table of Object.keys(replayed)) {
      expect([...(copied[table] ?? [])].sort(), table).toEqual([...(replayed[table] ?? [])].sort());
    }
  });

  test('replays instead when this build lacks a table the copy fills', async () => {
    const device = await openFreshDevice(folder('copy-mismatch-'), 'ef'.repeat(32));
    const known = tables.filter((table) => table !== 'money_lines');
    expect(await runCopyPhase(phaseDeps(device, new CopyServer(), known))).toBe('skipped');
    const left = await device.conn.driver.execute('SELECT COUNT(*) AS n FROM inventory_items');
    expect(left.rows[0]?.['n']).toBe(0);
    // Not offered again: the pull replays.
    const server = new CopyServer();
    expect(await runCopyPhase(phaseDeps(device, server, known))).toBe('skipped');
    expect(server.partsServed).toBe(0);
    await device.conn.close();
  });
});

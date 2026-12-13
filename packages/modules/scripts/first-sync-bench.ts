// First-sync benchmark: how long a brand-new device takes to pull a store's whole history.
//
//   pnpm --filter @bolusi/modules bench:first-sync     # one year, 50 tickets and 120 sales a day
//   DAYS=30 TICKETS_PER_DAY=50 SALES_PER_DAY=0 pnpm --filter @bolusi/modules bench:first-sync
//   CATALOG_ITEMS=500 OP_TYPES=1 ...   # a smaller catalog; list op counts by type on stderr
//
// The history is written through the real repair, sales, money and purchasing commands
// (store-history.ts). The new device is composed the way
// `apps/mobile` bootstrap composes it (file-backed SQLite with the production pragmas and at-rest
// column cipher, client migrations, projection engine, search cache) and pulls through the real
// `runPullPhase`: per-op signature verification, encrypted insert and projection, one transaction per
// 500-op batch. Only the server is replaced, by an in-memory pager over the same op stream, so the
// numbers are client cost. Wire size is reported so download time can be estimated separately.
//
// These are Node numbers on the machine that runs the script, not phone numbers.
import { mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { Session } from 'node:inspector/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { DEFAULT_SYNONYMS, runPullPhase } from '@bolusi/core';
import { MAX_PULL_LIMIT } from '@bolusi/schemas';
import { opensslPort } from '@bolusi/test-support';
import { SILENT_SURFACE } from '@bolusi/test-support/chaos';

import { ALL_MODULES } from '../src/index.js';
import { customerSearchSource, ticketSearchSource } from '../src/repair/index.js';
import { openFreshDevice, ReplayTransport } from './replay-device.js';
import { writeStoreHistory, type StoreHistory, type Timings } from './store-history.js';

/**
 * `PROFILE=out.cpuprofile` writes a V8 CPU profile of one phase: the pull by default, or the
 * rebuild with `PROFILE_PHASE=rebuild`. Open it in Chrome DevTools or speedscope.
 */
async function startProfiler(phase: 'pull' | 'rebuild'): Promise<Session | null> {
  if (!process.env['PROFILE'] || (process.env['PROFILE_PHASE'] ?? 'pull') !== phase) return null;
  const session = new Session();
  session.connect();
  await session.post('Profiler.enable');
  await session.post('Profiler.start');
  return session;
}

async function stopProfiler(session: Session | null): Promise<void> {
  if (session === null) return;
  const { profile } = await session.post('Profiler.stop');
  writeFileSync(process.env['PROFILE']!, JSON.stringify(profile));
  session.disconnect();
}

/** What the counter does most, timed on the first and the last day the history was written. */
const COUNTER_WORK = [
  'recordSale',
  'openTicket',
  'returnDevice',
  'moveCash',
  'cashDrawer',
  'countCash',
];

function counterWork(timings: StoreHistory['timings']): string {
  const each = (map: Timings, name: string): string => {
    const entry = map.get(name);
    return entry === undefined ? '-' : (entry.ms / entry.calls).toFixed(1);
  };
  return COUNTER_WORK.map(
    (name) => `${name} ${each(timings.first, name)} → ${each(timings.last, name)}`,
  ).join(', ');
}

const seconds = (ms: number): string => `${(ms / 1000).toFixed(1)} s`;
const megabytes = (bytes: number): string => `${(bytes / 1_048_576).toFixed(1)} MB`;

async function main(): Promise<void> {
  const days = Number(process.env['DAYS'] ?? 365);
  const ticketsPerDay = Number(process.env['TICKETS_PER_DAY'] ?? 50);
  const salesPerDay = Number(process.env['SALES_PER_DAY'] ?? 120);
  const catalogItems = Number(process.env['CATALOG_ITEMS'] ?? 5_000);

  let started = performance.now();
  const history = await writeStoreHistory({
    days,
    ticketsPerDay,
    salesPerDay,
    catalogItems,
    seed: 1,
    onDay: (day) => {
      if (day % 30 === 0) process.stderr.write(`  wrote day ${day}/${days}\n`);
    },
  });
  const writeMs = performance.now() - started;
  const { ops, writer } = history;

  const transport = new ReplayTransport(ops, [
    {
      id: writer.deviceId,
      storeId: writer.storeId,
      kind: 'member',
      signingKeyPublic: writer.signingKeyPublic,
      status: 'active',
      revokedAt: null,
    },
  ]);
  const directory = mkdtempSync(join(tmpdir(), 'bolusi-first-sync-'));
  const device = await openFreshDevice(directory);

  try {
    let profiler = await startProfiler('pull');
    started = performance.now();
    const result = await runPullPhase({
      db: device.conn.db,
      transaction: (fn) => device.conn.transaction(() => fn()),
      transport,
      surface: SILENT_SURFACE,
      crypto: opensslPort,
      clock: { now: () => Date.now() },
      applyPulledOp: (op) => device.engine.applyPulledOp(op),
      limit: MAX_PULL_LIMIT,
    });
    const pullMs = performance.now() - started;
    await stopProfiler(profiler);
    if (result.applied !== ops.length || result.quarantined !== 0) {
      throw new Error(
        `applied ${result.applied} of ${ops.length}, quarantined ${result.quarantined}`,
      );
    }

    const scope = { tenantId: writer.tenantId, storeId: writer.storeId };
    started = performance.now();
    const ticketIndex = await device.search.index(ticketSearchSource, device.conn.db, scope);
    await device.search.index(customerSearchSource, device.conn.db, scope);
    const indexMs = performance.now() - started;
    started = performance.now();
    const hits = ticketIndex.search('yohanis wnda a14', 20, DEFAULT_SYNONYMS);
    const searchMs = performance.now() - started;

    await device.conn.driver.execute('PRAGMA wal_checkpoint(TRUNCATE)');
    const dbBytes = statSync(join(directory, 'bolusi.db')).size;
    // Where the bytes are: the five largest tables and indexes (SQLite's dbstat virtual table).
    const largest = await device.conn.driver.execute(
      `SELECT name, SUM(pgsize) AS bytes FROM dbstat GROUP BY name ORDER BY bytes DESC LIMIT 5`,
    );
    const breakdown = largest.rows
      .map((row) => `${String(row['name'])} ${megabytes(Number(row['bytes']))}`)
      .join(', ');

    // A full re-fold from the op log, module by module: what a module version bump costs here.
    const opsByModule = new Map<string, number>();
    const opsByType = new Map<string, number>();
    for (const op of ops) {
      const module = op.type.slice(0, op.type.indexOf('.'));
      opsByModule.set(module, (opsByModule.get(module) ?? 0) + 1);
      opsByType.set(op.type, (opsByType.get(op.type) ?? 0) + 1);
    }
    if (process.env['OP_TYPES']) {
      for (const [type, n] of [...opsByType].sort((a, b) => b[1] - a[1])) {
        process.stderr.write(`  ${type} ${n}\n`);
      }
    }
    profiler = await startProfiler('rebuild');
    const rebuilds: string[] = [];
    for (const { id } of ALL_MODULES) {
      const count = opsByModule.get(id) ?? 0;
      if (count === 0) continue;
      started = performance.now();
      await device.engine.rebuild(id);
      rebuilds.push(`${id} ${seconds(performance.now() - started)} (${count} ops)`);
    }
    await stopProfiler(profiler);

    const report = [
      `History: ${days} days, ${history.tickets} tickets (${ticketsPerDay}/day), ${history.sales} sales (${salesPerDay}/day), ${ops.length} ops, written in ${seconds(writeMs)}`,
      `Ops by module: ${[...opsByModule].map(([id, n]) => `${id} ${n}`).join(', ')}`,
      `Wire: ${megabytes(transport.wireBytes)} JSON, ${megabytes(transport.gzipBytes)} gzipped, ${result.batches} pages`,
      `Pull + verify + apply: ${seconds(pullMs)} (${((pullMs / ops.length) * 1000).toFixed(0)} µs per op, ${Math.round(ops.length / (pullMs / 1000))} ops/s)`,
      `Search index build after sync: ${seconds(indexMs)}; one fuzzy query: ${searchMs.toFixed(1)} ms (${hits.length} hits)`,
      `Device database: ${megabytes(dbBytes)} (largest: ${breakdown})`,
      `Projection rebuild from the op log: ${rebuilds.join(', ')}`,
      `Counter on day 1 → day ${days} (ms each): ${counterWork(history.timings)}`,
    ];
    process.stdout.write(`${report.join('\n')}\n`);
  } finally {
    await device.conn.close();
    await writer.close();
    rmSync(directory, { recursive: true, force: true });
  }
}

await main();

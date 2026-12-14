// The server's copy of a device database, for fast new-device setup (core sync/copy.ts). It is a
// device database like any other: opened by db-client, migrated, folded by the projection engine
// over every module a device registers, and filled by the same pull a device of its store with its
// read set gets (`host.pull`, the server's own pull query). So what it holds is what such a device
// would hold after replaying every change, and a new device can install it as it is.
//
// It runs in a worker thread (worker.ts): node:sqlite is synchronous, and a store's first build
// folds its whole history. Later builds only fold what arrived since, then write the copy out in
// gzipped parts for the device to download one by one.
import { randomBytes } from 'node:crypto';
import * as nodeCrypto from 'node:crypto';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';

import {
  createProjectionEngine,
  DeviceReads,
  registerModules,
  runPullPhase,
  type AnyModuleDefinition,
  type PullReadScope,
  type SyncTransportPort,
} from '@bolusi/core';
import {
  copyTables,
  createNodeCompatibleAead,
  openClientDb,
  readCopyChunks,
  readCopyHead,
  runClientMigrations,
  type ClientDatabase,
} from '@bolusi/db-client';
import { ALL_MODULES } from '@bolusi/modules';
import { openNodeSqliteDriver } from '@bolusi/node-sqlite';
import {
  MAX_PULL_LIMIT,
  type CopyHead,
  type PullRequest,
  type PullResponse,
  type SignedOperation,
} from '@bolusi/schemas';

import { serverCryptoPort } from '../../oplog/index.js';

/** What the builder asks of the server thread: the pull, which also tells it how far the fold got. */
export interface CopyBuilderHost {
  pull(request: PullRequest): Promise<PullResponse>;
}

export interface CopyBuildJob {
  /** The builder's folder: its database, its key and its written copies. */
  readonly dir: string;
  /** The id the written copy goes by. */
  readonly copyId: string;
}

/** A copy written out, ready to serve. */
export interface BuiltCopy {
  readonly copyId: string;
  readonly head: CopyHead;
  readonly parts: number;
  readonly bytes: number;
}

/**
 * A part's size before gzip: about 1 MB on the wire, which bad 3G (about 50 KB/s) moves within the
 * device's request deadline. Rows are read 1,000 at a time so a part closes near it.
 */
const PART_BYTES = 5_000_000;
const CHUNK_ROWS = 1_000;
const DATABASE_NAME = 'copy.db';
const KEY_FILE = 'key';

/** The folder a copy's parts are written to. */
export function copyPartsDir(dir: string, copyId: string): string {
  return join(dir, 'copies', copyId);
}

/** The file of one part. */
export function copyPartFile(dir: string, copyId: string, part: number): string {
  return join(copyPartsDir(dir, copyId), `${part}.json.gz`);
}

/** The builder database's own key: made once, kept beside it (the copy is opened again on export). */
async function databaseKey(dir: string): Promise<string> {
  const file = join(dir, KEY_FILE);
  try {
    return (await readFile(file, 'utf8')).trim();
  } catch {
    const key = randomBytes(32).toString('hex');
    await writeFile(file, key, { mode: 0o600 });
    return key;
  }
}

/** A device database on this machine, opened and wired as a device boots (packages/device bootstrap.ts). */
export async function openDeviceDatabase(options: {
  readonly dir: string;
  readonly name: string;
  readonly key: string;
}) {
  const conn = await openClientDb({
    driverFactory: openNodeSqliteDriver,
    keyStore: { getDatabaseEncryptionKey: () => Promise.resolve(options.key) },
    aead: createNodeCompatibleAead(nodeCrypto),
    location: options.dir,
    name: options.name,
  });
  try {
    await runClientMigrations(conn.driver, { now: () => Date.now() });
    // Every module a device registers, folding only what its read set holds.
    const registry = registerModules<ClientDatabase>(
      ALL_MODULES as unknown as readonly AnyModuleDefinition<ClientDatabase>[],
    );
    const state = await conn.driver.execute('SELECT read_set FROM sync_state WHERE id = 1');
    const stored = state.rows[0]?.['read_set'];
    const deviceReads = new DeviceReads(
      registry.operations,
      typeof stored === 'string' ? (JSON.parse(stored) as string[]) : null,
    );
    const engine = createProjectionEngine(conn.db, registry.projections, {
      folds: deviceReads.folds,
    });
    const readScope: PullReadScope = {
      deviceReads,
      registry: {
        types: () => registry.operations.types(),
        readPermissionFor: (type) => registry.operations.readPermissionFor(type),
      },
      refold: (record) => engine.refoldEntityOf(record),
      catchUpWatermarks: () => engine.catchUpPulledWatermarks(),
    };
    const knowsOp = (op: Pick<SignedOperation, 'type' | 'schemaVersion'>): boolean => {
      const known = registry.operations.schemaVersionFor(op.type);
      return known !== undefined && op.schemaVersion <= known;
    };
    const tables = copyTables(
      registry.projections.modules().flatMap((module) => Object.keys(module.tables)),
    );
    /** Pull until drained, as a device's sync does. */
    const pullAll = (transport: Pick<SyncTransportPort, 'pull'>) =>
      runPullPhase({
        db: conn.db,
        transaction: (fn) => conn.transaction(() => fn()),
        transport: {
          pull: (request) => transport.pull(request),
          push: () => Promise.reject(new Error('this database only pulls')),
        },
        surface: { emit: () => undefined },
        crypto: serverCryptoPort,
        clock: { now: () => Date.now() },
        applyPulledOp: (op) => engine.applyPulledOp(op),
        knowsOp,
        readScope,
        limit: MAX_PULL_LIMIT,
      });
    return { conn, registry, deviceReads, engine, tables, pullAll };
  } catch (error) {
    await conn.close();
    throw error;
  }
}

/** Fold what arrived since the last build into the builder's database and write a copy out. */
export async function buildCopy(job: CopyBuildJob, host: CopyBuilderHost): Promise<BuiltCopy> {
  await mkdir(job.dir, { recursive: true });
  const { conn, engine, tables, pullAll } = await openDeviceDatabase({
    dir: job.dir,
    name: DATABASE_NAME,
    key: await databaseKey(job.dir),
  });
  try {
    // A server deploy that changed how a module folds rebuilds it here before anything is copied.
    await engine.rebuildOutdated({ pause: () => Promise.resolve() });
    await pullAll(host);

    const out = copyPartsDir(job.dir, job.copyId);
    await rm(out, { recursive: true, force: true });
    await mkdir(out, { recursive: true });
    let parts = 0;
    let bytes = 0;
    // Each chunk is serialised once; a part is those texts in a `{ chunks }` body (zCopyPart).
    const write = async (chunks: readonly string[]): Promise<void> => {
      const body = gzipSync(`{"chunks":[${chunks.join(',')}]}`, { level: 6 });
      await writeFile(copyPartFile(job.dir, job.copyId, parts), body);
      parts += 1;
      bytes += body.length;
    };
    // Rows and head from one transaction, so they agree.
    const head = await conn.transaction(async () => {
      const read = await readCopyHead(conn);
      let pending: string[] = [];
      let size = 0;
      for await (const chunk of readCopyChunks(conn, tables, CHUNK_ROWS)) {
        const text = JSON.stringify(chunk);
        pending.push(text);
        size += text.length;
        if (size >= PART_BYTES) {
          await write(pending);
          pending = [];
          size = 0;
        }
      }
      if (pending.length > 0 || parts === 0) await write(pending);
      return read;
    });
    return { copyId: job.copyId, head, parts, bytes };
  } finally {
    await conn.close();
  }
}

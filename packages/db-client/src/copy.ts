// A ready copy of a device database (fast new-device setup). The server keeps a database per store
// and read set that the SAME client code folds from the SAME pull a device of that store gets, so
// its rows are what a device would build by replaying every change. A new device installs those rows
// as they are instead of replaying hundreds of thousands of changes one by one, then goes on pulling
// from where the copy ends.
//
// What travels: every pulled op-log row, the quarantine, the signer list, and every projection
// table, read in rowid pages. Sealed values travel as their text and are sealed again on the device
// under its own key: a value counts as sealed when the copy's own cipher sealed it, so no list of
// sealed columns can fall out of step. The op log's signed text is sealed uncompressed on install,
// because deflate is the slow part on a phone; the reader opens both forms.
//
// What stays the device's own: its own changes (its genesis op is appended before the first sync),
// its local watermarks, its sign-in state and settings. `finishCopy` hands the device's own changes
// back to the caller, which re-folds their records on top of the copy.
//
// Once installed, `checkCopiedOps` goes over the copied op log in the background, a batch at a time:
// it verifies every change as the pull would have (a bad one is held aside in the quarantine and its
// record folded again without it) and seals its signed text compressed, as the pull stores it.
//
// None of these opens a transaction: the caller runs them inside its own, so installing a part and
// recording how far the install got, or finishing and re-folding the device's own changes, commit
// together.
import {
  CopyMismatchError,
  encryptColumnValue,
  insertQuarantinedOp,
  openColumnValue,
  operationFromSignedCoreJcs,
  readDeviceRegistry,
  SIGNED_CORE_SEAL,
  verifyPulledOp,
  type ClockPort,
  type CryptoPort,
  type QuarantineReason,
} from '@bolusi/core';
import { COPY_FORMAT, type CopyChunk, type CopyHead, type SignedOperation } from '@bolusi/schemas';

import type { ClientDb } from './connection.js';
import type { DbRow, DbValue } from './driver.js';

/** The op log and the pull's own tables, before the projection tables. */
const SYNC_TABLES = ['operations', 'quarantined_ops', 'device_registry'] as const;

/** How many rows one statement inserts: SQLite's 32,766 bound-parameter cap, kept well clear of. */
const MAX_PARAMS = 900;

/** Where the background check of a copy's op log stands: the next `arrival_seq` and the last. */
const CHECK_KEY = 'sync.copy.check';

/** A copied value: SQLite text, number or null (no blobs live in these tables). */
type CopyValue = string | number | null;

/** The tables a copy carries, in order: the sync tables, then `projectionTables` sorted. */
export function copyTables(projectionTables: Iterable<string>): readonly string[] {
  return [...SYNC_TABLES, ...[...new Set(projectionTables)].sort()];
}

function quote(identifier: string): string {
  return `"${identifier.replaceAll('"', '""')}"`;
}

function asCopyValue(value: unknown, table: string, column: string): CopyValue {
  if (value === null || typeof value === 'string' || typeof value === 'number') return value;
  throw new Error(`${table}.${column} holds a value a copy cannot carry`);
}

/** The head of the copy in `conn`: read it in the same transaction as the rows. */
export async function readCopyHead(conn: ClientDb): Promise<CopyHead> {
  const state = (
    await conn.driver.execute(
      'SELECT pull_cursor, devices_directory_version, read_set, backfill FROM sync_state WHERE id = 1',
    )
  ).rows[0];
  if (state === undefined) throw new Error('sync_state has no row');
  if (state['backfill'] !== null) {
    throw new Error('a copy cannot be taken while a catch-up pull is under way');
  }
  const watermarks = await conn.driver.execute(
    'SELECT module_id, applied_server_seq FROM projection_watermarks ORDER BY module_id',
  );
  const versions = await conn.driver.execute(
    "SELECT key, value FROM meta_kv WHERE key LIKE 'projection.%.version' ORDER BY key",
  );
  const rebuilding = await conn.driver.execute(
    "SELECT 1 FROM meta_kv WHERE key LIKE 'projection.%.rebuild_cursor' LIMIT 1",
  );
  if (rebuilding.rows.length > 0) throw new Error('a copy cannot be taken mid-rebuild');
  return {
    format: COPY_FORMAT,
    cursor: Number(state['pull_cursor']),
    devicesDirectoryVersion: Number(state['devices_directory_version']),
    readSet:
      state['read_set'] === null ? null : (JSON.parse(String(state['read_set'])) as string[]),
    watermarks: watermarks.rows.map((row) => ({
      moduleId: String(row['module_id']),
      appliedServerSeq: Number(row['applied_server_seq']),
    })),
    versions: versions.rows.map((row) => ({
      key: String(row['key']),
      value: String(row['value']),
    })),
  };
}

/**
 * Every row of `tables` (`copyTables`), in chunks of at most `maxRows`. Sealed values come out as
 * their text, flagged. Run it inside one transaction with `readCopyHead` so rows and head agree.
 */
export async function* readCopyChunks(
  conn: ClientDb,
  tables: readonly string[],
  maxRows = 5_000,
): AsyncGenerator<CopyChunk> {
  for (const table of tables) {
    let after = 0;
    for (;;) {
      const result = await conn.driver.execute(
        `SELECT rowid AS "__copy_rowid", * FROM ${quote(table)} WHERE rowid > ? ORDER BY rowid LIMIT ?`,
        [after, maxRows],
      );
      const first = result.rows[0];
      if (first === undefined) break;
      const columns = Object.keys(first).filter((column) => column !== '__copy_rowid');
      const sealed = new Set<number>();
      const rows = result.rows.map((row: DbRow) =>
        columns.map((column, index) => {
          const opened = openColumnValue(conn.db, row[column]);
          if (opened.sealed) sealed.add(index);
          return asCopyValue(opened.value, table, column);
        }),
      );
      yield { table, columns, sealed: [...sealed].sort((a, b) => a - b), rows };
      after = Number(result.rows[result.rows.length - 1]?.['__copy_rowid']);
      if (result.rows.length < maxRows) break;
    }
  }
}

async function columnsOf(conn: ClientDb, table: string): Promise<ReadonlySet<string>> {
  const info = await conn.driver.execute(`PRAGMA table_info(${quote(table)})`);
  return new Set(info.rows.map((row) => String(row['name'])));
}

/**
 * Install chunks of a copy into `conn`. Refuses a table outside `tables` and a
 * column the table does not have, so a copy can only fill tables this build knows. The device's own
 * op-log rows stay as they are; every other row of the copy wins.
 */
export async function installCopyChunks(
  conn: ClientDb,
  tables: readonly string[],
  chunks: readonly CopyChunk[],
): Promise<void> {
  const allowed = new Set(tables);
  const known = new Map<string, ReadonlySet<string>>();
  const driver = conn.driver;
  for (const chunk of chunks) {
    if (!allowed.has(chunk.table))
      throw new CopyMismatchError(`this build has no table ${chunk.table}`);
    let columns = known.get(chunk.table);
    if (columns === undefined) {
      columns = await columnsOf(conn, chunk.table);
      known.set(chunk.table, columns);
    }
    for (const column of chunk.columns) {
      if (!columns.has(column))
        throw new CopyMismatchError(`${chunk.table} has no column ${column}`);
    }
    if (chunk.rows.length === 0) continue;
    const sealed = new Set(chunk.sealed);
    // The device's own op-log rows (and a quarantine entry it already holds) stay; a projection
    // row the device folded from its own change is replaced by the copy's, then re-folded.
    const verb =
      chunk.table === 'operations' || chunk.table === 'quarantined_ops'
        ? 'INSERT OR IGNORE'
        : 'INSERT OR REPLACE';
    const head = `${verb} INTO ${quote(chunk.table)} (${chunk.columns.map(quote).join(', ')}) VALUES `;
    const tuple = `(${chunk.columns.map(() => '?').join(', ')})`;
    const perStatement = Math.max(1, Math.floor(MAX_PARAMS / chunk.columns.length));
    const full = head + Array<string>(perStatement).fill(tuple).join(', ');
    for (let start = 0; start < chunk.rows.length; start += perStatement) {
      const rows = chunk.rows.slice(start, start + perStatement);
      const params: DbValue[] = [];
      for (const row of rows) {
        if (row.length !== chunk.columns.length) {
          throw new Error(
            `a ${chunk.table} row has ${row.length} values for ${chunk.columns.length} columns`,
          );
        }
        row.forEach((value, index) => {
          const checked = asCopyValue(value, chunk.table, chunk.columns[index] ?? '?');
          params.push(
            sealed.has(index) && typeof checked === 'string'
              ? encryptColumnValue(conn.db, checked)
              : checked,
          );
        });
      }
      const statement =
        rows.length === perStatement
          ? full
          : head + Array<string>(rows.length).fill(tuple).join(', ');
      await driver.execute(statement, params);
    }
  }
}

/**
 * Take over the copy's pull state and projection bookkeeping. After this the device pulls from the
 * copy's cursor. The device's local watermarks (its own changes) are kept.
 */
export async function finishCopy(conn: ClientDb, head: CopyHead): Promise<void> {
  // The wire schema (zCopyHead) already holds the version keys to `projection.<module>.version`.
  if (head.format !== COPY_FORMAT)
    throw new CopyMismatchError(`copy format ${String(head.format)}`);
  const driver = conn.driver;
  for (const { moduleId, appliedServerSeq } of head.watermarks) {
    await driver.execute(
      `INSERT INTO projection_watermarks (module_id, applied_server_seq) VALUES (?, ?)
       ON CONFLICT (module_id) DO UPDATE SET applied_server_seq = excluded.applied_server_seq`,
      [moduleId, appliedServerSeq],
    );
  }
  for (const { key, value } of head.versions) {
    if (!/^projection\.[a-z0-9_-]+\.version$/i.test(key))
      throw new Error(`a copy may not set ${key}`);
    await driver.execute('INSERT OR REPLACE INTO meta_kv (key, value) VALUES (?, ?)', [key, value]);
  }
  await driver.execute(
    'UPDATE sync_state SET pull_cursor = ?, devices_directory_version = ?, read_set = ? WHERE id = 1',
    [
      head.cursor,
      head.devicesDirectoryVersion,
      head.readSet === null ? null : JSON.stringify([...head.readSet].sort()),
    ],
  );
  // Every pulled op now in the log came with the copy: the background check covers them all.
  const last = await driver.execute('SELECT MAX(arrival_seq) AS "last" FROM operations');
  const end = last.rows[0]?.['last'];
  if (typeof end === 'number') {
    await driver.execute('INSERT OR REPLACE INTO meta_kv (key, value) VALUES (?, ?)', [
      CHECK_KEY,
      JSON.stringify({ next: 0, end }),
    ]);
  }
}

/**
 * Remove everything a copy brings (pulled op-log rows, quarantine, signers, every projection row and
 * the pulled watermarks), for starting a copy over. The device's own changes stay in the log; the
 * caller re-folds them.
 */
export async function clearCopy(conn: ClientDb, tables: readonly string[]): Promise<void> {
  const driver = conn.driver;
  for (const table of tables) {
    await driver.execute(
      table === 'operations'
        ? 'DELETE FROM operations WHERE arrival_seq IS NOT NULL'
        : `DELETE FROM ${quote(table)}`,
    );
  }
  await driver.execute('UPDATE projection_watermarks SET applied_server_seq = 0');
}

export interface CopyCheckDeps {
  readonly crypto: CryptoPort;
  readonly clock: ClockPort;
  /** `ProjectionEngine.refoldEntityOf`: fold a record again without the change held aside. */
  readonly refoldEntityOf: (
    op: Pick<SignedOperation, 'type' | 'entityType' | 'entityId'>,
  ) => Promise<unknown>;
  readonly batchSize?: number;
}

export interface CopyCheckBatch {
  readonly checked: number;
  readonly quarantined: number;
  /** Whether copied changes remain unchecked. */
  readonly left: boolean;
}

/** Whether any copied change still waits for the background check. */
export async function copyCheckPending(conn: ClientDb): Promise<boolean> {
  return (await readCheck(conn)) !== null;
}

/**
 * Check one batch of the copied op log, oldest first, inside the caller's transaction. A change
 * whose signature, signer or stored columns do not match its signed text is moved to the
 * quarantine, exactly as the pull treats one, and its record is folded again without it. A change
 * that checks out is sealed again compressed.
 */
export async function checkCopiedOps(conn: ClientDb, deps: CopyCheckDeps): Promise<CopyCheckBatch> {
  const check = await readCheck(conn);
  if (check === null) return { checked: 0, quarantined: 0, left: false };
  const driver = conn.driver;
  const batchSize = deps.batchSize ?? 200;
  const result = await driver.execute(
    `SELECT * FROM operations WHERE arrival_seq > ? AND arrival_seq <= ? ORDER BY arrival_seq LIMIT ?`,
    [check.next, check.end, batchSize],
  );
  const registry = await readDeviceRegistry(conn.db);
  let quarantined = 0;
  let next = check.next;
  const sound: DbRow[] = [];
  for (const row of result.rows) {
    next = Number(row['arrival_seq']);
    const text = openColumnValue(conn.db, row['signed_core_jcs']).value;
    // A change whose text this device cleared keeps only its chain links: nothing to check.
    if (typeof text !== 'string' || text === '') continue;
    const reason = verifyCopiedRow(row, text, registry, deps.crypto);
    if (reason === null) {
      sound.push({ ...row, signed_core_jcs: encryptColumnValue(conn.db, text, SIGNED_CORE_SEAL) });
      continue;
    }
    await insertQuarantinedOp(conn.db, {
      id: String(row['id']),
      deviceId: String(row['device_id']),
      serverSeq: next,
      signedCoreJcs: text,
      hash: String(row['hash']),
      signature: String(row['signature']),
      reason,
      quarantinedAt: deps.clock.now(),
    });
    await driver.execute('DELETE FROM operations WHERE id = ?', [row['id'] as string]);
    await deps.refoldEntityOf({
      type: String(row['type']),
      entityType: String(row['entity_type']),
      entityId: String(row['entity_id']),
    });
    quarantined += 1;
  }
  await rewriteRows(conn, sound);
  const left = result.rows.length === batchSize && next < check.end;
  if (left) {
    await driver.execute('UPDATE meta_kv SET value = ? WHERE key = ?', [
      JSON.stringify({ next, end: check.end }),
      CHECK_KEY,
    ]);
  } else {
    await driver.execute('DELETE FROM meta_kv WHERE key = ?', [CHECK_KEY]);
  }
  return { checked: result.rows.length, quarantined, left };
}

/**
 * Write checked rows again as new rows at the end of the table. Shrinking them in place would
 * leave every page of the copied op log half empty; written anew they fill fresh pages, and the
 * pages they leave become free ones that `reclaimFreePages` hands back.
 */
async function rewriteRows(conn: ClientDb, rows: readonly DbRow[]): Promise<void> {
  const first = rows[0];
  if (first === undefined) return;
  const columns = Object.keys(first);
  const driver = conn.driver;
  const perStatement = Math.max(1, Math.floor(MAX_PARAMS / columns.length));
  for (let start = 0; start < rows.length; start += perStatement) {
    const slice = rows.slice(start, start + perStatement);
    const ids = slice.map((row) => row['id'] as DbValue);
    await driver.execute(
      `DELETE FROM operations WHERE id IN (${ids.map(() => '?').join(', ')})`,
      ids,
    );
    const tuple = `(${columns.map(() => '?').join(', ')})`;
    await driver.execute(
      `INSERT INTO operations (${columns.map(quote).join(', ')}) VALUES ${slice
        .map(() => tuple)
        .join(', ')}`,
      slice.flatMap((row) => columns.map((column) => row[column] as DbValue)),
    );
  }
}

async function readCheck(conn: ClientDb): Promise<{ next: number; end: number } | null> {
  const result = await conn.driver.execute('SELECT value FROM meta_kv WHERE key = ?', [CHECK_KEY]);
  const value = result.rows[0]?.['value'];
  if (typeof value !== 'string') return null;
  const parsed = JSON.parse(value) as { next?: unknown; end?: unknown };
  return typeof parsed.next === 'number' && typeof parsed.end === 'number'
    ? { next: parsed.next, end: parsed.end }
    : null;
}

/** The pull's verdict on a copied row, or `null` when it checks out. */
function verifyCopiedRow(
  row: DbRow,
  text: string,
  registry: Awaited<ReturnType<typeof readDeviceRegistry>>,
  crypto: CryptoPort,
): QuarantineReason | null {
  let op: SignedOperation;
  try {
    op = operationFromSignedCoreJcs(text, {
      hash: String(row['hash']),
      signature: String(row['signature']),
    });
  } catch {
    return 'bad_signature';
  }
  // The stored columns are what queries and refolds go by, so they must be the signed text's.
  const columns: ReadonlyArray<readonly [string, unknown]> = [
    ['id', op.id],
    ['tenant_id', op.tenantId],
    ['store_id', op.storeId],
    ['user_id', op.userId],
    ['device_id', op.deviceId],
    ['seq', op.seq],
    ['type', op.type],
    ['entity_type', op.entityType],
    ['entity_id', op.entityId],
    ['schema_version', op.schemaVersion],
    ['timestamp_ms', op.timestamp],
    ['source', op.source],
    ['agent_initiated', op.agentInitiated ? 1 : 0],
    ['agent_conversation_id', op.agentConversationId],
    ['previous_hash', op.previousHash],
  ];
  for (const [column, value] of columns) {
    if (row[column] !== value) return 'bad_signature';
  }
  const verdict = verifyPulledOp(op, registry, crypto);
  return verdict.ok ? null : verdict.reason;
}

/**
 * Hand back up to `pages` free pages to the file system, inside the caller's transaction. A new
 * device's file is made with incremental auto-vacuum (connection.ts), so the room the background
 * check frees by compressing the copied op log does not stay in the file. Returns whether free
 * pages remain; always `false` on an older file made without it, where nothing can be handed back.
 */
export async function reclaimFreePages(conn: ClientDb, pages: number): Promise<boolean> {
  const driver = conn.driver;
  const mode = await driver.execute('PRAGMA auto_vacuum');
  if (Number(mode.rows[0]?.['auto_vacuum']) !== 2) return false;
  const freeNow = async () =>
    Number((await driver.execute('PRAGMA freelist_count')).rows[0]?.['freelist_count']);
  let free = await freeNow();
  const target = Math.max(0, free - Math.max(1, Math.floor(pages)));
  // SQLite frees one page per step of the statement, and a driver that runs a statement without
  // rows may step it only once: ask again until this call's share is freed.
  while (free > target) {
    await driver.execute(`PRAGMA incremental_vacuum(${free - target})`);
    const next = await freeNow();
    if (next >= free) break;
    free = next;
  }
  return free > 0;
}

// The ready-copy phase: how a new device gets its store's history in minutes instead of hours.
//
// Replaying a busy store's year (over half a million changes, each verified, sealed and folded one
// at a time) takes about an hour on a counter PC and two on a cheap phone. The server keeps a copy
// of what that replay produces, folded by the same client code from the same pull, and a new device
// installs it as it is (db-client copy.ts), then pulls on from where the copy ends.
//
// It runs before the first pull, only on a device that has pulled nothing yet. Each part is
// installed in one transaction together with how far the install got, so a device that is closed or
// loses its connection resumes at the next part. A copy the server no longer has starts over; a copy
// this build cannot install (another format, a table or column it lacks) is cleared and the device
// replays instead, as before. The device's own changes (its enrollment, made before the first sync)
// stay in its log and their records are re-folded over the copy at the end, in the same transaction
// that hands the pull cursor over.
import {
  COPY_FORMAT,
  type CopyChunk,
  type CopyHead,
  type CopyOffer,
  type CopyPart,
  type SignedOperation,
} from '@bolusi/schemas';
import { sql, type Kysely } from 'kysely';

import type { TimerPort } from './ports.js';
import { AppUpdateRequiredError } from './pull.js';

/** The copy wire: `POST /v1/sync/copy` and `GET /v1/sync/copy/:id/:part`. */
export interface CopyTransportPort {
  copyOffer(): Promise<CopyOffer>;
  /** Rejects with a `CopyGoneError` when the server no longer holds the copy. */
  copyPart(id: string, part: number): Promise<CopyPart>;
}

/** The database side (db-client copy.ts, bound to the device's connection). None opens a transaction. */
export interface CopyStorePort {
  install(chunks: readonly CopyChunk[]): Promise<void>;
  finish(head: CopyHead): Promise<void>;
  clear(): Promise<void>;
}

/** The server no longer holds the copy being downloaded: start over. */
export class CopyGoneError extends Error {
  override readonly name = 'CopyGoneError';
}

/** This build cannot install the copy (another format, or a table or column it lacks): replay. */
export class CopyMismatchError extends Error {
  override readonly name = 'CopyMismatchError';
}

/** Where a new device's setup stands, for its progress screen. */
export type CopyProgress =
  | { readonly stage: 'preparing'; readonly percent: number | null }
  | { readonly stage: 'installing'; readonly percent: number };

export interface CopyPhaseDeps<DB> {
  readonly db: Kysely<DB>;
  readonly transaction: <T>(fn: () => Promise<T>) => Promise<T>;
  readonly transport: CopyTransportPort;
  readonly store: CopyStorePort;
  readonly timer: TimerPort;
  /** `ProjectionEngine.refoldEntityOf`: re-fold a record of the device's own over the copy. */
  readonly refoldEntityOf: (
    op: Pick<SignedOperation, 'type' | 'entityType' | 'entityId'>,
  ) => Promise<unknown>;
  /** As the pull's: can this build fold the op? A copy holding one it cannot asks for an update. */
  readonly knowsOp?: (op: Pick<SignedOperation, 'type' | 'schemaVersion'>) => boolean;
  readonly shouldContinue?: () => boolean;
  readonly onProgress?: (progress: CopyProgress) => void;
  /**
   * Called once the copy is in, after its transaction: every table changed, and the device now
   * holds the copy's read set (`DeviceReads.set`).
   */
  readonly onInstalled?: (head: CopyHead) => void;
  /** How long to wait before asking again while the server prepares the copy. */
  readonly pollMs?: number;
}

/**
 * `installed`: the device holds the copy and pulls on from its cursor. `skipped`: no copy (not a new
 * device, none offered, or one this build cannot install); the pull replays as before. `paused`:
 * stopped between parts; the next sync resumes.
 */
export type CopyPhaseResult = 'installed' | 'skipped' | 'paused';

const PROGRESS_KEY = 'sync.copy';
/** A device that could not install a copy replays, and is not offered one again. */
const DECLINED = 'declined';
const POLL_MS = 5_000;
/** Copies that vanish mid-download before the device gives up and replays. */
const MAX_RESTARTS = 3;

interface Download {
  readonly id: string;
  readonly parts: number;
  readonly next: number;
  readonly head: CopyHead;
}

async function readDownload<DB>(db: Kysely<DB>): Promise<Download | typeof DECLINED | null> {
  const row = (
    await sql<{ value: string }>`SELECT value FROM meta_kv WHERE key = ${PROGRESS_KEY}`.execute(db)
  ).rows[0];
  if (row === undefined) return null;
  return row.value === DECLINED ? DECLINED : (JSON.parse(row.value) as Download);
}

async function writeDownload<DB>(db: Kysely<DB>, value: Download | typeof DECLINED): Promise<void> {
  const text = value === DECLINED ? DECLINED : JSON.stringify(value);
  await sql`INSERT OR REPLACE INTO meta_kv (key, value) VALUES (${PROGRESS_KEY}, ${text})`.execute(
    db,
  );
}

async function deleteDownload<DB>(db: Kysely<DB>): Promise<void> {
  await sql`DELETE FROM meta_kv WHERE key = ${PROGRESS_KEY}`.execute(db);
}

/** A device that has pulled nothing yet: the only kind a copy is for. */
async function pulledNothing<DB>(db: Kysely<DB>): Promise<boolean> {
  const cursor = (
    await sql<{
      cursor: number;
    }>`SELECT pull_cursor AS "cursor" FROM sync_state WHERE id = 1`.execute(db)
  ).rows[0]?.cursor;
  if (cursor !== 0) return false;
  const pulled = await sql`SELECT 1 FROM operations WHERE arrival_seq IS NOT NULL LIMIT 1`.execute(
    db,
  );
  return pulled.rows.length === 0;
}

/** Re-fold every record the device's own changes touch, over what the copy put there. */
async function refoldOwn<DB>(deps: CopyPhaseDeps<DB>): Promise<void> {
  const own = await sql<{ type: string; entityType: string; entityId: string }>`
    SELECT DISTINCT type, entity_type AS "entityType", entity_id AS "entityId"
    FROM operations WHERE arrival_seq IS NULL
  `.execute(deps.db);
  for (const op of own.rows) await deps.refoldEntityOf(op);
}

/** Start over: drop what a copy put in, and fold the device's own changes back. */
async function clear<DB>(
  deps: CopyPhaseDeps<DB>,
  then: Download | typeof DECLINED | null,
): Promise<void> {
  await deps.transaction(async () => {
    await deps.store.clear();
    await refoldOwn(deps);
    if (then === null) await deleteDownload(deps.db);
    else await writeDownload(deps.db, then);
  });
}

function checkOps(deps: CopyPhaseDeps<unknown>, chunks: readonly CopyChunk[]): void {
  if (deps.knowsOp === undefined) return;
  for (const chunk of chunks) {
    if (chunk.table !== 'operations') continue;
    const type = chunk.columns.indexOf('type');
    const version = chunk.columns.indexOf('schema_version');
    for (const row of chunk.rows) {
      const op = { type: String(row[type]), schemaVersion: Number(row[version]) };
      if (!deps.knowsOp(op)) throw new AppUpdateRequiredError(op.type, op.schemaVersion);
    }
  }
}

/** Whether `error`, or what it wraps (a transaction rethrows a database error with a cause), is a `kind`. */
function isOrWraps(error: unknown, kind: typeof CopyGoneError | typeof CopyMismatchError): boolean {
  let at: unknown = error;
  while (at instanceof Error) {
    if (at instanceof kind) return true;
    at = (at as { readonly cause?: unknown }).cause;
  }
  return false;
}

function sleep(timer: TimerPort, ms: number): Promise<void> {
  return new Promise((resolve) => timer.schedule(ms, resolve));
}

/** Install the server's ready copy on a new device (see the file header). */
export async function runCopyPhase<DB>(deps: CopyPhaseDeps<DB>): Promise<CopyPhaseResult> {
  const shouldContinue = deps.shouldContinue ?? (() => true);
  let download = await readDownload(deps.db);
  if (download === DECLINED) return 'skipped';
  if (download === null && !(await pulledNothing(deps.db))) return 'skipped';

  let restarts = 0;
  for (;;) {
    while (download === null) {
      const offer = await deps.transport.copyOffer();
      if (offer.status === 'unavailable') {
        // Too little history to be worth a copy, or a server without copies: replay, and do not ask
        // again on every sync.
        await deps.transaction(() => writeDownload(deps.db, DECLINED));
        return 'skipped';
      }
      if (offer.status === 'ready') {
        if (offer.head.format !== COPY_FORMAT) return 'skipped';
        download = { id: offer.id, parts: offer.parts, next: 0, head: offer.head };
        const started = download;
        await deps.transaction(() => writeDownload(deps.db, started));
        break;
      }
      deps.onProgress?.({ stage: 'preparing', percent: offer.percent });
      if (!shouldContinue()) return 'paused';
      await sleep(deps.timer, deps.pollMs ?? POLL_MS);
      if (!shouldContinue()) return 'paused';
    }

    try {
      while (download.next < download.parts) {
        if (!shouldContinue()) return 'paused';
        deps.onProgress?.({
          stage: 'installing',
          percent: Math.floor((download.next / download.parts) * 100),
        });
        const part = await deps.transport.copyPart(download.id, download.next);
        checkOps(deps as CopyPhaseDeps<unknown>, part.chunks);
        const done: Download = { ...download, next: download.next + 1 };
        await deps.transaction(async () => {
          await deps.store.install(part.chunks);
          await writeDownload(deps.db, done);
        });
        download = done;
      }
      const head = download.head;
      await deps.transaction(async () => {
        await deps.store.finish(head);
        await refoldOwn(deps);
        await deleteDownload(deps.db);
      });
      deps.onInstalled?.(head);
      return 'installed';
    } catch (error) {
      if (isOrWraps(error, CopyMismatchError)) {
        await clear(deps, DECLINED);
        return 'skipped';
      }
      if (!isOrWraps(error, CopyGoneError)) throw error;
      restarts += 1;
      await clear(deps, restarts >= MAX_RESTARTS ? DECLINED : null);
      if (restarts >= MAX_RESTARTS) return 'skipped';
      download = null;
    }
  }
}

// Dropping what a device may no longer read (permission-scoped sync). When the server's read set
// for this device shrinks (a role lost a permission, or the device changed hands), the ops of the
// types it no longer covers come out of the local log and the records they built are re-folded
// from what remains, so neither the log nor a screen keeps them.
//
// Only PULLED ops are dropped (`arrival_seq` set). The device's own ops stay: its people wrote them,
// and its signing chain runs through them, so removing one would break every later push.
import { sql, type Kysely, type RawBuilder } from 'kysely';

import { PLATFORM_ENTITY, PLATFORM_OP } from '../platform/constants.js';
import { deleteQuarantinedOp, readQuarantinedOps, reconstructQuarantinedOp } from './quarantine.js';

/** The record an op belongs to, enough for the projection engine to re-fold it. */
export interface PurgedRecord {
  readonly type: string;
  readonly entityType: string;
  readonly entityId: string;
}

export interface PurgeDeps<DB> {
  readonly db: Kysely<DB>;
  /** Re-fold the record from its remaining log (`ProjectionEngine.refoldEntityOf`). */
  readonly refold: (record: PurgedRecord) => Promise<void>;
  /** Keep pulled watermarks from pinning on the holes (`ProjectionEngine.catchUpPulledWatermarks`). */
  readonly catchUpWatermarks: () => Promise<void>;
}

/** Remove the pulled ops of these types and re-fold their records. Returns how many were removed. */
export async function purgePulledOps<DB>(
  deps: PurgeDeps<DB>,
  types: readonly string[],
): Promise<number> {
  if (types.length === 0) return 0;
  return purgeWhere(deps, sql`type IN (${sql.join(types)})`);
}

/**
 * Remove the pulled ops a server restored from a backup no longer has (sync/restored.ts): those
 * past the last position it kept of the chain of the device that wrote them. That device sends them
 * again; a quarantined one waits for the same.
 */
export async function purgeLostOps<DB>(
  deps: PurgeDeps<DB>,
  kept: Readonly<Record<string, number>>,
): Promise<number> {
  const devices = await sql<{ id: string }>`
    SELECT DISTINCT device_id AS id FROM operations WHERE arrival_seq IS NOT NULL
  `.execute(deps.db);
  let removed = 0;
  for (const { id } of devices.rows) {
    removed += await purgeWhere(deps, sql`device_id = ${id} AND seq > ${kept[id] ?? 0}`);
  }
  for (const row of await readQuarantinedOps(deps.db)) {
    const op = reconstructQuarantinedOp(row);
    if (op.seq > (kept[op.deviceId] ?? 0)) await deleteQuarantinedOp(deps.db, row.id);
  }
  return removed;
}

/** Remove the pulled ops matching `match` and re-fold their records. */
async function purgeWhere<DB>(deps: PurgeDeps<DB>, match: RawBuilder<unknown>): Promise<number> {
  const found = await sql<{ type: string; entityType: string; entityId: string; n: number }>`
    SELECT type AS "type", entity_type AS "entityType", entity_id AS "entityId", COUNT(*) AS "n"
    FROM operations
    WHERE arrival_seq IS NOT NULL AND ${match}
    GROUP BY type, entity_type, entity_id
  `.execute(deps.db);
  if (found.rows.length === 0) return 0;
  await sql`
    DELETE FROM operations WHERE arrival_seq IS NOT NULL AND ${match}
  `.execute(deps.db);
  // One re-fold per record and module: a record touched by several dropped types of one module
  // needs it once, but the engine picks the module from the type, so key on both.
  const seen = new Set<string>();
  let removed = 0;
  for (const row of found.rows) {
    removed += Number(row.n);
    const key = `${row.type.split('.')[0] ?? ''}:${row.entityType}:${row.entityId}`;
    if (seen.has(key)) continue;
    seen.add(key);
    await deps.refold(row);
  }
  await deps.catchUpWatermarks();
  return removed;
}

/**
 * Remove the conflicts this device may no longer read, with their acknowledgements, and re-fold
 * them. A conflict is read with the changes it names: it goes once either is gone from the log (a
 * pulled change of a dropped type) or held only as a chain link (an own change, its text cleared).
 * A conflict of no store may name changes made at other stores, which no device of this one
 * holds, so only a missing change of its own store's conflict counts. Run after the purge and the
 * clearing of a shrunk read set.
 */
export async function purgeUnreadableConflicts<DB>(deps: PurgeDeps<DB>): Promise<number> {
  const found = await sql<{ id: string }>`
    SELECT c.id AS "id" FROM conflicts AS c
    WHERE EXISTS (
        SELECT 1 FROM operations AS o
        WHERE o.id IN (c.op_a_id, c.op_b_id) AND o.signed_core_jcs = ''
      )
      OR (
        c.store_id IS NOT NULL
        AND (
          NOT EXISTS (SELECT 1 FROM operations AS o WHERE o.id = c.op_a_id)
          OR NOT EXISTS (SELECT 1 FROM operations AS o WHERE o.id = c.op_b_id)
        )
      )
  `.execute(deps.db);
  if (found.rows.length === 0) return 0;
  const ids = found.rows.map((row) => row.id);
  await sql`
    DELETE FROM operations
    WHERE arrival_seq IS NOT NULL
      AND entity_type = ${PLATFORM_ENTITY.conflict}
      AND entity_id IN (${sql.join(ids)})
  `.execute(deps.db);
  for (const id of ids) {
    await deps.refold({
      type: PLATFORM_OP.conflictDetected,
      entityType: PLATFORM_ENTITY.conflict,
      entityId: id,
    });
  }
  await deps.catchUpWatermarks();
  return ids.length;
}

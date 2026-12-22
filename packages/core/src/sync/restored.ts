// Catching up with a server restored from a backup (docs/architecture.md "A restored server").
//
// The restored log ends before changes this device sent and before changes it pulled. Its own go
// back on the queue, from the last position the server still holds: the chain has no holes, so all
// of them go, the refused ones too, marked as refused (schemas `PushRequest.refused`). Pulled ones
// the server lost are dropped (read-purge.ts `purgeLostOps`): their own devices send them again,
// and the server writes its own anew, under other ids.
//
// A change whose text this device cleared (device-reads.ts) cannot be sent again, and nothing after
// it can be checked against the chain. Push stops there, as for a broken chain, and enrolling the
// device again carries the rest over (auth/carry-over.ts).
import type { SignedOperation } from '@bolusi/schemas';
import { sql, type Kysely } from 'kysely';

import { operationFromSignedCoreJcs } from '../crypto/signed-core.js';
import { requeueMediaAfter, requeueMediaOfLocalOps } from '../media/repository.js';
import { requeueLostOps, type OpRequeueDatabase } from '../oplog/bookkeeping.js';
import { readSyncState, writeSyncState } from './state.js';

/** How far apart the two clocks may be when a file's upload time is held against the backup's. */
const MEDIA_MARGIN_MS = 60 * 60_000;

export interface RequeueDeps<DB> {
  readonly db: Kysely<DB>;
  readonly deviceId: string;
  /** A refused change that waited for the owner is judged again, so it counts here again. */
  readonly refoldReinstated?: (op: SignedOperation) => Promise<unknown>;
}

export interface RequeueResult {
  /** Whether anything went back on the queue. */
  readonly requeued: boolean;
  /** Whether a change after `lastSeq` is held only as a chain link and cannot be sent. */
  readonly unsendable: boolean;
}

/**
 * Put this device's own changes after `lastSeq` back on the queue, inside the caller's transaction.
 * `lastOpAt`, when the server said it, also sends again the files that reached it after the backup.
 */
export async function requeueOwnChanges<DB>(
  deps: RequeueDeps<DB>,
  server: { readonly lastSeq: number; readonly lastOpAt?: number },
): Promise<RequeueResult> {
  const { db, deviceId } = deps;
  const after = { deviceId, afterSeq: server.lastSeq };
  const { sent, held, refused } = await requeueLostOps(
    db as unknown as Kysely<OpRequeueDatabase>,
    after,
  );
  const { resendRefusedAfter } = await readSyncState(db);
  const resend = refused > 0 && resendRefusedAfter !== server.lastSeq;
  if (resend) await writeSyncState(db, { resendRefusedAfter: server.lastSeq });
  if (held.length > 0) {
    const rows = await sql<{ jcs: string; hash: string; signature: string }>`
      SELECT signed_core_jcs AS jcs, hash, signature FROM operations
      WHERE id IN (${sql.join([...held])}) ORDER BY seq
    `.execute(db);
    for (const row of rows.rows) {
      await deps.refoldReinstated?.(operationFromSignedCoreJcs(row.jcs, row));
    }
  }
  if (sent + held.length > 0) await requeueMediaOfLocalOps(db);
  if (server.lastOpAt !== undefined) {
    await requeueMediaAfter(db, server.lastOpAt - MEDIA_MARGIN_MS);
  }
  const cleared = await sql<{ one: number }>`
    SELECT 1 AS one FROM operations
    WHERE device_id = ${deviceId} AND seq > ${server.lastSeq} AND signed_core_jcs = '' LIMIT 1
  `.execute(db);
  return {
    requeued: resend || sent + held.length > 0,
    unsendable: cleared.rows.length > 0,
  };
}

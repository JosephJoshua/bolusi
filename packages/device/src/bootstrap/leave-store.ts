// Taking a device to another store. Its registration, chain and data belong to one store, so it is
// not switched over: the server ends the registration, the device erases itself as a blocked one does
// (blocked-wipe.ts), and setup opens for the new store.
//
// Nothing may be lost on the way. The device first refuses new records, then sends everything, and
// leaves only when nothing is left that exists here alone. Before it asks the server it records
// itself as blocked: whatever happens to the answer, the next start asks the server whether the
// registration ended, and nobody works on this device until that is known.
import {
  DEVICE_REVOKED_REASON,
  pendingMediaCount,
  SIGN_IN_OP_TYPES,
  StaffAdminError,
  staffAdminFailure,
  readMeta,
  writeMeta,
  writeSyncState,
} from '@bolusi/core';
import { zChatCacheHead } from '@bolusi/schemas';
import type { ClientDb } from '@bolusi/db-client';
import { sql, type Kysely } from 'kysely';

import type { StillHere } from '../models/devices/model.js';

/** `meta_kv` key: this device is being taken to another store, so its erase is no surprise. */
const LEAVING_META_KEY = 'auth.leavingStore';

/** What leaving needs of the running app. */
export interface LeavingDevice {
  /** The app's database; its writes here are transactions of their own, not part of an open command. */
  readonly db: Pick<ClientDb, 'db' | 'transaction'>;
  /** One sync cycle; what went wrong, or null. */
  readonly syncNow: () => Promise<string | null>;
  /** Starts the app again, which erases it once the server confirms that it left. */
  readonly restart: () => void;
}

/** Whether this device was leaving its store when it was erased. */
export async function wasLeavingStore<DB>(db: Kysely<DB>): Promise<boolean> {
  return (await readMeta(db, LEAVING_META_KEY)) !== null;
}

/** The device stays: sync works again and its erase, should it ever be blocked, is a block. */
export async function clearLeaving<DB>(db: Kysely<DB>): Promise<void> {
  await sql`DELETE FROM meta_kv WHERE key = ${LEAVING_META_KEY}`.execute(db);
  await writeSyncState(db, { syncDisabled: false, syncDisabledReason: null, lastSyncError: null });
}

async function count(db: Kysely<never>, query: ReturnType<typeof sql<{ n: number }>>) {
  return Number((await query.execute(db)).rows[0]?.n ?? 0);
}

async function unsentMessages(db: Kysely<never>): Promise<number> {
  const kept = await sql<{ body: string }>`SELECT body FROM chat_cache`.execute(db);
  return kept.rows.reduce((sum, row) => {
    const head = zChatCacheHead.safeParse(JSON.parse(row.body));
    return sum + (head.success ? head.data.outbox.filter((one) => one.refused === null).length : 0);
  }, 0);
}

async function stillHere(db: Kysely<never>): Promise<StillHere> {
  const records = await count(
    db,
    sql`SELECT count(*) AS n FROM operations
      WHERE sync_status = 'local' AND type NOT IN (${sql.join([...SIGN_IN_OP_TYPES])})`,
  );
  const pins = await count(db, sql`SELECT count(*) AS n FROM pending_pin_verifiers`);
  return {
    unsent: records + pins + (await pendingMediaCount(db)) + (await unsentMessages(db)),
    refused: await count(
      db,
      sql`SELECT count(*) AS n FROM operations
        WHERE sync_status = 'rejected' AND rejection_handled_at IS NULL`,
    ),
  };
}

/**
 * Refuse new records until the device restarts or stays: one made after the last check would be
 * erased unsent. Sign-ins still go through, so the screen can lock.
 */
async function refuseNewRecords(db: Kysely<never>): Promise<void> {
  await sql`
    CREATE TEMP TRIGGER IF NOT EXISTS leaving_store BEFORE INSERT ON main.operations
    WHEN NEW.sync_status = 'local' AND NEW.type NOT IN (${sql.join(SIGN_IN_OP_TYPES.map((type) => sql.lit(type)))})
    BEGIN SELECT RAISE(ABORT, 'this device is leaving its store'); END
  `.execute(db);
}

/** Tries after a lost answer, in ms: the line often comes back within seconds. */
const RETRY_AFTER = [2_000, 5_000];

async function askToLeave(leave: () => Promise<void>): Promise<void> {
  for (const wait of RETRY_AFTER) {
    try {
      return await leave();
    } catch (error) {
      if (staffAdminFailure(error) !== 'offline') throw error;
      await new Promise((resolve) => setTimeout(resolve, wait));
    }
  }
  await leave();
}

/**
 * See `DeviceControls.move`. `leave` asks the server to end the registration, and also resolves
 * when it had already ended.
 */
export async function leaveStore(
  device: LeavingDevice,
  leave: () => Promise<void>,
): Promise<StillHere> {
  const { transaction } = device.db;
  const db = device.db.db as never as Kysely<never>;
  const acceptRecords = () => sql`DROP TRIGGER IF EXISTS leaving_store`.execute(db);
  await transaction(() => refuseNewRecords(db));
  try {
    if ((await device.syncNow()) !== null) throw new StaffAdminError('offline');
    const left = await stillHere(db);
    if (left.unsent > 0 || left.refused > 0) {
      await transaction(acceptRecords);
      return left;
    }
  } catch (error) {
    await transaction(acceptRecords);
    throw error;
  }
  await transaction(async () => {
    await writeMeta(db, LEAVING_META_KEY, '1');
    await writeSyncState(db, { syncDisabled: true, syncDisabledReason: DEVICE_REVOKED_REASON });
  });
  try {
    await askToLeave(leave);
  } catch (error) {
    // No answer: it may have left, which the next start asks.
    if (staffAdminFailure(error) !== 'offline') {
      await transaction(async () => {
        await clearLeaving(db);
        await acceptRecords();
      });
      throw error;
    }
  }
  device.restart();
  return { unsent: 0, refused: 0 };
}

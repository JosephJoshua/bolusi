// Taking a device to another store. Its registration, chain and data belong to one store, so it is
// not switched over: the server ends the registration, the device erases itself as a blocked one does
// (blocked-wipe.ts), and setup opens for the new store. Nothing may be lost on the way, so it leaves
// only once every change and photo reached the server.
import {
  readHeldPhone,
  readMeta,
  StaffAdminError,
  staffAdminFailure,
  writeMeta,
} from '@bolusi/core';
import { sql, type Kysely } from 'kysely';

/** `meta_kv` key: this device is being taken to another store, so its erase is no surprise. */
const LEAVING_META_KEY = 'auth.leavingStore';

/** What leaving needs of the running app. */
export interface LeavingDevice {
  readonly db: Kysely<never>;
  /** One sync cycle; what went wrong, or null. */
  readonly syncNow: () => Promise<string | null>;
}

/** Whether this device was leaving its store when it was erased. */
export async function wasLeavingStore<DB>(db: Kysely<DB>): Promise<boolean> {
  return (await readMeta(db, LEAVING_META_KEY)) !== null;
}

/** Changes and photos that never reached the server. */
async function unsent(db: Kysely<never>): Promise<number> {
  const held = await readHeldPhone(db);
  if (held === null) return 0;
  return held.unsynced.reduce((sum, author) => sum + author.count, held.pendingMedia);
}

/** See `DeviceControls.move`. `leave` asks the server to end the registration. */
export async function leaveStore(
  device: LeavingDevice,
  leave: () => Promise<void>,
): Promise<number> {
  if ((await unsent(device.db)) > 0) {
    if ((await device.syncNow()) !== null) throw new StaffAdminError('offline');
    const left = await unsent(device.db);
    if (left > 0) return left;
  }
  // Before asking: if the answer is lost, the next sync still learns that it left.
  await writeMeta(device.db, LEAVING_META_KEY, '1');
  try {
    await leave();
  } catch (error) {
    if (staffAdminFailure(error) !== 'offline') {
      await sql`DELETE FROM meta_kv WHERE key = ${LEAVING_META_KEY}`.execute(device.db);
    }
    throw error;
  }
  // The server's refusal of this cycle is what starts the erase.
  await device.syncNow();
  return 0;
}

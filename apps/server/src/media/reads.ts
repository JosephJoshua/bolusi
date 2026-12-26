// Who may see a media item (audit 2026-12-07): whoever may read a change that names it, as the
// change itself is synced to them (permission-scoped sync, sync/read-set.ts), and where its type
// asks more to open its photos (`mediaRead`, a nota with buy prices), whoever holds that. A photo of an owner's
// record is not downloaded by a Kasir's phone that holds only the item's id, and Tanya AI reads no
// photo its asker could not open. Each accepted change records the items it names in `media_reads`
// (oplog/persist.ts). An item no change names yet is its uploading device's alone: the change that
// will name it is still on its way, or a form had it read before it is saved (sweep.ts clears one
// that never is).
//
// Only a change from the device that took the item counts: an honest change cites its own device's
// captures (the scope step binds each ref to the signer), so a tampered app that names an owner's
// receipt photo in its own note opens nothing.
import type { OperationRegistry } from '@bolusi/core';
import type { TenantDb } from '@bolusi/db-server';

export type MediaReadRegistry = Pick<OperationRegistry, 'mediaReadPermissionFor'>;

export async function mayReadMedia(
  db: TenantDb,
  registry: MediaReadRegistry,
  media: { readonly id: string; readonly deviceId: string },
  reader: { readonly deviceId: string; readonly readSet: readonly string[] },
): Promise<boolean> {
  const rows = await db
    .selectFrom('mediaReads')
    .select('opType')
    .where('mediaId', '=', media.id)
    .where('deviceId', '=', media.deviceId)
    .execute();
  // Once a change names the item, the device that took it follows the same reads: a counter device
  // does not open a customer's KTP again after sending it.
  if (rows.length === 0) return media.deviceId === reader.deviceId;
  const held = new Set(reader.readSet);
  return rows.some(({ opType }) => {
    const read = registry.mediaReadPermissionFor(opType);
    return read === null || (typeof read === 'string' && held.has(read));
  });
}

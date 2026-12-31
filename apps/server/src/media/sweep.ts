// Clearing uploads a device started and never finished. A photo or clip whose upload stopped half
// way keeps its row and received chunks in Postgres until `complete`, which may never come: the
// phone was wiped, lost, or captured the item again. Nothing reads such a row except the device
// resuming it, and a device that returns after the sweep gets MEDIA_NOT_FOUND and starts the upload
// over from `init` (core media/drain.ts), so clearing it loses nothing.
//
// It runs inside a store's own upload `init`, not on a timer: rows only pile up while devices
// upload, so the tenant that adds new uploads is the one that clears its old ones.
import type { TenantDb } from '@bolusi/db-server';
import { sql } from 'kysely';

/** An upload with no new chunk for this long is abandoned. */
export const ABANDONED_UPLOAD_MS = 48 * 60 * 60 * 1000;

/** At most this many uploads are cleared per call, so one call stays short. */
const SWEEP_BATCH = 200;

/**
 * Delete this tenant's uploads that are still `receiving` and saw neither their `init` nor any
 * chunk in the last {@link ABANDONED_UPLOAD_MS}. Returns how many were cleared.
 */
export async function sweepAbandonedUploads(
  db: TenantDb,
  tenantId: string,
  now: number,
): Promise<number> {
  const cutoff = String(now - ABANDONED_UPLOAD_MS);
  // One no message names is no news to anybody.
  await db
    .deleteFrom('mediaGivenUp as g')
    .where('g.tenantId', '=', tenantId)
    .where('g.givenUpAt', '<', cutoff)
    .where(({ not, exists, selectFrom }) =>
      not(
        exists(
          selectFrom('chatMessageMedia as a')
            .select('a.messageId')
            .whereRef('a.mediaId', '=', 'g.mediaId')
            .whereRef('a.deviceId', '=', 'g.deviceId'),
        ),
      ),
    )
    .execute();
  const stale = await db
    .selectFrom('media')
    .leftJoin('mediaChunks', (join) =>
      join
        .onRef('mediaChunks.tenantId', '=', 'media.tenantId')
        .onRef('mediaChunks.mediaId', '=', 'media.id'),
    )
    .select('media.id as id')
    .where('media.tenantId', '=', tenantId)
    .where('media.status', '=', 'receiving')
    .where('media.createdAt', '<', cutoff)
    .groupBy('media.id')
    .having((eb) =>
      eb.or([
        eb(eb.fn.max('mediaChunks.receivedAt'), 'is', null),
        eb(eb.fn.max('mediaChunks.receivedAt'), '<', cutoff),
      ]),
    )
    .limit(SWEEP_BATCH)
    .execute();
  if (stale.length === 0) return 0;
  const ids = stale.map((row) => row.id);
  await db
    .deleteFrom('mediaChunks')
    .where('tenantId', '=', tenantId)
    .where('mediaId', 'in', ids)
    .execute();
  const deleted = await db
    .deleteFrom('media')
    .where('tenantId', '=', tenantId)
    .where('id', 'in', ids)
    .where('status', '=', 'receiving')
    .executeTakeFirst();
  return Number(deleted.numDeletedRows);
}

/** An uploaded item that nothing names is cleared once this old. */
export const UNNAMED_MEDIA_MS = 90 * 24 * 60 * 60 * 1000;

/** Longer than a device keeps a capture no change names (core media/pruning.ts, 24 hours). */
const DEVICE_LET_GO_MS = 48 * 60 * 60 * 1000;

/**
 * Every table with a media item's id in a column of its own: a row in one keeps the item.
 * `media_reads` holds each item a change in the log names, wherever its payload puts it
 * (oplog/persist.ts), so it stands for the JSON the module tables keep too; those tables are
 * listed all the same. Work held for the owner is no change yet and is searched whole. The sweep's
 * test fails when a new `media_id` column is in neither this list nor {@link NOT_A_NAME}.
 */
export const NAMED_BY = [
  { table: 'media_reads', column: 'media_id' },
  { table: 'chat_message_media', column: 'media_id' },
  { table: 'users', column: 'photo_media_id' },
  { table: 'notes', column: 'media_id' },
  { table: 'purchasing_nota_photos', column: 'media_id' },
  { table: 'inventory_opname_sheet_photos', column: 'media_id' },
  { table: 'repair_ticket_photos', column: 'media_id' },
  { table: 'repair_unlisted_phones', column: 'media_id' },
  { table: 'repair_store_print_settings', column: 'logo_media_id' },
  { table: 'cost_nota_checks', column: 'media_id' },
  { table: 'handover_photo_checks', column: 'media_id' },
  { table: 'chat_photo_texts', column: 'media_id' },
] as const;

/**
 * `media_id` columns that keep nothing: the item's own chunks, what AI read of it (forgotten with
 * it), one its device never managed to send, and WhatsApp's own ids.
 */
export const NOT_A_NAME = [
  'media_chunks',
  'ai_reads',
  'media_given_up',
  'whatsapp_messages',
] as const;

/** Nothing names `media.id`: no row of {@link NAMED_BY}, and no held work still to be decided. */
function unnamed() {
  const rows = NAMED_BY.map(
    ({ table, column }) => sql`
      NOT EXISTS (
        SELECT 1 FROM ${sql.table(table)} AS named
         WHERE named.tenant_id = media.tenant_id AND named.${sql.ref(column)} = media.id
      )`,
  );
  return sql<boolean>`
    ${sql.join(rows, sql` AND `)}
    AND NOT EXISTS (
      SELECT 1 FROM held_operations AS held
       WHERE held.tenant_id = media.tenant_id
         AND held.status IN ('waiting', 'deciding')
         AND strpos(held.op::text, media.id::text) > 0
    )`;
}

/**
 * Forget this tenant's uploaded items that nothing names: a photo a form had read (docs/ai.md) that
 * nobody saved. Only one with a reading kept: any other may belong to a chat message still waiting
 * on a shared phone for its own sender to sign in, which the device syncing for others does not
 * show. Only one complete for {@link UNNAMED_MEDIA_MS}, from a device that has synced since it
 * would have let its own copy go, so no change naming one is still on its way. Returns the files to
 * delete once this has committed. Runs when a new reading is kept.
 */
export async function sweepUnnamedMedia(
  db: TenantDb,
  tenantId: string,
  now: number,
): Promise<string[]> {
  // Judged and deleted in one statement, so nothing is deleted on an earlier look.
  const gone = await sql<{ id: string; storageKey: string | null }>`
    DELETE FROM media
     WHERE tenant_id = ${tenantId}
       AND id IN (
         SELECT media.id
           FROM media
           JOIN devices ON devices.id = media.device_id
          WHERE media.tenant_id = ${tenantId}
            AND media.status = 'complete'
            AND media.completed_at < ${String(now - UNNAMED_MEDIA_MS)}
            AND devices.last_sync_at > media.completed_at + ${String(DEVICE_LET_GO_MS)}::bigint
            AND EXISTS (
              SELECT 1 FROM ai_reads
               WHERE ai_reads.tenant_id = media.tenant_id AND ai_reads.media_id = media.id
            )
            AND ${unnamed()}
          LIMIT ${SWEEP_BATCH}
       )
    RETURNING id, storage_key AS "storageKey"
  `.execute(db);
  if (gone.rows.length === 0) return [];
  await db
    .deleteFrom('aiReads')
    .where('tenantId', '=', tenantId)
    .where(
      'mediaId',
      'in',
      gone.rows.map((row) => row.id),
    )
    .execute();
  return gone.rows.flatMap((row) => (row.storageKey === null ? [] : [row.storageKey]));
}

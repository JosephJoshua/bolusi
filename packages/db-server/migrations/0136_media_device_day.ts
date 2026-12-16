// A device's uploads by when they started: the server sums one device's day of uploads at every
// init (apps/server routes/media.ts DEVICE_DAILY_UPLOAD_BYTES), which must not scan the tenant.
import { sql, type Kysely } from 'kysely';

export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`CREATE INDEX idx_media_device_created ON media (tenant_id, device_id, created_at)`.execute(
    db,
  );
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`DROP INDEX idx_media_device_created`.execute(db);
}

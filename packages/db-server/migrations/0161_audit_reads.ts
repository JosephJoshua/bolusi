// "Riwayat perubahan" (apps/server routes/audit.ts) reads the log newest first by store, by person
// and by record, and a record's payments by the document they are for; none of it may scan a
// tenant's whole log.
import { sql, type Kysely } from 'kysely';

export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
    CREATE INDEX idx_operations_store_time
      ON operations (tenant_id, store_id, timestamp_ms DESC, id DESC)
  `.execute(db);
  await sql`
    CREATE INDEX idx_operations_user_time
      ON operations (tenant_id, user_id, timestamp_ms DESC, id DESC)
  `.execute(db);
  await sql`
    CREATE INDEX idx_operations_document
      ON operations (tenant_id, (payload -> 'document' ->> 'id'))
  `.execute(db);
  await sql`
    CREATE INDEX idx_refused_operations_time
      ON refused_operations (tenant_id, received_at DESC, id DESC)
  `.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`DROP INDEX idx_refused_operations_time`.execute(db);
  await sql`DROP INDEX idx_operations_document`.execute(db);
  await sql`DROP INDEX idx_operations_user_time`.execute(db);
  await sql`DROP INDEX idx_operations_store_time`.execute(db);
}

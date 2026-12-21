// "Riwayat perubahan" of an item reads its stock moves too (taken, counted, received), found by the
// item they name; that read may not scan a tenant's whole log.
import { sql, type Kysely } from 'kysely';

export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
    CREATE INDEX idx_operations_item
      ON operations (tenant_id, (payload ->> 'itemId'))
  `.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`DROP INDEX idx_operations_item`.execute(db);
}

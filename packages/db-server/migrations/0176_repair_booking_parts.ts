// A booking names the sparepart its repair needs (product-scope.md, "Bookings and the technician
// queue"). Mirrors client migration 121.
import { sql, type Kysely } from 'kysely';

export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
    ALTER TABLE repair_bookings
      ADD COLUMN part_item_id uuid,
      ADD COLUMN part_name    text
  `.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`
    ALTER TABLE repair_bookings
      DROP COLUMN part_item_id,
      DROP COLUMN part_name
  `.execute(db);
}

// The photo a damaged part came back with (owner decision 2026-12-09). Mirrors client migration 69:
// a technician's put-back into Rusak carries a note or a photo, which Perlu dicek shows the owner.
// Null for every movement without one.
import { sql, type Kysely } from 'kysely';

export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`ALTER TABLE inventory_movements ADD COLUMN photo_json text`.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`ALTER TABLE inventory_movements DROP COLUMN photo_json`.execute(db);
}

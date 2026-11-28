// An opname count is of a part's usable stock or of its Rusak pieces. Mirrors client migration 41.
// Every count until now was of the usable stock.
import { sql, type Kysely } from 'kysely';

export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`ALTER TABLE inventory_opname_counts ADD COLUMN place text NOT NULL DEFAULT 'stock'`.execute(
    db,
  );
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`ALTER TABLE inventory_opname_counts DROP COLUMN place`.execute(db);
}

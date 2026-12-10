// Exact unit costs (owner decision 2026-12-10): what all the pieces of a receipt cost, when its
// bill's ongkir does not split into whole rupiah a piece. Null reads as the price a piece times the
// pieces. Mirrors client migration 82.
import { sql, type Kysely } from 'kysely';

export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`ALTER TABLE inventory_costs ADD COLUMN total_cost bigint`.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`ALTER TABLE inventory_costs DROP COLUMN total_cost`.execute(db);
}

// The bill wins over a price typed at receiving (Joseph 2026-12-10): when a delivery's price is
// replaced, its cost row keeps the price it replaced and who gave it, so the owner sees both in
// Perlu dicek. Mirrors client migration 83.
import { sql, type Kysely } from 'kysely';

export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`ALTER TABLE inventory_costs ADD COLUMN replaced_cost bigint`.execute(db);
  await sql`ALTER TABLE inventory_costs ADD COLUMN replaced_by uuid`.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`ALTER TABLE inventory_costs DROP COLUMN replaced_by`.execute(db);
  await sql`ALTER TABLE inventory_costs DROP COLUMN replaced_cost`.execute(db);
}

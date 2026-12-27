// What the staff keep in mind about a customer. Mirrors client migration 150.
import { sql, type Kysely } from 'kysely';

export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`ALTER TABLE repair_customers ADD COLUMN note text`.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`ALTER TABLE repair_customers DROP COLUMN note`.execute(db);
}

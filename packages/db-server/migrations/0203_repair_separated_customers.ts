// Which record a customer separated again was joined into, so a sale saved offline before hearing of
// it keeps that record's terms. Mirrors client migration 136.
import { sql, type Kysely } from 'kysely';

export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`ALTER TABLE repair_customers ADD COLUMN separated_from uuid`.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`ALTER TABLE repair_customers DROP COLUMN separated_from`.execute(db);
}

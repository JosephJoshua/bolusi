// A customer recorded twice (product-scope.md, "Customers, loyalty and optional payroll extras"): the
// record they are kept under. Mirrors client migration 124.
import { sql, type Kysely } from 'kysely';

export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`ALTER TABLE repair_customers ADD COLUMN joined_into uuid`.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`ALTER TABLE repair_customers DROP COLUMN joined_into`.execute(db);
}

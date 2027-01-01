// Who took the cash for repair supplies (product-scope.md, "Supplies for repair work"). Mirrors client
// migration 164.
import { sql, type Kysely } from 'kysely';

export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`ALTER TABLE money_entries ADD COLUMN taken_by uuid`.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`ALTER TABLE money_entries DROP COLUMN taken_by`.execute(db);
}

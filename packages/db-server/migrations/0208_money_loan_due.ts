// A loan's monthly instalment and the day it is due, in the owners' book (product-scope.md,
// "Loan instalments"). Mirrors client migration 140.
import { sql, type Kysely } from 'kysely';

export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`ALTER TABLE money_owner_entries ADD COLUMN due_day integer`.execute(db);
  await sql`ALTER TABLE money_owner_entries ADD COLUMN installment bigint`.execute(db);
  await sql`ALTER TABLE money_owner_entries ADD COLUMN due_from text`.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`ALTER TABLE money_owner_entries DROP COLUMN due_from`.execute(db);
  await sql`ALTER TABLE money_owner_entries DROP COLUMN installment`.execute(db);
  await sql`ALTER TABLE money_owner_entries DROP COLUMN due_day`.execute(db);
}

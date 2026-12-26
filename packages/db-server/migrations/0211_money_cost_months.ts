// Costs that cover several months (product-scope.md, "Biaya rutin"): the months a store cost pays
// for, and how many months apart a regular cost is paid. Mirrors client migration 143.
import { sql, type Kysely } from 'kysely';

export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`ALTER TABLE money_entries
    ADD COLUMN cost_from text,
    ADD COLUMN cost_months integer`.execute(db);
  await sql`ALTER TABLE money_recurring_costs
    ADD COLUMN every_months integer NOT NULL DEFAULT 1,
    ADD COLUMN due_month text`.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`ALTER TABLE money_recurring_costs DROP COLUMN due_month, DROP COLUMN every_months`.execute(
    db,
  );
  await sql`ALTER TABLE money_entries DROP COLUMN cost_months, DROP COLUMN cost_from`.execute(db);
}

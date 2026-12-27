// A mistyped servisan price put right (product-scope.md, "Correcting a mistyped servisan price"). A
// corrected line counts at its new amount and keeps the one it was first agreed at, with all that
// corrections took off it, which a discount limit counts. Mirrors client migration 149.
import { sql, type Kysely } from 'kysely';

export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
    ALTER TABLE repair_quote_lines
      ADD COLUMN typed_amount bigint,
      ADD COLUMN lowered_by bigint
  `.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`
    ALTER TABLE repair_quote_lines DROP COLUMN typed_amount, DROP COLUMN lowered_by
  `.execute(db);
}

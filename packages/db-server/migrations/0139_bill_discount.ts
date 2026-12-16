// "Diskon nota" (docs/ai.md, product-scope.md "Belanja"): the discount a supplier takes off a whole
// nota. A bill's `charges` already holds what the nota adds to its parts, so the discount is inside
// it; this column keeps it apart to show. Mirrors client migration 103.
import { sql, type Kysely } from 'kysely';

export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`ALTER TABLE purchasing_bills ADD COLUMN discount bigint NOT NULL DEFAULT 0`.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`ALTER TABLE purchasing_bills DROP COLUMN discount`.execute(db);
}

// The PPh 21 held back from a THR or bonus handed over once its year was settled (docs/product-scope.md
// "Staff pay"); null while the next pay counts it. Mirrors client migration 151.
import { sql, type Kysely } from 'kysely';

export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`ALTER TABLE pay_extras ADD COLUMN pph21 bigint`.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`ALTER TABLE pay_extras DROP COLUMN pph21`.execute(db);
}

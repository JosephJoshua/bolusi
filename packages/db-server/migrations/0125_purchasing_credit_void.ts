// A supplier's credit note entered wrong can be voided by an owner, with why
// (purchasing.supplier_credit_voided): the credit keeps who voided it, when and why. Mirrors client
// migration 92.
import { sql, type Kysely } from 'kysely';

export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`ALTER TABLE purchasing_credits ADD COLUMN voided_at bigint`.execute(db);
  await sql`ALTER TABLE purchasing_credits ADD COLUMN voided_by uuid`.execute(db);
  await sql`ALTER TABLE purchasing_credits ADD COLUMN void_reason text`.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`ALTER TABLE purchasing_credits DROP COLUMN void_reason`.execute(db);
  await sql`ALTER TABLE purchasing_credits DROP COLUMN voided_by`.execute(db);
  await sql`ALTER TABLE purchasing_credits DROP COLUMN voided_at`.execute(db);
}

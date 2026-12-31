// The bank account a QRIS code or card machine pays into, and whether a bank account takes transfers
// from customers itself (owner decision 2026-12-31): 0 for one kept only for what its QRIS and card
// machines pay in. `paid_into` is null while nobody said. Mirrors client migration 159.
import { sql, type Kysely } from 'kysely';

export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
    ALTER TABLE money_accounts
      ADD COLUMN paid_into uuid,
      ADD COLUMN takes_transfers integer NOT NULL DEFAULT 1
  `.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`
    ALTER TABLE money_accounts DROP COLUMN takes_transfers, DROP COLUMN paid_into
  `.execute(db);
}

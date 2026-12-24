// Money moved between the store's bank accounts, and the bank's charge for a move ("Pindah dari
// rekening", owner decision 2026-12-24). Mirrors client migration 131.
import { sql, type Kysely } from 'kysely';

export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
    ALTER TABLE money_owner_entries
      ADD COLUMN to_account text,
      ADD COLUMN move_id uuid
  `.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`
    ALTER TABLE money_owner_entries DROP COLUMN to_account, DROP COLUMN move_id
  `.execute(db);
}

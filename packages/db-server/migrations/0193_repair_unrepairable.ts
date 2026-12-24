// A servisan its technician could not repair (product-scope.md, "Tidak dapat diperbaiki"): why, on the
// servisan itself, and the store's fee for it beside its two cancellation fees (nothing until the
// owner sets one). Mirrors client migration 126.
import { sql, type Kysely } from 'kysely';

export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`ALTER TABLE repair_tickets ADD COLUMN unrepairable_reason text`.execute(db);
  await sql`ALTER TABLE repair_store_cancel_fees ADD COLUMN unrepairable bigint NOT NULL DEFAULT 0`.execute(
    db,
  );
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`ALTER TABLE repair_store_cancel_fees DROP COLUMN unrepairable`.execute(db);
  await sql`ALTER TABLE repair_tickets DROP COLUMN unrepairable_reason`.execute(db);
}

// Xendit is no longer part of Bolusi (owner decision 2026-12-31): its connections, with their sealed
// keys, the QRs it made and the lookup that followed them go. The payments it confirmed are ordinary
// `money_entries` and stay. Going back down brings the tables back empty.
import { sql, type Kysely } from 'kysely';

import { up as addTables } from './0026_qris.js';
import { up as addCancelAndSweep } from './0037_qris_cancel_and_sweep.js';

export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`DROP FUNCTION qris_find_unpaid_charges(bigint, bigint)`.execute(db);
  await sql`DROP TABLE qris_charges`.execute(db);
  await sql`DROP TABLE qris_connections`.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await addTables(db);
  await addCancelAndSweep(db);
  await sql`ALTER TABLE qris_charges ADD COLUMN fee bigint`.execute(db);
}

// "Biaya bank" (owner decision 2026-12-24): what a bank keeps of each QRIS and card machine's
// payments, as the owner set it from a day on (mirrors client migration 130), and what Xendit says
// it kept of each QR payment.
import { sql, type Kysely } from 'kysely';

import { secureTenantTable } from '../src/schema/security.js';

export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
    CREATE TABLE money_fee_rates (
      id         uuid PRIMARY KEY,
      tenant_id  uuid NOT NULL REFERENCES tenants(id),
      store_id   uuid REFERENCES stores(id),
      account_id uuid NOT NULL,
      percent    integer NOT NULL,
      free_up_to bigint NOT NULL,
      from_day   text NOT NULL,
      set_by     uuid NOT NULL,
      set_at     bigint NOT NULL
    )
  `.execute(db);
  await sql`CREATE INDEX idx_money_fee_rates_account ON money_fee_rates (account_id, set_at)`.execute(
    db,
  );
  await secureTenantTable(db, 'money_fee_rates');
  await sql`ALTER TABLE qris_charges ADD COLUMN fee bigint`.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`ALTER TABLE qris_charges DROP COLUMN fee`.execute(db);
  await sql`DROP TABLE money_fee_rates`.execute(db);
}

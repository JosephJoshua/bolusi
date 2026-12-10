// PPh 21 in Bayar gaji (owner decision 2026-12-09): optional for the business, off unless the main
// owner turns it on. One setting for the business, each person's PTKP status at a store, and on
// every payout the tax held back and the gross and JHT/JP it was counted on (for the A1 year).
// Mirrors client migration 74.
import { sql, type Kysely } from 'kysely';

import { secureTenantTable } from '../src/schema/security.js';

export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
    CREATE TABLE pay_tax_settings (
      id         uuid PRIMARY KEY,
      tenant_id  uuid NOT NULL REFERENCES tenants(id),
      enabled    integer NOT NULL,
      set_by     uuid NOT NULL,
      set_at     bigint NOT NULL
    )
  `.execute(db);
  await sql`CREATE INDEX idx_pay_tax_settings_tenant ON pay_tax_settings (tenant_id, set_at)`.execute(
    db,
  );
  await secureTenantTable(db, 'pay_tax_settings');
  await sql`
    CREATE TABLE pay_tax_terms (
      id         uuid PRIMARY KEY,
      tenant_id  uuid NOT NULL REFERENCES tenants(id),
      store_id   uuid NOT NULL REFERENCES stores(id),
      user_id    uuid NOT NULL,
      ptkp       text NOT NULL,
      set_by     uuid NOT NULL,
      set_at     bigint NOT NULL
    )
  `.execute(db);
  await sql`CREATE INDEX idx_pay_tax_terms_user ON pay_tax_terms (store_id, user_id, set_at)`.execute(
    db,
  );
  await secureTenantTable(db, 'pay_tax_terms');
  await sql`ALTER TABLE pay_payouts ADD COLUMN pph21 bigint NOT NULL DEFAULT 0`.execute(db);
  await sql`ALTER TABLE pay_payouts ADD COLUMN tax_gross bigint NOT NULL DEFAULT 0`.execute(db);
  await sql`ALTER TABLE pay_payouts ADD COLUMN tax_pension bigint NOT NULL DEFAULT 0`.execute(db);
  await sql`
    UPDATE permissions
    SET description = 'Can turn BPJS and PPh 21 on for the whole business and set BPJS rates.'
    WHERE id = 'pay.manage_payroll'
  `.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`
    UPDATE permissions
    SET description = 'Can turn BPJS on for the whole business and set its rates.'
    WHERE id = 'pay.manage_payroll'
  `.execute(db);
  await sql`ALTER TABLE pay_payouts DROP COLUMN tax_pension`.execute(db);
  await sql`ALTER TABLE pay_payouts DROP COLUMN tax_gross`.execute(db);
  await sql`ALTER TABLE pay_payouts DROP COLUMN pph21`.execute(db);
  await sql`DROP TABLE pay_tax_terms`.execute(db);
  await sql`DROP TABLE pay_tax_settings`.execute(db);
}

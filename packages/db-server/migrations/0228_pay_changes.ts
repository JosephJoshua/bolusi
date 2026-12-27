// What Gaji may still put right (docs/product-scope.md "Staff pay"): a commission correction taken
// away, someone's monthly kasbon cut changed for good, what they earned earlier in the year
// before PPh 21 was counted, and commission rates with a decimal. Mirrors client migration 153.
import { sql, type Kysely } from 'kysely';

import { secureTenantTable } from '../src/schema/security.js';

/** Commission rates may have a decimal: kept in whole tenths of a percent. */
const RATES = ['pay_terms', 'pay_store_rates', 'pay_store_sales_rates'] as const;

export async function up(db: Kysely<unknown>): Promise<void> {
  for (const table of RATES) {
    await sql`ALTER TABLE ${sql.table(table)} RENAME COLUMN commission_percent TO commission_tenths`.execute(
      db,
    );
    await sql`UPDATE ${sql.table(table)} SET commission_tenths = commission_tenths * 10`.execute(
      db,
    );
  }
  await sql`
    ALTER TABLE pay_adjustments
      ADD COLUMN voided_by uuid,
      ADD COLUMN voided_at bigint,
      ADD COLUMN void_reason text
  `.execute(db);
  await sql`
    CREATE TABLE pay_kasbon_cuts (
      id          uuid PRIMARY KEY,
      tenant_id   uuid NOT NULL REFERENCES tenants(id),
      store_id    uuid NOT NULL REFERENCES stores(id),
      user_id     uuid NOT NULL,
      installment bigint NOT NULL,
      set_by      uuid NOT NULL,
      set_at      bigint NOT NULL
    )
  `.execute(db);
  await sql`CREATE INDEX idx_pay_kasbon_cuts_user ON pay_kasbon_cuts (store_id, user_id, set_at)`.execute(
    db,
  );
  await secureTenantTable(db, 'pay_kasbon_cuts');
  await sql`
    CREATE TABLE pay_tax_openings (
      id        uuid PRIMARY KEY,
      tenant_id uuid NOT NULL REFERENCES tenants(id),
      store_id  uuid NOT NULL REFERENCES stores(id),
      user_id   uuid NOT NULL,
      year      text NOT NULL,
      months    integer NOT NULL,
      gross     bigint NOT NULL,
      pension   bigint NOT NULL,
      held      bigint NOT NULL,
      set_by    uuid NOT NULL,
      set_at    bigint NOT NULL
    )
  `.execute(db);
  await sql`CREATE INDEX idx_pay_tax_openings_user ON pay_tax_openings (store_id, user_id, year, set_at)`.execute(
    db,
  );
  await secureTenantTable(db, 'pay_tax_openings');
}

export async function down(db: Kysely<unknown>): Promise<void> {
  for (const table of RATES) {
    await sql`UPDATE ${sql.table(table)} SET commission_tenths = commission_tenths / 10`.execute(
      db,
    );
    await sql`ALTER TABLE ${sql.table(table)} RENAME COLUMN commission_tenths TO commission_percent`.execute(
      db,
    );
  }
  await sql`DROP TABLE pay_tax_openings`.execute(db);
  await sql`DROP TABLE pay_kasbon_cuts`.execute(db);
  await sql`
    ALTER TABLE pay_adjustments
      DROP COLUMN void_reason,
      DROP COLUMN voided_at,
      DROP COLUMN voided_by
  `.execute(db);
}

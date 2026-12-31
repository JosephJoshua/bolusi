// One limit per store on what a person spends on its costs in a day (product-scope.md, "Kas").
// Mirrors client migration 160.
//
// It replaces the limit on each drawer. A store starts from the default (Rp 500.000) until its owner
// sets this one.
import { sql, type Kysely } from 'kysely';

import { secureTenantTable } from '../src/schema/security.js';

export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
    CREATE TABLE money_cost_limits (
      store_id   uuid PRIMARY KEY REFERENCES stores(id),
      tenant_id  uuid NOT NULL REFERENCES tenants(id),
      amount     bigint NOT NULL CHECK (amount >= 0),
      updated_by uuid NOT NULL,
      updated_at bigint NOT NULL
    )
  `.execute(db);
  await secureTenantTable(db, 'money_cost_limits');
  await sql`ALTER TABLE money_accounts DROP COLUMN cash_out_limit`.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`ALTER TABLE money_accounts ADD COLUMN cash_out_limit bigint`.execute(db);
  await sql`DROP TABLE money_cost_limits`.execute(db);
}

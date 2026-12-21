// Recurring store costs (owner decision 2026-12-16): rent, electricity and the like remind the
// store each month from their due day until a cost is recorded for that month or an owner skips it.
// Mirrors client migration 111.
import { sql, type Kysely } from 'kysely';

import { secureTenantTable } from '../src/schema/security.js';

export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
    CREATE TABLE money_recurring_costs (
      id         uuid PRIMARY KEY,
      tenant_id  uuid NOT NULL REFERENCES tenants(id),
      store_id   uuid NOT NULL REFERENCES stores(id),
      name       text NOT NULL,
      category   text,
      amount     bigint NOT NULL,
      due_day    integer NOT NULL,
      active     integer NOT NULL,
      created_at bigint NOT NULL,
      updated_by uuid NOT NULL,
      updated_at bigint NOT NULL
    )
  `.execute(db);
  await sql`CREATE INDEX idx_money_recurring_costs_store ON money_recurring_costs (store_id)`.execute(
    db,
  );
  await secureTenantTable(db, 'money_recurring_costs');
  await sql`
    CREATE TABLE money_recurring_settled (
      id           uuid PRIMARY KEY,
      tenant_id    uuid NOT NULL REFERENCES tenants(id),
      store_id     uuid NOT NULL REFERENCES stores(id),
      recurring_id uuid NOT NULL,
      month        text NOT NULL,
      entry_id     uuid,
      settled_by   uuid NOT NULL,
      settled_at   bigint NOT NULL
    )
  `.execute(db);
  await sql`CREATE INDEX idx_money_recurring_settled_cost ON money_recurring_settled (recurring_id, month)`.execute(
    db,
  );
  await secureTenantTable(db, 'money_recurring_settled');
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`DROP TABLE money_recurring_settled`.execute(db);
  await sql`DROP TABLE money_recurring_costs`.execute(db);
}

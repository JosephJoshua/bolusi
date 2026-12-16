// Supplier warranty claims (owner decision 2026-12-16). Mirrors client migration 104.
// - Why parts went into Rusak (`inventory_movements.rusak_cause`): a supplier's fault, which the
//   store may claim back, or the store's own. Null for every other movement and for moves made
//   before the cause was asked.
// - How long a supplier answers for what it delivers (`purchasing_suppliers.warranty_days`), and a
//   part's own days, which win (`purchasing_item_warranties`).
// - How a return travels (`purchasing_return_tracking`) and its shipping paid from a drawer
//   (`purchasing_return_shipping`, keyed by the Kas record that paid it).
// What is claimable is worked out on read; nothing of it is stored.
import { sql, type Kysely } from 'kysely';

import { secureTenantTable } from '../src/schema/security.js';

export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`ALTER TABLE inventory_movements ADD COLUMN rusak_cause text`.execute(db);
  await sql`ALTER TABLE purchasing_suppliers ADD COLUMN warranty_days integer`.execute(db);
  await sql`
    CREATE TABLE purchasing_item_warranties (
      item_id    uuid PRIMARY KEY,
      tenant_id  uuid NOT NULL REFERENCES tenants(id),
      days       integer,
      updated_by uuid NOT NULL,
      updated_at bigint NOT NULL
    )
  `.execute(db);
  await secureTenantTable(db, 'purchasing_item_warranties');
  await sql`
    CREATE TABLE purchasing_return_tracking (
      return_id  uuid PRIMARY KEY,
      tenant_id  uuid NOT NULL REFERENCES tenants(id),
      store_id   uuid NOT NULL REFERENCES stores(id),
      courier    text,
      resi       text,
      photo_json text,
      updated_by uuid NOT NULL,
      updated_at bigint NOT NULL
    )
  `.execute(db);
  await secureTenantTable(db, 'purchasing_return_tracking');
  await sql`
    CREATE TABLE purchasing_return_shipping (
      id        uuid PRIMARY KEY,
      tenant_id uuid NOT NULL REFERENCES tenants(id),
      store_id  uuid NOT NULL REFERENCES stores(id),
      return_id uuid NOT NULL,
      amount    bigint NOT NULL,
      drawer    text NOT NULL,
      paid_by   uuid NOT NULL,
      paid_at   bigint NOT NULL
    )
  `.execute(db);
  await sql`CREATE INDEX idx_purchasing_return_shipping_return ON purchasing_return_shipping (store_id, return_id)`.execute(
    db,
  );
  await secureTenantTable(db, 'purchasing_return_shipping');
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`DROP TABLE purchasing_return_shipping`.execute(db);
  await sql`DROP TABLE purchasing_return_tracking`.execute(db);
  await sql`DROP TABLE purchasing_item_warranties`.execute(db);
  await sql`ALTER TABLE purchasing_suppliers DROP COLUMN warranty_days`.execute(db);
  await sql`ALTER TABLE inventory_movements DROP COLUMN rusak_cause`.execute(db);
}

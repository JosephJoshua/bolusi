// Smart reordering (inventory/reorder.ts, owner decision 2026-12-16): the owner's say over what
// Bolusi works out per store. Mirrors client migration 107.
//
// Only the owner's own numbers are rows: arrival days for a supply source (a supplier, or the store
// that sends), the store's "Pesan tiap", and where a part is restocked from. Setting them is
// `inventory.manage_items`.
import { sql, type Kysely } from 'kysely';

import { secureTenantTable } from '../src/schema/security.js';

export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
    CREATE TABLE inventory_arrival_days (
      store_id    uuid NOT NULL REFERENCES stores(id),
      source_kind text NOT NULL,
      source_id   uuid NOT NULL,
      tenant_id   uuid NOT NULL REFERENCES tenants(id),
      days        integer NOT NULL,
      updated_by  uuid NOT NULL,
      updated_at  bigint NOT NULL,
      PRIMARY KEY (store_id, source_kind, source_id)
    )
  `.execute(db);
  await secureTenantTable(db, 'inventory_arrival_days');
  await sql`
    CREATE TABLE inventory_order_every (
      store_id   uuid PRIMARY KEY REFERENCES stores(id),
      tenant_id  uuid NOT NULL REFERENCES tenants(id),
      days       integer NOT NULL,
      updated_by uuid NOT NULL,
      updated_at bigint NOT NULL
    )
  `.execute(db);
  await secureTenantTable(db, 'inventory_order_every');
  await sql`
    CREATE TABLE inventory_reorder_sources (
      store_id    uuid NOT NULL REFERENCES stores(id),
      item_id     uuid NOT NULL,
      tenant_id   uuid NOT NULL REFERENCES tenants(id),
      source_kind text NOT NULL,
      source_id   uuid NOT NULL,
      updated_by  uuid NOT NULL,
      updated_at  bigint NOT NULL,
      PRIMARY KEY (store_id, item_id)
    )
  `.execute(db);
  await secureTenantTable(db, 'inventory_reorder_sources');
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`DROP TABLE inventory_reorder_sources`.execute(db);
  await sql`DROP TABLE inventory_order_every`.execute(db);
  await sql`DROP TABLE inventory_arrival_days`.execute(db);
}

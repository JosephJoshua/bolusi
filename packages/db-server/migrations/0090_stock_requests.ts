// Permintaan barang (owner decision 2026-12-09). Mirrors client migration 66: a store's ask for parts
// from a Gudang or another store, until the asked store answers it with a Kiriman or declines it.
import { sql, type Kysely } from 'kysely';

import { secureTenantTable } from '../src/schema/security.js';

export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
    CREATE TABLE inventory_stock_requests (
      id            uuid PRIMARY KEY,
      tenant_id     uuid NOT NULL REFERENCES tenants(id),
      store_id      uuid NOT NULL REFERENCES stores(id),
      from_store_id uuid NOT NULL REFERENCES stores(id),
      lines_json    text NOT NULL,
      note          text,
      created_by    uuid NOT NULL,
      created_at    bigint NOT NULL,
      closed_as     text,
      closed_by     uuid,
      closed_at     bigint,
      close_reason  text,
      transfer_id   uuid
    )
  `.execute(db);
  await sql`CREATE INDEX idx_inventory_stock_requests_store ON inventory_stock_requests (store_id)`.execute(
    db,
  );
  await sql`CREATE INDEX idx_inventory_stock_requests_from ON inventory_stock_requests (from_store_id)`.execute(
    db,
  );
  await secureTenantTable(db, 'inventory_stock_requests');
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`DROP TABLE inventory_stock_requests`.execute(db);
}

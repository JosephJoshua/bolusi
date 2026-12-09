// Bayar ke Gudang (owner decision 2026-12-09). Mirrors client migration 64: money a store paid a
// Gudang for parts it sent at harga kirim. The paying store and the Gudang both hold it.
import { sql, type Kysely } from 'kysely';

import { secureTenantTable } from '../src/schema/security.js';

export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
    CREATE TABLE purchasing_gudang_payments (
      id          uuid PRIMARY KEY,
      tenant_id   uuid NOT NULL REFERENCES tenants(id),
      store_id    uuid NOT NULL REFERENCES stores(id),
      gudang_id   uuid NOT NULL REFERENCES stores(id),
      amount      bigint NOT NULL,
      source      text NOT NULL,
      reference   text,
      note        text,
      created_by  uuid NOT NULL,
      created_at  bigint NOT NULL,
      voided_by   uuid,
      voided_at   bigint,
      void_reason text
    )
  `.execute(db);
  await sql`CREATE INDEX idx_purchasing_gudang_payments_store ON purchasing_gudang_payments (store_id, gudang_id)`.execute(
    db,
  );
  await secureTenantTable(db, 'purchasing_gudang_payments');
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`DROP TABLE purchasing_gudang_payments`.execute(db);
}

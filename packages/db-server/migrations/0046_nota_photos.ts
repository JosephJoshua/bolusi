// Nota photos on purchase orders (docs/ai.md): a photo of the supplier's nota taken while receiving
// an order, kept as evidence and read by AI into the order's lines. Mirrors client migration 40.
import { sql, type Kysely } from 'kysely';

import { secureTenantTable } from '../src/schema/security.js';

export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
    CREATE TABLE purchasing_nota_photos (
      media_id     uuid PRIMARY KEY,
      tenant_id    uuid NOT NULL REFERENCES tenants(id),
      store_id     uuid NOT NULL REFERENCES stores(id),
      order_id     uuid NOT NULL,
      media_sha256 text NOT NULL,
      media_mime   text NOT NULL,
      captured_at  bigint NOT NULL,
      added_by     uuid NOT NULL,
      added_at     bigint NOT NULL
    )
  `.execute(db);
  await sql`CREATE INDEX idx_purchasing_nota_photos_order ON purchasing_nota_photos (order_id)`.execute(
    db,
  );
  await secureTenantTable(db, 'purchasing_nota_photos');
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`DROP TABLE purchasing_nota_photos`.execute(db);
}

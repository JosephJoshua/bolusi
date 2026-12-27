// Photos of filled count sheets (docs/ai.md): the paper a stock opname's counts were read from, kept
// with the opname. Mirrors client migration 157.
import { sql, type Kysely } from 'kysely';

import { secureTenantTable } from '../src/schema/security.js';

export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
    CREATE TABLE inventory_opname_sheet_photos (
      media_id     uuid PRIMARY KEY,
      tenant_id    uuid NOT NULL REFERENCES tenants(id),
      store_id     uuid NOT NULL REFERENCES stores(id),
      opname_id    uuid NOT NULL,
      sheet_id     uuid NOT NULL,
      media_sha256 text NOT NULL,
      media_mime   text NOT NULL,
      captured_at  bigint NOT NULL,
      added_by     uuid NOT NULL,
      added_at     bigint NOT NULL
    )
  `.execute(db);
  await sql`CREATE INDEX idx_inventory_opname_sheet_photos_opname ON inventory_opname_sheet_photos (opname_id)`.execute(
    db,
  );
  await secureTenantTable(db, 'inventory_opname_sheet_photos');
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`DROP TABLE inventory_opname_sheet_photos`.execute(db);
}

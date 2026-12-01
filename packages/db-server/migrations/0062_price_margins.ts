// The price list's margin check (docs/product-scope.md, "Repair price list"): the owner's minimum
// margin, and for each row the part the owner named for it and the part cost the owner last kept
// its price at. Mirrors client migration 52.
import { sql, type Kysely } from 'kysely';

import { secureTenantTable } from '../src/schema/security.js';

export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
    CREATE TABLE repair_price_margin (
      tenant_id  uuid PRIMARY KEY REFERENCES tenants(id),
      percent    integer,
      updated_by uuid NOT NULL,
      updated_at bigint NOT NULL
    )
  `.execute(db);
  await secureTenantTable(db, 'repair_price_margin');
  await sql`
    CREATE TABLE repair_price_parts (
      price_id   uuid PRIMARY KEY,
      tenant_id  uuid NOT NULL REFERENCES tenants(id),
      item_id    uuid,
      kept_cost  bigint,
      updated_by uuid NOT NULL,
      updated_at bigint NOT NULL
    )
  `.execute(db);
  await secureTenantTable(db, 'repair_price_parts');
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`DROP TABLE repair_price_parts`.execute(db);
  await sql`DROP TABLE repair_price_margin`.execute(db);
}

// Checking the phones in the store (product-scope.md, "Where each phone is"). Mirrors client
// migration 38.
//
// Staff walk the shelves and tick off each servisan's phone they find. A check is one row, and each
// phone it named one more: a phone the latest check of it did not find, still in the store, is
// flagged to Perlu dicek. Checking is the counter's, under `repair.handover`, so no permission is new.
import { sql, type Kysely } from 'kysely';

import { secureTenantTable } from '../src/schema/security.js';

export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
    CREATE TABLE repair_phone_checks (
      id         uuid PRIMARY KEY,
      tenant_id  uuid NOT NULL REFERENCES tenants(id),
      store_id   uuid NOT NULL REFERENCES stores(id),
      checked_by uuid NOT NULL,
      checked_at bigint NOT NULL,
      found      integer NOT NULL,
      missing    integer NOT NULL,
      shelf      integer NOT NULL
    )
  `.execute(db);
  await sql`CREATE INDEX idx_repair_phone_checks_store ON repair_phone_checks (store_id, checked_at)`.execute(
    db,
  );
  await secureTenantTable(db, 'repair_phone_checks');

  await sql`
    CREATE TABLE repair_phone_check_items (
      check_id   uuid NOT NULL,
      ticket_id  uuid NOT NULL,
      tenant_id  uuid NOT NULL REFERENCES tenants(id),
      store_id   uuid NOT NULL REFERENCES stores(id),
      found      integer NOT NULL,
      checked_at bigint NOT NULL,
      PRIMARY KEY (check_id, ticket_id)
    )
  `.execute(db);
  await sql`CREATE INDEX idx_repair_phone_check_items_ticket ON repair_phone_check_items (ticket_id, checked_at)`.execute(
    db,
  );
  await secureTenantTable(db, 'repair_phone_check_items');
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`DROP TABLE repair_phone_check_items`.execute(db);
  await sql`DROP TABLE repair_phone_checks`.execute(db);
}

// When a store is open each weekday and the dates it is closed (owner decision 2026-12-24).
// Mirrors client migration 128.
import { sql, type Kysely } from 'kysely';

import { secureTenantTable } from '../src/schema/security.js';

const DESCRIPTION =
  'Can set when the store is open, when customers are reminded or asked for a review, when a phone is flagged as not collected or late, and whether WhatsApp messages send by themselves.';
const DESCRIPTION_BEFORE =
  'Can set when customers are reminded about a phone and asked for a review, when a phone nobody collected is flagged, when unfinished work is late, and whether WhatsApp messages send by themselves.';

export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
    CREATE TABLE repair_store_hours (
      id        uuid PRIMARY KEY,
      tenant_id uuid NOT NULL REFERENCES tenants(id),
      store_id  uuid NOT NULL REFERENCES stores(id),
      week_json text NOT NULL,
      set_by    uuid NOT NULL,
      set_at    bigint NOT NULL
    )
  `.execute(db);
  await sql`CREATE INDEX idx_repair_store_hours_store ON repair_store_hours (store_id, set_at)`.execute(
    db,
  );
  await secureTenantTable(db, 'repair_store_hours');
  await sql`
    CREATE TABLE repair_store_closures (
      id         uuid PRIMARY KEY,
      tenant_id  uuid NOT NULL REFERENCES tenants(id),
      store_id   uuid NOT NULL REFERENCES stores(id),
      from_day   text NOT NULL,
      to_day     text NOT NULL,
      note       text,
      created_by uuid NOT NULL,
      created_at bigint NOT NULL,
      voided_by  uuid,
      voided_at  bigint
    )
  `.execute(db);
  await sql`CREATE INDEX idx_repair_store_closures_store ON repair_store_closures (store_id, from_day)`.execute(
    db,
  );
  await secureTenantTable(db, 'repair_store_closures');
  await sql`UPDATE permissions SET description = ${DESCRIPTION} WHERE id = 'repair.set_uncollected_days'`.execute(
    db,
  );
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`UPDATE permissions SET description = ${DESCRIPTION_BEFORE} WHERE id = 'repair.set_uncollected_days'`.execute(
    db,
  );
  await sql`DROP TABLE repair_store_closures`.execute(db);
  await sql`DROP TABLE repair_store_hours`.execute(db);
}

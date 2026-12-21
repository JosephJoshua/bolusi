// Bookings, "Janji servis" (product-scope.md, "Bookings and the technician queue"). Mirrors client
// migration 113.
import { sql, type Kysely } from 'kysely';

import { secureTenantTable } from '../src/schema/security.js';

export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
    CREATE TABLE repair_bookings (
      id                uuid PRIMARY KEY,
      tenant_id         uuid NOT NULL REFERENCES tenants(id),
      store_id          uuid NOT NULL REFERENCES stores(id),
      customer_name     text NOT NULL,
      customer_phone    text,
      device_brand      text NOT NULL,
      device_model      text NOT NULL,
      repair_types_json text NOT NULL,
      problem           text NOT NULL,
      slot_at           bigint NOT NULL,
      made_by           uuid NOT NULL,
      made_at           bigint NOT NULL,
      reminded_by       uuid,
      reminded_at       bigint,
      cancelled_by      uuid,
      cancelled_at      bigint,
      ticket_id         uuid,
      arrived_at        bigint
    )
  `.execute(db);
  await sql`CREATE INDEX idx_repair_bookings_slot ON repair_bookings (tenant_id, store_id, slot_at)`.execute(
    db,
  );
  await sql`CREATE INDEX idx_repair_bookings_ticket ON repair_bookings (ticket_id) WHERE ticket_id IS NOT NULL`.execute(
    db,
  );
  await secureTenantTable(db, 'repair_bookings');
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`DROP TABLE repair_bookings`.execute(db);
}

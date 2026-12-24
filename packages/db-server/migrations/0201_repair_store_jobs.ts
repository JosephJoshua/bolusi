// A repair done by another of the business's stores (product-scope.md, "Servis di luar"): one row
// per phone sent, held by both stores. The stores record on devices whose clocks differ, so either
// may write first and what the other says is filled in later: everything but the ids may be null.
// Mirrors client migration 134.
import { sql, type Kysely } from 'kysely';

import { secureTenantTable } from '../src/schema/security.js';

export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
    CREATE TABLE repair_store_jobs (
      id              uuid PRIMARY KEY,
      tenant_id       uuid NOT NULL REFERENCES tenants(id),
      store_id        uuid NOT NULL REFERENCES stores(id),
      to_store_id     uuid NOT NULL REFERENCES stores(id),
      ticket_id       uuid,
      ticket_number   text,
      device_brand    text,
      device_model    text,
      device_color    text,
      device_imei     text,
      device_passcode text,
      complaint       text,
      note            text,
      sent_by         uuid,
      sent_at         bigint,
      taken_ticket_id uuid,
      taken_by        uuid,
      taken_at        bigint,
      price           bigint,
      repaired        integer,
      returned_by     uuid,
      returned_at     bigint,
      closed_by       uuid,
      closed_at       bigint
    )
  `.execute(db);
  await sql`CREATE INDEX idx_repair_store_jobs_taken ON repair_store_jobs (taken_ticket_id)`.execute(
    db,
  );
  await sql`CREATE INDEX idx_repair_store_jobs_ticket ON repair_store_jobs (ticket_id)`.execute(db);
  await sql`CREATE INDEX idx_repair_store_jobs_to ON repair_store_jobs (to_store_id, sent_at)`.execute(
    db,
  );
  await secureTenantTable(db, 'repair_store_jobs');
  await sql`ALTER TABLE repair_outside_jobs ADD COLUMN store_job_id uuid`.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`ALTER TABLE repair_outside_jobs DROP COLUMN store_job_id`.execute(db);
  await sql`DROP TABLE repair_store_jobs`.execute(db);
}

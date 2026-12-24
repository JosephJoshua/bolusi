// What an outside technician asks for a repair (product-scope.md, "Servis di luar"): one row each
// time a phone comes back from one. The price is null until someone fills it in; what was paid on it
// is the store costs in Kas that name it. Mirrors client migration 133.
import { sql, type Kysely } from 'kysely';

import { secureTenantTable } from '../src/schema/security.js';

export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
    CREATE TABLE repair_outside_jobs (
      id         uuid PRIMARY KEY,
      tenant_id  uuid NOT NULL REFERENCES tenants(id),
      store_id   uuid NOT NULL REFERENCES stores(id),
      ticket_id  uuid NOT NULL,
      technician text NOT NULL,
      back_by    uuid NOT NULL,
      back_at    bigint NOT NULL,
      price      bigint
    )
  `.execute(db);
  await sql`CREATE INDEX idx_repair_outside_jobs_ticket ON repair_outside_jobs (ticket_id)`.execute(
    db,
  );
  await sql`CREATE INDEX idx_repair_outside_jobs_store ON repair_outside_jobs (store_id, back_at)`.execute(
    db,
  );
  await secureTenantTable(db, 'repair_outside_jobs');
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`DROP TABLE repair_outside_jobs`.execute(db);
}

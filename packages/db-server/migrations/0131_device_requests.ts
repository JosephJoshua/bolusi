// A person who does not set devices up asks for a browser as their own (the web back office); an
// owner approves or refuses it on Perangkat. `claim_hash` is the sha256 of the browser's secret,
// which collects the registration once approved. `device_id` names the device the browser will be:
// the registration made on approval, `registered_at` set once collected.
import { sql, type Kysely } from 'kysely';

import { secureTenantTable } from '../src/schema/security.js';

export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
    CREATE TABLE device_requests (
      id                 uuid PRIMARY KEY,
      tenant_id          uuid NOT NULL REFERENCES tenants(id),
      store_id           uuid NOT NULL REFERENCES stores(id),
      user_id            uuid NOT NULL REFERENCES users(id),
      device_id          uuid NOT NULL,
      device_name        text NOT NULL,
      signing_key_public text NOT NULL,
      platform           text NOT NULL,
      app_version        text NOT NULL,
      claim_hash         text NOT NULL UNIQUE,
      status             text NOT NULL CHECK (status IN ('pending', 'approved', 'refused')),
      requested_at       bigint NOT NULL,
      decided_by         uuid REFERENCES users(id),
      decided_at         bigint,
      registered_at      bigint
    )
  `.execute(db);
  await sql`CREATE INDEX idx_device_requests_open ON device_requests (tenant_id, store_id) WHERE status = 'pending'`.execute(
    db,
  );
  await secureTenantTable(db, 'device_requests');
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`DROP TABLE device_requests`.execute(db);
}

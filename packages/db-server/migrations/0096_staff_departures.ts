// Staff departures (owner decisions 2026-12-09): when a person stops working at a store, by being
// deactivated or moved to other stores, the server notes when and with which roles there.
//
// A shared device of a store whose last staff person left keeps what that person could read
// (sync/read-set.ts), rather than taking the owners' whole read set onto the counter. Only a store
// that never had staff counts its owners.
//
// The same row lets the owner take in work the person did there before leaving that reached the
// server only afterwards (oplog/steps/departed.ts): an op stamped inside the membership the row
// ends. `returned_at` closes the row when the person is back (reactivated, or added to the store
// again), so work stamped while they were out is never taken in.
//
// People deactivated before this migration get a row per store they are still at, at the time of
// their last deactivation in the audit log.
import { sql, type Kysely } from 'kysely';

import { secureTenantTable } from '../src/schema/security.js';

export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
    CREATE TABLE staff_departures (
      tenant_id   uuid NOT NULL REFERENCES tenants(id),
      id          uuid NOT NULL DEFAULT gen_random_uuid(),
      user_id     uuid NOT NULL REFERENCES users(id),
      store_id    uuid NOT NULL REFERENCES stores(id),
      left_at     bigint NOT NULL,
      role_ids    uuid[] NOT NULL,
      returned_at bigint,
      PRIMARY KEY (tenant_id, id),
      CHECK (returned_at IS NULL OR returned_at >= left_at)
    )
  `.execute(db);
  await sql`
    CREATE INDEX idx_staff_departures_store ON staff_departures (tenant_id, store_id, left_at DESC)
  `.execute(db);
  await sql`
    CREATE INDEX idx_staff_departures_user ON staff_departures (tenant_id, user_id, store_id)
  `.execute(db);
  await sql`
    INSERT INTO staff_departures (tenant_id, user_id, store_id, left_at, role_ids)
    SELECT u.tenant_id, u.id, us.store_id,
           COALESCE((SELECT max(a.at) FROM identity_audit a
                      WHERE a.tenant_id = u.tenant_id AND a.entity_id = u.id
                        AND a.action = 'user.deactivated'), 0),
           ARRAY(SELECT ur.role_id FROM user_roles ur
                  WHERE ur.user_id = u.id AND ur.store_id = us.store_id)
      FROM users u
      JOIN user_stores us ON us.user_id = u.id
     WHERE u.status = 'deactivated' AND NOT u.is_system
  `.execute(db);
  await secureTenantTable(db, 'staff_departures');
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`DROP TABLE staff_departures`.execute(db);
}

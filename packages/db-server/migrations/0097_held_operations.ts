// Work by someone who has since left the store (owner decision 2026-12-09). A pushed op refused only
// because its author was deactivated or moved away, and stamped inside the membership that ended
// (staff_departures), is refused as before and also kept here whole, signature and all, for the
// owner's Perlu dicek. The owner may take it in ("Terima"): the server then judges it again with
// its author as they were at the store, and logs it when every other rule passes. Or the owner
// turns it down ("Tolak"). Server only, no client mirror.
import { sql, type Kysely } from 'kysely';

import { secureTenantTable } from '../src/schema/security.js';

export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
    CREATE TABLE held_operations (
      tenant_id   uuid NOT NULL REFERENCES tenants(id),
      id          uuid NOT NULL,
      device_id   uuid NOT NULL REFERENCES devices(id),
      seq         bigint NOT NULL CHECK (seq >= 1),
      user_id     uuid NOT NULL REFERENCES users(id),
      store_id    uuid NOT NULL REFERENCES stores(id),
      type        text NOT NULL,
      entity_type text NOT NULL,
      entity_id   uuid NOT NULL,
      op_at       bigint NOT NULL,
      op          jsonb NOT NULL,
      held_at     bigint NOT NULL,
      status      text NOT NULL DEFAULT 'waiting'
                  CHECK (status IN ('waiting', 'accepted', 'declined', 'refused')),
      decided_by  uuid REFERENCES users(id),
      decided_at  bigint,
      reason      text,
      PRIMARY KEY (tenant_id, id),
      UNIQUE (device_id, seq),
      CHECK ((status = 'waiting') = (decided_at IS NULL))
    )
  `.execute(db);
  await sql`
    CREATE INDEX idx_held_operations_waiting ON held_operations (tenant_id, store_id)
     WHERE status = 'waiting'
  `.execute(db);
  await secureTenantTable(db, 'held_operations');
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`DROP TABLE held_operations`.execute(db);
}

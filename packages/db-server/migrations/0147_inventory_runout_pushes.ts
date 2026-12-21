// The morning run-out push (smart reordering, owner decision 2026-12-16): once a day, whoever buys
// for a store is told when a part there will run out before a new order could arrive. Server only,
// no client mirror.
//
// `inventory_runout_days` claims each business's morning, so a restart or a second server never
// tells twice. `inventory_runout_parts` keeps the parts each store was told about while they stay
// at risk, so a part is told once when it becomes at risk, not every morning.
import { sql, type Kysely } from 'kysely';

import { secureTenantTable } from '../src/schema/security.js';

export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
    CREATE TABLE inventory_runout_days (
      tenant_id uuid NOT NULL REFERENCES tenants(id),
      day       text NOT NULL,
      sent_at   bigint NOT NULL,
      PRIMARY KEY (tenant_id, day)
    )
  `.execute(db);
  await secureTenantTable(db, 'inventory_runout_days');
  await sql`
    CREATE TABLE inventory_runout_parts (
      store_id  uuid NOT NULL REFERENCES stores(id),
      item_id   uuid NOT NULL,
      tenant_id uuid NOT NULL REFERENCES tenants(id),
      told_at   bigint NOT NULL,
      PRIMARY KEY (store_id, item_id)
    )
  `.execute(db);
  await secureTenantTable(db, 'inventory_runout_parts');
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`DROP TABLE inventory_runout_parts`.execute(db);
  await sql`DROP TABLE inventory_runout_days`.execute(db);
}

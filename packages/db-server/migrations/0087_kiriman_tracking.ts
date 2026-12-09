// Kiriman tracking (owner decision 2026-12-09). Mirrors client migration 63: how a Kiriman travels,
// as its sender noted it (carrier, resi, boxes, the day it should arrive), one row per Kiriman.
import { sql, type Kysely } from 'kysely';

import { secureTenantTable } from '../src/schema/security.js';

export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
    CREATE TABLE inventory_transfer_tracking (
      transfer_id uuid PRIMARY KEY,
      tenant_id   uuid NOT NULL REFERENCES tenants(id),
      carrier     text,
      resi        text,
      boxes       integer,
      expected_on bigint,
      updated_by  uuid NOT NULL,
      updated_at  bigint NOT NULL
    )
  `.execute(db);
  await secureTenantTable(db, 'inventory_transfer_tracking');
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`DROP TABLE inventory_transfer_tracking`.execute(db);
}

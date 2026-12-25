// Pieces of a Kiriman the receiving store reported broken, with a photo, waiting for the sending
// owner to say who pays; the arrival the server writes when that is the receiver names the decision
// (`settlement_id`). And whether a Kiriman carries broken parts back to a Gudang (`place`). Mirrors
// client migration 138.
import { sql, type Kysely } from 'kysely';

import { secureTenantTable } from '../src/schema/security.js';

export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`ALTER TABLE inventory_transfers ADD COLUMN place text NOT NULL DEFAULT 'stock'`.execute(
    db,
  );
  await sql`ALTER TABLE inventory_transfer_arrivals ADD COLUMN settlement_id uuid`.execute(db);
  await sql`CREATE UNIQUE INDEX idx_inventory_transfer_arrivals_settlement ON inventory_transfer_arrivals (settlement_id) WHERE settlement_id IS NOT NULL`.execute(
    db,
  );
  await sql`
    CREATE TABLE inventory_transfer_damages (
      id           uuid PRIMARY KEY,
      tenant_id    uuid NOT NULL REFERENCES tenants(id),
      store_id     uuid NOT NULL REFERENCES stores(id),
      transfer_id  uuid NOT NULL,
      note         text,
      photo        text NOT NULL,
      user_id      uuid NOT NULL,
      at           bigint NOT NULL,
      withdrawn_by uuid,
      withdrawn_at bigint
    )
  `.execute(db);
  await sql`CREATE INDEX idx_inventory_transfer_damages_transfer ON inventory_transfer_damages (transfer_id)`.execute(
    db,
  );
  await secureTenantTable(db, 'inventory_transfer_damages');
  await sql`
    CREATE TABLE inventory_transfer_damage_lines (
      damage_id   uuid NOT NULL,
      position    integer NOT NULL,
      tenant_id   uuid NOT NULL REFERENCES tenants(id),
      transfer_id uuid NOT NULL,
      item_id     uuid NOT NULL,
      qty         integer NOT NULL,
      PRIMARY KEY (damage_id, position)
    )
  `.execute(db);
  await sql`CREATE INDEX idx_inventory_transfer_damage_lines_transfer ON inventory_transfer_damage_lines (transfer_id)`.execute(
    db,
  );
  await secureTenantTable(db, 'inventory_transfer_damage_lines');
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`DROP TABLE inventory_transfer_damage_lines`.execute(db);
  await sql`DROP TABLE inventory_transfer_damages`.execute(db);
  await sql`ALTER TABLE inventory_transfer_arrivals DROP COLUMN settlement_id`.execute(db);
  await sql`ALTER TABLE inventory_transfers DROP COLUMN place`.execute(db);
}

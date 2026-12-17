// Titip jual (product-scope.md, "Supplier warranty claims and Titip jual", 2026-12-16): goods a
// supplier leaves at a store, paid only as they are gone. Mirrors client migration 107.
//
// - `inventory_items.consignment_supplier_id`: whose goods an item is, for everyone who reads stock.
// - `inventory_consignment_terms`: that supplier and the payout a piece, each change with when it
//   took effect. A cost, read with "Lihat harga beli".
// - `purchasing_consignment_moves` and their lines: each visit that left pieces or took them back.
// - `inventory_movement_owners`: whose goods each stock movement was when the server judged it
//   (null: the business's own), so no device clock decides what is owed.
// - `purchasing_payments.consignment`: money paid through "Bayar titip jual".
//
// "Atur titip jual" is seeded and granted to the owners' system-default roles of existing tenants,
// as provisioning gives new tenants.
import { sql, type Kysely } from 'kysely';

import { secureTenantTable } from '../src/schema/security.js';

const PERMISSION = {
  id: 'inventory.set_consignment',
  action: 'set_consignment',
  description:
    "Can make an item one supplier's Titip jual (consignment) and set what a piece pays that supplier.",
} as const;
const OWNER_ROLES = ['main_owner', 'store_owner'] as const;

export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`ALTER TABLE inventory_items ADD COLUMN consignment_supplier_id uuid`.execute(db);
  await sql`
    CREATE INDEX idx_inventory_items_consignment ON inventory_items (tenant_id, consignment_supplier_id)
     WHERE consignment_supplier_id IS NOT NULL
  `.execute(db);
  await sql`
    CREATE TABLE inventory_consignment_terms (
      id          uuid NOT NULL PRIMARY KEY,
      tenant_id   uuid NOT NULL REFERENCES tenants(id),
      item_id     uuid NOT NULL,
      supplier_id uuid,
      payout      bigint,
      set_by      uuid NOT NULL,
      set_at      bigint NOT NULL
    )
  `.execute(db);
  await sql`CREATE INDEX idx_inventory_consignment_terms_item ON inventory_consignment_terms (tenant_id, item_id, set_at)`.execute(
    db,
  );
  await secureTenantTable(db, 'inventory_consignment_terms');
  await sql`
    CREATE TABLE inventory_movement_owners (
      movement_id uuid NOT NULL PRIMARY KEY,
      tenant_id   uuid NOT NULL REFERENCES tenants(id),
      store_id    uuid NOT NULL REFERENCES stores(id),
      item_id     uuid NOT NULL,
      supplier_id uuid
    )
  `.execute(db);
  await sql`CREATE INDEX idx_inventory_movement_owners_item ON inventory_movement_owners (tenant_id, item_id, store_id)`.execute(
    db,
  );
  await secureTenantTable(db, 'inventory_movement_owners');
  await sql`ALTER TABLE purchasing_payments ADD COLUMN consignment integer NOT NULL DEFAULT 0`.execute(
    db,
  );
  await sql`
    CREATE TABLE purchasing_consignment_moves (
      id          uuid NOT NULL PRIMARY KEY,
      tenant_id   uuid NOT NULL REFERENCES tenants(id),
      store_id    uuid NOT NULL REFERENCES stores(id),
      supplier_id uuid NOT NULL,
      direction   text NOT NULL CHECK (direction IN ('in', 'out')),
      label       text NOT NULL,
      note        text,
      user_id     uuid NOT NULL,
      at          bigint NOT NULL
    )
  `.execute(db);
  await sql`CREATE INDEX idx_purchasing_consignment_moves_supplier ON purchasing_consignment_moves (store_id, supplier_id, at)`.execute(
    db,
  );
  await secureTenantTable(db, 'purchasing_consignment_moves');
  await sql`
    CREATE TABLE purchasing_consignment_move_lines (
      move_id   uuid NOT NULL,
      position  integer NOT NULL,
      tenant_id uuid NOT NULL REFERENCES tenants(id),
      item_id   uuid NOT NULL,
      qty       integer NOT NULL,
      place     text NOT NULL,
      PRIMARY KEY (move_id, position)
    )
  `.execute(db);
  await secureTenantTable(db, 'purchasing_consignment_move_lines');
  await sql`
    INSERT INTO permissions (id, module, action, scope, description, is_dangerous)
    VALUES (${PERMISSION.id}, 'inventory', ${PERMISSION.action}, 'store', ${PERMISSION.description},
      true)
    ON CONFLICT (id) DO UPDATE SET
      module = EXCLUDED.module, action = EXCLUDED.action, scope = EXCLUDED.scope,
      description = EXCLUDED.description, is_dangerous = EXCLUDED.is_dangerous
  `.execute(db);
  for (const role of OWNER_ROLES) {
    await sql`
      INSERT INTO role_permissions (role_id, permission_id, tenant_id)
      SELECT id, ${PERMISSION.id}, tenant_id FROM roles WHERE name = ${role} AND is_system_default
      ON CONFLICT DO NOTHING
    `.execute(db);
  }
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`DELETE FROM role_permissions WHERE permission_id = ${PERMISSION.id}`.execute(db);
  await sql`DELETE FROM permissions WHERE id = ${PERMISSION.id}`.execute(db);
  await sql`DROP TABLE purchasing_consignment_move_lines`.execute(db);
  await sql`DROP TABLE purchasing_consignment_moves`.execute(db);
  await sql`ALTER TABLE purchasing_payments DROP COLUMN consignment`.execute(db);
  await sql`DROP TABLE inventory_movement_owners`.execute(db);
  await sql`DROP TABLE inventory_consignment_terms`.execute(db);
  await sql`DROP INDEX idx_inventory_items_consignment`.execute(db);
  await sql`ALTER TABLE inventory_items DROP COLUMN consignment_supplier_id`.execute(db);
}

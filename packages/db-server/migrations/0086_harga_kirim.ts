// Harga kirim at a Gudang (owner decision 2026-12-09). Mirrors client migration 62: the Gudang's
// markup per category, and an owner's price per part on a Kiriman, both kept at the Gudang.
//
// "Atur harga kirim" is seeded and granted to the owners' system-default roles of existing tenants,
// as provisioning gives new tenants.
import { sql, type Kysely } from 'kysely';

import { secureTenantTable } from '../src/schema/security.js';

const PERMISSION = {
  id: 'inventory.set_shipping_price',
  action: 'set_shipping_price',
  description:
    "Can set the Gudang's markup per category and a Kiriman's price per part: what the stores it sends to pay for them.",
} as const;
const OWNER_ROLES = ['main_owner', 'store_owner'] as const;

export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
    CREATE TABLE inventory_markups (
      store_id    uuid NOT NULL REFERENCES stores(id),
      category_id uuid NOT NULL,
      tenant_id   uuid NOT NULL REFERENCES tenants(id),
      percent     integer NOT NULL,
      updated_by  uuid NOT NULL,
      updated_at  bigint NOT NULL,
      PRIMARY KEY (store_id, category_id)
    )
  `.execute(db);
  await secureTenantTable(db, 'inventory_markups');
  await sql`
    CREATE TABLE inventory_transfer_prices (
      transfer_id uuid NOT NULL,
      item_id     uuid NOT NULL,
      tenant_id   uuid NOT NULL REFERENCES tenants(id),
      store_id    uuid NOT NULL REFERENCES stores(id),
      unit_price  bigint NOT NULL,
      updated_by  uuid NOT NULL,
      updated_at  bigint NOT NULL,
      PRIMARY KEY (transfer_id, item_id)
    )
  `.execute(db);
  await secureTenantTable(db, 'inventory_transfer_prices');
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
  await sql`DROP TABLE inventory_transfer_prices`.execute(db);
  await sql`DROP TABLE inventory_markups`.execute(db);
}

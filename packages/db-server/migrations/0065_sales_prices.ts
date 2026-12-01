// Sell prices per price category: the business's list and each store's own (product-scope.md,
// "POS: selling goods"). Mirrors client migration 54.
//
// The permissions are seeded here and granted to the system-default roles of existing tenants as
// the presets hold them (role-abilities.ts), as provisioning grants them to new ones.
import { sql, type Kysely } from 'kysely';

import { secureTenantTable } from '../src/schema/security.js';

const PERMISSIONS = [
  {
    id: 'sales.read',
    action: 'read',
    scope: 'store',
    isDangerous: false,
    description:
      'Can see the price categories, sell prices and which category each customer buys at.',
    roles: [],
  },
  {
    id: 'sales.set_prices',
    action: 'set_prices',
    scope: 'tenant',
    isDangerous: true,
    description: "Can set the sell prices on the business's list.",
    roles: ['main_owner'],
  },
  {
    id: 'sales.set_store_prices',
    action: 'set_store_prices',
    scope: 'store',
    isDangerous: true,
    description: "Can set the store's own sell prices apart from the business's list.",
    roles: ['main_owner', 'store_owner'],
  },
] as const;

export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
    CREATE TABLE sales_prices (
      tenant_id   uuid NOT NULL REFERENCES tenants(id),
      item_id     uuid NOT NULL,
      category_id uuid NOT NULL,
      price       bigint NOT NULL,
      set_by      uuid NOT NULL,
      set_at      bigint NOT NULL,
      PRIMARY KEY (tenant_id, item_id, category_id)
    )
  `.execute(db);
  await secureTenantTable(db, 'sales_prices');

  await sql`
    CREATE TABLE sales_store_prices (
      tenant_id   uuid NOT NULL REFERENCES tenants(id),
      store_id    uuid NOT NULL REFERENCES stores(id),
      item_id     uuid NOT NULL,
      category_id uuid NOT NULL,
      price       bigint NOT NULL,
      set_by      uuid NOT NULL,
      set_at      bigint NOT NULL,
      PRIMARY KEY (tenant_id, store_id, item_id, category_id)
    )
  `.execute(db);
  await sql`CREATE INDEX idx_sales_store_prices_store ON sales_store_prices (store_id, item_id)`.execute(
    db,
  );
  await secureTenantTable(db, 'sales_store_prices');

  for (const permission of PERMISSIONS) {
    await sql`
      INSERT INTO permissions (id, module, action, scope, description, is_dangerous)
      VALUES (${permission.id}, 'sales', ${permission.action}, ${permission.scope},
        ${permission.description}, ${permission.isDangerous})
      ON CONFLICT (id) DO UPDATE SET
        module = EXCLUDED.module, action = EXCLUDED.action, scope = EXCLUDED.scope,
        description = EXCLUDED.description, is_dangerous = EXCLUDED.is_dangerous
    `.execute(db);
    for (const role of permission.roles) {
      await sql`
        INSERT INTO role_permissions (role_id, permission_id, tenant_id)
        SELECT id, ${permission.id}, tenant_id FROM roles WHERE name = ${role} AND is_system_default
        ON CONFLICT DO NOTHING
      `.execute(db);
    }
  }
}

export async function down(db: Kysely<unknown>): Promise<void> {
  for (const id of ['sales.set_prices', 'sales.set_store_prices']) {
    await sql`DELETE FROM role_permissions WHERE permission_id = ${id}`.execute(db);
    await sql`DELETE FROM permissions WHERE id = ${id}`.execute(db);
  }
  for (const table of ['sales_store_prices', 'sales_prices']) {
    await sql`DROP TABLE ${sql.table(table)}`.execute(db);
  }
}

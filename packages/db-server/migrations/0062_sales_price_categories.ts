// Price categories and each customer's category and bon limit (product-scope.md, "POS: selling
// goods"). Mirrors client migration 52.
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
    description: 'Can see the price categories and which category each customer buys at.',
    roles: ['main_owner', 'store_owner', 'manager', 'cashier'],
  },
  {
    id: 'sales.manage_categories',
    action: 'manage_categories',
    scope: 'tenant',
    isDangerous: true,
    description: 'Can set the price categories and their default bon limits.',
    roles: ['main_owner'],
  },
  {
    id: 'sales.set_customer_category',
    action: 'set_customer_category',
    scope: 'store',
    isDangerous: true,
    description: 'Can put a customer in a price category such as Reseller or Grosir.',
    roles: ['main_owner', 'store_owner', 'manager'],
  },
  {
    id: 'sales.set_bon_limit',
    action: 'set_bon_limit',
    scope: 'store',
    isDangerous: true,
    description: 'Can give a customer their own bon limit.',
    roles: ['main_owner', 'store_owner'],
  },
] as const;

export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
    CREATE TABLE sales_price_categories (
      id         uuid PRIMARY KEY,
      tenant_id  uuid NOT NULL REFERENCES tenants(id),
      name       text NOT NULL,
      position   integer NOT NULL,
      bon_limit  bigint NOT NULL,
      archived   integer NOT NULL,
      updated_by uuid NOT NULL,
      updated_at bigint NOT NULL
    )
  `.execute(db);
  await sql`CREATE INDEX idx_sales_price_categories_tenant ON sales_price_categories (tenant_id, position)`.execute(
    db,
  );
  await secureTenantTable(db, 'sales_price_categories');

  await sql`
    CREATE TABLE sales_customer_categories (
      id          uuid PRIMARY KEY,
      tenant_id   uuid NOT NULL REFERENCES tenants(id),
      store_id    uuid NOT NULL REFERENCES stores(id),
      customer_id uuid NOT NULL,
      category_id uuid,
      set_by      uuid NOT NULL,
      set_at      bigint NOT NULL
    )
  `.execute(db);
  await sql`CREATE INDEX idx_sales_customer_categories_customer ON sales_customer_categories (store_id, customer_id, set_at)`.execute(
    db,
  );
  await secureTenantTable(db, 'sales_customer_categories');

  await sql`
    CREATE TABLE sales_customer_bon_limits (
      id          uuid PRIMARY KEY,
      tenant_id   uuid NOT NULL REFERENCES tenants(id),
      store_id    uuid NOT NULL REFERENCES stores(id),
      customer_id uuid NOT NULL,
      bon_limit   bigint,
      set_by      uuid NOT NULL,
      set_at      bigint NOT NULL
    )
  `.execute(db);
  await sql`CREATE INDEX idx_sales_customer_bon_limits_customer ON sales_customer_bon_limits (store_id, customer_id, set_at)`.execute(
    db,
  );
  await secureTenantTable(db, 'sales_customer_bon_limits');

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
  for (const permission of PERMISSIONS) {
    await sql`DELETE FROM role_permissions WHERE permission_id = ${permission.id}`.execute(db);
    await sql`DELETE FROM permissions WHERE id = ${permission.id}`.execute(db);
  }
  for (const table of [
    'sales_customer_bon_limits',
    'sales_customer_categories',
    'sales_price_categories',
  ]) {
    await sql`DROP TABLE ${sql.table(table)}`.execute(db);
  }
}

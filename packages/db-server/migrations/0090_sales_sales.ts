// Sales at the counter: the sale and its lines (product-scope.md, "POS: selling goods"). Mirrors
// client migration 66. The money and stock a sale moves live in the money and inventory tables.
//
// `sales.sell` is seeded and granted to the system-default roles of existing tenants as the presets
// hold them (role-abilities.ts), as provisioning grants them to new ones.
import { sql, type Kysely } from 'kysely';

import { secureTenantTable } from '../src/schema/security.js';

const SELL = {
  id: 'sales.sell',
  description: "Can sell goods at the counter, at the customer's category prices.",
  roles: ['main_owner', 'store_owner', 'manager', 'cashier'],
} as const;

export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
    CREATE TABLE sales_sales (
      id          uuid PRIMARY KEY,
      tenant_id   uuid NOT NULL REFERENCES tenants(id),
      store_id    uuid NOT NULL REFERENCES stores(id),
      sale_number text NOT NULL,
      customer_id uuid,
      category_id uuid NOT NULL,
      total       bigint NOT NULL,
      pieces      integer NOT NULL,
      sold_by     uuid NOT NULL,
      sold_at     bigint NOT NULL,
      settled_by  uuid,
      settled_at  bigint
    )
  `.execute(db);
  await sql`CREATE INDEX idx_sales_sales_store ON sales_sales (store_id, sold_at)`.execute(db);
  await sql`CREATE INDEX idx_sales_sales_number ON sales_sales (store_id, sale_number)`.execute(db);
  await secureTenantTable(db, 'sales_sales');

  await sql`
    CREATE TABLE sales_sale_lines (
      sale_id    uuid NOT NULL,
      tenant_id  uuid NOT NULL REFERENCES tenants(id),
      store_id   uuid NOT NULL REFERENCES stores(id),
      position   integer NOT NULL,
      item_id    uuid NOT NULL,
      name       text NOT NULL,
      qty        integer NOT NULL,
      unit_price bigint NOT NULL,
      PRIMARY KEY (sale_id, item_id)
    )
  `.execute(db);
  await secureTenantTable(db, 'sales_sale_lines');

  await sql`
    INSERT INTO permissions (id, module, action, scope, description, is_dangerous)
    VALUES (${SELL.id}, 'sales', 'sell', 'store', ${SELL.description}, false)
    ON CONFLICT (id) DO UPDATE SET
      module = EXCLUDED.module, action = EXCLUDED.action, scope = EXCLUDED.scope,
      description = EXCLUDED.description, is_dangerous = EXCLUDED.is_dangerous
  `.execute(db);
  for (const role of SELL.roles) {
    await sql`
      INSERT INTO role_permissions (role_id, permission_id, tenant_id)
      SELECT id, ${SELL.id}, tenant_id FROM roles WHERE name = ${role} AND is_system_default
      ON CONFLICT DO NOTHING
    `.execute(db);
  }
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`DELETE FROM role_permissions WHERE permission_id = ${SELL.id}`.execute(db);
  await sql`DELETE FROM permissions WHERE id = ${SELL.id}`.execute(db);
  for (const table of ['sales_sale_lines', 'sales_sales']) {
    await sql`DROP TABLE ${sql.table(table)}`.execute(db);
  }
}

// "Kirim ke kasir": goods a salesperson sends to the cashier to be paid, the order a sale was made
// from, and who rang up a sale that counts for someone else. Mirrors client migration 165.
//
// `sales.prepare` is seeded and granted to every role that sells, as selling needs it
// (role-abilities.ts), and a preset role that holds it without selling is added to every business.
import { sql, type Kysely } from 'kysely';

import { secureTenantTable } from '../src/schema/security.js';

const PREPARE = {
  id: 'sales.prepare',
  description: 'Can enter what a customer wants and send it to the cashier to be paid.',
} as const;

/** apps/server identity/permissions.ts SALES_PERMS, as of this migration. */
const SALES_ROLE_PERMISSIONS = [
  'auth.pin_change',
  'platform.set_locale',
  'platform.read_search_words',
  'approvals.use',
  'pay.own',
  'pay.clock',
  'inventory.read',
  'sales.read',
  PREPARE.id,
] as const;

export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
    CREATE TABLE sales_counter_orders (
      id          uuid PRIMARY KEY,
      tenant_id   uuid NOT NULL REFERENCES tenants(id),
      store_id    uuid NOT NULL REFERENCES stores(id),
      customer_id uuid,
      category_id uuid NOT NULL,
      lines       text NOT NULL,
      total       bigint NOT NULL,
      sent_by     uuid NOT NULL,
      sent_at     bigint NOT NULL,
      taken_by    uuid,
      taken_at    bigint,
      released_at bigint,
      closed_by   uuid,
      closed_at   bigint,
      close_why   text
    )
  `.execute(db);
  await sql`CREATE INDEX idx_sales_counter_orders_sent ON sales_counter_orders (tenant_id, store_id, sent_at)`.execute(
    db,
  );
  await secureTenantTable(db, 'sales_counter_orders');
  await sql`ALTER TABLE sales_sales ADD COLUMN order_id uuid, ADD COLUMN cashier_id uuid`.execute(
    db,
  );
  await sql`CREATE INDEX idx_sales_sales_order ON sales_sales (order_id) WHERE order_id IS NOT NULL`.execute(
    db,
  );
  await sql`
    INSERT INTO permissions (id, module, action, scope, description, is_dangerous)
    VALUES (${PREPARE.id}, 'sales', 'prepare', 'store', ${PREPARE.description}, false)
    ON CONFLICT (id) DO UPDATE SET
      module = EXCLUDED.module, action = EXCLUDED.action, scope = EXCLUDED.scope,
      description = EXCLUDED.description, is_dangerous = EXCLUDED.is_dangerous
  `.execute(db);
  await sql`
    INSERT INTO role_permissions (role_id, permission_id, tenant_id)
    SELECT role_id, ${PREPARE.id}, tenant_id FROM role_permissions WHERE permission_id = 'sales.sell'
    ON CONFLICT DO NOTHING
  `.execute(db);
  // One per business that has none yet. The id is a fresh v4: role ids are opaque.
  await sql`
    INSERT INTO roles (id, tenant_id, name, scope_type, is_system_default, limited, created_at)
    SELECT gen_random_uuid(), t.id, 'sales', 'store', true, false,
      (extract(epoch from now()) * 1000)::bigint
    FROM tenants t
    WHERE NOT EXISTS (SELECT 1 FROM roles r WHERE r.tenant_id = t.id AND r.name = 'sales')
  `.execute(db);
  for (const permission of SALES_ROLE_PERMISSIONS) {
    await sql`
      INSERT INTO role_permissions (role_id, permission_id, tenant_id)
      SELECT r.id, p.id, r.tenant_id
      FROM roles r JOIN permissions p ON p.id = ${permission}
      WHERE r.name = 'sales' AND r.is_system_default
      ON CONFLICT DO NOTHING
    `.execute(db);
  }
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`
    DELETE FROM user_roles WHERE role_id IN
      (SELECT id FROM roles WHERE name = 'sales' AND is_system_default)
  `.execute(db);
  await sql`
    DELETE FROM role_permissions WHERE role_id IN
      (SELECT id FROM roles WHERE name = 'sales' AND is_system_default)
  `.execute(db);
  await sql`DELETE FROM roles WHERE name = 'sales' AND is_system_default`.execute(db);
  await sql`DELETE FROM role_permissions WHERE permission_id = ${PREPARE.id}`.execute(db);
  await sql`DELETE FROM permissions WHERE id = ${PREPARE.id}`.execute(db);
  await sql`DROP INDEX idx_sales_sales_order`.execute(db);
  await sql`ALTER TABLE sales_sales DROP COLUMN cashier_id, DROP COLUMN order_id`.execute(db);
  await sql`DROP TABLE sales_counter_orders`.execute(db);
}

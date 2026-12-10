// Discounts on a sale (product-scope.md, "POS: selling goods"): an amount off the whole sale with
// its reason, kept on the sale. Mirrors client migration 75.
//
// `sales.discount` is seeded and granted to the system-default owner and manager roles, as the
// presets hold it (role-abilities.ts); a Manajer is held to the store's price drop limit.
import { sql, type Kysely } from 'kysely';

const DISCOUNT = {
  id: 'sales.discount',
  description: 'Can take an amount off a sale with a reason, within their price drop limit.',
  roles: ['main_owner', 'store_owner', 'manager'],
} as const;

export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`ALTER TABLE sales_sales ADD COLUMN discount bigint NOT NULL DEFAULT 0`.execute(db);
  await sql`ALTER TABLE sales_sales ADD COLUMN discount_reason text`.execute(db);
  await sql`
    INSERT INTO permissions (id, module, action, scope, description, is_dangerous)
    VALUES (${DISCOUNT.id}, 'sales', 'discount', 'store', ${DISCOUNT.description}, true)
    ON CONFLICT (id) DO UPDATE SET
      module = EXCLUDED.module, action = EXCLUDED.action, scope = EXCLUDED.scope,
      description = EXCLUDED.description, is_dangerous = EXCLUDED.is_dangerous
  `.execute(db);
  for (const role of DISCOUNT.roles) {
    await sql`
      INSERT INTO role_permissions (role_id, permission_id, tenant_id)
      SELECT id, ${DISCOUNT.id}, tenant_id FROM roles WHERE name = ${role} AND is_system_default
      ON CONFLICT DO NOTHING
    `.execute(db);
  }
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`DELETE FROM role_permissions WHERE permission_id = ${DISCOUNT.id}`.execute(db);
  await sql`DELETE FROM permissions WHERE id = ${DISCOUNT.id}`.execute(db);
  await sql`ALTER TABLE sales_sales DROP COLUMN discount_reason`.execute(db);
  await sql`ALTER TABLE sales_sales DROP COLUMN discount`.execute(db);
}

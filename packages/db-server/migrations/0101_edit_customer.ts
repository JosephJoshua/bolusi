// Pelanggan: owners and Manajer fix a customer's name or number, whatever servisan they have
// (owner decision 2026-12-09). No table: the op changes repair_customers as a correction does.
//
// The permission is seeded and granted to every role that may already move a customer between
// price categories, since one switch in the role editor holds both.
import { sql, type Kysely } from 'kysely';

const PERMISSION = {
  id: 'repair.edit_customer',
  action: 'edit_customer',
  scope: 'store',
  isDangerous: true,
  description: "Can fix a customer's name or phone number, whatever servisan they have.",
} as const;

export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
    INSERT INTO permissions (id, module, action, scope, description, is_dangerous)
    VALUES (${PERMISSION.id}, 'repair', ${PERMISSION.action}, ${PERMISSION.scope},
      ${PERMISSION.description}, ${PERMISSION.isDangerous})
    ON CONFLICT (id) DO UPDATE SET
      module = EXCLUDED.module, action = EXCLUDED.action, scope = EXCLUDED.scope,
      description = EXCLUDED.description, is_dangerous = EXCLUDED.is_dangerous
  `.execute(db);
  await sql`
    INSERT INTO role_permissions (role_id, permission_id, tenant_id)
    SELECT role_id, ${PERMISSION.id}, tenant_id FROM role_permissions
    WHERE permission_id = 'sales.set_customer_category'
    ON CONFLICT DO NOTHING
  `.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`DELETE FROM role_permissions WHERE permission_id = ${PERMISSION.id}`.execute(db);
  await sql`DELETE FROM permissions WHERE id = ${PERMISSION.id}`.execute(db);
}

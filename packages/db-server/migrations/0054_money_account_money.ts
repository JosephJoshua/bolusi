// Costs paid from, and other money received into, a QRIS, card machine or bank account rather
// than a drawer. Owners only by default: no count checks an account, only its bank statement.
// Permissions are seeded here because the app role cannot write the global `permissions` table.
import { sql, type Kysely } from 'kysely';

const PERMISSION = {
  id: 'money.record_account_money',
  action: 'record_account_money',
  scope: 'store',
  isDangerous: true,
  description:
    'Can record a store cost paid from, or other money received into, a QRIS, card machine or bank account.',
  roles: ['main_owner', 'store_owner'],
} as const;

export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
    INSERT INTO permissions (id, module, action, scope, description, is_dangerous)
    VALUES (${PERMISSION.id}, 'money', ${PERMISSION.action}, ${PERMISSION.scope},
      ${PERMISSION.description}, ${PERMISSION.isDangerous})
    ON CONFLICT (id) DO UPDATE SET
      module = EXCLUDED.module, action = EXCLUDED.action, scope = EXCLUDED.scope,
      description = EXCLUDED.description, is_dangerous = EXCLUDED.is_dangerous
  `.execute(db);
  for (const role of PERMISSION.roles) {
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
}

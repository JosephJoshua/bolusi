// "Unduh Excel" (owner decision 2026-11-28): downloading a list as a file is the owners'. Seeded and
// granted to the owners' system-default roles of existing tenants, as provisioning gives new tenants.
import { sql, type Kysely } from 'kysely';

const PERMISSION = {
  id: 'platform.export_data',
  action: 'export_data',
  description:
    'Can download a list (customers, stock, money) as an Excel file, with only what they may read.',
} as const;
const OWNER_ROLES = ['main_owner', 'store_owner'] as const;

export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
    INSERT INTO permissions (id, module, action, scope, description, is_dangerous)
    VALUES (${PERMISSION.id}, 'platform', ${PERMISSION.action}, 'store', ${PERMISSION.description},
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
}

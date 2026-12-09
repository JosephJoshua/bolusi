// Beranda without AI (Joseph 2026-12-09): its figures need no AI, so opening it is a switch of its
// own. Every role that could ask AI (owners and managers by default, and any role an owner gave
// it) keeps Beranda, so turning AI off later leaves it in place.
import { sql, type Kysely } from 'kysely';

const PERMISSION = {
  id: 'platform.view_overview',
  action: 'view_overview',
  description: "Can open Beranda: the business's figures they may read, counted without AI.",
} as const;

export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
    INSERT INTO permissions (id, module, action, scope, description, is_dangerous)
    VALUES (${PERMISSION.id}, 'platform', ${PERMISSION.action}, 'store', ${PERMISSION.description},
      false)
    ON CONFLICT (id) DO UPDATE SET
      module = EXCLUDED.module, action = EXCLUDED.action, scope = EXCLUDED.scope,
      description = EXCLUDED.description, is_dangerous = EXCLUDED.is_dangerous
  `.execute(db);
  await sql`
    INSERT INTO role_permissions (role_id, permission_id, tenant_id)
    SELECT role_id, ${PERMISSION.id}, tenant_id FROM role_permissions
     WHERE permission_id = 'platform.ai_ask'
    ON CONFLICT DO NOTHING
  `.execute(db);
  for (const role of ['main_owner', 'store_owner']) {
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

// Owners read every conversation (product-scope.md, "Internal chat"): the permission that lets a
// person open conversations they are not in, with what was deleted from them. The owner roles start
// with it; no switch of the role editor offers it.
import { sql, type Kysely } from 'kysely';

const PERMISSION = {
  id: 'platform.chat_read_all',
  action: 'chat_read_all',
  description:
    'Can read every conversation of the people of a store, one-to-one chats and deleted messages included.',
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

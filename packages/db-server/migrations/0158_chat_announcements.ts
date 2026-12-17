// Announcements in chat (product-scope.md, "Internal chat"): a message marked as one, the people
// who pressed "Sudah dibaca" on it, and the permission to send one. Owners and managers start with
// it; the main owner can give it to any role in the role editor.
import { sql, type Kysely } from 'kysely';

import { secureTenantTable } from '../src/schema/security.js';

const PERMISSION = {
  id: 'platform.chat_announce',
  action: 'chat_announce',
  description:
    'Can send an announcement in a chat: a message each reader confirms with "Sudah dibaca".',
} as const;

export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`ALTER TABLE chat_messages ADD COLUMN announcement boolean NOT NULL DEFAULT false`.execute(
    db,
  );
  await sql`
    CREATE TABLE chat_message_acks (
      message_id uuid NOT NULL REFERENCES chat_messages(id),
      user_id    uuid NOT NULL REFERENCES users(id),
      tenant_id  uuid NOT NULL REFERENCES tenants(id),
      acked_at   bigint NOT NULL,
      PRIMARY KEY (message_id, user_id)
    )
  `.execute(db);
  await secureTenantTable(db, 'chat_message_acks');
  await sql`
    INSERT INTO permissions (id, module, action, scope, description, is_dangerous)
    VALUES (${PERMISSION.id}, 'platform', ${PERMISSION.action}, 'store', ${PERMISSION.description},
      false)
    ON CONFLICT (id) DO UPDATE SET
      module = EXCLUDED.module, action = EXCLUDED.action, scope = EXCLUDED.scope,
      description = EXCLUDED.description, is_dangerous = EXCLUDED.is_dangerous
  `.execute(db);
  for (const role of ['main_owner', 'store_owner', 'manager']) {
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
  await sql`DROP TABLE chat_message_acks`.execute(db);
  await sql`ALTER TABLE chat_messages DROP COLUMN announcement`.execute(db);
}

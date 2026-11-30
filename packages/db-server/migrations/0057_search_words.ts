// The main owner's own search words (core platform search_words). Mirrors client migration 50.
//
// One row per business. Reading them is held by every role, as every search uses them (the role
// editor's base permissions); changing them is the main owner's, for every store.
import { sql, type Kysely } from 'kysely';

import { secureTenantTable } from '../src/schema/security.js';

const READ = {
  id: 'platform.read_search_words',
  action: 'read_search_words',
  scope: 'store',
  description: "Can search with the business's own words for the same thing.",
} as const;
const MANAGE = {
  id: 'platform.manage_search_words',
  action: 'manage_search_words',
  scope: 'tenant',
  description:
    'Can add the words staff and customers use for the same part, fault or brand, for every store.',
} as const;

export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
    CREATE TABLE search_words (
      tenant_id   uuid PRIMARY KEY REFERENCES tenants(id),
      groups_json text NOT NULL,
      updated_by  uuid NOT NULL,
      updated_at  bigint NOT NULL
    )
  `.execute(db);
  await secureTenantTable(db, 'search_words');

  for (const p of [READ, MANAGE]) {
    await sql`
      INSERT INTO permissions (id, module, action, scope, description, is_dangerous)
      VALUES (${p.id}, 'platform', ${p.action}, ${p.scope}, ${p.description}, false)
      ON CONFLICT (id) DO UPDATE SET
        module = EXCLUDED.module, action = EXCLUDED.action, scope = EXCLUDED.scope,
        description = EXCLUDED.description, is_dangerous = EXCLUDED.is_dangerous
    `.execute(db);
  }
  // Every role reads them, the custom ones included.
  await sql`
    INSERT INTO role_permissions (role_id, permission_id, tenant_id)
    SELECT id, ${READ.id}, tenant_id FROM roles
    ON CONFLICT DO NOTHING
  `.execute(db);
  await sql`
    INSERT INTO role_permissions (role_id, permission_id, tenant_id)
    SELECT id, ${MANAGE.id}, tenant_id FROM roles WHERE name = 'main_owner' AND is_system_default
    ON CONFLICT DO NOTHING
  `.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  for (const id of [READ.id, MANAGE.id]) {
    await sql`DELETE FROM role_permissions WHERE permission_id = ${id}`.execute(db);
    await sql`DELETE FROM permissions WHERE id = ${id}`.execute(db);
  }
  await sql`DROP TABLE search_words`.execute(db);
}

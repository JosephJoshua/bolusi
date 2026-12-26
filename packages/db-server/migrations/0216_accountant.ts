// Akuntan (product-scope.md, "Laporan and Pembukuan"): a permission to read a store's bookkeeping
// reports and nothing else, held by the owner roles, and a preset role for the business's
// accountant that holds only that beside what every role holds.
import { sql, type Kysely } from 'kysely';

const READ_BOOKS = {
  id: 'platform.read_books',
  action: 'read_books',
  description:
    "Can read a store's bookkeeping reports and journal and download them, pay as one total, without its records.",
} as const;

/** apps/server identity/permissions.ts ACCOUNTANT_PERMS, as of this migration. */
const ACCOUNTANT_PERMISSIONS = [
  'auth.pin_change',
  'platform.set_locale',
  'platform.read_search_words',
  'approvals.use',
  'pay.own',
  'pay.clock',
  READ_BOOKS.id,
] as const;

export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
    INSERT INTO permissions (id, module, action, scope, description, is_dangerous)
    VALUES (${READ_BOOKS.id}, 'platform', ${READ_BOOKS.action}, 'store', ${READ_BOOKS.description},
      true)
    ON CONFLICT (id) DO UPDATE SET
      module = EXCLUDED.module, action = EXCLUDED.action, scope = EXCLUDED.scope,
      description = EXCLUDED.description, is_dangerous = EXCLUDED.is_dangerous
  `.execute(db);
  for (const role of ['main_owner', 'store_owner']) {
    await sql`
      INSERT INTO role_permissions (role_id, permission_id, tenant_id)
      SELECT id, ${READ_BOOKS.id}, tenant_id FROM roles WHERE name = ${role} AND is_system_default
      ON CONFLICT DO NOTHING
    `.execute(db);
  }
  // One Akuntan per business that has none yet. The id is a fresh v4: role ids are opaque.
  await sql`
    INSERT INTO roles (id, tenant_id, name, scope_type, is_system_default, limited, created_at)
    SELECT gen_random_uuid(), t.id, 'accountant', 'store', true, false,
      (extract(epoch from now()) * 1000)::bigint
    FROM tenants t
    WHERE NOT EXISTS (SELECT 1 FROM roles r WHERE r.tenant_id = t.id AND r.name = 'accountant')
  `.execute(db);
  for (const permission of ACCOUNTANT_PERMISSIONS) {
    await sql`
      INSERT INTO role_permissions (role_id, permission_id, tenant_id)
      SELECT r.id, p.id, r.tenant_id
      FROM roles r JOIN permissions p ON p.id = ${permission}
      WHERE r.name = 'accountant' AND r.is_system_default
      ON CONFLICT DO NOTHING
    `.execute(db);
  }
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`
    DELETE FROM user_roles WHERE role_id IN
      (SELECT id FROM roles WHERE name = 'accountant' AND is_system_default)
  `.execute(db);
  await sql`
    DELETE FROM role_permissions WHERE role_id IN
      (SELECT id FROM roles WHERE name = 'accountant' AND is_system_default)
  `.execute(db);
  await sql`DELETE FROM roles WHERE name = 'accountant' AND is_system_default`.execute(db);
  await sql`DELETE FROM role_permissions WHERE permission_id = ${READ_BOOKS.id}`.execute(db);
  await sql`DELETE FROM permissions WHERE id = ${READ_BOOKS.id}`.execute(db);
}

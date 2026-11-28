// Expense and other-income categories (Kas as the shared money ledger). Mirrors client migration 37.
//
// The business keeps one list of each kind, which the main owner edits; a cash move names its
// category. Money that comes in other than from a customer ("Uang masuk lain") is a new cash move
// kind, recorded by the owners and the Manajer. Permissions are seeded here because the app role
// cannot write the global `permissions` table.
import { sql, type Kysely } from 'kysely';

import { secureTenantTable } from '../src/schema/security.js';

const PERMISSIONS = [
  {
    id: 'money.manage_categories',
    action: 'manage_categories',
    scope: 'tenant',
    isDangerous: false,
    description: 'Can add and rename the categories of store costs and other money coming in.',
    roles: ['main_owner'],
  },
  {
    id: 'money.record_income',
    action: 'record_income',
    scope: 'store',
    isDangerous: false,
    description: 'Can record money that comes into the drawer other than from a customer.',
    roles: ['main_owner', 'store_owner', 'manager'],
  },
] as const;

export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
    CREATE TABLE money_categories (
      tenant_id  uuid NOT NULL REFERENCES tenants(id),
      kind       text NOT NULL,
      items_json text NOT NULL,
      updated_by uuid NOT NULL,
      updated_at bigint NOT NULL,
      PRIMARY KEY (tenant_id, kind)
    )
  `.execute(db);
  await secureTenantTable(db, 'money_categories');
  await sql`ALTER TABLE money_entries ADD COLUMN category text`.execute(db);

  for (const permission of PERMISSIONS) {
    await sql`
      INSERT INTO permissions (id, module, action, scope, description, is_dangerous)
      VALUES (${permission.id}, 'money', ${permission.action}, ${permission.scope},
        ${permission.description}, ${permission.isDangerous})
      ON CONFLICT (id) DO UPDATE SET
        module = EXCLUDED.module, action = EXCLUDED.action, scope = EXCLUDED.scope,
        description = EXCLUDED.description, is_dangerous = EXCLUDED.is_dangerous
    `.execute(db);
    for (const role of permission.roles) {
      await sql`
        INSERT INTO role_permissions (role_id, permission_id, tenant_id)
        SELECT id, ${permission.id}, tenant_id FROM roles WHERE name = ${role} AND is_system_default
        ON CONFLICT DO NOTHING
      `.execute(db);
    }
  }
}

export async function down(db: Kysely<unknown>): Promise<void> {
  for (const permission of PERMISSIONS) {
    await sql`DELETE FROM role_permissions WHERE permission_id = ${permission.id}`.execute(db);
    await sql`DELETE FROM permissions WHERE id = ${permission.id}`.execute(db);
  }
  await sql`ALTER TABLE money_entries DROP COLUMN category`.execute(db);
  await sql`DROP TABLE money_categories`.execute(db);
}

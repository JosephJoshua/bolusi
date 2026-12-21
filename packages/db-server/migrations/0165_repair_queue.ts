// The technician queue (product-scope.md, "Bookings and the technician queue"). Mirrors client
// migration 112.
//
// Which repair types each technician of a store takes, and the servisan whose customer waits in the
// store. `repair.set_skills` is seeded and granted to the system-default owner and manager roles, as
// the presets hold it (role-abilities.ts).
import { sql, type Kysely } from 'kysely';

import { secureTenantTable } from '../src/schema/security.js';

const SET_SKILLS = {
  id: 'repair.set_skills',
  description: 'Can choose which kinds of repair each technician at the store takes.',
  roles: ['main_owner', 'store_owner', 'manager'],
} as const;

export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
    CREATE TABLE repair_store_skills (
      store_id    uuid PRIMARY KEY REFERENCES stores(id),
      tenant_id   uuid NOT NULL REFERENCES tenants(id),
      skills_json text NOT NULL,
      updated_by  uuid NOT NULL,
      updated_at  bigint NOT NULL
    )
  `.execute(db);
  await secureTenantTable(db, 'repair_store_skills');
  await sql`
    CREATE TABLE repair_ticket_waiting (
      ticket_id uuid PRIMARY KEY,
      tenant_id uuid NOT NULL REFERENCES tenants(id),
      store_id  uuid NOT NULL REFERENCES stores(id),
      since     bigint NOT NULL,
      set_by    uuid NOT NULL
    )
  `.execute(db);
  await secureTenantTable(db, 'repair_ticket_waiting');
  await sql`
    INSERT INTO permissions (id, module, action, scope, description, is_dangerous)
    VALUES (${SET_SKILLS.id}, 'repair', 'set_skills', 'store', ${SET_SKILLS.description}, false)
    ON CONFLICT (id) DO UPDATE SET
      module = EXCLUDED.module, action = EXCLUDED.action, scope = EXCLUDED.scope,
      description = EXCLUDED.description, is_dangerous = EXCLUDED.is_dangerous
  `.execute(db);
  for (const role of SET_SKILLS.roles) {
    await sql`
      INSERT INTO role_permissions (role_id, permission_id, tenant_id)
      SELECT id, ${SET_SKILLS.id}, tenant_id FROM roles WHERE name = ${role} AND is_system_default
      ON CONFLICT DO NOTHING
    `.execute(db);
  }
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`DELETE FROM role_permissions WHERE permission_id = ${SET_SKILLS.id}`.execute(db);
  await sql`DELETE FROM permissions WHERE id = ${SET_SKILLS.id}`.execute(db);
  await sql`DROP TABLE repair_ticket_waiting`.execute(db);
  await sql`DROP TABLE repair_store_skills`.execute(db);
}

// Absensi for owners and Manajer (Joseph 2026-12-11): everyone's clocks, the late list and clocks
// far from the store get their own permission instead of riding on reading everyone's pay.
//
// The permission is seeded and granted to every role that reads everyone's pay (the owners) or
// keeps kasbon (the Manajer preset), the roles that run a store day to day.
import { sql, type Kysely } from 'kysely';

const PERMISSION = {
  id: 'pay.attendance',
  action: 'attendance',
  scope: 'store',
  isDangerous: false,
  description:
    "Can see everyone's clock-ins and outs, the late list and clocks far from the store.",
} as const;

export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
    INSERT INTO permissions (id, module, action, scope, description, is_dangerous)
    VALUES (${PERMISSION.id}, 'pay', ${PERMISSION.action}, ${PERMISSION.scope},
      ${PERMISSION.description}, ${PERMISSION.isDangerous})
    ON CONFLICT (id) DO UPDATE SET
      module = EXCLUDED.module, action = EXCLUDED.action, scope = EXCLUDED.scope,
      description = EXCLUDED.description, is_dangerous = EXCLUDED.is_dangerous
  `.execute(db);
  await sql`
    INSERT INTO role_permissions (role_id, permission_id, tenant_id)
    SELECT DISTINCT role_id, ${PERMISSION.id}, tenant_id FROM role_permissions
    WHERE permission_id IN ('pay.read', 'pay.advances')
    ON CONFLICT DO NOTHING
  `.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`DELETE FROM role_permissions WHERE permission_id = ${PERMISSION.id}`.execute(db);
  await sql`DELETE FROM permissions WHERE id = ${PERMISSION.id}`.execute(db);
}

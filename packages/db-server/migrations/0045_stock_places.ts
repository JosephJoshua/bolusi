// Stock places: a store's usable stock and its "Rusak" (damaged) parts. Mirrors client migration
// 38. Every movement until now was of the usable stock. A move between places is one movement: into
// `place`, out of `from_place`.
//
// "Kembalikan sparepart rusak ke stok" is seeded and granted to the owners' system-default roles of
// existing tenants, as provisioning gives new tenants. Moving parts to Rusak is the count's power.
import { sql, type Kysely } from 'kysely';

const PERMISSION = {
  id: 'inventory.restore_rusak',
  action: 'restore_rusak',
  description: "Can move damaged parts out of Rusak and back into the store's stock.",
} as const;
const OWNER_ROLES = ['main_owner', 'store_owner'] as const;

export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`ALTER TABLE inventory_movements ADD COLUMN place text NOT NULL DEFAULT 'stock'`.execute(
    db,
  );
  await sql`ALTER TABLE inventory_movements ADD COLUMN from_place text`.execute(db);

  await sql`
    INSERT INTO permissions (id, module, action, scope, description, is_dangerous)
    VALUES (${PERMISSION.id}, 'inventory', ${PERMISSION.action}, 'store', ${PERMISSION.description},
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
  await sql`ALTER TABLE inventory_movements DROP COLUMN from_place`.execute(db);
  await sql`ALTER TABLE inventory_movements DROP COLUMN place`.execute(db);
}

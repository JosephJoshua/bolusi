// Voiding a received delivery or Kiriman arrival (owner decision 2026-12-08). Mirrors client
// migration 60. A voided receipt or arrival keeps its row, marked with who voided it, when and
// why; its stock comes back out by its own movements.
//
// "Batalkan penerimaan barang" is seeded and granted to the owners' system-default roles of existing
// tenants, as provisioning gives new tenants.
import { sql, type Kysely } from 'kysely';

const PERMISSION = {
  id: 'inventory.void_receipt',
  action: 'void_receipt',
  description:
    'Can void a received supplier delivery or Kiriman arrival, taking its parts back out of stock.',
} as const;
const OWNER_ROLES = ['main_owner', 'store_owner'] as const;
const TABLES = ['purchasing_receipts', 'inventory_transfer_arrivals'] as const;

export async function up(db: Kysely<unknown>): Promise<void> {
  for (const table of TABLES) {
    await sql`
      ALTER TABLE ${sql.table(table)}
        ADD COLUMN voided_by uuid,
        ADD COLUMN voided_at bigint,
        ADD COLUMN void_reason text
    `.execute(db);
  }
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
  for (const table of TABLES) {
    await sql`
      ALTER TABLE ${sql.table(table)}
        DROP COLUMN void_reason, DROP COLUMN voided_at, DROP COLUMN voided_by
    `.execute(db);
  }
}

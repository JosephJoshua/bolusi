// Stock opname (product-scope.md, "Stock opname"). Mirrors client migration 35.
//
// An opname's counts are rows of their own, one per count, so people counting at once never write
// the same row; a part's count is its latest. Stock moves only through the approval's adjustments,
// which are ordinary `inventory_movements` filed under the opname.
//
// Permissions are seeded and granted to the owners' system-default roles of existing tenants, and
// the Manajer preset gets both, as provisioning gives new tenants. Approving is limited by a new
// limit kind, `stockLoss`, which a store sets per limited role (Rp 0 until it does).
import { sql, type Kysely } from 'kysely';

import { secureTenantTable } from '../src/schema/security.js';

const PERMISSIONS = [
  {
    id: 'inventory.manage_opname',
    action: 'manage_opname',
    isDangerous: false,
    description:
      'Can start a stock opname, end its counting, send parts back for a recount, and cancel it.',
  },
  {
    id: 'inventory.approve_opname',
    action: 'approve_opname',
    isDangerous: true,
    description:
      "Can approve a stock opname, setting the store's stock to what was counted. Limited by the role's stock loss limit.",
  },
] as const;

const OWNER_ROLES = ['main_owner', 'store_owner'] as const;

export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
    CREATE TABLE inventory_opnames (
      id              uuid PRIMARY KEY,
      tenant_id       uuid NOT NULL REFERENCES tenants(id),
      store_id        uuid NOT NULL REFERENCES stores(id),
      opname_number   text NOT NULL,
      category_ids    text,
      note            text,
      stage           text NOT NULL,
      started_by      uuid NOT NULL,
      started_at      bigint NOT NULL,
      submitted_by    uuid,
      submitted_at    bigint,
      closed_by       uuid,
      closed_at       bigint,
      close_note      text,
      missing_as_zero integer NOT NULL
    )
  `.execute(db);
  await sql`CREATE INDEX idx_inventory_opnames_store ON inventory_opnames (store_id, started_at)`.execute(
    db,
  );
  await secureTenantTable(db, 'inventory_opnames');

  await sql`
    CREATE TABLE inventory_opname_recounts (
      opname_id uuid NOT NULL,
      item_id   uuid NOT NULL,
      tenant_id uuid NOT NULL REFERENCES tenants(id),
      asked_by  uuid NOT NULL,
      asked_at  bigint NOT NULL,
      from_user uuid,
      PRIMARY KEY (opname_id, item_id)
    )
  `.execute(db);
  await secureTenantTable(db, 'inventory_opname_recounts');

  await sql`
    CREATE TABLE inventory_opname_sheets (
      id         uuid PRIMARY KEY,
      tenant_id  uuid NOT NULL REFERENCES tenants(id),
      store_id   uuid NOT NULL REFERENCES stores(id),
      opname_id  uuid NOT NULL,
      printed_by uuid NOT NULL,
      printed_at bigint NOT NULL
    )
  `.execute(db);
  await sql`CREATE INDEX idx_inventory_opname_sheets_opname ON inventory_opname_sheets (opname_id)`.execute(
    db,
  );
  await secureTenantTable(db, 'inventory_opname_sheets');

  await sql`
    CREATE TABLE inventory_opname_counts (
      id         uuid PRIMARY KEY,
      tenant_id  uuid NOT NULL REFERENCES tenants(id),
      store_id   uuid NOT NULL REFERENCES stores(id),
      opname_id  uuid NOT NULL,
      item_id    uuid NOT NULL,
      counted    integer NOT NULL,
      counted_at bigint NOT NULL,
      sheet_id   uuid,
      user_id    uuid NOT NULL,
      at         bigint NOT NULL
    )
  `.execute(db);
  await sql`CREATE INDEX idx_inventory_opname_counts_opname ON inventory_opname_counts (opname_id, item_id, at)`.execute(
    db,
  );
  await secureTenantTable(db, 'inventory_opname_counts');

  for (const permission of PERMISSIONS) {
    await sql`
      INSERT INTO permissions (id, module, action, scope, description, is_dangerous)
      VALUES (${permission.id}, 'inventory', ${permission.action}, 'store',
        ${permission.description}, ${permission.isDangerous})
      ON CONFLICT (id) DO UPDATE SET
        module = EXCLUDED.module, action = EXCLUDED.action, scope = EXCLUDED.scope,
        description = EXCLUDED.description, is_dangerous = EXCLUDED.is_dangerous
    `.execute(db);
    for (const role of [...OWNER_ROLES, 'manager']) {
      await sql`
        INSERT INTO role_permissions (role_id, permission_id, tenant_id)
        SELECT id, ${permission.id}, tenant_id FROM roles WHERE name = ${role} AND is_system_default
        ON CONFLICT DO NOTHING
      `.execute(db);
    }
  }

  await sql`ALTER TABLE role_limits DROP CONSTRAINT role_limits_kind_check`.execute(db);
  await sql`
    ALTER TABLE role_limits ADD CONSTRAINT role_limits_kind_check
      CHECK (kind IN ('priceDrop', 'refund', 'credit', 'stockLoss'))
  `.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`DELETE FROM role_limits WHERE kind = 'stockLoss'`.execute(db);
  await sql`ALTER TABLE role_limits DROP CONSTRAINT role_limits_kind_check`.execute(db);
  await sql`
    ALTER TABLE role_limits ADD CONSTRAINT role_limits_kind_check
      CHECK (kind IN ('priceDrop', 'refund', 'credit'))
  `.execute(db);
  for (const permission of PERMISSIONS) {
    await sql`DELETE FROM role_permissions WHERE permission_id = ${permission.id}`.execute(db);
    await sql`DELETE FROM permissions WHERE id = ${permission.id}`.execute(db);
  }
  await sql`DROP TABLE inventory_opname_counts`.execute(db);
  await sql`DROP TABLE inventory_opname_sheets`.execute(db);
  await sql`DROP TABLE inventory_opname_recounts`.execute(db);
  await sql`DROP TABLE inventory_opnames`.execute(db);
}

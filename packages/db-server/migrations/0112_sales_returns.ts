// "Retur barang" (product-scope.md, "POS: selling goods"): pieces brought back from a sale within
// the return days, each to stock or to Rusak, and what of the sale came off for them. Mirrors
// client migration 80.
//
// `sales.return_late` (taking goods back after the return days) is seeded and granted to the
// system-default owner roles only, as the presets hold it (role-abilities.ts).
import { sql, type Kysely } from 'kysely';

import { secureTenantTable } from '../src/schema/security.js';

const RETURN_LATE = {
  id: 'sales.return_late',
  description: 'Can take goods back after the return days are over.',
  roles: ['main_owner', 'store_owner'],
} as const;

export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
    CREATE TABLE sales_returns (
      id          uuid PRIMARY KEY,
      tenant_id   uuid NOT NULL REFERENCES tenants(id),
      store_id    uuid NOT NULL REFERENCES stores(id),
      sale_id     uuid NOT NULL,
      amount      bigint NOT NULL,
      reason      text NOT NULL,
      returned_by uuid NOT NULL,
      returned_at bigint NOT NULL
    )
  `.execute(db);
  await sql`CREATE INDEX idx_sales_returns_sale ON sales_returns (sale_id)`.execute(db);
  await secureTenantTable(db, 'sales_returns');
  await sql`
    CREATE TABLE sales_return_lines (
      return_id uuid NOT NULL,
      tenant_id uuid NOT NULL REFERENCES tenants(id),
      store_id  uuid NOT NULL REFERENCES stores(id),
      sale_id   uuid NOT NULL,
      item_id   uuid NOT NULL,
      qty       integer NOT NULL,
      damaged   integer NOT NULL,
      PRIMARY KEY (return_id, item_id)
    )
  `.execute(db);
  await sql`CREATE INDEX idx_sales_return_lines_sale ON sales_return_lines (sale_id)`.execute(db);
  await secureTenantTable(db, 'sales_return_lines');

  await sql`
    INSERT INTO permissions (id, module, action, scope, description, is_dangerous)
    VALUES (${RETURN_LATE.id}, 'sales', 'return_late', 'store', ${RETURN_LATE.description}, true)
    ON CONFLICT (id) DO UPDATE SET
      module = EXCLUDED.module, action = EXCLUDED.action, scope = EXCLUDED.scope,
      description = EXCLUDED.description, is_dangerous = EXCLUDED.is_dangerous
  `.execute(db);
  for (const role of RETURN_LATE.roles) {
    await sql`
      INSERT INTO role_permissions (role_id, permission_id, tenant_id)
      SELECT id, ${RETURN_LATE.id}, tenant_id FROM roles WHERE name = ${role} AND is_system_default
      ON CONFLICT DO NOTHING
    `.execute(db);
  }
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`DELETE FROM role_permissions WHERE permission_id = ${RETURN_LATE.id}`.execute(db);
  await sql`DELETE FROM permissions WHERE id = ${RETURN_LATE.id}`.execute(db);
  for (const table of ['sales_return_lines', 'sales_returns']) {
    await sql`DROP TABLE ${sql.table(table)}`.execute(db);
  }
}

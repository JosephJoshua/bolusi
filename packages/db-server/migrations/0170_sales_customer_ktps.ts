// The KTP kept for a customer as proof on a bon or a Titipan (product-scope.md, "KTP"): its NIK, name
// and photo, and apart from it the mark that tells the counter there is one. Mirrors client
// migration 116.
//
// `sales.read_ktp` (seeing the NIK and the photo) is seeded and granted to the owners' roles of
// existing tenants, as provisioning grants it to new ones (role-abilities.ts).
import { sql, type Kysely } from 'kysely';

import { secureTenantTable } from '../src/schema/security.js';

const READ_KTP = {
  id: 'sales.read_ktp',
  description: 'Can see the NIK and photo of the KTP kept for a customer.',
  roles: ['main_owner', 'store_owner'],
} as const;

export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
    CREATE TABLE sales_customer_ktps (
      id          uuid PRIMARY KEY,
      tenant_id   uuid NOT NULL REFERENCES tenants(id),
      store_id    uuid NOT NULL REFERENCES stores(id),
      customer_id uuid NOT NULL,
      nik         text NOT NULL,
      name        text NOT NULL,
      photo_json  text NOT NULL,
      recorded_by uuid NOT NULL,
      recorded_at bigint NOT NULL
    )
  `.execute(db);
  await sql`CREATE INDEX idx_sales_customer_ktps_customer ON sales_customer_ktps (store_id, customer_id, recorded_at)`.execute(
    db,
  );
  await secureTenantTable(db, 'sales_customer_ktps');

  await sql`
    CREATE TABLE sales_customer_ktp_marks (
      id          uuid PRIMARY KEY,
      tenant_id   uuid NOT NULL REFERENCES tenants(id),
      store_id    uuid NOT NULL REFERENCES stores(id),
      customer_id uuid NOT NULL,
      marked_by   uuid NOT NULL,
      marked_at   bigint NOT NULL
    )
  `.execute(db);
  await sql`CREATE INDEX idx_sales_customer_ktp_marks_customer ON sales_customer_ktp_marks (store_id, customer_id, marked_at)`.execute(
    db,
  );
  await secureTenantTable(db, 'sales_customer_ktp_marks');

  await sql`
    INSERT INTO permissions (id, module, action, scope, description, is_dangerous)
    VALUES (${READ_KTP.id}, 'sales', 'read_ktp', 'store', ${READ_KTP.description}, true)
    ON CONFLICT (id) DO UPDATE SET
      module = EXCLUDED.module, action = EXCLUDED.action, scope = EXCLUDED.scope,
      description = EXCLUDED.description, is_dangerous = EXCLUDED.is_dangerous
  `.execute(db);
  for (const role of READ_KTP.roles) {
    await sql`
      INSERT INTO role_permissions (role_id, permission_id, tenant_id)
      SELECT id, ${READ_KTP.id}, tenant_id FROM roles WHERE name = ${role} AND is_system_default
      ON CONFLICT DO NOTHING
    `.execute(db);
  }
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`DELETE FROM role_permissions WHERE permission_id = ${READ_KTP.id}`.execute(db);
  await sql`DELETE FROM permissions WHERE id = ${READ_KTP.id}`.execute(db);
  for (const table of ['sales_customer_ktp_marks', 'sales_customer_ktps']) {
    await sql`DROP TABLE ${sql.table(table)}`.execute(db);
  }
}

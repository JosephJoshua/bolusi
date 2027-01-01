// Bills sent to customers who owe, and the day each promised to pay (owner decision 2027-01-01).
// Mirrors client migration 163.
//
// `sales.bill` is seeded and granted to the system-default owner and manager roles, as the presets
// hold it (role-abilities.ts).
import { sql, type Kysely } from 'kysely';

import { secureTenantTable } from '../src/schema/security.js';

const BILL = {
  id: 'sales.bill',
  description: 'Can see which customers to bill, send bills and note promises to pay.',
  roles: ['main_owner', 'store_owner', 'manager'],
} as const;

export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
    CREATE TABLE sales_billings (
      id          uuid PRIMARY KEY,
      tenant_id   uuid NOT NULL REFERENCES tenants(id),
      store_id    uuid NOT NULL REFERENCES stores(id),
      customer_id uuid NOT NULL,
      kind        text NOT NULL,
      promised_on bigint,
      made_by     uuid NOT NULL,
      made_at     bigint NOT NULL
    )
  `.execute(db);
  await sql`CREATE INDEX idx_sales_billings_customer ON sales_billings (store_id, customer_id, made_at)`.execute(
    db,
  );
  await secureTenantTable(db, 'sales_billings');
  await sql`
    INSERT INTO permissions (id, module, action, scope, description, is_dangerous)
    VALUES (${BILL.id}, 'sales', 'bill', 'store', ${BILL.description}, false)
    ON CONFLICT (id) DO UPDATE SET
      module = EXCLUDED.module, action = EXCLUDED.action, scope = EXCLUDED.scope,
      description = EXCLUDED.description, is_dangerous = EXCLUDED.is_dangerous
  `.execute(db);
  for (const role of BILL.roles) {
    await sql`
      INSERT INTO role_permissions (role_id, permission_id, tenant_id)
      SELECT id, ${BILL.id}, tenant_id FROM roles WHERE name = ${role} AND is_system_default
      ON CONFLICT DO NOTHING
    `.execute(db);
  }
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`DELETE FROM role_permissions WHERE permission_id = ${BILL.id}`.execute(db);
  await sql`DELETE FROM permissions WHERE id = ${BILL.id}`.execute(db);
  await sql`DROP TABLE sales_billings`.execute(db);
}

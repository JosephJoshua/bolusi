// BPJS in Bayar gaji (owner decision 2026-12-09): optional for the business, off unless the main
// owner turns it on. One setting for the business (rates kept as JSON), each person's programmes at
// a store, and on every payout the worker's share held back and the store's share for the month.
// Mirrors client migration 73.
import { sql, type Kysely } from 'kysely';

import { secureTenantTable } from '../src/schema/security.js';

const PERMISSION = {
  id: 'pay.manage_payroll',
  action: 'manage_payroll',
  scope: 'tenant',
  isDangerous: true,
  description: 'Can turn BPJS on for the whole business and set its rates.',
} as const;

export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
    CREATE TABLE pay_bpjs_settings (
      id         uuid PRIMARY KEY,
      tenant_id  uuid NOT NULL REFERENCES tenants(id),
      enabled    integer NOT NULL,
      rates_json text NOT NULL,
      set_by     uuid NOT NULL,
      set_at     bigint NOT NULL
    )
  `.execute(db);
  await sql`CREATE INDEX idx_pay_bpjs_settings_tenant ON pay_bpjs_settings (tenant_id, set_at)`.execute(
    db,
  );
  await secureTenantTable(db, 'pay_bpjs_settings');
  await sql`
    CREATE TABLE pay_bpjs_terms (
      id              uuid PRIMARY KEY,
      tenant_id       uuid NOT NULL REFERENCES tenants(id),
      store_id        uuid NOT NULL REFERENCES stores(id),
      user_id         uuid NOT NULL,
      programmes_json text NOT NULL,
      wage            bigint,
      set_by          uuid NOT NULL,
      set_at          bigint NOT NULL
    )
  `.execute(db);
  await sql`CREATE INDEX idx_pay_bpjs_terms_user ON pay_bpjs_terms (store_id, user_id, set_at)`.execute(
    db,
  );
  await secureTenantTable(db, 'pay_bpjs_terms');
  await sql`ALTER TABLE pay_payouts ADD COLUMN bpjs bigint NOT NULL DEFAULT 0`.execute(db);
  await sql`ALTER TABLE pay_payouts ADD COLUMN bpjs_store bigint NOT NULL DEFAULT 0`.execute(db);
  await sql`
    INSERT INTO permissions (id, module, action, scope, description, is_dangerous)
    VALUES (${PERMISSION.id}, 'pay', ${PERMISSION.action}, ${PERMISSION.scope},
      ${PERMISSION.description}, ${PERMISSION.isDangerous})
    ON CONFLICT (id) DO UPDATE SET
      module = EXCLUDED.module, action = EXCLUDED.action, scope = EXCLUDED.scope,
      description = EXCLUDED.description, is_dangerous = EXCLUDED.is_dangerous
  `.execute(db);
  // The business's own setting: the main owner's, as the price categories are.
  await sql`
    INSERT INTO role_permissions (role_id, permission_id, tenant_id)
    SELECT id, ${PERMISSION.id}, tenant_id FROM roles WHERE name = 'main_owner' AND is_system_default
    ON CONFLICT DO NOTHING
  `.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`DELETE FROM role_permissions WHERE permission_id = ${PERMISSION.id}`.execute(db);
  await sql`DELETE FROM permissions WHERE id = ${PERMISSION.id}`.execute(db);
  await sql`ALTER TABLE pay_payouts DROP COLUMN bpjs_store`.execute(db);
  await sql`ALTER TABLE pay_payouts DROP COLUMN bpjs`.execute(db);
  await sql`DROP TABLE pay_bpjs_terms`.execute(db);
  await sql`DROP TABLE pay_bpjs_settings`.execute(db);
}

// Supplier returns ("Retur ke supplier", transfers-bills-returns.md): parts a store sends back to a
// supplier, what came of them (replaced, refused or credited), and the supplier's credit notes.
// Mirrors client migration 44.
//
// A return's parts and outcomes are read by whoever buys for the store; a credit note carries money
// and is read only with `purchasing.bills`. "Retur ke supplier" is seeded and granted to the
// owners' system-default roles of existing tenants, as provisioning gives new tenants.
import { sql, type Kysely } from 'kysely';

import { secureTenantTable } from '../src/schema/security.js';

const PERMISSION = {
  id: 'inventory.return_parts',
  action: 'return_parts',
  description:
    'Can send parts back to a supplier from stock or Rusak, and settle the return: a replacement in, parts the supplier refused back, or credit.',
} as const;
const OWNER_ROLES = ['main_owner', 'store_owner'] as const;

export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
    CREATE TABLE purchasing_returns (
      id            uuid PRIMARY KEY,
      tenant_id     uuid NOT NULL REFERENCES tenants(id),
      store_id      uuid NOT NULL REFERENCES stores(id),
      return_number text NOT NULL,
      supplier_id   uuid NOT NULL,
      order_id      uuid,
      reason        text NOT NULL,
      sent_by       uuid NOT NULL,
      sent_at       bigint NOT NULL
    )
  `.execute(db);
  await sql`CREATE INDEX idx_purchasing_returns_store ON purchasing_returns (store_id, sent_at)`.execute(
    db,
  );
  await secureTenantTable(db, 'purchasing_returns');

  await sql`
    CREATE TABLE purchasing_return_lines (
      return_id uuid NOT NULL,
      tenant_id uuid NOT NULL REFERENCES tenants(id),
      item_id   uuid NOT NULL,
      item_name text NOT NULL,
      qty       integer NOT NULL,
      place     text NOT NULL,
      PRIMARY KEY (return_id, item_id)
    )
  `.execute(db);
  await secureTenantTable(db, 'purchasing_return_lines');

  await sql`
    CREATE TABLE purchasing_return_settlements (
      id        uuid PRIMARY KEY,
      tenant_id uuid NOT NULL REFERENCES tenants(id),
      store_id  uuid NOT NULL REFERENCES stores(id),
      return_id uuid NOT NULL,
      outcome   text NOT NULL,
      note      text,
      user_id   uuid NOT NULL,
      at        bigint NOT NULL
    )
  `.execute(db);
  await sql`CREATE INDEX idx_purchasing_return_settlements_return ON purchasing_return_settlements (return_id)`.execute(
    db,
  );
  await secureTenantTable(db, 'purchasing_return_settlements');

  await sql`
    CREATE TABLE purchasing_return_settlement_lines (
      settlement_id uuid NOT NULL,
      tenant_id     uuid NOT NULL REFERENCES tenants(id),
      item_id       uuid NOT NULL,
      qty           integer NOT NULL,
      PRIMARY KEY (settlement_id, item_id)
    )
  `.execute(db);
  await secureTenantTable(db, 'purchasing_return_settlement_lines');

  await sql`
    CREATE TABLE purchasing_credits (
      id          uuid PRIMARY KEY,
      tenant_id   uuid NOT NULL REFERENCES tenants(id),
      store_id    uuid NOT NULL REFERENCES stores(id),
      supplier_id uuid NOT NULL,
      bill_id     uuid,
      return_id   uuid,
      amount      bigint NOT NULL,
      reference   text,
      note        text,
      created_by  uuid NOT NULL,
      created_at  bigint NOT NULL
    )
  `.execute(db);
  await sql`CREATE INDEX idx_purchasing_credits_store ON purchasing_credits (store_id, supplier_id)`.execute(
    db,
  );
  await secureTenantTable(db, 'purchasing_credits');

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
  await sql`DROP TABLE purchasing_credits`.execute(db);
  await sql`DROP TABLE purchasing_return_settlement_lines`.execute(db);
  await sql`DROP TABLE purchasing_return_settlements`.execute(db);
  await sql`DROP TABLE purchasing_return_lines`.execute(db);
  await sql`DROP TABLE purchasing_returns`.execute(db);
}

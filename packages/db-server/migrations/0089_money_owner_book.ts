// The owners' book (owner decision 2026-12-09): supplier and Gudang payments through a bank account
// or the owner's own money, kept off store devices. Mirrors client migration 65; the lines are
// shaped as money_lines.
import { sql, type Kysely } from 'kysely';

import { secureTenantTable } from '../src/schema/security.js';

export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
    CREATE TABLE money_owner_entries (
      id          uuid PRIMARY KEY,
      tenant_id   uuid NOT NULL REFERENCES tenants(id),
      store_id    uuid NOT NULL REFERENCES stores(id),
      kind        text NOT NULL,
      account     text NOT NULL,
      amount      bigint NOT NULL,
      created_by  uuid NOT NULL,
      created_at  bigint NOT NULL,
      voided_by   uuid,
      voided_at   bigint,
      void_reason text
    )
  `.execute(db);
  await sql`CREATE INDEX idx_money_owner_entries_store ON money_owner_entries (store_id, created_at)`.execute(
    db,
  );
  await secureTenantTable(db, 'money_owner_entries');
  await sql`
    CREATE TABLE money_owner_lines (
      id            text PRIMARY KEY,
      tenant_id     uuid NOT NULL REFERENCES tenants(id),
      store_id      uuid NOT NULL REFERENCES stores(id),
      entry_id      uuid NOT NULL,
      account       text NOT NULL,
      document_kind text,
      document_id   uuid,
      debit         bigint NOT NULL,
      credit        bigint NOT NULL,
      at            bigint NOT NULL
    )
  `.execute(db);
  await sql`CREATE INDEX idx_money_owner_lines_entry ON money_owner_lines (entry_id)`.execute(db);
  await sql`CREATE INDEX idx_money_owner_lines_store_account ON money_owner_lines (store_id, account, at)`.execute(
    db,
  );
  await secureTenantTable(db, 'money_owner_lines');
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`DROP TABLE money_owner_lines`.execute(db);
  await sql`DROP TABLE money_owner_entries`.execute(db);
}

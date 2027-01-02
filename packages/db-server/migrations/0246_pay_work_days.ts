// One day of a person set apart from their week: a swapped day off, or another start time. Mirrors
// client migration 165.
import { sql, type Kysely } from 'kysely';

import { secureTenantTable } from '../src/schema/security.js';

export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
    CREATE TABLE pay_work_days (
      id        uuid PRIMARY KEY,
      tenant_id uuid NOT NULL REFERENCES tenants(id),
      store_id  uuid NOT NULL REFERENCES stores(id),
      user_id   uuid NOT NULL,
      day       text NOT NULL,
      work_json text NOT NULL,
      set_by    uuid NOT NULL,
      set_at    bigint NOT NULL
    )
  `.execute(db);
  await sql`CREATE INDEX idx_pay_work_days_store ON pay_work_days (store_id, set_at)`.execute(db);
  await secureTenantTable(db, 'pay_work_days');
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`DROP TABLE pay_work_days`.execute(db);
}

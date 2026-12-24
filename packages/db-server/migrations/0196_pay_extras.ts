// THR and bonus (owner decision 2026-12-24): whose holiday each person's THR goes with and their
// first day of work, each THR and bonus given, and the bonus a month's pay paid with the records it
// settled. Mirrors client migration 129.
import { sql, type Kysely } from 'kysely';

import { secureTenantTable } from '../src/schema/security.js';

const DESCRIPTION =
  'Can set staff salaries and commission rates, change commission by hand, give THR and bonuses, cancel pay records and write off kasbon.';
const DESCRIPTION_BEFORE =
  'Can set staff salaries and commission rates, change commission by hand, cancel pay records and write off kasbon.';

export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
    CREATE TABLE pay_thr_terms (
      id        uuid PRIMARY KEY,
      tenant_id uuid NOT NULL REFERENCES tenants(id),
      store_id  uuid NOT NULL REFERENCES stores(id),
      user_id   uuid NOT NULL,
      holiday   text NOT NULL,
      start_day text NOT NULL,
      set_by    uuid NOT NULL,
      set_at    bigint NOT NULL
    )
  `.execute(db);
  await sql`CREATE INDEX idx_pay_thr_terms_user ON pay_thr_terms (store_id, user_id, set_at)`.execute(
    db,
  );
  await secureTenantTable(db, 'pay_thr_terms');
  await sql`
    CREATE TABLE pay_extras (
      id          uuid PRIMARY KEY,
      tenant_id   uuid NOT NULL REFERENCES tenants(id),
      store_id    uuid NOT NULL REFERENCES stores(id),
      user_id     uuid NOT NULL,
      kind        text NOT NULL,
      amount      bigint NOT NULL,
      account     text,
      note        text,
      holiday     text,
      holiday_day text,
      created_by  uuid NOT NULL,
      created_at  bigint NOT NULL,
      voided_by   uuid,
      voided_at   bigint,
      void_reason text
    )
  `.execute(db);
  await sql`CREATE INDEX idx_pay_extras_user ON pay_extras (store_id, user_id, created_at)`.execute(
    db,
  );
  await secureTenantTable(db, 'pay_extras');
  await sql`
    ALTER TABLE pay_payouts
      ADD COLUMN bonus bigint NOT NULL DEFAULT 0,
      ADD COLUMN extras_json text NOT NULL DEFAULT '[]'
  `.execute(db);
  await sql`UPDATE permissions SET description = ${DESCRIPTION} WHERE id = 'pay.manage'`.execute(
    db,
  );
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`UPDATE permissions SET description = ${DESCRIPTION_BEFORE} WHERE id = 'pay.manage'`.execute(
    db,
  );
  await sql`ALTER TABLE pay_payouts DROP COLUMN extras_json, DROP COLUMN bonus`.execute(db);
  await sql`DROP TABLE pay_extras`.execute(db);
  await sql`DROP TABLE pay_thr_terms`.execute(db);
}

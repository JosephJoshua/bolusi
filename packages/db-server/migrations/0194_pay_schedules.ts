// Weekly days off, own start times and forgotten clocks (owner decision 2026-12-24): each schedule
// set for a person, and each clock added afterwards for who forgot it. Mirrors client migration 127.
import { sql, type Kysely } from 'kysely';

import { secureTenantTable } from '../src/schema/security.js';

const DESCRIPTION =
  "Can see everyone's clock-ins and outs, the late list and clocks far from the store, and record staff leave, their days off and forgotten clocks.";
const DESCRIPTION_BEFORE =
  "Can see everyone's clock-ins and outs, the late list and clocks far from the store, and record staff leave.";

export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
    CREATE TABLE pay_schedules (
      id        uuid PRIMARY KEY,
      tenant_id uuid NOT NULL REFERENCES tenants(id),
      store_id  uuid NOT NULL REFERENCES stores(id),
      user_id   uuid NOT NULL,
      week_json text NOT NULL,
      set_by    uuid NOT NULL,
      set_at    bigint NOT NULL
    )
  `.execute(db);
  await sql`CREATE INDEX idx_pay_schedules_store ON pay_schedules (store_id, set_at)`.execute(db);
  await secureTenantTable(db, 'pay_schedules');
  await sql`
    CREATE TABLE pay_clock_corrections (
      id         uuid PRIMARY KEY,
      tenant_id  uuid NOT NULL REFERENCES tenants(id),
      store_id   uuid NOT NULL REFERENCES stores(id),
      user_id    uuid NOT NULL,
      kind       text NOT NULL,
      at         bigint NOT NULL,
      note       text NOT NULL,
      created_by uuid NOT NULL,
      created_at bigint NOT NULL,
      voided_by  uuid,
      voided_at  bigint
    )
  `.execute(db);
  await sql`CREATE INDEX idx_pay_clock_corrections_store ON pay_clock_corrections (store_id, at)`.execute(
    db,
  );
  await secureTenantTable(db, 'pay_clock_corrections');
  await sql`UPDATE permissions SET description = ${DESCRIPTION} WHERE id = 'pay.attendance'`.execute(
    db,
  );
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`UPDATE permissions SET description = ${DESCRIPTION_BEFORE} WHERE id = 'pay.attendance'`.execute(
    db,
  );
  await sql`DROP TABLE pay_clock_corrections`.execute(db);
  await sql`DROP TABLE pay_schedules`.execute(db);
}

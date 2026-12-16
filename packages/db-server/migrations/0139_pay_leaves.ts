// Leave in attendance (owner decision 2026-12-16): cuti, izin, sakit or libur from a store day for a
// number of days, recorded by whoever keeps Absensi, so those days are not counted as missing.
// Mirrors client migration 102.
import { sql, type Kysely } from 'kysely';

import { secureTenantTable } from '../src/schema/security.js';

const DESCRIPTION =
  "Can see everyone's clock-ins and outs, the late list and clocks far from the store, and record staff leave.";
const DESCRIPTION_BEFORE =
  "Can see everyone's clock-ins and outs, the late list and clocks far from the store.";

export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
    CREATE TABLE pay_leaves (
      id         uuid PRIMARY KEY,
      tenant_id  uuid NOT NULL REFERENCES tenants(id),
      store_id   uuid NOT NULL REFERENCES stores(id),
      user_id    uuid NOT NULL,
      kind       text NOT NULL,
      from_day   text NOT NULL,
      to_day     text NOT NULL,
      note       text,
      created_by uuid NOT NULL,
      created_at bigint NOT NULL,
      voided_by  uuid,
      voided_at  bigint
    )
  `.execute(db);
  await sql`CREATE INDEX idx_pay_leaves_store ON pay_leaves (store_id, from_day)`.execute(db);
  await secureTenantTable(db, 'pay_leaves');
  await sql`UPDATE permissions SET description = ${DESCRIPTION} WHERE id = 'pay.attendance'`.execute(
    db,
  );
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`UPDATE permissions SET description = ${DESCRIPTION_BEFORE} WHERE id = 'pay.attendance'`.execute(
    db,
  );
  await sql`DROP TABLE pay_leaves`.execute(db);
}

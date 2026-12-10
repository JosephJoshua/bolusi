// Attendance ("Absen", owner decision 2026-12-10): everyone clocks in and out with a photo on the
// store's device, and the owner sets each store's start time and spot. Where the device was is
// kept from the op's signed envelope. Mirrors client migration 86.
//
// Every role clocks, as every role reads its own pay (role-abilities ROLE_BASE_PERMISSIONS), so the
// permission is granted to every role there is, the owners' and the ones an owner made.
import { sql, type Kysely } from 'kysely';

import { secureTenantTable } from '../src/schema/security.js';

const PERMISSION = {
  id: 'pay.clock',
  action: 'clock',
  scope: 'store',
  isDangerous: false,
  description: 'Can clock in and out with a photo, and see who is in today.',
} as const;

export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
    CREATE TABLE pay_attendance (
      id         uuid PRIMARY KEY,
      tenant_id  uuid NOT NULL REFERENCES tenants(id),
      store_id   uuid NOT NULL REFERENCES stores(id),
      user_id    uuid NOT NULL,
      kind       text NOT NULL,
      at         bigint NOT NULL,
      photo_json text NOT NULL,
      lat_e6     integer,
      lng_e6     integer,
      accuracy_m integer
    )
  `.execute(db);
  await sql`CREATE INDEX idx_pay_attendance_store ON pay_attendance (store_id, at)`.execute(db);
  await secureTenantTable(db, 'pay_attendance');
  await sql`
    CREATE TABLE pay_store_attendance (
      id            uuid PRIMARY KEY,
      tenant_id     uuid NOT NULL REFERENCES tenants(id),
      store_id      uuid NOT NULL REFERENCES stores(id),
      start_minutes integer,
      lat_e6        integer,
      lng_e6        integer,
      set_by        uuid NOT NULL,
      set_at        bigint NOT NULL
    )
  `.execute(db);
  await sql`CREATE INDEX idx_pay_store_attendance_store ON pay_store_attendance (store_id, set_at)`.execute(
    db,
  );
  await secureTenantTable(db, 'pay_store_attendance');
  await sql`
    INSERT INTO permissions (id, module, action, scope, description, is_dangerous)
    VALUES (${PERMISSION.id}, 'pay', ${PERMISSION.action}, ${PERMISSION.scope},
      ${PERMISSION.description}, ${PERMISSION.isDangerous})
    ON CONFLICT (id) DO UPDATE SET
      module = EXCLUDED.module, action = EXCLUDED.action, scope = EXCLUDED.scope,
      description = EXCLUDED.description, is_dangerous = EXCLUDED.is_dangerous
  `.execute(db);
  await sql`
    INSERT INTO role_permissions (role_id, permission_id, tenant_id)
    SELECT id, ${PERMISSION.id}, tenant_id FROM roles
    ON CONFLICT DO NOTHING
  `.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`DELETE FROM role_permissions WHERE permission_id = ${PERMISSION.id}`.execute(db);
  await sql`DELETE FROM permissions WHERE id = ${PERMISSION.id}`.execute(db);
  await sql`DROP TABLE pay_store_attendance`.execute(db);
  await sql`DROP TABLE pay_attendance`.execute(db);
}

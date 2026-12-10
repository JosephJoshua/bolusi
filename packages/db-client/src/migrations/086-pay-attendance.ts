// Client migration 86 — attendance ("Absen"): each clock with its photo and place, and each store's
// start time and spot (`pay`). Mirrors server migration 0118.
import type { ClientMigration } from './types.js';

export const payAttendanceMigration: ClientMigration = {
  version: 86,
  name: 'pay_attendance',
  statements: [
    `CREATE TABLE pay_attendance (
  id         TEXT PRIMARY KEY,
  tenant_id  TEXT NOT NULL,
  store_id   TEXT NOT NULL,
  user_id    TEXT NOT NULL,
  kind       TEXT NOT NULL,
  at         INTEGER NOT NULL,
  photo_json TEXT NOT NULL,
  lat_e6     INTEGER,
  lng_e6     INTEGER,
  accuracy_m INTEGER
)`,
    `CREATE INDEX idx_pay_attendance_store ON pay_attendance (store_id, at)`,
    `CREATE TABLE pay_store_attendance (
  id            TEXT PRIMARY KEY,
  tenant_id     TEXT NOT NULL,
  store_id      TEXT NOT NULL,
  start_minutes INTEGER,
  lat_e6        INTEGER,
  lng_e6        INTEGER,
  set_by        TEXT NOT NULL,
  set_at        INTEGER NOT NULL
)`,
    `CREATE INDEX idx_pay_store_attendance_store ON pay_store_attendance (store_id, set_at)`,
  ],
};

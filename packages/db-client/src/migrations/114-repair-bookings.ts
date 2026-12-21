// Client migration 114: bookings, "Janji servis" (`repair`). Mirrors server 0167.
//
// Customer name, phone and problem are sealed at rest (crypto/column-encryption-plugin.ts).
import type { ClientMigration } from './types.js';

export const repairBookingsMigration: ClientMigration = {
  version: 114,
  name: 'repair_bookings',
  statements: [
    `CREATE TABLE repair_bookings (
  id                TEXT PRIMARY KEY,
  tenant_id         TEXT NOT NULL,
  store_id          TEXT NOT NULL,
  customer_name     TEXT NOT NULL,
  customer_phone    TEXT,
  device_brand      TEXT NOT NULL,
  device_model      TEXT NOT NULL,
  repair_types_json TEXT NOT NULL,
  problem           TEXT NOT NULL,
  slot_at           INTEGER NOT NULL,
  made_by           TEXT NOT NULL,
  made_at           INTEGER NOT NULL,
  reminded_by       TEXT,
  reminded_at       INTEGER,
  cancelled_by      TEXT,
  cancelled_at      INTEGER,
  ticket_id         TEXT,
  arrived_at        INTEGER
)`,
    `CREATE INDEX idx_repair_bookings_slot ON repair_bookings (tenant_id, store_id, slot_at)`,
    `CREATE INDEX idx_repair_bookings_ticket ON repair_bookings (ticket_id)`,
  ],
};

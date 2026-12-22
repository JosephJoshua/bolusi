// Client migration 120: customers ask for a booking on the store's page (`repair`). Mirrors server
// 0174.
import type { ClientMigration } from './types.js';

export const repairBookingRequestsMigration: ClientMigration = {
  version: 120,
  name: 'repair_booking_requests',
  statements: [
    `ALTER TABLE repair_bookings ADD COLUMN requested_at INTEGER`,
    `ALTER TABLE repair_bookings ADD COLUMN requested_slot_at INTEGER`,
    `ALTER TABLE repair_bookings ADD COLUMN proposed_by TEXT`,
    `ALTER TABLE repair_bookings ADD COLUMN proposed_at INTEGER`,
    `ALTER TABLE repair_bookings ADD COLUMN confirmed_by TEXT`,
    `ALTER TABLE repair_bookings ADD COLUMN confirmed_at INTEGER`,
    `CREATE TABLE repair_booking_links (
  store_id  TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  code      TEXT,
  nonce     TEXT,
  set_by    TEXT NOT NULL,
  set_at    INTEGER NOT NULL
)`,
  ],
};

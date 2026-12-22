// Client migration 121: a booking names the sparepart its repair needs (`repair`). Mirrors server
// 0176.
import type { ClientMigration } from './types.js';

export const repairBookingPartsMigration: ClientMigration = {
  version: 121,
  name: 'repair_booking_parts',
  statements: [
    `ALTER TABLE repair_bookings ADD COLUMN part_item_id TEXT`,
    `ALTER TABLE repair_bookings ADD COLUMN part_name TEXT`,
  ],
};

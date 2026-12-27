// Client migration 150: an izin may be for part of a day, from which minute until which. Mirrors
// server migration 0225.
import type { ClientMigration } from './types.js';

export const payLeaveHoursMigration: ClientMigration = {
  version: 150,
  name: 'pay_leave_hours',
  statements: [
    `ALTER TABLE pay_leaves ADD COLUMN from_minutes INTEGER`,
    `ALTER TABLE pay_leaves ADD COLUMN to_minutes INTEGER`,
  ],
};

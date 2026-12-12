// Client migration 96 — the grace an owner gives with a store's start time (`pay`): minutes after
// it before a clock in counts as late; start times set before it keep the old fixed 10. Mirrors
// server migration 0128.
import type { ClientMigration } from './types.js';

export const payAttendanceGraceMigration: ClientMigration = {
  version: 96,
  name: 'pay_attendance_grace',
  statements: [
    `ALTER TABLE pay_store_attendance ADD COLUMN grace_minutes INTEGER NOT NULL DEFAULT 10`,
  ],
};

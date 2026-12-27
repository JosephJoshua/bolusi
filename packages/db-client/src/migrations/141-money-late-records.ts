// Client migration 141: when a record entered late was written down, beside the day the money
// moved. Mirrors server migration 0209.
import type { ClientMigration } from './types.js';

export const moneyLateRecordsMigration: ClientMigration = {
  version: 141,
  name: 'money_late_records',
  statements: [
    `ALTER TABLE money_entries ADD COLUMN recorded_at INTEGER`,
    `ALTER TABLE money_owner_entries ADD COLUMN recorded_at INTEGER`,
  ],
};

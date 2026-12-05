// Client migration 35 — reminding customers (product-scope.md, "Reminders and a customer's past
// repairs").
//
// Mirrors server migration 0071. Each store may set when its customers are reminded about a phone
// waiting to be collected, and where they leave a review after pickup. The reminders themselves
// are ticket history events, so no ticket column changes.
import type { ClientMigration } from './types.js';

export const repairRemindersMigration: ClientMigration = {
  version: 57,
  name: 'repair_reminders',
  statements: [
    `CREATE TABLE repair_store_reminders (
  store_id         TEXT PRIMARY KEY,
  tenant_id        TEXT NOT NULL,
  pickup_days_json TEXT NOT NULL,
  review_days      INTEGER NOT NULL,
  review_link      TEXT,
  updated_by       TEXT NOT NULL,
  updated_at       INTEGER NOT NULL
)`,
  ],
};

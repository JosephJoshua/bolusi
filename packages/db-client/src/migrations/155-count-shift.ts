// Client migration 155: whether a cash count opened the drawer, closed it or handed it to the next
// cashier. Mirrors server 0232. A count from before it closed the drawer, and holds none.
import type { ClientMigration } from './types.js';

export const countShiftMigration: ClientMigration = {
  version: 155,
  name: 'count_shift',
  statements: [`ALTER TABLE money_entries ADD COLUMN count_shift TEXT`],
};

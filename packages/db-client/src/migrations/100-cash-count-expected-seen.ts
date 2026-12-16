// Client migration 100: what a cash count was checked against on its device. Mirrors server 0134.
//
// A change made elsewhere before a count and synced after it moves the count's difference; the
// counter only ever saw the drawer as their device had it, so a check is open only if it was off
// there too.
import type { ClientMigration } from './types.js';

export const cashCountExpectedSeenMigration: ClientMigration = {
  version: 100,
  name: 'cash_count_expected_seen',
  statements: [`ALTER TABLE money_entries ADD COLUMN expected_seen INTEGER`],
};

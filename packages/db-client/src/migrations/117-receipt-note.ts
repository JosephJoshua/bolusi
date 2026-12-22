// Client migration 117: the store's own closing text on its sale receipts, beside the rest of what
// its papers print. Mirrors server migration 0171.
import type { ClientMigration } from './types.js';

export const receiptNoteMigration: ClientMigration = {
  version: 117,
  name: 'receipt_note',
  statements: [`ALTER TABLE repair_store_print_settings ADD COLUMN receipt_note TEXT`],
};

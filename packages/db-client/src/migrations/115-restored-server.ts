// Client migration 115: sending again what a restored server lost (core sync/restored.ts).
//
// The server's log can end earlier than this device's own chain: it was restored from a backup.
// The device's changes after that point go back on the queue. Its refused ones stay refused, but
// their places in the chain must be filled again too: `resend_refused_after` is the position above
// which they are sent along, NULL when there is nothing to send again.
import type { ClientMigration } from './types.js';

export const restoredServerMigration: ClientMigration = {
  version: 115,
  name: 'restored_server',
  statements: [`ALTER TABLE sync_state ADD COLUMN resend_refused_after INTEGER`],
};

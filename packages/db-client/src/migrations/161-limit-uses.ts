// Client migration 161: what each person used today of the limit on discounts, refunds and Bayar
// nanti (core sync/limit-uses.ts). `heard`: named by the server's last pull, which replaces those;
// the others are this device's own.
//
// A limited role now has one amount per servisan or sale and one per day for all of them; the
// amounts per kind held here are the server's to replace with its next bundle, and read as Rp 0
// until then.
import type { ClientMigration } from './types.js';

export const limitUsesMigration: ClientMigration = {
  version: 161,
  name: 'limit_uses',
  statements: [
    `CREATE TABLE limit_uses (
      op_id     TEXT NOT NULL,
      kind      TEXT NOT NULL,
      record_id TEXT NOT NULL,
      store_id  TEXT NOT NULL,
      user_id   TEXT NOT NULL,
      day       TEXT NOT NULL,
      amount    INTEGER NOT NULL,
      heard     INTEGER NOT NULL,
      PRIMARY KEY (op_id, kind, record_id)
    )`,
  ],
};

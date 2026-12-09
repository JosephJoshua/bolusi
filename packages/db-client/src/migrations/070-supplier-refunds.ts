// Client migration 70 — money a supplier gave back ("Terima uang dari supplier", owner decision
// 2026-12-09): the store's credit with them paid out in cash or by transfer, lowering that credit.
//
// Mirrors server migration 0094. Read with "Tagihan supplier", as supplier payments are.
import type { ClientMigration } from './types.js';

export const supplierRefundsMigration: ClientMigration = {
  version: 70,
  name: 'supplier_refunds',
  statements: [
    `CREATE TABLE purchasing_refunds (
  id          TEXT PRIMARY KEY,
  tenant_id   TEXT NOT NULL,
  store_id    TEXT NOT NULL,
  supplier_id TEXT NOT NULL,
  amount      INTEGER NOT NULL,
  account     TEXT NOT NULL,
  reference   TEXT,
  note        TEXT,
  created_by  TEXT NOT NULL,
  created_at  INTEGER NOT NULL
)`,
    `CREATE INDEX idx_purchasing_refunds_supplier ON purchasing_refunds (store_id, supplier_id)`,
  ],
};

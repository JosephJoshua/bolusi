// Client migration 64 — Bayar ke Gudang (owner decision 2026-12-09): money a store paid a Gudang
// for parts it sent at harga kirim. Mirrors server migration 0088.
import type { ClientMigration } from './types.js';

export const gudangPaymentsMigration: ClientMigration = {
  version: 64,
  name: 'gudang_payments',
  statements: [
    `CREATE TABLE purchasing_gudang_payments (
  id          TEXT PRIMARY KEY,
  tenant_id   TEXT NOT NULL,
  store_id    TEXT NOT NULL,
  gudang_id   TEXT NOT NULL,
  amount      INTEGER NOT NULL,
  source      TEXT NOT NULL,
  reference   TEXT,
  note        TEXT,
  created_by  TEXT NOT NULL,
  created_at  INTEGER NOT NULL,
  voided_by   TEXT,
  voided_at   INTEGER,
  void_reason TEXT
)`,
    `CREATE INDEX idx_purchasing_gudang_payments_store ON purchasing_gudang_payments (store_id, gudang_id)`,
  ],
};

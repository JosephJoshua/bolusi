// Client migration 162: the technician's own percentage of the installation fee on "Beli + pasang
// sparepart" (`pay`). Mirrors server migration 0243.
import type { ClientMigration } from './types.js';

export const installCommissionMigration: ClientMigration = {
  version: 162,
  name: 'install_commission',
  statements: [
    `CREATE TABLE pay_store_install_rates (
  id                TEXT PRIMARY KEY,
  tenant_id         TEXT NOT NULL,
  store_id          TEXT NOT NULL,
  commission_tenths INTEGER,
  set_by            TEXT NOT NULL,
  set_at            INTEGER NOT NULL
)`,
    `CREATE INDEX idx_pay_store_install_rates_store ON pay_store_install_rates (store_id, set_at)`,
  ],
};

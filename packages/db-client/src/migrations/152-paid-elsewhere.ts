// Client migration 152: what this store's people were set and paid at the business's other stores,
// for the PPh 21, BPJS and THR that count once per person. Not a projection: each pull that brings
// the store's pay replaces it (core sync/paid-elsewhere.ts).
import type { ClientMigration } from './types.js';

export const paidElsewhereMigration: ClientMigration = {
  version: 152,
  name: 'paid_elsewhere',
  statements: [
    `CREATE TABLE paid_elsewhere (
      id TEXT PRIMARY KEY,
      record TEXT NOT NULL
    )`,
  ],
};

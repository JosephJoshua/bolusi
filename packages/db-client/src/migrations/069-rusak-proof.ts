// Client migration 69 — the photo a damaged part came back with (owner decision 2026-12-09): a
// technician's put-back into Rusak carries a note or a photo, which Perlu dicek shows the owner.
//
// Mirrors server migration 0093. Null for every movement without one.
import type { ClientMigration } from './types.js';

export const rusakProofMigration: ClientMigration = {
  version: 69,
  name: 'rusak_proof',
  statements: [`ALTER TABLE inventory_movements ADD COLUMN photo_json TEXT`],
};

// Client migration 150: the PPh 21 held back from a THR or bonus handed over once its year was
// settled. Mirrors server migration 0225.
import type { ClientMigration } from './types.js';

export const payExtraTaxMigration: ClientMigration = {
  version: 150,
  name: 'pay_extra_tax',
  statements: [`ALTER TABLE pay_extras ADD COLUMN pph21 INTEGER`],
};

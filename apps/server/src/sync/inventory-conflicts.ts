// `inventory:stock_lowered`: a single count that set a part's stock lower than the counting device
// showed. It writes parts off, so whoever counted gives a reason (inventory rules.ts), and the
// server flags it for the business owner to look at, whoever counted, as an approved opname is
// not. It never refuses it: a count that finds fewer on the shelf is the truth of the shelf.
import { INVENTORY_CONFLICT_KEY, INVENTORY_OP, countNeedsReason } from '@bolusi/modules/inventory';
import type { SignedOperation } from '@bolusi/schemas';

import type { InvariantCheck } from './conflict-detection.js';

function lowersStock(op: SignedOperation): boolean {
  const payload = op.payload as { readonly counted: number; readonly expected: number };
  return countNeedsReason(payload.counted, payload.expected);
}

export const INVENTORY_STOCK_LOWERED: InvariantCheck = {
  name: 'inventory:stock_lowered',
  appliesTo: [INVENTORY_OP.stockCounted],
  conflictKey: INVENTORY_CONFLICT_KEY.stockLowered,
  severity: 'significant',
  fires: (_db, op) => Promise.resolve(lowersStock(op)),
};

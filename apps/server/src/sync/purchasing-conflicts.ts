// `purchasing:order_over`: a delivery that brought some part of an order in above what was ordered,
// counting every delivery on it so far (two phones receiving the same box offline, or a supplier
// sending extra). The server accepts it, since the parts are on the shelf, and flags it for the owner
// to look at in Perlu dicek until marked checked, with the order a tap away to send the extra back.
import { INVENTORY_OP } from '@bolusi/modules/inventory';
import {
  PURCHASING_CONFLICT_KEY,
  PURCHASING_OP,
  deliveryRepricedToBill,
  receiptMakesOrderOver,
} from '@bolusi/modules/purchasing';

import type { InvariantCheck } from './conflict-detection.js';

export const PURCHASING_ORDER_OVER: InvariantCheck = {
  name: 'purchasing:order_over',
  appliesTo: [PURCHASING_OP.orderReceived],
  conflictKey: PURCHASING_CONFLICT_KEY.orderOver,
  severity: 'significant',
  // The tenant's database holds purchasing's tables, which the module's rules read by their own types.
  fires: (db, op) =>
    receiptMakesOrderOver(db as unknown as Parameters<typeof receiptMakesOrderOver>[0], op),
};

/**
 * `purchasing:bill_repriced`: the server repriced a delivery to its bill over the price typed at
 * receiving (the bill wins, owner decision 2026-12-10). Flagged for the owner so a wrong bill or a
 * wrong typed price is looked at. Only the server's own reprice: a person fixing a price is not.
 */
export const PURCHASING_BILL_REPRICED: InvariantCheck = {
  name: 'purchasing:bill_repriced',
  appliesTo: [INVENTORY_OP.stockCosted],
  conflictKey: PURCHASING_CONFLICT_KEY.billRepriced,
  severity: 'significant',
  async fires(db, op) {
    const system = await db
      .selectFrom('users')
      .select('id')
      .where('id', '=', op.userId)
      .where('isSystem', '=', true)
      .executeTakeFirst();
    return (
      system !== undefined &&
      deliveryRepricedToBill(db as unknown as Parameters<typeof deliveryRepricedToBill>[0], op)
    );
  },
};

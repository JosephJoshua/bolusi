// `purchasing:order_over`: a delivery that brought some part of an order in above what was ordered,
// counting every delivery on it so far (two phones receiving the same box offline, or a supplier
// sending extra). The server accepts it, since the parts are on the shelf, and flags it for the owner
// to look at in Perlu dicek until marked checked, with the order a tap away to send the extra back.
import {
  PURCHASING_CONFLICT_KEY,
  PURCHASING_OP,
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

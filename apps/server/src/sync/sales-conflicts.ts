// `sales:*_arrived_late`: a return or a warranty claim made in time by its phone's clock that reached
// the server after the deadline (modules shared/arrived-late.ts). Accepted, since a store's internet
// does go down; the owner sees both times and how long the phone had been offline in Perlu dicek.
import {
  SALES_CONFLICT_KEY,
  SALES_OP,
  claimArrivedLate,
  returnArrivedLate,
  soldTwice,
  soldTwiceCashiers,
} from '@bolusi/modules/sales';

import type { InvariantCheck } from './conflict-detection.js';

export const SALES_RETURN_ARRIVED_LATE: InvariantCheck = {
  name: 'sales:return_arrived_late',
  appliesTo: [SALES_OP.saleReturned, SALES_OP.saleExchanged],
  conflictKey: SALES_CONFLICT_KEY.returnArrivedLate,
  severity: 'significant',
  // The tenant's database holds sales' tables, which the module's check reads by their own types.
  fires: (db, op) =>
    returnArrivedLate(db as unknown as Parameters<typeof returnArrivedLate>[0], op),
  late: true,
};

export const SALES_CLAIM_ARRIVED_LATE: InvariantCheck = {
  name: 'sales:claim_arrived_late',
  appliesTo: [SALES_OP.warrantyClaimed],
  conflictKey: SALES_CONFLICT_KEY.claimArrivedLate,
  severity: 'significant',
  fires: (db, op) => claimArrivedLate(db as unknown as Parameters<typeof claimArrivedLate>[0], op),
  late: true,
};

/**
 * `sales:quote_sold_twice`: two devices offline each sold one penawaran, or one order sent to
 * the cashier. Both sales stand, as the
 * goods have gone; the one that arrived second waits for an owner in Perlu dicek.
 */
export const SALES_QUOTE_SOLD_TWICE: InvariantCheck = {
  name: 'sales:quote_sold_twice',
  appliesTo: [SALES_OP.saleRecorded],
  conflictKey: SALES_CONFLICT_KEY.quoteSoldTwice,
  severity: 'significant',
  fires: (db, op) => soldTwice(db as unknown as Parameters<typeof soldTwice>[0], op),
  // Neither cashier checks their own sale.
  entity: async (db, op) => ({
    entityType: op.entityType,
    entityId: op.entityId,
    authors: await soldTwiceCashiers(db as unknown as Parameters<typeof soldTwiceCashiers>[0], op),
  }),
};

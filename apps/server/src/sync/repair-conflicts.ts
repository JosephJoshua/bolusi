// `repair:below_list`: a servisan whose price came in below the price list's for its repairs (repair
// rules.ts `firstPriceBelowList`, `changeBelowList`). An intake is held to the list and refused below
// it; a first price set later on a Rp 0 servisan is not, since the counter may have agreed it before
// the list had the phone, and neither is a priced servisan whose repairs or phone changed after it
// was priced. So the server flags those for an owner in Perlu dicek instead.
import {
  REPAIR_CONFLICT_KEY,
  REPAIR_OP,
  changeBelowList,
  firstPriceBelowList,
} from '@bolusi/modules/repair';

import type { InvariantCheck } from './conflict-detection.js';

// The tenant's database holds repair's tables, which the module's rules read by their own types.
type RepairDb = Parameters<typeof firstPriceBelowList>[0];

export const REPAIR_BELOW_LIST: InvariantCheck = {
  name: 'repair:below_list',
  appliesTo: [
    REPAIR_OP.quoteChanged,
    REPAIR_OP.ticketRepairTypesChanged,
    REPAIR_OP.ticketDetailsCorrected,
  ],
  conflictKey: REPAIR_CONFLICT_KEY.belowList,
  severity: 'significant',
  fires: (db, op) =>
    op.type === REPAIR_OP.quoteChanged
      ? firstPriceBelowList(db as unknown as RepairDb, op)
      : changeBelowList(db as unknown as RepairDb, op),
};

// `repair:below_list`: a servisan taken in at Rp 0 whose first price came in below the price list's
// for its repairs (repair rules.ts `firstPriceBelowList`). An intake is held to the list and refused
// below it; a price set later is not, since the counter may have agreed it before the list had the
// phone. So the server flags it for an owner in Perlu dicek instead.
import { REPAIR_CONFLICT_KEY, REPAIR_OP, firstPriceBelowList } from '@bolusi/modules/repair';

import type { InvariantCheck } from './conflict-detection.js';

export const REPAIR_BELOW_LIST: InvariantCheck = {
  name: 'repair:below_list',
  appliesTo: [REPAIR_OP.quoteChanged],
  conflictKey: REPAIR_CONFLICT_KEY.belowList,
  severity: 'significant',
  // The tenant's database holds repair's tables, which the module's rules read by their own types.
  fires: (db, op) =>
    firstPriceBelowList(db as unknown as Parameters<typeof firstPriceBelowList>[0], op),
};

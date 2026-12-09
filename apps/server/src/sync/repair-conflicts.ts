// `repair:below_list`: a servisan whose price came in below the price list's for its repairs (repair
// rules.ts `firstPriceBelowList`, `changeBelowList`). An intake is held to the list and refused below
// it; a first price set later on a Rp 0 servisan is not, since the counter may have agreed it before
// the list had the phone, and neither is a priced servisan whose repairs or phone changed after it
// was priced. So the server flags those for an owner in Perlu dicek instead.
import {
  REPAIR_CONFLICT_KEY,
  REPAIR_OP,
  accessoriesRemoved,
  changeBelowList,
  firstPriceBelowList,
  pricedWithoutRepairType,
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

/**
 * `repair:no_repair_type`: a Selesai on a priced servisan with no repair type (owner decision
 * 2026-12-09). Repair types are optional, so the list's floor never judged its price; an owner checks
 * it. A servisan reopened and finished again while its flag still waits is not flagged twice.
 */
export const REPAIR_NO_REPAIR_TYPE: InvariantCheck = {
  name: 'repair:no_repair_type',
  appliesTo: [REPAIR_OP.markedRepaired],
  conflictKey: REPAIR_CONFLICT_KEY.noRepairType,
  severity: 'significant',
  fires: async (db, op) => {
    if (!(await pricedWithoutRepairType(db as unknown as RepairDb, op))) return false;
    const waiting = await db
      .selectFrom('conflicts')
      .select('id')
      .where('conflictKey', '=', REPAIR_CONFLICT_KEY.noRepairType)
      .where('entityId', '=', op.entityId)
      .where('status', 'in', ['detected', 'surfaced'])
      .executeTakeFirst();
    return waiting === undefined;
  },
};

/**
 * `repair:accessory_removed`: Ubah data took an accessory off a servisan's intake list, so the
 * handover no longer asks for it (owner decision 2026-12-09). An owner checks who removed what.
 */
export const REPAIR_ACCESSORY_REMOVED: InvariantCheck = {
  name: 'repair:accessory_removed',
  appliesTo: [REPAIR_OP.ticketDetailsCorrected],
  conflictKey: REPAIR_CONFLICT_KEY.accessoryRemoved,
  severity: 'significant',
  fires: (db, op) => accessoriesRemoved(db as unknown as RepairDb, op),
};

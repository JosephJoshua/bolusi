// `repair:below_list`: a servisan whose price came in below the price list's for its repairs (repair
// rules.ts `firstPriceBelowList`, `changeBelowList`). An intake is held to the list and refused below
// it; a first price set later on a Rp 0 servisan is not, since the counter may have agreed it before
// the list had the phone, and neither is a priced servisan whose repairs or phone changed after it
// was priced. So the server flags those for an owner in Perlu dicek instead, and an installation that
// charges less for its parts than the Jual price of those taken for it (`installPartsUndercharged`),
// once it is finished, or repriced or retyped after that.
import {
  REPAIR_CONFLICT_KEY,
  REPAIR_OP,
  accessoriesRemoved,
  cancelFeeUnflagged,
  claimArrivedLate,
  claimPartMissing,
  changeBelowList,
  firstPriceBelowList,
  installPartsUndercharged,
  partTakenAfterCancel,
  pricedWithoutRepairType,
  REPAIR_TICKET_ENTITY,
} from '@bolusi/modules/repair';
import { INVENTORY_OP } from '@bolusi/modules/inventory';

import type { TenantDb } from '@bolusi/db-server';

import type { InvariantCheck } from './conflict-detection.js';

// The tenant's database holds repair's tables, which the module's rules read by their own types.
type RepairDb = Parameters<typeof firstPriceBelowList>[0];

export const REPAIR_BELOW_LIST: InvariantCheck = {
  name: 'repair:below_list',
  appliesTo: [
    REPAIR_OP.quoteChanged,
    REPAIR_OP.ticketRepairTypesChanged,
    REPAIR_OP.ticketDetailsCorrected,
    REPAIR_OP.markedRepaired,
  ],
  conflictKey: REPAIR_CONFLICT_KEY.belowList,
  severity: 'significant',
  fires: async (db, op) => {
    const repairDb = db as unknown as RepairDb;
    if (
      (await installPartsUndercharged(repairDb, op)) &&
      (await noneWaiting(db, REPAIR_CONFLICT_KEY.belowList, op.entityId))
    ) {
      return true;
    }
    if (op.type === REPAIR_OP.markedRepaired) return false;
    return op.type === REPAIR_OP.quoteChanged
      ? firstPriceBelowList(repairDb, op)
      : changeBelowList(repairDb, op);
  },
};

/** Whether no flag of `conflictKey` on this servisan still waits for an owner. */
async function noneWaiting(db: TenantDb, conflictKey: string, entityId: string): Promise<boolean> {
  const waiting = await db
    .selectFrom('conflicts')
    .select('id')
    .where('conflictKey', '=', conflictKey)
    .where('entityId', '=', entityId)
    .where('status', 'in', ['detected', 'surfaced'])
    .executeTakeFirst();
  return waiting === undefined;
}

/**
 * `repair:no_repair_type`: a priced servisan with no repair type finished (owner decision
 * 2026-12-09), or a finished one given its first price. Repair types are optional, so the list's
 * floor never judged its price; an owner checks it. A servisan reopened and finished again, or priced
 * again, while its flag still waits is not flagged twice.
 */
export const REPAIR_NO_REPAIR_TYPE: InvariantCheck = {
  name: 'repair:no_repair_type',
  appliesTo: [REPAIR_OP.markedRepaired, REPAIR_OP.quoteChanged],
  conflictKey: REPAIR_CONFLICT_KEY.noRepairType,
  severity: 'significant',
  fires: async (db, op) =>
    (await pricedWithoutRepairType(db as unknown as RepairDb, op)) &&
    noneWaiting(db, REPAIR_CONFLICT_KEY.noRepairType, op.entityId),
};

/**
 * `repair:cancel_fee_low`: a cancel, or a change to its fee, charging less than the servisan should
 * have cost while its record does not show that cut (repair rules.ts `cancelFeeUnflagged`): a store's
 * fee recorded that these records do not give, a finished servisan cancelled below its price, or a
 * phone given back as beyond repair below the store's fee for it (a technician sets no fee). Not
 * refused, since a phone without internet may honestly have known older fees; an owner checks it.
 * One waiting flag per servisan.
 */
export const REPAIR_CANCEL_FEE_LOW: InvariantCheck = {
  name: 'repair:cancel_fee_low',
  appliesTo: [REPAIR_OP.ticketCancelled, REPAIR_OP.cancelFeeChanged, REPAIR_OP.unrepairableMarked],
  conflictKey: REPAIR_CONFLICT_KEY.cancelFeeLow,
  severity: 'significant',
  fires: async (db, op) =>
    (await cancelFeeUnflagged(db as unknown as RepairDb, op)) &&
    noneWaiting(db, REPAIR_CONFLICT_KEY.cancelFeeLow, op.entityId),
};

/**
 * `repair:unrepairable`: a technician gave a phone back as beyond repair (owner decision 2026-12-24).
 * It stands at once; an owner or Manajer looks at each, since a phone fixed off the books would look
 * the same. One waiting flag per servisan.
 */
export const REPAIR_UNREPAIRABLE: InvariantCheck = {
  name: 'repair:unrepairable',
  appliesTo: [REPAIR_OP.unrepairableMarked],
  conflictKey: REPAIR_CONFLICT_KEY.unrepairable,
  severity: 'significant',
  fires: (db, op) => noneWaiting(db, REPAIR_CONFLICT_KEY.unrepairable, op.entityId),
};

/**
 * `repair:shop_damage`: the shop broke something while repairing a phone (owner decision
 * 2026-12-27). An owner sees what and what it costs. One waiting flag per servisan; one checked is
 * raised again when what was written changes.
 */
export const REPAIR_SHOP_DAMAGE: InvariantCheck = {
  name: 'repair:shop_damage',
  appliesTo: [REPAIR_OP.shopDamageSet],
  conflictKey: REPAIR_CONFLICT_KEY.shopDamage,
  severity: 'significant',
  fires: (db, op) => noneWaiting(db, REPAIR_CONFLICT_KEY.shopDamage, op.entityId),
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

/**
 * `repair:claim_arrived_late`: a warranty claim opened before the warranty ended by its phone's
 * clock that reached the server after (modules repair/arrived-late.ts). It stands, judged by when it
 * was made; the owner sees both times and how long the phone had been offline.
 */
export const REPAIR_CLAIM_ARRIVED_LATE: InvariantCheck = {
  name: 'repair:claim_arrived_late',
  appliesTo: [REPAIR_OP.ticketOpened],
  conflictKey: REPAIR_CONFLICT_KEY.claimArrivedLate,
  severity: 'significant',
  fires: (db, op) => claimArrivedLate(db as unknown as Parameters<typeof claimArrivedLate>[0], op),
  late: true,
};

/**
 * `repair:part_after_cancel`: a part taken for a servisan that reached the server after another
 * device cancelled it, taken on a phone that still showed it in work (modules repair/part-use.ts
 * `partTakenAfterCancel`). The take stands, as the part did leave the shelf; the owner sees it on
 * the servisan in Perlu dicek and puts the part back or opens the servisan again. One waiting flag
 * per servisan.
 */
export const REPAIR_PART_AFTER_CANCEL: InvariantCheck = {
  name: 'repair:part_after_cancel',
  appliesTo: [INVENTORY_OP.itemTaken],
  conflictKey: REPAIR_CONFLICT_KEY.partAfterCancel,
  severity: 'significant',
  fires: async (db, op) => {
    const ticketId = await partTakenAfterCancel(db as unknown as RepairDb, op);
    return ticketId !== null && noneWaiting(db, REPAIR_CONFLICT_KEY.partAfterCancel, ticketId);
  },
  entity: async (db, op) => ({
    entityType: REPAIR_TICKET_ENTITY,
    entityId: (await partTakenAfterCancel(db as unknown as RepairDb, op)) ?? op.entityId,
  }),
};

/**
 * `repair:claim_part_missing`: a warranty claim finished as a failed part while nothing went into
 * Rusak for it (modules repair/rules.ts `claimPartMissing`). The claim stands; an owner or Manajer
 * finds the part, which may be claimed from its supplier, or puts the reason right. One waiting flag
 * per servisan.
 */
export const REPAIR_CLAIM_PART_MISSING: InvariantCheck = {
  name: 'repair:claim_part_missing',
  appliesTo: [REPAIR_OP.markedRepaired],
  conflictKey: REPAIR_CONFLICT_KEY.claimPartMissing,
  severity: 'significant',
  fires: async (db, op) =>
    (await claimPartMissing(db as unknown as RepairDb, op)) &&
    noneWaiting(db, REPAIR_CONFLICT_KEY.claimPartMissing, op.entityId),
};

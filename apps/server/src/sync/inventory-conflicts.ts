// `inventory:stock_lowered`: a single count that set a part's stock lower than the counting device
// showed, or lower than this store held at that moment by the server's own records (a phone that
// had not pulled a receipt yet, or one sending a low `expected`). It writes parts off, so whoever
// counted gives a reason when their device saw it (inventory rules.ts), and the server flags it for
// the business owner to look at, whoever counted, as an approved opname is not. It never refuses
// it: a count that finds fewer on the shelf is the truth of the shelf.
import {
  INVENTORY_CONFLICT_KEY,
  INVENTORY_OP,
  arrivesFromRusak,
  countLowersStock,
  countOddlyHigh,
  movesIntoRusak,
  oddCostsOf,
  settlesLost,
} from '@bolusi/modules/inventory';

import type { InvariantCheck } from './conflict-detection.js';

export const INVENTORY_STOCK_LOWERED: InvariantCheck = {
  name: 'inventory:stock_lowered',
  appliesTo: [INVENTORY_OP.stockCounted],
  conflictKey: INVENTORY_CONFLICT_KEY.stockLowered,
  severity: 'significant',
  // The tenant's database holds inventory's tables, which the module's rules read by their own types.
  fires: (db, op) => countLowersStock(db as unknown as Parameters<typeof countLowersStock>[0], op),
};

/**
 * `inventory:into_rusak`: parts put into Rusak by hand, set aside by whoever counts, put back
 * damaged off a servisan, or a sold piece that came back damaged. Each leaves usable stock on someone's word and a note or photo, so the
 * server flags every one for the owner ("Masuk Rusak", owner decision 2026-12-09). Never refused.
 */
export const INVENTORY_INTO_RUSAK: InvariantCheck = {
  name: 'inventory:into_rusak',
  appliesTo: [
    INVENTORY_OP.movedToRusak,
    INVENTORY_OP.itemPutBack,
    INVENTORY_OP.itemSaleReversed,
    INVENTORY_OP.itemExchanged,
    INVENTORY_OP.itemWarrantySwapped,
  ],
  conflictKey: INVENTORY_CONFLICT_KEY.intoRusak,
  severity: 'significant',
  fires: (_db, op) => Promise.resolve(movesIntoRusak(op)),
};

/**
 * `inventory:transfer_lost`: a Kiriman its sender settled with parts lost on the way. Stock leaves
 * the business on an owner's word, so every one is flagged for the business owner (review choice 3).
 * Never refused.
 */
export const INVENTORY_TRANSFER_LOST: InvariantCheck = {
  name: 'inventory:transfer_lost',
  appliesTo: [INVENTORY_OP.transferSettled],
  conflictKey: INVENTORY_CONFLICT_KEY.transferLost,
  severity: 'significant',
  fires: (_db, op) => Promise.resolve(settlesLost(op)),
};

/**
 * `inventory:transfer_arrival_voided`: an arrival voided at the receiving store, its parts out of
 * stock and on the way again. Flagged every time, a Gudang's sends included (review choice 5).
 */
export const INVENTORY_TRANSFER_ARRIVAL_VOIDED: InvariantCheck = {
  name: 'inventory:transfer_arrival_voided',
  appliesTo: [INVENTORY_OP.transferArrivalVoided],
  conflictKey: INVENTORY_CONFLICT_KEY.transferArrivalVoided,
  severity: 'significant',
  fires: () => Promise.resolve(true),
};

/**
 * `inventory:rusak_sent_back`: broken parts a store sent back to a Gudang, counted into its Rusak.
 * What the store owes the Gudang falls with them, on the store's word that they were broken when it
 * sent them, so the Gudang's owner looks at each. Never refused.
 */
export const INVENTORY_RUSAK_SENT_BACK: InvariantCheck = {
  name: 'inventory:rusak_sent_back',
  appliesTo: [INVENTORY_OP.transferReceived],
  conflictKey: INVENTORY_CONFLICT_KEY.rusakSentBack,
  severity: 'significant',
  fires: (db, op) => arrivesFromRusak(db as unknown as Parameters<typeof arrivesFromRusak>[0], op),
};

/**
 * `inventory:odd_count`: a single count far above what the store held, a digit too many. Stock that
 * is not there hides what goes missing later, so the owner looks at it.
 */
export const INVENTORY_ODD_COUNT: InvariantCheck = {
  name: 'inventory:odd_count',
  appliesTo: [INVENTORY_OP.stockCounted],
  conflictKey: INVENTORY_CONFLICT_KEY.oddCount,
  severity: 'significant',
  fires: (db, op) => countOddlyHigh(db as unknown as Parameters<typeof countOddlyHigh>[0], op),
};

/**
 * `inventory:odd_cost`: a buy price at least twice, or at most half, the item's last one in the
 * store. The form asked whoever typed it once already; a delivery is flagged once, however often it
 * is priced again.
 */
export const INVENTORY_ODD_COST: InvariantCheck = {
  name: 'inventory:odd_cost',
  appliesTo: [INVENTORY_OP.stockCosted, INVENTORY_OP.openingCostSet],
  conflictKey: INVENTORY_CONFLICT_KEY.oddCost,
  severity: 'significant',
  async fires(db, op) {
    if (op.storeId === null) return false;
    const [odd] = await oddCostsOf(
      db as unknown as Parameters<typeof oddCostsOf>[0],
      { tenantId: op.tenantId, storeId: op.storeId },
      [op.entityId],
    );
    if (odd === undefined) return false;
    const flagged = await db
      .selectFrom('conflicts')
      .select('id')
      .where('conflictKey', '=', INVENTORY_CONFLICT_KEY.oddCost)
      .where('entityId', '=', op.entityId)
      .executeTakeFirst();
    return flagged === undefined;
  },
};

// `inventory:stock_lowered`: a single count that set a part's stock lower than the counting device
// showed, or lower than this store held at that moment by the server's own records (a phone that
// had not pulled a receipt yet, or one sending a low `expected`). It writes parts off, so whoever
// counted gives a reason when their device saw it (inventory rules.ts), and the server flags it for
// the business owner to look at, whoever counted, as an approved opname is not. It never refuses
// it: a count that finds fewer on the shelf is the truth of the shelf.
import {
  INVENTORY_CONFLICT_KEY,
  INVENTORY_OP,
  arrivesIntoRusak,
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
 * `inventory:rusak_sent_back`: broken parts another store put into this one's Rusak. Sent back to a
 * Gudang, what the store owes falls with them, on its word that they were broken when it sent them.
 * Arrived broken and charged to this store, it pays for them on the sending owner's word. Either way
 * the store that bears it hears of each. Never refused.
 */
export const INVENTORY_RUSAK_SENT_BACK: InvariantCheck = {
  name: 'inventory:rusak_sent_back',
  appliesTo: [INVENTORY_OP.transferReceived],
  conflictKey: INVENTORY_CONFLICT_KEY.rusakSentBack,
  severity: 'significant',
  fires: (db, op) => arrivesIntoRusak(db as unknown as Parameters<typeof arrivesIntoRusak>[0], op),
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
 * store, or a Modal awal corrected that far. The form asked whoever typed it once already. One flag
 * waits per delivery, however often it is priced again; once the owner checked it, only a new price
 * is flagged again.
 */
export const INVENTORY_ODD_COST: InvariantCheck = {
  name: 'inventory:odd_cost',
  appliesTo: [INVENTORY_OP.stockCosted, INVENTORY_OP.openingCostSet],
  conflictKey: INVENTORY_CONFLICT_KEY.oddCost,
  severity: 'significant',
  onePerRecord: true,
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
      .select('status')
      .where('conflictKey', '=', INVENTORY_CONFLICT_KEY.oddCost)
      .where('entityId', '=', op.entityId)
      .execute();
    if (flagged.some((conflict) => conflict.status === 'surfaced')) return false;
    return flagged.length === 0 || odd.corrected;
  },
};

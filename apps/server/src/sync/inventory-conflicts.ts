// `inventory:stock_lowered`: a single count that set a part's stock lower than the counting device
// showed, or lower than this store held at that moment by the server's own records (a phone that
// had not pulled a receipt yet, or one sending a low `expected`). It writes parts off, so whoever
// counted gives a reason when their device saw it (inventory rules.ts), and the server flags it for
// the business owner to look at, whoever counted, as an approved opname is not. It never refuses
// it: a count that finds fewer on the shelf is the truth of the shelf.
import {
  INVENTORY_CONFLICT_KEY,
  INVENTORY_OP,
  countLowersStock,
  movesIntoRusak,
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
    INVENTORY_OP.itemWarrantySwapped,
  ],
  conflictKey: INVENTORY_CONFLICT_KEY.intoRusak,
  severity: 'significant',
  fires: (_db, op) => Promise.resolve(movesIntoRusak(op)),
};

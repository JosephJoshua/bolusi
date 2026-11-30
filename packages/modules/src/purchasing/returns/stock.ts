// Purchasing's say over parts a return moves. The inventory rules call these on the device and on
// the server: parts leave only as a return of this store lists them (that part, from that place, in
// that quantity, by the person who recorded it), and come back only as a settlement of it says
// (replaced into stock; refused, back to the place they left from). Inventory refuses a second
// movement for the same record and part.
import type { Kysely } from 'kysely';

import type { StockSourceCheck, StockSourceTarget } from '../../inventory/stock-source.js';
import type { ReturnOutcome } from '../constants.js';
import { PURCHASING_REFUSALS } from '../rules.js';
import type { PurchasingDatabase } from '../schema.js';
import { loadReturnState } from './state.js';

const { refuse } = PURCHASING_REFUSALS;

function mismatch(): Error {
  return refuse('returnMismatch', {
    code: 'VALIDATION_FAILED',
    details: { field: 'qty', issue: 'not as the return lists it' },
  });
}

/** The place a movement names: a return's `place`, or a receipt's (Rusak only when it says so). */
function placeOf(check: StockSourceCheck): string {
  return (check.op.payload as { place?: string }).place ?? 'stock';
}

/** Parts leaving for the supplier, as the return lists them. */
export const supplierReturnSink: StockSourceTarget = {
  async check(input) {
    const { op, sourceId, itemId, qty } = input;
    const db = input.db as Kysely<PurchasingDatabase>;
    const head = await db
      .selectFrom('purchasingReturns as r')
      .leftJoin('purchasingReturnLines as l', (join) =>
        join.onRef('l.returnId', '=', 'r.id').on('l.itemId', '=', itemId),
      )
      .select(['r.returnNumber', 'r.sentBy', 'l.qty', 'l.place'])
      .where('r.id', '=', sourceId)
      .where('r.tenantId', '=', op.tenantId)
      .where('r.storeId', '=', op.storeId ?? '')
      .executeTakeFirst();
    if (
      head === undefined ||
      head.qty === null ||
      Number(head.qty) !== qty ||
      head.place !== placeOf(input) ||
      head.sentBy !== op.userId
    ) {
      throw mismatch();
    }
    return { label: head.returnNumber };
  },
};

/** Parts coming in on a settlement: the same part, in its quantity, to the place it belongs. */
function settlementSource(outcome: Exclude<ReturnOutcome, 'credited'>): StockSourceTarget {
  return {
    async check(input) {
      const { op, sourceId, itemId, qty } = input;
      const db = input.db as Kysely<PurchasingDatabase>;
      const settlement = await db
        .selectFrom('purchasingReturnSettlements as s')
        .leftJoin('purchasingReturnSettlementLines as l', (join) =>
          join.onRef('l.settlementId', '=', 's.id').on('l.itemId', '=', itemId),
        )
        .select(['s.returnId', 's.outcome', 's.userId', 'l.qty'])
        .where('s.id', '=', sourceId)
        .where('s.tenantId', '=', op.tenantId)
        .where('s.storeId', '=', op.storeId ?? '')
        .executeTakeFirst();
      if (
        settlement === undefined ||
        settlement.outcome !== outcome ||
        settlement.qty === null ||
        Number(settlement.qty) !== qty ||
        settlement.userId !== op.userId
      ) {
        throw mismatch();
      }
      const state = await loadReturnState(db, op.tenantId, settlement.returnId);
      const line = state?.lines.find((candidate) => candidate.itemId === itemId);
      // A replacement is good stock; refused parts go back where they were kept.
      const place = outcome === 'replaced' ? 'stock' : line?.place;
      if (state === undefined || place !== placeOf(input)) throw mismatch();
      return { label: state.returnNumber };
    },
  };
}

export const returnReplacementSource = settlementSource('replaced');
export const returnRefusedSource = settlementSource('refused');

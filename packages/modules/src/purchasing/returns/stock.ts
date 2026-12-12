// Purchasing's say over parts a return moves. The inventory rules call these on the device and on
// the server: parts leave only as a return of this store lists them (that part, from that place, in
// that quantity, by the person who recorded it), and come back only as a settlement of it says
// (replaced into stock; refused, back to the place they left from). Inventory refuses a second
// movement for the same record and part.
import type { Kysely } from 'kysely';

import { costOfPieces, shareOf } from '../../inventory/cost.js';
import type {
  StockSourceCheck,
  StockSourceTarget,
  SystemCost,
  SystemCostInput,
} from '../../inventory/stock-source.js';
import type { InventoryDatabase } from '../../inventory/schema.js';
import { costedItems } from '../../inventory/use-costs.js';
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
    // A refusal brings back the very pieces, a replacement their like-for-like swap: either way at
    // what the pieces left at.
    systemCost: leftAt,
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

/**
 * What `qty` pieces of a part settled on a return come back worth: their share of what that part's
 * pieces left on the return at. The return holds them at that cost while they are away (Neraca), so
 * coming back at the average of the day they return would move the stock's worth with nothing
 * booked against it. Null while they left with no cost.
 */
async function leftAt(input: SystemCostInput): Promise<SystemCost | null> {
  const { tenantId, storeId, sourceId, itemId, movementId } = input;
  const db = input.db as Kysely<PurchasingDatabase & InventoryDatabase>;
  const settlement = await db
    .selectFrom('purchasingReturnSettlements')
    .select('returnId')
    .where('id', '=', sourceId)
    .where('tenantId', '=', tenantId)
    .where('storeId', '=', storeId)
    .executeTakeFirst();
  if (settlement === undefined) return null;
  const sent = await db
    .selectFrom('inventoryMovements')
    .select(['id', 'qty'])
    .where('tenantId', '=', tenantId)
    .where('storeId', '=', storeId)
    .where('itemId', '=', itemId)
    .where('kind', '=', 'sent')
    .where('useKind', '=', 'supplier_return')
    .where('useId', '=', settlement.returnId)
    .execute();
  const fold = (await costedItems(db as never, { tenantId, storeId }, [itemId])).get(itemId);
  const back = fold?.rows.find((row) => row.id === movementId);
  if (fold === undefined || back === undefined || sent.length === 0) return null;
  let pieces = 0;
  let worth = 0;
  for (const row of sent) {
    const moved = fold.fold.moved.get(row.id) ?? null;
    if (moved === null) return null;
    pieces += Math.abs(Number(row.qty));
    worth -= moved;
  }
  const qty = Math.abs(back.qty);
  if (pieces <= 0 || qty <= 0) return null;
  return costOfPieces(shareOf(worth, Math.min(qty, pieces), pieces), qty);
}

export const returnReplacementSource = settlementSource('replaced');
export const returnRefusedSource = settlementSource('refused');

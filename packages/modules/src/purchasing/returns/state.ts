// What a return still waits on, read from its parts and its settlements. Nothing is stored on the
// return: two owners settling offline each add a settlement, and the figures follow on the next
// read. The rules refuse a settlement that would settle more of a part than is still out.
import type { Kysely } from 'kysely';

import type { StockPlace } from '../../inventory/constants.js';
import {
  RETURN_OUTCOMES,
  RETURN_STOCK_SOURCE,
  type ReturnOutcome,
  type StockOutcome,
} from '../constants.js';
import type { PurchasingDatabase } from '../schema.js';

export interface ReturnLineState {
  readonly itemId: string;
  readonly name: string;
  readonly place: StockPlace;
  /** Sent back to the supplier. */
  readonly sent: number;
  readonly replaced: number;
  readonly refused: number;
  readonly credited: number;
  /** The supplier has them and no bill counts them. */
  readonly unbilled: number;
  /** Back where they were kept: the return was recorded by mistake. */
  readonly cancelled: number;
  /** Still with the supplier, waiting on an outcome. */
  readonly open: number;
}

export interface ReturnState {
  readonly id: string;
  readonly storeId: string;
  readonly returnNumber: string;
  readonly supplierId: string;
  readonly orderId: string | null;
  readonly reason: string;
  readonly sentBy: string;
  readonly sentAt: number;
  readonly lines: readonly ReturnLineState[];
  /** Every part has an outcome. */
  readonly settled: boolean;
}

const NO_ANSWERS: Readonly<Record<ReturnOutcome, number>> = {
  replaced: 0,
  refused: 0,
  credited: 0,
  unbilled: 0,
  cancelled: 0,
};
/** The pieces of a part that have an outcome. */
export const answeredPieces = (counts: Readonly<Record<ReturnOutcome, number>>): number =>
  RETURN_OUTCOMES.reduce((sum, outcome) => sum + counts[outcome], 0);

/** One return's parts and what came of them, or undefined when it is not this tenant's. */
export async function loadReturnState(
  db: Pick<Kysely<PurchasingDatabase>, 'selectFrom'>,
  tenantId: string,
  returnId: string,
): Promise<ReturnState | undefined> {
  const head = await db
    .selectFrom('purchasingReturns')
    .selectAll()
    .where('id', '=', returnId)
    .where('tenantId', '=', tenantId)
    .executeTakeFirst();
  if (head === undefined) return undefined;
  const [lines, settled] = await Promise.all([
    db
      .selectFrom('purchasingReturnLines')
      .select(['itemId', 'itemName', 'qty', 'place'])
      .where('returnId', '=', returnId)
      .where('tenantId', '=', tenantId)
      .orderBy('itemName')
      .orderBy('itemId')
      .execute(),
    db
      .selectFrom('purchasingReturnSettlementLines as l')
      .innerJoin('purchasingReturnSettlements as s', 's.id', 'l.settlementId')
      .select(['s.outcome', 'l.itemId', 'l.qty'])
      .where('s.returnId', '=', returnId)
      .where('s.tenantId', '=', tenantId)
      .execute(),
  ]);
  const outcomes = new Map<string, Record<ReturnOutcome, number>>();
  for (const row of settled) {
    const counts = outcomes.get(row.itemId) ?? { ...NO_ANSWERS };
    counts[row.outcome as ReturnOutcome] += Number(row.qty);
    outcomes.set(row.itemId, counts);
  }
  const states = lines.map((line): ReturnLineState => {
    const counts = outcomes.get(line.itemId) ?? { ...NO_ANSWERS };
    const sent = Number(line.qty);
    return {
      itemId: line.itemId,
      name: line.itemName,
      place: line.place as StockPlace,
      sent,
      ...counts,
      open: sent - answeredPieces(counts),
    };
  });
  return {
    id: head.id,
    storeId: head.storeId,
    returnNumber: head.returnNumber,
    supplierId: head.supplierId,
    orderId: head.orderId,
    reason: head.reason,
    sentBy: head.sentBy,
    sentAt: Number(head.sentAt),
    lines: states,
    settled: states.every((line) => line.open <= 0),
  };
}

/**
 * What an outcome brings into the store, part by part: a replacement is good stock; refused parts,
 * and those of a cancelled return, go back where they were kept, so those kept in Rusak go back there.
 */
export function answerStock<O extends StockOutcome>(
  outcome: O,
  answered: readonly { readonly itemId: string; readonly qty: number }[],
  sent: readonly Pick<ReturnLineState, 'itemId' | 'place'>[],
) {
  const kind = RETURN_STOCK_SOURCE[outcome];
  return answered.map(({ itemId, qty }) => ({
    kind,
    itemId,
    qty,
    ...(outcome !== 'replaced' && sent.find((line) => line.itemId === itemId)?.place === 'rusak'
      ? { place: 'rusak' as const }
      : {}),
  }));
}

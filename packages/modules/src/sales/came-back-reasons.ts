// Why sold pieces came back, for stock's records of them: a move filed under a sale or a warranty
// claim keeps no note of its own, as the reason is the return's, the cancel's or the claim's.
import { ReadNotHereError, type QueryContext } from '@bolusi/core';
import type { Kysely } from 'kysely';

import { SALES_PERMISSION, SALE_SINK_KIND, WARRANTY_SINK_KIND } from './constants.js';
import type { SalesDatabase } from './schema.js';

interface CameBackMove {
  readonly id: string;
  readonly itemId: string;
  readonly qty: number;
  readonly useKind: string | null;
  readonly useId: string | null;
  readonly at: number;
}

/**
 * The reason of each of `moves` that brought sold pieces back, for whoever reads sales. The moves
 * stay readable where the sales are not on the device: they are then said without a reason.
 */
export async function cameBackReasons(
  qctx: QueryContext<never>,
  moves: readonly CameBackMove[],
): Promise<ReadonlyMap<string, string>> {
  try {
    return await readReasons(qctx, moves);
  } catch (cause) {
    if (cause instanceof ReadNotHereError) return new Map();
    throw cause;
  }
}

async function readReasons(
  qctx: QueryContext<never>,
  moves: readonly CameBackMove[],
): Promise<ReadonlyMap<string, string>> {
  const back = moves.filter((move) => Number(move.qty) > 0 && move.useId !== null);
  const idsOf = (kind: string) => [
    ...new Set(back.flatMap((move) => (move.useKind === kind ? [move.useId!] : []))),
  ];
  const saleIds = idsOf(SALE_SINK_KIND);
  const claimIds = idsOf(WARRANTY_SINK_KIND);
  if (saleIds.length + claimIds.length === 0 || !qctx.hasPermission(SALES_PERMISSION.read)) {
    return new Map();
  }
  const db = qctx.db as unknown as Kysely<SalesDatabase>;
  const [claims, returns, sales] = await Promise.all([
    claimIds.length === 0
      ? []
      : db
          .selectFrom('salesWarrantyClaims')
          .select(['id', 'reason'])
          .where('tenantId', '=', qctx.tenantId)
          .where('id', 'in', claimIds)
          .execute(),
    saleIds.length === 0
      ? []
      : db
          .selectFrom('salesReturns as r')
          .innerJoin('salesReturnLines as l', 'l.returnId', 'r.id')
          .select(['r.saleId', 'l.itemId', 'r.reason', 'r.returnedAt'])
          .where('r.tenantId', '=', qctx.tenantId)
          .where('r.saleId', 'in', saleIds)
          .orderBy('r.returnedAt', 'desc')
          .execute(),
    saleIds.length === 0
      ? []
      : db
          .selectFrom('salesSales')
          .select(['id', 'cancelReason', 'cancelledAt'])
          .where('tenantId', '=', qctx.tenantId)
          .where('id', 'in', saleIds)
          .where('cancelledAt', 'is not', null)
          .execute(),
  ]);
  const claimed = new Map(claims.map((claim) => [claim.id, claim.reason]));
  const cancelled = new Map(sales.map((sale) => [sale.id, sale]));
  const reasonOf = (move: CameBackMove): string | null => {
    if (move.useKind === WARRANTY_SINK_KIND) return claimed.get(move.useId!) ?? null;
    if (move.useKind !== SALE_SINK_KIND) return null;
    // The pieces are written just after what brought them back: the cancel, else the latest return.
    const cancel = cancelled.get(move.useId!);
    if (cancel !== undefined && Number(cancel.cancelledAt) <= Number(move.at)) {
      return cancel.cancelReason;
    }
    return (
      returns.find(
        (row) =>
          row.saleId === move.useId &&
          row.itemId === move.itemId &&
          Number(row.returnedAt) <= Number(move.at),
      )?.reason ?? null
    );
  };
  return new Map(
    back.flatMap((move) => {
      const reason = reasonOf(move);
      return reason === null ? [] : [[move.id, reason] as const];
    }),
  );
}

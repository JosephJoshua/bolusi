// Sales of a penawaran another device had sold too, both offline (server sync/sales-conflicts.ts).
// Both stand; the owner checks whether the customer bought twice, or the same sale was rung up
// twice. Shared by Perlu dicek on the phone and the PC.
import {
  CONFLICTS_PAGE_MAX,
  PLATFORM_PERMISSION,
  mayCheckConflict,
  type ModulePort,
  type platformModule,
} from '@bolusi/core';

import { SALES_CONFLICT_KEY, SALES_PERMISSION } from '../sales/constants.js';
import type { QuoteSoldTwiceRow } from '../sales/queries.js';
import type { RepairRuntime } from './runtime.js';

export interface QuoteSoldTwice extends QuoteSoldTwiceRow {
  readonly conflictId: string;
}

/**
 * Every such sale still to be checked, but for one this person made, which someone else checks.
 * Null for someone who checks none of them.
 */
export async function readQuotesSoldTwice(
  { sales }: RepairRuntime,
  conflicts: ModulePort<typeof platformModule> | undefined,
): Promise<readonly QuoteSoldTwice[] | null> {
  if (
    conflicts === undefined ||
    sales === undefined ||
    !conflicts.hasPermission(PLATFORM_PERMISSION.conflictAcknowledge) ||
    !sales.hasPermission(SALES_PERMISSION.read)
  ) {
    return null;
  }
  const flagged = (
    await conflicts.query('listConflicts', {
      conflictKey: SALES_CONFLICT_KEY.quoteSoldTwice,
      status: 'surfaced',
      limit: CONFLICTS_PAGE_MAX,
    })
  ).rows.filter((row) => mayCheckConflict(row, conflicts));
  if (flagged.length === 0) return [];
  const { rows } = await sales.query('quotesSoldTwice', {
    saleIds: flagged.map((row) => row.entityId),
  });
  const bySale = new Map(rows.map((row) => [row.saleId, row]));
  return flagged.flatMap(({ id, entityId }) => {
    const sale = bySale.get(entityId);
    return sale === undefined ? [] : [{ ...sale, conflictId: id }];
  });
}

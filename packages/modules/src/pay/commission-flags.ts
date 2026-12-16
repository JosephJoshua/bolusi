// A month's pay that paid more commission than was owed (sync/pay-conflicts.ts
// `pay:commission_overpaid`): made on a PC that had not heard of a return, refund or cancel. The
// pay stands and the next payout takes the difference back by itself; an owner sees it in Perlu
// dicek and marks it checked. Shared by Perlu dicek on the phone and the PC.
import {
  CONFLICTS_PAGE_MAX,
  PLATFORM_PERMISSION,
  mayCheckConflict,
  type ModulePort,
  type platformModule,
} from '@bolusi/core';

import { PAY_CONFLICT_KEY, PAY_PERMISSION } from './constants.js';
import type { PayModule } from './manifest.js';
import type { FlaggedPayoutRow } from './queries.js';

export interface OverpaidCommission {
  readonly conflictId: string;
  readonly payout: FlaggedPayoutRow;
  /** When the server flagged it, which is when it reached the server. */
  readonly detectedAt: number;
}

/**
 * The payouts that paid more commission than was owed, still to be checked, but for one this person
 * made, which someone else checks. Null for someone who does not pay staff (`pay.manage`): their
 * Perlu dicek leaves the section out.
 */
export async function readOverpaidCommission(
  pay: ModulePort<PayModule> | undefined,
  conflicts: ModulePort<typeof platformModule> | undefined,
  now: number,
): Promise<readonly OverpaidCommission[] | null> {
  if (
    pay === undefined ||
    conflicts === undefined ||
    !conflicts.hasPermission(PLATFORM_PERMISSION.conflictAcknowledge) ||
    !pay.hasPermission(PAY_PERMISSION.manage) ||
    !pay.hasPermission(PAY_PERMISSION.read)
  ) {
    return null;
  }
  const flagged = (
    await conflicts.query('listConflicts', {
      conflictKey: PAY_CONFLICT_KEY.commissionOverpaid,
      status: 'surfaced',
      limit: CONFLICTS_PAGE_MAX,
    })
  ).rows.filter((row) => mayCheckConflict(row, conflicts));
  if (flagged.length === 0) return [];
  const byPayout = new Map(flagged.map((row) => [row.entityId, row]));
  const found = (await pay.query('payoutsById', { ids: [...byPayout.keys()], at: now })).rows;
  return found.flatMap((payout) => {
    const row = byPayout.get(payout.id);
    return row === undefined ? [] : [{ conflictId: row.id, payout, detectedAt: row.detectedAt }];
  });
}

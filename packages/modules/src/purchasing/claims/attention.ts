// What Perlu dicek reminds whoever buys parts of: a supplier's claim deadlines about to pass,
// and returns a supplier has not answered. Both are states worked out on read; each leaves by
// itself once the parts are sent or the return is settled, so nothing marks them checked.
import { buysParts, opensPurchasing } from '../constants.js';
import type { ReturnRow } from '../returns/queries.js';
import type { ModulePort } from '@bolusi/core';
import type { PurchasingModule } from '../manifest.js';
import { claimReminds, returnUnanswered } from './claimable.js';
import { claimGroups, type ClaimGroup } from './claim-list.js';

const RETURN_PAGE = 500;

export interface ClaimReminders {
  /** Per supplier, only the lots whose deadline is close or just passed; those still open first. */
  readonly claims: readonly ClaimGroup[];
  /** Open returns sent long ago, the longest wait first. */
  readonly unanswered: readonly ReturnRow[];
}

/**
 * Null for whoever does not buy parts: the claimable list and the returns are theirs to read and
 * to send, so nobody else could act on either.
 */
export async function readClaimReminders(
  inventory: { hasPermission(permissionId: string): boolean } | undefined,
  purchasing: ModulePort<PurchasingModule> | undefined,
  now: number,
): Promise<ClaimReminders | null> {
  if (purchasing === undefined || !opensPurchasing(inventory, purchasing)) return null;
  if (!buysParts(purchasing)) return null;
  const lots = (await purchasing.query('claimable', {})).rows;
  const open = (await purchasing.query('listReturns', { filter: 'open', limit: RETURN_PAGE })).rows;
  return {
    claims: claimGroups(
      lots.filter((lot) => claimReminds(lot.deadline, now)),
      now,
    ),
    unanswered: open
      .filter((row) => returnUnanswered(row.sentAt, row.open, now))
      .sort((a, b) => a.sentAt - b.sentAt),
  };
}

// Kasbon paid back beyond what was handed out (sync/pay-conflicts.ts `pay:kasbon_overpaid`): paid
// on a phone that had not heard of a payout's installment or a write-off. The money stands; the
// owner gives it back, or cancels the installment or write-off that took it already, and marks it
// checked. Shared by Perlu dicek on the phone and the PC.
import {
  CONFLICTS_PAGE_MAX,
  PLATFORM_PERMISSION,
  mayCheckConflict,
  type ModulePort,
  type platformModule,
} from '@bolusi/core';

import { PAY_CONFLICT_KEY, PAY_PERMISSION } from './constants.js';
import type { PayModule } from './manifest.js';
import type { FlaggedRepaymentRow } from './queries.js';

export interface OverpaidKasbon {
  readonly conflictId: string;
  readonly repayment: FlaggedRepaymentRow;
  /** When the server flagged it, which is when it reached the server. */
  readonly detectedAt: number;
}

/**
 * The repayments that left a kasbon below zero, still to be checked, but for one this person made,
 * which someone else checks. Null for someone who cannot sort them out (an owner's `pay.manage`):
 * their Perlu dicek leaves the section out.
 */
export async function readOverpaidKasbon(
  pay: ModulePort<PayModule> | undefined,
  conflicts: ModulePort<typeof platformModule> | undefined,
): Promise<readonly OverpaidKasbon[] | null> {
  if (
    pay === undefined ||
    conflicts === undefined ||
    !conflicts.hasPermission(PLATFORM_PERMISSION.conflictAcknowledge) ||
    !pay.hasPermission(PAY_PERMISSION.manage) ||
    !pay.hasPermission(PAY_PERMISSION.advances)
  ) {
    return null;
  }
  const flagged = (
    await conflicts.query('listConflicts', {
      conflictKey: PAY_CONFLICT_KEY.kasbonOverpaid,
      status: 'surfaced',
      limit: CONFLICTS_PAGE_MAX,
    })
  ).rows.filter((row) => mayCheckConflict(row, conflicts));
  if (flagged.length === 0) return [];
  const byRepayment = new Map(flagged.map((row) => [row.entityId, row]));
  const found = (await pay.query('repaymentsById', { ids: [...byRepayment.keys()] })).rows;
  return found.flatMap((repayment) => {
    const row = byRepayment.get(repayment.id);
    return row === undefined ? [] : [{ conflictId: row.id, repayment, detectedAt: row.detectedAt }];
  });
}

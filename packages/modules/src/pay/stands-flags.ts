// Pay and kasbon recorded offline that another device's change made wrong (rules.ts,
// `refuseUnlessUnheard`): a month another device had already paid, pay on terms an owner had just
// changed, kasbon past the limit with what another device handed out. The cash is gone, so the
// record stands; an owner reads why in Perlu dicek, puts it right in Gaji and marks it checked.
import {
  CONFLICTS_PAGE_MAX,
  PLATFORM_PERMISSION,
  mayCheckConflict,
  type ModulePort,
  type platformModule,
} from '@bolusi/core';

import { PAY_PERMISSION } from './constants.js';
import type { PayModule } from './manifest.js';
import type { FlaggedAdvanceRow, FlaggedPayoutRow } from './queries.js';

/** The refusals a month's pay may stand despite. */
export const PAYOUT_STANDS = [
  'monthPaid',
  'salaryAboveTerms',
  'salaryBelowTermsNote',
  'bpjsNotAsSet',
  'taxNotAsSet',
] as const;
export type PayoutStands = (typeof PAYOUT_STANDS)[number];

interface Standing {
  readonly conflictId: string;
  /** When the server flagged it, which is when it reached the server. */
  readonly detectedAt: number;
}

export type StandingPay =
  | (Standing & {
      readonly kind: 'payout';
      readonly why: PayoutStands;
      readonly payout: FlaggedPayoutRow;
    })
  | (Standing & { readonly kind: 'advance'; readonly advance: FlaggedAdvanceRow });

/** The conflict key of a record that stands despite `reason`: the refusal's own key. */
export function standsKey(reason: PayoutStands | 'overLimit'): string {
  return `pay.refusal.${reason}`;
}

/**
 * The pay and kasbon still to be checked, but for what this person recorded, which someone else
 * checks. Null for someone who does not pay staff (`pay.manage`): their Perlu dicek leaves the
 * section out.
 */
export async function readStandingPay(
  pay: ModulePort<PayModule> | undefined,
  conflicts: ModulePort<typeof platformModule> | undefined,
  now: number,
): Promise<readonly StandingPay[] | null> {
  if (
    pay === undefined ||
    conflicts === undefined ||
    !conflicts.hasPermission(PLATFORM_PERMISSION.conflictAcknowledge) ||
    !pay.hasPermission(PAY_PERMISSION.manage) ||
    !pay.hasPermission(PAY_PERMISSION.read)
  ) {
    return null;
  }
  const flagged = async (reason: PayoutStands | 'overLimit') =>
    (
      await conflicts.query('listConflicts', {
        conflictKey: standsKey(reason),
        status: 'surfaced',
        limit: CONFLICTS_PAGE_MAX,
      })
    ).rows.filter((row) => mayCheckConflict(row, conflicts));
  const paid = (
    await Promise.all(
      PAYOUT_STANDS.map(async (why) => (await flagged(why)).map((row) => ({ why, row }))),
    )
  ).flat();
  const given = pay.hasPermission(PAY_PERMISSION.advances) ? await flagged('overLimit') : [];
  const payouts =
    paid.length === 0
      ? []
      : (await pay.query('payoutsById', { ids: paid.map(({ row }) => row.entityId), at: now }))
          .rows;
  const advances =
    given.length === 0
      ? []
      : (await pay.query('advancesById', { ids: given.map((row) => row.entityId) })).rows;
  return [
    ...paid.flatMap(({ why, row }): StandingPay[] => {
      const payout = payouts.find((one) => one.id === row.entityId);
      return payout === undefined
        ? []
        : [{ kind: 'payout', conflictId: row.id, detectedAt: row.detectedAt, why, payout }];
    }),
    ...given.flatMap((row): StandingPay[] => {
      const advance = advances.find((one) => one.id === row.entityId);
      return advance === undefined
        ? []
        : [{ kind: 'advance', conflictId: row.id, detectedAt: row.detectedAt, advance }];
    }),
  ];
}

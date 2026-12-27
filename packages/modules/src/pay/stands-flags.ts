// Pay and kasbon recorded offline that another device's change made wrong (rules.ts,
// `refuseUnlessUnheard`): a month another device had already paid, pay on terms an owner had just
// changed, kasbon past the limit with what another device handed out, kasbon or a bonus handed to
// someone who had left the store by then (`refuseUnlessLeftUnheard`). The cash is gone, so the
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
import type { FlaggedAdvanceRow, FlaggedExtraRow, FlaggedPayoutRow } from './queries.js';

/** The refusals a month's pay may stand despite. */
export const PAYOUT_STANDS = [
  'monthPaid',
  'salaryAboveTerms',
  'salaryBelowTermsNote',
  'bpjsNotAsSet',
  'taxNotAsSet',
  'bonusNotOpen',
] as const;
export type PayoutStands = (typeof PAYOUT_STANDS)[number];
/** The refusals a THR or bonus may stand despite. */
export const EXTRA_STANDS = ['thrPaid', 'thrChangedNote', 'taxNotAsSet'] as const;
/** The refusals a kasbon may stand despite; a bonus or THR handed over may despite `notStaff` too. */
export const ADVANCE_STANDS = ['overLimit', 'notStaff'] as const;
export type AdvanceStands = (typeof ADVANCE_STANDS)[number];
export type ExtraStands = (typeof EXTRA_STANDS)[number] | 'notStaff';
type Stands = PayoutStands | ExtraStands | AdvanceStands;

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
  | (Standing & {
      readonly kind: 'extra';
      readonly why: ExtraStands;
      readonly extra: FlaggedExtraRow;
    })
  | (Standing & {
      readonly kind: 'advance';
      readonly why: AdvanceStands;
      readonly advance: FlaggedAdvanceRow;
    });

/** The conflict key of a record that stands despite `reason`: the refusal's own key. */
export function standsKey(reason: Stands): string {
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
  const flagged = async (reason: Stands) =>
    (
      await conflicts.query('listConflicts', {
        conflictKey: standsKey(reason),
        status: 'surfaced',
        limit: CONFLICTS_PAGE_MAX,
      })
    ).rows.filter((row) => mayCheckConflict(row, conflicts));
  const flaggedFor = async <W extends Stands>(reasons: readonly W[]) =>
    (
      await Promise.all(
        reasons.map(async (why) => (await flagged(why)).map((row) => ({ why, row }))),
      )
    ).flat();
  const paid = await flaggedFor(PAYOUT_STANDS);
  const given = pay.hasPermission(PAY_PERMISSION.advances) ? await flaggedFor(ADVANCE_STANDS) : [];
  // One given to a leaver may be a kasbon, a bonus or a THR: each is read by its own list below.
  const thr = [
    ...(await flaggedFor(EXTRA_STANDS)),
    ...given.flatMap(({ why, row }) => (why === 'notStaff' ? [{ why, row }] : [])),
  ];
  const payouts =
    paid.length === 0
      ? []
      : (await pay.query('payoutsById', { ids: paid.map(({ row }) => row.entityId), at: now }))
          .rows;
  const extras =
    thr.length === 0
      ? []
      : (await pay.query('extrasById', { ids: thr.map(({ row }) => row.entityId) })).rows;
  const advances =
    given.length === 0
      ? []
      : (await pay.query('advancesById', { ids: given.map(({ row }) => row.entityId) })).rows;
  return [
    ...paid.flatMap(({ why, row }): StandingPay[] => {
      const payout = payouts.find((one) => one.id === row.entityId);
      return payout === undefined
        ? []
        : [{ kind: 'payout', conflictId: row.id, detectedAt: row.detectedAt, why, payout }];
    }),
    ...thr.flatMap(({ why, row }): StandingPay[] => {
      const extra = extras.find((one) => one.id === row.entityId);
      return extra === undefined
        ? []
        : [{ kind: 'extra', conflictId: row.id, detectedAt: row.detectedAt, why, extra }];
    }),
    ...given.flatMap(({ why, row }): StandingPay[] => {
      const advance = advances.find((one) => one.id === row.entityId);
      return advance === undefined
        ? []
        : [{ kind: 'advance', conflictId: row.id, detectedAt: row.detectedAt, why, advance }];
    }),
  ];
}

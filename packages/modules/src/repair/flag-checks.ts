// What a person must hold to find each flagged record in Perlu dicek: the permissions the readers
// behind `readAttention` ask for before listing its kind. The server tells a new flag to the people
// who may check it (push/fanout.ts) by the same table.
import { DAY_LIMIT_PASSED, PLATFORM_PERMISSION } from '@bolusi/core';

import { INVENTORY_CONFLICT_KEY, INVENTORY_PERMISSION } from '../inventory/constants.js';
import { MONEY_CONFLICT_KEY, MONEY_PERMISSION } from '../money/constants.js';
import { PAY_CONFLICT_KEY, PAY_PERMISSION } from '../pay/constants.js';
import { ADVANCE_STANDS, EXTRA_STANDS, PAYOUT_STANDS, standsKey } from '../pay/stands-flags.js';
import {
  opensPurchasing,
  PURCHASING_CONFLICT_KEY,
  PURCHASING_PERMISSION,
} from '../purchasing/constants.js';
import { SALES_CONFLICT_KEY, SALES_PERMISSION } from '../sales/constants.js';
import { REPAIR_CONFLICT_KEY, REPAIR_PERMISSION } from './constants.js';
import { opensAttention } from './flows.js';

type ValueOf<T> = T[keyof T];

/** The repair changes two devices made at once: Perlu dicek lists some, and tells nobody. */
type SameTimeRepairKey = (typeof REPAIR_CONFLICT_KEY)[
  'outcome' | 'location' | 'technician' | 'customer' | 'downPayment' | 'repairTypes' | 'details'];

type FlagKey =
  | typeof DAY_LIMIT_PASSED
  | ValueOf<typeof MONEY_CONFLICT_KEY>
  | ValueOf<typeof INVENTORY_CONFLICT_KEY>
  | ValueOf<typeof PURCHASING_CONFLICT_KEY>
  | ValueOf<typeof PAY_CONFLICT_KEY>
  | ValueOf<typeof SALES_CONFLICT_KEY>
  | Exclude<ValueOf<typeof REPAIR_CONFLICT_KEY>, SameTimeRepairKey>;

const money = [MONEY_PERMISSION.read];
const stock = [INVENTORY_PERMISSION.read];
const servisan = [REPAIR_PERMISSION.read];
const paidOut = [PAY_PERMISSION.manage, PAY_PERMISSION.read];

/** A day's limit passed may be on a servisan or a sale, and is money on either. */
export const DAY_LIMIT_NEEDS: readonly string[] = [
  REPAIR_PERMISSION.read,
  SALES_PERMISSION.read,
  MONEY_PERMISSION.read,
];

const NEEDS: Readonly<Record<FlagKey, readonly string[]>> = {
  [DAY_LIMIT_PASSED]: DAY_LIMIT_NEEDS,
  [MONEY_CONFLICT_KEY.beforeCount]: money,
  [MONEY_CONFLICT_KEY.notaMismatch]: money,
  [MONEY_CONFLICT_KEY.paidAfterCancel]: money,
  [MONEY_CONFLICT_KEY.countRedone]: money,
  [MONEY_CONFLICT_KEY.cardAfterMatch]: money,
  [MONEY_CONFLICT_KEY.accountClosed]: money,
  [MONEY_CONFLICT_KEY.refundedUnheard]: money,
  [MONEY_CONFLICT_KEY.refundedForRefused]: money,
  [MONEY_CONFLICT_KEY.takenOffTwice]: money,
  [MONEY_CONFLICT_KEY.refundedTooMuch]: money,
  [MONEY_CONFLICT_KEY.outsideJobMissing]: money,
  [MONEY_CONFLICT_KEY.paidTwice]: money,
  [MONEY_CONFLICT_KEY.refundedTwice]: money,
  [MONEY_CONFLICT_KEY.voidedAfterMatch]: money,
  [MONEY_CONFLICT_KEY.recurringTwice]: money,
  [MONEY_CONFLICT_KEY.cashOutBackdated]: money,
  [INVENTORY_CONFLICT_KEY.stockLowered]: stock,
  [INVENTORY_CONFLICT_KEY.intoRusak]: stock,
  [INVENTORY_CONFLICT_KEY.transferLost]: stock,
  [INVENTORY_CONFLICT_KEY.transferArrivalVoided]: stock,
  [INVENTORY_CONFLICT_KEY.oftenFaulty]: stock,
  [INVENTORY_CONFLICT_KEY.oddCount]: stock,
  [INVENTORY_CONFLICT_KEY.oddCost]: [INVENTORY_PERMISSION.readCost],
  [INVENTORY_CONFLICT_KEY.rusakSentBack]: stock,
  // Belanja's, so `mayCheckFlag` asks `opensPurchasing` too.
  [PURCHASING_CONFLICT_KEY.orderOver]: [PURCHASING_PERMISSION.buy],
  [PURCHASING_CONFLICT_KEY.billRepriced]: [INVENTORY_PERMISSION.readCost],
  [PAY_CONFLICT_KEY.clockFar]: [PAY_PERMISSION.attendance],
  [PAY_CONFLICT_KEY.clockTimeOff]: [PAY_PERMISSION.attendance],
  [PAY_CONFLICT_KEY.kasbonOverpaid]: [PAY_PERMISSION.manage, PAY_PERMISSION.advances],
  [PAY_CONFLICT_KEY.commissionOverpaid]: paidOut,
  [SALES_CONFLICT_KEY.returnArrivedLate]: [SALES_PERMISSION.read],
  [SALES_CONFLICT_KEY.claimArrivedLate]: [SALES_PERMISSION.read],
  [SALES_CONFLICT_KEY.quoteSoldTwice]: [SALES_PERMISSION.read],
  [REPAIR_CONFLICT_KEY.belowList]: servisan,
  [REPAIR_CONFLICT_KEY.noRepairType]: servisan,
  [REPAIR_CONFLICT_KEY.cancelFeeLow]: servisan,
  [REPAIR_CONFLICT_KEY.unrepairable]: servisan,
  [REPAIR_CONFLICT_KEY.shopDamage]: servisan,
  [REPAIR_CONFLICT_KEY.storeJobTakenBack]: servisan,
  [REPAIR_CONFLICT_KEY.accessoryRemoved]: servisan,
  [REPAIR_CONFLICT_KEY.claimArrivedLate]: servisan,
  [REPAIR_CONFLICT_KEY.claimPartMissing]: [...servisan, ...stock],
  [REPAIR_CONFLICT_KEY.partAfterCancel]: [...servisan, ...stock],
  [REPAIR_CONFLICT_KEY.handoverOtherPhone]: servisan,
  [REPAIR_CONFLICT_KEY.handoverNewDamage]: servisan,
};

const CHECKS: ReadonlyMap<string, readonly string[]> = new Map([
  ...Object.entries(NEEDS),
  // Pay that stands although another device's change made it wrong.
  ...[...PAYOUT_STANDS, ...EXTRA_STANDS].map((why) => [standsKey(why), paidOut] as const),
  ...ADVANCE_STANDS.map((why) => [standsKey(why), [...paidOut, PAY_PERMISSION.advances]] as const),
]);

const PURCHASING_KEYS: ReadonlySet<string> = new Set(Object.values(PURCHASING_CONFLICT_KEY));

/**
 * Whether Perlu dicek lists a flag of `conflictKey` for this person, to mark it checked. False for
 * a kind it never lists. A flag about their own change is refused apart (core `mayCheckConflict`).
 */
export function mayCheckFlag(
  conflictKey: string,
  reader: { hasPermission(permissionId: string): boolean },
): boolean {
  const needs = CHECKS.get(conflictKey);
  return (
    needs !== undefined &&
    opensAttention(reader) &&
    [PLATFORM_PERMISSION.conflictView, PLATFORM_PERMISSION.conflictAcknowledge, ...needs].every(
      (id) => reader.hasPermission(id),
    ) &&
    (!PURCHASING_KEYS.has(conflictKey) || opensPurchasing(reader, reader))
  );
}

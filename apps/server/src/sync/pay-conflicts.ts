// `pay:clock_far`: a clock in or out made far from the store's spot, by the place the device signed
// onto the op (owner decision 2026-12-10). A phone indoors may have only a rough fix, so a clock is
// never refused for its place; the owner looks at the photo and the distance in Perlu dicek.
import {
  PAY_CONFLICT_KEY,
  PAY_OP,
  clockFar,
  clockTimeOff,
  commissionOverpaid,
  kasbonOverpaid,
} from '@bolusi/modules/pay';

import type { InvariantCheck } from './conflict-detection.js';

export const PAY_CLOCK_FAR: InvariantCheck = {
  name: 'pay:clock_far',
  appliesTo: [PAY_OP.clocked],
  conflictKey: PAY_CONFLICT_KEY.clockFar,
  severity: 'significant',
  // The tenant's database holds pay's tables, which the module's check reads by their own types.
  fires: (db, op) => clockFar(db as unknown as Parameters<typeof clockFar>[0], op),
};

/**
 * `pay:clock_time_off`: a clock that reached the server more than 15 minutes after the time its
 * device stamped on it (a phone's clock set back to clock in "on time", or one that sat offline).
 * Accepted, since a store's internet does go down; the owner sees both times in Perlu dicek.
 */
export const PAY_CLOCK_TIME_OFF: InvariantCheck = {
  name: 'pay:clock_time_off',
  appliesTo: [PAY_OP.clocked],
  conflictKey: PAY_CONFLICT_KEY.clockTimeOff,
  severity: 'significant',
  fires: (db, op) => clockTimeOff(db as unknown as Parameters<typeof clockTimeOff>[0], op),
  late: true,
};

/**
 * `pay:kasbon_overpaid`: kasbon paid back, or taken off a payout, beyond what was handed out, on a
 * phone that had not heard of an installment or a write-off since. The money did come back, so it
 * stands and the person is owed it; an owner sorts it out in Perlu dicek.
 */
export const PAY_KASBON_OVERPAID: InvariantCheck = {
  name: 'pay:kasbon_overpaid',
  appliesTo: [PAY_OP.advanceSettled],
  conflictKey: PAY_CONFLICT_KEY.kasbonOverpaid,
  severity: 'significant',
  fires: (db, op) => kasbonOverpaid(db as unknown as Parameters<typeof kasbonOverpaid>[0], op),
};

/**
 * `pay:commission_overpaid`: a month's pay that paid more commission than was owed, made on a PC
 * that had not heard of a return, refund or cancel since. The cash did go out, so it stands and the
 * next payout takes the difference back; an owner sees it in Perlu dicek.
 */
export const PAY_COMMISSION_OVERPAID: InvariantCheck = {
  name: 'pay:commission_overpaid',
  appliesTo: [PAY_OP.salaryPaid],
  conflictKey: PAY_CONFLICT_KEY.commissionOverpaid,
  severity: 'significant',
  fires: (db, op) =>
    commissionOverpaid(db as unknown as Parameters<typeof commissionOverpaid>[0], op),
};

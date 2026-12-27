// The `pay` rules, run on the device before saving and on the server before accepting a push
// (product-scope.md, "Staff pay").
//
// - Terms, rates and pay go only to people who work at the store (every role holds `pay.own`).
// - Nobody hands themselves a kasbon or pays themselves.
// - Kasbon and pay move through a drawer the author uses, or a bank account the store uses; only
//   owners record a repayment into a bank (no count checks it). An installment is never more
//   than its kasbon. A Manajer lets a person owe at most the store's kasbon limit, all their kasbon
//   together. Kasbon comes back only up to what is open; writing it off is the owners'.
// - Pay and kasbon are cash handed over, so what another device changed that the paying one had not
//   heard of (the month paid there too, terms or a setting changed, kasbon given that takes the
//   person past the limit, the person left the store) does not refuse them: they stand and an owner
//   sees them in Perlu dicek (core `refuseUnlessUnheard`, `refuseUnlessLeftUnheard`,
//   stands-flags.ts).
// - One payout per person per month, for a month around now. Its salary is never more than the set
//   salary; its commission never more than the server's own figure (commission.ts), and a take-back
//   never more than what is owed back. A phone that missed a change made on another device pays
//   what it showed, within what it can have shown (commission-limit.ts), and the next payout takes
//   the difference back. Its kasbon installment is never more than the balance; what leaves the
//   account is exactly salary + commission − installment, never below zero.
// - A kasbon, a repayment and their cancels follow their money in Kas, recorded first in the same
//   command (money payouts.ts): exactly that amount, account and person, or its cancel.
// - A payout may pay out bonus waiting for it, and settles the THR and bonus its PPh 21 counts, each
//   once. A THR follows the rule's amount or says why not, once for each holiday.
// - A payout's installment is a repayment of its own, recorded with it and only as it says.
// - A cancel stays as history and is never cancelled again. One paid from the drawer is not
//   cancelled once a later count of that drawer was settled: the owner already put that book right.
import type { Kysely } from 'kysely';

import {
  defineRefusals,
  refuseUnlessLeftUnheard,
  refuseUnlessUnheard,
  type OpRule,
  type RuleRefusal,
} from '@bolusi/core';
import { STORE_UTC_OFFSET_MS, storeDayOf, storeMonth, type SignedOperation } from '@bolusi/schemas';

import {
  CLOCK_PHOTO_MAX_AGE_MS,
  CLOCK_PHOTO_MAX_AHEAD_MS,
  correctableAt,
  leaveLastDay,
  type AttendanceKind,
} from './attendance.js';
import { clocksAround } from './clock-records.js';
import { clockProblem, workDayOf } from './shifts.js';

import {
  CASH_ACCOUNT,
  DRAWER_KIND,
  MONEY_ENTRY_ENTITY,
  MONEY_PERMISSION,
  paymentAccountIdOf,
  SYSTEM_ACCOUNT,
  movesNoStoreMoney,
  settledFrom,
} from '../money/constants.js';
import type { PayoutKind } from '../money/payouts.js';
import {
  isDrawerAccount,
  payoutEntryMatches,
  requireDrawerUse,
  settledCountAfter,
  accountUsed,
} from '../money/rules.js';
import type { MoneyDatabase } from '../money/schema.js';
import { approvedInput } from '../approvals/permits.js';
import { advanceBalance } from './advances.js';
import { commissionBalance, type CommissionDb } from './commission.js';
import { commissionShown, type CommissionRange } from './commission-limit.js';
import {
  MONTH_PATTERN,
  PAY_APPROVAL_KIND,
  PAY_ADJUSTMENT_ENTITY,
  PAY_ADVANCE_ENTITY,
  PAY_LEAVE_ENTITY,
  PAY_CLOCK_CORRECTION_ENTITY,
  PAY_EXTRA_ENTITY,
  PAY_PAYOUT_ENTITY,
  PAY_PERMISSION,
  PAY_REPAYMENT_ENTITY,
  SALARY_REPAYMENT,
  WRITTEN_OFF,
} from './constants.js';
import { heldBpjs, NO_BPJS } from './bpjs.js';
import { bpjsMonthAt, monthSalaries } from './bpjs-records.js';
import type { PersonScope } from './elsewhere.js';
import { settledExtras, standingThr, thrSalaryAt, thrTermsAt } from './extras-records.js';
import { handedOverTax, heldTax, settlesYear, type TaxMethod } from './pph21.js';
import {
  handedTaxAt,
  settledElsewhere,
  taxMonthAt,
  yearRecords,
  yearSettled,
  type Gone,
} from './pph21-records.js';
import { lastPayRecord } from './leavers.js';
import {
  addMonths,
  awayAllMonth,
  leftBy,
  departedBy,
  LEAVER_PAYABLE_MONTHS,
  PAYABLE_MONTHS_BACK,
} from './payday.js';
import { payCancelRefusal, type PayCancel, type PayCancelFacts } from './machine.js';
import { repaymentAccountOf } from './payout.js';
import type { PayDatabase } from './schema.js';
import { sameHoliday, thrDayInRange, thrFor, type ExtraKind } from './thr.js';

type Rule = OpRule<PayDatabase>;
type Db = Parameters<Rule>[1]['db'];

/** Every reason a pay change is refused, each with copy at `pay.refusal.<reason>`. */
export const PAY_REFUSALS = defineRefusals(
  'pay',
  [
    'notStaff',
    'owners',
    'self',
    'alreadyRecorded',
    'accountNotUsable',
    'installmentAboveAmount',
    'aboveBalance',
    'advanceNotFound',
    'advanceSettled',
    'repaymentNotFound',
    'repaymentNotAsPayout',
    'payoutNotFound',
    'alreadyVoided',
    'drawerSettled',
    'adjustmentPaid',
    'adjustmentNotFound',
    'noKasbon',
    'taxOpeningYear',
    'newerPayout',
    'monthPaid',
    'bonusNotOpen',
    'thrNotSet',
    'thrPaid',
    'thrDayOutOfRange',
    'thrChangedNote',
    'startDayAhead',
    'extraNotFound',
    'extraSettled',
    'monthOutOfRange',
    'salaryAboveTerms',
    'salaryBelowTermsNote',
    'commissionAboveOwed',
    'paidNotTotal',
    'zeroAdjustment',
    'writeOffOwners',
    'otherStore',
    'overLimit',
    'bankOwners',
    'ownerFundsOwners',
    'openingOwners',
    'openingKasbonExists',
    'moneyNotRecorded',
    'otherBusiness',
    'bpjsNotAsSet',
    'taxNotAsSet',
    'yearNotSettled',
    'notOwnPhoto',
    // A clock's photo is taken for that clock: not an old one, nor one another clock used.
    'stalePhoto',
    // Nobody records leave for themselves: whoever they report to records it.
    'ownLeave',
    'leaveNotFound',
    // Nor adds a clock for themselves, or sets their own days off: they ask.
    'ownClock',
    'ownSchedule',
    'clockTime',
    'clockNotFound',
    // The same clock twice, or going home before that day's clock in.
    'clockAlready',
    'clockBeforeIn',
    // Days that already have leave: it is taken away first.
    'leaveOverlap',
  ],
  // Paid back beyond the kasbon this device knows: the server takes it (advances.ts), the form not.
  ['aboveBalance'] as const,
);
const { refuse } = PAY_REFUSALS;

function payloadOf<T>(op: SignedOperation): T {
  return op.payload as unknown as T;
}

function scopeOf(op: SignedOperation) {
  return { tenantId: op.tenantId, storeId: op.storeId ?? '' };
}

/** `scopeOf` with what the business's other stores set and paid. */
function personScopeOf(op: SignedOperation, ctx: Parameters<Rule>[1]): PersonScope {
  return { ...scopeOf(op), paidElsewhere: (userId) => ctx.paidElsewhere(userId) };
}

/** `refuseUnlessUnheard` for a figure another store's pay of the same person changes too. */
async function refuseUnlessPayUnheard(
  ctx: Parameters<Rule>[1],
  refusal: RuleRefusal,
  userId: string,
  because: readonly string[],
): Promise<void> {
  if ((await ctx.paidElsewhereUnheard?.(userId)) === true) {
    ctx.stands?.(refusal.refusal);
    return;
  }
  await refuseUnlessUnheard(ctx, refusal, because);
}

const notStaff = () =>
  refuse('notStaff', {
    code: 'VALIDATION_FAILED',
    details: { field: 'userId', issue: 'does not work at this store' },
  });

/** Someone who works at this store: every role there holds `pay.own`. */
async function requireStaff(ctx: Parameters<Rule>[1], userId: string): Promise<void> {
  if (await ctx.holdsPermission(userId, PAY_PERMISSION.own, { uses: false })) return;
  throw notStaff();
}

/**
 * Someone who works here, or did when cash was handed to them on a device that had not heard they
 * left: the money is with them, so it stands as their debt and an owner is told (stands-flags.ts).
 * Settings for someone who left hand nobody anything, so those ask `requireStaff`.
 */
async function requireStaffHanded(ctx: Parameters<Rule>[1], userId: string): Promise<void> {
  if (await ctx.holdsPermission(userId, PAY_PERMISSION.own, { uses: false })) return;
  await refuseUnlessLeftUnheard(ctx, notStaff(), {
    userId,
    permissionId: PAY_PERMISSION.own,
    without: PAY_PERMISSION.manage,
  });
}

/**
 * Someone a kasbon is recorded for: working here now, or gone, for money they took out of this store
 * that never arrived ("Jadikan kasbon"). It is theirs to pay back whether or not they still work here.
 */
async function requireKasbonTaker(
  ctx: Parameters<Rule>[1],
  op: SignedOperation,
  kasbon: { readonly userId: string; readonly amount: number; readonly account: string },
): Promise<void> {
  if (await ctx.holdsPermission(kasbon.userId, PAY_PERMISSION.own, { uses: false })) return;
  const missing = await (ctx.db as unknown as Kysely<MoneyDatabase>)
    .selectFrom('moneyEntries')
    .select(['kind', 'subKind', 'account', 'amount'])
    .where('tenantId', '=', op.tenantId)
    .where('storeId', '=', op.storeId ?? '')
    .where('kind', '=', 'cash_moved')
    .where('subKind', 'in', ['deposit', 'withdrawal'])
    .where('createdBy', '=', kasbon.userId)
    .where('checkedOutcome', '=', 'missing')
    .where('voidedBy', 'is', null)
    .execute();
  const theirs = missing.some(
    (entry) => Number(entry.amount) === kasbon.amount && settledFrom(entry) === kasbon.account,
  );
  if (!theirs) await requireStaffHanded(ctx, kasbon.userId);
}

/** Owners are not paid through Gaji, so no payout would ever take a kasbon of theirs back. */
async function requireNotOwner(ctx: Parameters<Rule>[1], userId: string): Promise<void> {
  if (!(await ctx.holdsPermission(userId, PAY_PERMISSION.manage, { uses: false }))) return;
  throw refuse('owners', {
    code: 'VALIDATION_FAILED',
    details: { field: 'userId', issue: 'an owner is not paid through Gaji' },
  });
}

/**
 * Someone paid here: working at this store now (`pay.own`), or gone from it with pay records here,
 * whose last salary, commission and kasbon are still settled ("the last payout takes what it
 * can"). A person no longer active holds no permission, so the store's records say they worked
 * here; the payout's own figures are still held to their terms, commission and kasbon.
 */
async function requirePayee(
  ctx: Parameters<Rule>[1],
  op: SignedOperation,
  userId: string,
  /** The op records money already in their hands (`requireStaffHanded`). */
  handed = false,
): Promise<void> {
  if (await ctx.holdsPermission(userId, PAY_PERMISSION.own, { uses: false })) return;
  const db = ctx.db as unknown as CommissionDb;
  if ((await lastPayRecord(db, scopeOf(op), userId, op.timestamp)) !== null) return;
  await (handed ? requireStaffHanded : requireStaff)(ctx, userId);
}

function requireOther(op: SignedOperation, userId: string): void {
  if (userId !== op.userId) return;
  throw refuse('self', {
    code: 'PERMISSION_DENIED',
    details: { field: 'userId', issue: 'their own pay' },
  });
}

/**
 * A drawer of this store the author may use, or a bank (transfer) account this store uses. Money
 * said to have come into a bank is the owners' to record (`money.record_account_money`): no count
 * checks an account, so a repayment "by transfer" would otherwise clear a kasbon unseen. Paying out
 * of the owner's own money is the owners' too: nobody else says the owner paid.
 */
export async function requirePayAccount(
  ctx: Parameters<Rule>[1],
  op: SignedOperation,
  account: string,
  direction: 'out' | 'in',
): Promise<void> {
  if (movesNoStoreMoney(account)) {
    if (
      direction === 'out' &&
      (await ctx.holdsPermission(op.userId, MONEY_PERMISSION.recordAccountMoney))
    ) {
      return;
    }
    throw refuse(account === SYSTEM_ACCOUNT.openingBalance ? 'openingOwners' : 'ownerFundsOwners', {
      code: 'PERMISSION_DENIED',
      details: { permissionId: MONEY_PERMISSION.recordAccountMoney, field: 'account' },
    });
  }
  const moneyCtx = { ...ctx, db: ctx.db as unknown as Kysely<MoneyDatabase> };
  const accountId = paymentAccountIdOf(account);
  const notUsable = refuse('accountNotUsable', {
    code: 'VALIDATION_FAILED',
    details: { field: 'account', issue: 'not a drawer or a bank account this store uses' },
  });
  // An account closed unheard is flagged once, on the ledger's side of this payment (money rules.ts).
  const found =
    account === CASH_ACCOUNT
      ? ({ kind: DRAWER_KIND } as const)
      : accountId === null
        ? null
        : await accountUsed({ ...moneyCtx, stands: () => undefined }, op, accountId, notUsable);
  if (found?.kind === DRAWER_KIND) {
    await requireDrawerUse(moneyCtx, op, account);
    return;
  }
  if (found?.kind !== 'transfer') throw notUsable;
  if (
    direction === 'in' &&
    !(await ctx.holdsPermission(op.userId, MONEY_PERMISSION.recordAccountMoney))
  ) {
    throw refuse('bankOwners', {
      code: 'PERMISSION_DENIED',
      details: { permissionId: MONEY_PERMISSION.recordAccountMoney },
    });
  }
}

async function requireNew(
  db: Db,
  table: 'payAdvances' | 'payRepayments' | 'payPayouts' | 'payAdjustments' | 'payExtras',
  op: SignedOperation,
): Promise<void> {
  const taken = await db
    .selectFrom(table)
    .select('id')
    .where('id', '=', op.entityId)
    .executeTakeFirst();
  if (taken !== undefined) {
    throw refuse('alreadyRecorded', {
      code: 'VALIDATION_FAILED',
      details: { field: 'id', issue: 'already exists' },
    });
  }
}

/**
 * The money a kasbon or a repayment moves is recorded first, in the same command (money
 * payouts.ts): this record follows it exactly, or its cancel follows the money's.
 */
async function requireMoney(
  db: Db,
  op: SignedOperation,
  expected:
    | { readonly kind: PayoutKind; readonly amount: number; readonly account: string }
    | { readonly kind: PayoutKind; readonly voided: true },
): Promise<void> {
  if (await payoutEntryMatches(db as unknown as Kysely<MoneyDatabase>, op, expected)) return;
  throw refuse('moneyNotRecorded', {
    code: 'VALIDATION_FAILED',
    details: { entityType: MONEY_ENTRY_ENTITY, entityId: op.entityId },
  });
}

/** Not once a later count of the drawer it came from or went into was settled. */
/** The drawer this money moved through was counted after it and that count settled. */
async function drawerSettledAfter(
  db: Db,
  op: SignedOperation,
  account: string,
  at: number,
): Promise<boolean> {
  const moneyDb = db as unknown as Kysely<MoneyDatabase>;
  if (!(await isDrawerAccount(moneyDb, op, account))) return false;
  return settledCountAfter(moneyDb, op.storeId ?? '', account, at);
}

/** A cancel the machine (machine.ts) allows, or the reason it gives. */
function requireCancel<K extends PayCancel>(
  op: SignedOperation,
  entityType: string,
  kind: K,
  facts: PayCancelFacts[K],
): void {
  const reason = payCancelRefusal(kind, facts);
  if (reason === null) return;
  throw refuse(reason, {
    code: reason === 'alreadyVoided' ? 'VALIDATION_FAILED' : 'INVALID_TRANSITION',
    details: { entityType, entityId: op.entityId },
  });
}

// ── terms ────────────────────────────────────────────────────────────────────────────────────

export const termsSetRule: Rule = async (op, ctx) => {
  requireOther(op, op.entityId);
  await requireStaff(ctx, op.entityId);
};

/** A store's commission is set at that store only. */
export const storeCommissionSetRule: Rule = async (op) => {
  if (op.entityId === op.storeId) return;
  throw refuse('otherStore', {
    code: 'VALIDATION_FAILED',
    details: { field: 'entityId', issue: 'not this store' },
  });
};

/**
 * A clock carries a photo taken for it, by whoever clocks, on that device: nobody clocks with
 * another's, with an old one, or with one an earlier clock used.
 */
export const clockedRule: Rule = async (op, ctx) => {
  const photo = payloadOf<{
    photo: { mediaId: string; userId: string; deviceId: string; capturedAt: number };
  }>(op).photo;
  if (photo.userId !== op.userId || photo.deviceId !== op.deviceId) {
    throw refuse('notOwnPhoto', {
      code: 'VALIDATION_FAILED',
      details: { field: 'photo', issue: 'taken by someone else or on another device' },
    });
  }
  const age = op.timestamp - photo.capturedAt;
  const used = await ctx.db
    .selectFrom('payAttendance')
    .select('id')
    .where('tenantId', '=', op.tenantId)
    .where('userId', '=', op.userId)
    .where('id', '<>', op.entityId)
    .where('photoJson', 'like', `%"mediaId":"${photo.mediaId}"%`)
    .executeTakeFirst();
  if (age <= CLOCK_PHOTO_MAX_AGE_MS && age >= -CLOCK_PHOTO_MAX_AHEAD_MS && used === undefined) {
    return;
  }
  throw refuse('stalePhoto', {
    code: 'VALIDATION_FAILED',
    details: {
      field: 'photo',
      issue: used === undefined ? 'taken too long before' : 'used before',
    },
  });
};

/** The business's BPJS is set for the whole business, never for another one. */
export const bpjsSetRule: Rule = async (op) => {
  if (op.entityId === op.tenantId) return;
  throw refuse('otherBusiness', {
    code: 'VALIDATION_FAILED',
    details: { field: 'entityId', issue: 'not this business' },
  });
};

export const bpjsTermsSetRule: Rule = async (op, ctx) => {
  requireOther(op, op.entityId);
  await requireStaff(ctx, op.entityId);
};

/** PPh 21, like BPJS, is set for the whole business. */
export const taxSetRule: Rule = bpjsSetRule;

export const taxTermsSetRule: Rule = bpjsTermsSetRule;

/**
 * What someone earned earlier in a year: for a year that is still open, this one or, until its
 * December is paid, the one before.
 */
export const taxOpeningSetRule: Rule = async (op, ctx) => {
  requireOther(op, op.entityId);
  await requireStaff(ctx, op.entityId);
  const { year } = payloadOf<{ year: string }>(op);
  const now = Number(storeMonth(op.timestamp).slice(0, 4));
  const scope = personScopeOf(op, ctx);
  const open =
    (Number(year) === now || Number(year) === now - 1) &&
    !(await yearSettled(ctx.db, scope, op.entityId, year)) &&
    !(await settledElsewhere(scope, op.entityId, year));
  if (!open) {
    throw refuse('taxOpeningYear', {
      code: 'VALIDATION_FAILED',
      details: { field: 'year', issue: 'settled, or not this year' },
    });
  }
};

/** A new monthly cut is for a kasbon someone owes, and never set by them. */
export const kasbonCutSetRule: Rule = async (op, ctx) => {
  requireOther(op, op.entityId);
  const { balance } = await advanceBalance(ctx.db, scopeOf(op), op.entityId);
  if (balance <= 0) {
    throw refuse('noKasbon', {
      code: 'VALIDATION_FAILED',
      details: { field: 'userId', issue: 'owes no kasbon' },
    });
  }
};

/** What a person was handed out as kasbon that the op's device had not heard of. */
async function unheardAdvances(
  ctx: Parameters<Rule>[1],
  op: SignedOperation,
  userId: string,
): Promise<{ readonly ids: readonly string[]; readonly amount: number }> {
  const standing = await ctx.db
    .selectFrom('payAdvances')
    .select(['id', 'amount'])
    .where('tenantId', '=', op.tenantId)
    .where('storeId', '=', op.storeId ?? '')
    .where('userId', '=', userId)
    .where('voidedAt', 'is', null)
    .execute();
  const unheard = (await ctx.unheard?.(standing.map((row) => row.id))) ?? new Set<string>();
  const found = standing.filter((row) => unheard.has(row.id));
  return {
    ids: found.map((row) => row.id),
    amount: found.reduce((sum, row) => sum + Number(row.amount), 0),
  };
}

// ── kasbon ───────────────────────────────────────────────────────────────────────────────────

export const advanceGrantedRule: Rule = async (op, ctx) => {
  const payload = payloadOf<{
    userId: string;
    amount: number;
    account: string;
    installment: number;
  }>(op);
  await requireNew(ctx.db, 'payAdvances', op);
  requireOther(op, payload.userId);
  await requireKasbonTaker(ctx, op, payload);
  await requireNotOwner(ctx, payload.userId);
  await requirePayAccount(ctx, op, payload.account, 'out');
  // What someone owed from before Bolusi is entered once per person: a sheet imported on two devices
  // before either sent it would otherwise have them owe it twice.
  if (payload.account === SYSTEM_ACCOUNT.openingBalance) {
    const standing = await ctx.db
      .selectFrom('payAdvances')
      .select('id')
      .where('tenantId', '=', op.tenantId)
      .where('userId', '=', payload.userId)
      .where('account', '=', SYSTEM_ACCOUNT.openingBalance)
      .where('voidedAt', 'is', null)
      .where('id', '!=', op.entityId)
      .executeTakeFirst();
    if (standing !== undefined) {
      throw refuse('openingKasbonExists', {
        code: 'VALIDATION_FAILED',
        details: { field: 'userId', issue: 'already owes a kasbon from before Bolusi' },
      });
    }
  }
  if (payload.installment > payload.amount) {
    throw refuse('installmentAboveAmount', {
      code: 'VALIDATION_FAILED',
      details: { field: 'installment', issue: `at most ${payload.amount}` },
    });
  }
  // A Manajer lets a person owe up to the store's limit, this kasbon with what they owe already, so
  // kasbon in pieces does not get past it; above it an owner decides (approval-kinds.ts).
  // One within the limit but for kasbon the device had not heard of was handed out: it stands.
  const { balance } = await advanceBalance(ctx.db, scopeOf(op), payload.userId);
  const owed = balance + payload.amount;
  const within = (amount: number) => ctx.withinLimit(op.userId, PAY_PERMISSION.advances, amount);
  if (!(await within(owed))) {
    const elsewhere = await unheardAdvances(ctx, op, payload.userId);
    await refuseUnlessUnheard(
      ctx,
      refuse('overLimit', {
        code: 'PERMISSION_DENIED',
        details: {
          permissionId: PAY_PERMISSION.advances,
          issue: `above the limit for ${owed} owed`,
        },
      }),
      (await within(owed - elsewhere.amount)) ? elsewhere.ids : [],
    );
  }
  await requireMoney(ctx.db, op, {
    kind: 'kasbon_granted',
    amount: payload.amount,
    account: payload.account,
  });
};

export const advanceSettledRule: Rule = async (op, ctx) => {
  const payload = payloadOf<{
    userId: string;
    amount: number;
    via: string;
    payoutId: string | null;
  }>(op);
  await requireNew(ctx.db, 'payRepayments', op);
  if (payload.via === SALARY_REPAYMENT) {
    // Only as its payout says: the payout is recorded first, in the same command.
    const payout =
      payload.payoutId === null
        ? undefined
        : await ctx.db
            .selectFrom('payPayouts')
            .select(['userId', 'deduction', 'repaymentId', 'voidedAt', 'createdBy'])
            .where('id', '=', payload.payoutId)
            .where('tenantId', '=', op.tenantId)
            .where('storeId', '=', op.storeId ?? '')
            .executeTakeFirst();
    if (
      payout === undefined ||
      payout.voidedAt !== null ||
      payout.repaymentId !== op.entityId ||
      payout.userId !== payload.userId ||
      Number(payout.deduction) !== payload.amount ||
      payout.createdBy !== op.userId
    ) {
      throw refuse('repaymentNotAsPayout', {
        code: 'VALIDATION_FAILED',
        details: { field: 'payoutId', issue: 'not as the payout says' },
      });
    }
    // The payout's rule already held its installment to the balance before this was taken off.
    return;
  }
  if (payload.payoutId !== null) {
    throw refuse('repaymentNotAsPayout', {
      code: 'VALIDATION_FAILED',
      details: { field: 'payoutId', issue: 'only an installment off a payout names one' },
    });
  }
  // Nobody records paying back, or writing off, their own kasbon: the cash would be theirs to say.
  requireOther(op, payload.userId);
  if (payload.via === WRITTEN_OFF) {
    if (!(await ctx.holdsPermission(op.userId, PAY_PERMISSION.manage))) {
      throw refuse('writeOffOwners', {
        code: 'PERMISSION_DENIED',
        details: { permissionId: PAY_PERMISSION.manage },
      });
    }
  } else {
    await requirePayAccount(ctx, op, payload.via, 'in');
  }
  // A write-off takes what is left, no more. Money paid back is money in the drawer or the bank:
  // the form offers no more than the balance, and one paid on a phone that had not heard of a
  // payout's installment or a write-off stands, the person owed it back (`kasbonOverpaid`).
  if (payload.via === WRITTEN_OFF) {
    const { balance } = await advanceBalance(ctx.db, scopeOf(op), payload.userId);
    if (payload.amount > balance) {
      throw refuse('aboveBalance', {
        code: 'VALIDATION_FAILED',
        details: { field: 'amount', issue: `at most ${balance}` },
      });
    }
  }
  await requireMoney(ctx.db, op, {
    kind: 'kasbon_settled',
    amount: payload.amount,
    account: repaymentAccountOf(payload.via),
  });
};

export const advanceVoidedRule: Rule = async (op, { db }) => {
  const advance = await db
    .selectFrom('payAdvances')
    .select(['userId', 'amount', 'account', 'createdAt', 'voidedAt'])
    .where('id', '=', op.entityId)
    .where('tenantId', '=', op.tenantId)
    .where('storeId', '=', op.storeId ?? '')
    .executeTakeFirst();
  if (advance === undefined) {
    throw refuse('advanceNotFound', {
      code: 'ENTITY_NOT_FOUND',
      details: { entityType: PAY_ADVANCE_ENTITY, entityId: op.entityId },
    });
  }
  requireOther(op, advance.userId);
  // Only while nothing has come back off it: then the balance still holds all of it.
  const { balance } = await advanceBalance(db, scopeOf(op), advance.userId);
  requireCancel(op, PAY_ADVANCE_ENTITY, 'advance', {
    voidedAt: advance.voidedAt === null ? null : Number(advance.voidedAt),
    drawerSettled: await drawerSettledAfter(db, op, advance.account, Number(advance.createdAt)),
    amount: Number(advance.amount),
    balance,
  });
  await requireMoney(db, op, { kind: 'kasbon_granted', voided: true });
};

export const repaymentVoidedRule: Rule = async (op, { db }) => {
  const repayment = await db
    .selectFrom('payRepayments')
    .select(['userId', 'via', 'payoutId', 'createdAt', 'voidedAt'])
    .where('id', '=', op.entityId)
    .where('tenantId', '=', op.tenantId)
    .where('storeId', '=', op.storeId ?? '')
    .executeTakeFirst();
  if (repayment === undefined) {
    throw refuse('repaymentNotFound', {
      code: 'ENTITY_NOT_FOUND',
      details: { entityType: PAY_REPAYMENT_ENTITY, entityId: op.entityId },
    });
  }
  requireOther(op, repayment.userId);
  const voidedAt = repayment.voidedAt === null ? null : Number(repayment.voidedAt);
  if (repayment.via === SALARY_REPAYMENT && voidedAt === null) {
    // An installment goes only with its payout, cancelled first in the same command.
    const payout = await db
      .selectFrom('payPayouts')
      .select(['voidedAt'])
      .where('id', '=', repayment.payoutId ?? '')
      .executeTakeFirst();
    if (payout !== undefined && payout.voidedAt !== null) return;
  }
  requireCancel(op, PAY_REPAYMENT_ENTITY, 'repayment', {
    voidedAt,
    drawerSettled: await drawerSettledAfter(db, op, repayment.via, Number(repayment.createdAt)),
    via: repayment.via,
  });
  await requireMoney(db, op, { kind: 'kasbon_settled', voided: true });
};

// ── payouts ──────────────────────────────────────────────────────────────────────────────────

/**
 * Whether a payout may be for `month` when made at `at`: the store's month then (WIT), or one of
 * the two before it. Never a month ahead, so nobody pays a year of salary in one go.
 */
export function payableMonth(month: string, at: number): boolean {
  if (!MONTH_PATTERN.test(month)) return false;
  const now = storeMonth(at);
  return month <= now && month >= addMonths(now, -PAYABLE_MONTHS_BACK);
}

/**
 * Whether `month` is one of the last three someone worked at the store they left within the year:
 * their pay is owed until it is handed over (payday.ts `payableMonths`). A device cannot read when
 * they left, so there it is enough that they no longer work here; the server says when.
 */
async function lastMonthsHere(
  ctx: Parameters<Rule>[1],
  op: SignedOperation,
  userId: string,
  month: string,
): Promise<boolean> {
  const oldest = addMonths(storeMonth(op.timestamp), -LEAVER_PAYABLE_MONTHS);
  if (!MONTH_PATTERN.test(month) || month < addMonths(oldest, -PAYABLE_MONTHS_BACK)) return false;
  if (month > storeMonth(op.timestamp)) return false;
  if (await ctx.holdsPermission(userId, PAY_PERMISSION.own, { uses: false })) return false;
  if (ctx.whereabouts === undefined) return true;
  const left = departedBy(await ctx.whereabouts(userId), op.timestamp)?.lastDay.slice(0, 7);
  // They left by the second month after it, but not before it, nor over a year ago.
  return (
    left !== undefined &&
    left >= month &&
    left >= oldest &&
    left <= addMonths(month, PAYABLE_MONTHS_BACK)
  );
}

/** A person's monthly salary for a payout: their terms as of it or now, the higher; 0 with none. */
export async function currentSalary(db: Db, op: SignedOperation, userId: string): Promise<number> {
  const salaryOf = async (asOf: number | null): Promise<number> => {
    let query = db
      .selectFrom('payTerms')
      .select(['salary'])
      .where('tenantId', '=', op.tenantId)
      .where('storeId', '=', op.storeId ?? '')
      .where('userId', '=', userId);
    if (asOf !== null) query = query.where('setAt', '<=', asOf);
    const row = await query.orderBy('setAt', 'desc').orderBy('id', 'desc').executeTakeFirst();
    return row === undefined ? 0 : Number(row.salary);
  };
  // A payout made offline before a pay cut reached the store stands at the salary it was paid on;
  // one stamped before a raise it was already paid at (a slow phone clock) stands at the raise.
  return Math.max(await salaryOf(op.timestamp), await salaryOf(null));
}

/** The most this store ever set as the person's salary: the most a device could have read. */
async function highestSalarySet(db: Db, op: SignedOperation, userId: string): Promise<number> {
  const row = await db
    .selectFrom('payTerms')
    .select('salary')
    .where('tenantId', '=', op.tenantId)
    .where('storeId', '=', op.storeId ?? '')
    .where('userId', '=', userId)
    .orderBy('salary', 'desc')
    .executeTakeFirst();
  return row === undefined ? 0 : Number(row.salary);
}

/**
 * The THR and bonus a payout settles, added up: each this person's own and still open. One another
 * device cancelled or paid meanwhile was handed over with this pay, so it stands (Perlu dicek).
 */
async function payoutExtras(
  ctx: Parameters<Rule>[1],
  op: SignedOperation,
  userId: string,
  ids: readonly string[],
): Promise<{ readonly bonus: number; readonly handed: number }> {
  const sums = { bonus: 0, handed: 0 };
  if (ids.length === 0) return sums;
  const { db } = ctx;
  const rows = await db
    .selectFrom('payExtras')
    .select(['id', 'amount', 'account', 'voidedAt'])
    .where('tenantId', '=', op.tenantId)
    .where('storeId', '=', op.storeId ?? '')
    .where('userId', '=', userId)
    .where('id', 'in', ids)
    .execute();
  // Named twice, one would pay out twice.
  if (rows.length !== ids.length) {
    throw refuse('extraNotFound', {
      code: 'ENTITY_NOT_FOUND',
      details: { entityType: PAY_EXTRA_ENTITY, field: 'extraIds' },
    });
  }
  const settled = await settledExtras(db, scopeOf(op), userId);
  for (const row of rows) {
    const payoutId = settled.get(row.id);
    if (row.voidedAt !== null || payoutId !== undefined) {
      await refuseUnlessUnheard(
        ctx,
        refuse('bonusNotOpen', { details: { entityType: PAY_EXTRA_ENTITY, entityId: row.id } }),
        [payoutId ?? row.id],
      );
    }
    sums[row.account === null ? 'bonus' : 'handed'] += Number(row.amount);
  }
  return sums;
}

export const paidRule: Rule = async (op, ctx) => {
  const { db } = ctx;
  const payload = payloadOf<{
    userId: string;
    month: string;
    salary: number;
    commission: number;
    deduction: number;
    repaymentId: string | null;
    paid: number;
    account: string;
    note: string | null;
    bpjs: number;
    bpjsStore: number;
    pph21: number;
    taxGross: number;
    taxPension: number;
    taxMethod: TaxMethod;
    bonus?: number;
    extraIds?: readonly string[];
  }>(op);
  await requireNew(db, 'payPayouts', op);
  requireOther(op, payload.userId);
  await requirePayee(ctx, op, payload.userId);
  await requirePayAccount(ctx, op, payload.account, 'out');
  if (
    !payableMonth(payload.month, op.timestamp) &&
    !(await lastMonthsHere(ctx, op, payload.userId, payload.month))
  ) {
    throw refuse('monthOutOfRange', {
      code: 'VALIDATION_FAILED',
      details: { field: 'month', issue: 'this month or one of the two before it' },
    });
  }
  const paidAlready = await db
    .selectFrom('payPayouts')
    .select('id')
    .where('tenantId', '=', op.tenantId)
    .where('storeId', '=', op.storeId ?? '')
    .where('userId', '=', payload.userId)
    .where('month', '=', payload.month)
    .where('voidedAt', 'is', null)
    .executeTakeFirst();
  if (paidAlready !== undefined) {
    await refuseUnlessUnheard(
      ctx,
      refuse('monthPaid', {
        details: { entityType: PAY_PAYOUT_ENTITY, entityId: paidAlready.id },
      }),
      [paidAlready.id],
    );
  }
  const scope = personScopeOf(op, ctx);
  // The salary, BPJS and PPh 21 it was paid on, as the paying device had them set.
  const setFor = [payload.userId, op.tenantId];
  const current = await currentSalary(db, op, payload.userId);
  const set = await monthSalaries(db, scopeOf(op), payload.userId, payload.month);
  // Someone who left is paid what still falls to them for a month they earned no salary in.
  const gone =
    payload.salary === 0 &&
    !(await ctx.holdsPermission(payload.userId, PAY_PERMISSION.own, { uses: false }));
  const away = gone ? (await ctx.whereabouts?.(payload.userId))?.away : undefined;
  // A device's own check knows no leaving date: the server judges what its form worked out.
  const undated = gone && ctx.whereabouts === undefined;
  const noneEarned = gone && (set.length === 0 || undated || awayAllMonth(away, payload.month));
  // Paid no day of the month they left in, they get no BPJS either; the note says why.
  const unsalaried = undated
    ? payload.bpjs === 0 && payload.bpjsStore === 0
    : noneEarned || (gone && leftBy(away, payload.month));
  // The month's own salary, or today's when it was changed since: anything between is a cut with a note.
  const most = Math.max(current, ...set);
  const least = noneEarned ? 0 : Math.min(current, ...set);
  if (payload.salary > most) {
    await refuseUnlessUnheard(
      ctx,
      refuse('salaryAboveTerms', {
        code: 'VALIDATION_FAILED',
        details: { field: 'salary', issue: `at most ${most}` },
      }),
      // A device behind on a pay cut pays what was set before it, never what nobody ever set.
      payload.salary <= (await highestSalarySet(db, op, payload.userId)) ? [payload.userId] : [],
    );
  }
  // Less than the set salary (a month started late, days off unpaid) says why, so the shortfall is
  // on record rather than lost.
  if (payload.salary < least && (payload.note ?? '').trim() === '') {
    await refuseUnlessUnheard(
      ctx,
      refuse('salaryBelowTermsNote', {
        code: 'VALIDATION_FAILED',
        details: { field: 'note', issue: 'required below the set salary' },
      }),
      [payload.userId],
    );
  }
  // Paid as the form read it, so a device that missed a refund, a handover taken back or a part's
  // price stands at what it can have shown; the next payout takes the difference back by itself.
  const commissionDb = db as unknown as CommissionDb;
  const { owed } = await commissionBalance(commissionDb, scopeOf(op), payload.userId, op.timestamp);
  const within = ({ least, most }: CommissionRange) =>
    payload.commission <= Math.max(most, 0) && payload.commission >= Math.min(least, 0);
  if (!within({ least: owed, most: owed })) {
    const shown = await commissionShown(
      commissionDb,
      op,
      payload.userId,
      owed,
      ctx.deviceSyncedAt ?? null,
    );
    if (!within(shown)) {
      throw refuse('commissionAboveOwed', {
        code: 'VALIDATION_FAILED',
        details: {
          field: 'commission',
          issue: `between ${Math.min(shown.least, 0)} and ${Math.max(shown.most, 0)}`,
        },
      });
    }
  }
  // The installment is what the payout form read as owed: the pay was handed over less it. One
  // taken on a phone that had not heard of a repayment since stands, the person owed the
  // difference back (`kasbonOverpaid`).
  if (payload.deduction > 0 !== (payload.repaymentId !== null)) {
    throw refuse('repaymentNotAsPayout', {
      code: 'VALIDATION_FAILED',
      details: { field: 'repaymentId', issue: 'names a repayment exactly when kasbon comes off' },
    });
  }
  // The bonus paid with it is the records' own, each settled by one payout.
  const extras = await payoutExtras(ctx, op, payload.userId, payload.extraIds ?? []);
  const bonus = payload.bonus ?? 0;
  if (bonus !== extras.bonus) {
    throw refuse('paidNotTotal', {
      code: 'VALIDATION_FAILED',
      details: { field: 'bonus', issue: `the bonus records add up to ${extras.bonus}` },
    });
  }
  const pay = payload.salary + payload.commission + bonus;
  // BPJS as the business has it set for this person: the worker's share held back first, as far
  // as the pay goes, and the store's share recorded with it.
  const bpjs = unsalaried
    ? NO_BPJS
    : await bpjsMonthAt(db, scope, payload.userId, {
        month: payload.month,
        at: op.timestamp,
        salary:
          payload.salary === current || set.includes(payload.salary)
            ? payload.salary
            : (set[0] ?? 0),
      });
  const held = heldBpjs(bpjs.worker, pay);
  if (payload.bpjs !== held || payload.bpjsStore !== bpjs.store) {
    await refuseUnlessPayUnheard(
      ctx,
      refuse('bpjsNotAsSet', {
        code: 'VALIDATION_FAILED',
        details: { field: 'bpjs', issue: `worker ${held}, store ${bpjs.store}` },
      }),
      payload.userId,
      setFor,
    );
  }
  // PPh 21 as the business has it set: the TER rate, or December settling the year. A leaver's
  // last payout may settle it too; anyone still working here waits for December.
  const settles = settlesYear(payload.month);
  if (
    payload.taxMethod === 'year' &&
    !settles &&
    (await ctx.holdsPermission(payload.userId, PAY_PERMISSION.own, { uses: false }))
  ) {
    throw refuse('yearNotSettled', {
      code: 'VALIDATION_FAILED',
      details: { field: 'taxMethod', issue: 'the year is settled in December or on leaving' },
    });
  }
  const tax = await taxMonthAt(db, scope, payload.userId, op.timestamp, {
    month: payload.month,
    method: settles ? 'year' : payload.taxMethod,
    // THR and bonus handed over before this pay are the month's income too.
    pay: pay + extras.handed,
    bpjs,
    held,
  });
  const taxHeld = heldTax(tax.due, pay - held);
  if (
    payload.pph21 !== taxHeld ||
    payload.taxGross !== tax.gross ||
    payload.taxPension !== tax.pension ||
    (tax.gross > 0 && payload.taxMethod !== tax.method)
  ) {
    await refuseUnlessPayUnheard(
      ctx,
      refuse('taxNotAsSet', {
        code: 'VALIDATION_FAILED',
        details: { field: 'pph21', issue: `PPh 21 ${taxHeld} on ${tax.gross} (${tax.method})` },
      }),
      payload.userId,
      // A year settled counts its other months too: one paid or cancelled elsewhere changes it.
      payload.taxMethod === 'year' || tax.method === 'year'
        ? [...setFor, ...(await yearRecords(db, scope, payload.userId, payload.month.slice(0, 4)))]
        : setFor,
    );
  }
  if (payload.paid !== pay - payload.bpjs - payload.pph21 - payload.deduction || payload.paid < 0) {
    throw refuse('paidNotTotal', {
      code: 'VALIDATION_FAILED',
      details: {
        field: 'paid',
        issue: 'salary + commission + bonus − BPJS − PPh 21 − installment, never below zero',
      },
    });
  }
};

export const payoutVoidedRule: Rule = async (op, { db }) => {
  const payout = await db
    .selectFrom('payPayouts')
    .select(['userId', 'account', 'createdAt', 'voidedAt'])
    .where('id', '=', op.entityId)
    .where('tenantId', '=', op.tenantId)
    .where('storeId', '=', op.storeId ?? '')
    .executeTakeFirst();
  if (payout === undefined) {
    throw refuse('payoutNotFound', {
      code: 'ENTITY_NOT_FOUND',
      details: { entityType: PAY_PAYOUT_ENTITY, entityId: op.entityId },
    });
  }
  requireOther(op, payout.userId);
  const newer = await db
    .selectFrom('payPayouts')
    .select('id')
    .where('tenantId', '=', op.tenantId)
    .where('storeId', '=', op.storeId ?? '')
    .where('userId', '=', payout.userId)
    .where('voidedAt', 'is', null)
    .where('createdAt', '>', payout.createdAt)
    .executeTakeFirst();
  requireCancel(op, PAY_PAYOUT_ENTITY, 'payout', {
    voidedAt: payout.voidedAt === null ? null : Number(payout.voidedAt),
    drawerSettled: await drawerSettledAfter(db, op, payout.account, Number(payout.createdAt)),
    newerStanding: newer !== undefined,
  });
};

// ── THR and bonus ────────────────────────────────────────────────────────────────────────────

export const thrTermsSetRule: Rule = async (op, ctx) => {
  requireOther(op, op.entityId);
  // Someone who just left may still be owed a THR.
  await requirePayee(ctx, op, op.entityId);
  const { startDay } = payloadOf<{ startDay: string }>(op);
  if (startDay <= storeDayOf(op.timestamp)) return;
  throw refuse('startDayAhead', {
    code: 'VALIDATION_FAILED',
    details: { field: 'startDay', issue: 'not after today' },
  });
};

/**
 * The PPh 21 of a THR or bonus handed over: held back from it once its year is settled (pph21.ts
 * `handedOverTax`), else left to a month's pay (null).
 */
async function requireHandedTax(
  ctx: Parameters<Rule>[1],
  op: SignedOperation,
  payload: { readonly userId: string; readonly amount: number; readonly pph21?: number | null },
): Promise<void> {
  const { userId, amount, pph21 } = payload;
  const { db } = ctx;
  const scope = personScopeOf(op, ctx);
  // For someone who left, whether a month is still to be paid is what the paying form read.
  const gone =
    pph21 != null && !(await ctx.holdsPermission(userId, PAY_PERMISSION.own, { uses: false }));
  const departed = gone ? departedBy((await ctx.whereabouts?.(userId)) ?? {}, op.timestamp) : null;
  const taxed = async (as: Gone | null): Promise<number | null> =>
    handedOverTax(await handedTaxAt(db, scope, userId, op.timestamp, as), amount);
  const due = await taxed(!gone ? null : departed?.elsewhere === true ? 'moved' : 'left');
  if (pph21 === undefined) {
    // An app from before this held none back and could not say so: an owner is told.
    if (due !== null && due !== 0) ctx.stands?.('pay.refusal.taxNotAsSet');
    return;
  }
  if (pph21 === due) return;
  // A device cannot read here that another store has them: its form went by its staff list.
  if (gone && ctx.whereabouts === undefined && pph21 === (await taxed('moved'))) return;
  await refuseUnlessPayUnheard(
    ctx,
    refuse('taxNotAsSet', {
      code: 'VALIDATION_FAILED',
      details: { field: 'pph21', issue: `PPh 21 ${due ?? 'with the next pay'} on ${amount}` },
    }),
    userId,
    [
      userId,
      op.tenantId,
      ...(await yearRecords(db, scope, userId, storeMonth(op.timestamp).slice(0, 4))),
    ],
  );
}

/** A THR: the holiday near, unpaid by any store, and the rule's amount unless a note says why not. */
async function requireThr(
  ctx: Parameters<Rule>[1],
  op: SignedOperation,
  payload: {
    readonly userId: string;
    readonly amount: number;
    readonly holidayDay: string;
    readonly note: string | null;
  },
): Promise<void> {
  const { db } = ctx;
  const { userId, holidayDay } = payload;
  if (!thrDayInRange(holidayDay, storeDayOf(op.timestamp))) {
    throw refuse('thrDayOutOfRange', {
      code: 'VALIDATION_FAILED',
      details: { field: 'holidayDay', issue: 'too far from the day it is paid' },
    });
  }
  const scope = personScopeOf(op, ctx);
  const paid = (await standingThr(db, scope, userId)).find((row) =>
    sameHoliday(row.holidayDay, holidayDay),
  );
  if (paid !== undefined) {
    await refuseUnlessUnheard(
      ctx,
      refuse('thrPaid', { details: { entityType: PAY_EXTRA_ENTITY, entityId: paid.id } }),
      [paid.id],
    );
  }
  const elsewhere = (await ctx.paidElsewhere(userId))?.thrDays ?? [];
  if (elsewhere.some((day) => sameHoliday(day, holidayDay))) {
    await refuseUnlessPayUnheard(ctx, refuse('thrPaid'), userId, []);
  }
  const set = await thrTermsAt(db, scope, userId, op.timestamp);
  if (set === null) {
    throw refuse('thrNotSet', {
      code: 'VALIDATION_FAILED',
      details: { field: 'userId', issue: 'no holiday or first day of work set' },
    });
  }
  const salary = await thrSalaryAt(db, scope, userId, op.timestamp);
  const of = (lastDay: string | null): number =>
    thrFor({ salary, startDay: set.terms.startDay, day: holidayDay, lastDay }).amount;
  // A device cannot read here when someone left: its form went by its staff list, and the server
  // works it out again.
  if (
    ctx.whereabouts === undefined &&
    !(await ctx.holdsPermission(userId, PAY_PERMISSION.own, { uses: false }))
  ) {
    return;
  }
  const departed = departedBy((await ctx.whereabouts?.(userId)) ?? {}, op.timestamp);
  // Whoever works at another store since is paid theirs there.
  const due = departed?.later === true ? 0 : of(departed?.lastDay ?? null);
  // Handed over by a device that had not heard they left, at what it was with them still here.
  if (
    payload.amount !== due &&
    payload.amount === of(null) &&
    (await ctx.heldUntilLeaving?.(userId, PAY_PERMISSION.own)) === true
  ) {
    ctx.stands?.('pay.refusal.thrChangedNote');
    return;
  }
  if (payload.amount !== due && (payload.note ?? '').trim() === '') {
    await refuseUnlessPayUnheard(
      ctx,
      refuse('thrChangedNote', {
        code: 'VALIDATION_FAILED',
        details: { field: 'note', issue: `required when it is not ${due}` },
      }),
      userId,
      [userId],
    );
  }
}

/**
 * A THR: one for each holiday, for a holiday near the day it is paid, and the rule's amount unless a
 * note says why not. A bonus is what an owner says it is.
 */
export const extraRecordedRule: Rule = async (op, ctx) => {
  const { db } = ctx;
  const payload = payloadOf<{
    kind: ExtraKind;
    userId: string;
    amount: number;
    account: string | null;
    holidayDay: string | null;
    note: string | null;
    pph21?: number | null;
  }>(op);
  const { userId, holidayDay } = payload;
  await requireNew(db, 'payExtras', op);
  requireOther(op, userId);
  // Someone who just left is still owed their THR, as their last pay.
  await requirePayee(ctx, op, userId, payload.account !== null);
  if (payload.account !== null) await requirePayAccount(ctx, op, payload.account, 'out');
  if (payload.kind === 'thr' && holidayDay !== null) {
    await requireThr(ctx, op, { ...payload, holidayDay });
  }
  // Last: only one reason a record stands despite is kept, and a THR paid twice says more.
  if (payload.account !== null) await requireHandedTax(ctx, op, payload);
};

export const extraVoidedRule: Rule = async (op, { db }) => {
  const extra = await db
    .selectFrom('payExtras')
    .select(['userId', 'account', 'createdAt', 'voidedAt'])
    .where('id', '=', op.entityId)
    .where('tenantId', '=', op.tenantId)
    .where('storeId', '=', op.storeId ?? '')
    .executeTakeFirst();
  if (extra === undefined) {
    throw refuse('extraNotFound', {
      code: 'ENTITY_NOT_FOUND',
      details: { entityType: PAY_EXTRA_ENTITY, entityId: op.entityId },
    });
  }
  requireOther(op, extra.userId);
  requireCancel(op, PAY_EXTRA_ENTITY, 'extra', {
    voidedAt: extra.voidedAt === null ? null : Number(extra.voidedAt),
    drawerSettled:
      extra.account !== null &&
      (await drawerSettledAfter(db, op, extra.account, Number(extra.createdAt))),
    settled: (await settledExtras(db, scopeOf(op), extra.userId)).has(op.entityId),
  });
};

// ── commission by hand ───────────────────────────────────────────────────────────────────────

export const commissionAdjustedRule: Rule = async (op, ctx) => {
  const payload = payloadOf<{ userId: string; amount: number }>(op);
  await requireNew(ctx.db, 'payAdjustments', op);
  requireOther(op, payload.userId);
  await requirePayee(ctx, op, payload.userId);
  if (payload.amount === 0) {
    throw refuse('zeroAdjustment', {
      code: 'VALIDATION_FAILED',
      details: { field: 'amount', issue: 'not zero' },
    });
  }
};

/** A correction of this store that no payout since has counted. */
export const adjustmentVoidedRule: Rule = async (op, { db }) => {
  const adjustment = await db
    .selectFrom('payAdjustments')
    .select(['userId', 'createdAt', 'voidedAt'])
    .where('id', '=', op.entityId)
    .where('tenantId', '=', op.tenantId)
    .where('storeId', '=', op.storeId ?? '')
    .executeTakeFirst();
  if (adjustment === undefined) {
    throw refuse('adjustmentNotFound', {
      code: 'ENTITY_NOT_FOUND',
      details: { entityType: PAY_ADJUSTMENT_ENTITY, entityId: op.entityId },
    });
  }
  requireOther(op, adjustment.userId);
  const payout = await db
    .selectFrom('payPayouts')
    .select('id')
    .where('tenantId', '=', op.tenantId)
    .where('storeId', '=', op.storeId ?? '')
    .where('userId', '=', adjustment.userId)
    .where('voidedAt', 'is', null)
    .where('createdAt', '>=', Number(adjustment.createdAt))
    .limit(1)
    .executeTakeFirst();
  requireCancel(op, PAY_ADJUSTMENT_ENTITY, 'adjustment', {
    voidedAt: adjustment.voidedAt === null ? null : Number(adjustment.voidedAt),
    paid: payout !== undefined,
  });
};

// ── leave ──────────────────────────────────────────────────────────────────────────────────────

/**
 * Leave for someone who works at this store, recorded by someone else: a Manajer does not excuse
 * their own missing day. Its kind, days and note are the payload's own (operations.ts).
 */
export const leaveRecordedRule: Rule = async (op, ctx) => {
  const leave = payloadOf<{ userId: string; fromDay: string; days: number }>(op);
  const { userId } = leave;
  const taken = await ctx.db
    .selectFrom('payLeaves')
    .select('id')
    .where('id', '=', op.entityId)
    .executeTakeFirst();
  if (taken !== undefined) {
    throw refuse('alreadyRecorded', {
      code: 'VALIDATION_FAILED',
      details: { field: 'id', issue: 'already exists' },
    });
  }
  if (userId === op.userId) {
    throw refuse('ownLeave', {
      code: 'PERMISSION_DENIED',
      details: { field: 'userId', issue: 'their own leave' },
    });
  }
  await requireStaff(ctx, userId);
  const standing = await ctx.db
    .selectFrom('payLeaves')
    .select('id')
    .where('tenantId', '=', op.tenantId)
    .where('storeId', '=', op.storeId ?? '')
    .where('userId', '=', userId)
    .where('voidedAt', 'is', null)
    .where('fromDay', '<=', leaveLastDay(leave))
    .where('toDay', '>=', leave.fromDay)
    .limit(1)
    .executeTakeFirst();
  if (standing !== undefined) {
    throw refuse('leaveOverlap', {
      code: 'VALIDATION_FAILED',
      details: { field: 'fromDay', issue: 'has leave already' },
    });
  }
};

/** Leave of this store, still standing, taken away by someone other than whose it is. */
export const leaveVoidedRule: Rule = async (op, { db }) => {
  const leave = await db
    .selectFrom('payLeaves')
    .select(['userId', 'voidedAt'])
    .where('id', '=', op.entityId)
    .where('tenantId', '=', op.tenantId)
    .where('storeId', '=', op.storeId ?? '')
    .executeTakeFirst();
  if (leave === undefined) {
    throw refuse('leaveNotFound', {
      code: 'ENTITY_NOT_FOUND',
      details: { entityType: PAY_LEAVE_ENTITY, entityId: op.entityId },
    });
  }
  if (leave.voidedAt !== null) {
    throw refuse('alreadyVoided', { details: { entityId: op.entityId } });
  }
  if (leave.userId === op.userId) {
    throw refuse('ownLeave', {
      code: 'PERMISSION_DENIED',
      details: { field: 'userId', issue: 'their own leave' },
    });
  }
};

// ── days off and forgotten clocks ──────────────────────────────────────────────────────────────

/** Someone's week, set by whoever keeps Absensi: never their own. */
export const scheduleSetRule: Rule = async (op, ctx) => {
  if (op.entityId === op.userId) {
    throw refuse('ownSchedule', {
      code: 'PERMISSION_DENIED',
      details: { field: 'userId', issue: 'their own schedule' },
    });
  }
  await requireStaff(ctx, op.entityId);
};

/**
 * Whether someone who no longer works at this store did so at the clock added for them: it is the
 * one they asked for themselves while they did, or they clocked here that working day or later.
 */
async function workedHereThen(
  op: SignedOperation,
  db: Parameters<Rule>[1]['db'],
  clock: { readonly userId: string; readonly kind: AttendanceKind; readonly at: number },
): Promise<boolean> {
  // Approving an ask adds the clock under the ask's own id.
  const asked = (await approvedInput(db as unknown as Kysely<never>, {
    ...scopeOf(op),
    kind: PAY_APPROVAL_KIND.clockCorrection,
    targetId: clock.userId,
    requestId: op.entityId,
  })) as Partial<typeof clock> | null;
  if (asked?.userId === clock.userId && asked.kind === clock.kind && asked.at === clock.at) {
    return true;
  }
  const day = workDayOf(await clocksAround(db, scopeOf(op), clock.userId, clock.at), clock);
  const later = await db
    .selectFrom('payAttendance')
    .select('id')
    .where('tenantId', '=', op.tenantId)
    .where('storeId', '=', op.storeId ?? '')
    .where('userId', '=', clock.userId)
    .where('at', '>=', Date.parse(`${day}T00:00:00Z`) - STORE_UTC_OFFSET_MS)
    .limit(1)
    .executeTakeFirst();
  return later !== undefined;
}

/**
 * A clock added for someone who works at this store, or did then, by someone else: at a time already
 * past, and recent enough to remember. What they clocked themselves stays beside it, so it is neither one they
 * have already, nor going home before that day's clock in.
 */
export const clockCorrectedRule: Rule = async (op, ctx) => {
  const { userId, kind, at } = payloadOf<{ userId: string; kind: AttendanceKind; at: number }>(op);
  const taken = await ctx.db
    .selectFrom('payClockCorrections')
    .select('id')
    .where('id', '=', op.entityId)
    .executeTakeFirst();
  if (taken !== undefined) {
    throw refuse('alreadyRecorded', {
      code: 'VALIDATION_FAILED',
      details: { field: 'id', issue: 'already exists' },
    });
  }
  if (userId === op.userId) {
    throw refuse('ownClock', {
      code: 'PERMISSION_DENIED',
      details: { field: 'userId', issue: 'their own clock' },
    });
  }
  if (!correctableAt(at, op.timestamp)) {
    throw refuse('clockTime', {
      code: 'VALIDATION_FAILED',
      details: { field: 'at', issue: 'ahead, or too long ago' },
    });
  }
  if (!(await workedHereThen(op, ctx.db, { userId, kind, at }))) await requireStaff(ctx, userId);
  const problem = clockProblem(await clocksAround(ctx.db, scopeOf(op), userId, at), { kind, at });
  if (problem !== null) {
    throw refuse(problem, {
      code: 'VALIDATION_FAILED',
      details: { field: 'at', issue: 'does not fit the clocks of that day' },
    });
  }
};

/** An added clock of this store, still standing, taken away by someone other than whose it is. */
export const clockCorrectionVoidedRule: Rule = async (op, { db }) => {
  const added = await db
    .selectFrom('payClockCorrections')
    .select(['userId', 'voidedAt'])
    .where('id', '=', op.entityId)
    .where('tenantId', '=', op.tenantId)
    .where('storeId', '=', op.storeId ?? '')
    .executeTakeFirst();
  if (added === undefined) {
    throw refuse('clockNotFound', {
      code: 'ENTITY_NOT_FOUND',
      details: { entityType: PAY_CLOCK_CORRECTION_ENTITY, entityId: op.entityId },
    });
  }
  if (added.voidedAt !== null) {
    throw refuse('alreadyVoided', { details: { entityId: op.entityId } });
  }
  if (added.userId === op.userId) {
    throw refuse('ownClock', {
      code: 'PERMISSION_DENIED',
      details: { field: 'userId', issue: 'their own clock' },
    });
  }
};

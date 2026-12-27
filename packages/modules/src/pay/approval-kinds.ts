// What pay asks someone else to decide (approvals/kinds.ts).
//
// Kasbon above a Manajer's store limit (approvals/kinds.ts): the Manajer asks from the kasbon form,
// an owner approves, and approving gives the kasbon as the owner, so its rules hold the owner to
// their own limit (none). The request is about the employee, so it waits with their pay.
//
// A forgotten clock in or out: whoever forgot it asks, whoever keeps Absensi approves, and approving
// adds the clock at the time asked, beside the ones made with a photo.
//
// Leave: whoever wants a day off, or was ill, asks for their own; approving records it.
import type { Kysely } from 'kysely';

import { ReadNotHereError } from '@bolusi/core';
import { addStoreDays, storeDayBounds, storeDayOf } from '@bolusi/schemas';

import {
  approvalKind,
  type ApprovalKinds,
  type ApprovalScope,
  type DecisionBlock,
} from '../approvals/kinds.js';
import { MONEY_OP } from '../money/constants.js';
import { advanceBalance } from './advances.js';
import { clocksBeside } from './approval-copy.js';
import { correctableAt, leaveLastDay, type AttendanceKind } from './attendance.js';
import { clocksAround } from './clock-records.js';
import {
  correctClockHandler,
  correctClockInput,
  giveAdvanceHandler,
  giveAdvanceInput,
  leaveRecord,
  recordLeaveHandler,
  recordLeaveInput,
} from './commands.js';
import { PAY_APPROVAL_KIND, PAY_EMPLOYEE_ENTITY, PAY_OP, PAY_PERMISSION } from './constants.js';
import { PAY_REFUSALS } from './rules.js';
import type { PayDatabase } from './schema.js';
import { clockProblem, inNight, shiftRange, type ShiftClock } from './shifts.js';

/**
 * What an ask for a forgotten clock stands on, with how many such clocks the day already had added.
 * Told by its own time alone, so another clock added meanwhile never moves it: going home in the
 * small hours is the evening before, and going home the evening after another ask.
 */
export function clockCorrectionBasis(
  input: { readonly userId: string; readonly kind: AttendanceKind; readonly at: number },
  added: readonly number[],
): string {
  const dayOf = (at: number): string =>
    input.kind === 'out' && inNight(at) ? addStoreDays(storeDayOf(at), -1) : storeDayOf(at);
  const day = dayOf(input.at);
  const counted = added.filter((at) => dayOf(at) === day).length;
  return `${input.userId}|${day}|${input.kind}|${String(counted)}`;
}

/**
 * Why the clock asked for cannot be added at `now` beside the person's others; null when it can. One
 * still ahead only waits; too long ago, or not fitting that day's clocks, is for good.
 */
export function clockBlocked(
  input: { readonly kind: AttendanceKind; readonly at: number },
  clocks: readonly ShiftClock[],
  now: number,
): DecisionBlock | null {
  const problem = correctableAt(input.at, now) ? clockProblem(clocks, input) : 'clockTime';
  if (problem === null) return null;
  const refusal = PAY_REFUSALS.refuse(problem, { code: 'VALIDATION_FAILED' });
  return { refusal, forGood: input.at <= now };
}

/** What an ask for leave stands on: whose, which days and which hours of them. */
export function leaveBasis(input: AskedLeave): string {
  return [
    input.userId,
    input.fromDay,
    String(input.days),
    String(input.fromMinutes ?? ''),
    String(input.toMinutes ?? ''),
  ].join('|');
}

export interface AskedLeave {
  readonly userId: string;
  readonly fromDay: string;
  readonly days: number;
  readonly fromMinutes?: number | null | undefined;
  readonly toMinutes?: number | null | undefined;
}

/**
 * Why the leave asked for cannot be recorded beside the person's other leave; null when it can.
 * Days that one record covers already need no answer any more; an overlap in part waits until
 * whoever keeps Absensi changes the other.
 */
export function leaveBlocked(
  asked: AskedLeave,
  standing: readonly { readonly fromDay: string; readonly toDay: string }[],
): DecisionBlock | null {
  const last = leaveLastDay(asked);
  const over = standing.filter((one) => one.fromDay <= last && one.toDay >= asked.fromDay);
  if (over.length === 0) return null;
  return {
    refusal: PAY_REFUSALS.refuse('leaveOverlap', { code: 'VALIDATION_FAILED' }),
    forGood: over.some((one) => one.fromDay <= asked.fromDay && one.toDay >= last),
  };
}

const clocksOf = (
  db: Kysely<never>,
  scope: ApprovalScope,
  input: { readonly userId: string; readonly at: number },
): Promise<readonly ShiftClock[]> =>
  clocksAround(db as unknown as Kysely<PayDatabase>, scope, input.userId, input.at);

export const payApprovalKinds: ApprovalKinds = {
  [PAY_APPROVAL_KIND.advance]: approvalKind({
    id: PAY_APPROVAL_KIND.advance,
    input: giveAdvanceInput,
    handler: giveAdvanceHandler,
    records: (_db, _scope, input, request) => ({
      decision: [
        {
          type: PAY_OP.advanceGranted,
          entityId: request.id,
          payload: {
            userId: input.userId,
            amount: input.amount,
            account: input.account,
            reason: input.reason,
            installment: input.installment,
          },
        },
        {
          type: MONEY_OP.kasbonGranted,
          entityId: request.id,
          payload: { amount: input.amount, account: input.account },
        },
      ],
    }),
    commandPermission: PAY_PERMISSION.advances,
    permission: PAY_PERMISSION.advances,
    askPermission: PAY_PERMISSION.advances,
    fits: () => true,
    target: (input) => ({ entityType: PAY_EMPLOYEE_ENTITY, entityId: input.userId }),
    amount: async (_db, _scope, input) => input.amount,
    // What the person would owe with it: the limit is on that, as the rule judges it.
    counted: async (db, scope, input) =>
      (await advanceBalance(db as unknown as Kysely<PayDatabase>, scope, input.userId)).balance +
      input.amount,
    // A kasbon given or paid back since changes what the owner would be approving on top of.
    basis: async (db, scope, input) => {
      const { balance } = await advanceBalance(
        db as unknown as Kysely<PayDatabase>,
        scope,
        input.userId,
      );
      return `${input.userId}|${balance}`;
    },
  }),
  [PAY_APPROVAL_KIND.clockCorrection]: approvalKind({
    id: PAY_APPROVAL_KIND.clockCorrection,
    input: correctClockInput,
    handler: correctClockHandler,
    records: (_db, _scope, input, request) => ({
      decision: [
        {
          type: PAY_OP.clockCorrected,
          entityId: request.id,
          payload: { userId: input.userId, kind: input.kind, at: input.at },
        },
      ],
    }),
    commandPermission: PAY_PERMISSION.attendance,
    permission: PAY_PERMISSION.attendance,
    askPermission: PAY_PERMISSION.clock,
    // Each person asks for their own day only.
    asksFor: (input, askedBy) => input.userId === askedBy,
    fits: () => true,
    target: (input) => ({ entityType: PAY_EMPLOYEE_ENTITY, entityId: input.userId }),
    amount: async () => 0,
    // One ask per day for coming in and one for going home, until such a clock was added.
    basis: async (db, scope, input) => {
      const day = storeDayBounds(input.at);
      const { from, to } = shiftRange({ from: day.start, to: day.end });
      const added = await (db as unknown as Kysely<PayDatabase>)
        .selectFrom('payClockCorrections')
        .select('at')
        .where('tenantId', '=', scope.tenantId)
        .where('storeId', '=', scope.storeId)
        .where('userId', '=', input.userId)
        .where('kind', '=', input.kind)
        .where('voidedAt', 'is', null)
        .where('at', '>=', from)
        .where('at', '<', to)
        .execute();
      return clockCorrectionBasis(
        input,
        added.map((clock) => Number(clock.at)),
      );
    },
    // The clocks that day has already, which say whether the time asked for can be right.
    subject: async (db, scope, input) => {
      try {
        return { label: clocksBeside(await clocksOf(db, scope, input), input), lines: [] };
      } catch (cause) {
        if (cause instanceof ReadNotHereError) return null;
        throw cause;
      }
    },
    // Too long ago, or beside clocks it cannot be right with, a clock is never added.
    blocked: async (db, scope, input, at) =>
      clockBlocked(input, await clocksOf(db, scope, input), at),
  }),
  [PAY_APPROVAL_KIND.leave]: approvalKind({
    id: PAY_APPROVAL_KIND.leave,
    input: recordLeaveInput,
    handler: recordLeaveHandler,
    records: (_db, _scope, input, request) => ({
      decision: [{ type: PAY_OP.leaveRecorded, entityId: request.id, payload: leaveRecord(input) }],
    }),
    commandPermission: PAY_PERMISSION.attendance,
    permission: PAY_PERMISSION.attendance,
    // It says who is ill and why: recorded leave is read with the same permission.
    read: PAY_PERMISSION.attendance,
    askPermission: PAY_PERMISSION.clock,
    // Each person asks for themselves only.
    asksFor: (input, askedBy) => input.userId === askedBy,
    fits: () => true,
    target: (input) => ({ entityType: PAY_EMPLOYEE_ENTITY, entityId: input.userId }),
    amount: async () => 0,
    basis: async (_db, _scope, input) => leaveBasis(input),
    // Leave is held by devices whose staff keep Absensi: elsewhere the server judges the days.
    blocked: async (db, scope, input) => {
      try {
        const standing = await (db as unknown as Kysely<PayDatabase>)
          .selectFrom('payLeaves')
          .select(['fromDay', 'toDay'])
          .where('tenantId', '=', scope.tenantId)
          .where('storeId', '=', scope.storeId)
          .where('userId', '=', input.userId)
          .where('voidedAt', 'is', null)
          .where('fromDay', '<=', leaveLastDay(input))
          .where('toDay', '>=', input.fromDay)
          .execute();
        return leaveBlocked(input, standing);
      } catch (cause) {
        if (cause instanceof ReadNotHereError) return null;
        throw cause;
      }
    },
  }),
};

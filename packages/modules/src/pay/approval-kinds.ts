// What pay asks someone else to decide (approvals/kinds.ts).
//
// Kasbon above a Manajer's store limit (approvals/kinds.ts): the Manajer asks from the kasbon form,
// an owner approves, and approving gives the kasbon as the owner, so its rules hold the owner to
// their own limit (none). The request is about the employee, so it waits with their pay.
//
// A forgotten clock in or out: whoever forgot it asks, whoever keeps Absensi approves, and approving
// adds the clock at the time asked, beside the ones made with a photo.
import type { Kysely } from 'kysely';

import { ReadNotHereError } from '@bolusi/core';
import { storeDayBounds } from '@bolusi/schemas';

import { approvalKind, type ApprovalKinds, type ApprovalScope } from '../approvals/kinds.js';
import { advanceBalance } from './advances.js';
import { clocksBeside } from './approval-copy.js';
import { correctableAt, type AttendanceKind } from './attendance.js';
import { clocksAround } from './clock-records.js';
import {
  correctClockHandler,
  correctClockInput,
  giveAdvanceHandler,
  giveAdvanceInput,
} from './commands.js';
import { PAY_APPROVAL_KIND, PAY_EMPLOYEE_ENTITY, PAY_PERMISSION } from './constants.js';
import type { PayDatabase } from './schema.js';
import { clockProblem, shiftRange, workDayOf, type ShiftClock } from './shifts.js';

/** What an ask for a forgotten clock stands on, with how many such clocks the day already had added. */
export function clockCorrectionBasis(
  input: { readonly userId: string; readonly kind: AttendanceKind; readonly at: number },
  clocks: readonly ShiftClock[],
  added: readonly number[],
): string {
  // By working day: going home after midnight and going home the evening after are two asks.
  const day = workDayOf(clocks, input);
  const counted = added.filter((at) => workDayOf(clocks, { kind: input.kind, at }) === day).length;
  return `${input.userId}|${day}|${input.kind}|${String(counted)}`;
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
        await clocksOf(db, scope, input),
        added.map((clock) => Number(clock.at)),
      );
    },
    open: async (db, scope, input, at) =>
      correctableAt(input.at, at) && clockProblem(await clocksOf(db, scope, input), input) === null,
    // The clocks that day has already, which say whether the time asked for can be right.
    subject: async (db, scope, input) => {
      try {
        return { label: clocksBeside(await clocksOf(db, scope, input), input), lines: [] };
      } catch (cause) {
        if (cause instanceof ReadNotHereError) return null;
        throw cause;
      }
    },
  }),
};

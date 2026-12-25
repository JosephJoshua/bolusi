// What pay asks someone else to decide (approvals/kinds.ts).
//
// Kasbon above a Manajer's store limit (approvals/kinds.ts): the Manajer asks from the kasbon form,
// an owner approves, and approving gives the kasbon as the owner, so its rules hold the owner to
// their own limit (none). The request is about the employee, so it waits with their pay.
//
// A forgotten clock in or out: whoever forgot it asks, whoever keeps Absensi approves, and approving
// adds the clock at the time asked, beside the ones made with a photo.
import type { Kysely } from 'kysely';

import { storeDayBounds, storeDayOf } from '@bolusi/schemas';

import { approvalKind, type ApprovalKinds, type DecisionBlock } from '../approvals/kinds.js';
import { MONEY_OP } from '../money/constants.js';
import { advanceBalance } from './advances.js';
import { correctableAt, type AttendanceKind } from './attendance.js';
import {
  correctClockHandler,
  correctClockInput,
  giveAdvanceHandler,
  giveAdvanceInput,
} from './commands.js';
import { PAY_APPROVAL_KIND, PAY_EMPLOYEE_ENTITY, PAY_OP, PAY_PERMISSION } from './constants.js';
import { PAY_REFUSALS } from './rules.js';
import type { PayDatabase } from './schema.js';

/** What an ask for a forgotten clock stands on, with how many such clocks the day already had added. */
export function clockCorrectionBasis(
  input: { readonly userId: string; readonly kind: AttendanceKind; readonly at: number },
  added: number,
): string {
  return `${input.userId}|${storeDayOf(input.at)}|${input.kind}|${String(added)}`;
}

/** Why a clock at `at` cannot be added at `now`; null when it can. Too long ago is for good. */
export function clockBlocked(at: number, now: number): DecisionBlock | null {
  if (correctableAt(at, now)) return null;
  const refusal = PAY_REFUSALS.refuse('clockTime', { code: 'VALIDATION_FAILED' });
  return { refusal, forGood: at <= now };
}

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
      ],
      beside: [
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
      const added = await (db as unknown as Kysely<PayDatabase>)
        .selectFrom('payClockCorrections')
        .select('id')
        .where('tenantId', '=', scope.tenantId)
        .where('storeId', '=', scope.storeId)
        .where('userId', '=', input.userId)
        .where('kind', '=', input.kind)
        .where('voidedAt', 'is', null)
        .where('at', '>=', day.start)
        .where('at', '<', day.end)
        .execute();
      return clockCorrectionBasis(input, added.length);
    },
    // A clock is never added once it is too long ago.
    blocked: async (_db, _scope, input, at) => clockBlocked(input.at, at),
  }),
};

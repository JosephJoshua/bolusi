// Paying a Gudang for parts it sent at harga kirim, and cancelling a payment recorded by mistake.
// As a supplier payment: money's op first under the payment's id, then the payment, which requires
// it (payments/commands.ts).
import { z } from 'zod';

import { DomainError, type CommandContext, type CommandHandlerResult } from '@bolusi/core';

import { MONEY_ENTRY_ENTITY, MONEY_OP } from '../../money/constants.js';
import { seesExpected } from '../../money/kas.js';
import { drawerForMoveQuery } from '../../money/queries.js';
import { MONEY_REFUSALS } from '../../money/rules.js';
import { zOptionalText } from '../../shared/optional-text.js';
import {
  MAX_PAYMENT,
  MAX_PAYMENT_REFERENCE,
  MAX_PURCHASING_NOTE,
  OWNER_FUNDS,
  PURCHASING_GUDANG_PAYMENT_ENTITY,
  PURCHASING_OP,
} from '../constants.js';
import { zPaymentSource } from '../payments/operations.js';
import { payoutAccountOf } from '../payments/payout.js';
import { gudangPaymentQuery } from './queries.js';

export const payGudangInput = z
  .object({
    gudangId: z.string().min(1),
    amount: z.number().int().min(1).max(MAX_PAYMENT),
    source: zPaymentSource,
    reference: zOptionalText(MAX_PAYMENT_REFERENCE),
    note: zOptionalText(MAX_PURCHASING_NOTE),
  })
  .strict();
export type PayGudangInput = z.input<typeof payGudangInput>;

/** Pay a Gudang. From a drawer, no more than its book says is in it, as for a supplier. */
export async function payGudangHandler(
  input: z.output<typeof payGudangInput>,
  ctx: CommandContext,
): Promise<CommandHandlerResult<{ paymentId: string }>> {
  if (
    input.source !== OWNER_FUNDS &&
    seesExpected((permission) => ctx.colleagueHasPermission(ctx.userId, permission))
  ) {
    const drawer = (await ctx.query(drawerForMoveQuery, { counts: 0, drawer: input.source }))
      .rows[0];
    if (drawer !== undefined && input.amount > drawer.expected) {
      throw MONEY_REFUSALS.refuseOnDevice('moveAboveDrawer', {
        code: 'VALIDATION_FAILED',
        details: { field: 'amount', issue: `at most ${Math.max(0, drawer.expected)}` },
      });
    }
  }
  const paymentId = ctx.newId();
  return {
    ops: [
      ctx.op({
        type: MONEY_OP.gudangPaid,
        entityType: MONEY_ENTRY_ENTITY,
        entityId: paymentId,
        payload: { amount: input.amount, account: payoutAccountOf(input.source) },
      }),
      ctx.op({
        type: PURCHASING_OP.gudangPaid,
        entityType: PURCHASING_GUDANG_PAYMENT_ENTITY,
        entityId: paymentId,
        payload: {
          gudangId: input.gudangId,
          amount: input.amount,
          source: input.source,
          reference: input.reference,
          note: input.note,
        },
      }),
    ],
    result: { paymentId },
  };
}

export const voidGudangPaymentInput = z
  .object({
    paymentId: z.string().min(1),
    reason: z.string().trim().min(1).max(MAX_PURCHASING_NOTE),
  })
  .strict();
export type VoidGudangPaymentInput = z.input<typeof voidGudangPaymentInput>;

export async function voidGudangPaymentHandler(
  input: z.output<typeof voidGudangPaymentInput>,
  ctx: CommandContext,
): Promise<CommandHandlerResult<{ paymentId: string }>> {
  const payment = (await ctx.query(gudangPaymentQuery, { paymentId: input.paymentId })).rows[0];
  if (payment === undefined) {
    throw new DomainError('ENTITY_NOT_FOUND', {
      entityType: PURCHASING_GUDANG_PAYMENT_ENTITY,
      entityId: input.paymentId,
    });
  }
  return {
    ops: [
      ctx.op({
        type: MONEY_OP.gudangPaymentVoided,
        entityType: MONEY_ENTRY_ENTITY,
        entityId: payment.id,
        payload: { reason: input.reason },
      }),
      ctx.op({
        type: PURCHASING_OP.gudangPaymentVoided,
        entityType: PURCHASING_GUDANG_PAYMENT_ENTITY,
        entityId: payment.id,
        payload: { gudangId: payment.gudangId, reason: input.reason },
      }),
    ],
    result: { paymentId: payment.id },
  };
}

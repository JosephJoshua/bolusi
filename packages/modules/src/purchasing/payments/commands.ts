// The supplier payment commands: pay a supplier for a bill (or ahead of one), or cancel a payment
// recorded by mistake. Paid from a drawer, the same command takes the cash off that drawer's book
// with money's op under the payment's own id (money payouts.ts). Whether each may be recorded is
// its op's rule, run here before saving and on the server on push.
import { z } from 'zod';

import { DomainError, type CommandContext, type CommandHandlerResult } from '@bolusi/core';

import { seesExpected } from '../../money/kas.js';
import { payoutBookOps } from '../../money/payout-book.js';
import { drawerForMoveQuery } from '../../money/queries.js';
import { MONEY_REFUSALS } from '../../money/rules.js';
import { zOptionalText } from '../../shared/optional-text.js';
import {
  MAX_PAYMENT,
  MAX_PAYMENT_REFERENCE,
  MAX_PURCHASING_NOTE,
  OWNER_FUNDS,
  PURCHASING_OP,
  PURCHASING_PAYMENT_ENTITY,
} from '../constants.js';
import { zPaymentSource } from './operations.js';
import { payoutAccountOf } from './payout.js';
import { supplierPaymentGivenBackQuery, supplierPaymentQuery } from './queries.js';
import { PURCHASING_REFUSALS } from '../rules.js';

export const paySupplierInput = z
  .object({
    supplierId: z.string().min(1),
    /** The bill it pays, or null to pay ahead of any bill. */
    billId: z.string().min(1).nullable().default(null),
    /** "Bayar titip jual": the money pays Titip jual and no bill. */
    consignment: z.boolean().default(false),
    amount: z.number().int().min(1).max(MAX_PAYMENT),
    source: zPaymentSource,
    reference: zOptionalText(MAX_PAYMENT_REFERENCE),
    note: zOptionalText(MAX_PURCHASING_NOTE),
  })
  .strict()
  .refine((input) => !input.consignment || input.billId === null, {
    message: 'money for Titip jual names no bill',
  });

/**
 * Pay a supplier. From a drawer, nobody who sees the drawer pays out more than its book says is
 * in it (as a cash move, money commands.ts); the server records cash as it really moved.
 */
export async function paySupplierHandler(
  input: z.output<typeof paySupplierInput>,
  ctx: CommandContext,
): Promise<CommandHandlerResult<{ paymentId: string }>> {
  if (
    input.source !== OWNER_FUNDS &&
    seesExpected(
      (permission) => ctx.colleagueHasPermission(ctx.userId, permission),
      (permission) => ctx.limitOf(permission),
    )
  ) {
    // A bank account is no drawer, and a drawer the payer does not use reads as none: both have no
    // book to stop at here, and the rule refuses the second.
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
  // Paid from a drawer it shows in Kas; from a bank or the owner's own money only in the owners' book.
  const book = await payoutBookOps(ctx, 'supplier_paid', payoutAccountOf(input.source));
  // The ledger's side first, whichever account it is paid from, so Kas and the books see it; the
  // payment's rule requires it.
  const ops = [
    ctx.op({
      type: book.record,
      entityType: book.entityType,
      entityId: paymentId,
      payload: { amount: input.amount, account: payoutAccountOf(input.source) },
    }),
    ctx.op({
      type: PURCHASING_OP.supplierPaid,
      entityType: PURCHASING_PAYMENT_ENTITY,
      entityId: paymentId,
      payload: {
        supplierId: input.supplierId,
        billId: input.billId,
        amount: input.amount,
        source: input.source,
        reference: input.reference,
        note: input.note,
        consignment: input.consignment,
      },
    }),
  ];
  return { ops, result: { paymentId } };
}

export const voidSupplierPaymentInput = z
  .object({
    paymentId: z.string().min(1),
    /** Why it is cancelled: the payment stays in the history with it. */
    reason: z.string().trim().min(1).max(MAX_PURCHASING_NOTE),
  })
  .strict();

export async function voidSupplierPaymentHandler(
  input: z.output<typeof voidSupplierPaymentInput>,
  ctx: CommandContext,
): Promise<CommandHandlerResult<{ paymentId: string }>> {
  const payment = (await ctx.query(supplierPaymentQuery, { paymentId: input.paymentId })).rows[0];
  if (payment === undefined) {
    throw new DomainError('ENTITY_NOT_FOUND', {
      entityType: PURCHASING_PAYMENT_ENTITY,
      entityId: input.paymentId,
    });
  }
  const credit = (await ctx.query(supplierPaymentGivenBackQuery, { paymentId: payment.id }))
    .rows[0];
  if (payment.voidedAt === null && credit?.givenBack === true) {
    throw PURCHASING_REFUSALS.refuseOnDevice('paymentRefunded', {
      code: 'VALIDATION_FAILED',
      details: { field: 'paymentId', issue: 'the supplier already gave its credit back' },
    });
  }
  const book = await payoutBookOps(ctx, 'supplier_paid', payoutAccountOf(payment.source));

  const payload = { reason: input.reason };
  const ops = [
    ctx.op({
      type: book.voided,
      entityType: book.entityType,
      entityId: payment.id,
      payload,
    }),
    ctx.op({
      type: PURCHASING_OP.supplierPaymentVoided,
      entityType: PURCHASING_PAYMENT_ENTITY,
      entityId: payment.id,
      payload,
    }),
  ];
  return { ops, result: { paymentId: payment.id } };
}

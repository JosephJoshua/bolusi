// Gudang payment rules, run on the device before saving and on the server before accepting a push.
//
// - It pays one of the business's Gudangs, never the paying store itself. A device that does not
//   know the store yet (its list comes with the sign-in bundle) leaves that to the server.
// - It comes from a drawer of the store that the payer uses, one of its bank accounts, or the
//   owner's own money, and follows its money in Kas recorded first in the same command, as a
//   supplier payment does (payments/rules.ts).
// - A cancelled payment stays as history and is never cancelled again; one paid from a drawer is not
//   cancelled once a later count of that drawer was settled.
import type { Kysely } from 'kysely';

import type { OpRule } from '@bolusi/core';
import type { SignedOperation } from '@bolusi/schemas';

import { isDrawerAccount, settledCountAfter } from '../../money/rules.js';
import type { MoneyDatabase } from '../../money/schema.js';
import { PURCHASING_GUDANG_PAYMENT_ENTITY } from '../constants.js';
import { payoutAccountOf } from '../payments/payout.js';
import { requireMoney, requireSource } from '../payments/rules.js';
import { PURCHASING_REFUSALS, alreadyRecorded } from '../rules.js';
import type { PurchasingDatabase } from '../schema.js';
import type { GudangPaymentDetails } from './applier.js';

type Rule = OpRule<PurchasingDatabase>;

const { refuse } = PURCHASING_REFUSALS;

function payloadOf<T>(op: SignedOperation): T {
  return op.payload as unknown as T;
}

export const gudangPaidRule: Rule = async (op, ctx) => {
  const { db } = ctx;
  const taken = await db
    .selectFrom('purchasingGudangPayments')
    .select('id')
    .where('id', '=', op.entityId)
    .executeTakeFirst();
  if (taken !== undefined) throw alreadyRecorded('paymentId');
  const payload = payloadOf<GudangPaymentDetails>(op);
  // A store this side does not know is the server's to judge: it refuses an op naming a store of
  // no business of the tenant, or the paying store itself, before any rule (`otherStore`).
  const kind = payload.gudangId === op.storeId ? 'store' : await ctx.storeKind(payload.gudangId);
  if (kind === 'store') {
    throw refuse('notAGudang', {
      code: 'VALIDATION_FAILED',
      details: { field: 'gudangId', issue: 'not a Gudang of this business' },
    });
  }
  await requireSource(ctx, op, payload.source);
  await requireMoney(
    db,
    op,
    { amount: payload.amount, account: payoutAccountOf(payload.source) },
    'gudang_paid',
  );
};

export const gudangPaymentVoidedRule: Rule = async (op, { db }) => {
  const payment = await db
    .selectFrom('purchasingGudangPayments')
    .select(['gudangId', 'source', 'createdAt', 'voidedAt'])
    .where('id', '=', op.entityId)
    .where('tenantId', '=', op.tenantId)
    .where('storeId', '=', op.storeId ?? '')
    .executeTakeFirst();
  if (payment === undefined || payment.gudangId !== payloadOf<{ gudangId: string }>(op).gudangId) {
    throw refuse('paymentNotFound', {
      code: 'ENTITY_NOT_FOUND',
      details: { entityType: PURCHASING_GUDANG_PAYMENT_ENTITY, entityId: op.entityId },
    });
  }
  if (payment.voidedAt !== null) {
    throw refuse('paymentVoided', {
      details: { entityType: PURCHASING_GUDANG_PAYMENT_ENTITY, entityId: op.entityId },
    });
  }
  const moneyDb = db as unknown as Kysely<MoneyDatabase>;
  if (
    (await isDrawerAccount(moneyDb, op, payment.source)) &&
    (await settledCountAfter(moneyDb, op.storeId ?? '', payment.source, Number(payment.createdAt)))
  ) {
    throw refuse('drawerSettled', {
      code: 'INVALID_TRANSITION',
      details: { entityType: PURCHASING_GUDANG_PAYMENT_ENTITY, entityId: op.entityId },
    });
  }
  await requireMoney(db, op, { voided: true }, 'gudang_paid');
};

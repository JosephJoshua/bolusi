// The supplier payment rules, run on the device before saving and on the server before accepting a
// push.
//
// - A payment names a supplier of this business. When it names a bill, that bill is this store's,
//   standing, and the same supplier's. Paying more than a bill still owes is allowed: the rest is
//   the supplier's credit (balances.ts), as money paid ahead of any bill is.
// - It comes from one of the store's drawers that the payer uses, one of its bank (transfer)
//   accounts, or the owner's own money.
// - It follows its money in Kas, recorded first in the same command (money payouts.ts): exactly
//   that amount, from that account, by the same person. Its cancel follows the money's cancel.
// - A cancelled payment stays as history and is never cancelled again. One paid from a drawer is
//   not cancelled once a later count of that drawer was settled: the owner already put that book
//   right, and the drawer's side (money.supplier_payment_voided) would be refused.
import type { Kysely } from 'kysely';

import { isUnheard, type OpRule } from '@bolusi/core';
import type { SignedOperation } from '@bolusi/schemas';

import {
  CASH_ACCOUNT,
  DRAWER_KIND,
  MONEY_ENTRY_ENTITY,
  paymentAccountIdOf,
} from '../../money/constants.js';
import {
  isDrawerAccount,
  payoutEntryMatches,
  requireDrawerUse,
  settledCountAfter,
  accountUsed,
  type DrawerCtx,
} from '../../money/rules.js';
import type { MoneyDatabase } from '../../money/schema.js';
import { PURCHASING_BILL_ENTITY, PURCHASING_PAYMENT_ENTITY, OWNER_FUNDS } from '../constants.js';
import { PURCHASING_REFUSALS, alreadyRecorded, requireSupplier } from '../rules.js';
import type { PurchasingDatabase } from '../schema.js';
import type { PaymentDetails } from './applier.js';
import { payoutAccountOf } from './payout.js';

type Rule = OpRule<PurchasingDatabase>;
type Ctx = Parameters<Rule>[1];
type Db = Ctx['db'];

const { refuse } = PURCHASING_REFUSALS;

function payloadOf<T>(op: SignedOperation): T {
  return op.payload as unknown as T;
}

export async function requireBill(
  ctx: Pick<Ctx, 'db' | 'unheard'>,
  op: SignedOperation,
  billId: string,
  supplierId: string,
): Promise<void> {
  const bill = await ctx.db
    .selectFrom('purchasingBills')
    .select(['status', 'billNumber', 'supplierId'])
    .where('id', '=', billId)
    .where('tenantId', '=', op.tenantId)
    .where('storeId', '=', op.storeId ?? '')
    .executeTakeFirst();
  if (bill === undefined) {
    throw refuse('billNotFound', {
      code: 'ENTITY_NOT_FOUND',
      details: { entityType: PURCHASING_BILL_ENTITY, entityId: billId },
    });
  }
  // Money paid on a bill another device had voided unheard was handed over: it stands as the
  // supplier's credit, as a payment does whose bill is voided after it (balances.ts).
  if (bill.status === 'void' && !(await isUnheard(ctx, [billId]))) {
    throw refuse('billVoid', {
      details: { entityType: PURCHASING_BILL_ENTITY, entityId: billId },
      message: `bill ${bill.billNumber} is void`,
    });
  }
  if (bill.supplierId !== supplierId) {
    throw refuse('billOtherSupplier', {
      code: 'VALIDATION_FAILED',
      details: { field: 'billId', issue: "another supplier's bill" },
    });
  }
}

/**
 * The owner's money, a bank (transfer) account this store uses, or one of its active drawers that
 * the payer may use (money rules.ts `requireDrawerUse`).
 */
export async function requireSource(ctx: Ctx, op: SignedOperation, source: string): Promise<void> {
  if (source === OWNER_FUNDS) return;
  const db = ctx.db as unknown as Kysely<MoneyDatabase>;
  const accountId = paymentAccountIdOf(source);
  const notUsable = refuse('sourceNotUsable', {
    code: 'VALIDATION_FAILED',
    details: { field: 'source', issue: 'not a drawer or bank account this store uses' },
  });
  // An account closed unheard is flagged once, on the ledger's side of this payment (money rules.ts).
  const account =
    source === CASH_ACCOUNT
      ? { kind: DRAWER_KIND }
      : accountId === null
        ? null
        : await accountUsed({ ...ctx, db, stands: () => undefined }, op, accountId, notUsable);
  if (account?.kind === 'transfer') return;
  if (account?.kind !== DRAWER_KIND) throw notUsable;
  await requireDrawerUse(ctx as unknown as DrawerCtx, op, source);
}

/** The ledger's side of this payment, recorded first (money payouts.ts): as given, or cancelled. */
export async function requireMoney(
  db: Db,
  op: SignedOperation,
  expected: { readonly amount: number; readonly account: string } | { readonly voided: true },
  kind: 'supplier_paid' | 'gudang_paid' = 'supplier_paid',
): Promise<void> {
  const moneyDb = db as unknown as Kysely<MoneyDatabase>;
  if (await payoutEntryMatches(moneyDb, op, { kind, ...expected })) return;
  throw refuse('moneyNotRecorded', {
    code: 'VALIDATION_FAILED',
    details: { entityType: MONEY_ENTRY_ENTITY, entityId: op.entityId },
  });
}

export const supplierPaidRule: Rule = async (op, ctx) => {
  const { db } = ctx;
  const taken = await db
    .selectFrom('purchasingPayments')
    .select('id')
    .where('id', '=', op.entityId)
    .executeTakeFirst();
  if (taken !== undefined) throw alreadyRecorded('paymentId');
  const payload = payloadOf<PaymentDetails>(op);
  await requireSupplier(db, op, payload.supplierId);
  if (payload.billId !== null) await requireBill(ctx, op, payload.billId, payload.supplierId);
  await requireSource(ctx, op, payload.source);
  await requireMoney(db, op, { amount: payload.amount, account: payoutAccountOf(payload.source) });
};

export const supplierPaymentVoidedRule: Rule = async (op, { db }) => {
  const payment = await db
    .selectFrom('purchasingPayments')
    .select(['source', 'createdAt', 'voidedAt'])
    .where('id', '=', op.entityId)
    .where('tenantId', '=', op.tenantId)
    .where('storeId', '=', op.storeId ?? '')
    .executeTakeFirst();
  if (payment === undefined) {
    throw refuse('paymentNotFound', {
      code: 'ENTITY_NOT_FOUND',
      details: { entityType: PURCHASING_PAYMENT_ENTITY, entityId: op.entityId },
    });
  }
  if (payment.voidedAt !== null) {
    throw refuse('paymentVoided', {
      details: { entityType: PURCHASING_PAYMENT_ENTITY, entityId: op.entityId },
    });
  }
  const moneyDb = db as unknown as Kysely<MoneyDatabase>;
  if (
    (await isDrawerAccount(moneyDb, op, payment.source)) &&
    (await settledCountAfter(moneyDb, op.storeId ?? '', payment.source, Number(payment.createdAt)))
  ) {
    throw refuse('drawerSettled', {
      code: 'INVALID_TRANSITION',
      details: { entityType: PURCHASING_PAYMENT_ENTITY, entityId: op.entityId },
    });
  }
  await requireMoney(db, op, { voided: true });
};

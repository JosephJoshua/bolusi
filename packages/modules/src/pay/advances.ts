// A person's kasbon at a store: one balance, however many were handed out. Repayments pay the
// oldest kasbon first, so what comes off the next payout is the agreed installment of each kasbon
// still open, never more than the balance. Read by the queries and by the payout rule alike.
// Money that came back beyond every kasbon (paid back on a phone that had not heard of a payout's
// installment or a write-off) stays on record: the balance goes below zero, the store owes it back,
// and Perlu dicek shows it until an owner sorts it out (`kasbonOverpaid`).
import type { ReadonlyProjectionDb } from '@bolusi/core';
import type { SignedOperation } from '@bolusi/schemas';

import type { PayScope } from './commission.js';
import { PAY_OP, WRITTEN_OFF } from './constants.js';
import type { PayDatabase } from './schema.js';

export interface AdvanceBalance {
  /** Handed out less repaid, in rupiah; below zero when more came back than was handed out. */
  readonly balance: number;
  /** What the next payout takes by default: the installments of the kasbon still open. */
  readonly installment: number;
}

/** What comes off pay each month as an owner last changed it, and since when. */
export interface KasbonCut {
  readonly installment: number;
  readonly at: number;
}

/** A kasbon as its monthly cut is worked out from. */
export interface CutAdvance {
  readonly amount: number;
  readonly installment: number;
}

/**
 * Kasbon still standing, oldest first, with the monthly cut an owner changed since: that much each
 * month for all those handed out before it, and what was agreed for each one after. Repayments pay
 * the oldest first, so it is put on the newest: it stays whole until the last of them is paid.
 */
export function withCut(
  advances: readonly (CutAdvance & { readonly createdAt: number })[],
  cut: KasbonCut | null,
): readonly CutAdvance[] {
  if (cut === null) return advances;
  let left = cut.installment;
  return [...advances]
    .reverse()
    .map((advance) => {
      if (advance.createdAt > cut.at) return advance;
      const installment = Math.min(left, advance.amount);
      left -= installment;
      return { ...advance, installment };
    })
    .reverse();
}

/** The monthly cut an owner last set for someone; null while each kasbon's own stands. */
export async function kasbonCutOf(
  db: ReadonlyProjectionDb<PayDatabase>,
  scope: PayScope,
  userId: string,
): Promise<KasbonCut | null> {
  const row = await db
    .selectFrom('payKasbonCuts')
    .select(['installment', 'setAt'])
    .where('tenantId', '=', scope.tenantId)
    .where('storeId', '=', scope.storeId)
    .where('userId', '=', userId)
    .orderBy('setAt', 'desc')
    .orderBy('id', 'desc')
    .executeTakeFirst();
  return row === undefined ? null : { installment: Number(row.installment), at: Number(row.setAt) };
}

export async function advanceBalance(
  db: ReadonlyProjectionDb<PayDatabase>,
  scope: PayScope,
  userId: string,
): Promise<AdvanceBalance> {
  const advances = await db
    .selectFrom('payAdvances')
    .select(['id', 'amount', 'installment', 'createdAt'])
    .where('tenantId', '=', scope.tenantId)
    .where('storeId', '=', scope.storeId)
    .where('userId', '=', userId)
    .where('voidedAt', 'is', null)
    .orderBy('createdAt')
    .orderBy('id')
    .execute();
  const repaid = await db
    .selectFrom('payRepayments')
    .select(['amount'])
    .where('tenantId', '=', scope.tenantId)
    .where('storeId', '=', scope.storeId)
    .where('userId', '=', userId)
    .where('voidedAt', 'is', null)
    .execute();
  return kasbonLeft(
    withCut(
      advances.map((row) => ({
        amount: Number(row.amount),
        installment: Number(row.installment),
        createdAt: Number(row.createdAt),
      })),
      await kasbonCutOf(db, scope, userId),
    ),
    repaid.reduce((sum, row) => sum + Number(row.amount), 0),
  );
}

/** What is left of kasbon still standing, oldest first, once `repaid` came back. */
export function kasbonLeft(
  advances: readonly { readonly amount: number; readonly installment: number }[],
  repaid: number,
): AdvanceBalance {
  let left = repaid;
  let balance = 0;
  let installment = 0;
  for (const advance of advances) {
    const covered = Math.min(advance.amount, left);
    left -= covered;
    const open = advance.amount - covered;
    balance += open;
    if (open > 0) installment += Math.min(open, advance.installment);
  }
  // Repaid beyond every kasbon is owed back to the person.
  return left > 0
    ? { balance: -left, installment: 0 }
    : { balance, installment: Math.min(installment, balance) };
}

export interface KasbonPlan extends AdvanceBalance {
  /** Months of pay until nothing is owed; the cut shrinks as the older kasbon are paid off. */
  readonly months: number;
}

/**
 * What is owed, what comes off each month and for how many months, for kasbon still standing (oldest
 * first) once `repaid` came back. The monthly cut shrinks as the older ones are paid off, so the
 * months are counted one kasbon at a time rather than divided.
 */
export function kasbonPlan(
  advances: readonly { readonly amount: number; readonly installment: number }[],
  repaid: number,
): KasbonPlan {
  const now = kasbonLeft(advances, repaid);
  let back = repaid;
  let months = 0;
  for (;;) {
    const { balance, installment } = kasbonLeft(advances, back);
    if (balance <= 0 || installment <= 0) return { ...now, months };
    // The cut stays as it is while the oldest open kasbon still owes a whole installment.
    let before = 0;
    const oldest = advances.find((advance) => (before += advance.amount) > back)!;
    const steps = Math.max(1, Math.floor((before - back - oldest.installment) / installment));
    back += installment * steps;
    months += steps;
  }
}

/**
 * Whether a repayment left the person's kasbon below zero once it was accepted: more came back than
 * was handed out (`pay_kasbon.overpaid`). Read after the op is applied, as the server's checks are.
 */
export async function kasbonOverpaid(
  db: ReadonlyProjectionDb<PayDatabase>,
  op: Pick<SignedOperation, 'type' | 'tenantId' | 'storeId' | 'payload'>,
): Promise<boolean> {
  if (op.type !== PAY_OP.advanceSettled) return false;
  const { userId, via } = op.payload as { userId: string; via: string };
  if (via === WRITTEN_OFF) return false;
  const scope = { tenantId: op.tenantId, storeId: op.storeId ?? '' };
  return (await advanceBalance(db, scope, userId)).balance < 0;
}

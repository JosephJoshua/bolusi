// A loan's monthly instalment ("Cicilan per bulan"): the day it is due and what it comes to, as an
// owner sets them on the loan, and the instalments still to pay. A payment on the loan answers the
// due date nearest to it, so one paid a few days early or late still counts for its month.
import { sql, type Kysely } from 'kysely';
import { z } from 'zod';

import type { ProjectionApplier } from '@bolusi/core';
import { storeDayOf } from '@bolusi/schemas';

import { LOAN_DOCUMENT } from './books.js';
import { MAX_AMOUNT, SYSTEM_ACCOUNT } from './constants.js';
import { addMonths, RECURRING_MONTHS_BACK, recurringDueOn } from './recurring-machine.js';
import { RECURRING_DUE_DAY_MAX } from './recurring.js';
import type { MoneyDatabase } from './schema.js';

/** What a loan is paid off with every month: the day, and the whole amount with its interest. */
export const loanDue = z
  .object({
    day: z.number().int().min(1).max(RECURRING_DUE_DAY_MAX),
    installment: z.number().int().min(1).max(MAX_AMOUNT),
  })
  .strict();
export type LoanDue = z.output<typeof loanDue>;

/** The loan's instalment set; null when it has no fixed day. */
export const loanDueSetPayload = z.object({ due: loanDue.nullable() }).strict();

/** The latest setting stands. Instalments are asked for from the first setting on. */
export const loanDueSetApplier: ProjectionApplier<MoneyDatabase> = async (db, op) => {
  const { due } = op.payload as z.output<typeof loanDueSetPayload>;
  await db
    .updateTable('moneyOwnerEntries')
    .set((eb) => ({
      dueDay: due?.day ?? null,
      installment: due?.installment ?? null,
      dueFrom: due === null ? null : eb.fn.coalesce('dueFrom', eb.val(storeDayOf(op.timestamp))),
    }))
    .where('id', '=', op.entityId)
    .where('storeId', '=', op.storeId ?? '')
    .execute();
};

/** A loan as its instalments are read from. */
export interface LoanToPay {
  readonly due: LoanDue;
  /** The store day instalments are asked for from. */
  readonly from: string;
  /** The principal still owed. */
  readonly owed: number;
  readonly payments: readonly LoanPayment[];
}

/** One payment on a loan: the store day, and all that was paid, interest included. */
export interface LoanPayment {
  readonly day: string;
  readonly amount: number;
}

export interface Installment {
  readonly dueOn: string;
  readonly amount: number;
}

const dayNumber = (day: string): number => Date.parse(`${day}T00:00:00Z`) / 86_400_000;

/** The month whose due date is nearest to a payment's day. */
function monthPaid(day: string, dueDay: number): string {
  const month = day.slice(0, 7);
  const away = (one: string) => Math.abs(dayNumber(recurringDueOn(one, dueDay)) - dayNumber(day));
  return [addMonths(month, -1), addMonths(month, 1)].reduce(
    (nearest, one) => (away(one) < away(nearest) ? one : nearest),
    month,
  );
}

/**
 * The months payments answered: each the due date nearest to it (the one before, where that is
 * still open and the nearest is over a week off), which parts paid days apart answer together. What comes to two instalments or more also answers the oldest ones still open, then the
 * next to come.
 */
function paidMonths(
  payments: readonly LoanPayment[],
  { day: dueDay, installment }: LoanDue,
  first: string,
): ReadonlySet<string> {
  const sums = new Map<string, number>();
  for (const { day, amount } of [...payments].sort((a, b) => (a.day < b.day ? -1 : 1))) {
    const nearest = monthPaid(day, dueDay);
    const before = addMonths(nearest, -1);
    // More than a week ahead of a due date, it is for the month before while that is still open.
    const ahead = dayNumber(recurringDueOn(nearest, dueDay)) - dayNumber(day);
    const late = ahead > 7 && before >= first && !sums.has(before);
    const month = late ? before : nearest;
    if (month >= first) sums.set(month, (sums.get(month) ?? 0) + amount);
  }
  const paid = new Set(sums.keys());
  for (const [answered, sum] of sums) {
    // Of what was open then: a month long before says nothing of what this one was paid for.
    const back = addMonths(answered, -RECURRING_MONTHS_BACK);
    let month = first > back ? first : back;
    for (let more = Math.floor(sum / installment) - 1; more > 0; more -= 1) {
      while (paid.has(month)) month = addMonths(month, 1);
      paid.add(month);
    }
  }
  return paid;
}

/** The instalments still to pay up to `until`, the earliest first, those already late included. */
export function installmentsUntil(loan: LoanToPay, today: string, until: string): Installment[] {
  const { due, from, payments } = loan;
  const firstMonth = from.slice(0, 7);
  const begins = recurringDueOn(firstMonth, due.day) < from ? addMonths(firstMonth, 1) : firstMonth;
  // What each payment answered is told from the first due date on, however few months are shown.
  const paid = paidMonths(payments, due, begins);
  const back = addMonths(today.slice(0, 7), -RECURRING_MONTHS_BACK);
  const first = begins > back ? begins : back;
  const coming: Installment[] = [];
  let owed = loan.owed;
  let month = first;
  for (; owed > 0 && recurringDueOn(month, due.day) <= until; month = addMonths(month, 1)) {
    if (paid.has(month)) continue;
    const amount = Math.min(due.installment, owed);
    coming.push({ dueOn: recurringDueOn(month, due.day), amount });
    owed -= amount;
  }
  return coming;
}

/** The next instalment to pay, late or to come; null when the loan has none or is paid off. */
export function nextInstallment(loan: LoanToPay, today: string): Installment | null {
  // Every month has one, so two months on there is one.
  return installmentsUntil(loan, today, `${addMonths(today.slice(0, 7), 2)}-28`)[0] ?? null;
}

export interface LoanInstallment extends Installment {
  readonly loanId: string;
  readonly name: string;
}

/** Every instalment of one store's loans still to pay up to `until`. */
export async function loanInstallments(
  db: Pick<Kysely<MoneyDatabase>, 'selectFrom'>,
  storeId: string,
  at: number,
  until: string,
): Promise<LoanInstallment[]> {
  const loans = await db
    .selectFrom('moneyOwnerEntries')
    .select(['id', 'name', 'dueDay', 'installment', 'dueFrom'])
    .where('storeId', '=', storeId)
    .where('kind', '=', 'loan_received')
    .where('voidedAt', 'is', null)
    .where('dueDay', 'is not', null)
    .execute();
  if (loans.length === 0) return [];
  const ids = loans.map((loan) => loan.id);
  const payments = await db
    .selectFrom('moneyOwnerEntries')
    .select(['loanId', 'createdAt', 'amount', 'interest'])
    .where('storeId', '=', storeId)
    .where('kind', '=', 'loan_paid')
    .where('voidedAt', 'is', null)
    .where('loanId', 'in', ids)
    .execute();
  const owed = await db
    .selectFrom('moneyOwnerLines')
    .select([
      'documentId',
      sql<string | number>`COALESCE(SUM(credit), 0) - COALESCE(SUM(debit), 0)`.as('owed'),
    ])
    .where('storeId', '=', storeId)
    .where('account', '=', SYSTEM_ACCOUNT.loanPayable)
    .where('documentKind', '=', LOAN_DOCUMENT)
    .where('documentId', 'in', ids)
    .groupBy('documentId')
    .execute();
  return loans.flatMap((loan) =>
    installmentsUntil(
      {
        due: { day: Number(loan.dueDay), installment: Number(loan.installment) },
        from: loan.dueFrom ?? storeDayOf(at),
        owed: Number(owed.find((row) => row.documentId === loan.id)?.owed ?? 0),
        payments: payments
          .filter((row) => row.loanId === loan.id)
          .map((row) => ({
            day: storeDayOf(Number(row.createdAt)),
            amount: Number(row.amount) + Number(row.interest ?? 0),
          })),
      },
      storeDayOf(at),
      until,
    ).map((one) => ({ ...one, loanId: loan.id, name: loan.name ?? '' })),
  );
}

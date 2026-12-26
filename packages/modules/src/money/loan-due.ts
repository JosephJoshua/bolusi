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
  /** The store days it was paid on. */
  readonly paidOn: readonly string[];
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

/** The instalments still to pay up to `until`, the earliest first, those already late included. */
export function installmentsUntil(loan: LoanToPay, today: string, until: string): Installment[] {
  const { due, from, paidOn } = loan;
  const firstMonth = from.slice(0, 7);
  const starts = [
    recurringDueOn(firstMonth, due.day) < from ? addMonths(firstMonth, 1) : firstMonth,
    addMonths(today.slice(0, 7), -RECURRING_MONTHS_BACK),
    ...paidOn.map((day) => addMonths(monthPaid(day, due.day), 1)),
  ];
  const coming: Installment[] = [];
  let owed = loan.owed;
  let month = starts.reduce((latest, one) => (one > latest ? one : latest));
  for (; owed > 0 && recurringDueOn(month, due.day) <= until; month = addMonths(month, 1)) {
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
    .select(['loanId', 'createdAt'])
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
        paidOn: payments
          .filter((row) => row.loanId === loan.id)
          .map((row) => storeDayOf(Number(row.createdAt))),
      },
      storeDayOf(at),
      until,
    ).map((one) => ({ ...one, loanId: loan.id, name: loan.name ?? '' })),
  );
}

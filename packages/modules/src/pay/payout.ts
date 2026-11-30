// Pay's say over the money its records move (money payouts.ts): the money rules ask it, on the
// device and on the server, whether the kasbon, repayment or payout behind the ledger's side is
// there and what it says. So Kas shows a kasbon leaving the drawer, an installment coming back and a
// month's pay going out, and nobody moves money that way without the pay record behind it.
import type { Kysely } from 'kysely';

import { SYSTEM_ACCOUNT } from '../money/constants.js';
import type { MoneyPayoutSource } from '../money/payouts.js';

import { PAY_PERMISSION, SALARY_REPAYMENT, WRITTEN_OFF } from './constants.js';
import type { PayDatabase } from './schema.js';

const asPay = (db: Kysely<never>): Kysely<PayDatabase> => db as unknown as Kysely<PayDatabase>;

/**
 * The ledger account a repayment moves: the drawer or bank it came into, the salaries it was held
 * back from, or the expense it was written off to.
 */
export function repaymentAccountOf(via: string): string {
  if (via === SALARY_REPAYMENT) return SYSTEM_ACCOUNT.salaries;
  if (via === WRITTEN_OFF) return SYSTEM_ACCOUNT.expense;
  return via;
}

export const kasbonGrantedPayout: MoneyPayoutSource = {
  permission: PAY_PERMISSION.advances,
  async find(db, { tenantId, storeId, id }) {
    const row = await asPay(db)
      .selectFrom('payAdvances')
      .select(['amount', 'account', 'createdBy', 'voidedAt'])
      .where('id', '=', id)
      .where('tenantId', '=', tenantId)
      .where('storeId', '=', storeId)
      .executeTakeFirst();
    if (row === undefined) return null;
    return {
      amount: Number(row.amount),
      account: row.account,
      userId: row.createdBy,
      voided: row.voidedAt !== null,
    };
  },
};

export const kasbonSettledPayout: MoneyPayoutSource = {
  permission: PAY_PERMISSION.advances,
  async find(db, { tenantId, storeId, id }) {
    const row = await asPay(db)
      .selectFrom('payRepayments')
      .select(['amount', 'via', 'createdBy', 'voidedAt'])
      .where('id', '=', id)
      .where('tenantId', '=', tenantId)
      .where('storeId', '=', storeId)
      .executeTakeFirst();
    if (row === undefined) return null;
    return {
      amount: Number(row.amount),
      account: repaymentAccountOf(row.via),
      userId: row.createdBy,
      voided: row.voidedAt !== null,
    };
  },
};

export const salaryPaidPayout: MoneyPayoutSource = {
  permission: PAY_PERMISSION.pay,
  async find(db, { tenantId, storeId, id }) {
    const row = await asPay(db)
      .selectFrom('payPayouts')
      .select(['paid', 'account', 'createdBy', 'voidedAt'])
      .where('id', '=', id)
      .where('tenantId', '=', tenantId)
      .where('storeId', '=', storeId)
      .executeTakeFirst();
    if (row === undefined) return null;
    return {
      amount: Number(row.paid),
      account: row.account,
      userId: row.createdBy,
      voided: row.voidedAt !== null,
    };
  },
};

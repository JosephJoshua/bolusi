// Pay's say over the money its records move (money payouts.ts): who may move it, and for a month's
// pay and the installment held back from it, the record the ledger's side must match. A kasbon and
// a repayment are recorded after their money, and pay's rules require it (rules.ts). So Kas shows a
// kasbon leaving the drawer, an installment coming back and a month's pay going out.
import type { Kysely } from 'kysely';

import { MONEY_PERMISSION, SYSTEM_ACCOUNT } from '../money/constants.js';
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
  voidPermission: PAY_PERMISSION.manage,
  // An owner may give it from their own pocket when the drawer is short, or record one the person
  // already owed before the store started on Bolusi, or make one of cash that never reached them.
  otherAccounts: {
    [SYSTEM_ACCOUNT.ownerDraw]: MONEY_PERMISSION.recordAccountMoney,
    [SYSTEM_ACCOUNT.ownerCapital]: MONEY_PERMISSION.recordAccountMoney,
    [SYSTEM_ACCOUNT.openingBalance]: MONEY_PERMISSION.recordAccountMoney,
  },
  async recipient(db, { tenantId, storeId, id }) {
    const row = await asPay(db)
      .selectFrom('payAdvances')
      .select('userId')
      .where('id', '=', id)
      .where('tenantId', '=', tenantId)
      .where('storeId', '=', storeId)
      .executeTakeFirst();
    return row?.userId ?? null;
  },
};

export const kasbonSettledPayout: MoneyPayoutSource = {
  permission: PAY_PERMISSION.advances,
  voidPermission: PAY_PERMISSION.manage,
  // Written off is the owners' (pay's `writeOffAdvance`).
  otherAccounts: { [SYSTEM_ACCOUNT.expense]: PAY_PERMISSION.manage },
  // Held back from pay: recorded with its payout first, which the rule holds it to.
  recordFirst: {
    follows: (account) => account === SYSTEM_ACCOUNT.salaries,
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
  },
};

export const salaryPaidPayout: MoneyPayoutSource = {
  permission: PAY_PERMISSION.pay,
  voidPermission: PAY_PERMISSION.pay,
  // What one person was paid is the owners' (Gaji), not whoever keeps the drawer (owner decision
  // 2026-12-09): Kas names it "Gaji" without the amount to anyone else.
  readsAmount: PAY_PERMISSION.read,
  recordFirst: {
    follows: () => true,
    async find(db, { tenantId, storeId, id }) {
      const payout = await asPay(db)
        .selectFrom('payPayouts')
        .select(['paid', 'account', 'createdBy', 'voidedAt'])
        .where('id', '=', id)
        .where('tenantId', '=', tenantId)
        .where('storeId', '=', storeId)
        .executeTakeFirst();
      // A THR or bonus paid on its own is pay too. One waiting for a month's pay moves nothing.
      const extra =
        payout !== undefined
          ? undefined
          : await asPay(db)
              .selectFrom('payExtras')
              .select(['amount', 'pph21', 'account', 'createdBy', 'voidedAt'])
              .where('id', '=', id)
              .where('tenantId', '=', tenantId)
              .where('storeId', '=', storeId)
              .executeTakeFirst();
      const row =
        payout ??
        (extra === undefined
          ? undefined
          : { ...extra, paid: Number(extra.amount) - Number(extra.pph21 ?? 0) });
      if (row === undefined || row.account === null) return null;
      return {
        amount: Number(row.paid),
        account: row.account,
        userId: row.createdBy,
        voided: row.voidedAt !== null,
      };
    },
  },
};

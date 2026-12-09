// Which book a payout goes to (payouts.ts): a kind kept in the owners' book moves a drawer's money
// in Kas and anything else (a bank account, the owner's own money) in the owners' book, which store
// devices never hold. The paying module's commands read the book here and record the matching op;
// the money rules refuse the other.
import { z } from 'zod';

import type { CommandContext, QueryContext } from '@bolusi/core';

import {
  CASH_ACCOUNT,
  DRAWER_KIND,
  MONEY_ENTRY_ENTITY,
  MONEY_OP,
  MONEY_OWNER_ENTRY_ENTITY,
  MONEY_PERMISSION,
  paymentAccountIdOf,
} from './constants.js';
import type { PayoutBook } from './rules.js';
import type { MoneyDatabase } from './schema.js';

/** Each owner-book kind's ops in either book. */
export const PAYOUT_BOOK_OPS = {
  supplier_paid: {
    shared: {
      record: MONEY_OP.supplierPaid,
      voided: MONEY_OP.supplierPaymentVoided,
      entityType: MONEY_ENTRY_ENTITY,
    },
    owner: {
      record: MONEY_OP.ownerSupplierPaid,
      voided: MONEY_OP.ownerSupplierPaymentVoided,
      entityType: MONEY_OWNER_ENTRY_ENTITY,
    },
  },
  gudang_paid: {
    shared: {
      record: MONEY_OP.gudangPaid,
      voided: MONEY_OP.gudangPaymentVoided,
      entityType: MONEY_ENTRY_ENTITY,
    },
    owner: {
      record: MONEY_OP.ownerGudangPaid,
      voided: MONEY_OP.ownerGudangPaymentVoided,
      entityType: MONEY_OWNER_ENTRY_ENTITY,
    },
  },
  // Money a supplier gave back: never cancelled, so it has no cancel op.
  supplier_refunded: {
    shared: { record: MONEY_OP.supplierRefunded, entityType: MONEY_ENTRY_ENTITY },
    owner: { record: MONEY_OP.ownerSupplierRefunded, entityType: MONEY_OWNER_ENTRY_ENTITY },
  },
} as const;
export type OwnerBookKind = keyof typeof PAYOUT_BOOK_OPS;
type BookOps<K extends OwnerBookKind> =
  (typeof PAYOUT_BOOK_OPS)[K]['shared'] | (typeof PAYOUT_BOOK_OPS)[K]['owner'];

/** Whether `account` is a drawer of this store: the main one, or one an owner added. */
export const payoutBookQuery = {
  name: 'payoutBook',
  permission: MONEY_PERMISSION.read,
  input: z.object({ account: z.string().min(1).max(80) }).strict(),
  handler: async (
    input: { readonly account: string },
    qctx: QueryContext<MoneyDatabase>,
  ): Promise<{ rows: readonly { readonly book: PayoutBook }[]; nextCursor: null }> => {
    const id = paymentAccountIdOf(input.account);
    const drawer =
      input.account === CASH_ACCOUNT ||
      (id !== null &&
        (
          await qctx.db
            .selectFrom('moneyAccounts')
            .select('kind')
            .where('id', '=', id)
            .where('tenantId', '=', qctx.tenantId)
            .executeTakeFirst()
        )?.kind === DRAWER_KIND);
    return { rows: [{ book: drawer ? 'shared' : 'owner' }], nextCursor: null };
  },
} as const;

/** The ops a payout of `kind` through `account` is recorded and cancelled with. */
export async function payoutBookOps<K extends OwnerBookKind>(
  ctx: CommandContext,
  kind: K,
  account: string,
): Promise<BookOps<K>> {
  const { book } = (await ctx.query(payoutBookQuery, { account })).rows[0]!;
  return PAYOUT_BOOK_OPS[kind][book] as BookOps<K>;
}

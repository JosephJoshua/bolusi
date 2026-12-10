// A discount beyond the seller (approvals/kinds.ts): the counter asks with the cart in hand, an
// owner or a Manajer within their limit approves, and the sale rung up under that cart's id may take
// up to the approved amount off (rules.ts, `requireDiscountAllowed`). A permit: approving records
// nothing, since the sale is not rung up yet.
import type { Kysely } from 'kysely';
import { z } from 'zod';

import { zUuidV7 } from '@bolusi/schemas';

import { approvalKind, type ApprovalKinds, type ApprovalScope } from '../approvals/kinds.js';
import { MONEY_PERMISSION } from '../money/constants.js';
import { cancelSaleHandler, cancelSaleInput } from './commands.js';
import {
  MAX_SELL_PRICE,
  SALES_APPROVAL_KIND,
  SALES_PERMISSION,
  SALES_SALE_ENTITY,
} from './constants.js';
import type { SalesDatabase } from './schema.js';

export const saleDiscountRequestInput = z
  .object({
    /** The cart's id, which its sale takes when it is rung up. */
    saleId: zUuidV7,
    /** What the cart comes to at its prices, for the approver to weigh the discount against. */
    total: z
      .number()
      .int()
      .min(1)
      .max(MAX_SELL_PRICE * 100),
    discount: z.number().int().min(1).max(MAX_SELL_PRICE),
  })
  .strict()
  .refine((input) => input.discount < input.total, {
    message: 'the discount is the whole sale',
    path: ['discount'],
  });
export type SaleDiscountRequestInput = z.input<typeof saleDiscountRequestInput>;

/** Whether the sale asked about is rung up already: then there is nothing left to approve. */
async function saleRecorded(db: Kysely<never>, scope: ApprovalScope, saleId: string) {
  const row = await (db as unknown as Kysely<SalesDatabase>)
    .selectFrom('salesSales')
    .select('id')
    .where('id', '=', saleId)
    .where('tenantId', '=', scope.tenantId)
    .where('storeId', '=', scope.storeId)
    .executeTakeFirst();
  return row !== undefined;
}

export const salesApprovalKinds: ApprovalKinds = {
  [SALES_APPROVAL_KIND.discount]: approvalKind({
    id: SALES_APPROVAL_KIND.discount,
    input: saleDiscountRequestInput,
    commandPermission: SALES_PERMISSION.sell,
    // An owner or a Manajer within their price drop limit decides; whoever sells asks.
    permission: SALES_PERMISSION.discount,
    askPermission: SALES_PERMISSION.sell,
    fits: () => true,
    target: (input) => ({ entityType: SALES_SALE_ENTITY, entityId: input.saleId }),
    amount: async (db, scope, input) =>
      (await saleRecorded(db, scope, input.saleId)) ? null : input.discount,
    basis: async (db, scope, input) =>
      (await saleRecorded(db, scope, input.saleId)) ? null : `${input.saleId}|open`,
  }),
  /**
   * "Batalkan penjualan" asked by the counter: approving cancels the sale, as the approver, an owner
   * or a Manajer within their refund limit. Worth the sale's total.
   */
  [SALES_APPROVAL_KIND.cancel]: approvalKind({
    id: SALES_APPROVAL_KIND.cancel,
    input: cancelSaleInput,
    handler: cancelSaleHandler,
    commandPermission: MONEY_PERMISSION.refund,
    permission: MONEY_PERMISSION.refund,
    askPermission: SALES_PERMISSION.sell,
    fits: () => true,
    target: (input) => ({ entityType: SALES_SALE_ENTITY, entityId: input.saleId }),
    amount: async (db, scope, input) => (await standingSale(db, scope, input.saleId))?.total ?? null,
    basis: async (db, scope, input) =>
      (await standingSale(db, scope, input.saleId)) === null ? null : `${input.saleId}|standing`,
  }),
};

/** A sale of this store not cancelled yet, with its total; null once cancelled or unknown. */
async function standingSale(db: Kysely<never>, scope: ApprovalScope, saleId: string) {
  const row = await (db as unknown as Kysely<SalesDatabase>)
    .selectFrom('salesSales')
    .select(['total', 'cancelledAt'])
    .where('id', '=', saleId)
    .where('tenantId', '=', scope.tenantId)
    .where('storeId', '=', scope.storeId)
    .executeTakeFirst();
  return row === undefined || row.cancelledAt !== null ? null : { total: Number(row.total) };
}

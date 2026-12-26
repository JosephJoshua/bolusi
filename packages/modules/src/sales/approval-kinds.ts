// A discount beyond the seller (approvals/kinds.ts): the counter asks with the cart in hand, an
// owner or a Manajer within their limit approves, and the sale rung up under that cart's id may take
// up to the approved amount off (rules.ts, `requireDiscountAllowed`). A permit: approving records
// nothing, since the sale is not rung up yet.
import type { Kysely } from 'kysely';
import { z } from 'zod';

import { zUuidV7 } from '@bolusi/schemas';

import {
  approvalKind,
  type ApprovalKinds,
  type ApprovalScope,
  type ApprovalSubject,
  type DecisionOp,
} from '../approvals/kinds.js';
import { INVENTORY_OP } from '../inventory/constants.js';
import { MONEY_OP, MONEY_PERMISSION } from '../money/constants.js';
import { documentBalance, takenOffDocument } from '../money/rules.js';
import {
  cancelSaleHandler,
  cancelSaleInput,
  returnSaleHandler,
  returnSaleInput,
} from './commands.js';
import {
  MAX_SELL_PRICE,
  SALES_APPROVAL_KIND,
  SALE_SINK_KIND,
  SALES_DOCUMENT_KIND,
  SALES_OP,
  SALES_PERMISSION,
  SALES_SALE_ENTITY,
} from './constants.js';
import { cashRoundingAt } from './cash-rounding.js';
import { salePaketsWithItems } from './paket.js';
import { returnAmount, saleSubjectOf, standingPieces } from './returns.js';
import { salesMoneyDocument } from './money-document.js';
import { returnedFrom } from './rules.js';
import { saleSwaps, stillBilled } from './sale-ledger.js';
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

/** The sale's own money document, for counting what a step takes off it with what came off before. */
const moneySources = { [SALES_DOCUMENT_KIND]: salesMoneyDocument };

/**
 * What taking `amount` off a sale counts against a refund limit, as money's charge reduction counts
 * it: with everything already taken off the sale and given back on it, so a big refund cannot be
 * cut into returns each within the limit.
 */
function takenOffSale(db: Kysely<never>, scope: ApprovalScope, saleId: string, amount: number) {
  return takenOffDocument(
    db as never,
    moneySources,
    { ...scope, at: Number.MAX_SAFE_INTEGER },
    { kind: SALES_DOCUMENT_KIND, id: saleId },
    { reduced: amount },
  );
}

/** A cancel's or return's worth off the charge; one worth nothing records none. */
function takenOffCharge(saleId: string, reason: string, amount: number): readonly DecisionOp[] {
  return amount === 0
    ? []
    : [
        {
          type: MONEY_OP.chargeReduced,
          payload: { document: { kind: SALES_DOCUMENT_KIND, id: saleId }, amount, reason },
        },
      ];
}

/** Its pieces back; the decision's own unit holds them to exactly the pieces it names. */
function broughtBack(saleId: string): readonly DecisionOp[] {
  return [
    {
      type: INVENTORY_OP.itemSaleReversed,
      payload: { sink: { kind: SALE_SINK_KIND, id: saleId } },
    },
    { type: SALES_OP.serviceTakenBack, entityId: saleId },
  ];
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
   * or a Manajer within their refund limit. Worth what it still gives back.
   */
  [SALES_APPROVAL_KIND.cancel]: approvalKind({
    id: SALES_APPROVAL_KIND.cancel,
    input: cancelSaleInput,
    handler: cancelSaleHandler,
    records: (_db, _scope, input, request) => ({
      decision: [
        {
          type: SALES_OP.saleCancelled,
          entityId: input.saleId,
          payload: { reason: input.reason },
        },
        ...takenOffCharge(input.saleId, input.reason, request.amount),
      ],
      repeated: broughtBack(input.saleId),
    }),
    commandPermission: MONEY_PERMISSION.refund,
    permission: MONEY_PERMISSION.refund,
    askPermission: SALES_PERMISSION.sell,
    fits: () => true,
    target: (input) => ({ entityType: SALES_SALE_ENTITY, entityId: input.saleId }),
    // What the cancel still takes off, as its rule holds the canceller's limit to.
    amount: async (db, scope, input) => {
      const sale = await standingSale(db, scope, input.saleId);
      if (sale === null) return null;
      return stillBilled(db, scope.storeId, input.saleId);
    },
    counted: async (db, scope, input) => {
      const sale = await standingSale(db, scope, input.saleId);
      if (sale === null) return 0;
      const left = await stillBilled(db, scope.storeId, input.saleId);
      return takenOffSale(db, scope, input.saleId, left);
    },
    // A return since the ask changes what the cancel gives back.
    basis: async (db, scope, input) => {
      if ((await standingSale(db, scope, input.saleId)) === null) return null;
      const sales = db as unknown as Kysely<SalesDatabase>;
      const returned = (await returnedFrom(sales, scope, input.saleId)).amount;
      return `${input.saleId}|standing|${String(returned)}`;
    },
    subject: (db, scope, input) => saleSubject(db, scope, input.saleId, null),
  }),
  /**
   * "Retur barang" asked by the counter: approving takes the pieces back, as the approver, an owner
   * or a Manajer within their refund limit. Worth the pieces' share of the sale.
   */
  [SALES_APPROVAL_KIND.return]: approvalKind({
    id: SALES_APPROVAL_KIND.return,
    input: returnSaleInput,
    handler: returnSaleHandler,
    records: (_db, _scope, input, request) => ({
      decision: [
        {
          type: SALES_OP.saleReturned,
          entityId: request.id,
          payload: {
            saleId: input.saleId,
            reason: input.reason,
            lines: input.lines.map(({ itemId, qty, damaged }) => ({ itemId, qty, damaged })),
            amount: request.amount,
          },
        },
        ...takenOffCharge(input.saleId, input.reason, request.amount),
      ],
      repeated: broughtBack(input.saleId),
    }),
    commandPermission: MONEY_PERMISSION.refund,
    permission: MONEY_PERMISSION.refund,
    askPermission: SALES_PERMISSION.sell,
    fits: () => true,
    target: (input) => ({ entityType: SALES_SALE_ENTITY, entityId: input.saleId }),
    amount: async (db, scope, input) => (await returnable(db, scope, input))?.amount ?? null,
    counted: async (db, scope, input) => {
      const found = await returnable(db, scope, input);
      return found === null ? 0 : takenOffSale(db, scope, input.saleId, found.amount);
    },
    // Another return of the same sale since the ask changes what these pieces are worth.
    basis: async (db, scope, input) => {
      const found = await returnable(db, scope, input);
      return found === null ? null : `${input.saleId}|${String(found.returnedBefore)}`;
    },
    subject: (db, scope, input) => saleSubject(db, scope, input.saleId, input.lines),
  }),
};

/** What asked-for pieces of a standing sale are worth now; null when they cannot come back. */
async function returnable(
  db: Kysely<never>,
  scope: ApprovalScope,
  input: { readonly saleId: string; readonly lines: readonly { itemId: string; qty: number }[] },
) {
  const sales = db as unknown as Kysely<SalesDatabase>;
  const sale = await standingSale(db, scope, input.saleId);
  if (sale === null) return null;
  const lines = (
    await sales
      .selectFrom('salesSaleLines')
      .select(['itemId', 'qty', 'unitPrice'])
      .where('saleId', '=', input.saleId)
      .where('tenantId', '=', scope.tenantId)
      .execute()
  ).map((line) => ({
    itemId: line.itemId,
    qty: Number(line.qty),
    unitPrice: Number(line.unitPrice),
  }));
  const before = await returnedFrom(sales, scope, input.saleId);
  for (const line of input.lines) {
    const sold = lines.find((one) => one.itemId === line.itemId);
    if (sold === undefined || (before.pieces.get(line.itemId) ?? 0) + line.qty > sold.qty) {
      return null;
    }
  }
  return {
    amount: returnAmount(
      {
        total: sale.total,
        left: await stillBilled(db, scope.storeId, input.saleId),
        lines,
        pakets: await salePaketsWithItems(sales, scope.tenantId, input.saleId, sale.soldAt, lines),
        swaps: await saleSwaps(sales, scope.tenantId, input.saleId),
      },
      before.pieces,
      input.lines,
      await cashRoundingAt(sales, scope.tenantId, scope.storeId, Date.now()),
      before.amount,
    ),
    returnedBefore: before.amount,
  };
}

/** A sale of this store not cancelled yet, with its total; null once cancelled or unknown. */
/**
 * The sale a request is about by its number, with the asked-for pieces by name; null for a cancel,
 * which takes back every piece not returned yet.
 */
async function saleSubject(
  db: Kysely<never>,
  scope: ApprovalScope,
  saleId: string,
  asked:
    readonly { readonly itemId: string; readonly qty: number; readonly damaged?: boolean }[] | null,
): Promise<ApprovalSubject | null> {
  const sales = db as unknown as Kysely<SalesDatabase>;
  const sale = await sales
    .selectFrom('salesSales')
    .select(['saleNumber', 'customerId'])
    .where('id', '=', saleId)
    .where('tenantId', '=', scope.tenantId)
    .where('storeId', '=', scope.storeId)
    .executeTakeFirst();
  if (sale === undefined) return null;
  const [lines, before, customer, balance] = await Promise.all([
    sales
      .selectFrom('salesSaleLines')
      .select(['itemId', 'name', 'qty'])
      .where('saleId', '=', saleId)
      .where('tenantId', '=', scope.tenantId)
      .orderBy('position')
      .execute(),
    returnedFrom(sales, scope, saleId),
    sale.customerId === null
      ? Promise.resolve(undefined)
      : sales
          .selectFrom('repairCustomers')
          .select('name')
          .where('id', '=', sale.customerId)
          .where('tenantId', '=', scope.tenantId)
          .executeTakeFirst(),
    // What is still owed on bon: the approver reads how much of the amount only lowers it.
    documentBalance(db as unknown as Parameters<typeof documentBalance>[0], scope.storeId, {
      kind: SALES_DOCUMENT_KIND,
      id: saleId,
    }),
  ]);
  const standing = standingPieces(
    lines.map((line) => ({ ...line, qty: Number(line.qty) })),
    (itemId) => before.pieces.get(itemId) ?? 0,
  );
  return saleSubjectOf(sale.saleNumber, lines, asked ?? standing, {
    customer: customer?.name ?? null,
    owed: Math.max(0, balance),
  });
}

async function standingSale(db: Kysely<never>, scope: ApprovalScope, saleId: string) {
  const row = await (db as unknown as Kysely<SalesDatabase>)
    .selectFrom('salesSales')
    .select(['total', 'soldAt', 'cancelledAt'])
    .where('id', '=', saleId)
    .where('tenantId', '=', scope.tenantId)
    .where('storeId', '=', scope.storeId)
    .executeTakeFirst();
  return row === undefined || row.cancelledAt !== null
    ? null
    : { total: Number(row.total), soldAt: Number(row.soldAt) };
}

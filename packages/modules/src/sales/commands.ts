// The `sales` commands. Whether each op may be recorded is its rule's (rules.ts).
import { z } from 'zod';

import { DomainError, type CommandContext, type CommandHandlerResult } from '@bolusi/core';
import { zUuid } from '@bolusi/schemas';

import { INVENTORY_MOVEMENT_ENTITY, INVENTORY_OP } from '../inventory/constants.js';
import { chargeOp, paymentOp, zPaymentInput } from '../money/commands.js';
import { SYSTEM_ACCOUNT } from '../money/constants.js';
import { zPhone } from '../repair/commands.js';
import { REPAIR_CUSTOMER_ENTITY, REPAIR_OP } from '../repair/constants.js';
import { sameCustomer } from '../repair/contact.js';
import {
  MAX_PAYMENTS,
  MAX_SALE_LINE_NAME,
  MAX_SALE_LINES,
  MAX_SALE_QTY,
  SALE_SINK_KIND,
  SALES_DOCUMENT_KIND,
  SALES_SALE_ENTITY,
  MAX_PRICE_CATEGORIES,
  SALES_CUSTOMER_ENTITY,
  SALES_OP,
  SALES_PRICE_CATEGORIES_ENTITY,
  SALES_PRICES_ENTITY,
  SALES_STORE_PRICES_ENTITY,
} from './constants.js';
import { pricesSetPayload, storePricesSetPayload, zBonLimit, zCategoryName } from './operations.js';
import {
  customerTermsQuery,
  itemPricesQuery,
  nextSaleNumberQuery,
  saleCustomersQuery,
  saleItemsQuery,
} from './queries.js';

export const setPriceCategoriesInput = z
  .object({
    umum: z.object({ name: zCategoryName, bonLimit: zBonLimit }).strict(),
    others: z
      .array(
        z
          .object({
            /** The category being kept; absent for a new one, whose id is minted here. */
            id: zUuid.optional(),
            name: zCategoryName,
            bonLimit: zBonLimit,
          })
          .strict(),
      )
      .max(MAX_PRICE_CATEGORIES - 1),
  })
  .strict();
export type SetPriceCategoriesInput = z.input<typeof setPriceCategoriesInput>;

/** Save the whole category list. A category left out is archived. */
export function setPriceCategoriesHandler(
  input: z.output<typeof setPriceCategoriesInput>,
  ctx: CommandContext,
): CommandHandlerResult<{ categoryIds: readonly string[] }> {
  const others = input.others.map((category) => ({
    id: category.id ?? ctx.newId(),
    name: category.name,
    bonLimit: category.bonLimit,
  }));
  return {
    ops: [
      ctx.op({
        type: SALES_OP.priceCategoriesSet,
        entityType: SALES_PRICE_CATEGORIES_ENTITY,
        entityId: ctx.tenantId,
        payload: { umum: input.umum, others },
      }),
    ],
    result: { categoryIds: others.map((category) => category.id) },
  };
}

function requireStore(ctx: CommandContext, field: string): void {
  if (ctx.storeId !== null) return;
  throw new DomainError(
    'VALIDATION_FAILED',
    { field, issue: 'this device has no store' },
    'a store-less device has no customers or store prices',
  );
}

export const setCustomerCategoryInput = z
  .object({ customerId: zUuid, categoryId: zUuid.nullable() })
  .strict();
export type SetCustomerCategoryInput = z.input<typeof setCustomerCategoryInput>;

/** Put a customer in a category, or back at Umum (null). */
export function setCustomerCategoryHandler(
  input: z.output<typeof setCustomerCategoryInput>,
  ctx: CommandContext,
): CommandHandlerResult<null> {
  requireStore(ctx, 'customerId');
  return {
    ops: [
      ctx.op({
        type: SALES_OP.customerCategorySet,
        entityType: SALES_CUSTOMER_ENTITY,
        entityId: input.customerId,
        payload: { categoryId: input.categoryId },
      }),
    ],
    result: null,
  };
}

export const setCustomerBonLimitInput = z
  .object({ customerId: zUuid, bonLimit: zBonLimit.nullable() })
  .strict();
export type SetCustomerBonLimitInput = z.input<typeof setCustomerBonLimitInput>;

/** Give a customer their own bon limit, or their category's again (null). */
export function setCustomerBonLimitHandler(
  input: z.output<typeof setCustomerBonLimitInput>,
  ctx: CommandContext,
): CommandHandlerResult<null> {
  requireStore(ctx, 'customerId');
  return {
    ops: [
      ctx.op({
        type: SALES_OP.customerBonLimitSet,
        entityType: SALES_CUSTOMER_ENTITY,
        entityId: input.customerId,
        payload: { bonLimit: input.bonLimit },
      }),
    ],
    result: null,
  };
}

export const setPricesInput = z.object({ itemId: zUuid }).extend(pricesSetPayload.shape).strict();
export type SetPricesInput = z.input<typeof setPricesInput>;

/** Set one item's prices on the business's list; a null clears that category's. */
export function setPricesHandler(
  input: z.output<typeof setPricesInput>,
  ctx: CommandContext,
): CommandHandlerResult<null> {
  return {
    ops: [
      ctx.op({
        type: SALES_OP.pricesSet,
        entityType: SALES_PRICES_ENTITY,
        entityId: input.itemId,
        payload: { prices: input.prices },
      }),
    ],
    result: null,
  };
}

export const setStorePricesInput = storePricesSetPayload;
export type SetStorePricesInput = z.input<typeof setStorePricesInput>;

/** Set what this store charges apart from the list; a null follows the list again. */
export function setStorePricesHandler(
  input: z.output<typeof setStorePricesInput>,
  ctx: CommandContext,
): CommandHandlerResult<null> {
  requireStore(ctx, 'prices');
  return {
    ops: [
      ctx.op({
        type: SALES_OP.storePricesSet,
        entityType: SALES_STORE_PRICES_ENTITY,
        entityId: ctx.storeId!,
        payload: { prices: input.prices },
      }),
    ],
    result: null,
  };
}

// ── a sale ─────────────────────────────────────────────────────────────────────────────────────

export const recordSaleInput = z
  .object({
    /** The customer; null for an anonymous sale at Umum. */
    customerId: zUuid.nullable(),
    lines: z
      .array(z.object({ itemId: zUuid, qty: z.number().int().min(1).max(MAX_SALE_QTY) }).strict())
      .min(1)
      .max(MAX_SALE_LINES),
    /** How it is paid: together exactly its total. */
    payments: z.array(zPaymentInput).min(1).max(MAX_PAYMENTS),
  })
  .strict();
export type RecordSaleInput = z.input<typeof recordSaleInput>;

function invalid(field: string, issue: string): DomainError {
  return new DomainError('VALIDATION_FAILED', { field, issue }, issue);
}

/**
 * Ring up a sale: each item at the customer's category price here, its pieces out of stock, the
 * total charged and paid, then the sale settled. Every op is judged again by its rule.
 */
export async function recordSaleHandler(
  input: z.output<typeof recordSaleInput>,
  ctx: CommandContext,
): Promise<CommandHandlerResult<{ saleId: string; saleNumber: string; total: number }>> {
  requireStore(ctx, 'lines');
  // One line per item: the same item picked twice is one line of both.
  const qtyOf = new Map<string, number>();
  for (const line of input.lines) qtyOf.set(line.itemId, (qtyOf.get(line.itemId) ?? 0) + line.qty);
  const itemIds = [...qtyOf.keys()];

  const categoryId =
    input.customerId === null
      ? ctx.tenantId
      : (await ctx.query(customerTermsQuery, { customerIds: [input.customerId] })).rows[0]!
          .categoryId;
  const prices = new Map(
    (await ctx.query(itemPricesQuery, { itemIds })).rows.map((row) => [
      row.itemId,
      row.prices.find((price) => price.categoryId === categoryId)?.price ?? null,
    ]),
  );
  const names = new Map(
    (await ctx.query(saleItemsQuery, { itemIds })).rows.map((row) => [row.id, row.name]),
  );
  const lines = itemIds.map((itemId) => {
    const name = names.get(itemId);
    const unitPrice = prices.get(itemId) ?? null;
    if (name === undefined) throw invalid('lines', `item ${itemId} not found`);
    if (unitPrice === null) throw invalid('lines', `item ${itemId} has no price`);
    const qty = qtyOf.get(itemId)!;
    if (qty > MAX_SALE_QTY) throw invalid('lines', `at most ${String(MAX_SALE_QTY)} a line`);
    return { itemId, name: name.slice(0, MAX_SALE_LINE_NAME), qty, unitPrice };
  });
  const total = lines.reduce((sum, line) => sum + line.qty * line.unitPrice, 0);
  const paid = input.payments.reduce((sum, payment) => sum + payment.amount, 0);
  if (paid !== total) throw invalid('payments', `expected ${String(total)}`);

  const { saleNumber } = (await ctx.query(nextSaleNumberQuery, { deviceId: ctx.deviceId }))
    .rows[0]!;
  const saleId = ctx.newId();
  const sink = { kind: SALE_SINK_KIND, id: saleId, label: saleNumber };
  const document = { kind: SALES_DOCUMENT_KIND, id: saleId, label: saleNumber };
  const saleOp = (type: string, payload: Record<string, unknown>) =>
    ctx.op({ type, entityType: SALES_SALE_ENTITY, entityId: saleId, payload });
  return {
    ops: [
      saleOp(SALES_OP.saleRecorded, {
        saleNumber,
        customerId: input.customerId,
        categoryId,
        lines,
        total,
      }),
      ...lines.map((line) =>
        ctx.op({
          type: INVENTORY_OP.itemSold,
          entityType: INVENTORY_MOVEMENT_ENTITY,
          entityId: ctx.newId(),
          payload: { itemId: line.itemId, qty: line.qty, sink },
        }),
      ),
      chargeOp(ctx, document, total, SYSTEM_ACCOUNT.salesRevenue),
      ...input.payments.map((payment) =>
        paymentOp(ctx, document, {
          account: payment.account,
          amount: payment.amount,
          reference: payment.reference,
          tendered: payment.tendered,
        }),
      ),
      saleOp(SALES_OP.saleSettled, {}),
    ],
    result: { saleId, saleNumber, total },
  };
}

export const addSaleCustomerInput = z
  .object({ name: z.string().trim().min(1).max(200), phone: zPhone.default(null) })
  .strict();
export type AddSaleCustomerInput = z.input<typeof addSaleCustomerInput>;

/**
 * A new customer added at the till, into the list Servisan shares. The same name and number
 * already here is that customer again, never a second one.
 */
export async function addSaleCustomerHandler(
  input: z.output<typeof addSaleCustomerInput>,
  ctx: CommandContext,
): Promise<CommandHandlerResult<{ customerId: string }>> {
  requireStore(ctx, 'name');
  if (input.phone !== null) {
    const found = (await ctx.query(saleCustomersQuery, { text: input.phone, limit: 20 })).rows.find(
      (row) => sameCustomer(row, input),
    );
    if (found !== undefined) return { ops: [], result: { customerId: found.id } };
  }
  const customerId = ctx.newId();
  return {
    ops: [
      ctx.op({
        type: REPAIR_OP.customerRegistered,
        entityType: REPAIR_CUSTOMER_ENTITY,
        entityId: customerId,
        payload: { name: input.name, phone: input.phone },
      }),
    ],
    result: { customerId },
  };
}

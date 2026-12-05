// The `sales` commands. Whether each op may be recorded is its rule's (rules.ts).
import { z } from 'zod';

import { DomainError, type CommandContext, type CommandHandlerResult } from '@bolusi/core';
import { zUuid } from '@bolusi/schemas';

import {
  MAX_PRICE_CATEGORIES,
  SALES_CUSTOMER_ENTITY,
  SALES_OP,
  SALES_PRICE_CATEGORIES_ENTITY,
  SALES_PRICES_ENTITY,
  SALES_STORE_PRICES_ENTITY,
} from './constants.js';
import { pricesSetPayload, storePricesSetPayload, zBonLimit, zCategoryName } from './operations.js';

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

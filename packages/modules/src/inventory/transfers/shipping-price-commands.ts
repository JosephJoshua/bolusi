// Setting harga kirim at a Gudang (shipping-price.ts): the markup on a category, and an owner's price
// for one part on one Kiriman. The rules check the category and the Kiriman.
import { z } from 'zod';

import { DomainError, type CommandContext, type CommandHandlerResult } from '@bolusi/core';

import {
  INVENTORY_MARKUP_ENTITY,
  INVENTORY_OP,
  INVENTORY_TRANSFER_PRICE_ENTITY,
  MAX_MARKUP_PERCENT,
  MAX_UNIT_COST,
} from '../constants.js';

function requireStore(ctx: CommandContext, field: string): void {
  if (ctx.storeId === null) {
    throw new DomainError('VALIDATION_FAILED', { field, issue: 'this device has no store' });
  }
}

export const setMarkupInput = z
  .object({
    categoryId: z.string().min(1),
    percent: z.number().int().min(0).max(MAX_MARKUP_PERCENT).nullable(),
  })
  .strict();
export type SetMarkupInput = z.input<typeof setMarkupInput>;

/** This Gudang's markup on a category, whole percent; null takes it off (harga kirim = average). */
export function setMarkupHandler(
  input: z.output<typeof setMarkupInput>,
  ctx: CommandContext,
): Promise<CommandHandlerResult<{ categoryId: string; percent: number | null }>> {
  requireStore(ctx, 'categoryId');
  return Promise.resolve({
    ops: [
      ctx.op({
        type: INVENTORY_OP.markupSet,
        entityType: INVENTORY_MARKUP_ENTITY,
        entityId: input.categoryId,
        payload: { percent: input.percent },
      }),
    ],
    result: { categoryId: input.categoryId, percent: input.percent },
  });
}

export const priceTransferLineInput = z
  .object({
    transferId: z.string().min(1),
    itemId: z.string().min(1),
    unitPrice: z.number().int().min(0).max(MAX_UNIT_COST).nullable(),
  })
  .strict();
export type PriceTransferLineInput = z.input<typeof priceTransferLineInput>;

/** An owner's harga kirim for one part on a Kiriman not yet arrived; null goes back to the markup's. */
export function priceTransferLineHandler(
  input: z.output<typeof priceTransferLineInput>,
  ctx: CommandContext,
): Promise<CommandHandlerResult<{ transferId: string; itemId: string }>> {
  requireStore(ctx, 'transferId');
  return Promise.resolve({
    ops: [
      ctx.op({
        type: INVENTORY_OP.transferPriced,
        entityType: INVENTORY_TRANSFER_PRICE_ENTITY,
        entityId: input.transferId,
        payload: { itemId: input.itemId, unitPrice: input.unitPrice },
      }),
    ],
    result: { transferId: input.transferId, itemId: input.itemId },
  });
}

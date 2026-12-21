// Changing the owner's reorder settings in this store (reorder-settings.ts): a source's arrival days,
// the store's "Pesan tiap", and where a part is restocked from. Each null goes back to what Bolusi
// works out. The rules check the part and the store.
import { z } from 'zod';

import { DomainError, type CommandContext, type CommandHandlerResult } from '@bolusi/core';

import {
  INVENTORY_ARRIVAL_DAYS_ENTITY,
  INVENTORY_OP,
  INVENTORY_ORDER_EVERY_ENTITY,
  INVENTORY_REORDER_SOURCE_ENTITY,
} from './constants.js';
import { MAX_ARRIVAL_DAYS, MAX_ORDER_EVERY_DAYS } from './reorder.js';
import { REORDER_SOURCE_KINDS } from './reorder-supplies.js';

function storeOf(ctx: CommandContext, field: string): string {
  if (ctx.storeId === null) {
    throw new DomainError('VALIDATION_FAILED', { field, issue: 'this device has no store' });
  }
  return ctx.storeId;
}

const zSource = z.object({ kind: z.enum(REORDER_SOURCE_KINDS), id: z.string().min(1) }).strict();

export const setArrivalDaysInput = z
  .object({
    source: zSource,
    days: z.number().int().min(1).max(MAX_ARRIVAL_DAYS).nullable(),
  })
  .strict();
export type SetArrivalDaysInput = z.input<typeof setArrivalDaysInput>;

/** How many days a supply from `source` takes to reach this store; null learns it again. */
export function setArrivalDaysHandler(
  input: z.output<typeof setArrivalDaysInput>,
  ctx: CommandContext,
): Promise<CommandHandlerResult<{ days: number | null }>> {
  storeOf(ctx, 'source');
  return Promise.resolve({
    ops: [
      ctx.op({
        type: INVENTORY_OP.arrivalDaysSet,
        entityType: INVENTORY_ARRIVAL_DAYS_ENTITY,
        entityId: input.source.id,
        payload: { sourceKind: input.source.kind, days: input.days },
      }),
    ],
    result: { days: input.days },
  });
}

export const setOrderEveryInput = z
  .object({ days: z.number().int().min(1).max(MAX_ORDER_EVERY_DAYS).nullable() })
  .strict();
export type SetOrderEveryInput = z.input<typeof setOrderEveryInput>;

/** This store's "Pesan tiap"; null goes back to the default. */
export function setOrderEveryHandler(
  input: z.output<typeof setOrderEveryInput>,
  ctx: CommandContext,
): Promise<CommandHandlerResult<{ days: number | null }>> {
  const storeId = storeOf(ctx, 'days');
  return Promise.resolve({
    ops: [
      ctx.op({
        type: INVENTORY_OP.orderEverySet,
        entityType: INVENTORY_ORDER_EVERY_ENTITY,
        entityId: storeId,
        payload: { days: input.days },
      }),
    ],
    result: { days: input.days },
  });
}

export const setReorderSourceInput = z
  .object({ itemId: z.string().min(1), source: zSource.nullable() })
  .strict();
export type SetReorderSourceInput = z.input<typeof setReorderSourceInput>;

/** Where this store restocks a part from; null goes back to where it last came from. */
export function setReorderSourceHandler(
  input: z.output<typeof setReorderSourceInput>,
  ctx: CommandContext,
): Promise<CommandHandlerResult<{ itemId: string }>> {
  storeOf(ctx, 'itemId');
  return Promise.resolve({
    ops: [
      ctx.op({
        type: INVENTORY_OP.reorderSourceSet,
        entityType: INVENTORY_REORDER_SOURCE_ENTITY,
        entityId: input.itemId,
        payload: { source: input.source },
      }),
    ],
    result: { itemId: input.itemId },
  });
}

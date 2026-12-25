// "Jam buka toko": the store's week, and the dates it is closed. Whether each may be recorded is its
// rule's (rules.ts).
import { z } from 'zod';

import { DomainError, type CommandContext, type CommandHandlerResult } from '@bolusi/core';
import type { StoreWeek } from '@bolusi/schemas';

import { REPAIR_OP, REPAIR_STORE_CLOSURE_ENTITY, REPAIR_STORE_HOURS_ENTITY } from './constants.js';
import { storeClosureAddedPayload, storeHoursChangedPayload } from './operations.js';
import { closedAlready, currentHours } from './store-hours.js';
import { storeHoursQuery } from './store-hours.queries.js';

export const setStoreHoursInput = storeHoursChangedPayload;

export async function setStoreHoursHandler(
  { week }: z.output<typeof setStoreHoursInput>,
  ctx: CommandContext,
): Promise<CommandHandlerResult<{ week: StoreWeek }>> {
  const storeId = ctx.storeId;
  if (storeId === null) {
    throw new DomainError(
      'VALIDATION_FAILED',
      { field: 'week', issue: 'this device has no store' },
      'a store-less device cannot set opening hours',
    );
  }
  const saved = currentHours((await ctx.query(storeHoursQuery, {})).rows[0]!).week;
  const same = week.every(
    (day, index) => day?.open === saved[index]?.open && day?.close === saved[index]?.close,
  );
  if (same) {
    throw new DomainError(
      'VALIDATION_FAILED',
      { field: 'week', issue: 'nothing changed' },
      'the store already keeps these hours',
    );
  }
  return {
    ops: [
      ctx.op({
        type: REPAIR_OP.storeHoursChanged,
        entityType: REPAIR_STORE_HOURS_ENTITY,
        entityId: storeId,
        payload: { week },
      }),
    ],
    result: { week },
  };
}

export const addStoreClosureInput = storeClosureAddedPayload;

export async function addStoreClosureHandler(
  input: z.output<typeof addStoreClosureInput>,
  ctx: CommandContext,
): Promise<CommandHandlerResult<{ closureId: string }>> {
  const { closures } = (await ctx.query(storeHoursQuery, {})).rows[0]!;
  if (closedAlready(closures, input) !== undefined) {
    throw new DomainError(
      'VALIDATION_FAILED',
      { field: 'fromDay', issue: 'closed already' },
      'the store is already closed on a day of these',
    );
  }
  const closureId = ctx.newId();
  return {
    ops: [
      ctx.op({
        type: REPAIR_OP.storeClosureAdded,
        entityType: REPAIR_STORE_CLOSURE_ENTITY,
        entityId: closureId,
        payload: input,
      }),
    ],
    result: { closureId },
  };
}

export const cancelStoreClosureInput = z.object({ closureId: z.string().min(1) }).strict();

export function cancelStoreClosureHandler(
  { closureId }: z.output<typeof cancelStoreClosureInput>,
  ctx: CommandContext,
): Promise<CommandHandlerResult<{ closureId: string }>> {
  return Promise.resolve({
    ops: [
      ctx.op({
        type: REPAIR_OP.storeClosureCancelled,
        entityType: REPAIR_STORE_CLOSURE_ENTITY,
        entityId: closureId,
        payload: {},
      }),
    ],
    result: { closureId },
  });
}

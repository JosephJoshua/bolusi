// - `storeHours`: every week of opening hours the store set and the dates it is closed.
import { z } from 'zod';

import type { QueryContext, QueryPage, ReadonlyProjectionDb } from '@bolusi/core';
import { zStoreWeek } from '@bolusi/schemas';

import { REPAIR_PERMISSION } from './constants.js';
import type { RepairDatabase } from './schema.js';
import type { StoreHoursRecord } from './store-hours.js';

/** What a store recorded of its hours, closures in the order they come. */
export async function readStoreHours(
  db: ReadonlyProjectionDb<RepairDatabase>,
  scope: { readonly tenantId: string; readonly storeId: string },
): Promise<StoreHoursRecord> {
  const weeks = await db
    .selectFrom('repairStoreHours')
    .select(['weekJson', 'setAt'])
    .where('tenantId', '=', scope.tenantId)
    .where('storeId', '=', scope.storeId)
    .orderBy('setAt')
    .orderBy('id')
    .execute();
  const closures = await db
    .selectFrom('repairStoreClosures')
    .select(['id', 'fromDay', 'toDay', 'note'])
    .where('tenantId', '=', scope.tenantId)
    .where('storeId', '=', scope.storeId)
    .where('voidedAt', 'is', null)
    .orderBy('fromDay')
    .orderBy('id')
    .execute();
  return {
    weeks: weeks.map((row) => ({
      from: Number(row.setAt),
      week: zStoreWeek.parse(JSON.parse(row.weekJson)),
    })),
    closures,
  };
}

export const storeHoursQuery = {
  name: 'storeHours',
  permission: REPAIR_PERMISSION.read,
  input: z.object({}).strict(),
  handler: async (
    _input: object,
    qctx: QueryContext<RepairDatabase>,
  ): Promise<QueryPage<StoreHoursRecord>> => ({
    rows: [await readStoreHours(qctx.db, { tenantId: qctx.tenantId, storeId: qctx.storeId ?? '' })],
    nextCursor: null,
  }),
} as const;

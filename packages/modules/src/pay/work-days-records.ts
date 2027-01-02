// What working days are read from: everyone's week set at the store and its opening hours.
import type { QueryContext, ReadonlyProjectionDb } from '@bolusi/core';

import type { RepairDatabase } from '../repair/schema.js';
import { readStoreHours } from '../repair/store-hours.queries.js';
import type { PayDatabase } from './schema.js';
import { zDayWork, zWorkWeek, type ScheduleSet } from './schedule.js';
import type { WorkRules } from './work-days.js';

type Qctx = QueryContext<PayDatabase>;

/** Every week and single day set for the store's people, oldest first. */
export async function schedulesOf(qctx: Qctx): Promise<ScheduleSet[]> {
  const weeks = await qctx.db
    .selectFrom('paySchedules')
    .select(['userId', 'weekJson', 'setAt'])
    .where('tenantId', '=', qctx.tenantId)
    .where('storeId', '=', qctx.storeId ?? '')
    .orderBy('setAt')
    .orderBy('id')
    .execute();
  const days = await qctx.db
    .selectFrom('payWorkDays')
    .select(['userId', 'day', 'workJson', 'setAt'])
    .where('tenantId', '=', qctx.tenantId)
    .where('storeId', '=', qctx.storeId ?? '')
    .orderBy('setAt')
    .orderBy('id')
    .execute();
  return [
    ...weeks.map((row) => ({
      userId: row.userId,
      from: Number(row.setAt),
      week: zWorkWeek.parse(JSON.parse(row.weekJson)),
    })),
    ...days.map((row) => ({
      userId: row.userId,
      from: Number(row.setAt),
      day: row.day,
      work: zDayWork.parse(JSON.parse(row.workJson)),
    })),
  ];
}

export async function workRulesOf(qctx: Qctx): Promise<WorkRules> {
  return {
    schedules: await schedulesOf(qctx),
    hours: await readStoreHours(qctx.db as unknown as ReadonlyProjectionDb<RepairDatabase>, {
      tenantId: qctx.tenantId,
      storeId: qctx.storeId ?? '',
    }),
  };
}

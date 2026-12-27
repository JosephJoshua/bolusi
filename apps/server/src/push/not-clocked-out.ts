// Whoever came in yesterday and never clocked out is asked for the time the morning after, once:
// Absen takes it for that day, and pay and Absensi read it right. Not those who set the attendance
// rules, who are never asked, nor anyone who sent the time already.
import type { TenantDb } from '@bolusi/db-server';
import {
  closesShift,
  leftOpenYesterday,
  PAY_APPROVAL_KIND,
  PAY_PERMISSION,
} from '@bolusi/modules/pay';

import { hasPermission } from '../auth/permissions.js';

export interface NotClockedOut {
  readonly storeId: string;
  readonly userIds: readonly string[];
}

export async function notClockedOut(
  db: TenantDb,
  {
    tenantId,
    storeIds,
    now,
  }: { readonly tenantId: string; readonly storeIds: readonly string[]; readonly now: number },
): Promise<readonly NotClockedOut[]> {
  const out: NotClockedOut[] = [];
  for (const storeId of storeIds) {
    const open = await leftOpenYesterday({ db: db as never, tenantId, storeId }, now);
    if (open.length === 0) continue;
    const asked = await db
      .selectFrom('approvalRequests')
      .select(['requestedBy', 'inputJson'])
      .where('storeId', '=', storeId)
      .where('kind', '=', PAY_APPROVAL_KIND.clockCorrection)
      .where('status', '=', 'waiting')
      .execute();
    const userIds: string[] = [];
    for (const { userId, inAt } of open) {
      const sent = asked.some((ask) => {
        if (ask.requestedBy !== userId) return false;
        const { kind, at } = JSON.parse(ask.inputJson) as { kind?: unknown; at?: unknown };
        return kind === 'out' && closesShift(inAt, Number(at));
      });
      const permissionId = PAY_PERMISSION.manage;
      if (sent || (await hasPermission(db, { userId, tenantId, storeId, permissionId }))) continue;
      userIds.push(userId);
    }
    if (userIds.length > 0) out.push({ storeId, userIds });
  }
  return out;
}

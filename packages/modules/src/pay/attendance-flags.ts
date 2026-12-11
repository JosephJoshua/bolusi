// Clocks made far from the store ("Absen jauh dari toko", server sync/pay-conflicts.ts): the owner
// looks at each one's photo and distance and marks it checked. Shared by Perlu dicek on the phone and
// the PC.
import {
  CONFLICTS_PAGE_MAX,
  PLATFORM_PERMISSION,
  mayCheckConflict,
  type ModulePort,
  type platformModule,
} from '@bolusi/core';

import type { ClockRow } from './attendance-queries.js';
import { PAY_CONFLICT_KEY, PAY_PERMISSION } from './constants.js';
import type { PayModule } from './manifest.js';

export interface FarClock {
  readonly conflictId: string;
  readonly clock: ClockRow;
}

/**
 * The clocks flagged far from the store and still to be checked, but for one this person made,
 * which someone else checks. Null for someone who cannot check them: their Perlu dicek leaves the
 * section out.
 */
export async function readFarClocks(
  pay: ModulePort<PayModule> | undefined,
  conflicts: ModulePort<typeof platformModule> | undefined,
): Promise<readonly FarClock[] | null> {
  if (
    pay === undefined ||
    conflicts === undefined ||
    !conflicts.hasPermission(PLATFORM_PERMISSION.conflictAcknowledge) ||
    !pay.hasPermission(PAY_PERMISSION.attendance)
  ) {
    return null;
  }
  const flagged = (
    await conflicts.query('listConflicts', {
      conflictKey: PAY_CONFLICT_KEY.clockFar,
      status: 'surfaced',
      limit: CONFLICTS_PAGE_MAX,
    })
  ).rows.filter((row) => mayCheckConflict(row, conflicts));
  if (flagged.length === 0) return [];
  const byClock = new Map(flagged.map((row) => [row.entityId, row.id]));
  const read = (await pay.query('clocksById', { ids: [...byClock.keys()] })).rows[0];
  return (read?.clocks ?? []).flatMap((clock) => {
    const conflictId = byClock.get(clock.id);
    return conflictId === undefined ? [] : [{ conflictId, clock }];
  });
}

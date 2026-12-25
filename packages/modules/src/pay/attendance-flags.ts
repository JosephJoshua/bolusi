// Clocks the server flagged (sync/pay-conflicts.ts): made far from the store, or stamped long before
// they reached the server. The owner looks at each one's photo, distance and times and marks it
// checked. Shared by Perlu dicek on the phone and the PC.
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
  /** The conflicts it was flagged with: one, or both when far and late; checked off together. */
  readonly conflictIds: readonly string[];
  readonly clock: ClockRow;
  /**
   * Why it was flagged: made far from the store, or stamped long before it reached the server,
   * which is said first when it is both.
   */
  readonly why: 'far' | 'timeOff';
  /** When the server flagged it, which is when it reached the server. */
  readonly detectedAt: number;
  /** For one stamped long before it arrived: when its device had last synced before; else null. */
  readonly syncedAt: number | null;
}

/**
 * The clocks flagged (far from the store, or stamped long before they arrived) still to be checked, but for one this person made,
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
    await Promise.all(
      [PAY_CONFLICT_KEY.clockFar, PAY_CONFLICT_KEY.clockTimeOff].map(
        async (conflictKey) =>
          (
            await conflicts.query('listConflicts', {
              conflictKey,
              status: 'surfaced',
              limit: CONFLICTS_PAGE_MAX,
            })
          ).rows,
      ),
    )
  )
    .flat()
    .filter((row) => mayCheckConflict(row, conflicts));
  if (flagged.length === 0) return [];
  const byClock = new Map<string, typeof flagged>();
  for (const row of flagged) byClock.set(row.entityId, [...(byClock.get(row.entityId) ?? []), row]);
  const read = (await pay.query('clocksById', { ids: [...byClock.keys()] })).rows[0];
  return (read?.clocks ?? []).flatMap((clock) => {
    const rows = byClock.get(clock.id) ?? [];
    // How far is on the clock itself, so its time is what is left to say when it is both.
    const row = rows.find((one) => one.conflictKey === PAY_CONFLICT_KEY.clockTimeOff) ?? rows[0];
    return row === undefined
      ? []
      : [
          {
            conflictIds: rows.map((one) => one.id),
            clock,
            why: row.conflictKey === PAY_CONFLICT_KEY.clockTimeOff ? 'timeOff' : 'far',
            detectedAt: row.detectedAt,
            syncedAt: row.deviceSyncedAt,
          },
        ];
  });
}

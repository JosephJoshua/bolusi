// A person's clocks around a moment, their own and those added for them: what an added clock has to
// fit (rules.ts) and what its approver sees (approval-kinds.ts). Read the same on the device and the
// server.
import type { Kysely } from 'kysely';

import { storeDayBounds } from '@bolusi/schemas';

import type { PayDatabase } from './schema.js';
import { shiftRange, type ShiftClock } from './shifts.js';

type ClockDb = Pick<Kysely<PayDatabase>, 'selectFrom'>;

/** Every clock standing for someone that the working day of `at` is told by, oldest first. */
export async function clocksAround(
  db: ClockDb,
  scope: { readonly tenantId: string; readonly storeId: string },
  userId: string,
  at: number,
): Promise<readonly ShiftClock[]> {
  const day = storeDayBounds(at);
  const { from, to } = shiftRange({ from: day.start, to: day.end });
  const made = await db
    .selectFrom('payAttendance')
    .select(['kind', 'at'])
    .where('tenantId', '=', scope.tenantId)
    .where('storeId', '=', scope.storeId)
    .where('userId', '=', userId)
    .where('at', '>=', from)
    .where('at', '<', to)
    .execute();
  const added = await db
    .selectFrom('payClockCorrections')
    .select(['kind', 'at'])
    .where('tenantId', '=', scope.tenantId)
    .where('storeId', '=', scope.storeId)
    .where('userId', '=', userId)
    .where('voidedAt', 'is', null)
    .where('at', '>=', from)
    .where('at', '<', to)
    .execute();
  return [...made, ...added]
    .map((clock): ShiftClock => ({
      kind: clock.kind === 'out' ? 'out' : 'in',
      at: Number(clock.at),
    }))
    .sort((a, b) => a.at - b.at);
}

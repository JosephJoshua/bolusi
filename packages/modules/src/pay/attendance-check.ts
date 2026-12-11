// The server's check on a clock (sync/pay-conflicts.ts): made far from the store's spot, by the
// place the device signed onto the op. Never refused; an owner looks at it in Perlu dicek. A clock
// with no fix, or at a store with no spot set, is not judged.
import type { Kysely } from 'kysely';

import type { SignedOperation } from '@bolusi/schemas';

import { clockDistance, clockPlaceOf } from './attendance.js';
import { PAY_OP } from './constants.js';
import type { PayDatabase } from './schema.js';

export async function clockFar(db: Kysely<PayDatabase>, op: SignedOperation): Promise<boolean> {
  if (op.type !== PAY_OP.clocked) return false;
  const place = clockPlaceOf(op.location);
  if (place === null) return false;
  const setting = await db
    .selectFrom('payStoreAttendance')
    .select(['latE6', 'lngE6'])
    .where('tenantId', '=', op.tenantId)
    .where('storeId', '=', op.storeId ?? '')
    .orderBy('setAt', 'desc')
    .orderBy('id', 'desc')
    .executeTakeFirst();
  if (setting === undefined || setting.latE6 === null || setting.lngE6 === null) return false;
  const spot = { latE6: Number(setting.latE6), lngE6: Number(setting.lngE6) };
  return clockDistance(place, spot)?.far === true;
}

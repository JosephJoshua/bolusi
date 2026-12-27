// Tutup kas (2026-12-27): which of the store's other devices took money lately and has not been heard
// from for a while, so sales it made without internet may be missing from what the drawer should
// hold. Names only, for whoever counts the drawer; it warns and never stops a count.
import type { TenantDb } from '@bolusi/db-server';
import type { LateDevicesRes } from '@bolusi/schemas';

/** A device that took no money for this long is not one the drawer waits for. */
const TAKES_MONEY_MS = 7 * 86_400_000;
/** Shorter than this, a phone only lies in someone's pocket. */
const SILENT_MS = 60 * 60_000;

export async function lateDevices(
  db: TenantDb,
  asking: { readonly deviceId: string; readonly storeId: string },
  now: number,
): Promise<LateDevicesRes> {
  const devices = await db
    .selectFrom('devices as d')
    .select(['d.name', 'd.lastSeenAt', 'd.lastSyncAt'])
    .where('d.storeId', '=', asking.storeId)
    .where('d.status', '=', 'active')
    .where('d.id', '!=', asking.deviceId)
    .where(({ exists, selectFrom }) =>
      exists(
        selectFrom('moneyEntries as e')
          .innerJoin('operations as o', 'o.entityId', 'e.id')
          .select('e.id')
          .whereRef('o.deviceId', '=', 'd.id')
          .where('e.storeId', '=', asking.storeId)
          .where('e.createdAt', '>=', String(now - TAKES_MONEY_MS))
          // Money through a drawer: a payment in cash, or a record that names one.
          .where((eb) => eb.or([eb('e.account', '=', 'cash'), eb('e.drawer', 'is not', null)])),
      ),
    )
    .orderBy('d.name')
    .execute();
  return {
    names: devices
      .filter(
        ({ lastSeenAt, lastSyncAt }) =>
          Math.max(Number(lastSeenAt), Number(lastSyncAt)) < now - SILENT_MS,
      )
      .map(({ name }) => name),
  };
}

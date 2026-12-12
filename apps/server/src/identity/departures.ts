// Staff departures (migration 0095): when someone stops working at a store, deactivated or moved
// away, the store keeps when they left and with which roles there. Shared devices of a store whose
// last staff person left keep that person's reads (sync/read-set.ts), and work the person did there
// before leaving that reached the server only afterwards can be taken in by the owner
// (oplog/steps/departed.ts). A row closes when the person is back at the store.
import type { TenantDb } from '@bolusi/db-server';

/** One membership that ended: who, where, when, and the roles they held there. */
export interface Departure {
  readonly userId: string;
  readonly storeId: string;
  readonly leftAt: number;
  readonly roleIds: readonly string[];
  /**
   * What each of `roleIds` allowed when the membership ended (role id to permission ids). Null for
   * a departure recorded before rights were kept: its roles count as they are now.
   */
  readonly rolePermissions: Readonly<Record<string, readonly string[]>> | null;
  /** The owner edited the rights of a role they keep at `leftAt`, rather than their roles. */
  readonly rightsChanged: boolean;
  readonly returnedAt: number | null;
}

/**
 * Note that `userId` left each of `storeIds` at `at`, with the store roles they hold there now and
 * what those roles allow now. Call it before their grants at those stores, or those roles' rights,
 * change.
 */
export async function recordDepartures(
  db: TenantDb,
  params: {
    readonly tenantId: string;
    readonly userId: string;
    readonly storeIds: readonly string[];
    readonly at: number;
    /** The owner is editing a role's rights, not ending or changing the person's membership. */
    readonly rightsChanged?: boolean;
  },
): Promise<void> {
  if (params.storeIds.length === 0) return;
  const grants = await db
    .selectFrom('userRoles')
    .select(['roleId', 'storeId'])
    .where('userId', '=', params.userId)
    .where('storeId', 'in', [...params.storeIds])
    .execute();
  const roleIds = [...new Set(grants.map((grant) => grant.roleId))];
  const rights =
    roleIds.length === 0
      ? []
      : await db
          .selectFrom('rolePermissions')
          .select(['roleId', 'permissionId'])
          .where('roleId', 'in', roleIds)
          .execute();
  await db
    .insertInto('staffDepartures')
    .values(
      params.storeIds.map((storeId) => {
        const held = grants.filter((grant) => grant.storeId === storeId).map((g) => g.roleId);
        return {
          tenantId: params.tenantId,
          userId: params.userId,
          storeId,
          leftAt: params.at,
          roleIds: held,
          rolePermissions: JSON.stringify(
            Object.fromEntries(
              held.map((roleId) => [
                roleId,
                rights.filter((r) => r.roleId === roleId).map((r) => r.permissionId),
              ]),
            ),
          ),
          rightsChanged: params.rightsChanged === true,
        };
      }),
    )
    .execute();
}

/** `userId` works at each of `storeIds` again from `at`: their open departures there close. */
export async function closeDepartures(
  db: TenantDb,
  params: { readonly userId: string; readonly storeIds: readonly string[]; readonly at: number },
): Promise<void> {
  if (params.storeIds.length === 0) return;
  await db
    .updateTable('staffDepartures')
    .set({ returnedAt: params.at })
    .where('userId', '=', params.userId)
    .where('storeId', 'in', [...params.storeIds])
    .where('returnedAt', 'is', null)
    .execute();
}

/** Every departure of `userId` from `storeId`, oldest first. */
export async function departuresOf(
  db: TenantDb,
  userId: string,
  storeId: string,
): Promise<readonly Departure[]> {
  const rows = await db
    .selectFrom('staffDepartures')
    .select([
      'userId',
      'storeId',
      'leftAt',
      'roleIds',
      'rolePermissions',
      'rightsChanged',
      'returnedAt',
    ])
    .where('userId', '=', userId)
    .where('storeId', '=', storeId)
    .orderBy('leftAt', 'asc')
    .execute();
  return rows.map((row) => ({
    userId: row.userId,
    storeId: row.storeId,
    leftAt: Number(row.leftAt),
    roleIds: row.roleIds,
    rolePermissions: row.rolePermissions as Departure['rolePermissions'],
    rightsChanged: row.rightsChanged,
    returnedAt: row.returnedAt === null ? null : Number(row.returnedAt),
  }));
}

/**
 * The membership an op stamped at `timestamp` was made in, when that membership has since ended:
 * the first departure after it, provided the person was not out at that moment (inside an earlier
 * departure that had not closed yet). Null when the op was made while they were out, or when no
 * departure ends a membership it falls in.
 */
export function departureEnding(
  departures: readonly Departure[],
  timestamp: number,
): Departure | null {
  const out = departures.some(
    (d) => d.leftAt <= timestamp && (d.returnedAt === null || timestamp < d.returnedAt),
  );
  if (out) return null;
  return departures.find((d) => d.leftAt > timestamp) ?? null;
}

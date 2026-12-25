// Staff departures (migration 0095): when someone stops working at a store, deactivated or moved
// away, the store keeps when they left and with which roles there. Shared devices of a store whose
// last staff person left keep that person's reads (sync/read-set.ts), and work the person did there
// before leaving that reached the server only afterwards can be taken in by the owner
// (oplog/steps/departed.ts). A row closes when the person is back at the store.
import type { TenantDb } from '@bolusi/db-server';
import type { StaffAway } from '@bolusi/schemas';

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

/**
 * Who left `storeId` for another store and has not come back: active or not, they no longer belong
 * to it. Someone deactivated still does, so they are not among these.
 */
export async function movedAwayFrom(db: TenantDb, storeId: string): Promise<readonly string[]> {
  const rows = await db
    .selectFrom('staffDepartures')
    .leftJoin('userStores', (join) =>
      join
        .onRef('userStores.userId', '=', 'staffDepartures.userId')
        .onRef('userStores.storeId', '=', 'staffDepartures.storeId'),
    )
    .select('staffDepartures.userId')
    .distinct()
    .where('staffDepartures.storeId', '=', storeId)
    .where('staffDepartures.returnedAt', 'is', null)
    .where('userStores.userId', 'is', null)
    .execute();
  return rows.map((row) => row.userId);
}

/** When someone did not work at a store, or worked at another one too. */
export interface Whereabouts {
  readonly away?: StaffAway[];
  /** The last moment they also worked at another store; null while they still do. */
  readonly elsewhereUntil?: number | null;
}

/**
 * Where each of `userIds` was as seen from `storeId`, so its Absensi and Gaji ask nothing of the
 * days they worked at another store. Whoever always worked only here is not in it.
 */
export async function whereaboutsAt(
  db: TenantDb,
  storeId: string,
  userIds: readonly string[],
): Promise<ReadonlyMap<string, Whereabouts>> {
  if (userIds.length === 0) return new Map();
  const departures = await db
    .selectFrom('staffDepartures')
    .select(['userId', 'storeId', 'leftAt', 'returnedAt'])
    .where('userId', 'in', [...userIds])
    // A change of roles closes at the moment it opened: they never left.
    .where((eb) => eb.or([eb('returnedAt', 'is', null), eb('returnedAt', '>', eb.ref('leftAt'))]))
    .orderBy('leftAt', 'asc')
    .execute();
  const others = await db
    .selectFrom('userStores')
    .select('userId')
    .where('userId', 'in', [...userIds])
    .where('storeId', '!=', storeId)
    .execute();
  const found = new Map<string, Whereabouts>();
  for (const userId of userIds) {
    const own = departures.filter((row) => row.userId === userId);
    const away = own
      .filter((row) => row.storeId === storeId)
      .map((row) => ({
        from: Number(row.leftAt),
        to: row.returnedAt === null ? null : Number(row.returnedAt),
      }));
    const left = own.filter((row) => row.storeId !== storeId).map((row) => Number(row.leftAt));
    const elsewhereUntil = others.some((row) => row.userId === userId)
      ? null
      : left.length > 0
        ? Math.max(...left)
        : undefined;
    if (away.length === 0 && elsewhereUntil === undefined) continue;
    found.set(userId, {
      ...(away.length === 0 ? {} : { away }),
      ...(elsewhereUntil === undefined ? {} : { elsewhereUntil }),
    });
  }
  return found;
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

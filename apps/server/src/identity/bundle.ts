// Device bundle build + RFC 8785 etag (api/02-auth §5.2). The bundle is the device's slice of the
// directory: this store's users, their grant tuples (filtered), their verifiers (minimized), and
// the tenant's role/permission snapshots.
//
// Two structural guarantees this builder enforces, and their tests are the crown jewels:
//   - GRANTS-TUPLE FILTERING (§5.2): a user's grants are filtered to tenant-wide (storeId = null) +
//     grants scoped to THIS bundle's store. A multi-store user's store-2-only grant NEVER reaches
//     the store-1 device.
//   - VERIFIER MINIMIZATION (§5.1, security-guide §5.2): only this store's ACTIVE users carry a
//     verifier; deactivated users appear with pinVerifier: null; a user moved
//     to another store appears the same way, with no grants.
import {
  canonicalizeJcs,
  isOwnerRoleOf,
  NO_LIMIT_AMOUNTS,
  type JsonValue,
  type LimitAmounts,
} from '@bolusi/core';
import type { TenantDb } from '@bolusi/db-server';

import { sha256Hex } from '../crypto/index.js';
import {
  clampIdleLock,
  IDLE_LOCK_DEFAULT,
  StoreKindSchema,
  type DeviceBundle,
  type PinVerifier,
  type VisitPerson,
} from '@bolusi/schemas';
import { booksOpenFrom } from '../reports/months.js';
import { limitsByStore } from '../auth/permissions.js';
import { movedAwayFrom, whereaboutsAt, type Whereabouts } from './departures.js';
import { PERMISSIONS } from './permissions.js';

const NIL_UUID = '00000000-0000-0000-0000-000000000000';

/** Read idleLockSeconds from the tenant configuration JSON, clamped, defaulting to 300. */
function readIdleLock(configuration: unknown): number {
  if (configuration !== null && typeof configuration === 'object') {
    const raw = (configuration as Record<string, unknown>)['idleLockSeconds'];
    if (typeof raw === 'number' && Number.isFinite(raw)) return clampIdleLock(raw);
  }
  return IDLE_LOCK_DEFAULT;
}

/** A stored `user_pin_verifiers` row as the verifier devices and the server check a PIN with. */
export function toVerifier(row: {
  salt: string;
  params: unknown;
  hash: string;
  asOfTimestamp: string | number;
  asOfDeviceId: string;
  asOfSeq: string | number;
}): PinVerifier {
  const params = (row.params ?? {}) as { m?: number; t?: number; p?: number };
  return {
    algorithm: 'argon2id',
    saltB64: row.salt,
    mKiB: Number(params.m),
    t: Number(params.t),
    p: 1,
    hashB64: row.hash,
    asOf: {
      timestamp: Number(row.asOfTimestamp),
      deviceId: row.asOfDeviceId,
      seq: Number(row.asOfSeq),
    },
  };
}

/** Someone's whereabouts as a device reads them: for an older one, only when `excused` last ended. */
function whereaboutsFor(
  { away, excused }: Whereabouts = {},
  knowsExcused: boolean,
): Pick<DeviceBundle['users'][number], 'away' | 'excused' | 'elsewhereUntil'> {
  const ends = (excused ?? []).map(({ to }) => to);
  return {
    ...(away === undefined ? {} : { away }),
    ...(excused === undefined
      ? {}
      : knowsExcused
        ? { excused }
        : { elsewhereUntil: ends.includes(null) ? null : Math.max(...ends.map(Number)) }),
  };
}

/**
 * A limited role's amounts as a device reads them. One from before the day's limit wants an amount
 * per kind, and holds each decision to the one per servisan; the server still counts the day.
 */
function limitsFor(amounts: LimitAmounts, knowsDayLimit: boolean): LimitAmounts {
  if (knowsDayLimit) return amounts;
  const { perRecord } = amounts;
  return Object.assign({ priceDrop: perRecord, refund: perRecord, credit: perRecord }, amounts);
}

/** Everyone a store's devices list: who works there, and who moved to another store. */
export async function storeUserIds(
  db: TenantDb,
  storeId: string,
  movedAway?: readonly string[],
): Promise<string[]> {
  const works = await db
    .selectFrom('userStores')
    .select('userId')
    .where('storeId', '=', storeId)
    .execute();
  return [...works.map((row) => row.userId), ...(movedAway ?? (await movedAwayFrom(db, storeId)))];
}

/**
 * Build the bundle for a device at `(tenantId, storeId)`, inside the caller's forTenant tx. A
 * personal device (`personalUserId`) still lists the store's people, whose names and roles its
 * screens show, but only its person carries a PIN verifier: nobody else can sign in on it. Arrays
 * are sorted deterministically so the RFC 8785 etag is stable across identical directory states
 * (JCS canonicalizes object keys but not array element order).
 */
export async function buildBundle(
  db: TenantDb,
  tenantId: string,
  storeId: string,
  personalUserId: string | null = null,
  /** The person of a personal device no longer works here: it is told that, and of nobody else. */
  personLeft = false,
  /**
   * What the asking app says it knows (`booksOpenFrom`; `excused` with `alsoAt`; `dayLimit`): an older app refuses
   * a whole bundle over a key it does not.
   */
  knows: ReadonlySet<string> = new Set(),
): Promise<DeviceBundle> {
  const knowsExcused = knows.has('excused');
  const tenant = await db
    .selectFrom('tenants')
    .select(['id', 'name', 'configuration'])
    .where('id', '=', tenantId)
    .executeTakeFirstOrThrow();
  const store = await db
    .selectFrom('stores')
    .select(['id', 'name', 'kind'])
    .where('id', '=', storeId)
    .executeTakeFirstOrThrow();

  const stores = await db
    .selectFrom('stores')
    .select(['id', 'name', 'kind', 'closedAt'])
    .where('tenantId', '=', tenantId)
    .orderBy('id')
    .execute();

  // Whoever moved to another store no longer works here: listed as deactivated, with no role and no
  // PIN, so the records they made here keep their name and Gaji can still settle what is owed.
  const movedAway = new Set(await movedAwayFrom(db, storeId));
  const userIds = personLeft ? [personalUserId!] : await storeUserIds(db, storeId, [...movedAway]);

  const whereabouts = await whereaboutsAt(db, storeId, userIds);
  // Who works at another store too: changing them or their PIN takes the right there as well.
  const elsewhere =
    knowsExcused && userIds.length > 0
      ? await db
          .selectFrom('userStores')
          .select(['userId', 'storeId'])
          .where('userId', 'in', userIds)
          .where('storeId', '!=', storeId)
          .orderBy('storeId')
          .execute()
      : [];

  const users =
    userIds.length > 0
      ? await db
          .selectFrom('users')
          .select(['id', 'name', 'photoMediaId', 'status'])
          .where('id', 'in', userIds)
          .where('isSystem', '=', false) // the system actor never appears in any bundle (§3.6)
          .execute()
      : [];

  // Every grant of this store's people; filtered below once the roles are known.
  const allGrants =
    userIds.length > 0
      ? await db
          .selectFrom('userRoles')
          .select(['userId', 'roleId', 'storeId'])
          .where('userId', 'in', userIds)
          .execute()
      : [];

  const verifiers =
    userIds.length > 0
      ? await db
          .selectFrom('userPinVerifiers')
          .select(['userId', 'salt', 'params', 'hash', 'asOfTimestamp', 'asOfDeviceId', 'asOfSeq'])
          .where('userId', 'in', userIds)
          .execute()
      : [];
  const verifierByUser = new Map(verifiers.map((v) => [v.userId, v]));

  const roles = await db
    .selectFrom('roles')
    .select(['id', 'name', 'scopeType', 'isSystemDefault', 'limited'])
    .where('tenantId', '=', tenantId)
    .execute();
  // A limited role's amounts at THIS store only: another store's limits are not this device's.
  const limitRows = await db
    .selectFrom('roleLimits')
    .select(['roleId', 'storeId', 'kind', 'amount'])
    .where('storeId', '=', storeId)
    .execute();
  const rolePerms = await db
    .selectFrom('rolePermissions')
    .select(['roleId', 'permissionId'])
    .where('tenantId', '=', tenantId)
    .execute();
  const permsByRole = new Map<string, string[]>();
  for (const rp of rolePerms) {
    const list = permsByRole.get(rp.roleId) ?? [];
    list.push(rp.permissionId);
    permsByRole.set(rp.roleId, list);
  }

  // Grants at this store + tenant-wide (§5.2), plus owner-role grants at other stores: an owner's PIN
  // is the main owner's to manage wherever they are an owner, and the server judges that across
  // every store (auth/permissions `holdsOwnerPowers`), so the device must see it too. The evaluator
  // reads a grant at another store as granting nothing here.
  const ownerRoleIds = new Set(
    roles.filter((r) => isOwnerRoleOf(r.scopeType, permsByRole.get(r.id) ?? [])).map((r) => r.id),
  );
  const grants = allGrants.filter(
    (g) => g.storeId === storeId || g.storeId === null || ownerRoleIds.has(g.roleId),
  );

  const bundleUsers = users
    .map((u) => {
      const verifierRow = verifierByUser.get(u.id);
      const alsoAt = elsewhere.filter((row) => row.userId === u.id).map((row) => row.storeId);
      const status = u.status === 'deactivated' || movedAway.has(u.id) ? 'deactivated' : 'active';
      return {
        id: u.id,
        name: u.name,
        photoMediaId: u.photoMediaId,
        status: status as 'active' | 'deactivated',
        grants: grants
          .filter((g) => g.userId === u.id && !movedAway.has(u.id))
          .map((g) => ({ roleId: g.roleId, storeId: g.storeId }))
          .sort((a, b) =>
            `${a.roleId}${a.storeId ?? NIL_UUID}`.localeCompare(
              `${b.roleId}${b.storeId ?? NIL_UUID}`,
            ),
          ),
        // Verifier minimization: only ACTIVE users of this store carry a verifier, and on a
        // personal device only its person.
        pinVerifier:
          status === 'active' &&
          verifierRow !== undefined &&
          (personalUserId === null || personalUserId === u.id)
            ? toVerifier(verifierRow)
            : null,
        ...whereaboutsFor(whereabouts.get(u.id), knowsExcused),
        ...(alsoAt.length === 0 ? {} : { alsoAt }),
      };
    })
    .sort((a, b) => a.id.localeCompare(b.id));

  return {
    tenant: { id: tenant.id, name: tenant.name },
    store: { id: store.id, name: store.name, kind: StoreKindSchema.parse(store.kind) },
    stores: stores.map((row) => ({
      id: row.id,
      name: row.name,
      kind: StoreKindSchema.parse(row.kind),
      ...(row.closedAt === null ? {} : { closed: true }),
    })),
    settings: { idleLockSeconds: readIdleLock(tenant.configuration) },
    ...(knows.has('booksOpenFrom') ? { booksOpenFrom: await booksOpenFrom(db) } : {}),
    // Only on a personal device: an older app parses the bundle strictly and knows no such key, and
    // a shared device's bundle (and so its etag) stays as it was.
    ...(personalUserId === null
      ? {}
      : {
          personalUserId,
          // Its staff list still says who has a PIN, without the verifiers themselves.
          pinHolders: users
            .filter(
              (u) => u.status !== 'deactivated' && !movedAway.has(u.id) && verifierByUser.has(u.id),
            )
            .map((u) => u.id)
            .sort(),
        }),
    users: bundleUsers,
    rolesSnapshot: roles
      .map((r) => ({
        id: r.id,
        name: r.name,
        scopeType: r.scopeType === 'tenant' ? ('tenant' as const) : ('store' as const),
        isSystemDefault: r.isSystemDefault,
        permissionIds: (permsByRole.get(r.id) ?? []).slice().sort(),
        limits: r.limited
          ? limitsFor(
              limitsByStore(limitRows.filter((l) => l.roleId === r.id)).get(storeId) ??
                NO_LIMIT_AMOUNTS,
              knows.has('dayLimit'),
            )
          : null,
      }))
      .sort((a, b) => a.id.localeCompare(b.id)),
    permissionsSnapshot: PERMISSIONS.map((p) => ({
      id: p.id,
      module: p.module,
      action: p.action,
      scope: p.scope,
      isDangerous: p.isDangerous,
      description: p.description,
    })).sort((a, b) => a.id.localeCompare(b.id)),
  };
}

/**
 * The people of a store as someone visiting it reads them: what a device of that store is told,
 * without their PINs or what they hold at any other store.
 */
export async function storePeople(
  db: TenantDb,
  tenantId: string,
  storeId: string,
): Promise<VisitPerson[]> {
  const { users } = await buildBundle(db, tenantId, storeId, null, false, new Set(['excused']));
  return users.map(({ id, name, status, grants, away, excused }) => ({
    id,
    name,
    status,
    grants: grants.filter((grant) => grant.storeId === null || grant.storeId === storeId),
    ...(away === undefined ? {} : { away }),
    ...(excused === undefined ? {} : { excused }),
  }));
}

/** etag = SHA-256 hex of the RFC 8785 canonicalization of the bundle (api/02-auth §5.2). */
export function bundleEtag(bundle: DeviceBundle): string {
  return sha256Hex(canonicalizeJcs(bundle as unknown as JsonValue));
}

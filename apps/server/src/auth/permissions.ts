// Server-side permission checks. The DECISION is core's `evaluatePermission`, the same pure function
// every device runs before a command (02-permissions §5.2), fed the server's own directory rows. The
// server is the authority: its directory is the truth, a device's copy is a cache of it. One function
// on both sides means a device and the server can never disagree about what a role allows, only
// about whose directory is current.
//
// Used by the identity endpoints before they mutate and by the push pipeline for every synced op.
import { sql } from 'kysely';
import {
  computeEffectiveSet,
  evaluateAllowance,
  evaluatePermission,
  limitOfAllowance,
  OWNER_POWER_PERMISSIONS,
  parseLimitAmounts,
  type DirectoryGrant,
  type DirectoryRole,
  type DirectorySnapshot,
  type LimitAmounts,
  type PermissionAllowance,
  type PermissionQuery,
  type PermissionResult,
} from '@bolusi/core';
import type { TenantDb } from '@bolusi/db-server';
import { seesExpected } from '@bolusi/modules/money';

import { ApiError } from '../errors.js';
import { PermissionDeniedError } from '../identity/denial-audit.js';
import {
  PERMISSION_BY_ID,
  permissionRegistry,
  TENANT_ADMIN_PERMISSION,
} from '../identity/permissions.js';

/**
 * Who an online call acts as (auth/acting-user.ts), and whether it proves their decisions. The
 * `require*` checks below take one, so no route can check a decision permission without the proof.
 */
export interface Actor {
  readonly userId: string;
  readonly tenantId: string;
  readonly provesDecisions: boolean;
}

/** Whether holding `permissionId` is a decision the person must prove on a shared device. */
export function isDecisionPermission(permissionId: string | null | undefined): boolean {
  return permissionId != null && PERMISSION_BY_ID.get(permissionId)?.decision === true;
}

/**
 * Throw `DECISION_PIN_REQUIRED` when `permissionId` is a decision (owner decision 2026-11-25) and the
 * call does not prove the actor's decisions: a sign-in session on a shared device is no proof, as
 * that PIN's verifier sits on the device. The client asks for the approval PIN and sends it again.
 */
export function requireDecisionProof(actor: Actor, permissionId: string): void {
  if (isDecisionPermission(permissionId) && !actor.provesDecisions) {
    throw new ApiError('DECISION_PIN_REQUIRED', { permissionId });
  }
}

/**
 * The directory slice one user's evaluation reads: the user, their grants and the roles those grants
 * name, in the evaluator's own snapshot shape. Reads run under RLS, so a user of another tenant is
 * simply absent and denies.
 */
export async function loadUserDirectory(
  db: TenantDb,
  tenantId: string,
  userId: string,
  /**
   * Load them as they were at a store they have left (identity/departures.ts): active, at that
   * store, with the store roles they held there then and, when kept, what those roles allowed then.
   * Their other grants are as they are now.
   */
  asAt?: {
    readonly storeId: string;
    readonly roleIds: readonly string[];
    readonly rolePermissions?: Readonly<Record<string, readonly string[]>> | null;
  },
): Promise<DirectorySnapshot> {
  const user = await db
    .selectFrom('users')
    .select(['status'])
    .where('id', '=', userId)
    .executeTakeFirst();
  // A store grant counts only where the user is a member: a grant left behind at a store they were
  // moved out of must not keep its powers there.
  const memberOf = new Set(
    (
      await db.selectFrom('userStores').select('storeId').where('userId', '=', userId).execute()
    ).map((m) => m.storeId),
  );
  const current = (
    await db
      .selectFrom('userRoles')
      .select(['roleId', 'storeId'])
      .where('userId', '=', userId)
      .execute()
  ).filter((g) => g.storeId === null || memberOf.has(g.storeId));
  const grantRows =
    asAt === undefined
      ? current
      : [
          ...current.filter((g) => g.storeId !== asAt.storeId),
          ...asAt.roleIds.map((roleId) => ({ roleId, storeId: asAt.storeId })),
        ];
  const roleIds = [...new Set(grantRows.map((g) => g.roleId))];
  const roleRows =
    roleIds.length === 0
      ? []
      : await db
          .selectFrom('roles')
          .select(['id', 'scopeType', 'limited'])
          .where('id', 'in', roleIds)
          .execute();
  const limitRows =
    roleIds.length === 0
      ? []
      : await db
          .selectFrom('roleLimits')
          .select(['roleId', 'storeId', 'kind', 'amount'])
          .where('roleId', 'in', roleIds)
          .execute();
  const permissionRows =
    roleIds.length === 0
      ? []
      : await db
          .selectFrom('rolePermissions')
          .select(['roleId', 'permissionId'])
          .where('roleId', 'in', roleIds)
          .execute();

  const roles = new Map<string, DirectoryRole>();
  for (const role of roleRows) {
    const then =
      asAt?.roleIds.includes(role.id) === true ? asAt.rolePermissions?.[role.id] : undefined;
    const ids =
      then ?? permissionRows.filter((p) => p.roleId === role.id).map((p) => p.permissionId);
    roles.set(role.id, {
      scopeType: role.scopeType,
      permissionIdsJson: JSON.stringify(ids),
      limits: role.limited ? limitsByStore(limitRows.filter((l) => l.roleId === role.id)) : null,
    });
  }
  const grants: DirectoryGrant[] = grantRows.map((g) => ({ roleId: g.roleId, storeId: g.storeId }));

  return {
    tenantId,
    users:
      user === undefined
        ? new Map()
        : new Map([[userId, { status: asAt === undefined ? user.status : 'active' }]]),
    roles,
    grantsByUser: new Map([[userId, grants]]),
  };
}

/** A limited role's `role_limits` rows as amounts per store; an unset kind is Rp 0. */
export function limitsByStore(
  rows: readonly { storeId: string; kind: string; amount: string | number | bigint }[],
): ReadonlyMap<string, LimitAmounts> {
  const raw = new Map<string, Record<string, number>>();
  for (const row of rows) {
    const store = raw.get(row.storeId) ?? {};
    store[row.kind] = Number(row.amount);
    raw.set(row.storeId, store);
  }
  return new Map([...raw].map(([storeId, amounts]) => [storeId, parseLimitAmounts(amounts)]));
}

/** How far the user may use a permission (core authz/limits.ts), by a loaded directory. */
export function allowanceWithDirectory(
  directory: DirectorySnapshot,
  query: PermissionQuery,
): PermissionAllowance {
  return evaluateAllowance(permissionRegistry, directory, query);
}

/** Evaluate one query against a loaded directory, with the server's permission registry. */
export function evaluateWithDirectory(
  directory: DirectorySnapshot,
  query: PermissionQuery,
): PermissionResult {
  return evaluatePermission(permissionRegistry, directory, query);
}

/**
 * Asked like a permission wherever the server reads for a person (`storesGranting`,
 * `grantsReading`): the stores where they see what a drawer should hold, by the rule the device
 * counts blind by (money kas.ts `seesExpected`). No role holds it by itself: it is
 * `money.adjust_cash`, or `money.void_payment` with a limit other than Rp 0.
 */
export const SEES_DRAWER = 'money.sees_drawer';

/** Whether the loaded user may read what `permissionId` guards in the query's store. */
export function grantsReading(directory: DirectorySnapshot, query: PermissionQuery): boolean {
  if (query.permissionId !== SEES_DRAWER) return evaluateWithDirectory(directory, query).allowed;
  return seesExpected(
    (permissionId) => evaluateWithDirectory(directory, { ...query, permissionId }).allowed,
    (permissionId) =>
      limitOfAllowance(allowanceWithDirectory(directory, { ...query, permissionId })),
  );
}

/**
 * Does `userId` hold `permissionId` in evaluation scope `storeId`? Fail-closed: unknown permission,
 * inactive or absent user, or no matching grant → false. For a store-scoped permission a tenant-wide
 * grant satisfies every store; for a tenant-scoped permission only a tenant-wide grant counts.
 */
export async function hasPermission(db: TenantDb, params: PermissionQuery): Promise<boolean> {
  const directory = await loadUserDirectory(db, params.tenantId, params.userId);
  return evaluateWithDirectory(directory, params).allowed;
}

/**
 * Does the loaded user hold the store-scoped `permissionId` through a TENANT-WIDE grant, the one
 * kind that also covers rows with no store? The evaluator answers per store; this is its step 4
 * read with no store (a store-specific grant never counts), gated on the same active-user rule.
 */
function holdsTenantWide(directory: DirectorySnapshot, userId: string, permissionId: string) {
  return (
    directory.users.get(userId)?.status === 'active' &&
    permissionRegistry.get(permissionId) !== undefined &&
    computeEffectiveSet(directory, userId, null).storeScope.has(permissionId)
  );
}

/**
 * Where `userId` holds the store-scoped `permissionId`, for a list that spans the tenant: every store
 * the evaluator allows, and whether the grant is tenant-wide (which also covers store-less rows).
 */
export async function storesGranting(
  db: TenantDb,
  params: Omit<PermissionQuery, 'storeId'>,
): Promise<{ readonly tenantWide: boolean; readonly storeIds: readonly string[] }> {
  const directory = await loadUserDirectory(db, params.tenantId, params.userId);
  const stores = await db.selectFrom('stores').select('id').execute();
  const storeIds = stores
    .map((store) => store.id)
    .filter((storeId) => grantsReading(directory, { ...params, storeId }));
  return { tenantWide: holdsTenantWide(directory, params.userId, params.permissionId), storeIds };
}

/**
 * Throw `403 PERMISSION_DENIED` unless `userId` holds `permissionId` in EVERY one of `storeIds`
 * (one directory read for all of them). An empty list is only a tenant-wide holder's business: a
 * loop that ran zero times must never mean "allowed".
 */
export async function requirePermissionInStores(
  db: TenantDb,
  check: { readonly actor: Actor; readonly permissionId: string },
  storeIds: Iterable<string>,
): Promise<void> {
  const params = {
    userId: check.actor.userId,
    tenantId: check.actor.tenantId,
    permissionId: check.permissionId,
  };
  const directory = await loadUserDirectory(db, params.tenantId, params.userId);
  const deny = (scopeStoreId: string | null) =>
    new PermissionDeniedError({
      actorUserId: params.userId,
      permissionId: params.permissionId,
      scopeStoreId,
      reason: 'not_granted',
    });
  let checked = 0;
  for (const storeId of storeIds) {
    if (!evaluateWithDirectory(directory, { ...params, storeId }).allowed) throw deny(storeId);
    checked += 1;
  }
  if (checked === 0 && !holdsTenantWide(directory, params.userId, params.permissionId)) {
    throw deny(null);
  }
  requireDecisionProof(check.actor, check.permissionId);
}

/**
 * Throw `403 PERMISSION_DENIED` unless `userId` holds `permissionId` in scope `storeId`. This is
 * the server's single §4.5 permission-enforcement point (02-permissions §4) — so it *declares* the
 * FR-1045 denial (reason `not_granted`, the §7 umbrella for an evaluator miss) by throwing a
 * `PermissionDeniedError` carrying the audit context; app.ts `onError` is the single point that
 * writes the `identity_audit` row (mirror of task 44's client single-emitter split).
 */
export async function requirePermission(
  db: TenantDb,
  check: { readonly actor: Actor; readonly storeId: string | null; readonly permissionId: string },
): Promise<void> {
  const params: PermissionQuery = {
    userId: check.actor.userId,
    tenantId: check.actor.tenantId,
    storeId: check.storeId,
    permissionId: check.permissionId,
  };
  if (!(await hasPermission(db, params))) {
    throw new PermissionDeniedError({
      actorUserId: params.userId,
      permissionId: params.permissionId,
      scopeStoreId: params.storeId,
      reason: 'not_granted',
    });
  }
  // Held, so asking for the approval PIN is worth it: a refusal never leads anyone to the prompt.
  requireDecisionProof(check.actor, check.permissionId);
}

/**
 * One change to the business-wide directory (its main owners, roles and stores) at a time, to the
 * end of the transaction: what a change checked still holds when it writes.
 */
export async function lockDirectory(db: TenantDb, tenantId: string): Promise<void> {
  await sql`SELECT pg_advisory_xact_lock(hashtextextended(${`directory:${tenantId}`}, 0))`.execute(
    db,
  );
}

/**
 * Count active tenant admins (02-permissions §5.4.4): active users holding `auth.role_manage` via a
 * TENANT-WIDE grant. `excludeUserId` drops one user from the count (the last-admin guard asks
 * "would deactivating THIS user leave zero?"). Whoever asks holds the answer to the end of their
 * transaction: two owners taking each other out at once are asked one after the other.
 */
export async function countActiveTenantAdmins(
  db: TenantDb,
  tenantId: string,
  options: { excludeUserId?: string } = {},
): Promise<number> {
  await lockDirectory(db, tenantId);
  // Candidates are the users with any grant of a role carrying the permission; the evaluator then
  // decides each one, so the count can never call someone an admin whom `isTenantAdmin` would not.
  let query = db
    .selectFrom('userRoles')
    .innerJoin('rolePermissions', 'rolePermissions.roleId', 'userRoles.roleId')
    .where('rolePermissions.permissionId', '=', TENANT_ADMIN_PERMISSION)
    .select('userRoles.userId')
    .distinct();
  if (options.excludeUserId !== undefined) {
    query = query.where('userRoles.userId', '<>', options.excludeUserId);
  }
  const candidates = await query.execute();
  let count = 0;
  for (const { userId } of candidates) {
    if (await isTenantAdmin(db, tenantId, userId)) count += 1;
  }
  return count;
}

/** Whether `userId` is a tenant admin (active + tenant-wide `auth.role_manage`), per the evaluator. */
export async function isTenantAdmin(
  db: TenantDb,
  tenantId: string,
  userId: string,
): Promise<boolean> {
  return hasPermission(db, {
    userId,
    tenantId,
    storeId: null,
    permissionId: TENANT_ADMIN_PERMISSION,
  });
}

/**
 * Only the main owner (a tenant admin) gets past this, and on a shared device only with their
 * approval PIN; anyone else is denied, and the denial is on record. Guards the business-wide
 * directory (roles and stores), so changes to it go one after the other.
 */
export async function requireMainOwner(
  db: TenantDb,
  acting: Actor & { readonly deviceStoreId: string | null },
): Promise<void> {
  await lockDirectory(db, acting.tenantId);
  if (await isTenantAdmin(db, acting.tenantId, acting.userId)) {
    requireDecisionProof(acting, TENANT_ADMIN_PERMISSION);
    return;
  }
  throw new PermissionDeniedError({
    actorUserId: acting.userId,
    permissionId: TENANT_ADMIN_PERMISSION,
    scopeStoreId: acting.deviceStoreId,
    reason: 'restriction_violated',
  });
}

/**
 * Owner powers (owner decision 2026-10-27): only a tenant admin, the main owner, may make someone an
 * owner, or rename, re-role, deactivate or reactivate an owner, or reset or unlock an owner's PIN.
 * An owner role is one that is
 * tenant-wide or holds power over other accounts (core `OWNER_POWER_PERMISSIONS`, which the device
 * uses to decide what to offer). A store owner manages the cashiers and technicians of their own
 * store, never a peer owner, so two store owners cannot remove each other.
 */
export async function rolesConferOwnerPowers(
  db: TenantDb,
  roles: readonly { readonly id: string; readonly scopeType: string }[],
): Promise<boolean> {
  if (roles.some((r) => r.scopeType === 'tenant')) return true;
  if (roles.length === 0) return false;
  const row = await db
    .selectFrom('rolePermissions')
    .select('roleId')
    .where(
      'roleId',
      'in',
      roles.map((r) => r.id),
    )
    .where('permissionId', 'in', OWNER_POWER_PERMISSIONS)
    .executeTakeFirst();
  return row !== undefined;
}

/** Whether `userId` holds an owner role (see {@link rolesConferOwnerPowers}). */
export async function holdsOwnerPowers(db: TenantDb, userId: string): Promise<boolean> {
  const roles = await db
    .selectFrom('userRoles')
    .innerJoin('roles', 'roles.id', 'userRoles.roleId')
    .select(['roles.id', 'roles.scopeType'])
    .where('userRoles.userId', '=', userId)
    .execute();
  return rolesConferOwnerPowers(db, roles);
}

/** Whether `userId` owns the whole business: a store owner's word is only their store's. */
export async function ownsBusiness(db: TenantDb, userId: string): Promise<boolean> {
  const role = await db
    .selectFrom('userRoles')
    .innerJoin('roles', 'roles.id', 'userRoles.roleId')
    .select('roles.id')
    .where('userRoles.userId', '=', userId)
    .where('roles.scopeType', '=', 'tenant')
    .executeTakeFirst();
  return role !== undefined;
}

/**
 * May `actorUserId` reset or unlock `targetUserId`'s PIN as far as owner powers go? An owner's PIN is
 * the main owner's to manage: handing it over is handing over the account. The permission itself
 * is checked separately.
 */
export async function mayManageOwnerPin(
  db: TenantDb,
  tenantId: string,
  actorUserId: string,
  targetUserId: string,
): Promise<boolean> {
  return !(await holdsOwnerPowers(db, targetUserId)) || isTenantAdmin(db, tenantId, actorUserId);
}

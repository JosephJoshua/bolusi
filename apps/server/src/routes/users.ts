// Users sub-router (api/02-auth §5.4). Bearer-guarded; the §4.5 matrix + the §5.4 anti-escalation
// rules are enforced here against the server directory.
import { compareCanonicalOrder, isAheadOfServer } from '@bolusi/core';
import { buildPinVerifierRow, type TenantDb } from '@bolusi/db-server';
import { Hono } from 'hono';

import {
  claimedActingUser,
  provenActingUser,
  resolveActingUser,
  type ActingUser,
} from '../auth/acting-user.js';
import {
  approvalPinMatches,
  clearApprovalPin,
  hasApprovalPin,
  requireUsableApprovalPin,
  storeApprovalPin,
} from '../auth/approval-pins.js';
import { endPersonSessionsOf, usableOnDevice } from '../auth/person-sessions.js';
import { requireDevice } from '../auth/principal.js';
import { chatStaffChanged } from '../chat/service.js';
import { verifyPassword } from '../crypto/index.js';
import {
  countActiveTenantAdmins,
  hasPermission,
  storesGranting,
  holdsOwnerPowers,
  isTenantAdmin,
  mayManageOwnerPin,
  requireDecisionProof,
  requirePermission,
  requirePermissionInStores,
  rolesConferOwnerPowers,
} from '../auth/permissions.js';
import { TENANT_ADMIN_PERMISSION } from '../identity/permissions.js';
import { isUniqueViolation } from '../db-errors.js';
import type { ServerDeps } from '../deps.js';
import type { AppEnv } from '../env.js';
import { ApiError } from '../errors.js';
import { revokeDevice } from '../identity/revocation.js';
import { appendAudit } from '../identity/audit.js';
import { closeDepartures, recordDepartures } from '../identity/departures.js';
import { PermissionDeniedError } from '../identity/denial-audit.js';
import { stillHeld } from '../identity/still-held.js';
import { IdentityError, withIdentityErrors } from '../identity/errors.js';
import { PERM } from '../identity/permissions.js';
import { enforce, IDENTITY_LIMITS } from '../identity/rate-limits.js';
import {
  CreateUserReq,
  ForgottenPinReq,
  PutPinVerifierReq,
  UpdateUserReq,
  zClearApprovalPinRequest,
  zSetApprovalPinRequest,
  type CanonicalRef,
  type ForgottenPinAnswer,
  type SetApprovalPinRequest,
} from '@bolusi/schemas';
import { randomBytes } from 'node:crypto';
import { zJson } from '../middleware/validator-hook.js';
import { sendAccountNews } from '../push/fanout.js';
import { announceDirectoryChange } from '../realtime/announce.js';
import { idOfRequest } from '../request-id.js';
import { createWithTenant, tenantIdFromContext } from '../tenant.js';
import { uuidv7 } from '../uuidv7.js';

/** A PIN no device's record made (schemas `CanonicalRefSchema`). */
const NIL_DEVICE_ID = '00000000-0000-0000-0000-000000000000';
const LOWERCASE_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/**
 * §9 quota: 100 user-management mutations / tenant / day (create + patch + status + pin-verifier).
 * Charged only after the caller's permission checks pass, so refused calls cannot spend the budget.
 */
async function enforceUsersQuota(deps: ServerDeps, tenantId: string, now: number): Promise<void> {
  enforce(
    await deps.identityRateStore.hit(
      `users:${tenantId}`,
      IDENTITY_LIMITS.usersPerTenantDay.limit,
      IDENTITY_LIMITS.usersPerTenantDay.windowMs,
      now,
    ),
  );
}

/** A verifier `asOf` beats the stored one iff it is strictly later in canonical order (§5.3). */
function isNewer(candidate: CanonicalRef, stored: CanonicalRef): boolean {
  return compareCanonicalOrder(candidate, stored) > 0;
}

/**
 * Refuse a verifier `asOf` (§5.3) the caller could not honestly hold. The greatest-`asOf` merge
 * trusts it, so a far-future one would beat every later reset and pin the verifier for good. It may
 * not be further ahead of the server clock than an op may (core sync/clock-guard.ts), and when a
 * device posts it, it must be a position on that device's own log — the PIN op that gave the
 * verifier its `asOf` was appended there (core auth/pin-flows.ts).
 */
function assertPlausibleAsOf(
  asOf: CanonicalRef,
  now: number,
  path: readonly string[],
  deviceId: string | undefined,
): void {
  const issue = (field: string, message: string) =>
    new ApiError('VALIDATION_FAILED', {
      issues: [{ path: [...path, 'asOf', field], code: 'custom', message }],
    });
  if (isAheadOfServer(asOf.timestamp, now)) {
    throw issue('timestamp', 'asOf.timestamp is ahead of the server clock');
  }
  if (deviceId !== undefined && asOf.deviceId !== deviceId) {
    throw issue('deviceId', 'asOf.deviceId must be the posting device');
  }
}

/** How long after enrolment the enrolling owner may still send their first PIN unproven. */
export const FIRST_PIN_WINDOW_MS = 24 * 60 * 60 * 1000;

/**
 * The one PIN a device may send for a person it cannot prove (auth/acting-user.ts): the first PIN of
 * the owner who enrolled this shared device, made just after enrolment, while the server has no PIN
 * for them to check. The same rule the device keeps (core pin-flows.ts `setFirstPin`). Anyone
 * else's PIN, a first PIN once one exists, or one long after enrolment needs the person proven; a
 * personal device proves its own person anyway, and nobody else.
 */
async function firstPinActor(
  c: Parameters<typeof claimedActingUser>[0],
  db: TenantDb,
  targetUserId: string,
  deviceId: string,
  now: number,
): Promise<ActingUser> {
  const claimed = await claimedActingUser(c, db);
  if (claimed !== null && claimed.userId === targetUserId) {
    const device = await db
      .selectFrom('devices')
      .select(['enrolledBy', 'enrolledAt', 'personalUserId'])
      .where('id', '=', deviceId)
      .executeTakeFirst();
    const existing = await db
      .selectFrom('userPinVerifiers')
      .select('userId')
      .where('userId', '=', targetUserId)
      .executeTakeFirst();
    if (
      device !== undefined &&
      device.personalUserId === null &&
      device.enrolledBy === targetUserId &&
      now - Number(device.enrolledAt) <= FIRST_PIN_WINDOW_MS &&
      existing === undefined
    ) {
      return claimed;
    }
  }
  throw new IdentityError('ACTING_USER_INVALID');
}

async function targetStoreIds(db: TenantDb, userId: string): Promise<string[]> {
  const rows = await db
    .selectFrom('userStores')
    .select('storeId')
    .where('userId', '=', userId)
    .execute();
  return rows.map((r) => r.storeId);
}

/**
 * The person a change is about, or 404; held to the end of the transaction, so two changes to one
 * person run one after the other and the second reads the stores and roles the first left. NO KEY:
 * what only points at the person (a departure, an audit row) does not wait for it.
 */
async function lockTarget(db: TenantDb, userId: string): Promise<{ status: string; name: string }> {
  const target = await db
    .selectFrom('users')
    .select(['status', 'name'])
    .where('id', '=', userId)
    .forNoKeyUpdate()
    .executeTakeFirst();
  if (target === undefined) throw new ApiError('NOT_FOUND');
  return target;
}

/** Throw the owner-powers restriction unless the acting user is a tenant admin. */
async function requireTenantAdmin(
  db: TenantDb,
  acting: ActingUser,
  permissionId: string,
): Promise<void> {
  if (await isTenantAdmin(db, acting.tenantId, acting.userId)) {
    requireDecisionProof(acting, permissionId);
    return;
  }
  // A handler-declared restriction, not a plain requirePermission miss, so the denial lands in the
  // FR-1045 trail (§7) with its reason.
  throw new PermissionDeniedError({
    actorUserId: acting.userId,
    permissionId,
    scopeStoreId: acting.deviceStoreId,
    reason: 'restriction_violated',
  });
}

/** Load the named roles of this tenant; any id that is not one is a denial, not a 404. */
async function loadRoles(
  db: TenantDb,
  roleIds: readonly string[],
): Promise<{ readonly id: string; readonly scopeType: string }[]> {
  const roles = await db
    .selectFrom('roles')
    .select(['id', 'scopeType'])
    .where('id', 'in', roleIds)
    .execute();
  if (roles.length !== new Set(roleIds).size) throw new ApiError('PERMISSION_DENIED');
  return roles;
}

/** Grant `roles` to `userId`: a tenant role once with no store, a store role in each store. */
async function writeRoleGrants(
  db: TenantDb,
  tenantId: string,
  userId: string,
  roles: readonly { readonly id: string; readonly scopeType: string }[],
  storeIds: readonly string[],
): Promise<void> {
  for (const role of roles) {
    if (role.scopeType === 'tenant') {
      await db
        .insertInto('userRoles')
        .values({ tenantId, userId, roleId: role.id, storeId: null })
        .onConflict((oc) => oc.doNothing())
        .execute();
    } else {
      for (const storeId of storeIds) {
        await db
          .insertInto('userRoles')
          .values({ tenantId, userId, roleId: role.id, storeId })
          // A grant left at a store the person is moved back to is the same grant: keep it.
          .onConflict((oc) => oc.doNothing())
          .execute();
      }
    }
  }
}

/**
 * Follow a store move with the user's store-role grants: a grant at a store they left is dropped
 * (the evaluator reads grants, not memberships, so a kept grant would keep its powers there), and the
 * store roles they hold are granted in each store they joined, as creation grants them in every store.
 * Grants at kept stores and tenant-wide grants are untouched.
 */
async function moveStoreGrants(
  db: TenantDb,
  tenantId: string,
  userId: string,
  fromStoreIds: readonly string[],
  toStoreIds: readonly string[],
): Promise<void> {
  const grants = await db
    .selectFrom('userRoles')
    .innerJoin('roles', 'roles.id', 'userRoles.roleId')
    .select(['roles.id', 'roles.scopeType', 'userRoles.storeId'])
    .where('userRoles.userId', '=', userId)
    .where('userRoles.storeId', 'is not', null)
    .execute();
  const target = new Set(toStoreIds);
  const removed = [...new Set(grants.map((g) => g.storeId as string))].filter(
    (s) => !target.has(s),
  );
  if (removed.length > 0) {
    await db
      .deleteFrom('userRoles')
      .where('userId', '=', userId)
      .where('storeId', 'in', removed)
      .execute();
  }
  const added = [...target].filter((s) => !fromStoreIds.includes(s));
  const storeRoles = [...new Map(grants.map((g) => [g.id, g])).values()];
  await writeRoleGrants(db, tenantId, userId, storeRoles, added);
}

export function createUsersRouter(deps: ServerDeps) {
  const withTenant = createWithTenant(deps.forTenant);

  return (
    new Hono<AppEnv>()
      // ---- POST /v1/users (§5.4) ----
      .post('/', zJson(CreateUserReq), (c) =>
        withIdentityErrors(c, async () => {
          const body = c.req.valid('json');
          const t = deps.now();
          const tenantId = tenantIdFromContext(c);
          const userId = await withTenant(c, async (db) => {
            const acting = await resolveActingUser(c, db, deps.now());

            const newUserId =
              body.key === undefined
                ? uuidv7(t)
                : idOfRequest(['user', tenantId, acting.userId], body.key);
            const made = await db
              .selectFrom('users')
              .select('id')
              .where('id', '=', newUserId)
              .executeTakeFirst();
            // Asked again after its answer was lost: the person it made stands.
            if (made !== undefined) return newUserId;

            // Store-boundary (§5.4.3): the creator must hold auth.user_create in EVERY target store,
            // and each store must exist in this tenant.
            for (const storeId of body.storeIds) {
              const store = await db
                .selectFrom('stores')
                .select('id')
                .where('id', '=', storeId)
                .where('closedAt', 'is', null)
                .forShare()
                .executeTakeFirst();
              if (store === undefined) throw new ApiError('PERMISSION_DENIED');
              await requirePermission(db, {
                actor: acting,
                storeId,
                permissionId: PERM.userCreate,
              });
            }

            // Roles must exist in this tenant. An owner role (tenant-wide, or with power over other
            // accounts) needs a tenant admin: this is what stops a store_owner from minting a
            // main_owner or another store_owner (§5.4.2 tenant-grant rule, widened 2026-10-27).
            const roles = await loadRoles(db, body.roleIds);
            if (await rolesConferOwnerPowers(db, roles)) {
              await requireTenantAdmin(db, acting, TENANT_ADMIN_PERMISSION);
            }
            if (body.pinVerifier !== null) {
              assertPlausibleAsOf(body.pinVerifier.asOf, t, ['pinVerifier'], undefined);
            }
            await enforceUsersQuota(deps, tenantId, t);

            const passwordVerifier =
              body.password !== null ? await deps.passwordKdf.createVerifier(body.password) : null;

            try {
              await db
                .insertInto('users')
                .values({
                  id: newUserId,
                  tenantId,
                  name: body.name,
                  loginIdentifier: body.loginIdentifier,
                  passwordVerifier,
                  status: 'active',
                  isSystem: false,
                  createdAt: BigInt(t),
                  createdBy: acting.userId,
                })
                .execute();
            } catch (err) {
              // The login_identifier UNIQUE index is GLOBAL (not RLS-subject) — a cross-tenant
              // collision surfaces here as a unique violation.
              if (isUniqueViolation(err)) throw new IdentityError('LOGIN_IDENTIFIER_TAKEN');
              throw err;
            }

            for (const storeId of body.storeIds) {
              await db
                .insertInto('userStores')
                .values({ userId: newUserId, storeId, tenantId, joinedAt: BigInt(t) })
                .execute();
            }
            await chatStaffChanged(db, {
              tenantId,
              userId: newUserId,
              joined: body.storeIds,
              alsoAt: [],
              account: false,
            });
            await writeRoleGrants(db, tenantId, newUserId, roles, body.storeIds);
            if (body.pinVerifier !== null) {
              await writeVerifier(db, tenantId, newUserId, body.pinVerifier);
            }

            await appendAudit(db, tenantId, {
              actorUserId: acting.userId,
              action: 'user.created',
              entityType: 'user',
              entityId: newUserId,
              after: {
                name: body.name,
                loginIdentifier: body.loginIdentifier,
                storeIds: body.storeIds,
                roleIds: body.roleIds,
                // password + pinVerifier are stripped by the audit redactor.
                password: body.password,
                pinVerifier: body.pinVerifier,
              },
              at: t,
            });

            return newUserId;
          });

          announceDirectoryChange(deps, tenantId);
          return c.json({ userId }, 201);
        }),
      )

      // ---- GET /v1/users/workplaces: where people work, before moving someone ----
      // A device's directory holds its own store's people only. Lists whom the PATCH below would let
      // this person move, so every choice offered is one the server takes. Asking is no decision
      // yet, so it needs no approval PIN.
      .get('/workplaces', (c) =>
        withIdentityErrors(c, async () => {
          const workplaces = await withTenant(c, async (db) => {
            const acting = await resolveActingUser(c, db, deps.now());
            const { storeIds: mine } = await storesGranting(db, {
              userId: acting.userId,
              tenantId: acting.tenantId,
              permissionId: PERM.userEdit,
            });
            if (mine.length === 0) {
              throw new PermissionDeniedError({
                actorUserId: acting.userId,
                permissionId: PERM.userEdit,
                scopeStoreId: null,
                reason: 'not_granted',
              });
            }
            const [stores, users, memberships, grants, mainOwner] = await Promise.all([
              db
                .selectFrom('stores')
                .select(['id', 'name', 'kind', 'closedAt'])
                .where('id', 'in', [...mine])
                .orderBy('id')
                .execute(),
              db
                .selectFrom('users')
                .select(['id', 'name'])
                .where('status', '=', 'active')
                .where('isSystem', '=', false)
                .execute(),
              db.selectFrom('userStores').select(['userId', 'storeId']).execute(),
              db
                .selectFrom('userRoles')
                .innerJoin('roles', 'roles.id', 'userRoles.roleId')
                .select(['userRoles.userId', 'roles.id', 'roles.scopeType'])
                .execute(),
              isTenantAdmin(db, acting.tenantId, acting.userId),
            ]);
            const ownerRoles = new Set<string>();
            for (const role of new Map(grants.map((grant) => [grant.id, grant])).values()) {
              if (await rolesConferOwnerPowers(db, [role])) ownerRoles.add(role.id);
            }
            const people = users.flatMap((user) => {
              const storeIds = memberships
                .filter((row) => row.userId === user.id)
                .map((row) => row.storeId);
              const roleIds = [
                ...new Set(grants.filter((row) => row.userId === user.id).map((row) => row.id)),
              ];
              const theirs =
                user.id !== acting.userId &&
                storeIds.length > 0 &&
                storeIds.every((storeId) => mine.includes(storeId)) &&
                (mainOwner || !roleIds.some((roleId) => ownerRoles.has(roleId)));
              return theirs ? [{ userId: user.id, name: user.name, roleIds, storeIds }] : [];
            });
            people.sort((a, b) => a.name.localeCompare(b.name));
            return {
              stores: stores.map(({ closedAt, ...store }) =>
                closedAt === null ? store : { ...store, closed: true },
              ),
              people,
            };
          });
          return c.json(workplaces);
        }),
      )

      // ---- PATCH /v1/users/:userId (§5.4) ----
      .patch('/:userId', zJson(UpdateUserReq), (c) =>
        withIdentityErrors(c, async () => {
          const targetUserId = c.req.param('userId');
          if (!LOWERCASE_UUID.test(targetUserId)) throw new ApiError('NOT_FOUND');
          const body = c.req.valid('json');
          const t = deps.now();
          const tenantId = tenantIdFromContext(c);
          await withTenant(c, async (db) => {
            const acting = await resolveActingUser(c, db, deps.now());
            const target = await lockTarget(db, targetUserId);

            // Editor must hold auth.user_edit for the target's current stores (and any new ones).
            const currentStores = await targetStoreIds(db, targetUserId);
            const scopeStores = new Set([...currentStores, ...(body.storeIds ?? [])]);
            await requirePermissionInStores(
              db,
              { actor: acting, permissionId: PERM.userEdit },
              scopeStores,
            );
            // Another owner is the main owner's to change (owner powers, above). Editing yourself is
            // not: your own grant changes still pass the role check below, so it cannot escalate.
            if (targetUserId !== acting.userId && (await holdsOwnerPowers(db, targetUserId))) {
              await requireTenantAdmin(db, acting, PERM.userEdit);
            }
            const roles = body.roleIds === undefined ? null : await loadRoles(db, body.roleIds);
            if (roles !== null && (await rolesConferOwnerPowers(db, roles))) {
              await requireTenantAdmin(db, acting, TENANT_ADMIN_PERMISSION);
            }
            await enforceUsersQuota(deps, tenantId, t);
            const roleIdsBefore = (
              await db
                .selectFrom('userRoles')
                .select('roleId')
                .distinct()
                .where('userId', '=', targetUserId)
                .execute()
            ).map((grant) => grant.roleId);

            const patch: { name?: string; photoMediaId?: string | null } = {};
            if (body.name !== undefined) patch.name = body.name;
            if (body.photoMediaId !== undefined) patch.photoMediaId = body.photoMediaId;
            if (Object.keys(patch).length > 0) {
              await db.updateTable('users').set(patch).where('id', '=', targetUserId).execute();
            }
            if (body.storeIds !== undefined) {
              // Each target store must exist in this tenant, and still be open to join.
              for (const storeId of body.storeIds) {
                const store = await db
                  .selectFrom('stores')
                  .select('closedAt')
                  .where('id', '=', storeId)
                  .forShare()
                  .executeTakeFirst();
                if (
                  store === undefined ||
                  (store.closedAt !== null && !currentStores.includes(storeId))
                ) {
                  throw new ApiError('PERMISSION_DENIED');
                }
              }
              // Leaving a store and coming back to one are noted while their grants still stand
              // (identity/departures.ts). A deactivated person's departures stay open.
              if (target.status === 'active') {
                await recordDepartures(db, {
                  tenantId,
                  userId: targetUserId,
                  storeIds: currentStores.filter((s) => !body.storeIds?.includes(s)),
                  at: t,
                });
                await closeDepartures(db, {
                  userId: targetUserId,
                  storeIds: body.storeIds.filter((s) => !currentStores.includes(s)),
                  at: t,
                });
              }
              // A store they stay at keeps when they joined it.
              await db
                .deleteFrom('userStores')
                .where('userId', '=', targetUserId)
                .where('storeId', 'not in', body.storeIds)
                .execute();
              for (const storeId of body.storeIds) {
                await db
                  .insertInto('userStores')
                  .values({ userId: targetUserId, storeId, tenantId, joinedAt: BigInt(t) })
                  .onConflict((row) => row.doNothing())
                  .execute();
              }
              await chatStaffChanged(db, {
                tenantId,
                userId: targetUserId,
                joined: body.storeIds.filter((s) => !currentStores.includes(s)),
                alsoAt: currentStores.filter((s) => !body.storeIds?.includes(s)),
                account: false,
              });
              if (roles === null) {
                await moveStoreGrants(db, tenantId, targetUserId, currentStores, body.storeIds);
              }
            }
            if (roles !== null) {
              // LAST_ADMIN_PROTECTED (§5.4.4) applies to taking the role away as much as to
              // deactivating: a tenant must always keep one active admin.
              if (
                (await isTenantAdmin(db, tenantId, targetUserId)) &&
                !roles.some((r) => r.scopeType === 'tenant') &&
                (await countActiveTenantAdmins(db, tenantId, { excludeUserId: targetUserId })) === 0
              ) {
                throw new IdentityError('LAST_ADMIN_PROTECTED');
              }
              // Work they did with their old roles that reaches the server only afterwards is the
              // owner's to take in, as a leaver's is: each store whose roles change keeps the old
              // ones as a membership that ended now and began again at once (departures.ts).
              if (target.status === 'active') {
                const staying = currentStores.filter((s) =>
                  (body.storeIds ?? currentStores).includes(s),
                );
                const before = await db
                  .selectFrom('userRoles')
                  .select(['roleId', 'storeId'])
                  .where('userId', '=', targetUserId)
                  .execute();
                const after = new Set(roles.map((role) => role.id));
                const changed = staying.filter((storeId) => {
                  const had = new Set(
                    before
                      .filter((grant) => grant.storeId === storeId || grant.storeId === null)
                      .map((grant) => grant.roleId),
                  );
                  return had.size !== after.size || [...had].some((id) => !after.has(id));
                });
                await recordDepartures(db, {
                  tenantId,
                  userId: targetUserId,
                  storeIds: changed,
                  at: t,
                });
                await closeDepartures(db, { userId: targetUserId, storeIds: changed, at: t });
              }
              await db.deleteFrom('userRoles').where('userId', '=', targetUserId).execute();
              await writeRoleGrants(
                db,
                tenantId,
                targetUserId,
                roles,
                body.storeIds ?? currentStores,
              );
            }

            await appendAudit(db, tenantId, {
              actorUserId: acting.userId,
              action: 'user.updated',
              entityType: 'user',
              entityId: targetUserId,
              // Only what was asked to change, so a field left alone never reads as changed.
              before: {
                name: body.name === undefined ? undefined : target.name,
                storeIds: body.storeIds === undefined ? undefined : currentStores,
                roleIds: body.roleIds === undefined ? undefined : roleIdsBefore,
              },
              after: {
                name: body.name,
                storeIds: body.storeIds,
                photoMediaId: body.photoMediaId,
                roleIds: body.roleIds,
              },
              at: t,
            });
          });

          announceDirectoryChange(deps, tenantId);
          return c.json({ userId: targetUserId });
        }),
      )

      // ---- POST /v1/users/:userId/deactivate (§5.4) ----
      .post('/:userId/deactivate', (c) =>
        withIdentityErrors(c, async () => {
          const targetUserId = c.req.param('userId');
          if (!LOWERCASE_UUID.test(targetUserId)) throw new ApiError('NOT_FOUND');
          const t = deps.now();
          const tenantId = tenantIdFromContext(c);
          const { blocked, blockedBy } = await withTenant(c, async (db) => {
            const acting = await resolveActingUser(c, db, deps.now());
            const target = await lockTarget(db, targetUserId);

            await requirePermissionInStores(
              db,
              { actor: acting, permissionId: PERM.userDeactivate },
              await targetStoreIds(db, targetUserId),
            );
            if (targetUserId !== acting.userId && (await holdsOwnerPowers(db, targetUserId))) {
              await requireTenantAdmin(db, acting, PERM.userDeactivate);
            }
            await enforceUsersQuota(deps, tenantId, t);

            // LAST_ADMIN_PROTECTED (§5.4.4): deactivating the sole active tenant admin → 409. Server
            // endpoint check only — no projection guard, no Conflict record.
            if (await isTenantAdmin(db, tenantId, targetUserId)) {
              const remaining = await countActiveTenantAdmins(db, tenantId, {
                excludeUserId: targetUserId,
              });
              if (remaining === 0) throw new IdentityError('LAST_ADMIN_PROTECTED');
            }

            // Each store they leave keeps when, and the roles they held there (departures.ts).
            if (target.status === 'active') {
              await recordDepartures(db, {
                tenantId,
                userId: targetUserId,
                storeIds: await targetStoreIds(db, targetUserId),
                at: t,
              });
            }
            await db
              .updateTable('users')
              .set({ status: 'deactivated' })
              .where('id', '=', targetUserId)
              .execute();
            await chatStaffChanged(db, {
              tenantId,
              userId: targetUserId,
              joined: [],
              alsoAt: await targetStoreIds(db, targetUserId),
              account: true,
            });
            await appendAudit(db, tenantId, {
              actorUserId: acting.userId,
              action: 'user.deactivated',
              entityType: 'user',
              entityId: targetUserId,
              before: { status: 'active' },
              after: { status: 'deactivated' },
              at: t,
            });

            // Their own phones are blocked with them, so the shop's data on them is erased the next
            // time they reach the server (blocked-wipe.ts). Deciding the person is gone is deciding
            // their phone is too; shared store devices are not theirs and stay.
            const personal = await db
              .selectFrom('devices')
              .select('id')
              .where('personalUserId', '=', targetUserId)
              .where('status', '=', 'active')
              .execute();
            const newly: string[] = [];
            for (const device of personal) {
              const outcome = await revokeDevice(db, {
                tenantId,
                deviceId: device.id,
                revokedBy: acting.userId,
                now: t,
              });
              if (outcome.kind === 'revoked' && outcome.newlyRevoked) newly.push(device.id);
            }
            return { blocked: newly, blockedBy: acting.userId };
          });

          // Post-commit, once per device, as the revoke endpoint does: their sockets close now.
          for (const deviceId of blocked) {
            await deps.revocationHooks.fire({ deviceId, tenantId, blockedBy });
          }
          announceDirectoryChange(deps, tenantId);
          return c.json({ userId: targetUserId, status: 'deactivated' });
        }),
      )

      // ---- GET /v1/users/:userId/unsynced-devices: asked before deactivating or moving someone ----
      // The store devices that may still hold their work not yet sent: every active shared device
      // of their stores with no live connection now, and when it last sent changes. The server
      // cannot see into an offline device, so this is all it can honestly say (owner decision
      // 2026-12-09); such work, once it arrives, waits in the owner's Perlu dicek (held-work.ts).
      // With them, the servisan, kasbon and unconfirmed cash they still hold at each store the asker may read.
      .get('/:userId/unsynced-devices', (c) =>
        withIdentityErrors(c, async () => {
          const targetUserId = c.req.param('userId');
          if (!LOWERCASE_UUID.test(targetUserId)) throw new ApiError('NOT_FOUND');
          const leaving = await withTenant(c, async (db) => {
            const acting = await resolveActingUser(c, db, deps.now());
            // Another business's person, or nobody: not found, as deactivating them would be.
            const target = await db
              .selectFrom('users')
              .select('id')
              .where('id', '=', targetUserId)
              .executeTakeFirst();
            if (target === undefined) throw new ApiError('NOT_FOUND');
            const stores = await targetStoreIds(db, targetUserId);
            // Asking is no decision yet: who may deactivate them at every one of their stores may
            // ask, without the PIN. A person in no store is only a tenant-wide holder's to ask about.
            const { tenantWide, storeIds: granted } = await storesGranting(db, {
              userId: acting.userId,
              tenantId: acting.tenantId,
              permissionId: PERM.userDeactivate,
            });
            const missing = stores.find((storeId) => !granted.includes(storeId));
            if (missing !== undefined || (stores.length === 0 && !tenantWide)) {
              throw new PermissionDeniedError({
                actorUserId: acting.userId,
                permissionId: PERM.userDeactivate,
                scopeStoreId: missing ?? null,
                reason: 'not_granted',
              });
            }
            if (stores.length === 0) return { devices: [], holds: [] };
            const holds = await stillHeld(db, acting, targetUserId, stores);
            const rows = await db
              .selectFrom('devices')
              .select(['id', 'storeId', 'name', 'lastSyncAt', 'lastSeenAt'])
              .where('storeId', 'in', stores)
              .where('status', '=', 'active')
              .where('kind', '=', 'member')
              .where('personalUserId', 'is', null)
              .execute();
            const devices = rows
              .filter((row) => !deps.realtimeHub.isConnected(row.id))
              .map((row) => {
                const seen = [row.lastSyncAt, row.lastSeenAt]
                  .filter((at) => at !== null)
                  .map(Number);
                return {
                  deviceId: row.id,
                  storeId: row.storeId,
                  name: row.name,
                  lastContactAt: seen.length === 0 ? null : Math.max(...seen),
                };
              })
              .sort((a, b) => (a.lastContactAt ?? 0) - (b.lastContactAt ?? 0));
            return { devices, holds };
          });
          return c.json(leaving);
        }),
      )

      // ---- POST /v1/users/:userId/reactivate (§5.4) ----
      .post('/:userId/reactivate', (c) =>
        withIdentityErrors(c, async () => {
          const targetUserId = c.req.param('userId');
          if (!LOWERCASE_UUID.test(targetUserId)) throw new ApiError('NOT_FOUND');
          const t = deps.now();
          const tenantId = tenantIdFromContext(c);
          await withTenant(c, async (db) => {
            const acting = await resolveActingUser(c, db, deps.now());
            await lockTarget(db, targetUserId);
            await requirePermissionInStores(
              db,
              { actor: acting, permissionId: PERM.userDeactivate },
              await targetStoreIds(db, targetUserId),
            );
            if (targetUserId !== acting.userId && (await holdsOwnerPowers(db, targetUserId))) {
              await requireTenantAdmin(db, acting, PERM.userDeactivate);
            }
            await enforceUsersQuota(deps, tenantId, t);
            await closeDepartures(db, {
              userId: targetUserId,
              storeIds: await targetStoreIds(db, targetUserId),
              at: t,
            });
            await db
              .updateTable('users')
              .set({ status: 'active' })
              .where('id', '=', targetUserId)
              .execute();
            await chatStaffChanged(db, {
              tenantId,
              userId: targetUserId,
              joined: [],
              alsoAt: await targetStoreIds(db, targetUserId),
              account: true,
            });
            await appendAudit(db, tenantId, {
              actorUserId: acting.userId,
              action: 'user.reactivated',
              entityType: 'user',
              entityId: targetUserId,
              before: { status: 'deactivated' },
              after: { status: 'active' },
              at: t,
            });
          });

          announceDirectoryChange(deps, tenantId);
          return c.json({ userId: targetUserId, status: 'active' });
        }),
      )

      // ---- POST /v1/users/:userId/pin-verifier (§5.4): device token + X-Acting-User ----
      .post('/:userId/pin-verifier', zJson(PutPinVerifierReq), (c) =>
        withIdentityErrors(c, async () => {
          const targetUserId = c.req.param('userId');
          if (!LOWERCASE_UUID.test(targetUserId)) throw new ApiError('NOT_FOUND');
          const body = c.req.valid('json');
          const t = deps.now();
          const tenantId = tenantIdFromContext(c);
          // pin-verifier is device-token only (§4.5: control session "—").
          const device = c.get('device');
          if (device === undefined) throw new ApiError('AUTH_TOKEN_INVALID');

          const applied = await withTenant(c, async (db) => {
            const acting =
              (await provenActingUser(c, db, t)) ??
              (await firstPinActor(c, db, targetUserId, device.deviceId, t));
            await lockTarget(db, targetUserId);

            // Own change → auth.pin_change, the same permission its pushed op declares (so a
            // deactivated user cannot set one either); reset of another user → auth.user_reset_pin
            // (+ the owner-target rule, enforced here as defense-in-depth in addition to the op-push
            // validation in oplog/steps/scope.ts).
            if (targetUserId === acting.userId) {
              await requirePermission(db, {
                actor: acting,
                storeId: acting.deviceStoreId,
                permissionId: PERM.pinChange,
              });
            } else {
              await requirePermission(db, {
                actor: acting,
                storeId: acting.deviceStoreId,
                permissionId: PERM.userResetPin,
              });
              for (const storeId of await targetStoreIds(db, targetUserId)) {
                if (
                  !(await hasPermission(db, {
                    userId: acting.userId,
                    tenantId,
                    storeId,
                    permissionId: PERM.userResetPin,
                  }))
                ) {
                  throw new PermissionDeniedError({
                    actorUserId: acting.userId,
                    permissionId: PERM.userResetPin,
                    scopeStoreId: storeId,
                    reason: 'restriction_violated',
                  });
                }
              }
              // Owner powers: an owner's PIN is the main owner's to reset (§6.6, widened from
              // main_owner targets 2026-10-28). The online mirror of the op-push rule (that path
              // audits via device_anomalies); declared here so the denial lands in the FR-1045 trail.
              if (!(await mayManageOwnerPin(db, tenantId, acting.userId, targetUserId))) {
                throw new PermissionDeniedError({
                  actorUserId: acting.userId,
                  permissionId: PERM.userResetPin,
                  scopeStoreId: acting.deviceStoreId,
                  reason: 'restriction_violated',
                });
              }
            }
            assertPlausibleAsOf(body.verifier.asOf, t, ['verifier'], device.deviceId);
            await enforceUsersQuota(deps, tenantId, t);

            // Greatest-asOf merge (§5.3): a stale POST is a no-op (idempotent convergence).
            const stored = await db
              .selectFrom('userPinVerifiers')
              .select(['asOfTimestamp', 'asOfDeviceId', 'asOfSeq'])
              .where('userId', '=', targetUserId)
              .executeTakeFirst();
            if (stored !== undefined) {
              const storedAsOf: CanonicalRef = {
                timestamp: Number(stored.asOfTimestamp),
                deviceId: stored.asOfDeviceId,
                seq: Number(stored.asOfSeq),
              };
              if (!isNewer(body.verifier.asOf, storedAsOf)) return false;
            }

            await writeVerifier(db, tenantId, targetUserId, body.verifier);
            // A new PIN ends the person sessions the old one opened, except the one of the person
            // changing their own PIN here, who just proved it.
            await endPersonSessionsOf(db, {
              userId: targetUserId,
              now: t,
              ...(acting.userId === targetUserId ? { keepDeviceId: device.deviceId } : {}),
            });
            await appendAudit(db, tenantId, {
              actorUserId: acting.userId,
              action: 'pin_verifier.replaced',
              entityType: 'pin_verifier',
              entityId: targetUserId,
              after: { verifierRef: body.verifierRef, verifier: body.verifier },
              at: t,
            });
            return true;
          });

          // A stale verifier changed nothing, so nobody needs to pull.
          if (applied) {
            announceDirectoryChange(deps, tenantId);
            deps.deliveryDispatcher.dispatch(() =>
              sendAccountNews(deps.pushDelivery, {
                tenantId,
                kind: 'pinChanged',
                userId: targetUserId,
                deviceId: device.deviceId,
              }),
            );
          }
          return c.json({ userId: targetUserId, applied });
        }),
      )

      // ---- POST /v1/users/:userId/forgotten-pin: the main owner's way back in (owner decision
      // 2026-12-27). Only their account password, and only from the phone or browser set up as
      // theirs; the other owners are told at once. ----
      .post('/:userId/forgotten-pin', zJson(ForgottenPinReq), (c) =>
        withIdentityErrors(c, async () => {
          const targetUserId = c.req.param('userId');
          if (!LOWERCASE_UUID.test(targetUserId)) throw new ApiError('NOT_FOUND');
          const { password, verifier: material } = c.req.valid('json');
          const t = deps.now();
          const tenantId = tenantIdFromContext(c);
          const device = c.get('device');
          if (device === undefined) throw new ApiError('AUTH_TOKEN_INVALID');
          const asOf = await withTenant(c, async (db) => {
            const phone = await personalPhoneOf(db, device.deviceId);
            if (phone?.personalUserId !== targetUserId) throw new ApiError('PERMISSION_DENIED');
            const { status } = await lockTarget(db, targetUserId);
            if (status !== 'active' || !(await isTenantAdmin(db, tenantId, targetUserId))) {
              throw new ApiError('PERMISSION_DENIED');
            }
            await requireAccountPassword(deps, db, targetUserId, password, t);
            const stored = await db
              .selectFrom('userPinVerifiers')
              .select('asOfTimestamp')
              .where('userId', '=', targetUserId)
              .executeTakeFirst();
            // Newer than the PIN it replaces, also one made on a device whose clock runs ahead.
            const verifier = {
              ...material,
              asOf: {
                timestamp: Math.max(t, Number(stored?.asOfTimestamp ?? 0) + 1),
                deviceId: NIL_DEVICE_ID,
                seq: 0,
              },
            };
            await writeVerifier(db, tenantId, targetUserId, verifier);
            await endPersonSessionsOf(db, { userId: targetUserId, now: t });
            await appendAudit(db, tenantId, {
              actorUserId: targetUserId,
              action: 'pin_verifier.replaced',
              entityType: 'pin_verifier',
              entityId: targetUserId,
              after: { proof: 'password', verifier },
              at: t,
            });
            return verifier.asOf;
          });
          announceDirectoryChange(deps, tenantId);
          deps.deliveryDispatcher.dispatch(() =>
            sendAccountNews(deps.pushDelivery, {
              tenantId,
              kind: 'pinRecovered',
              userId: targetUserId,
              deviceId: device.deviceId,
            }),
          );
          return c.json({ userId: targetUserId, asOf } satisfies ForgottenPinAnswer);
        }),
      )

      // ---- GET /v1/users/:userId/approval-pin: whether one's own is set, so setting it up offers
      // "the current one" as a proof only when there is one, and whether this phone is one the person
      // set up as their own, where it takes no proof. Nobody learns another's. ----
      .get('/:userId/approval-pin', (c) =>
        withIdentityErrors(c, async () => {
          const targetUserId = c.req.param('userId');
          if (!LOWERCASE_UUID.test(targetUserId)) throw new ApiError('NOT_FOUND');
          const t = deps.now();
          const set = await withTenant(c, async (db) => {
            const acting = await provenActingUser(c, db, t);
            if (acting === null) throw new IdentityError('ACTING_USER_INVALID');
            if (acting.userId !== targetUserId) throw new ApiError('PERMISSION_DENIED');
            const phone = await personalPhoneOf(db, requireDevice(c).deviceId);
            return {
              set: await hasApprovalPin(db, targetUserId),
              ownPhone: setUpAsOwn(phone, targetUserId),
            };
          });
          return c.json({ userId: targetUserId, ...set });
        }),
      )

      // ---- PUT /v1/users/:userId/approval-pin: one's own, with its proof (auth/approval-pins.ts) ----
      .put('/:userId/approval-pin', zJson(zSetApprovalPinRequest), (c) =>
        withIdentityErrors(c, async () => {
          const targetUserId = c.req.param('userId');
          if (!LOWERCASE_UUID.test(targetUserId)) throw new ApiError('NOT_FOUND');
          const body = c.req.valid('json');
          const t = deps.now();
          const tenantId = tenantIdFromContext(c);
          const device = c.get('device');
          if (device === undefined) throw new ApiError('AUTH_TOKEN_INVALID');
          await withTenant(c, async (db) => {
            const acting = await provenActingUser(c, db, t);
            if (acting === null) throw new IdentityError('ACTING_USER_INVALID');
            // Nobody sets another's: an owner confirms one, or clears a forgotten one.
            if (acting.userId !== targetUserId) throw new ApiError('PERMISSION_DENIED');
            await requireApprovalPinProof(deps, db, {
              tenantId,
              device,
              userId: targetUserId,
              proof: body.proof,
              now: t,
            });
            await requireUsableApprovalPin(db, deps.serverCrypto, targetUserId, body.pin);
            await storeApprovalPin(db, deps.serverCrypto, {
              tenantId,
              userId: targetUserId,
              pin: body.pin,
              setBy: body.proof?.kind === 'owner' ? body.proof.userId : targetUserId,
              now: t,
              salt: randomBytes(16),
            });
            // Decisions proven with the old one end with it.
            await endPersonSessionsOf(db, { userId: targetUserId, now: t, decisionsOnly: true });
            await appendAudit(db, tenantId, {
              actorUserId: acting.userId,
              action: 'approval_pin.set',
              entityType: 'approval_pin',
              entityId: targetUserId,
              after: {
                proof: body.proof?.kind ?? 'own_phone',
                ...(body.proof?.kind === 'owner' ? { confirmedBy: body.proof.userId } : {}),
              },
              at: t,
            });
          });
          return c.json({ userId: targetUserId });
        }),
      )

      // ---- POST /v1/users/:userId/approval-pin/clear: an owner clears a forgotten one ----
      .post('/:userId/approval-pin/clear', zJson(zClearApprovalPinRequest), (c) =>
        withIdentityErrors(c, async () => {
          const targetUserId = c.req.param('userId');
          if (!LOWERCASE_UUID.test(targetUserId)) throw new ApiError('NOT_FOUND');
          const body = c.req.valid('json');
          const t = deps.now();
          const tenantId = tenantIdFromContext(c);
          await withTenant(c, async (db) => {
            const acting = await provenActingUser(c, db, t);
            if (acting === null) throw new IdentityError('ACTING_USER_INVALID');
            if (acting.userId === targetUserId) throw new ApiError('PERMISSION_DENIED');
            const target = await db
              .selectFrom('users')
              .select('id')
              .where('id', '=', targetUserId)
              .executeTakeFirst();
            if (target === undefined) throw new ApiError('NOT_FOUND');
            await requirePermissionInStores(
              db,
              { actor: acting, permissionId: PERM.userResetPin },
              await targetStoreIds(db, targetUserId),
            );
            // Another owner's is the main owner's to clear, as their sign-in PIN is.
            if (!(await mayManageOwnerPin(db, tenantId, acting.userId, targetUserId))) {
              throw new PermissionDeniedError({
                actorUserId: acting.userId,
                permissionId: PERM.userResetPin,
                scopeStoreId: acting.deviceStoreId,
                reason: 'restriction_violated',
              });
            }
            // A decision, so proven as one: by the owner's own approval PIN.
            if (!(await approvalPinMatches(deps, db, acting.userId, body.pin, t))) {
              throw new ApiError('AUTH_INVALID_CREDENTIALS');
            }
            await clearApprovalPin(db, targetUserId);
            await endPersonSessionsOf(db, { userId: targetUserId, now: t, decisionsOnly: true });
            await appendAudit(db, tenantId, {
              actorUserId: acting.userId,
              action: 'approval_pin.cleared',
              entityType: 'approval_pin',
              entityId: targetUserId,
              at: t,
            });
          });
          return c.json({ userId: targetUserId });
        }),
      )
  );
}

/**
 * What setting one's own approval PIN takes, beyond being signed in (auth/approval-pins.ts): the
 * person's own phone, the current approval PIN, the account password, or an owner's approval PIN
 * confirming it. Throws AUTH_INVALID_CREDENTIALS when the proof fails, PERMISSION_DENIED when there
 * is none or the confirming owner may not confirm it.
 */
async function requireApprovalPinProof(
  deps: ServerDeps,
  db: TenantDb,
  params: {
    tenantId: string;
    device: { readonly deviceId: string; readonly storeId: string | null };
    userId: string;
    proof: SetApprovalPinRequest['proof'];
    now: number;
  },
): Promise<void> {
  const { proof, userId, now } = params;
  const phone = await personalPhoneOf(db, params.device.deviceId);
  if (proof === undefined) {
    // Only on a phone the person set up as their own: whoever set one up for them holds it until
    // it is handed over, and must not choose the approval PIN that decisions are signed with.
    if (!setUpAsOwn(phone, userId)) throw new ApiError('PERMISSION_DENIED');
    return;
  }
  if (proof.kind === 'current') {
    if (!(await approvalPinMatches(deps, db, userId, proof.pin, now))) {
      throw new ApiError('AUTH_INVALID_CREDENTIALS');
    }
    return;
  }
  if (proof.kind === 'password') {
    await requireAccountPassword(deps, db, userId, proof.password, now);
    return;
  }
  // An owner confirms it on the spot: one who works here, with owner powers over this person, and
  // not the one who set this phone up for them.
  if (
    proof.userId === userId ||
    (phone?.personalUserId === userId && phone.enrolledBy === proof.userId) ||
    !(await usableOnDevice(db, params.device, proof.userId)) ||
    !(await holdsOwnerPowers(db, proof.userId)) ||
    !(await mayManageOwnerPin(db, params.tenantId, proof.userId, userId))
  ) {
    throw new ApiError('PERMISSION_DENIED');
  }
  if (!(await approvalPinMatches(deps, db, proof.userId, proof.pin, now))) {
    throw new ApiError('AUTH_INVALID_CREDENTIALS');
  }
}

/** Throws AUTH_INVALID_CREDENTIALS unless `password` is theirs. Everything that asks shares the tries. */
async function requireAccountPassword(
  deps: ServerDeps,
  db: TenantDb,
  userId: string,
  password: string,
  now: number,
): Promise<void> {
  const { limit, windowMs } = IDENTITY_LIMITS.passwordPerUserDay;
  const key = `account-password:${userId}`;
  enforce(await deps.identityRateStore.hit(key, limit, windowMs, now));
  const row = await db
    .selectFrom('users')
    .select('passwordVerifier')
    .where('id', '=', userId)
    .executeTakeFirst();
  const verifier = row?.passwordVerifier ?? null;
  if (verifier === null || !(await verifyPassword(password, verifier))) {
    throw new ApiError('AUTH_INVALID_CREDENTIALS');
  }
  await deps.identityRateStore.refund(key, windowMs, now);
}

/** Whose own phone a device is, and who set it up; null for an unknown device. */
async function personalPhoneOf(
  db: TenantDb,
  deviceId: string,
): Promise<{ readonly personalUserId: string | null; readonly enrolledBy: string | null } | null> {
  const row = await db
    .selectFrom('devices')
    .select(['personalUserId', 'enrolledBy'])
    .where('id', '=', deviceId)
    .executeTakeFirst();
  return row ?? null;
}

/** Whether `userId` set this phone up as their own (no proof needed for their approval PIN there). */
function setUpAsOwn(
  phone: { readonly personalUserId: string | null; readonly enrolledBy: string | null } | null,
  userId: string,
): boolean {
  return phone !== null && phone.personalUserId === userId && phone.enrolledBy === userId;
}

/** Upsert a user's PIN verifier row from a validated PinVerifier. */
async function writeVerifier(
  db: TenantDb,
  tenantId: string,
  userId: string,
  verifier: PutPinVerifierReq['verifier'],
): Promise<void> {
  // The row shape lives in ONE place (task 208) — the harness lane seeds the same row to stand up the
  // emulator's on-device unlock, and an inline copy here would let the two drift silently.
  const row = buildPinVerifierRow(verifier, { userId, tenantId });
  await db
    .insertInto('userPinVerifiers')
    .values(row)
    .onConflict((oc) =>
      oc.column('userId').doUpdateSet({
        salt: row.salt,
        params: row.params,
        hash: row.hash,
        asOfTimestamp: row.asOfTimestamp,
        asOfDeviceId: row.asOfDeviceId,
        asOfSeq: row.asOfSeq,
      }),
    )
    .execute();
}

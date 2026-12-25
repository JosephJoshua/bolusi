// A sign-in for the web back office (owner decision 2026-12-13): an owner gives a Manajer or
// bookkeeper an account name and a first password, with which they ask for a browser of their own
// (routes/device-requests.ts). Taking it away ends the browsers it opened.
//
//   GET  /v1/users/:userId/web-login        → { loginIdentifier: string | null }
//   PUT  /v1/users/:userId/web-login        set the account name and password
//   POST /v1/users/:userId/web-login/clear  take it away, and block the browsers it registered
//
// Whoever may reset the person's PIN may do this, and an owner's is the main owner's (the same rule
// as a PIN reset). Unlike a sign-in PIN, a password signs in somewhere that proves the person's
// decisions (and can set their approval PIN), so setting or taking one away is itself a decision: on
// a shared device it takes the approval PIN. Nobody sets their own here; their own password changes
// with POST /v1/auth/password.
import type { TenantDb } from '@bolusi/db-server';
import { PutWebLoginReq } from '@bolusi/schemas';
import { Hono, type Context } from 'hono';
import { sql } from 'kysely';

import { resolveActingUser, type ActingUser } from '../auth/acting-user.js';
import { mayManageOwnerPin, requirePermissionInStores } from '../auth/permissions.js';
import { isUniqueViolation } from '../db-errors.js';
import type { ServerDeps } from '../deps.js';
import type { AppEnv } from '../env.js';
import { ApiError } from '../errors.js';
import { appendAudit } from '../identity/audit.js';
import { PermissionDeniedError } from '../identity/denial-audit.js';
import { IdentityError, withIdentityErrors } from '../identity/errors.js';
import { PERM } from '../identity/permissions.js';
import { revokeDevice } from '../identity/revocation.js';
import { zJson } from '../middleware/validator-hook.js';
import { announceDirectoryChange } from '../realtime/announce.js';
import { createWithTenant, tenantIdFromContext } from '../tenant.js';

const LOWERCASE_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

function targetOf(c: Context<AppEnv>): string {
  const userId = c.req.param('userId');
  if (userId === undefined || !LOWERCASE_UUID.test(userId)) throw new ApiError('NOT_FOUND');
  return userId;
}

/**
 * Throws unless `acting` may manage `targetUserId`'s sign-in; a change to it also needs the acting
 * owner's decisions proven (DECISION_PIN_REQUIRED on a shared device with a sign-in session only).
 */
async function authorize(
  db: TenantDb,
  acting: ActingUser,
  targetUserId: string,
  changes: boolean,
): Promise<void> {
  const target = await db
    .selectFrom('users')
    .select(['id', 'isSystem'])
    .where('id', '=', targetUserId)
    .executeTakeFirst();
  if (target === undefined || target.isSystem) throw new ApiError('NOT_FOUND');
  if (targetUserId === acting.userId) throw new ApiError('PERMISSION_DENIED');
  const stores = await db
    .selectFrom('userStores')
    .select('storeId')
    .where('userId', '=', targetUserId)
    .execute();
  await requirePermissionInStores(
    db,
    { actor: acting, permissionId: PERM.userResetPin },
    stores.map((row) => row.storeId),
  );
  if (!(await mayManageOwnerPin(db, acting.tenantId, acting.userId, targetUserId))) {
    throw new PermissionDeniedError({
      actorUserId: acting.userId,
      permissionId: PERM.userResetPin,
      scopeStoreId: acting.deviceStoreId,
      reason: 'restriction_violated',
    });
  }
  if (changes && !acting.provesDecisions) {
    throw new ApiError('DECISION_PIN_REQUIRED', { permissionId: PERM.userResetPin });
  }
}

export function createWebLoginRouter(deps: ServerDeps) {
  const withTenant = createWithTenant(deps.forTenant);

  return new Hono<AppEnv>()
    .get('/:userId/web-login', (c) =>
      withIdentityErrors(c, async () => {
        const userId = targetOf(c);
        const loginIdentifier = await withTenant(c, async (db) => {
          const acting = await resolveActingUser(c, db, deps.now());
          await authorize(db, acting, userId, false);
          const row = await db
            .selectFrom('users')
            .select(['loginIdentifier', 'passwordVerifier'])
            .where('id', '=', userId)
            .executeTakeFirstOrThrow();
          return row.passwordVerifier === null ? null : row.loginIdentifier;
        });
        return c.json({ loginIdentifier });
      }),
    )

    .put('/:userId/web-login', zJson(PutWebLoginReq), (c) =>
      withIdentityErrors(c, async () => {
        const userId = targetOf(c);
        const body = c.req.valid('json');
        const t = deps.now();
        const tenantId = tenantIdFromContext(c);
        await withTenant(c, async (db) => {
          const acting = await resolveActingUser(c, db, t);
          await authorize(db, acting, userId, true);
          const passwordVerifier = await deps.passwordKdf.createVerifier(body.password);
          try {
            await db
              .updateTable('users')
              .set({ loginIdentifier: body.loginIdentifier, passwordVerifier })
              .where('id', '=', userId)
              .execute();
          } catch (err) {
            // The account name is unique across every business (api/02-auth §2).
            if (isUniqueViolation(err)) throw new IdentityError('LOGIN_IDENTIFIER_TAKEN');
            throw err;
          }
          await appendAudit(db, tenantId, {
            actorUserId: acting.userId,
            action: 'web_login.set',
            entityType: 'user',
            entityId: userId,
            // The password is stripped by the audit redactor.
            after: { loginIdentifier: body.loginIdentifier, password: body.password },
            at: t,
          });
        });
        return c.json({ userId });
      }),
    )

    .post('/:userId/web-login/clear', (c) =>
      withIdentityErrors(c, async () => {
        const userId = targetOf(c);
        const t = deps.now();
        const tenantId = tenantIdFromContext(c);
        const { blocked, blockedBy } = await withTenant(c, async (db) => {
          const acting = await resolveActingUser(c, db, t);
          await authorize(db, acting, userId, true);
          await db
            .updateTable('users')
            .set({ loginIdentifier: null, passwordVerifier: null })
            .where('id', '=', userId)
            .execute();
          // A sign-in already given out ends with it.
          await db
            .updateTable('controlSessions')
            .set({ revokedAt: BigInt(t) })
            .where('userId', '=', userId)
            .where('revokedAt', 'is', null)
            .execute();
          // So do the browsers it opened, requests still waiting, and approved ones the browser has
          // not collected yet (the claim reads the request locked, so it sees the refusal).
          await db
            .updateTable('deviceRequests')
            .set({ status: 'refused', decidedBy: acting.userId, decidedAt: BigInt(t) })
            .where('userId', '=', userId)
            .where((eb) =>
              eb.or([
                eb('status', '=', 'pending'),
                eb.and([eb('status', '=', 'approved'), eb('registeredAt', 'is', null)]),
              ]),
            )
            .execute();
          const registered = await db
            .selectFrom('deviceRequests')
            .select('deviceId')
            .where('userId', '=', userId)
            .where('registeredAt', 'is not', null)
            .execute();
          // A browser the person set up themselves (a peer owner, or a role that sets devices up)
          // came through no request: it is known by its enrolment, as a web device of theirs.
          const enrolled = await db
            .selectFrom('identityAudit')
            .select('entityId')
            .where('action', '=', 'device.enrolled')
            .where('entityType', '=', 'device')
            .where(sql<string>`after->>'platform'`, '=', 'web')
            .where(sql<string>`after->>'personalUserId'`, '=', userId)
            .execute();
          const browsers = new Set([
            ...registered.map((row) => row.deviceId),
            ...enrolled.flatMap((row) => (row.entityId === null ? [] : [row.entityId])),
          ]);
          const newlyBlocked: string[] = [];
          for (const deviceId of browsers) {
            const outcome = await revokeDevice(db, {
              tenantId,
              deviceId,
              revokedBy: acting.userId,
              now: t,
            });
            if (outcome.kind !== 'not_found' && outcome.newlyRevoked) newlyBlocked.push(deviceId);
          }
          await appendAudit(db, tenantId, {
            actorUserId: acting.userId,
            action: 'web_login.cleared',
            entityType: 'user',
            entityId: userId,
            after: { blockedDevices: newlyBlocked },
            at: t,
          });
          return { blocked: newlyBlocked, blockedBy: acting.userId };
        });
        for (const deviceId of blocked) {
          await deps.revocationHooks.fire({ deviceId, tenantId, blockedBy });
        }
        if (blocked.length > 0) announceDirectoryChange(deps, tenantId);
        return c.json({ userId, blockedDevices: blocked.length });
      }),
    );
}

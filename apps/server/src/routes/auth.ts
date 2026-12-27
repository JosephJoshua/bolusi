// Auth/identity sub-router (api/02-auth §4.2 login, §5.4 password). `POST /v1/auth/login` is the
// only bearer-exempt route (api/00 §1, §3); it resolves the tenant through the D14 cross-tenant
// lookup, runs the KDF (real or dummy) unconditionally so unknown-identifier and wrong-password
// are indistinguishable, and mints a hashed-at-rest control session.
import { Hono } from 'hono';

import type { ServerDeps } from '../deps.js';
import type { AppEnv } from '../env.js';
import { resolveActingUser } from '../auth/acting-user.js';
import {
  mintControlSession,
  refuseOpenDeviceRequests,
  revokeControlSessions,
} from '../auth/control-sessions.js';
import { storesGranting } from '../auth/permissions.js';
import { appendAudit } from '../identity/audit.js';
import { IdentityError, withIdentityErrors } from '../identity/errors.js';
import { PERM } from '../identity/permissions.js';
import { enforce, IDENTITY_LIMITS } from '../identity/rate-limits.js';
import { personalDeviceChoices, type PersonalChoice } from '../identity/personal-devices.js';
import {
  DeviceClaimReq,
  LoginReq,
  PasswordChangeReq,
  type DevicePlatform,
  type DeviceRequestRes,
  type LoginRes,
} from '@bolusi/schemas';
import { sha256Hex } from '../crypto/index.js';
import { ApiError } from '../errors.js';
import {
  purgeExpiredIdempotency,
  runIdempotent,
  type StoredResponse,
} from '../identity/idempotency.js';
import { registerDevice } from '../identity/register-device.js';
import { sendAccountNews } from '../push/fanout.js';
import { claimHashOf } from './device-requests.js';
import { ipRateKey } from '../middleware/rate-limit.js';
import { zJson } from '../middleware/validator-hook.js';
import { createWithTenant, tenantIdFromContext } from '../tenant.js';

/**
 * An account name with its capitals made small, exactly as `auth_find_login_credential` does (A to Z
 * only, migration 0204): any wider folding here would give one account several counts of failures.
 */
function foldLoginName(name: string): string {
  return name.replace(/[A-Z]/g, (letter) => letter.toLowerCase());
}

export function createAuthRouter(deps: ServerDeps) {
  const withTenant = createWithTenant(deps.forTenant);

  return (
    new Hono<AppEnv>()
      .post('/login', zJson(LoginReq), (c) =>
        withIdentityErrors(c, async () => {
          const body = c.req.valid('json');
          const t = deps.now();

          // §9: 30 requests / IP / hour (pre-auth, per source IP).
          enforce(
            await deps.identityRateStore.hit(
              `login-ip:${ipRateKey(deps.clientIp(c))}`,
              IDENTITY_LIMITS.loginRequestsPerIp.limit,
              IDENTITY_LIMITS.loginRequestsPerIp.windowMs,
              t,
            ),
          );
          // §9: 5 failures / identifier / 15 min → locked. Each attempt reserves a failure slot
          // (one atomic count) BEFORE the password is checked, and a success hands it back. Checking first and
          // counting the failure after the KDF let concurrent wrong guesses all pass the check.
          // An account answers to its name in any capitals, so those share one count.
          const failKey = `login-fail:${foldLoginName(body.loginIdentifier)}`;
          enforce(
            await deps.identityRateStore.hit(
              failKey,
              IDENTITY_LIMITS.loginFailPerIdentifier.limit,
              IDENTITY_LIMITS.loginFailPerIdentifier.windowMs,
              t,
            ),
          );

          const cred = await deps.authDirectory.findLoginCredential(body.loginIdentifier);

          const fail = (): never => {
            throw new IdentityError('AUTH_INVALID_CREDENTIALS');
          };

          // Unknown identifier or a password-less user: run the DUMMY KDF anyway (no early return →
          // no enumeration oracle), then fail with the same body as a wrong password.
          if (cred === undefined || cred.passwordVerifier === null) {
            await deps.passwordKdf.runDummy(body.password);
            return fail();
          }

          const ok = await deps.passwordKdf.verify(body.password, cred.passwordVerifier);
          if (!ok || cred.status !== 'active') return fail();
          await deps.identityRateStore.refund(
            failKey,
            IDENTITY_LIMITS.loginFailPerIdentifier.windowMs,
            t,
          );

          // Success: mint the session + gather the store list, under the resolved tenant.
          const result = await deps.forTenant(cred.tenantId, async (db) => {
            const session = await mintControlSession(db, {
              tenantId: cred.tenantId,
              userId: cred.userId,
              now: t,
            });
            // The tenant's display name — the enrollment confirm step renders it (api/02-auth §4.2)
            // so the owner reads what they are binding to before the irreversible enroll POST. Read
            // here, not fabricated client-side: the wire carries the fact, never a guess (T-19).
            const tenant = await db
              .selectFrom('tenants')
              .select(['name'])
              .where('id', '=', cred.tenantId)
              .executeTakeFirstOrThrow();
            const user = await db
              .selectFrom('users')
              .select(['id', 'name'])
              .where('id', '=', cred.userId)
              .executeTakeFirstOrThrow();
            // Only the stores this user may enroll a phone into (§4.2 `LoginRes.stores`): an empty
            // list tells the wizard at its first step that this is not an owner, instead of after the
            // phone is named. The enroll route still checks the permission itself.
            const enrollable = await storesGranting(db, {
              tenantId: cred.tenantId,
              userId: cred.userId,
              permissionId: PERM.deviceEnroll,
            });
            const stores = (
              await db
                .selectFrom('userStores')
                .innerJoin('stores', 'stores.id', 'userStores.storeId')
                .select(['stores.id as id', 'stores.name as name'])
                .where('userStores.userId', '=', cred.userId)
                .where('stores.closedAt', 'is', null)
                .orderBy('stores.id')
                .execute()
            ).filter((store) => enrollable.storeIds.includes(store.id));
            // Their other stores, where they may only ask an owner for a browser of their own.
            const requestStores = (
              await db
                .selectFrom('userStores')
                .innerJoin('stores', 'stores.id', 'userStores.storeId')
                .select(['stores.id as id', 'stores.name as name'])
                .where('userStores.userId', '=', cred.userId)
                .where('stores.closedAt', 'is', null)
                .orderBy('stores.id')
                .execute()
            ).filter((store) => !enrollable.storeIds.includes(store.id));
            // Who each store's phones may be set up for as their own (permission-scoped sync).
            const people = new Map<string, readonly PersonalChoice[]>();
            for (const store of stores) {
              people.set(
                store.id,
                await personalDeviceChoices(db, cred.tenantId, store.id, cred.userId),
              );
            }
            await appendAudit(db, cred.tenantId, {
              actorUserId: cred.userId,
              action: 'auth.login',
              entityType: 'control_session',
              entityId: session.sessionId,
              after: { userId: cred.userId },
              at: t,
            });
            return { session, user, stores, requestStores, tenant, people };
          });

          const res: LoginRes = {
            controlSession: result.session.token,
            expiresAt: result.session.expiresAt,
            tenantId: cred.tenantId,
            tenantName: result.tenant.name,
            user: { id: result.user.id, name: result.user.name },
            stores: result.stores.map((s) => ({
              id: s.id,
              name: s.name,
              people: (result.people.get(s.id) ?? []).map((p) => ({ id: p.id, name: p.name })),
            })),
            requestStores: result.requestStores.map((s) => ({ id: s.id, name: s.name })),
          };
          return c.json(res);
        }),
      )
      // ---- POST /v1/auth/claim (no token): a browser collects its approved registration ----
      .post('/claim', zJson(DeviceClaimReq), (c) =>
        withIdentityErrors(c, async () => {
          const body = c.req.valid('json');
          const t = deps.now();
          const claimHash = claimHashOf(body.key);
          await deps.forTenant(body.tenantId, (db) =>
            purgeExpiredIdempotency(db, body.tenantId, t),
          );
          /** Whose browser this call set up; nobody's when it was already, or waits. */
          const setUpFor: string[] = [];
          const outcome = await deps.forTenant(
            body.tenantId,
            async (db): Promise<{ readonly status: number; readonly body: unknown }> => {
              const request = await db
                .selectFrom('deviceRequests')
                .innerJoin('stores', 'stores.id', 'deviceRequests.storeId')
                .select([
                  'deviceRequests.id as id',
                  'deviceRequests.status as status',
                  'deviceRequests.storeId as storeId',
                  'stores.name as storeName',
                  'deviceRequests.userId as userId',
                  'deviceRequests.deviceId as deviceId',
                  'deviceRequests.deviceName as deviceName',
                  'deviceRequests.signingKeyPublic as signingKeyPublic',
                  'deviceRequests.platform as platform',
                  'deviceRequests.decidedBy as decidedBy',
                ])
                .where('deviceRequests.claimHash', '=', claimHash)
                .where('deviceRequests.deviceId', '=', body.deviceId)
                // Locked: an owner clearing the web login meanwhile refuses it first or waits.
                .forUpdate('deviceRequests')
                .executeTakeFirst();
              // A wrong key, device or business all read the same: nothing to collect.
              if (request === undefined) throw new ApiError('NOT_FOUND');
              if (request.status !== 'approved' || request.decidedBy === null) {
                const res: DeviceRequestRes = {
                  requestId: request.id,
                  status: request.status as DeviceRequestRes['status'],
                };
                return { status: 200, body: res };
              }
              const approvedBy = request.decidedBy;
              // Collected once; a lost answer is sent again from the idempotency record for a day.
              const result = await runIdempotent(db, {
                tenantId: body.tenantId,
                endpoint: 'POST /v1/auth/claim',
                key: `claim:${claimHash}`,
                requestHash: sha256Hex(JSON.stringify(body)),
                now: t,
                execute: async () => {
                  // The person still works at that store, and still has their web sign-in.
                  const member = await db
                    .selectFrom('userStores')
                    .innerJoin('users', 'users.id', 'userStores.userId')
                    .select(['users.status', 'users.passwordVerifier'])
                    .where('userStores.userId', '=', request.userId)
                    .where('userStores.storeId', '=', request.storeId)
                    .executeTakeFirst();
                  if (
                    member === undefined ||
                    member.status !== 'active' ||
                    member.passwordVerifier === null
                  ) {
                    throw new ApiError('NOT_FOUND');
                  }
                  const res = await registerDevice(db, {
                    tenantId: body.tenantId,
                    store: { id: request.storeId, name: request.storeName },
                    deviceId: request.deviceId,
                    devicePublicKeyB64: request.signingKeyPublic,
                    deviceName: request.deviceName,
                    platform: request.platform as DevicePlatform,
                    enrolledBy: approvedBy,
                    personalUserId: request.userId,
                    now: t,
                  });
                  await db
                    .updateTable('deviceRequests')
                    .set({ registeredAt: BigInt(t) })
                    .where('id', '=', request.id)
                    .execute();
                  return { status: 201, body: res };
                },
              });
              if (!result.replay) setUpFor.push(request.userId);
              return result;
            },
          );
          for (const userId of setUpFor) {
            deps.deliveryDispatcher.dispatch(() =>
              sendAccountNews(deps.pushDelivery, {
                tenantId: body.tenantId,
                kind: 'phoneSetUp',
                userId,
                deviceId: body.deviceId,
              }),
            );
          }
          return c.json(outcome.body as object, outcome.status as 200 | 201);
        }),
      )
      // ---- POST /v1/auth/claim/withdraw (no token): the browser gives up waiting ----
      // Proven as collecting is: by the secret the browser asked with. It can only close its own
      // request, never one already collected.
      .post('/claim/withdraw', zJson(DeviceClaimReq), (c) =>
        withIdentityErrors(c, async () => {
          const body = c.req.valid('json');
          const t = deps.now();
          const res = await deps.forTenant(body.tenantId, async (db): Promise<DeviceRequestRes> => {
            const request = await db
              .selectFrom('deviceRequests')
              .select(['id', 'status', 'userId', 'storeId', 'registeredAt'])
              .where('claimHash', '=', claimHashOf(body.key))
              .where('deviceId', '=', body.deviceId)
              // Locked: an owner deciding meanwhile, or this browser collecting, goes first or waits.
              .forUpdate()
              .executeTakeFirst();
            // A wrong key, device or business all read the same: nothing to withdraw.
            if (request === undefined) throw new ApiError('NOT_FOUND');
            if (request.status === 'refused' || request.registeredAt !== null) {
              return {
                requestId: request.id,
                status: request.status as DeviceRequestRes['status'],
              };
            }
            // Closed as a refusal nobody decided: owners no longer see it and nothing collects it.
            await db
              .updateTable('deviceRequests')
              .set({ status: 'refused', decidedBy: null, decidedAt: BigInt(t) })
              .where('id', '=', request.id)
              .execute();
            await appendAudit(db, body.tenantId, {
              actorUserId: request.userId,
              action: 'device.request_withdrawn',
              entityType: 'device_request',
              entityId: request.id,
              after: { userId: request.userId, storeId: request.storeId },
              at: t,
            });
            return { requestId: request.id, status: 'refused' };
          });
          return c.json(res);
        }),
      )
      .post('/password', zJson(PasswordChangeReq), (c) =>
        withIdentityErrors(c, async () => {
          const body = c.req.valid('json');
          const t = deps.now();
          const tenantId = tenantIdFromContext(c);
          await deps.forTenant(tenantId, (db) => purgeExpiredIdempotency(db, tenantId, t));
          return withTenant(c, async (db) => {
            const acting = await resolveActingUser(c, db, deps.now());
            /** Whether `password` is theirs now: 5 / user / day of each kind of asking (§9). */
            const isTheirs = async (password: string, asking: string): Promise<boolean> => {
              enforce(
                await deps.identityRateStore.hit(
                  `${asking}:${acting.userId}`,
                  IDENTITY_LIMITS.passwordPerUserDay.limit,
                  IDENTITY_LIMITS.passwordPerUserDay.windowMs,
                  t,
                ),
              );
              const user = await db
                .selectFrom('users')
                .select(['passwordVerifier'])
                .where('id', '=', acting.userId)
                .executeTakeFirst();
              return (
                user !== undefined &&
                user.passwordVerifier !== null &&
                (await deps.passwordKdf.verify(password, user.passwordVerifier))
              );
            };
            const change = async (): Promise<StoredResponse> => {
              if (!(await isTheirs(body.currentPassword, 'password'))) {
                throw new IdentityError('AUTH_INVALID_CREDENTIALS');
              }
              const newVerifier = await deps.passwordKdf.createVerifier(body.newPassword);
              await db
                .updateTable('users')
                .set({ passwordVerifier: newVerifier })
                .where('id', '=', acting.userId)
                .execute();
              await revokeControlSessions(
                db,
                acting.userId,
                t,
                c.req.header('Authorization')?.replace(/^Bearer /i, ''),
              );
              await refuseOpenDeviceRequests(db, { userId: acting.userId }, acting.userId, t);
              await appendAudit(db, acting.tenantId, {
                actorUserId: acting.userId,
                action: 'password.changed',
                entityType: 'user',
                entityId: acting.userId,
                at: t,
              });
              return { status: 200, body: { userId: acting.userId } };
            };
            if (body.key !== undefined) {
              const key = `password:${acting.userId}:${body.key}`;
              const { replay } = await runIdempotent(db, {
                tenantId,
                endpoint: 'POST /v1/auth/password',
                key,
                // Never of the passwords: a plain hash of one kept here could be guessed.
                requestHash: sha256Hex(key),
                now: t,
                execute: change,
              });
              // Asked again after its answer was lost: done, while the new password is theirs.
              if (!replay || (await isTheirs(body.newPassword, 'password-again'))) {
                return c.json({ userId: acting.userId });
              }
            }
            await change();
            return c.json({ userId: acting.userId });
          });
        }),
      )
  );
}

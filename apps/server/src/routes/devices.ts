// Devices sub-router (api/02-auth §4.3 enroll, §5.2 bundle, §7 list/revoke/me, rename). Bearer-guarded by
// the app chain; the per-endpoint auth matrix (§4.5) is enforced here.
import type { TenantDb } from '@bolusi/db-server';
import { Hono } from 'hono';

import { resolveActingUser } from '../auth/acting-user.js';
import { requireDevice } from '../auth/principal.js';
import {
  type Actor,
  holdsOwnerPowers,
  isTenantAdmin,
  requirePermission,
  storesGranting,
} from '../auth/permissions.js';
import { sha256Hex } from '../crypto/index.js';
import type { ServerDeps } from '../deps.js';
import type { AppEnv } from '../env.js';
import { ApiError } from '../errors.js';
import { appendAudit } from '../identity/audit.js';
import { PermissionDeniedError } from '../identity/denial-audit.js';
import { buildBundle, bundleEtag } from '../identity/bundle.js';
import { withIdentityErrors } from '../identity/errors.js';
import { personalDeviceChoices } from '../identity/personal-devices.js';
import { PERM } from '../identity/permissions.js';
import { enforce, IDENTITY_LIMITS } from '../identity/rate-limits.js';
import { purgeExpiredIdempotency, runIdempotent } from '../identity/idempotency.js';
import { registerDevice } from '../identity/register-device.js';
import { sendAccountNews } from '../push/fanout.js';
import { revokeDevice } from '../identity/revocation.js';
import { EnrollReq, RenameDeviceReq, type EnrollRes } from '@bolusi/schemas';
import { zJson } from '../middleware/validator-hook.js';
import { ownerLeft } from '../sync/read-set.js';
import { createWithTenant } from '../tenant.js';
import { tenantIdFromContext } from '../tenant.js';

const LAST_SEEN_THROTTLE_MS = 5 * 60 * 1000;
const LOWERCASE_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** Throttled lastSeenAt write (api/02-auth §8): at most once per 5 min per device — no hot row. */
async function touchLastSeen(db: TenantDb, deviceId: string, now: number): Promise<void> {
  const row = await db
    .selectFrom('devices')
    .select(['lastSeenAt'])
    .where('id', '=', deviceId)
    .executeTakeFirst();
  if (row === undefined) return;
  const last = row.lastSeenAt === null ? null : Number(row.lastSeenAt);
  if (last === null || now - last >= LAST_SEEN_THROTTLE_MS) {
    await db
      .updateTable('devices')
      .set({ lastSeenAt: BigInt(now) })
      .where('id', '=', deviceId)
      .execute();
  }
}

/**
 * Who may block (revoke) a device. Both the revoke endpoint and a replacement enrolment run this, so
 * a replacement is never a second door around a rule. The server's own signer reads as absent; the
 * actor needs auth.device_revoke in the device's store; nobody blocks the device they are using; and
 * an owner's own phone is the main owner's to block, as that owner's account is (product-scope
 * "Blocking a lost device"): a store owner or manager cannot wipe a peer owner's phone.
 */
async function authorizeRevoke(
  db: TenantDb,
  check: {
    readonly actor: Actor;
    readonly deviceId: string;
    readonly callerDeviceId: string | undefined;
  },
): Promise<void> {
  const { actor, deviceId } = check;
  const target = await db
    .selectFrom('devices')
    .select(['id', 'storeId', 'kind', 'personalUserId'])
    .where('id', '=', deviceId)
    .executeTakeFirst();
  if (target === undefined || target.kind === 'system') throw new ApiError('NOT_FOUND');
  await requirePermission(db, {
    actor,
    storeId: target.storeId,
    permissionId: PERM.deviceRevoke,
  });
  const restricted =
    deviceId === check.callerDeviceId ||
    (target.personalUserId !== null &&
      target.personalUserId !== actor.userId &&
      (await holdsOwnerPowers(db, target.personalUserId)) &&
      !(await isTenantAdmin(db, actor.tenantId, actor.userId)));
  if (restricted) {
    throw new PermissionDeniedError({
      actorUserId: actor.userId,
      permissionId: PERM.deviceRevoke,
      scopeStoreId: target.storeId,
      reason: 'restriction_violated',
    });
  }
}

/**
 * Whether `actor` may end this device's registration here to register it at another store. Offered
 * before the approval PIN is given: leaving asks for it.
 */
async function mayLeaveStore(db: TenantDb, actor: Actor, deviceId: string): Promise<boolean> {
  try {
    await authorizeLeave(db, { ...actor, provesDecisions: true }, deviceId);
    return true;
  } catch (error) {
    if (error instanceof PermissionDeniedError || error instanceof ApiError) return false;
    throw error;
  }
}

/**
 * Who may take the device in hand to another store: whoever may block it, were it another device,
 * and may register devices at some other store. Without the second it would be left with no store.
 */
async function authorizeLeave(db: TenantDb, actor: Actor, deviceId: string): Promise<void> {
  await authorizeRevoke(db, { actor, deviceId, callerDeviceId: undefined });
  const device = await db
    .selectFrom('devices')
    .select('storeId')
    .where('id', '=', deviceId)
    .executeTakeFirstOrThrow();
  const { storeIds } = await storesGranting(db, {
    userId: actor.userId,
    tenantId: actor.tenantId,
    permissionId: PERM.deviceEnroll,
  });
  if (!storeIds.some((storeId) => storeId !== device.storeId)) {
    throw new PermissionDeniedError({
      actorUserId: actor.userId,
      permissionId: PERM.deviceEnroll,
      scopeStoreId: null,
      reason: 'not_granted',
    });
  }
}

export function createDevicesRouter(deps: ServerDeps) {
  const withTenant = createWithTenant(deps.forTenant);

  return (
    new Hono<AppEnv>()
      // ---- GET /v1/devices (§7.1): list the acting user's readable devices + anomaly counts ----
      .get('/', (c) =>
        withIdentityErrors(c, async () => {
          const t = deps.now();
          return withTenant(c, async (db) => {
            const acting = await resolveActingUser(c, db, deps.now());
            const device = c.get('device');
            if (device !== undefined) await touchLastSeen(db, device.deviceId, t);

            // Stores where the acting user holds auth.device_read, decided by the shared evaluator
            // (so a deactivated user reads nothing). A tenant-wide grant also shows store-less devices.
            const { tenantWide, storeIds: readableStores } = await storesGranting(db, {
              userId: acting.userId,
              tenantId: acting.tenantId,
              permissionId: PERM.deviceRead,
            });
            // No auth.device_read grant in any store — a list-scope denial (security-guide §2.2).
            // Declared for the FR-1045 trail (§7); scope is null (the list spans the tenant).
            if (!tenantWide && readableStores.length === 0)
              throw new PermissionDeniedError({
                actorUserId: acting.userId,
                permissionId: PERM.deviceRead,
                scopeStoreId: null,
                reason: 'not_granted',
              });

            let query = db
              .selectFrom('devices')
              .select([
                'id',
                'name',
                'storeId',
                'status',
                'enrolledAt',
                'enrolledBy',
                'lastSyncAt',
                'lastSeenAt',
                'revokedAt',
                'revokedBy',
                'signingKeyPublic',
                'kind',
                'personalUserId',
              ])
              .select((eb) => [
                eb
                  .selectFrom('stores')
                  .select('name')
                  .whereRef('stores.id', '=', 'devices.storeId')
                  .as('storeName'),
                eb
                  .selectFrom('users')
                  .select('name')
                  .whereRef('users.id', '=', 'devices.personalUserId')
                  .as('personalUserName'),
              ]);
            if (!tenantWide) query = query.where('storeId', 'in', readableStores);
            const rows = await query.orderBy('id').execute();

            const mayMove =
              device !== undefined && (await mayLeaveStore(db, acting, device.deviceId));

            const anomalies = await db
              .selectFrom('deviceAnomalies')
              .select(({ fn }) => [
                'deviceId',
                fn.count<string>('id').as('count'),
                fn.max('at').as('lastAt'),
              ])
              .groupBy('deviceId')
              .execute();
            const anomalyByDevice = new Map(
              anomalies.map((a) => [a.deviceId, { count: Number(a.count), lastAt: a.lastAt }]),
            );

            return c.json({
              devices: rows.map((d) => {
                const a = anomalyByDevice.get(d.id);
                return {
                  deviceId: d.id,
                  deviceName: d.name,
                  storeId: d.storeId,
                  status: d.status,
                  enrolledAt: Number(d.enrolledAt),
                  enrolledBy: d.enrolledBy,
                  lastSyncAt: d.lastSyncAt === null ? null : Number(d.lastSyncAt),
                  lastSeenAt: d.lastSeenAt === null ? null : Number(d.lastSeenAt),
                  revokedAt: d.revokedAt === null ? null : Number(d.revokedAt),
                  revokedBy: d.revokedBy,
                  signingKeyPublic: d.signingKeyPublic,
                  // A system device is the server's own signer, not a phone or PC anyone holds.
                  kind: d.kind,
                  personalUserId: d.personalUserId,
                  storeName: d.storeName,
                  personalUserName: d.personalUserName,
                  // The device in hand may be taken to another store by whoever asks.
                  mayMove: mayMove && d.id === device?.deviceId,
                  anomalyCount: a?.count ?? 0,
                  lastAnomalyAt:
                    a?.lastAt === undefined || a.lastAt === null ? null : Number(a.lastAt),
                };
              }),
            });
          });
        }),
      )

      // ---- POST /v1/devices/enroll (§4.3): control session + Idempotency-Key ----
      .post('/enroll', zJson(EnrollReq), (c) =>
        withIdentityErrors(c, async () => {
          const key = c.req.header('Idempotency-Key');
          if (key === undefined || key === '') {
            throw new ApiError('VALIDATION_FAILED', {
              issues: [
                {
                  path: ['Idempotency-Key'],
                  code: 'custom',
                  message: 'Idempotency-Key header is required',
                },
              ],
            });
          }
          const control = c.get('controlSession');
          if (control === undefined) throw new ApiError('PERMISSION_DENIED'); // enroll is control-session only (§4.5)

          const body = c.req.valid('json');
          const t = deps.now();
          const tenantId = control.tenantId;

          const rawBody = JSON.stringify(body);
          const requestHash = sha256Hex(rawBody);

          // Purge expired idempotency rows in a SEPARATE, committed tx so it is not undone if this
          // enroll later fails validation (SEC-DEV-02: the 24 h purge bounds the token-retention).
          await deps.forTenant(tenantId, (db) => purgeExpiredIdempotency(db, tenantId, t));

          // Set inside the transaction, read after it commits. A REPLAYED idempotent enrol does not
          // run `execute`, so this stays false and the hooks do not fire twice — the first call
          // already closed the old device's sockets.
          let replacedNewly = false;
          let replacedBlockedBy: string | null = null;
          const result = await deps.forTenant(tenantId, (db) =>
            runIdempotent(db, {
              tenantId,
              endpoint: 'POST /v1/devices/enroll',
              key,
              requestHash,
              now: t,
              execute: async () => {
                // Permission: the session user holds auth.device_enroll scoped to the target store,
                // and the store exists in this tenant.
                const store = await db
                  .selectFrom('stores')
                  .select(['id', 'name'])
                  .where('id', '=', body.storeId)
                  .executeTakeFirst();
                if (store === undefined) throw new ApiError('PERMISSION_DENIED');
                await requirePermission(db, {
                  actor: { userId: control.userId, tenantId, provesDecisions: true },
                  storeId: body.storeId,
                  permissionId: PERM.deviceEnroll,
                });
                // §9: 20 enrollments / tenant / day. Charged only once the caller is authorised, so a
                // session that may not enrol cannot burn the tenant's budget with refused calls.
                enforce(
                  await deps.identityRateStore.hit(
                    `enroll:${tenantId}`,
                    IDENTITY_LIMITS.enrollPerTenantDay.limit,
                    IDENTITY_LIMITS.enrollPerTenantDay.windowMs,
                    t,
                  ),
                );

                // §4.3 / D27 — this enrolment REPLACES an existing registration (task 168). Revoke
                // the old row HERE, inside the same transaction that registers the new one, so there
                // is never a window with both active nor one with the old revoked and the new
                // missing. A new identity is still minted (§7.4); this only ends the old one.
                //
                // Authorised exactly like the standalone revoke endpoint: the acting control-session
                // user must hold auth.device_revoke scoped to the REPLACED device's store — which may
                // differ from the store being enrolled into, so the permission is checked against the
                // target's own store, not `body.storeId`. Opens no path the revoke endpoint does not.
                //
                // The lookup is RLS-scoped, so a `replacesDeviceId` naming another tenant's device
                // reads as absent and fails closed as NOT_FOUND — indistinguishable from a device id
                // that does not exist at all (security-guide §2.2; the same rule the dupId branch
                // below documents).
                if (body.replacesDeviceId !== undefined) {
                  await authorizeRevoke(db, {
                    actor: { userId: control.userId, tenantId, provesDecisions: true },
                    deviceId: body.replacesDeviceId,
                    callerDeviceId: undefined,
                  });
                  // A REPLACEMENT enrolment also revokes, so it must also pay the revoke budget (§9:
                  // 20/tenant/hour) — the SAME counter `POST /v1/devices/:id/revoke` charges.
                  //
                  // Found by the QA sweep of this surface. The two limits are independent keys in one
                  // store, so charging only `enroll:` let a caller exhaust the hourly revoke budget on
                  // the standalone endpoint and then keep revoking through here on the untouched daily
                  // enrol budget — 40 revocations an hour against a documented cap of 20. The limit
                  // exists to bound how fast a control session can tear down a store's fleet; a second
                  // door into the same action has to charge the same meter or the cap is decorative.
                  enforce(
                    await deps.identityRateStore.hit(
                      `revoke:${tenantId}`,
                      IDENTITY_LIMITS.revokePerTenantHour.limit,
                      IDENTITY_LIMITS.revokePerTenantHour.windowMs,
                      t,
                    ),
                  );
                  // Registered by the same person, or never used since (its answer was lost), nobody
                  // else hears of it ending; another person's registration is news to the owners.
                  const replaced = await db
                    .selectFrom('devices')
                    .select(['enrolledBy', 'lastSeenAt', 'lastSyncAt'])
                    .where('id', '=', body.replacesDeviceId)
                    .executeTakeFirst();
                  if (
                    replaced !== undefined &&
                    replaced.enrolledBy !== control.userId &&
                    (replaced.lastSeenAt !== null || replaced.lastSyncAt !== null)
                  ) {
                    replacedBlockedBy = control.userId;
                  }
                  const outcome = await revokeDevice(db, {
                    tenantId,
                    deviceId: body.replacesDeviceId,
                    revokedBy: control.userId,
                    now: t,
                  });
                  if (outcome.kind === 'not_found') throw new ApiError('NOT_FOUND');
                  replacedNewly = outcome.newlyRevoked;
                }

                // Someone's own phone: only a person the store offers for it (identity/personal-devices).
                if (body.personalUserId !== undefined) {
                  const choices = await personalDeviceChoices(
                    db,
                    tenantId,
                    body.storeId,
                    control.userId,
                  );
                  if (!choices.some((choice) => choice.id === body.personalUserId)) {
                    throw new ApiError('VALIDATION_FAILED', {
                      issues: [
                        {
                          path: ['personalUserId'],
                          code: 'custom',
                          message: 'not someone this store can set a personal device up for',
                        },
                      ],
                    });
                  }
                }

                const res = await registerDevice(db, {
                  tenantId,
                  store,
                  deviceId: body.deviceId,
                  devicePublicKeyB64: body.devicePublicKeyB64,
                  deviceName: body.deviceName,
                  platform: body.platform,
                  enrolledBy: control.userId,
                  personalUserId: body.personalUserId ?? null,
                  now: t,
                });
                return { status: 201, body: res };
              },
            }),
          );

          // Post-commit, once, exactly as the standalone revoke endpoint does: the replaced device's
          // live sockets must close, or a revoked identity keeps streaming until it happens to
          // reconnect (task 20 registers the socket-close hook).
          if (replacedNewly && body.replacesDeviceId !== undefined) {
            await deps.revocationHooks.fire({
              deviceId: body.replacesDeviceId,
              tenantId,
              blockedBy: replacedBlockedBy,
            });
          }

          const { personalUserId } = body;
          if (personalUserId !== undefined && !result.replay) {
            deps.deliveryDispatcher.dispatch(() =>
              sendAccountNews(deps.pushDelivery, {
                tenantId,
                kind: 'phoneSetUp',
                userId: personalUserId,
                deviceId: body.deviceId,
              }),
            );
          }
          if (result.replay) c.header('X-Idempotent-Replay', 'true');
          return c.json(result.body as EnrollRes, 201);
        }),
      )

      // ---- GET /v1/devices/me/bundle (§5.2): device token, conditional 304 ----
      .get('/me/bundle', (c) =>
        withIdentityErrors(c, async () => {
          const device = requireDevice(c);
          if (device.storeId === null) throw new ApiError('INTERNAL'); // system device has no bundle
          const t = deps.now();
          enforce(
            await deps.identityRateStore.hit(
              `bundle:${device.deviceId}`,
              IDENTITY_LIMITS.bundlePerDeviceHour.limit,
              IDENTITY_LIMITS.bundlePerDeviceHour.windowMs,
              t,
            ),
          );
          return withTenant(c, async (db) => {
            await touchLastSeen(db, device.deviceId, t);
            const personal = await db
              .selectFrom('devices')
              .select('personalUserId')
              .where('id', '=', device.deviceId)
              .executeTakeFirst();
            const storeId = device.storeId as string;
            const personalUserId = personal?.personalUserId ?? null;
            const bundle = await buildBundle(
              db,
              device.tenantId,
              storeId,
              personalUserId,
              await ownerLeft(db, device.tenantId, { storeId, personalUserId }),
              new Set(c.req.query('knows')?.split(',')),
            );
            const etag = bundleEtag(bundle);
            if (c.req.header('If-None-Match') === etag) {
              c.header('ETag', etag);
              return c.body(null, 304);
            }
            c.header('ETag', etag);
            return c.json({ bundle, etag, serverTime: t });
          });
        }),
      )

      // ---- GET /v1/devices/me (§7.3): the confirm-then-wipe probe. A revoked token never reaches
      // here — verifyToken returns 401 DEVICE_REVOKED first, which IS the §7.3 confirm signal. ----
      .get('/me', (c) =>
        withIdentityErrors(c, async () => {
          const device = requireDevice(c);
          const t = deps.now();
          return withTenant(c, async (db) => {
            await touchLastSeen(db, device.deviceId, t);
            const row = await db
              .selectFrom('devices')
              .select(['id', 'name', 'storeId', 'status', 'enrolledAt', 'lastSyncAt', 'lastSeenAt'])
              .where('id', '=', device.deviceId)
              .executeTakeFirstOrThrow();
            return c.json({
              deviceId: row.id,
              deviceName: row.name,
              storeId: row.storeId,
              status: row.status,
              enrolledAt: Number(row.enrolledAt),
              lastSyncAt: row.lastSyncAt === null ? null : Number(row.lastSyncAt),
              lastSeenAt: row.lastSeenAt === null ? null : Number(row.lastSeenAt),
            });
          });
        }),
      )

      // ---- PATCH /v1/devices/me: rename this device, as someone signed in on it who may register
      // devices at its store. Online only; the device writes the new name locally once this answers.
      .patch('/me', zJson(RenameDeviceReq), (c) =>
        withIdentityErrors(c, async () => {
          const device = requireDevice(c);
          if (device.storeId === null) throw new ApiError('PERMISSION_DENIED');
          const storeId = device.storeId;
          const { deviceName } = c.req.valid('json');
          const t = deps.now();
          return withTenant(c, async (db) => {
            const acting = await resolveActingUser(c, db, deps.now());
            await requirePermission(db, {
              actor: acting,
              storeId,
              permissionId: PERM.deviceEnroll,
            });
            await touchLastSeen(db, device.deviceId, t);
            const before = await db
              .selectFrom('devices')
              .select('name')
              .where('id', '=', device.deviceId)
              .executeTakeFirstOrThrow();
            if (before.name !== deviceName) {
              await db
                .updateTable('devices')
                .set({ name: deviceName })
                .where('id', '=', device.deviceId)
                .execute();
              await appendAudit(db, acting.tenantId, {
                actorUserId: acting.userId,
                action: 'device.renamed',
                entityType: 'device',
                entityId: device.deviceId,
                before: { deviceName: before.name },
                after: { deviceName },
                at: t,
              });
            }
            return c.json({ deviceId: device.deviceId, deviceName });
          });
        }),
      )

      // ---- POST /v1/devices/me/sign-out: a personal device ends its own registration before it
      // erases itself (the web app's "Keluar"). Only one person ever signs in on a personal device,
      // so its token alone may end it; a store's shared device is ended by an owner on Perangkat.
      .post('/me/sign-out', (c) =>
        withIdentityErrors(c, async () => {
          const device = requireDevice(c);
          const t = deps.now();
          const tenantId = tenantIdFromContext(c);
          const outcome = await withTenant(c, async (db) => {
            const row = await db
              .selectFrom('devices')
              .select(['personalUserId'])
              .where('id', '=', device.deviceId)
              .executeTakeFirstOrThrow();
            if (row.personalUserId === null) throw new ApiError('PERMISSION_DENIED');
            return revokeDevice(db, {
              tenantId,
              deviceId: device.deviceId,
              revokedBy: row.personalUserId,
              now: t,
            });
          });
          if (outcome.kind === 'not_found') throw new ApiError('NOT_FOUND');
          if (outcome.newlyRevoked) {
            await deps.revocationHooks.fire({
              deviceId: device.deviceId,
              tenantId,
              blockedBy: null,
            });
          }
          return c.json(outcome.body);
        }),
      )

      // ---- POST /v1/devices/me/leave: the device in hand ends its registration, to be erased and
      // registered at another store. The device asks only once all of its work reached the server.
      .post('/me/leave', (c) =>
        withIdentityErrors(c, async () => {
          const { deviceId } = requireDevice(c);
          const t = deps.now();
          const tenantId = tenantIdFromContext(c);
          const { outcome, by } = await withTenant(c, async (db) => {
            const acting = await resolveActingUser(c, db, t);
            await authorizeLeave(db, acting, deviceId);
            // The same meter as a block: this ends a registration too.
            enforce(
              await deps.identityRateStore.hit(
                `revoke:${tenantId}`,
                IDENTITY_LIMITS.revokePerTenantHour.limit,
                IDENTITY_LIMITS.revokePerTenantHour.windowMs,
                t,
              ),
            );
            return {
              outcome: await revokeDevice(db, {
                tenantId,
                deviceId,
                revokedBy: acting.userId,
                now: t,
              }),
              by: acting.userId,
            };
          });
          if (outcome.kind === 'not_found') throw new ApiError('NOT_FOUND');
          if (outcome.newlyRevoked) {
            await deps.revocationHooks.fire({ deviceId, tenantId, blockedBy: by });
          }
          return c.json(outcome.body);
        }),
      )

      // ---- POST /v1/devices/:deviceId/revoke (§7.1): device+X-Acting-User or control session ----
      .post('/:deviceId/revoke', (c) =>
        withIdentityErrors(c, async () => {
          const deviceId = c.req.param('deviceId');
          if (!LOWERCASE_UUID.test(deviceId)) throw new ApiError('NOT_FOUND');
          const t = deps.now();
          const tenantId = tenantIdFromContext(c);
          const { outcome, blockedBy } = await withTenant(c, async (db) => {
            const acting = await resolveActingUser(c, db, deps.now());
            await authorizeRevoke(db, {
              actor: acting,
              deviceId,
              callerDeviceId: c.get('device')?.deviceId,
            });
            // §9: 20 revocations / tenant / hour, charged only after authorisation: a stolen device
            // sending refused revokes must not spend the budget the owner needs to revoke it.
            enforce(
              await deps.identityRateStore.hit(
                `revoke:${tenantId}`,
                IDENTITY_LIMITS.revokePerTenantHour.limit,
                IDENTITY_LIMITS.revokePerTenantHour.windowMs,
                t,
              ),
            );
            const blockedBy = acting.userId;
            return {
              outcome: await revokeDevice(db, { tenantId, deviceId, revokedBy: blockedBy, now: t }),
              blockedBy,
            };
          });

          if (outcome.kind === 'not_found') throw new ApiError('NOT_FOUND');
          // Hooks fire post-commit, once, on the transition to revoked (task 20 registers socket-close).
          if (outcome.newlyRevoked) {
            await deps.revocationHooks.fire({ deviceId, tenantId, blockedBy });
          }
          return c.json(outcome.body);
        }),
      )
  );
}

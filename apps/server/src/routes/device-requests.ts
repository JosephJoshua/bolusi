// A person's own browser for the web back office, asked for and approved (owner decision
// 2026-12-13: a Manajer's or bookkeeper's new browser waits for an owner's approval).
//
//   POST /v1/devices/requests              control session + Idempotency-Key: ask, 202 → { requestId, status }
//   GET  /v1/devices/requests              the requests the acting owner may decide, waiting
//   POST /v1/devices/requests/:id/approve  an owner approves (auth.device_enroll there, as a decision)
//   POST /v1/devices/requests/:id/refuse   an owner refuses
//
// The browser collects its registration with `POST /v1/auth/claim` (routes/auth.ts), holding only the
// Idempotency-Key it asked with: no control session outlives an owner who decides hours later. Only
// the key's hash is kept, so a database read cannot collect anyone's browser. A browser that gives
// up waiting takes its request back with the same key (`POST /v1/auth/claim/withdraw`).
import type { TenantDb } from '@bolusi/db-server';
import {
  DeviceRequestReq,
  type DevicePlatform,
  type DeviceRequestRes,
  type DeviceRequestsRes,
} from '@bolusi/schemas';
import { Hono, type Context } from 'hono';

import { resolveActingUser } from '../auth/acting-user.js';
import { requirePermission, storesGranting } from '../auth/permissions.js';
import { sha256Hex } from '../crypto/index.js';
import type { ServerDeps } from '../deps.js';
import type { AppEnv } from '../env.js';
import { ApiError } from '../errors.js';
import { appendAudit } from '../identity/audit.js';
import { PermissionDeniedError } from '../identity/denial-audit.js';
import { withIdentityErrors } from '../identity/errors.js';
import { personalDeviceChoices } from '../identity/personal-devices.js';
import { PERM } from '../identity/permissions.js';
import { enforce, IDENTITY_LIMITS } from '../identity/rate-limits.js';
import { zJson } from '../middleware/validator-hook.js';
import { sendDeviceRequested } from '../push/fanout.js';
import { createWithTenant, tenantIdFromContext } from '../tenant.js';
import { uuidv7 } from '../uuidv7.js';

const LOWERCASE_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** The hash a request keeps of the browser's secret (its Idempotency-Key). */
export function claimHashOf(key: string): string {
  return sha256Hex(`bolusi-device-request:${key}`);
}

function requireKey(header: string | undefined): string {
  if (header === undefined || header.length < 16 || header.length > 128) {
    throw new ApiError('VALIDATION_FAILED', {
      issues: [
        {
          path: ['Idempotency-Key'],
          code: 'custom',
          message: 'Idempotency-Key header of 16 to 128 characters is required',
        },
      ],
    });
  }
  return header;
}

/**
 * Whether `approverId` may make a browser at `storeId` someone's own: the rule a phone set up as
 * someone's own follows (identity/personal-devices.ts). The person must have a PIN to unlock it, and
 * may see nothing the approver may not.
 */
async function mayApproveFor(
  db: TenantDb,
  tenantId: string,
  storeId: string,
  approverId: string,
  userId: string,
): Promise<boolean> {
  const choices = await personalDeviceChoices(db, tenantId, storeId, approverId);
  return choices.some((choice) => choice.id === userId);
}

export function createDeviceRequestsRouter(deps: ServerDeps) {
  const withTenant = createWithTenant(deps.forTenant);

  return new Hono<AppEnv>()
    .post('/', zJson(DeviceRequestReq), (c) =>
      withIdentityErrors(c, async () => {
        const key = requireKey(c.req.header('Idempotency-Key'));
        const control = c.get('controlSession');
        if (control === undefined) throw new ApiError('PERMISSION_DENIED');
        const body = c.req.valid('json');
        const t = deps.now();
        const tenantId = control.tenantId;
        const claimHash = claimHashOf(key);

        const res = await deps.forTenant(
          tenantId,
          async (db): Promise<DeviceRequestRes & { readonly asked?: true }> => {
            // The same browser asking again (a reload mid-request) gets its request back.
            const existing = await db
              .selectFrom('deviceRequests')
              .select(['id', 'status', 'userId', 'deviceId'])
              .where('claimHash', '=', claimHash)
              .executeTakeFirst();
            if (existing !== undefined) {
              if (existing.userId !== control.userId || existing.deviceId !== body.deviceId) {
                throw new ApiError('IDEMPOTENCY_CONFLICT');
              }
              return {
                requestId: existing.id,
                status: existing.status as DeviceRequestRes['status'],
              };
            }

            // Only at one of the person's own stores, while they work there.
            const member = await db
              .selectFrom('userStores')
              .innerJoin('users', 'users.id', 'userStores.userId')
              .innerJoin('stores', 'stores.id', 'userStores.storeId')
              .select('users.status')
              .where('userStores.userId', '=', control.userId)
              .where('userStores.storeId', '=', body.storeId)
              .where('stores.closedAt', 'is', null)
              .executeTakeFirst();
            if (member === undefined || member.status !== 'active') {
              throw new ApiError('PERMISSION_DENIED');
            }
            // A browser of their own unlocks with their PIN: someone without one could never open it.
            const pin = await db
              .selectFrom('userPinVerifiers')
              .select('userId')
              .where('userId', '=', control.userId)
              .executeTakeFirst();
            if (pin === undefined) throw new ApiError('PIN_NOT_SET');
            // The same daily budget enrolment spends: asking is how a browser gets registered.
            enforce(
              await deps.identityRateStore.hit(
                `enroll:${tenantId}`,
                IDENTITY_LIMITS.enrollPerTenantDay.limit,
                IDENTITY_LIMITS.enrollPerTenantDay.windowMs,
                t,
              ),
            );

            const requestId = uuidv7(t);
            await db
              .insertInto('deviceRequests')
              .values({
                id: requestId,
                tenantId,
                storeId: body.storeId,
                userId: control.userId,
                deviceId: body.deviceId,
                deviceName: body.deviceName,
                signingKeyPublic: body.devicePublicKeyB64,
                platform: body.platform,
                appVersion: body.appVersion,
                claimHash,
                status: 'pending',
                requestedAt: BigInt(t),
              })
              .execute();
            await appendAudit(db, tenantId, {
              actorUserId: control.userId,
              action: 'device.requested',
              entityType: 'device_request',
              entityId: requestId,
              after: {
                storeId: body.storeId,
                deviceId: body.deviceId,
                deviceName: body.deviceName,
                platform: body.platform,
              },
              at: t,
            });
            return { requestId, status: 'pending', asked: true };
          },
        );
        // Post-commit and fire-and-forget: the owners' phones are told a browser waits. Asked once:
        // the same browser asking again does not tell them again.
        if (res.asked === true) {
          deps.deliveryDispatcher.dispatch(() =>
            sendDeviceRequested(deps.pushDelivery, { tenantId, requestId: res.requestId }),
          );
        }
        return c.json(
          { requestId: res.requestId, status: res.status } satisfies DeviceRequestRes,
          202,
        );
      }),
    )

    .get('/', (c) =>
      withIdentityErrors(c, () =>
        withTenant(c, async (db) => {
          const acting = await resolveActingUser(c, db, deps.now());
          const { storeIds } = await storesGranting(db, {
            userId: acting.userId,
            tenantId: acting.tenantId,
            permissionId: PERM.deviceEnroll,
          });
          // Nobody to decide for: a list-scope denial, as the device list makes (security-guide §2.2).
          if (storeIds.length === 0) {
            throw new PermissionDeniedError({
              actorUserId: acting.userId,
              permissionId: PERM.deviceEnroll,
              scopeStoreId: null,
              reason: 'not_granted',
            });
          }
          const rows = await db
            .selectFrom('deviceRequests')
            .innerJoin('users', 'users.id', 'deviceRequests.userId')
            .select([
              'deviceRequests.id as id',
              'deviceRequests.storeId as storeId',
              'deviceRequests.userId as userId',
              'users.name as userName',
              'deviceRequests.deviceName as deviceName',
              'deviceRequests.platform as platform',
              'deviceRequests.requestedAt as requestedAt',
            ])
            .where('deviceRequests.status', '=', 'pending')
            .where('deviceRequests.storeId', 'in', storeIds)
            .orderBy('deviceRequests.requestedAt', 'desc')
            .execute();
          // Only those the reader may approve: someone who also works at another store needs an
          // owner who holds their rights there too.
          const mine: typeof rows = [];
          for (const row of rows) {
            if (await mayApproveFor(db, acting.tenantId, row.storeId, acting.userId, row.userId)) {
              mine.push(row);
            }
          }
          const res: DeviceRequestsRes = {
            requests: mine.map((row) => ({
              id: row.id,
              storeId: row.storeId,
              userId: row.userId,
              userName: row.userName,
              deviceName: row.deviceName,
              platform: row.platform as DevicePlatform,
              requestedAt: Number(row.requestedAt),
            })),
          };
          return c.json(res);
        }),
      ),
    )

    .post('/:requestId/approve', (c) => decideRequest(c, 'approved'))
    .post('/:requestId/refuse', (c) => decideRequest(c, 'refused'));

  async function decideRequest(
    c: Context<AppEnv>,
    outcome: 'approved' | 'refused',
  ): Promise<Response> {
    return withIdentityErrors(c, async () => {
      const requestId = c.req.param('requestId');
      if (requestId === undefined || !LOWERCASE_UUID.test(requestId)) {
        throw new ApiError('NOT_FOUND');
      }
      const t = deps.now();
      const tenantId = tenantIdFromContext(c);
      const res = await withTenant(c, async (db): Promise<DeviceRequestRes> => {
        const acting = await resolveActingUser(c, db, t);
        const request = await db
          .selectFrom('deviceRequests')
          .select(['id', 'storeId', 'userId', 'status'])
          .where('id', '=', requestId)
          .forUpdate()
          .executeTakeFirst();
        if (request === undefined) throw new ApiError('NOT_FOUND');
        await requirePermission(db, {
          actor: acting,
          storeId: request.storeId,
          permissionId: PERM.deviceEnroll,
        });
        // Decided already (another owner, or this one twice): the first decision stands.
        if (request.status !== 'pending') {
          return { requestId, status: request.status as DeviceRequestRes['status'] };
        }
        if (
          outcome === 'approved' &&
          !(await mayApproveFor(db, tenantId, request.storeId, acting.userId, request.userId))
        ) {
          throw new PermissionDeniedError({
            actorUserId: acting.userId,
            permissionId: PERM.deviceEnroll,
            scopeStoreId: request.storeId,
            reason: 'restriction_violated',
          });
        }
        await db
          .updateTable('deviceRequests')
          .set({ status: outcome, decidedBy: acting.userId, decidedAt: BigInt(t) })
          .where('id', '=', requestId)
          .execute();
        await appendAudit(db, tenantId, {
          actorUserId: acting.userId,
          action: outcome === 'approved' ? 'device.request_approved' : 'device.request_refused',
          entityType: 'device_request',
          entityId: requestId,
          after: { userId: request.userId, storeId: request.storeId },
          at: t,
        });
        return { requestId, status: outcome };
      });
      return c.json(res);
    });
  }
}

// Sync sub-router (api/00 §1; wire protocol api/01-sync — task 16). The production middleware chain
// (bearerAuth → per-device limit → bodyLimit 1 MiB → gzip 10 MiB → zValidator) is wired at the app
// level (app.ts) and runs against these mounts. The handlers delegate to the push/pull modules; the
// router stays a CHAINED definition so `AppType` RPC inference (api/00 §14) keeps working.
import { Hono } from 'hono';

import { DEFAULT_KDF_PARAMS, utf8ToBytes, verifyPinAgainst, type PinVerifier } from '@bolusi/core';
import {
  PERSON_SESSION_HEADER,
  zDecisionSessionRequest,
  zPersonSessionRequest,
  type DecisionSessionResponse,
  zPullRequest,
  zPushRequest,
  type PersonSessionResponse,
  type PullResponse,
  type PushResponse,
} from '@bolusi/schemas';

import { requireDevice } from '../auth/principal.js';
import { chatActive, type ChatTypingBoard } from '../chat/presence.js';
import { directRooms } from '../chat/service.js';
import type { ServerDeps } from '../deps.js';
import type { AppEnv } from '../env.js';
import {
  endPersonSession,
  mintPersonSession,
  personOfSession,
  usableOnDevice,
  worksAt,
} from '../auth/person-sessions.js';
import {
  approvalPinMatches,
  DECISION_SESSION_TTL_MS,
  hasApprovalPin,
} from '../auth/approval-pins.js';
import { ApiError } from '../errors.js';
import { toVerifier } from '../identity/bundle.js';
import { enforce, IDENTITY_LIMITS } from '../identity/rate-limits.js';
import { zJson } from '../middleware/validator-hook.js';
import {
  scheduleApprovalPush,
  sendApprovalAnswered,
  sendPartArrived,
  sendReached,
} from '../push/fanout.js';
import { personExtraReadSet } from '../sync/read-set.js';
import type { TenantDb } from '@bolusi/db-server';
import { runPull } from '../sync/pull.js';
import type { CopyOffer } from '@bolusi/schemas';
import { APPROVAL_OP } from '@bolusi/modules/approvals';
import { MONEY_OP } from '@bolusi/modules/money';
import { mayReach } from '@bolusi/modules/reached';
import { arrivedPart, REPAIR_OP } from '@bolusi/modules/repair';
import { runPush } from '../sync/push.js';

/** The person a device was set up for, or null for a shared store device. */
async function personalUserOf(db: TenantDb, deviceId: string): Promise<string | null> {
  const row = await db
    .selectFrom('devices')
    .select(['personalUserId'])
    .where('id', '=', deviceId)
    .executeTakeFirst();
  return row?.personalUserId ?? null;
}

/** A verifier no PIN matches, at the default cost, checked when the person cannot sign in here. */
const DECOY_PIN_VERIFIER: PinVerifier = {
  algorithm: 'argon2id',
  saltB64: Buffer.alloc(16, 7).toString('base64'),
  mKiB: DEFAULT_KDF_PARAMS.memoryCost,
  t: DEFAULT_KDF_PARAMS.timeCost,
  p: 1,
  hashB64: Buffer.alloc(32).toString('base64'),
  asOf: { timestamp: 0, deviceId: '00000000-0000-4000-8000-000000000000', seq: 0 },
};

export function createSyncRouter(
  deps: ServerDeps,
  /** Whoever waits on who is there in a chat hears of a person signing out. */
  board: Pick<ChatTypingBoard, 'stir'>,
) {
  return (
    new Hono<AppEnv>()
      .post('/push', zJson(zPushRequest), async (c) => {
        deps.onStub?.('sync.push');
        const device = requireDevice(c);
        const body: PushResponse = await runPush(
          {
            forTenant: deps.forTenant,
            tenantQueue: deps.tenantPushQueue,
            crypto: deps.serverCrypto,
            now: deps.now,
            newId: deps.newOpLogId,
            registry: deps.opRegistry,
            projections: deps.projections,
            pokeHub: deps.pokeHub,
            pushDelivery: deps.pushDelivery,
            deliveryDispatcher: deps.deliveryDispatcher,
            ...(deps.detectConflicts === undefined
              ? {}
              : { detectConflicts: deps.detectConflicts }),
            ...(deps.systemWrites === undefined ? {} : { systemWrites: deps.systemWrites }),
            ...(deps.onConflictSurfaced === undefined
              ? {}
              : { onConflictSurfaced: deps.onConflictSurfaced }),
            ...(deps.onDeviceAnomaly === undefined
              ? {}
              : { onDeviceAnomaly: deps.onDeviceAnomaly }),
          },
          { deviceId: device.deviceId, tenantId: device.tenantId },
          c.req.valid('json'),
        );
        // A store cost whose nota is already here is checked now (ai/cost-nota-check.ts).
        const accepted = new Set(
          body.results.filter((result) => result.status === 'accepted').map((result) => result.id),
        );
        if (
          c.req
            .valid('json')
            .ops.some((op) => op.type === MONEY_OP.cashMoved && accepted.has(op.id))
        ) {
          deps.costNotaCheck?.(device.tenantId);
        }
        if (
          c.req
            .valid('json')
            .ops.some((op) => op.type === REPAIR_OP.deviceReturned && accepted.has(op.id))
        ) {
          deps.handoverPhotoCheck?.(device.tenantId);
        }
        // A new approval request is told to whoever can decide it, after a short wait (fanout.ts).
        for (const op of c.req.valid('json').ops) {
          if (op.type === APPROVAL_OP.requested && accepted.has(op.id)) {
            scheduleApprovalPush(deps.pushDelivery, {
              tenantId: device.tenantId,
              requestId: op.entityId,
            });
          }
          // Its answer is told to whoever asked.
          const answers = op.type === APPROVAL_OP.approved || op.type === APPROVAL_OP.rejected;
          if (answers && accepted.has(op.id)) {
            deps.deliveryDispatcher.dispatch(() =>
              sendApprovalAnswered(deps.pushDelivery, {
                tenantId: device.tenantId,
                requestId: op.entityId,
              }),
            );
          }
        }
        // Work and goods that reached someone are told to them.
        const news = c.req.valid('json').ops.filter((op) => accepted.has(op.id));
        if (mayReach(news)) {
          deps.deliveryDispatcher.dispatch(() =>
            sendReached(deps.pushDelivery, { tenantId: device.tenantId, ops: news }),
          );
        }
        // A part a servisan waits for that came into a store's stock is told to its technician.
        const arrived = new Map<string, Set<string>>();
        for (const op of c.req.valid('json').ops) {
          const itemId = accepted.has(op.id) ? arrivedPart(op) : null;
          if (itemId === null || op.storeId === null) continue;
          arrived.set(op.storeId, (arrived.get(op.storeId) ?? new Set()).add(itemId));
        }
        for (const [storeId, itemIds] of arrived) {
          deps.deliveryDispatcher.dispatch(() =>
            sendPartArrived(deps.pushDelivery, {
              tenantId: device.tenantId,
              storeId,
              itemIds: [...itemIds],
            }),
          );
        }
        return c.json(body);
      })
      .post('/pull', zJson(zPullRequest), async (c) => {
        deps.onStub?.('sync.pull');
        const device = requireDevice(c);
        const request = c.req.valid('json');
        const identity = {
          deviceId: device.deviceId,
          tenantId: device.tenantId,
          storeId: device.storeId,
        };
        // A person pull needs the person's session token; a device pull must not carry one, so a
        // mixed-up client can never read a person's extras as the device's own (or the reverse).
        const token = c.req.header(PERSON_SESSION_HEADER);
        if ((request.person === true) !== (token !== undefined)) {
          throw new ApiError('PERSON_SESSION_INVALID');
        }
        let personUserId: string | undefined;
        if (token !== undefined) {
          const person = await deps.forTenant(device.tenantId, (db) =>
            personOfSession(db, { token, device: identity, now: deps.now() }),
          );
          if (person === null) throw new ApiError('PERSON_SESSION_INVALID');
          personUserId = person;
        }
        // A store visit reads another store the person works at; never the device's own (its pull
        // already holds it) and never one they do not work at.
        const visit = request.store;
        if (visit !== undefined) {
          const member =
            personUserId !== undefined &&
            visit !== device.storeId &&
            (await deps.forTenant(device.tenantId, (db) => worksAt(db, personUserId, visit)));
          if (!member) throw new ApiError('PERMISSION_DENIED');
        }
        const body: PullResponse = await runPull(
          { forTenant: deps.forTenant, now: deps.now, readScope: deps.readScope },
          personUserId === undefined
            ? identity
            : {
                ...identity,
                personUserId,
                ...(visit === undefined ? {} : { visitStoreId: visit }),
              },
          request,
        );
        // The store's devices keep its ready copy warm for its next new device.
        if (personUserId === undefined) void deps.copies?.warm(identity);
        return c.json(body);
      })
      // A new device's ready copy (sync/copy): whether it is ready, then its parts one by one. A server
      // without copies tells the device to replay every change, as before.
      .post('/copy', async (c) => {
        const device = requireDevice(c);
        const offer: CopyOffer =
          deps.copies === undefined
            ? { status: 'unavailable' }
            : await deps.copies.offer({
                tenantId: device.tenantId,
                deviceId: device.deviceId,
                storeId: device.storeId,
              });
        return c.json(offer);
      })
      .get('/copy/:id/:part', async (c) => {
        const device = requireDevice(c);
        const part = Number(c.req.param('part'));
        const body =
          deps.copies === undefined
            ? null
            : await deps.copies.part(
                { tenantId: device.tenantId, deviceId: device.deviceId, storeId: device.storeId },
                c.req.param('id'),
                part,
              );
        if (body === null) throw new ApiError('NOT_FOUND');
        // Stored gzipped; the device's HTTP stack inflates it.
        return c.body(body as Uint8Array<ArrayBuffer>, 200, {
          'Content-Type': 'application/json',
          'Content-Encoding': 'gzip',
        });
      })
      // A person signing in on this device proves themselves to the server with their PIN, which the
      // server checks against its own verifier under its own lockout. The session that comes back is
      // what a person pull reads with. Wrong PIN, unknown person, a person not working here, or one
      // without a PIN all answer the same.
      .post('/person-session', zJson(zPersonSessionRequest), async (c) => {
        const device = requireDevice(c);
        const body = c.req.valid('json');
        const t = deps.now();
        const deviceKey = `person-pin-device:${device.deviceId}`;
        enforce(
          await deps.identityRateStore.hit(
            deviceKey,
            IDENTITY_LIMITS.personPinPerDevice.limit,
            IDENTITY_LIMITS.personPinPerDevice.windowMs,
            t,
          ),
        );
        // A failure slot is reserved before the PIN is checked and handed back on success, as login
        // does, so concurrent wrong guesses cannot all pass the check.
        const failKey = `person-pin-fail:${device.deviceId}:${body.userId}`;
        enforce(
          await deps.identityRateStore.hit(
            failKey,
            IDENTITY_LIMITS.personPinFailPerUserDevice.limit,
            IDENTITY_LIMITS.personPinFailPerUserDevice.windowMs,
            t,
          ),
        );
        const verifierRow = await deps.forTenant(device.tenantId, async (db) => {
          if (!(await usableOnDevice(db, device, body.userId))) return undefined;
          // Someone's own phone is theirs alone: nobody else signs in there (personal-devices.ts).
          const personal = await personalUserOf(db, device.deviceId);
          if (personal !== null && personal !== body.userId) return undefined;
          return db
            .selectFrom('userPinVerifiers')
            .select(['salt', 'params', 'hash', 'asOfTimestamp', 'asOfDeviceId', 'asOfSeq'])
            .where('userId', '=', body.userId)
            .executeTakeFirst();
        });
        // A person who cannot sign in here still costs one PIN check, so the answer's timing does
        // not tell who works at this store.
        const checked = await verifyPinAgainst(
          deps.serverCrypto,
          verifierRow === undefined ? DECOY_PIN_VERIFIER : toVerifier(verifierRow),
          utf8ToBytes(body.pin),
        );
        const matched = verifierRow !== undefined && checked;
        if (!matched) throw new ApiError('AUTH_INVALID_CREDENTIALS');
        await deps.identityRateStore.refund(
          failKey,
          IDENTITY_LIMITS.personPinFailPerUserDevice.windowMs,
          t,
        );
        // A right PIN guessed nothing: a busy counter where staff take turns all day never locks.
        await deps.identityRateStore.refund(
          deviceKey,
          IDENTITY_LIMITS.personPinPerDevice.windowMs,
          t,
        );
        const result: PersonSessionResponse = await deps.forTenant(device.tenantId, async (db) => {
          const session = await mintPersonSession(db, {
            tenantId: device.tenantId,
            deviceId: device.deviceId,
            userId: body.userId,
            now: t,
          });
          const readDevice = {
            storeId: device.storeId,
            personalUserId: await personalUserOf(db, device.deviceId),
          };
          const readSet = await personExtraReadSet(
            db,
            device.tenantId,
            readDevice,
            body.userId,
            deps.readScope,
          );
          return { token: session.token, expiresAt: session.expiresAt, readSet: [...readSet] };
        });
        return c.json(result);
      })
      // A decision session (auth/approval-pins.ts): the proof a push needs for an owner's or
      // manager's decision on this device, opened only on the person's approval PIN.
      .post('/decision-session', zJson(zDecisionSessionRequest), async (c) => {
        const device = requireDevice(c);
        const body = c.req.valid('json');
        const t = deps.now();
        const deviceKey = `person-pin-device:${device.deviceId}`;
        enforce(
          await deps.identityRateStore.hit(
            deviceKey,
            IDENTITY_LIMITS.personPinPerDevice.limit,
            IDENTITY_LIMITS.personPinPerDevice.windowMs,
            t,
          ),
        );
        const result: DecisionSessionResponse = await deps.forTenant(
          device.tenantId,
          async (db) => {
            const usable = await usableOnDevice(db, device, body.userId);
            const personal = await personalUserOf(db, device.deviceId);
            if (!usable || (personal !== null && personal !== body.userId)) {
              throw new ApiError('AUTH_INVALID_CREDENTIALS');
            }
            if (!(await hasApprovalPin(db, body.userId))) {
              throw new ApiError('APPROVAL_PIN_NOT_SET');
            }
            if (!(await approvalPinMatches(deps, db, body.userId, body.approvalPin, t))) {
              throw new ApiError('AUTH_INVALID_CREDENTIALS');
            }
            return mintPersonSession(db, {
              tenantId: device.tenantId,
              deviceId: device.deviceId,
              userId: body.userId,
              now: t,
              decision: { ttlMs: DECISION_SESSION_TTL_MS },
            });
          },
        );
        await deps.identityRateStore.refund(
          deviceKey,
          IDENTITY_LIMITS.personPinPerDevice.windowMs,
          t,
        );
        return c.json(result);
      })
      .delete('/person-session', async (c) => {
        const device = requireDevice(c);
        const token = c.req.header(PERSON_SESSION_HEADER);
        if (token !== undefined) {
          const rooms = await deps.forTenant(device.tenantId, async (db) => {
            const now = deps.now();
            const { tenantId, deviceId } = device;
            const userId = await endPersonSession(db, { token, deviceId, now });
            if (userId === null) return [];
            // Locked, the device can no longer say as them that they left.
            const actor = { tenantId, userId, deviceId };
            return (await chatActive(db, actor, deviceId, false, now))
              ? directRooms(db, userId)
              : [];
          });
          for (const room of rooms) board.stir(room);
        }
        return c.body(null, 204);
      })
  );
}

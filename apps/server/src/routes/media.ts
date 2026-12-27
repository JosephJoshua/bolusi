// Media sub-router — the api/03-media wire protocol (task 19). init → PUT chunks → status →
// complete → download, plus assembly, whole-file SHA-256, magic-byte mime check, and the §5
// immutability 409s. This is a SECURITY SURFACE (upload/download + access control): SEC-MEDIA-01..06
// ship with it (security-guide §7.2), before review.
//
// Middleware: bearerAuth + the tenant transaction come from task 12 and are REUSED (deps.forTenant,
// the tenant helper). Media routes are excluded from the app-level gzip-decompress + body caps +
// per-device rate limiter (app.ts, `isMedia`) and carry their OWN per-route chain here (api/03 §7):
// no decompression (encoded bodies → 415), init/complete bodyLimit 16 KiB, chunk bodyLimit 262144,
// chunk-PUT rate limit 600/min/device, others 120/min/device.
import { bodyLimit } from 'hono/body-limit';
import { Hono, type Context, type MiddlewareHandler } from 'hono';
import {
  isAudioMime,
  isDocumentMime,
  isVideoMime,
  MEDIA_READ_HEADER,
  PERSON_SESSION_HEADER,
} from '@bolusi/schemas';

import { personOfSession, worksAt } from '../auth/person-sessions.js';
import { requireDevice } from '../auth/principal.js';
import type { ServerDeps } from '../deps.js';
import type { AppEnv, DevicePrincipal } from '../env.js';
import { ApiError, respondError } from '../errors.js';
import { assembleChunks, isAllowedMime, magicBytesMatch } from '../media/assemble.js';
import { mediaStorageKey, streamToBytes, type BlobStore } from '../media/blob-store.js';
import { MEDIA_CHUNK_RATE_PER_MINUTE, mediaBlobStore } from '../media/config.js';
import { renderMediaError } from '../media/errors.js';
import { chatMediaArrived, chatMediaLost, chatMediaReadable } from '../chat/service.js';
import { mayReadMedia, sentToStore } from '../media/reads.js';
import { deviceReadSet, personalDeviceReadSet, personExtraReadSet } from '../sync/read-set.js';
import { sweepAbandonedUploads } from '../media/sweep.js';
import {
  DEVICE_DAILY_UPLOAD_BYTES,
  MEDIA_CHUNK_SIZE,
  MEDIA_MAX_SIZE_BYTES,
  AUDIO_MAX_SIZE_BYTES,
  DOCUMENT_MAX_SIZE_BYTES,
  VIDEO_MAX_SIZE_BYTES,
  zMediaChunkParam,
  zMediaIdParam,
  zMediaInitBody,
  zMediaParam,
} from '../media/schemas.js';
import { enforceBucket, type RateLimitStore } from '../middleware/rate-limit.js';
import { zJson } from '../middleware/validator-hook.js';
import { createWithTenant } from '../tenant.js';

const DAY_MS = 24 * 60 * 60 * 1000;

/** Init/complete-body byte cap (api/03-media §7). Small JSON envelope — a large one is a bug. */
const MEDIA_JSON_BODY_LIMIT = 16 * 1024; // 16 KiB

/** The last chunk is short (`sizeBytes − (totalChunks−1)·chunkSize`); every other chunk is exactly
 *  `chunkSize` (api/03-media §3.2). */
function expectedChunkSize(
  sizeBytes: number,
  chunkSize: number,
  totalChunks: number,
  index: number,
): number {
  return index === totalChunks - 1 ? sizeBytes - (totalChunks - 1) * chunkSize : chunkSize;
}

type LocationValue = { lat: number; lng: number; accuracyMeters: number } | null;

/** Deep-equality for the init `location` (idempotency comparison). jsonb round-trips to an object
 *  or null; key order is irrelevant since only three known fields exist. */
function locationEqual(a: unknown, b: LocationValue): boolean {
  if (a === null || a === undefined) return b === null;
  if (b === null) return false;
  const l = a as Record<string, unknown>;
  return l['lat'] === b.lat && l['lng'] === b.lng && l['accuracyMeters'] === b.accuracyMeters;
}

/**
 * Coerce a bytea read to a plain Uint8Array. node-postgres (the production and now the only test
 * driver, task 81) returns bytea as a Buffer — already a Uint8Array — so the fast path returns it
 * as-is. The fallback is kept as a DEFENSIVE guard for any driver/shim that hands back a plain
 * array-like (it is no longer exercised by a test lane, so it stays rather than being trusted).
 */
function toUint8(value: unknown): Uint8Array {
  return value instanceof Uint8Array ? value : Uint8Array.from(value as ArrayLike<number>);
}

/** Reject any request-body content encoding (api/03-media §7): the sync gzip middleware is not
 *  mounted on media routes, so an encoded body is refused outright — nothing is read or stored. */
const rejectContentEncoding: MiddlewareHandler<AppEnv> = async (c, next) => {
  const raw = c.req.raw.headers.get('Content-Encoding');
  const normalized = raw?.trim().toLowerCase();
  if (normalized !== undefined && normalized !== '' && normalized !== 'identity') {
    throw new ApiError('UNSUPPORTED_ENCODING');
  }
  await next();
};

/** Per-device media rate limiter (reuses task 12's token-bucket store + enforceBucket). Chunk PUT
 *  uses a dedicated 600/min bucket; other media endpoints inherit the 120/min default (api/03 §8). */
function mediaRateLimit(
  store: RateLimitStore,
  capacityPerMinute: number,
  keyPrefix: string,
  now: () => number,
): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    const device = requireDevice(c);
    enforceBucket(store, `${keyPrefix}:${device.deviceId}`, capacityPerMinute, now());
    await next();
  };
}

type CompleteOutcome =
  | {
      kind: 'not_found' | 'already' | 'hash_mismatch' | 'mime_mismatch' | 'storage_error';
    }
  | { kind: 'chunks_missing'; missing: number[] }
  /** `chatDevices`: those to wake, which hold a chat with a message that waited for the file. */
  | { kind: 'ok'; chatDevices: string[] };

export function createMediaRouter(deps: ServerDeps) {
  const blobStore: BlobStore = mediaBlobStore();
  const withTenant = createWithTenant(deps.forTenant);

  const routeLimit = mediaRateLimit(
    deps.perDeviceStore,
    deps.deviceRateLimits.perRoutePerMinute,
    'media:route',
    deps.now,
  );
  const chunkLimit = mediaRateLimit(
    deps.perDeviceStore,
    MEDIA_CHUNK_RATE_PER_MINUTE,
    'media:chunk',
    deps.now,
  );

  const jsonBodyLimit = bodyLimit({
    maxSize: MEDIA_JSON_BODY_LIMIT,
    onError: (c) =>
      respondError(c as unknown as Context<AppEnv>, 'BODY_TOO_LARGE', {
        limitBytes: MEDIA_JSON_BODY_LIMIT,
      }),
  });
  const chunkBodyLimit = bodyLimit({
    maxSize: MEDIA_CHUNK_SIZE,
    onError: (c) =>
      renderMediaError(c as unknown as Context<AppEnv>, 'CHUNK_TOO_LARGE', {
        limitBytes: MEDIA_CHUNK_SIZE,
      }),
  });

  /**
   * What the device holds, and what the person signed in on it reads beyond that when it sends their
   * session (a photo of an owner's record on a shared device). A session that proves nobody adds
   * nothing.
   */
  const readerReadSet = async (
    db: Parameters<Parameters<typeof withTenant>[1]>[0],
    device: DevicePrincipal,
    token: string | undefined,
  ): Promise<{ readonly held: readonly string[]; readonly extra: readonly string[] }> => {
    const personal = await db
      .selectFrom('devices')
      .select('personalUserId')
      .where('id', '=', device.deviceId)
      .executeTakeFirst();
    const readDevice = {
      storeId: device.storeId,
      personalUserId: personal?.personalUserId ?? null,
    };
    const held = await deviceReadSet(db, device.tenantId, readDevice, deps.readScope);
    if (token === undefined) return { held, extra: [] };
    const person = await personOfSession(db, { token, device, now: deps.now() });
    if (person === null) return { held, extra: [] };
    const extra = await personExtraReadSet(db, device.tenantId, readDevice, person, deps.readScope);
    return { held, extra: [...extra] };
  };

  /**
   * What the person signed in reads in another store they work at, for a photo of a store they are
   * visiting (a store visit's pull, sync/pull.ts). Nothing without their session or membership.
   */
  const visitorReadSet = async (
    db: Parameters<Parameters<typeof withTenant>[1]>[0],
    device: DevicePrincipal,
    token: string | undefined,
    storeId: string,
  ): Promise<readonly string[]> => {
    if (token === undefined) return [];
    const person = await personOfSession(db, { token, device, now: deps.now() });
    if (person === null || !(await worksAt(db, person, storeId))) return [];
    return personalDeviceReadSet(db, device.tenantId, person, storeId, deps.readScope);
  };

  type Db = Parameters<Parameters<typeof withTenant>[1]>[0];
  type ReadMedia = {
    readonly id: string;
    readonly deviceId: string;
    readonly storeId: string | null;
  };

  /**
   * Whether a change that names the item lets it be read here (media/reads.ts): `device` when the
   * device itself may keep it, `person` when only the signed-in person's session opened it.
   */
  const readByChange = async (
    db: Db,
    device: DevicePrincipal,
    token: string | undefined,
    media: ReadMedia,
  ): Promise<'device' | 'person' | null> => {
    if (media.storeId !== null && media.storeId !== device.storeId) {
      // Another store's photo comes with a change that store sent here too (broken pieces of a
      // Kiriman, reported to the store that sent it).
      if (device.storeId !== null) {
        const from = { ...media, storeId: media.storeId };
        const here = { storeId: device.storeId };
        const { held, extra } = await readerReadSet(db, device, token);
        if (await sentToStore(db, deps.readScope, from, { ...here, readSet: held }))
          return 'device';
        const all = [...held, ...extra];
        if (
          extra.length > 0 &&
          (await sentToStore(db, deps.readScope, from, { ...here, readSet: all }))
        ) {
          return 'person';
        }
      }
      // Otherwise only for a person visiting that store, as they read it there; it is the person's
      // read, not the device's.
      const visitReads = await visitorReadSet(db, device, token, media.storeId);
      if (visitReads.length === 0) return null;
      const may = await mayReadMedia(db, deps.readScope, media, { ...device, readSet: visitReads });
      return may ? 'person' : null;
    }
    const reads = await readerReadSet(db, device, token);
    if (await mayReadMedia(db, deps.readScope, media, { ...device, readSet: reads.held })) {
      return 'device';
    }
    if (reads.extra.length === 0) return null;
    const readSet = [...reads.held, ...reads.extra];
    return (await mayReadMedia(db, deps.readScope, media, { ...device, readSet }))
      ? 'person'
      : null;
  };

  /**
   * Whether the item was sent in a chat the person here may read (chat/service.ts). The person is
   * whoever the request proves: the owner of a phone that is one person's, which may keep the
   * file, or the one signed in on a shared device, which may not.
   */
  const readInChat = async (
    db: Db,
    device: DevicePrincipal,
    token: string | undefined,
    media: ReadMedia,
  ): Promise<'device' | 'person' | null> => {
    const row = await db
      .selectFrom('devices')
      .select('personalUserId')
      .where('id', '=', device.deviceId)
      .executeTakeFirst();
    if (row === undefined) return null;
    const session =
      row.personalUserId === null && token !== undefined
        ? await personOfSession(db, { token, device, now: deps.now() })
        : null;
    const userId = row.personalUserId ?? session;
    if (userId === null) return null;
    const actor = { tenantId: device.tenantId, userId, deviceId: device.deviceId };
    const how = await chatMediaReadable(db, actor, media);
    if (how === null) return null;
    // What an owner reads while looking over other people's chats never stays on a device.
    return row.personalUserId === null || how === 'overseer' ? 'person' : 'device';
  };

  /** Server-authoritative received chunk indexes, ascending (api/03-media §3.3). */
  const receivedChunks = (
    db: Parameters<Parameters<typeof withTenant>[1]>[0],
    mediaId: string,
  ): Promise<number[]> =>
    db
      .selectFrom('mediaChunks')
      .select('chunkIndex')
      .where('mediaId', '=', mediaId)
      .orderBy('chunkIndex', 'asc')
      .execute()
      .then((rows) => rows.map((r) => r.chunkIndex));

  // Media codes are RETURNED as the §6 envelope (renderMediaError) directly from handlers — a
  // sub-app mounted via app.route() sends a THROWN error to the top-level app.onError, which maps a
  // non-ApiError to 500, so media codes must never travel as exceptions. Transport-level failures
  // (UNSUPPORTED_ENCODING, RATE_LIMITED, BODY_TOO_LARGE) DO throw ApiError from the shared middleware
  // and are handled by app.onError (task 12), keeping their codes/messages single-sourced.
  return (
    new Hono<AppEnv>()
      // ── POST /:id/init ────────────────────────────────────────────────────────────────────────
      .post(
        '/:id/init',
        rejectContentEncoding,
        routeLimit,
        jsonBodyLimit,
        zMediaParam(zMediaIdParam),
        zJson(zMediaInitBody),
        async (c) => {
          const device = requireDevice(c);
          const { id } = c.req.valid('param');
          const body = c.req.valid('json');

          // Media-code semantic checks (NOT VALIDATION_FAILED): allowlist + size cap (api/03 §3.1).
          if (!isAllowedMime(body.mime)) return renderMediaError(c, 'MIME_UNSUPPORTED');
          // A clip is only ever a `video` item, a voice note an `audio` item and a file a `document`
          // item, and none of those types holds anything else.
          const video = isVideoMime(body.mime);
          const audio = isAudioMime(body.mime);
          if (video !== (body.type === 'video')) return renderMediaError(c, 'MIME_UNSUPPORTED');
          if (audio !== (body.type === 'audio')) return renderMediaError(c, 'MIME_UNSUPPORTED');
          const document = isDocumentMime(body.mime);
          if (document !== (body.type === 'document')) {
            return renderMediaError(c, 'MIME_UNSUPPORTED');
          }
          const cap = video
            ? VIDEO_MAX_SIZE_BYTES
            : audio
              ? AUDIO_MAX_SIZE_BYTES
              : document
                ? DOCUMENT_MAX_SIZE_BYTES
                : MEDIA_MAX_SIZE_BYTES;
          if (body.sizeBytes > cap) return renderMediaError(c, 'MEDIA_TOO_LARGE');

          // Clear this tenant's abandoned uploads in a transaction of its own, so neither side's
          // failure undoes the other. A failed sweep (a chunk racing in) is retried by the next init.
          await deps
            .forTenant(device.tenantId, (db) =>
              sweepAbandonedUploads(db, device.tenantId, deps.now()),
            )
            .catch(() => undefined);

          return withTenant(c, async (db) => {
            const existing = await db
              .selectFrom('media')
              .select([
                'deviceId',
                'status',
                'byteSize',
                'sha256',
                'mimeType',
                'type',
                'capturedAt',
                'location',
                'capturedByUserId',
                'chunksTotal',
              ])
              .where('id', '=', id)
              .executeTakeFirst();

            if (existing !== undefined) {
              // Uploader binding (api/03 §2): another device's row is invisible → 404, never a
              // mismatch/immutable leak.
              if (existing.deviceId !== device.deviceId)
                return renderMediaError(c, 'MEDIA_NOT_FOUND');
              // Same device: byte-identical body → idempotent 200 (crash-resume), which for a
              // finished upload says `complete`: the uploader whose last reply was lost learns that
              // its photo arrived without needing to read it back. Any differing field → 409:
              // completed media is immutable, always (api/03 §3.1).
              const identical =
                Number(existing.byteSize) === body.sizeBytes &&
                existing.sha256 === body.sha256 &&
                existing.mimeType === body.mime &&
                existing.type === body.type &&
                Number(existing.capturedAt) === body.metadata.capturedAt &&
                existing.capturedByUserId === body.metadata.userId &&
                locationEqual(existing.location, body.metadata.location);
              if (!identical) {
                return renderMediaError(
                  c,
                  existing.status === 'complete' ? 'MEDIA_IMMUTABLE' : 'INIT_MISMATCH',
                );
              }
              return c.json({
                chunkSize: MEDIA_CHUNK_SIZE,
                totalChunks: existing.chunksTotal,
                receivedChunks: await receivedChunks(db, id),
                status: existing.status as 'receiving' | 'complete',
              });
            }

            // New media: metadata.userId/deviceId must be enrolled in this tenant (RLS-scoped
            // reads) — else 422 VALIDATION_FAILED (api/03 §3.1).
            const [enrolledUser, enrolledDevice] = await Promise.all([
              db
                .selectFrom('users')
                .select('id')
                .where('id', '=', body.metadata.userId)
                .executeTakeFirst(),
              db
                .selectFrom('devices')
                .select('id')
                .where('id', '=', body.metadata.deviceId)
                .executeTakeFirst(),
            ]);
            if (enrolledUser === undefined || enrolledDevice === undefined) {
              return respondError(c, 'VALIDATION_FAILED', {
                issues: [
                  {
                    path: ['metadata'],
                    code: 'custom',
                    message: 'metadata.userId and metadata.deviceId must be enrolled in the tenant',
                  },
                ],
              });
            }

            // The device's day of uploads, finished or not, stays within its budget.
            const now = deps.now();
            const started = await db
              .selectFrom('media')
              .select((eb) => [
                eb.fn.coalesce(eb.fn.sum<string>('byteSize'), eb.val('0')).as('bytes'),
                eb.fn.min('createdAt').as('first'),
              ])
              .where('deviceId', '=', device.deviceId)
              .where('createdAt', '>', String(now - DAY_MS))
              .executeTakeFirstOrThrow();
            if (Number(started.bytes) + body.sizeBytes > DEVICE_DAILY_UPLOAD_BYTES) {
              const freesAt = Number(started.first ?? now) + DAY_MS;
              throw new ApiError('RATE_LIMITED', {
                retryAfterSeconds: Math.max(1, Math.ceil((freesAt - now) / 1000)),
              });
            }

            const totalChunks = Math.ceil(body.sizeBytes / MEDIA_CHUNK_SIZE);
            // `media`'s uniqueness is `(tenant_id, id)` (10-db §8; migration 0011, task 170 / D23 §2),
            // NOT global `id`. So an id another tenant already holds simply does NOT exist in this
            // tenant: the insert stamps `tenantId = device.tenantId` and trips no conflict, returning
            // a clean `200` — byte-identical to a free id. That is the whole fix: held-vs-free is no
            // longer distinguishable across a tenant boundary, so this route stopped being the
            // SEC-TENANT-04 existence oracle (task 141a's pin for it is deleted by this task). Before
            // 0011 the global unique index tripped on a foreign id and `ON CONFLICT` rendered a 404
            // that leaked cross-tenant existence.
            //
            // `ON CONFLICT (tenant_id, id) DO NOTHING` now guards only ONE thing: a same-tenant race
            // (two concurrent inits of the same id in this tenant) that the RLS-scoped SELECT above
            // missed. 0 rows on that race renders 404 — the client retries and the SELECT path serves
            // the idempotent 200. Driver-agnostic (no error to catch): same command tag on the pg L3
            // lane and the PGlite security lane, exactly as runIdempotent's claim insert.
            const inserted = await db
              .insertInto('media')
              .values({
                id,
                tenantId: device.tenantId,
                storeId: device.storeId, // the device's store at init; null for store-less devices
                capturedByUserId: body.metadata.userId,
                deviceId: device.deviceId, // uploader binding = the authenticated device (api/03 §2)
                type: body.type,
                mimeType: body.mime,
                byteSize: body.sizeBytes,
                sha256: body.sha256,
                capturedAt: body.metadata.capturedAt,
                location: body.metadata.location,
                chunkSize: MEDIA_CHUNK_SIZE,
                chunksTotal: totalChunks,
                storageKey: null,
                status: 'receiving',
                createdAt: now,
              })
              .onConflict((oc) => oc.columns(['tenantId', 'id']).doNothing())
              .executeTakeFirst();
            if (Number(inserted.numInsertedOrUpdatedRows ?? 0n) === 0) {
              return renderMediaError(c, 'MEDIA_NOT_FOUND');
            }

            return c.json({
              chunkSize: MEDIA_CHUNK_SIZE,
              totalChunks,
              receivedChunks: [] as number[],
              status: 'receiving' as const,
            });
          });
        },
      )

      // ── PUT /:id/chunks/:index ────────────────────────────────────────────────────────────────
      .put(
        '/:id/chunks/:index',
        rejectContentEncoding,
        chunkLimit,
        chunkBodyLimit,
        zMediaParam(zMediaChunkParam),
        async (c) => {
          const device = requireDevice(c);
          const { id, index } = c.req.valid('param');

          return withTenant(c, async (db) => {
            const media = await db
              .selectFrom('media')
              .select(['deviceId', 'status', 'byteSize', 'chunkSize', 'chunksTotal'])
              .where('id', '=', id)
              .executeTakeFirst();
            if (media === undefined || media.deviceId !== device.deviceId) {
              return renderMediaError(c, 'MEDIA_NOT_FOUND');
            }
            if (media.status === 'complete') return renderMediaError(c, 'MEDIA_IMMUTABLE');
            if (index < 0 || index >= media.chunksTotal) {
              return renderMediaError(c, 'CHUNK_INDEX_INVALID');
            }

            const bytes = new Uint8Array(await c.req.arrayBuffer());
            const expected = expectedChunkSize(
              Number(media.byteSize),
              media.chunkSize,
              media.chunksTotal,
              index,
            );
            if (bytes.byteLength !== expected) return renderMediaError(c, 'CHUNK_SIZE_INVALID');

            // Idempotent: re-PUT overwrites (final integrity rests on the whole-file hash, §3.2).
            await db
              .insertInto('mediaChunks')
              .values({
                mediaId: id,
                chunkIndex: index,
                tenantId: device.tenantId,
                byteSize: bytes.byteLength,
                bytes: Buffer.from(bytes),
                receivedAt: deps.now(),
              })
              .onConflict((oc) =>
                // PK is (tenant_id, media_id, chunk_index) since migration 0011 — a re-PUT of the
                // caller's own chunk still upserts, and two tenants sharing a media id do not collide.
                oc.columns(['tenantId', 'mediaId', 'chunkIndex']).doUpdateSet({
                  bytes: Buffer.from(bytes),
                  byteSize: bytes.byteLength,
                  receivedAt: deps.now(),
                }),
              )
              .execute();

            return c.json({ receivedChunks: await receivedChunks(db, id) });
          });
        },
      )

      // ── GET /:id/status ───────────────────────────────────────────────────────────────────────
      .get('/:id/status', routeLimit, zMediaParam(zMediaIdParam), async (c) => {
        const device = requireDevice(c);
        const { id } = c.req.valid('param');
        return withTenant(c, async (db) => {
          const media = await db
            .selectFrom('media')
            .select(['deviceId', 'status', 'byteSize', 'chunkSize', 'chunksTotal'])
            .where('id', '=', id)
            .executeTakeFirst();
          if (media === undefined || media.deviceId !== device.deviceId) {
            return renderMediaError(c, 'MEDIA_NOT_FOUND');
          }
          return c.json({
            status: media.status as 'receiving' | 'complete',
            sizeBytes: Number(media.byteSize),
            chunkSize: media.chunkSize,
            totalChunks: media.chunksTotal,
            receivedChunks: await receivedChunks(db, id),
          });
        });
      })

      // ── POST /:id/complete ────────────────────────────────────────────────────────────────────
      .post(
        '/:id/complete',
        rejectContentEncoding,
        routeLimit,
        jsonBodyLimit,
        zMediaParam(zMediaIdParam),
        async (c) => {
          const device = requireDevice(c);
          const { id } = c.req.valid('param');

          const outcome = await withTenant(c, async (db): Promise<CompleteOutcome> => {
            const media = await db
              .selectFrom('media')
              .select(['deviceId', 'status', 'sha256', 'mimeType', 'chunksTotal'])
              .where('id', '=', id)
              .forUpdate() // serialize concurrent completes on the media row
              .executeTakeFirst();
            if (media === undefined || media.deviceId !== device.deviceId) {
              return { kind: 'not_found' };
            }
            if (media.status === 'complete') return { kind: 'already' }; // idempotent

            const chunkRows = await db
              .selectFrom('mediaChunks')
              .select(['chunkIndex', 'bytes'])
              .where('mediaId', '=', id)
              .orderBy('chunkIndex', 'asc')
              .execute();

            const present = new Set(chunkRows.map((r) => r.chunkIndex));
            const missing: number[] = [];
            for (let i = 0; i < media.chunksTotal; i += 1) {
              if (!present.has(i)) missing.push(i);
            }
            if (missing.length > 0) return { kind: 'chunks_missing', missing };

            // chunkRows are ascending and gap-free (checked above) → index order.
            const assembled = assembleChunks(chunkRows.map((r) => toUint8(r.bytes)));

            const purgeChunks = () =>
              db.deleteFrom('mediaChunks').where('mediaId', '=', id).execute();

            if (assembled.sha256 !== media.sha256) {
              await purgeChunks(); // corrupt transfer's chunks are worthless (§3.4 step 3)
              return { kind: 'hash_mismatch' };
            }
            if (
              !isAllowedMime(media.mimeType) ||
              !magicBytesMatch(assembled.bytes, media.mimeType)
            ) {
              await purgeChunks(); // declared mime ≠ file contents (§3.4 step 4; SEC-MEDIA-05)
              return { kind: 'mime_mismatch' };
            }

            // Blob write BEFORE marking complete (§3.4 step 6): a crash after the write but before
            // commit leaves status 'receiving' + chunks intact; retried complete re-assembles and
            // put() overwrites the same key idempotently.
            const key = mediaStorageKey(device.tenantId, id);
            try {
              await blobStore.put(key, assembled.bytes);
            } catch {
              return { kind: 'storage_error' };
            }
            await db
              .updateTable('media')
              .set({ status: 'complete', storageKey: key, completedAt: deps.now() })
              .where('id', '=', id)
              .execute();
            await purgeChunks();
            // With the file, never after it: a server stopped in between would leave the message
            // waiting on every device, since a file already here is not completed again.
            const chatDevices = await chatMediaArrived(
              db,
              device.tenantId,
              { id, deviceId: device.deviceId },
              deps.now(),
            );
            return { kind: 'ok', chatDevices };
          });

          switch (outcome.kind) {
            case 'not_found':
              return renderMediaError(c, 'MEDIA_NOT_FOUND');
            case 'chunks_missing':
              return renderMediaError(c, 'CHUNKS_MISSING', {
                missingChunks: outcome.missing,
              });
            case 'hash_mismatch':
              return renderMediaError(c, 'HASH_MISMATCH');
            case 'mime_mismatch':
              return renderMediaError(c, 'MIME_MISMATCH');
            case 'storage_error':
              return renderMediaError(c, 'STORAGE_ERROR');
            case 'ok':
              // A store cost's nota may be the photo that just arrived (ai/cost-nota-check.ts).
              deps.costNotaCheck?.(device.tenantId);
              // Or a handover's photo (ai/handover-photo-check.ts).
              deps.handoverPhotoCheck?.(device.tenantId);
              // Or one sent in Chat (ai/chat-photos.ts).
              deps.describeChatPhotos?.(device.tenantId);
              // The people who read that message fetch it now, and its sender sees that it arrived.
              if (outcome.chatDevices.length > 0) {
                deps.pokeHub.publish([
                  { tenantId: device.tenantId, storeId: null, deviceIds: outcome.chatDevices },
                ]);
              }
              return c.json({ status: 'complete' as const });
            case 'already':
              return c.json({ status: 'complete' as const });
          }
        },
      )

      // ── POST /:id/given-up ────────────────────────────────────────────────────────────────────
      // The device will not try to send this item again. Only its own items are marked: the mark
      // carries the caller's device id, and a message counts it only for the device that sent it.
      .post(
        '/:id/given-up',
        rejectContentEncoding,
        routeLimit,
        jsonBodyLimit,
        zMediaParam(zMediaIdParam),
        async (c) => {
          const device = requireDevice(c);
          const { id } = c.req.valid('param');
          const deviceIds = await withTenant(c, (db) =>
            chatMediaLost(db, device.tenantId, { id, deviceId: device.deviceId }, deps.now()),
          );
          if (deviceIds.length > 0) {
            deps.pokeHub.publish([{ tenantId: device.tenantId, storeId: null, deviceIds }]);
          }
          return c.json({ known: true as const });
        },
      )

      // ── GET /:id (download) ───────────────────────────────────────────────────────────────────
      .get('/:id', routeLimit, zMediaParam(zMediaIdParam), async (c) => {
        const device = requireDevice(c);
        const { id } = c.req.valid('param');

        // Scope = the sync pull rule (api/03 §2 = api/01-sync §4.1): tenant (RLS) AND
        // (store match OR store null), AND a change naming it this device, or the person signed in
        // on it, may read (media/reads.ts). Out-of-scope / unreadable / incomplete / nonexistent
        // are all one 404.
        const found = await withTenant(c, async (db) => {
          const media = await db
            .selectFrom('media')
            .select([
              'id',
              'deviceId',
              'storeId',
              'status',
              'mimeType',
              'byteSize',
              'sha256',
              'storageKey',
            ])
            .where('id', '=', id)
            .executeTakeFirst();
          if (media === undefined || media.status !== 'complete' || media.storageKey === null) {
            return null;
          }
          const token = c.req.header(PERSON_SESSION_HEADER);
          const byChange = await readByChange(db, device, token, media);
          if (byChange !== null) return { media, person: byChange === 'person' };
          const sentInChat = await readInChat(db, device, token, media);
          return sentInChat === null ? null : { media, person: sentInChat === 'person' };
        });
        if (found === null) return renderMediaError(c, 'MEDIA_NOT_FOUND');
        const { media } = found;
        // Only the person's session let the device have it: it must not stay on the device's disk
        // once they leave (device media/remote-cache.ts), nor in an HTTP cache.
        if (found.person) c.header(MEDIA_READ_HEADER, 'person');

        const etag = `"${media.sha256}"`;
        c.header('ETag', etag);
        c.header(
          'Cache-Control',
          found.person ? 'no-store' : 'private, max-age=31536000, immutable',
        );
        if (c.req.header('If-None-Match') === etag) return c.body(null, 304);

        let bytes: Uint8Array;
        try {
          bytes = await streamToBytes(await blobStore.getStream(media.storageKey as string));
        } catch {
          return renderMediaError(c, 'STORAGE_ERROR');
        }
        c.header('Content-Type', media.mimeType);
        // Served as what its first bytes proved it is (complete's magic check), never sniffed as more.
        c.header('X-Content-Type-Options', 'nosniff');
        c.header('Content-Length', String(Number(media.byteSize)));
        // streamToBytes returns a fresh, exact-size Uint8Array, so its backing buffer IS the file
        // bytes (c.body takes ArrayBuffer, not a view).
        return c.body(bytes.buffer as ArrayBuffer);
      })
  );
}

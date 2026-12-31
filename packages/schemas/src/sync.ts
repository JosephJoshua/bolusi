// Sync push/pull DTOs (api/01-sync §3–4.1). Direction split per api/00 §2.1/§4:
// request schemas are strict (unknown keys → 422); response schemas are tolerant
// (unknown keys stripped — clients ignore fields newer than this build).
import { z } from 'zod';

import { VisitPersonSchema } from './auth.js';
import { zSignedOperation } from './envelope.js';
import { zHeldRefusal } from './held-work.js';
import { LimitUseSchema } from './limit-uses.js';
import { PaidElsewhereSchema } from './paid-elsewhere.js';
import { zBase64, zMsEpoch, zUuid, zUuidV7 } from './primitives.js';

/** Batch cap (api/01 §3): ≤ 500 ops (and ≤ 1 MiB gzipped, enforced at transport). */
export const MAX_PUSH_OPS = 500;

/**
 * The most ops one push request may hold. A batch aims at `MAX_PUSH_OPS`, but a command's ops travel
 * in one request (a unit is judged whole), so a request admits the largest command: a purchase
 * receipt of 500 priced lines is its receipt, 500 stock moves, 500 prices and its nota words
 * (1002 ops). The command runtime refuses a command with more ops than this, so every recorded
 * command can be pushed.
 */
export const MAX_PUSH_REQUEST_OPS = 1024;

/** Pull page cap and per-endpoint default (api/01 §4; api/00 §10). */
export const MAX_PULL_LIMIT = 500;
/** The most decided held changes one pull carries back to their device. */
export const MAX_HELD_REFUSED = 500;

/**
 * POST /v1/sync/push body (api/01 §3). Ops ascend by per-device seq — ordering
 * and chain continuity are validated server-side (05 §8–9), not by this schema.
 */
export const zPushRequest = z.strictObject({
  deviceId: zUuid,
  ops: z.array(zSignedOperation).max(MAX_PUSH_REQUEST_OPS),
  /**
   * Person sessions (`bps_…`) of the people signed in on this shared device, from the server's own
   * PIN check: the proof the server needs for an owner's or manager's decision among `ops`
   * (server oplog/steps/decision.ts). Absent or empty: no decision from this device is accepted.
   */
  personSessions: z.array(z.string().min(1).max(256)).max(16).optional(),
  /**
   * Ops among `ops` the server refused before it was restored from a backup, with the refusal each
   * got. They only fill their places in the chain: judged again, a change its author has since
   * recorded a second time could be taken in twice.
   */
  refused: z
    .array(
      z.strictObject({
        id: zUuidV7,
        code: z.string().min(1).max(64),
        reason: z.string().max(512),
      }),
    )
    .max(MAX_PUSH_REQUEST_OPS)
    .optional(),
});
export type PushRequest = z.infer<typeof zPushRequest>;

export const PUSH_RESULT_STATUSES = ['accepted', 'duplicate', 'rejected'] as const;
export const zPushResultStatus = z.enum(PUSH_RESULT_STATUSES);

/**
 * Per-op push result (api/01 §3). `code` stays an open string: the client marks
 * and surfaces codes newer than this build (api/00 §4); the known set is
 * REJECTION_CODES (./rejection-codes.ts).
 */
export const zPushResult = z.object({
  id: zUuidV7,
  status: zPushResultStatus,
  serverSeq: z.number().int().min(1).optional(),
  code: z.string().optional(),
  reason: z.string().optional(),
  /**
   * With `CHAIN_GAP`: the last position the server holds of this device's chain. A device that has
   * sent past it is talking to a server restored from a backup, and sends again from there.
   */
  lastSeq: z.number().int().min(0).optional(),
});
export type PushResult = z.infer<typeof zPushResult>;

export const zPushResponse = z.object({
  results: z.array(zPushResult),
  serverTime: zMsEpoch,
});
export type PushResponse = z.infer<typeof zPushResponse>;

/**
 * POST /v1/sync/pull body (api/01 §4). `cursor` 0 = never synced;
 * `devicesDirectoryVersion` 0 = no directory held. `limit` defaults to the
 * endpoint default when absent (api/00 §10).
 */
/** Bounds for read sets on the wire: far above the read permissions any build declares. */
export const MAX_READ_SET = 256;
const MAX_READ_PERMISSION_LENGTH = 128;

export const zPullRequest = z.strictObject({
  cursor: z.number().int().min(0),
  limit: z.number().int().min(1).max(MAX_PULL_LIMIT).default(MAX_PULL_LIMIT),
  devicesDirectoryVersion: z.number().int().min(0),
  /**
   * A catch-up pull (permission-scoped sync): only the ops read with these permissions, from
   * `cursor` up to `through`. A device asks for it when its read set grew, for the older ops it was
   * not sent before. The server still limits it to the device's current read set.
   */
  backfill: z
    .strictObject({
      reads: z.array(z.string().min(1).max(MAX_READ_PERMISSION_LENGTH)).min(1).max(MAX_READ_SET),
      through: z.number().int().min(0),
    })
    .optional(),
  /**
   * A person pull (least-privilege sync): what the person signed in may read beyond what this
   * device holds, for their session only. Sent with the `X-Person-Session` token the server issued
   * after checking their PIN; the response's `readSet` is that extra, never the device's own.
   */
  person: z.literal(true).optional(),
  /**
   * A store visit (a person pull only): everything the person may read in this other store they
   * work at, rather than their extra here. The response's `readSet` is what they read there.
   */
  store: z.string().uuid().optional(),
});
export type PullRequest = z.infer<typeof zPullRequest>;

/** Header carrying a person session token (`bps_…`) on a person pull. */
export const PERSON_SESSION_HEADER = 'X-Person-Session';

/**
 * On a media download, set to `person` when only the signed-in person's session let the device have
 * it: the device shows it from memory and never keeps it on its disk.
 */
export const MEDIA_READ_HEADER = 'X-Media-Read';

/** `POST /v1/sync/person-session`: the person's PIN, checked by the server itself. */
export const zPersonSessionRequest = z.strictObject({
  userId: z.string().uuid(),
  pin: z.string().regex(/^[0-9]{6}$/),
});
export type PersonSessionRequest = z.infer<typeof zPersonSessionRequest>;

export const zPersonSessionResponse = z.object({
  token: z.string().min(1),
  expiresAt: z.number().int(),
  /** What the person may read here beyond the device; empty means nothing to fetch. */
  readSet: z.array(z.string().min(1).max(MAX_READ_PERMISSION_LENGTH)).max(MAX_READ_SET),
});
export type PersonSessionResponse = z.infer<typeof zPersonSessionResponse>;

/**
 * A decision session: the proof a push needs for an owner's or manager's decision on a shared
 * device, opened after the server checks the person's approval PIN (server auth/approval-pins.ts).
 */
export const zDecisionSessionRequest = z.strictObject({
  userId: z.string().uuid(),
  approvalPin: z.string().regex(/^[0-9]{6}$/),
});
export type DecisionSessionRequest = z.infer<typeof zDecisionSessionRequest>;

export const zDecisionSessionResponse = z.object({
  token: z.string().min(1),
  expiresAt: z.number().int(),
});
export type DecisionSessionResponse = z.infer<typeof zDecisionSessionResponse>;

/**
 * Setting one's own approval PIN, with the proof it takes (server auth/approval-pins.ts): the current
 * approval PIN, the account password, or an owner's approval PIN confirming it. On the person's own
 * phone the phone is the proof, and `proof` may be left out.
 */
export const zSetApprovalPinRequest = z.strictObject({
  pin: z.string().regex(/^[0-9]{6}$/),
  proof: z
    .discriminatedUnion('kind', [
      z.strictObject({ kind: z.literal('current'), pin: z.string().regex(/^[0-9]{6}$/) }),
      z.strictObject({ kind: z.literal('password'), password: z.string().min(1).max(256) }),
      z.strictObject({
        kind: z.literal('owner'),
        userId: z.string().uuid(),
        pin: z.string().regex(/^[0-9]{6}$/),
      }),
    ])
    .optional(),
});
export type SetApprovalPinRequest = z.infer<typeof zSetApprovalPinRequest>;

/** Clearing someone else's forgotten approval PIN: an owner's decision, proven by their own. */
export const zClearApprovalPinRequest = z.strictObject({
  pin: z.string().regex(/^[0-9]{6}$/),
});

export const DEVICE_KINDS = ['member', 'system'] as const;
export const zDeviceKind = z.enum(DEVICE_KINDS);

/** Device.status machine values (03-state-machines §5): terminal `revoked`, no un-revoke. */
export const DEVICE_STATUSES = ['active', 'revoked'] as const;
export const zDeviceStatus = z.enum(DEVICE_STATUSES);
export type DeviceStatus = z.infer<typeof zDeviceStatus>;

/**
 * Devices sidecar row (api/01 §4.1) — full snapshot of the device's pull scope.
 * Revoked devices remain listed (their historical signatures must stay
 * verifiable); `revokedAt` is nullable-present. `storeId` is null for
 * tenant-scoped (system) devices.
 */
export const zDeviceInfo = z.object({
  id: zUuid,
  storeId: zUuid.nullable(),
  kind: zDeviceKind,
  signingKeyPublic: zBase64,
  status: zDeviceStatus,
  revokedAt: zMsEpoch.nullable(),
});
export type DeviceInfo = z.infer<typeof zDeviceInfo>;

/**
 * Pull response (api/01 §4). Tolerant at the top level, but `ops` items stay
 * STRICT zSignedOperation — the quarantine path verifies pulled cores exactly
 * (api/01 §4.2); stripping unknown core keys would silently break verification.
 */
export const zPullResponse = z.object({
  ops: z.array(zSignedOperation),
  nextCursor: z.number().int().min(0),
  hasMore: z.boolean(),
  serverTime: zMsEpoch,
  devices: z.array(zDeviceInfo).optional(),
  devicesDirectoryVersion: z.number().int().min(0).optional(),
  /**
   * The read permissions this page was filtered by, sorted (permission-scoped sync). The device
   * compares it with the set it holds: it drops ops it may no longer read and catches up on ops it
   * newly may. Absent from a server that does not scope pulls.
   */
  readSet: z.array(z.string().min(1).max(MAX_READ_PERMISSION_LENGTH)).max(MAX_READ_SET).optional(),
  /**
   * This device's held changes the owner decided against (held-work.ts), on its own pull only. The
   * device turns each from "waiting for the owner" to refused; one it already did is left alone.
   */
  heldRefused: z.array(zHeldRefusal).max(MAX_HELD_REFUSED).optional(),
  /**
   * On the first page of a store visit: who works, or worked, at the store visited. The visiting
   * device's own directory lists only its own store's people.
   */
  people: z.array(VisitPersonSchema).optional(),
  /**
   * On the last page of a pull that brings a store's pay (`pay.read`): what its people's other
   * stores set and paid, by person; only those with something there.
   */
  paidElsewhere: z.record(zUuid, PaidElsewhereSchema).optional(),
  /**
   * On the last page of a device's own pull: what its store's people used today and yesterday of
   * their day's limit, on every device.
   */
  limitUses: z.array(LimitUseSchema).optional(),
  /**
   * The server was restored from a backup older than what this cursor had seen. `nextCursor` is
   * where its log ended; the reader drops what it pulled that the server no longer has.
   */
  restored: z
    .object({
      /** The last position the server holds of the reading device's own chain. */
      lastSeq: z.number().int().min(0),
      /** Per device that wrote anything, the last position of its chain in the backup. */
      kept: z.record(zUuid, z.number().int().min(0)),
      /** When the backup's last change arrived: files sent after it may be missing too. */
      lastOpAt: zMsEpoch,
    })
    .optional(),
});
export type PullResponse = z.infer<typeof zPullResponse>;

// ── Ready copy (fast new-device setup) ────────────────────────────────────────────────────────────
// A new device downloads the server's ready copy of what its pull would bring and installs it,
// instead of replaying every past change (db-client copy.ts). `POST /v1/sync/copy` answers whether
// a copy is ready; `GET /v1/sync/copy/:id/:part` serves it part by part.

/** The copy format this build installs. A device given another replays instead. */
export const COPY_FORMAT = 1;
/** Most columns a copied table may have. */
export const MAX_COPY_COLUMNS = 200;
/** Most rows one copied chunk may carry. */
export const MAX_COPY_CHUNK_ROWS = 10_000;

const zCopyIdentifier = z.string().regex(/^[a-z][a-z0-9_]{0,62}$/);

/**
 * Rows of one table. `sealed` lists the columns the device seals again under its own key. Each
 * row's values are checked as they are installed (text, number or null), not here, because a part
 * holds hundreds of thousands of them.
 */
export const zCopyChunk = z.object({
  table: zCopyIdentifier,
  columns: z.array(zCopyIdentifier).min(1).max(MAX_COPY_COLUMNS),
  sealed: z
    .array(
      z
        .number()
        .int()
        .min(0)
        .max(MAX_COPY_COLUMNS - 1),
    )
    .max(MAX_COPY_COLUMNS),
  rows: z.array(z.array(z.unknown())).max(MAX_COPY_CHUNK_ROWS),
});
export type CopyChunk = z.infer<typeof zCopyChunk>;

/** Where a copy stands: the pull state and projection bookkeeping the device takes over. */
export const zCopyHead = z.object({
  format: z.literal(COPY_FORMAT),
  cursor: z.number().int().min(0),
  devicesDirectoryVersion: z.number().int().min(0),
  readSet: z.array(z.string().min(1).max(MAX_READ_PERMISSION_LENGTH)).max(MAX_READ_SET).nullable(),
  watermarks: z
    .array(z.object({ moduleId: zCopyIdentifier, appliedServerSeq: z.number().int().min(0) }))
    .max(200),
  versions: z
    .array(
      z.object({
        key: z.string().regex(/^projection\.[a-z0-9_]+\.version$/),
        value: z.string().max(4096),
      }),
    )
    .max(200),
});
export type CopyHead = z.infer<typeof zCopyHead>;

/** `POST /v1/sync/copy`: no copy for this device, one being prepared, or one ready to download. */
export const zCopyOffer = z.discriminatedUnion('status', [
  z.object({ status: z.literal('unavailable') }),
  z.object({
    status: z.literal('preparing'),
    percent: z.number().int().min(0).max(100).nullable(),
  }),
  z.object({
    status: z.literal('ready'),
    id: zUuid,
    head: zCopyHead,
    parts: z.number().int().min(1),
    bytes: z.number().int().min(0),
  }),
]);
export type CopyOffer = z.infer<typeof zCopyOffer>;

/** `GET /v1/sync/copy/:id/:part`. */
export const zCopyPart = z.object({ chunks: z.array(zCopyChunk).max(1_000) });
export type CopyPart = z.infer<typeof zCopyPart>;

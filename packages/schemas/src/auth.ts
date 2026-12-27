// Request/response DTOs for the identity control plane (api/02-auth §4–§5, §7).
//
// THE SINGLE SOURCE (api/00 §14; CLAUDE.md §2.8). api/00 §14 says request/response Zod schemas "live
// in the shared schemas package (@bolusi/schemas)". Task 13 built these in `apps/server` as a stopgap
// because this package had no auth DTOs and was off-limits to it; task 14 (the client) then mirrored
// the same bounds by hand and carried structural `CanonicalRef` / `PinVerifier` stopgaps in
// `@bolusi/core` (verifier.ts) flagged "delete in favour of @bolusi/schemas when task 33 lands". Task
// 33 lands them here — one shape the server validates with and the client can pre-send-validate
// against, instead of two encodings that drift.
//
// PLATFORM-FREE (08 §3.3): this file imports only `zod`. The PIN-verifier byte-length checks compute
// the decoded length ARITHMETICALLY (b64ByteLength below) rather than via Node's `Buffer`, which does
// not exist on Hermes/RN — the server's stopgap used `Buffer.from(s,'base64').length`, but for the
// accept case (a well-formed padded base64 string, RFC 4648 §4, which `bytesToBase64` and every client
// produce) the arithmetic is byte-identical, and both reject everything else.
import { z } from 'zod';

import { zRequestKey } from './primitives.js';

/** Lowercase canonical UUID that ALSO accepts the nil UUID (control-plane CanonicalRef, api/02-auth §5.2). */
const zUuidOrNil = z
  .string()
  .regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);

/** Lowercase canonical UUID (rejects the nil UUID — a real entity id). */
const zId = z
  .string()
  .regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f][0-9a-f]{3}-[0-9a-f]{4}-[0-9a-f]{12}$/)
  .refine((v) => v !== '00000000-0000-0000-0000-000000000000', 'must not be the nil UUID');

/**
 * Decoded byte length of a standard padded base64 string (RFC 4648 §4), platform-free — no `Buffer`,
 * no `atob` (08 §3.3). Exact for well-formed padded base64 (length a multiple of 4); a malformed
 * string yields a non-integer or wrong count and so never equals a required length, matching the
 * accept/reject decision of the server stopgap's `Buffer.from(s,'base64').length`.
 */
function b64ByteLength(s: string): number {
  const pad = s.endsWith('==') ? 2 : s.endsWith('=') ? 1 : 0;
  return (s.length / 4) * 3 - pad;
}

/** A point in canonical order (05 §4); nil-device + seq 0 for control-plane writes (api/02-auth §5.2). */
export const CanonicalRefSchema = z
  .object({
    timestamp: z.number().int(),
    deviceId: zUuidOrNil,
    seq: z.number().int().min(0),
  })
  .strict();
export type CanonicalRef = z.infer<typeof CanonicalRefSchema>;

/**
 * A PIN verifier as it enters the server (api/02-auth §5.3). Bounds are Zod-enforced everywhere a
 * verifier enters the system — this is the DoS guard (SEC-AUTH-01's server leg): a hostile verifier
 * declaring `mKiB = 1048576` must never reach a verifying device, and cannot, because verifiers
 * enter only through these server-validated doors.
 */
export const PinVerifierSchema = z
  .object({
    algorithm: z.literal('argon2id'),
    saltB64: z
      .string()
      .refine((s) => b64ByteLength(s) === 16, 'salt must decode to exactly 16 bytes'),
    mKiB: z.number().int().min(19456).max(65536),
    t: z.number().int().min(2).max(4),
    p: z.literal(1),
    hashB64: z
      .string()
      .refine((s) => b64ByteLength(s) === 32, 'hash must decode to exactly 32 bytes'),
    asOf: CanonicalRefSchema,
  })
  .strict();
export type PinVerifier = z.infer<typeof PinVerifierSchema>;

// ============ POST /v1/auth/login (§4.2) ============
export const LoginReq = z
  .object({
    loginIdentifier: z.string().min(1).max(64),
    password: z.string().min(10).max(128),
  })
  .strict();
export type LoginReq = z.infer<typeof LoginReq>;

export interface LoginRes {
  controlSession: string;
  expiresAt: number;
  tenantId: string;
  /** The tenant's display name — the enrollment CONFIRM step renders it (api/02-auth §4.2). */
  tenantName: string;
  user: { id: string; name: string };
  /**
   * `people`: who this device may be set up for as their own phone (permission-scoped sync): the
   * store's active people who already have a PIN, and the signed-in owner. Absent from an older
   * server, which only sets up shared devices.
   */
  stores: Array<{ id: string; name: string; people?: Array<{ id: string; name: string }> }>;
  /**
   * Stores where this person may only ASK for their own browser (they do not set devices up): an
   * owner approves it on Perangkat. Absent from an older server.
   */
  requestStores?: Array<{ id: string; name: string }>;
}

// ============ POST /v1/auth/password (§5.4) ============
/** `key`: this request's own, so one asked again after its answer was lost reads as done. */
export const PasswordChangeReq = z
  .object({
    currentPassword: z.string().min(1).max(128),
    newPassword: z.string().min(10).max(128),
    key: zRequestKey.optional(),
  })
  .strict();
export type PasswordChangeReq = z.infer<typeof PasswordChangeReq>;

// ============ POST /v1/devices/enroll (§4.3) ============
/** What a device runs on: a phone, or the Windows counter PC app. */
export const DevicePlatform = z.enum(['android', 'ios', 'windows', 'web']);
export type DevicePlatform = z.infer<typeof DevicePlatform>;

export const EnrollReq = z
  .object({
    deviceId: zId,
    devicePublicKeyB64: z
      .string()
      .refine((s) => b64ByteLength(s) === 32, 'public key must decode to exactly 32 bytes'),
    storeId: zId,
    deviceName: z.string().min(1).max(64),
    platform: DevicePlatform,
    appVersion: z.string().max(32),
    /**
     * The device registration this enrolment REPLACES (§4.3, D27) — set only when an already-enrolled
     * handset re-enrols, e.g. recovering a store whose user roster emptied out (task 168).
     *
     * A new identity is still minted (§7.4: an identity is never resurrected). This names the OLD row
     * so the server can revoke it in the SAME transaction, rather than leaving two `active`
     * registrations for one handset with the old device token still valid. Omitted on a first
     * enrolment, where there is nothing to replace.
     */
    replacesDeviceId: zId.optional(),
    /**
     * Whose own phone this is (permission-scoped sync): it then syncs what that person may read, and
     * only they sign in on it. Omitted for a device the store shares. One of the store's `people`.
     */
    personalUserId: zId.optional(),
  })
  .strict();
export type EnrollReq = z.infer<typeof EnrollReq>;

// ============ Browser requests: a person's own browser, approved by an owner ============
/**
 * `POST /v1/devices/requests` (control session + Idempotency-Key): someone who does not set devices
 * up asks for this browser as their own at one of their stores. The Idempotency-Key is also the
 * browser's secret for collecting the registration once an owner approves it.
 */
export const DeviceRequestReq = EnrollReq.omit({ replacesDeviceId: true, personalUserId: true });
export type DeviceRequestReq = z.infer<typeof DeviceRequestReq>;

/** A request's state as its browser sees it. */
export type DeviceRequestStatus = 'pending' | 'approved' | 'refused';

/** `POST /v1/devices/requests` → 202, and `POST /v1/auth/claim` while it is not approved. */
export interface DeviceRequestRes {
  requestId: string;
  status: DeviceRequestStatus;
}

/**
 * `POST /v1/auth/claim` (no token): the browser collects its registration with the request's
 * Idempotency-Key. 201 with an `EnrollRes` once approved, else 200 with a `DeviceRequestRes`.
 */
export const DeviceClaimReq = z
  .object({
    tenantId: zId,
    deviceId: zId,
    key: z.string().min(16).max(128),
  })
  .strict();
export type DeviceClaimReq = z.infer<typeof DeviceClaimReq>;

/** `GET /v1/devices/requests`: requests waiting for an owner who may approve them. */
export interface DeviceRequestsRes {
  requests: Array<{
    id: string;
    storeId: string;
    userId: string;
    userName: string;
    deviceName: string;
    platform: DevicePlatform;
    requestedAt: number;
  }>;
}

// ============ PUT /v1/users/:userId/web-login ============
/** An owner gives someone a sign-in for the web app: an account name and a first password. */
export const PutWebLoginReq = z
  .object({
    loginIdentifier: z.string().trim().min(3).max(64),
    password: z.string().min(10).max(128),
  })
  .strict();
export type PutWebLoginReq = z.infer<typeof PutWebLoginReq>;

// ============ PATCH /v1/devices/me ============
/** Rename this device, as an owner signed in on it. Same bounds as the name typed at enrolment. */
export const RenameDeviceReq = z.object({ deviceName: z.string().trim().min(1).max(64) }).strict();
export type RenameDeviceReq = z.infer<typeof RenameDeviceReq>;

// ============ device bundle (§5.2) ============
export interface TenantSettings {
  idleLockSeconds: number;
}

// ── The device bundle is the ONE server→client wire type that used to be types-only (task 161). ──
// The bundle is the server→client trust boundary (security-guide §1: "compromised server injecting
// history"); its `store.name` / `tenant.name` / `rolesSnapshot[].name` flow verbatim into the client
// DB (`meta_kv`, `roles_directory`). Like every other wire type here it is now a Zod object parsed at
// its boundary — `applyBundle` (@bolusi/core), the SINGLE writer of the directory tables, parses it
// before the first write, so a malformed/oversized field fails closed instead of landing in the DB.
//
// Constraints are DERIVED FROM THE SPEC, and no further (task 161):
//   • ids: the §5.2 wire type declares every bundle id as a bare `string` — contrast §5.4, which uses
//     `z.string().uuid()`. Entities are UUIDv7 in production, but roles carry non-uuid ids in fixtures
//     and permission ids are `<module>.<action>` slugs, and the directory tables key on these
//     verbatim. So bundle ids are bounded in LENGTH only; a uuid charset here would reject real
//     traffic. The ONE id with a spec-stated format is the permission id (02-permissions §2).
//   • names (store/tenant/role): genuinely free-form display text with no spec length bound — bounded
//     generously so a real name never trips it, while unbounded server text cannot reach the DB. The
//     user name is the exception: §5.4 states `min(1).max(64)`, applied verbatim.
//   • idleLockSeconds: integer seconds with NO range bound — the [60,3600] range is owned by the
//     device-side clamp (`applyBundle` → clampIdleLockSeconds); the spec has the clamp swallow
//     out-of-range values (§6.4), it does not reject the bundle over them.
//   • pinVerifier: SHAPE only. Its §5.3 numeric/byte DoS bounds (SEC-AUTH-01) are owned by
//     `assertVerifierInBounds` on the device (the single verifier-bounds authority, §2.8) — imposing
//     them here would fork that guard and change which error a hostile verifier raises.

/** An opaque server-assigned bundle id (§5.2 types these as bare `string`). Length-bounded only. */
const zBundleId = z.string().min(1).max(64);

/**
 * The permission-id length cap (02-permissions §2). Exported so the SERVER permission registry
 * (`@bolusi/core` `assemblePermissionRegistry`) enforces the SAME bound this client schema does —
 * the two ends of the enrollment-bundle wire agree by construction, not by luck (task 180). Before
 * this was shared, the server registry checked only the `<module>.<action>` shape (no length), so a
 * >64-char id would pass server CI yet be REJECTED here at a real device's enrollment.
 */
export const PERMISSION_ID_MAX_LENGTH = 64;

/** A permission id — the one bundle id with a spec-stated format (02-permissions §2, CI-enforced). */
const zPermissionId = z
  .string()
  .min(1)
  .max(PERMISSION_ID_MAX_LENGTH)
  .regex(/^[a-z][a-z0-9_]*\.[a-z][a-z0-9_]*$/, 'must be a <module>.<action> permission id');

/** A free-form display name (store/tenant/role). No spec length bound → bounded generously. */
const zDisplayName = z.string().min(1).max(200);

/**
 * What a store is (migration 0083): a shop with a counter (`store`), a warehouse that also sells and
 * keeps a Kas counter but takes no servisan (`warehouse`), or a pure warehouse that only keeps stock,
 * buys and sends (`warehouse_only`).
 */
export const StoreKindSchema = z.enum(['store', 'warehouse', 'warehouse_only']);
export type StoreKind = z.infer<typeof StoreKindSchema>;

/** Whether a store of this kind keeps a counter: a Kas drawer and sales. A pure Gudang does not. */
export function keepsCounter(kind: StoreKind): boolean {
  return kind !== 'warehouse_only';
}

/** A limit in rupiah: a whole amount, never negative (core authz/limits.ts). */
const zLimitAmount = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);

/**
 * The bundle's PIN verifier — structural shape only (see the section note). The §5.3 value bounds
 * are re-checked by `assertVerifierInBounds` on the device.
 */
const BundlePinVerifierSchema = z.object({
  algorithm: z.string(),
  saltB64: z.string(),
  mKiB: z.number().int(),
  t: z.number().int(),
  p: z.number().int(),
  hashB64: z.string(),
  asOf: z.object(CanonicalRefSchema.shape),
});

/** A time someone did not work at a store: from when they left until they were back, or null. */
export const StaffAwaySchema = z.object({
  from: z.number().int(),
  to: z.number().int().nullable(),
});
export type StaffAway = z.infer<typeof StaffAwaySchema>;

/** Someone who works, or worked, at a store: what a device of that store is told of them. */
const zStorePerson = z.object({
  id: zBundleId,
  name: z.string().min(1).max(64), // §5.4 user-name bound, applied verbatim
  status: z.enum(['active', 'deactivated']),
  grants: z.array(z.object({ roleId: zBundleId, storeId: zBundleId.nullable() })),
  // When they did not work at this store, so Absensi and Gaji ask nothing of those days.
  away: z.array(StaffAwaySchema).optional(),
  // When Absensi asks nothing of them at this store: at work in another one too, or an owner who
  // left.
  excused: z.array(StaffAwaySchema).optional(),
});

/** Someone at a store being visited, as the visit's pull names them: never their PIN. */
export const VisitPersonSchema = zStorePerson;
export type VisitPerson = z.infer<typeof VisitPersonSchema>;

/**
 * What a device keeps of its store's staff list. The server is updated before the apps, so a field
 * this app does not know yet is dropped, never refused: a refused list would leave the device with
 * old roles and PINs, someone deactivated among them, until it is updated itself. A PIN's verifier
 * is the exception: every field of it says how the PIN is checked, so an unknown one is refused.
 */
export const DeviceBundleSchema = z.object({
  tenant: z.object({ id: zBundleId, name: zDisplayName }),
  // `kind` is optional so a device still applies a bundle from an older server: absent is a shop.
  store: z.object({ id: zBundleId, name: zDisplayName, kind: StoreKindSchema.optional() }),
  // Every store of the business, by name: an owner picks which stores share a central payment
  // method from any device. Optional so a device still applies a bundle from an older server.
  stores: z
    .array(
      z.object({
        id: zBundleId,
        name: zDisplayName,
        kind: StoreKindSchema.optional(),
        /** Present once the store has closed. */
        closed: z.boolean().optional(),
      }),
    )
    .max(500)
    .optional(),
  // idleLockSeconds: integer seconds, NO range bound — the [60,3600] range is owned by the
  // device-side clamp (`applyBundle` → clampIdleLockSeconds), which swallows out-of-range values
  // rather than rejecting the bundle over them (§6.4). `.int()` only: the server always truncates.
  settings: z.object({ idleLockSeconds: z.number().int() }),
  // The first store month (`2026-11`) the books still take records in: the owner closed those
  // before it, or the business had not begun. Only for a device that asks for it, as an app from
  // before refuses a bundle with a key it does not know; so are `excused` and `alsoAt`.
  booksOpenFrom: z
    .string()
    .regex(/^\d{4}-\d{2}$/)
    .optional(),
  // Whose own device this is: only they sign in on it. Null or absent for a shared device.
  personalUserId: zBundleId.nullable().optional(),
  // Only on a personal device, which holds no one else's PIN: who has one, for the staff list.
  pinHolders: z.array(zBundleId).optional(),
  users: z.array(
    zStorePerson.extend({
      photoMediaId: zBundleId.nullable(),
      pinVerifier: BundlePinVerifierSchema.nullable(),
      // For a device that does not ask for `excused`: the last moment they also worked at another
      // store (null while they still do).
      elsewhereUntil: z.number().int().nullable().optional(),
      // The other stores they work at, whose owners' say it takes to change them or their PIN.
      alsoAt: z.array(zBundleId).optional(),
    }),
  ),
  rolesSnapshot: z.array(
    z.object({
      id: zBundleId,
      name: zDisplayName,
      scopeType: z.enum(['tenant', 'store']),
      isSystemDefault: z.boolean(),
      permissionIds: z.array(zPermissionId),
      // A limited role's amounts at this bundle's store, in rupiah; null for a role free of
      // limits. Absent from an older server, which knows no limits; one from before stock
      // opname has no `stockLoss`, which then reads as Rp 0 (an owner approves).
      limits: z
        .object({
          priceDrop: zLimitAmount,
          refund: zLimitAmount,
          credit: zLimitAmount,
          stockLoss: zLimitAmount.default(0),
          advance: zLimitAmount.default(0),
        })
        .nullable()
        .optional(),
    }),
  ),
  permissionsSnapshot: z.array(
    z.object({
      id: zPermissionId,
      module: z.string().min(1).max(64),
      action: z.string().min(1).max(64),
      scope: z.enum(['tenant', 'store']),
      isDangerous: z.boolean(),
      description: z.string().min(1).max(200),
    }),
  ),
});

export type DeviceBundle = z.infer<typeof DeviceBundleSchema>;

export interface EnrollRes {
  deviceId: string;
  deviceToken: string;
  tenant: { id: string; name: string };
  store: { id: string; name: string };
  settings: TenantSettings;
  bundle: DeviceBundle;
  bundleEtag: string;
  serverTime: number;
}

// ============ users (§5.4) ============
/** The stores a person belongs to: each named once. */
const UserStoreIds = z
  .array(zId)
  .min(1)
  .refine((ids) => new Set(ids).size === ids.length, 'a store is named more than once');

export const CreateUserReq = z
  .object({
    name: z.string().min(1).max(64),
    loginIdentifier: z.string().min(1).max(64).nullable(),
    password: z.string().min(10).max(128).nullable(),
    storeIds: UserStoreIds,
    roleIds: z.array(zId).min(1),
    pinVerifier: PinVerifierSchema.nullable(),
    key: zRequestKey.optional(),
  })
  .strict()
  // password requires loginIdentifier (api/02-auth §5.4).
  .refine((v) => v.password === null || v.loginIdentifier !== null, {
    message: 'password requires a loginIdentifier',
    path: ['password'],
  });
export type CreateUserReq = z.infer<typeof CreateUserReq>;

export const UpdateUserReq = z
  .object({
    name: z.string().min(1).max(64).optional(),
    storeIds: UserStoreIds.optional(),
    photoMediaId: zId.nullable().optional(),
    // Replaces every role grant the user holds (§5.4; owner decision 2026-10-27).
    roleIds: z.array(zId).min(1).optional(),
  })
  .strict();
export type UpdateUserReq = z.infer<typeof UpdateUserReq>;

/**
 * `GET /v1/users/workplaces`: the stores where the asker may change staff, and the active people
 * they may move between them. Someone who also works where the asker may not is left out.
 */
export const zWorkplacesResponse = z.object({
  stores: z.array(
    z.object({
      id: zId,
      name: z.string(),
      kind: StoreKindSchema,
      /** Closed: nobody joins it, and who works there can be moved out. */
      closed: z.boolean().optional(),
    }),
  ),
  people: z.array(
    z.object({
      userId: zId,
      name: z.string(),
      roleIds: z.array(zId),
      storeIds: z.array(zId),
    }),
  ),
});
export type WorkplacesResponse = z.infer<typeof zWorkplacesResponse>;

export const PutPinVerifierReq = z
  .object({
    verifierRef: zId,
    verifier: PinVerifierSchema,
  })
  .strict();
export type PutPinVerifierReq = z.infer<typeof PutPinVerifierReq>;

/**
 * `POST /v1/users/:userId/forgotten-pin`: a main owner who forgot their PIN makes a new one on their
 * own phone or browser with their account password. The server places it in time (`asOf`): nobody is
 * signed in to record a change.
 */
export const ForgottenPinReq = z
  .object({
    password: z.string().min(1).max(128),
    verifier: PinVerifierSchema.omit({ asOf: true }).strict(),
  })
  .strict();
export type ForgottenPinReq = z.infer<typeof ForgottenPinReq>;
/** Where the server placed it. */
export const ForgottenPinAnswer = z.object({ userId: z.string(), asOf: CanonicalRefSchema });
export type ForgottenPinAnswer = z.infer<typeof ForgottenPinAnswer>;

// ============ PUT /v1/role-limits (product-scope.md, "Managers, limits, approvals and roles") ============
/** The highest limit a store can set, in rupiah: the largest price line a servisan takes. */
export const ROLE_LIMIT_MAX = 1_000_000_000_000;
const zRoleLimit = z.number().int().min(0).max(ROLE_LIMIT_MAX);
/** A limited role's amounts at one store: those named are replaced, the others stay. */
export const PutRoleLimitsReq = z
  .object({
    storeId: z.string().uuid(),
    roleId: z.string().uuid(),
    priceDrop: zRoleLimit.optional(),
    refund: zRoleLimit.optional(),
    credit: zRoleLimit.optional(),
    stockLoss: zRoleLimit.optional(),
    advance: zRoleLimit.optional(),
  })
  .strict();
export type PutRoleLimitsReq = z.infer<typeof PutRoleLimitsReq>;

// ============ /v1/roles (role editor, main owner) ============
/** The longest role name the editor takes. */
export const ROLE_NAME_MAX = 40;
const zRoleName = z.string().trim().min(1).max(ROLE_NAME_MAX);
/**
 * A new store role, starting as a copy of another (its switches and whether it is limited). `key`:
 * this request's own, so one asked again after its answer was lost makes one role.
 */
export const CreateRoleReq = z
  .object({ name: zRoleName, copyFromRoleId: z.string().uuid(), key: zRequestKey.optional() })
  .strict();
export type CreateRoleReq = z.infer<typeof CreateRoleReq>;

const zRoleSwitches = z.array(z.string().min(1).max(64)).max(200);
/**
 * A store role's name (made roles only), switches, or whether owners' decisions are limited.
 * `switchOn` and `switchOff` flip only the switches named (@bolusi/modules role-abilities) on the
 * role as it is now; `permissionIds`, from older apps, replaces the whole list.
 */
export const UpdateRoleReq = z
  .object({
    name: zRoleName.optional(),
    permissionIds: z.array(z.string().min(1).max(64)).max(200).optional(),
    switchOn: zRoleSwitches.optional(),
    switchOff: zRoleSwitches.optional(),
    limited: z.boolean().optional(),
  })
  .strict()
  .refine(
    (v) => v.permissionIds === undefined || (v.switchOn === undefined && v.switchOff === undefined),
    { message: 'either the whole list or the switches flipped', path: ['permissionIds'] },
  );
export type UpdateRoleReq = z.infer<typeof UpdateRoleReq>;

// ============ PATCH /v1/tenant/settings (§6.4) ============
export const TenantSettingsReq = z
  .object({
    idleLockSeconds: z.number().int(),
  })
  .strict();
export type TenantSettingsReq = z.infer<typeof TenantSettingsReq>;

// ============ POST /v1/tenant/stores, PATCH /v1/tenant/stores/:storeId ============
/** The longest store name: it heads receipts, Kiriman and every store picker. */
export const STORE_NAME_MAX = 60;
/** A store's name as the main owner types it: trimmed, never blank. */
const zStoreName = z.string().trim().min(1).max(STORE_NAME_MAX);

/** `key`: this request's own, so one asked again after its answer was lost adds one store. */
export const CreateStoreReq = z
  .object({ name: zStoreName, kind: StoreKindSchema, key: zRequestKey.optional() })
  .strict();
export type CreateStoreReq = z.infer<typeof CreateStoreReq>;

export const RenameStoreReq = z.object({ name: zStoreName }).strict();
export type RenameStoreReq = z.infer<typeof RenameStoreReq>;

/**
 * `GET /v1/tenant/stores/:id/closing`: what is still at a store. It closes once every count is 0
 * (owner decision 2026-12-27); a store never used goes away instead.
 */
export const StoreClosingRes = z.object({
  /** The only store still open, which stays. */
  lastOpen: z.boolean(),
  /** Nothing was ever recorded there and nobody but the main owners belongs to it. */
  neverUsed: z.boolean(),
  /** Phones and PCs registered there: they may hold work not sent yet. */
  devices: z.number().int(),
  /** Customers' phones not handed back, wherever they are being repaired. */
  servisan: z.number().int(),
  /** Bookings still to come. */
  bookings: z.number().int(),
  /** Items with stock there, Rusak and Titip jual included. */
  items: z.number().int(),
  /** Kiriman on the way to or from it, or not settled. */
  transfers: z.number().int(),
  /** Rupiah in its drawers. */
  cash: z.number().int(),
  /** Customers' Titipan it still holds, in rupiah. */
  deposits: z.number().int(),
  /** What customers paid too much and are owed back, in rupiah. */
  refunds: z.number().int(),
  /** Stock counts begun and not approved or cancelled. */
  opnames: z.number().int(),
  /** Requests waiting for an owner's or Manajer's answer. */
  approvals: z.number().int(),
  /** Work of people who left, waiting for the owner to take it in or not. */
  held: z.number().int(),
  /** Goods ordered from suppliers and still to come. */
  orders: z.number().int(),
  /** Returns still with a supplier. */
  returns: z.number().int(),
});
export type StoreClosingRes = z.infer<typeof StoreClosingRes>;

/** `remove`: take away a store never used, rather than close it. */
export const CloseStoreReq = z.object({ remove: z.boolean() }).strict();
export type CloseStoreReq = z.infer<typeof CloseStoreReq>;

/** `done`: false when something was still there, which `left` says. */
export const CloseStoreRes = z.object({ done: z.boolean(), left: StoreClosingRes });
export type CloseStoreRes = z.infer<typeof CloseStoreRes>;

export const IDLE_LOCK_MIN = 60;
export const IDLE_LOCK_MAX = 3600;
export const IDLE_LOCK_DEFAULT = 300;

/** Clamp idleLockSeconds to [60, 3600] (api/02-auth §6.4). */
export function clampIdleLock(seconds: number): number {
  return Math.max(IDLE_LOCK_MIN, Math.min(IDLE_LOCK_MAX, Math.trunc(seconds)));
}

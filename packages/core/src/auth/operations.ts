// The `auth` module's operation registry (api/02-auth §6.2) — op type → declared `schemaVersion`.
//
// The command runtime resolves an op's version from an `OperationRegistry` (runtime/execute.ts):
// the PIN commands (`auth.changePin` etc.) emit `auth.pin_changed`/`auth.pin_reset`/
// `auth.pin_lockout_cleared` through `ctx.op()`, which fails closed on an unregistered type. This is
// that registry for the auth module. It is the FIRST and only auth op registry in the codebase — not
// a second copy of one (CLAUDE.md §2.8); the server transcribed the PERMISSION registry as a
// stopgap (task 33), but never the op registry, which has no other home.
//
// The runtime-emitted auth ops (`auth.device_enrolled`, `auth.user_switched`, `auth.session_ended`,
// `auth.pin_locked_out`, `auth.permission_denied`) are appended via `emitRuntimeOp`, which does not
// yet consult this registry (a stopgap flagged in runtime/execute.ts for tasks 13/25). They are
// declared here anyway so the auth op set is COMPLETE — when that stopgap is removed the versions
// already agree, and a sweep over auth op types has its full denominator (testing-guide T-14).
import type { OperationRegistry } from '../module/registry.js';

/** The `auth` module id (04 §1) — prefixes every op type and permission below. */
export const AUTH_MODULE_ID = 'auth';

/** The complete `auth` op-type set (api/02-auth §6.2). */
export const AUTH_OP = {
  deviceEnrolled: 'auth.device_enrolled',
  userSwitched: 'auth.user_switched',
  sessionEnded: 'auth.session_ended',
  pinChanged: 'auth.pin_changed',
  pinReset: 'auth.pin_reset',
  pinLockedOut: 'auth.pin_locked_out',
  pinLockoutCleared: 'auth.pin_lockout_cleared',
  permissionDenied: 'auth.permission_denied',
  deviceChangesTransferred: 'auth.device_changes_transferred',
} as const;

/** The entity types the auth ops carry (api/02-auth §6.2). */
export const AUTH_ENTITY = {
  device: 'device',
  authSession: 'auth_session',
  userCredential: 'user_credential',
  permissionDenial: 'permission_denial',
} as const;

/**
 * The `auth` module's permission ids (02-permissions §11.1) — the COMPLETE registry, keyed by a
 * stable camelCase alias. The auth commands (pin-flows.ts) and the `listPermissionDenials` query
 * (queries.ts) reference these, and the module manifest (module.ts) declares them with their
 * canonical scope/isDangerous/description — one home for the string (CLAUDE.md §2.8).
 */
export const AUTH_PERMISSION = {
  userCreate: 'auth.user_create',
  userEdit: 'auth.user_edit',
  userDeactivate: 'auth.user_deactivate',
  userResetPin: 'auth.user_reset_pin',
  pinChange: 'auth.pin_change',
  pinUnlock: 'auth.pin_unlock',
  roleManage: 'auth.role_manage',
  /** Set how far each limited role may go at the store (authz/limits.ts). */
  limitManage: 'auth.limit_manage',
  deviceEnroll: 'auth.device_enroll',
  deviceRevoke: 'auth.device_revoke',
  deviceRead: 'auth.device_read',
  tenantConfigure: 'auth.tenant_configure',
  auditView: 'auth.audit_view',
} as const;

/** The `main_owner` role id (02-permissions §10) — the privileged-target rule pivots on it (§6.6). */
export const MAIN_OWNER_ROLE_ID = 'main_owner';

/**
 * The permission each auth op's author must hold (`OperationDeclaration.permission`). The three PIN
 * commands emit the credential ops; the rest are appended by the runtime outside any command
 * (02-permissions §4: authentication precedes authorization, and a denial or lockout record must
 * not depend on the actor's permissions).
 */
type AuthOpType = (typeof AUTH_OP)[keyof typeof AUTH_OP];

export const AUTH_OP_PERMISSION: Readonly<Record<AuthOpType, string | null>> = {
  [AUTH_OP.deviceEnrolled]: null,
  [AUTH_OP.userSwitched]: null,
  [AUTH_OP.sessionEnded]: null,
  [AUTH_OP.pinChanged]: AUTH_PERMISSION.pinChange,
  [AUTH_OP.pinReset]: AUTH_PERMISSION.userResetPin,
  [AUTH_OP.pinLockedOut]: null,
  [AUTH_OP.pinLockoutCleared]: AUTH_PERMISSION.pinUnlock,
  [AUTH_OP.permissionDenied]: null,
  // Written only by enrolment, like the genesis: the owner proved `auth.device_enroll` to the
  // server's enrol endpoint, and each carried change is still authorized on its own.
  [AUTH_OP.deviceChangesTransferred]: null,
};

/**
 * How "Riwayat perubahan" sorts each auth op: a change to someone's access (`admin`), shown by
 * default, or a sign-in, switch, lockout or blocked attempt (`access`), behind its own filter.
 */
export const AUTH_OP_AUDIT_KIND: Readonly<Record<AuthOpType, 'admin' | 'access'>> = {
  [AUTH_OP.deviceEnrolled]: 'admin',
  [AUTH_OP.userSwitched]: 'access',
  [AUTH_OP.sessionEnded]: 'access',
  [AUTH_OP.pinChanged]: 'admin',
  [AUTH_OP.pinReset]: 'admin',
  [AUTH_OP.pinLockedOut]: 'access',
  [AUTH_OP.pinLockoutCleared]: 'admin',
  [AUTH_OP.permissionDenied]: 'access',
  [AUTH_OP.deviceChangesTransferred]: 'admin',
};

/** The record each auth op is about (`OperationDeclaration.entityType`). */
export const AUTH_OP_ENTITY: Readonly<Record<AuthOpType, string>> = {
  [AUTH_OP.deviceEnrolled]: AUTH_ENTITY.device,
  [AUTH_OP.userSwitched]: AUTH_ENTITY.authSession,
  [AUTH_OP.sessionEnded]: AUTH_ENTITY.authSession,
  [AUTH_OP.pinChanged]: AUTH_ENTITY.userCredential,
  [AUTH_OP.pinReset]: AUTH_ENTITY.userCredential,
  [AUTH_OP.pinLockedOut]: AUTH_ENTITY.userCredential,
  [AUTH_OP.pinLockoutCleared]: AUTH_ENTITY.userCredential,
  [AUTH_OP.permissionDenied]: AUTH_ENTITY.permissionDenial,
  [AUTH_OP.deviceChangesTransferred]: AUTH_ENTITY.device,
};

/** Every auth op type declares `schemaVersion: 1` in v0. */
const AUTH_OP_SCHEMA_VERSIONS: ReadonlyMap<string, number> = new Map(
  Object.values(AUTH_OP).map((type) => [type, 1] as const),
);

/** The `auth` module's operation registry (04 §3) — the runtime's `operations` option. */
export const authOperationRegistry: OperationRegistry = {
  schemaVersionFor: (type) => AUTH_OP_SCHEMA_VERSIONS.get(type),
  // Every auth op is STORE-scoped (01 §6's scope rules; api/02-auth §6.2: "all auth ops are
  // store-scoped"), so the envelope `storeId` is the device's store — which is what these types
  // already recorded before `scope` was declarable (task 17), i.e. this states today's behaviour
  // rather than changing it. Keyed off the same map as the version so the two registries cannot
  // disagree about which types exist.
  scopeFor: (type) => (AUTH_OP_SCHEMA_VERSIONS.has(type) ? 'store' : undefined),
  // No auth op declares a conflict (01 §8.1): identity mutations are online-only, so no offline
  // collision can exist (01 §8.2 says so explicitly — "Identity uniqueness is *not* a Rule-2
  // case"). An auth op therefore never produces a Conflict record.
  conflictFor: () => undefined,
  // No auth op is recorded as part of a unit with another (module/op-units.ts).
  unitFor: () => undefined,
  // Sign-in, PIN and device records are the device's own store's.
  anyStoreFor: () => false,
  // Auth screens are no store visit's: their permissions are judged by the modules' registry.
  homeStoreOnly: () => false,
  // Typed by `AuthOpType`, so a type added to AUTH_OP without a permission entry does not compile.
  permissionFor: (type) =>
    AUTH_OP_SCHEMA_VERSIONS.has(type) ? AUTH_OP_PERMISSION[type as AuthOpType] : undefined,
  // Sign-in, PIN, lockout and device records: every device of the store needs them to let its
  // people sign in offline, whoever they are.
  readPermissionFor: (type) => (AUTH_OP_SCHEMA_VERSIONS.has(type) ? null : undefined),
  entityTypeFor: (type) =>
    AUTH_OP_SCHEMA_VERSIONS.has(type) ? AUTH_OP_ENTITY[type as AuthOpType] : undefined,
  types: () => [...AUTH_OP_SCHEMA_VERSIONS.keys()].sort(),
  get size() {
    return AUTH_OP_SCHEMA_VERSIONS.size;
  },
};

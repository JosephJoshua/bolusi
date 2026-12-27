// Scope validation (05 §9, api/02-auth §6.3). Fail closed — accept only if every rule holds.
// SCOPE_VIOLATION is the single code for the whole set (05 §8 gains no new code); the `reason`
// distinguishes them for the anomaly detail + operator debugging.
//
// Device binding is checked SEPARATELY and EARLIER by the orchestrator (before signature) so an
// op signed by its real device but pushed via another device's token attributes as SCOPE_VIOLATION
// rather than BAD_SIGNATURE. This module carries the rest: tenant/store/user consistency,
// membership-not-status, the media-ref → envelope binding (task 140 Leg B), and the per-type
// extension rules.
import type { TenantDb } from '@bolusi/db-server';
import { StoreKindSchema, type SignedOperation, type StoreKind } from '@bolusi/schemas';

import { mayManageOwnerPin } from '../../auth/permissions.js';
import { departureEnding, departuresOf } from '../../identity/departures.js';
import type { DeviceRecord, OpRegistry } from '../types.js';

/** The per-type extension list (05 §9.5) — spec-fixed op-type strings. Permissions are not checked
 *  here: every type's declared permission is the authorization step's (steps/permission.ts). */
export const GENESIS_TYPE = 'auth.device_enrolled';
export const AUTH_PIN_CHANGED = 'auth.pin_changed';
export const AUTH_DEVICE_CHANGES_TRANSFERRED = 'auth.device_changes_transferred';
export const AUTH_PIN_RESET = 'auth.pin_reset';
export const AUTH_PIN_LOCKOUT_CLEARED = 'auth.pin_lockout_cleared';
export const AUTH_PIN_LOCKED_OUT = 'auth.pin_locked_out';
export const AUTH_SESSION_ENDED = 'auth.session_ended';
export const PLATFORM_CONFLICT_DETECTED = 'platform.conflict_detected';
export const PLATFORM_CONFLICT_ACKNOWLEDGED = 'platform.conflict_acknowledged';

/** A refusal; `tamper: false` marks one an honest device can meet (a stale directory), which is
 *  refused without recording a device anomaly. */
export type ScopeOutcome = null | { readonly reason: string; readonly tamper?: false };

type MediaRefLike = { readonly userId?: unknown; readonly deviceId?: unknown };

/**
 * Every object in `payload` shaped like a media ref (it carries a `mediaId`), at any depth and in
 * arrays. Shape-based rather than per-type paths, so a new op type's refs are bound the moment it
 * declares them. Payload size is capped at the push boundary, which bounds the walk.
 */
function mediaRefsIn(payload: unknown): MediaRefLike[] {
  const found: MediaRefLike[] = [];
  const visit = (value: unknown): void => {
    if (value === null || typeof value !== 'object') return;
    if (Array.isArray(value)) {
      for (const item of value) visit(item);
      return;
    }
    if ('mediaId' in value) found.push(value as MediaRefLike);
    for (const child of Object.values(value)) visit(child);
  };
  visit(payload);
  return found;
}

/** The directory reads the scope step needs, each made once per push batch. */
export interface ScopeLookup {
  storeExists(storeId: string): Promise<boolean>;
  /** What the store is (a shop or a Gudang); asked only of a store that exists. */
  storeKind(storeId: string): Promise<StoreKind>;
  /** When the store closed; null while it is open. */
  closedAt(storeId: string): Promise<number | null>;
  userExists(userId: string): Promise<boolean>;
  /** Whether the user is a member of the store (`user_stores`). */
  worksAt(userId: string, storeId: string): Promise<boolean>;
  /**
   * Whether the user worked at the store at `at` in a membership that has since ended (a staff
   * departure, identity/departures.ts): work they did there then, reaching the server after.
   */
  workedAt(userId: string, storeId: string, at: number): Promise<boolean>;
  /** May the actor reset or unlock the target's PIN as far as owner powers go (auth/permissions). */
  mayManageOwnerPin(actorUserId: string, targetUserId: string): Promise<boolean>;
  /**
   * The device a sign-in session was opened on, while that device is still enrolled; null for a
   * session the server has not seen, or one opened on a device since revoked (a re-enrolled phone
   * ends it under its new registration).
   */
  sessionDevice(sessionId: string): Promise<string | null>;
}

/**
 * The store an op is judged in: its own, or the pushing device's for a tenant-scoped op. A device's
 * ops are its store's, except a store visit's, which are the visited store's (`checkScope`).
 */
export function actingStoreOf(
  op: Pick<SignedOperation, 'storeId'>,
  device: Pick<DeviceRecord, 'storeId'>,
): string | null {
  return op.storeId ?? device.storeId;
}

/** Whether `op` is written into a store other than the pushing device's own (a store visit). */
export function visitsAnotherStore(
  op: Pick<SignedOperation, 'storeId'>,
  device: Pick<DeviceRecord, 'storeId'>,
): boolean {
  return op.storeId !== null && op.storeId !== device.storeId;
}

/** What kind of store `storeId` is by the server's own record; null for no such store. */
export async function storeKindIn(db: TenantDb, storeId: string): Promise<StoreKind | null> {
  const row = await db
    .selectFrom('stores')
    .select('kind')
    .where('id', '=', storeId)
    .executeTakeFirst();
  return row === undefined ? null : StoreKindSchema.parse(row.kind);
}

/** When `storeId` closed by the server's own record; null while it is open, or for no such store. */
export async function storeClosedAt(db: TenantDb, storeId: string): Promise<number | null> {
  const row = await db
    .selectFrom('stores')
    .select('closedAt')
    .where('id', '=', storeId)
    .executeTakeFirst();
  return row?.closedAt == null ? null : Number(row.closedAt);
}

/**
 * Memoizes the scope step's reads for one push transaction. A batch is one device's ops, nearly
 * always one store and one author, so this turns per-op reads into one per batch. Lives only for one
 * transaction, so a directory change between pushes is always seen.
 */
export function createScopeLookup(db: TenantDb, tenantId: string): ScopeLookup {
  const cache = new Map<string, Promise<boolean>>();
  const kinds = new Map<string, Promise<StoreKind>>();
  const closings = new Map<string, Promise<number | null>>();
  const once = (key: string, load: () => Promise<unknown>) => {
    let value = cache.get(key);
    if (value === undefined) {
      value = load().then((row) => row !== undefined && row !== false);
      cache.set(key, value);
    }
    return value;
  };
  return {
    storeExists: (storeId) =>
      once(`store:${storeId}`, () =>
        db.selectFrom('stores').select('id').where('id', '=', storeId).executeTakeFirst(),
      ),
    storeKind: (storeId) => {
      let kind = kinds.get(storeId);
      if (kind === undefined) {
        kind = db
          .selectFrom('stores')
          .select('kind')
          .where('id', '=', storeId)
          .executeTakeFirstOrThrow()
          .then((row) => StoreKindSchema.parse(row.kind));
        kinds.set(storeId, kind);
      }
      return kind;
    },
    closedAt: (storeId) => {
      let closed = closings.get(storeId);
      if (closed === undefined) {
        closed = storeClosedAt(db, storeId);
        closings.set(storeId, closed);
      }
      return closed;
    },
    userExists: (userId) =>
      once(`user:${userId}`, () =>
        db.selectFrom('users').select('id').where('id', '=', userId).executeTakeFirst(),
      ),
    worksAt: (userId, storeId) =>
      once(`member:${userId}:${storeId}`, () =>
        db
          .selectFrom('userStores')
          .select('userId')
          .where('userId', '=', userId)
          .where('storeId', '=', storeId)
          .executeTakeFirst(),
      ),
    workedAt: async (userId, storeId, at) =>
      departureEnding(await departuresOf(db, userId, storeId), at) !== null,
    mayManageOwnerPin: (actorUserId, targetUserId) =>
      once(`ownerPin:${actorUserId}:${targetUserId}`, () =>
        mayManageOwnerPin(db, tenantId, actorUserId, targetUserId),
      ),
    // Not memoized: a session opened earlier in the same batch is folded before its end arrives.
    sessionDevice: async (sessionId) =>
      (
        await db
          .selectFrom('authSessions as s')
          .innerJoin('devices as d', 'd.id', 's.deviceId')
          .select('s.deviceId')
          .where('s.id', '=', sessionId)
          .where('d.status', '!=', 'revoked')
          .executeTakeFirst()
      )?.deviceId ?? null,
  };
}

/**
 * Validate scope for a chain-valid, signature-valid op. All lookups run under RLS (tenant-bound
 * handle), so a store/user id belonging to another tenant is simply invisible → not found →
 * SCOPE_VIOLATION.
 */
export async function checkScope(
  lookup: ScopeLookup,
  op: SignedOperation,
  device: DeviceRecord,
  registry: OpRegistry,
  /** The op is the decision of an op that may be written from here (an approval): so may it. */
  ledFromHere = false,
): Promise<ScopeOutcome> {
  // §9.2: op tenant == device tenant.
  if (op.tenantId !== device.tenantId) {
    return { reason: 'op tenantId does not match the device tenant' };
  }

  // Only the server writes a business module's records as the system: `source` is what a servisan
  // shows as the customer's own answer or an automatic message. A device writes its own auth
  // records that way (enrolment, a lock, a lockout).
  if (op.source === 'system' && !op.type.startsWith('auth.')) {
    return { reason: `op type ${op.type} is written as the system only by the server` };
  }

  // §9.2: op store is null (tenant-scoped) or a store of the tenant.
  if (op.storeId !== null) {
    if (!(await lookup.storeExists(op.storeId))) {
      return { reason: 'op storeId is not a store of the tenant' };
    }
  }

  // §9.2 (D22, task 157) LEG 1 — a STORE-scoped op TYPE must carry a store. An op whose declared
  // type is store-scoped (01 §6; `OperationDeclaration.scope`, default `'store'`) but whose envelope
  // `storeId` is null is MALFORMED, and it is the dodge that makes the equality rule below
  // bypassable: that rule can only fire on a NON-null store, so `storeId = null` slipped past it
  // while the mutation appliers — which resolve their target row from `entityId`, not from
  // `op.storeId` — happily wrote into ANOTHER store (`notes` RLS is tenant-only). Worse, a null
  // store widens PULL scope (`storeId = device.storeId OR storeId IS NULL`, api/01-sync §4.1), so
  // every device in the victim store re-folds the forgery locally. Rejected here as SCOPE_VIOLATION
  // rather than SCHEMA_INVALID because `storeId` is an ENVELOPE field and §9 owns envelope
  // tenant/store/user consistency; §8's SCHEMA_INVALID is the PAYLOAD verdict and never inspects it.
  //
  // The scope is READ FROM THE DECLARING MODULE, never hardcoded here: a new store-scoped op type is
  // covered the moment it is declared, and a genuinely tenant-scoped type must say so. That is what
  // keeps `platform.user_locale_changed` — tenant-scoped, `storeId` legitimately null, the
  // preference follows the user to every device (01 §6) — accepted by this very rule.
  //
  // An UNKNOWN type resolves `undefined` and is deliberately left alone: the schema step answers it
  // as `UNKNOWN_TYPE` (05 §8), and rejecting it here would mis-attribute it to scope.
  if (registry.scopeOf(op.type) === 'store' && op.storeId === null) {
    return { reason: 'a store-scoped op type must carry a storeId, not null' };
  }

  // A closed store takes only what settles it (owner decision 2026-12-27). What its people recorded
  // before it closed is judged as ever, however late it arrives.
  const closedAt = op.storeId === null ? null : await lookup.closedAt(op.storeId);
  if (
    closedAt !== null &&
    op.timestamp >= closedAt &&
    !ledFromHere &&
    !registry.anyStore(op.type, true)
  ) {
    return {
      reason: `op type ${op.type} is not written in a store that has closed`,
      tamper: false,
    };
  }

  // §9.2 (D22, task 157): a device writes its own store's ops, and another store's only as someone
  // who works there (a store visit, owner decision 2026-12-09: an owner answers store B's requests
  // from the phone set up at store A). The author must be a member of the op's store, so a mechanic
  // cannot record a note in another branch's book; whether they may do the thing there is the
  // permission and rule steps', judged in the op's store (`actingStoreOf`), and a shared device
  // needs the author's decision session for it (pipeline step 9). Membership is checked for the
  // author named, which the personal-device rule below and the decision proof bind to a real person.
  //
  // A TENANT-scoped op (`storeId = null`) is NOT a cross-store write and passes: a MEMBER device
  // legitimately emits `platform.user_locale_changed` (tenant-scoped, 01 §6).
  //
  // WHY NO SYSTEM-DEVICE BRANCH: system ops are built by `appendSystemOp`, which INSERTs straight
  // through `insertOperationRow` inside the push transaction and never calls `checkScope` (01 §3.6).
  // If a refactor ever routes system ops through this step, conflict detection's ops (which carry
  // the conflicted entity's store) are refused here: that is the intended tripwire.
  if (op.storeId !== null && op.storeId !== device.storeId) {
    // What settles a closed store was written there after it closed: an earlier time is a clock set
    // back, which would pass the rules that keep its drawers empty.
    if (
      closedAt !== null &&
      op.timestamp < closedAt &&
      !ledFromHere &&
      registry.anyStore(op.type, true) &&
      !registry.anyStore(op.type, false)
    ) {
      return { reason: `op type ${op.type} is dated before the store closed`, tamper: false };
    }
    if (!ledFromHere && !registry.anyStore(op.type, closedAt !== null)) {
      return {
        reason: `op type ${op.type} is written only by its own store's devices`,
        // Settling a closed store that has opened again meanwhile: the device had not heard.
        ...(registry.anyStore(op.type, true) ? { tamper: false as const } : {}),
      };
    }
    // Someone who has since left that store wrote it while they worked there: the permission step
    // refuses it as theirs who left, which the owner may still take in (departed.ts).
    if (
      !(await lookup.worksAt(op.userId, op.storeId)) &&
      !(await lookup.workedAt(op.userId, op.storeId, op.timestamp))
    ) {
      return {
        reason: 'op storeId is another store of the tenant, where its author does not work',
      };
    }
  }

  // A module that does not work in every kind of store (`ModuleManifest.places`: a Gudang takes no
  // servisan) has nothing written in the others. A tenant-scoped op (a part's barcode, given as its
  // label prints at a Gudang) is written where the device is. Not tamper: a store can change kind
  // while a device is offline.
  const places = registry.placesOf(op.type);
  const writtenAt = op.storeId ?? device.storeId;
  if (writtenAt !== null && places !== undefined) {
    const kind = await lookup.storeKind(writtenAt);
    if (!places.includes(kind)) {
      return {
        reason: `op type ${op.type} is not written in a store of kind ${kind}`,
        tamper: false,
      };
    }
  }

  // §9.3: op userId is a MEMBER of the tenant directory. Membership only: an author deactivated
  // while the device was offline is the authorization step's refusal (owner decision 2026-10-26),
  // not a scope violation, so it raises no tamper alarm.
  if (!(await lookup.userExists(op.userId))) {
    return { reason: 'op userId is not a member of the tenant directory' };
  }

  // A personal device (migration 0031) is one person's: it is synced only what they may read, and
  // only they sign in on it. So it may write only as them. Without this, a tampered personal phone
  // could sign as anyone in the business (its owner, say) and the server would take it, since the
  // device's key is valid. Two records are about the device itself, not anyone's work: its genesis,
  // which the owner who set it up signs, and a re-enrolment's audit record. A deactivated person's
  // phone writes nothing more: their own changes are refused by the authorization step.
  if (
    device.personalUserId !== null &&
    op.userId !== device.personalUserId &&
    op.type !== GENESIS_TYPE &&
    op.type !== AUTH_DEVICE_CHANGES_TRANSFERRED
  ) {
    return { reason: "a personal device's op must be by the person it is set up for" };
  }

  // §9 media-ref binding (task 140 Leg B; 06 §3.2). A payload's `mediaRef` is self-describing: it
  // carries its OWN `userId`/`deviceId` (06 §3.2 — "capture and attach happen in one command", so
  // in v0 they duplicate the envelope). Bind them to the ENVELOPE's authenticated signer, exactly
  // as §9.1 binds the op `deviceId` to the token device. Without this a device signs a note whose
  // ref names ANOTHER device's `mediaId`, and a puller renders that device's photo as this note's
  // evidence with zero verification (task 140's composed evidence-substitution attack). Universal,
  // not per-type: the ref is the shared `zMediaRef` fragment (06 §3.2, defined once — CLAUDE.md
  // §2.8), so ANY op carrying one at `payload.mediaRef` is bound here, not just `notes.note_created`.
  //
  // This runs BEFORE the schema step (pipeline step 6, SCHEMA_INVALID), so guard the comparison: a
  // STRUCTURALLY-VALID ref whose id is a string that mismatches is a binding violation
  // (SCOPE_VIOLATION); a structurally-malformed ref (absent/non-string id, or a `mediaRef` that is
  // not an object) is LEFT for the schema step — we compare only when the id is present as a string,
  // so a malformed payload is never mis-attributed to scope, and 127's per-version schema gate is
  // not weakened. A null `mediaRef` (no photo, 05 §3) has nothing to bind and is skipped.
  //
  // WHAT IS NOT CHECKED HERE, and cannot be: media EXISTENCE/ownership of `mediaId`. The op syncs
  // independently of the file and the server never cross-validates a push against `media` rows
  // (api/03 §1, 06 §4, FR-1138) — the referenced media may not have been uploaded (or `init`-ed)
  // yet. So this binds the SIGNER; `mediaId` existence stays defended downstream by download scope
  // (api/03 §2) + the client's `sha256` pre-display check (task 140 Leg A). Residual in task 140.
  //
  // EVERY ref in the payload is bound, wherever it sits: repair ops carry them at
  // `photos.front`…, `handoverPhoto`, `signature` and in arrays, and a ref the walk skipped would let
  // a device cite a colleague's capture as its own evidence.
  for (const ref of mediaRefsIn(op.payload)) {
    if (typeof ref.deviceId === 'string' && ref.deviceId !== op.deviceId) {
      return { reason: 'a media ref deviceId does not match the envelope device' };
    }
    if (typeof ref.userId === 'string' && ref.userId !== op.userId) {
      return { reason: 'a media ref userId does not match the envelope user' };
    }
  }

  // §9.5 per-type extension rules.
  switch (op.type) {
    case GENESIS_TYPE:
      // Genesis structural: seq 1, entityId == the device's own id.
      if (op.seq !== 1 || op.entityId !== op.deviceId) {
        return {
          reason: 'auth.device_enrolled must be the device genesis (seq 1, entityId = deviceId)',
        };
      }
      return null;

    case AUTH_DEVICE_CHANGES_TRANSFERRED: {
      // A re-enrolled phone's audit record: about the device that signs it, moving changes from
      // OTHER registrations. The server may never have known those (that is why the phone
      // re-enrolled), so it cannot check them further; each carried change is checked on its own.
      const from = (op.payload as { fromDeviceIds?: unknown }).fromDeviceIds;
      if (op.entityId !== op.deviceId || (Array.isArray(from) && from.includes(op.deviceId))) {
        return {
          reason: `${op.type} must name the signing device and move changes from other devices`,
        };
      }
      return null;
    }

    case AUTH_PIN_CHANGED:
      // Self only: envelope userId == entityId (target).
      if (op.userId !== op.entityId) {
        return { reason: 'auth.pin_changed may only target the acting user (userId == entityId)' };
      }
      return null;

    case AUTH_PIN_RESET:
    case AUTH_PIN_LOCKOUT_CLEARED: {
      // An owner's PIN is the main owner's to manage (owner powers): blocks a store owner taking
      // over the main owner or a peer owner, api/02-auth §6.6; unlocking an owner's PIN is the
      // same takeover's first step. The permission itself is the authorization step's.
      // Not tamper: the device judged from its bundle, and someone made an owner since it last
      // synced is an owner here too.
      if (!(await lookup.mayManageOwnerPin(op.userId, op.entityId))) {
        return {
          reason: `${op.type} on an owner requires the actor to be the main owner`,
          tamper: false,
        };
      }
      return null;
    }

    case AUTH_PIN_LOCKED_OUT:
      // The tenth wrong PIN is recorded as the person whose PIN it was (api/02-auth §6.3): nobody
      // records a lockout in a colleague's name.
      if (op.userId !== op.entityId) {
        return { reason: 'auth.pin_locked_out must be signed as the locked-out user' };
      }
      return null;

    case AUTH_SESSION_ENDED: {
      // A sign-in ends on the device it was opened on: no other device closes it, so the record of
      // who was signed in where cannot be rewritten from elsewhere. One the server has not seen yet
      // (it arrives later), or one of a revoked phone that came back re-enrolled, folds as ever.
      const openedOn = await lookup.sessionDevice(op.entityId);
      if (openedOn !== null && openedOn !== op.deviceId) {
        return { reason: 'auth.session_ended may only end a session opened on the same device' };
      }
      return null;
    }

    case PLATFORM_CONFLICT_DETECTED:
      // Only a tenant SYSTEM device may emit conflict_detected; it is server-built (appendSystemOp),
      // never pushed by a member device.
      if (device.kind !== 'system') {
        return {
          reason: 'platform.conflict_detected may only originate from the tenant system device',
        };
      }
      return null;

    case PLATFORM_CONFLICT_ACKNOWLEDGED:
      // Member devices acknowledge; no extra structural rule here (permission is command-side).
      return null;

    default:
      return null;
  }
}

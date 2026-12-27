// Device enrollment flow logic (api/02-auth §4.1; SEC-DEV-05).
//
// THE STEP ORDER IS THE CONTRACT (§4.1), and each step's placement is load-bearing:
//   1. generate deviceId + Ed25519 keypair; private seed → SecureStore IMMEDIATELY, and it never
//      leaves the device (SEC-DEV-05).
//   2. persist an enrollment draft (deviceId + Idempotency-Key) BEFORE the POST, so a crash-retry
//      reuses the SAME key (§4.3): the server returns the stored response verbatim (token included),
//      and the device is never double-registered.
//   3. POST /v1/devices/enroll.
//   4. on the response: token → SecureStore, bundle → the client DIRECTORY tables (before ANY command
//      executes — the evaluator reads exactly those, 02-permissions §6 bootstrap rule).
//   5. genesis op `auth.device_enrolled` (seq 1) — appended ONLY AFTER the directory persist, so the
//      one op whose validity never depends on directory state is also the one written before there is
//      a directory to depend on (§4.1 step 6; evaluator-exempt, 02-permissions §4).
//
// Enrollment logs NOBODY in (§4.4): it returns with no open session — the device shows the switcher,
// and the enrolling owner authenticates by PIN like everyone else.
import type { DevicePlatform, SignedOperation } from '@bolusi/schemas';
import type { Kysely } from 'kysely';

import type { CryptoPort } from '../crypto/port.js';
import { bytesToBase64 } from '../crypto/bytes.js';
import type { AppendedOp } from '../oplog/append.js';
import type { CommandRuntime, DeviceIdentity } from '../runtime/execute.js';
import type { IdSource } from '../runtime/ports.js';
import { resetSyncStateForNewDevice } from '../sync/state.js';
import { applyBundle } from './bundle-apply.js';
import { carryOverUnsyncedChanges } from './carry-over.js';
import { markDeviceSetupPending } from './device-setup.js';
import { AUTH_ENTITY, AUTH_OP } from './operations.js';
import type { EnrollResponse, EnrollTransportPort, KeyStorePort } from './ports.js';
import {
  deleteMeta,
  FIRST_PIN_USER_META_KEY,
  deviceHasGenesis,
  readMeta,
  writeMeta,
  DEVICE_ID_META_KEY,
  STORE_ID_META_KEY,
} from './repo.js';

/** The `meta_kv` key holding the in-flight enrollment draft (crash-retry state). */
export const ENROLLMENT_DRAFT_KEY = 'auth.enrollment_draft';

/** The persisted, crash-durable part of an in-flight enrollment (§4.3 Idempotency-Key reuse). */
interface EnrollmentDraft {
  readonly deviceId: string;
  readonly idempotencyKey: string;
  readonly devicePublicKeyB64: string;
  /** The registration an earlier attempt made and lost the answer of; the server ends it. */
  readonly replacesDeviceId?: string;
}

/** What the server says when this draft already registered a device, whose answer never arrived. */
const ALREADY_REGISTERED: readonly unknown[] = ['IDEMPOTENCY_CONFLICT', 'ENROLL_DEVICE_ID_TAKEN'];

/** The device already holds another store's data, so it cannot be registered into this one. */
export class OtherStoreError extends Error {
  readonly code = 'OTHER_STORE';

  constructor() {
    super('a phone that holds a store’s data can only be re-enrolled into that store');
    this.name = 'OtherStoreError';
  }
}

export interface EnrollmentDeps<DB> {
  readonly db: Kysely<DB>;
  /**
   * Run `fn` inside ONE driver transaction on the same connection as `db`, rolling back on any throw
   * (task 179). `applyBundle` writes six directory/meta rows and THEN re-checks the PIN verifier
   * bounds (`assertVerifierInBounds`, SEC-AUTH-01) LAST — a mid-apply throw there would otherwise
   * leave a partial directory. The refresh path (`bootstrap/bundle.ts`) already wraps its apply this
   * way; this makes enrollment do the same. Wire it to the SAME `ClientDb.transaction` refresh uses,
   * so a rollback is a real driver rollback (§2.8 — one transaction mechanism, both bundle paths).
   */
  readonly transaction: <T>(fn: () => Promise<T>) => Promise<T>;
  readonly crypto: CryptoPort;
  readonly idSource: IdSource;
  readonly keystore: KeyStorePort;
  readonly transport: EnrollTransportPort;
  /**
   * Build the command runtime for the newly-known device identity. Enrollment cannot pre-build it —
   * the deviceId, tenantId and storeId are only known mid-flow — so the app supplies a factory that
   * closes over the shared ports (evaluator, store, crypto, clock…) and the keystore-backed signing
   * key. Used only to emit the genesis op through the sanctioned channel (04 §5.1).
   */
  readonly runtimeFor: (device: DeviceIdentity) => CommandRuntime;
  /**
   * Re-fold the record an op belongs to (`ProjectionEngine.refoldEntityOf`), used when a re-enrolled
   * phone carries its unsynced changes over to the new device.
   */
  readonly refold: (op: SignedOperation) => Promise<unknown>;
}

export interface EnrollmentParams {
  /** The owner who logged in (§4.2) — the genesis op's `userId` (§4.1 step 6). */
  readonly ownerUserId: string;
  /** The control session minted by `POST /v1/auth/login` (§4.2). */
  readonly controlSession: string;
  readonly storeId: string;
  readonly deviceName: string;
  readonly platform: DevicePlatform;
  readonly appVersion: string;
  /**
   * The registration this enrolment replaces: the server revokes it in the same transaction. Left
   * out when the server revoked it already.
   */
  readonly replacesDeviceId?: string;
  /**
   * The server no longer takes that registration's token, so it may be gone there or not theirs to
   * end: register all the same if the server will not replace it.
   */
  readonly oldRegistrationLost?: boolean;
  /** Whose own phone this is (permission-scoped sync). Left out for one the store shares. */
  readonly personalUserId?: string;
}

export interface EnrollmentResult {
  readonly deviceId: string;
  readonly response: EnrollResponse;
  readonly genesis: readonly AppendedOp[];
  /** How many unsynced changes from an earlier registration of this phone were carried over. */
  readonly carriedOver: number;
  /** Enrollment opens no session (§4.4) — always false. Present so the property is asserted, not assumed. */
  readonly loggedIn: false;
}

/**
 * Run (or resume) device enrollment (api/02-auth §4.1). Resumable: a draft persisted before the POST
 * makes a crash-retry reuse the same Idempotency-Key and never double-register. Idempotent at the
 * genesis step too — a device that already has seq 1 is not re-enrolled.
 */
export async function runEnrollment<DB>(
  deps: EnrollmentDeps<DB>,
  params: EnrollmentParams,
): Promise<EnrollmentResult> {
  // RE-ENROLMENT. A phone that was enrolled before keeps its data, so it may only rejoin the store
  // that data belongs to: its records and unsynced changes are that store's (the screen offers no
  // other store; this is the backstop).
  const previousStoreId = await readMeta(deps.db, STORE_ID_META_KEY);
  if (previousStoreId !== null && previousStoreId !== params.storeId) {
    throw new OtherStoreError();
  }

  // Step 3 — POST with the draft's Idempotency-Key (reused on retry, §4.3).
  const { draft, response } = await register(deps, params);

  // Step 4 — token to SecureStore, THEN the bundle into the directory tables. The directory persist
  // precedes any command, so the first evaluator read has rows (§6 bootstrap rule). `applyBundle` is
  // wrapped in one transaction (task 179): its last step re-checks the PIN verifier bounds and can
  // throw AFTER the tenant/store/user/role rows are written, so a bare call would leave a partial
  // directory. The token write stays OUTSIDE — it is a SecureStore write, not a DB row, and a resumed
  // run reuses the same idempotency key so a persisted token is not a partial-state hazard.
  await deps.keystore.persistDeviceToken(response.deviceToken);
  await deps.transaction(() => applyBundle(deps.db, response.bundle));

  // Step 5 — the genesis op, ONLY after the directory persist. Guarded so a resumed run that already
  // appended it does not attempt a second seq 1 (which would fail the genesis rules, 05 §9.5).
  const runtime = deps.runtimeFor({
    tenantId: response.tenant.id,
    storeId: response.store.id,
    deviceId: draft.deviceId,
  });
  let genesis: readonly AppendedOp[] = [];
  if (!(await deviceHasGenesis(deps.db, draft.deviceId))) {
    genesis = await runtime.emitRuntimeOp({
      type: AUTH_OP.deviceEnrolled,
      entityType: AUTH_ENTITY.device,
      entityId: draft.deviceId,
      payload: {
        storeId: response.store.id,
        deviceName: params.deviceName,
        devicePublicKeyB64: draft.devicePublicKeyB64,
      },
      userId: params.ownerUserId,
      source: 'system',
    });
  }

  // Step 6 — re-enrolment only: the unsynced changes the owner just reviewed move to the new
  // device, after its genesis, and the sync state starts over for the new registration. Both are
  // safe to repeat, so a crash-resumed run simply does them again (a no-op once done).
  const { carried } = await carryOverUnsyncedChanges(
    {
      db: deps.db,
      crypto: deps.crypto,
      secretKey: deps.keystore.getSigningKey(),
      refold: deps.refold,
    },
    runtime,
    { deviceId: draft.deviceId, ownerUserId: params.ownerUserId },
  );
  if ((await readMeta(deps.db, DEVICE_ID_META_KEY)) !== draft.deviceId) {
    await resetSyncStateForNewDevice(deps.db);
  }

  // Step 7 — persist the device identity to `meta_kv` (10-db §9; task 88), BEFORE the draft is
  // deleted. The ordering is the guarantee: a crash between these writes and the delete leaves a
  // device whose identity is recoverable (deviceId/storeId already durable AND the draft still
  // there), never one whose identity is gone. `storeId` comes from the ENROLL RESPONSE, not the
  // bundle — §7.4's store binding is irreversible and `applyBundle` runs on every refresh, so
  // writing it here is the one place a store binding may be set (bundle-apply.ts writes only tenant).
  await writeMeta(deps.db, DEVICE_ID_META_KEY, draft.deviceId);
  await writeMeta(deps.db, STORE_ID_META_KEY, response.store.id);
  // The enrolling owner proved who they are with a password just now, so they alone may make their
  // own first PIN here, and only if the server has none for them (pin-flows.ts `setFirstPin`).
  // Not on someone else's own phone, where the owner will never sign in.
  const owner = response.bundle.users.find((user) => user.id === params.ownerUserId);
  const personal = response.bundle.personalUserId ?? null;
  if (
    owner !== undefined &&
    owner.pinVerifier === null &&
    (personal === null || personal === params.ownerUserId)
  ) {
    await writeMeta(deps.db, FIRST_PIN_USER_META_KEY, params.ownerUserId);
  }
  // The same owner then sets the device up (printer, camera, ...) once they are in.
  await markDeviceSetupPending(deps.db, params.ownerUserId);

  await deleteMeta(deps.db, ENROLLMENT_DRAFT_KEY); // enrollment complete — the draft is spent
  return { deviceId: draft.deviceId, response, genesis, carriedOver: carried, loggedIn: false };
}

/**
 * Register the device with its draft. The server keeps one answer per draft, for the exact request
 * it got: when an earlier attempt registered but its answer was lost, and the name, store or app
 * version has changed since (or a day has passed), it refuses the draft for good. Then a new draft
 * registers instead and ends the registration nobody holds the token of.
 */
async function register<DB>(
  deps: EnrollmentDeps<DB>,
  params: EnrollmentParams,
): Promise<{ readonly draft: EnrollmentDraft; readonly response: EnrollResponse }> {
  let draft = await loadOrCreateDraft(deps);
  let renewed = false;
  let replaces = params.replacesDeviceId;
  for (;;) {
    const replacesDeviceId = draft.replacesDeviceId ?? replaces;
    try {
      const response = await deps.transport.enroll(params.controlSession, draft.idempotencyKey, {
        deviceId: draft.deviceId,
        devicePublicKeyB64: draft.devicePublicKeyB64,
        storeId: params.storeId,
        deviceName: params.deviceName,
        platform: params.platform,
        appVersion: params.appVersion,
        ...(replacesDeviceId === undefined ? {} : { replacesDeviceId }),
        ...(params.personalUserId === undefined ? {} : { personalUserId: params.personalUserId }),
      });
      return { draft, response };
    } catch (error) {
      const code = (error as { readonly code?: unknown } | null)?.code;
      if (!renewed && params.controlSession !== '' && ALREADY_REGISTERED.includes(code)) {
        // Not while only collecting an approved browser (no session): a new draft asks from scratch.
        renewed = true;
        // An owner still asked about the spent draft would see this browser twice. Not taken back
        // (no internet, say), it waits on Perangkat until an owner refuses it.
        await deps.transport
          .withdraw?.(draft.idempotencyKey, draft.deviceId)
          .catch(() => undefined);
        // The spent draft goes first: it must never be resumed with the new draft's key.
        await deleteMeta(deps.db, ENROLLMENT_DRAFT_KEY);
        draft = await createDraft(deps, draft.deviceId);
      } else if (
        draft.replacesDeviceId !== undefined &&
        (code === 'NOT_FOUND' || code === 'PERMISSION_DENIED')
      ) {
        // The lost registration is not theirs to end (another business's, or they may not block a
        // device): register all the same, and it stays listed on Perangkat for an owner to block.
        draft = {
          deviceId: draft.deviceId,
          idempotencyKey: draft.idempotencyKey,
          devicePublicKeyB64: draft.devicePublicKeyB64,
        };
        await writeMeta(deps.db, ENROLLMENT_DRAFT_KEY, JSON.stringify(draft));
      } else if (
        replaces !== undefined &&
        params.oldRegistrationLost === true &&
        (code === 'NOT_FOUND' || code === 'PERMISSION_DENIED')
      ) {
        replaces = undefined;
      } else {
        throw error;
      }
    }
  }
}

/** The browser request or registration under way, for taking a request back; null when none is. */
export async function readEnrollmentDraft<DB>(
  db: Kysely<DB>,
): Promise<Pick<EnrollmentDraft, 'deviceId' | 'idempotencyKey'> | null> {
  const draft = await readMeta(db, ENROLLMENT_DRAFT_KEY);
  return draft === null ? null : (JSON.parse(draft) as EnrollmentDraft);
}

/**
 * Resume an in-flight enrollment from the persisted draft, or start a fresh one: generate the
 * deviceId + keypair (§4.1 step 1), persist the private seed to SecureStore immediately, mint the
 * Idempotency-Key, and persist the draft BEFORE any network call (§4.3).
 */
async function loadOrCreateDraft<DB>(deps: EnrollmentDeps<DB>): Promise<EnrollmentDraft> {
  const existing = await readMeta(deps.db, ENROLLMENT_DRAFT_KEY);
  if (existing !== null) {
    // RESUME (§4.3). The private seed was persisted to SecureStore on the FIRST attempt (the fresh
    // branch below, via `persistDevicePrivateKey`), but after a process restart it is NOT in the
    // keystore's in-memory cache. The genesis emit signs SYNCHRONOUSLY through `getSigningKey()`
    // (05 §2.2), which reads ONLY that cache — so reload it here, on the one branch that skips the
    // persist-and-cache. Without this, a crash between the enroll POST and the genesis leaves the
    // device PERMANENTLY un-enrollable: on a fresh keystore every retry throws "device signing key
    // not loaded" before `deviceId` persists, and the wizard buckets the status-less error as
    // "offline" forever. A draft can only exist once the seed was persisted (the fresh branch writes
    // the seed BEFORE the draft), so the reload always finds it. This makes the two branches
    // symmetric: fresh persists-and-caches, resume reloads.
    await deps.keystore.loadSigningKey();
    return JSON.parse(existing) as EnrollmentDraft;
  }
  return createDraft(deps);
}

async function createDraft<DB>(
  deps: EnrollmentDeps<DB>,
  replacesDeviceId?: string,
): Promise<EnrollmentDraft> {
  const deviceId = deps.idSource();
  const keypair = deps.crypto.ed25519Keygen();
  // Step 1: the private seed goes to SecureStore immediately and never transmits (SEC-DEV-05).
  await deps.keystore.persistDevicePrivateKey(keypair.secretKey);

  const draft: EnrollmentDraft = {
    deviceId,
    idempotencyKey: deps.idSource(),
    devicePublicKeyB64: bytesToBase64(keypair.publicKey),
    ...(replacesDeviceId === undefined ? {} : { replacesDeviceId }),
  };
  await writeMeta(deps.db, ENROLLMENT_DRAFT_KEY, JSON.stringify(draft));
  return draft;
}

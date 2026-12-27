// The injected effect seams the auth runtime needs beyond the command runtime's (runtime/ports.ts).
//
// @bolusi/core is PLATFORM-FREE (08 §3.3): it never imports expo-secure-store or a transport. These
// interfaces are what `apps/mobile` binds (SecureStore for the keystore, the sync client's fetch for
// the transport) and what tests fake. Everything effectful is here so the whole auth runtime is
// constructible on Node from fakes (the task's headless-on-Node requirement).
import type { DevicePlatform, StaffAway, StoreKind } from '@bolusi/schemas';
import type { PinVerifier } from './verifier.js';
import type { LimitAmounts } from '../authz/limits.js';

/**
 * The device's SecureStore surface (api/02-auth §3): the two credentials this surface owns —
 * `bolusi.device_private_key` (32-byte Ed25519 seed) and `bolusi.device_token` — plus the sync
 * signing seam the command runtime reads at append time.
 *
 * WHY IT CARRIES BOTH ASYNC AND SYNC METHODS. SecureStore reads are async, but op signing (05 §2.2)
 * happens synchronously inside the append transaction (04 §5.1) and cannot await a keychain round
 * trip per op. So the seed is loaded once (`loadSigningKey`, async) and thereafter returned
 * synchronously (`getSigningKey`) from an in-memory cache. That sync method makes a bound
 * `KeyStorePort` structurally satisfy the command runtime's `SigningKeyPort` (runtime/ports.ts) —
 * which is the unification that interface's comment anticipated, achieved without deleting a seam the
 * runtime still needs synchronously.
 */
export interface KeyStorePort {
  /** Persist the 32-byte Ed25519 seed to `bolusi.device_private_key` (§4.1 step 1). Caches it. */
  persistDevicePrivateKey(seed: Uint8Array): Promise<void>;
  /** Persist the opaque device token to `bolusi.device_token` (§4.1 step 5). */
  persistDeviceToken(token: string): Promise<void>;
  /** Load the token, or null when unenrolled. */
  loadDeviceToken(): Promise<string | null>;
  /**
   * Load the 32-byte seed into the in-memory cache and return it (or null when unenrolled). MUST be
   * awaited once at startup before the command runtime signs its first op.
   */
  loadSigningKey(): Promise<Uint8Array | null>;
  /**
   * The cached seed, synchronously (05 §2.2 signing). Satisfies the runtime's `SigningKeyPort`.
   * @throws if called before `persistDevicePrivateKey`/`loadSigningKey` cached it — a signing call
   *   on an unenrolled device is a bug, not a silent empty key.
   */
  getSigningKey(): Uint8Array;
  /** Crypto-erase on revocation (api/02-auth §7.3): delete both keys. The DB key is owned elsewhere. */
  wipe(): Promise<void>;
}

/** What `POST /v1/devices/enroll` returns (api/02-auth §4.3). LOCAL STOPGAP — see verifier.ts. */
export interface EnrollResponse {
  readonly deviceId: string;
  readonly deviceToken: string;
  readonly tenant: { readonly id: string; readonly name: string };
  readonly store: { readonly id: string; readonly name: string };
  readonly settings: { readonly idleLockSeconds: number };
  readonly bundle: DeviceBundle;
  readonly bundleEtag: string;
  readonly serverTime: number;
}

/** The device bundle (api/02-auth §5.2). LOCAL STOPGAP — DELETE for `@bolusi/schemas` (task 33). */
export interface DeviceBundle {
  readonly tenant: { readonly id: string; readonly name: string };
  /** `kind` is absent from an older server: a shop. */
  readonly store: { readonly id: string; readonly name: string; readonly kind?: StoreKind };
  /** Every store of the business; absent from an older server. */
  readonly stores?:
    | readonly {
        readonly id: string;
        readonly name: string;
        readonly kind?: StoreKind;
        readonly closed?: boolean | undefined;
      }[]
    | undefined;
  readonly settings: { readonly idleLockSeconds: number };
  /** The first store month (`2026-11`) the books take records in; absent from an older server. */
  readonly booksOpenFrom?: string | undefined;
  /** Whose own device this is; null or absent on a shared one. */
  readonly personalUserId?: string | null | undefined;
  /** Only on a personal device, which holds no one else's PIN: who has one. */
  readonly pinHolders?: readonly string[] | undefined;
  readonly users: readonly BundleUser[];
  readonly rolesSnapshot: readonly BundleRole[];
  readonly permissionsSnapshot: readonly BundlePermission[];
}

export interface BundleUser {
  readonly id: string;
  readonly name: string;
  readonly photoMediaId: string | null;
  readonly status: 'active' | 'deactivated';
  readonly grants: readonly { readonly roleId: string; readonly storeId: string | null }[];
  readonly pinVerifier: PinVerifier | null;
  /** When they did not work at this store. */
  readonly away?: readonly StaffAway[] | undefined;
  /** When Absensi asks nothing of them at this store: at work in another one too. */
  readonly excused?: readonly StaffAway[] | undefined;
  /** As a server or bundle from before `excused` says it: the last such moment, or null. */
  readonly elsewhereUntil?: number | null | undefined;
  /** The other stores they work at; absent for someone of this store only, or an older server. */
  readonly alsoAt?: readonly string[] | undefined;
}

export interface BundleRole {
  readonly id: string;
  readonly name: string;
  readonly scopeType: 'tenant' | 'store';
  readonly isSystemDefault: boolean;
  readonly permissionIds: readonly string[];
  /** A limited role's amounts at this store; null or absent (older server) for none. */
  readonly limits?: LimitAmounts | null | undefined;
}

export interface BundlePermission {
  readonly id: string;
  readonly module: string;
  readonly action: string;
  readonly scope: 'tenant' | 'store';
  readonly isDangerous: boolean;
  readonly description: string;
}

/** The enrollment request body (api/02-auth §4.3), minus the client-generated envelope fields. */
export interface EnrollRequest {
  readonly deviceId: string;
  readonly devicePublicKeyB64: string;
  readonly storeId: string;
  readonly deviceName: string;
  readonly platform: DevicePlatform;
  readonly appVersion: string;
  /** The still-active registration this one replaces; the server revokes it in the same step. */
  readonly replacesDeviceId?: string;
  /** Whose own phone this is; left out for one the store shares. */
  readonly personalUserId?: string;
}

/**
 * The `POST /v1/devices/enroll` transport (api/02-auth §4.3). The `Idempotency-Key` is REQUIRED and
 * passed explicitly so a crash-retry can reuse the SAME key (§4.3): the server returns the stored
 * response verbatim, including the token, so a client that crashed before persisting the token can
 * recover without double-registering the device.
 */
export interface EnrollTransportPort {
  enroll(
    controlSession: string,
    idempotencyKey: string,
    body: EnrollRequest,
  ): Promise<EnrollResponse>;
  /**
   * Take back what was asked of an owner with this draft, before another draft asks instead. Absent
   * where registering asks nobody.
   */
  withdraw?(idempotencyKey: string, deviceId: string): Promise<void>;
}

/** The `POST /v1/users/:userId/pin-verifier` response (api/02-auth §5.4). */
export interface PinVerifierUploadResult {
  readonly userId: string;
  /** `false` ⇒ the server had a newer verifier; the POST was a stale no-op (§5.3). Terminal. */
  readonly applied: boolean;
  /** The server will never take it (its maker may not make this person's PIN). Terminal. */
  readonly refused?: true | undefined;
}

/**
 * The `POST /v1/users/:userId/pin-verifier` transport (api/02-auth §5.4). Sent on next online
 * contact by the pending-verifier queue (pin-flows.ts); a `applied: false` answer is terminal — the
 * server already holds a newer verifier, so there is nothing to retry and nothing to roll back.
 */
export interface PinVerifierUploadPort {
  upload(
    userId: string,
    verifierRef: string,
    verifier: PinVerifier,
    /**
     * The user the POST ACTS AS — `X-Acting-User` (api/02-auth §6.6). For a self-change this is the
     * target itself (no permission needed server-side); for an owner RESET it is the RESETTING OWNER,
     * whom the server checks for `auth.user_reset_pin` before applying a verifier to another user.
     * Sending the target here on a reset would bypass that check, so the queue carries the actor on the
     * `PendingVerifier` and hands it in here (task 186b-2).
     */
    actingUserId: string,
  ): Promise<PinVerifierUploadResult>;
}

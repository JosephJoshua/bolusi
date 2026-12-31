// Shared types for the server op-acceptance pipeline (05 §8–9, 10-db §3). No HTTP here — the
// pipeline is a pure function of deps + batch (task 16 wires it to POST /v1/sync/push).
import type {
  CryptoPort,
  OperationScope,
  OperationUnit,
  OpRuleContext,
  ProjectionRegistry,
} from '@bolusi/core';
import type { DB, ForTenant, TenantDb } from '@bolusi/db-server';
import type { PushRequest, RejectionCode, SignedOperation, StoreKind } from '@bolusi/schemas';

import type { DetectConflictsResult, SurfacedConflict } from '../sync/conflict-detection.js';

/**
 * The registry seam. The real (type, schemaVersion) → Zod payload registry is @bolusi/modules
 * (task 11); the pipeline consumes it through this interface so it neither depends on that task
 * nor re-decides the schema step per module.
 *
 *   - `unknown`  → the `type` is not in the server registry     ⇒ UNKNOWN_TYPE
 *   - `known` + `validate(payload) === false`                    ⇒ SCHEMA_INVALID
 */
export type RegistryResolution =
  | { readonly kind: 'unknown' }
  /** A foldable version below the type's `minPushVersion`: no longer accepted in a new push. */
  | { readonly kind: 'retired'; readonly minPushVersion: number }
  | { readonly kind: 'known'; readonly validate: (payload: unknown) => boolean };

export interface OpRegistry {
  resolve(type: string, schemaVersion: number): RegistryResolution;
  /**
   * The op TYPE's declared envelope scope (01 §6; 05 §2.1) — `'store'` or `'tenant'` — or
   * `undefined` when no module declares the type.
   *
   * The scope step reads this to decide whether a `storeId = null` envelope is legal for this type
   * (05 §9.2): a STORE-scoped type carrying a null store is malformed, while a TENANT-scoped one
   * (`platform.user_locale_changed`) legitimately carries null. It is DERIVED from the module's
   * `OperationDeclaration.scope` (default `'store'`), never a hardcoded list here — a new
   * store-scoped op type is covered the moment its module declares it, and a module that means
   * "tenant" has to say so (CLAUDE.md §2.8: one implementation, not per-caller copies).
   *
   * `undefined` (unknown type) is deliberately NOT a rejection at the scope step: the schema step
   * owns that verdict and answers `UNKNOWN_TYPE` (05 §8), so returning `undefined` lets an unknown
   * type fall through to the code that names it correctly instead of mis-attributing it to scope.
   */
  scopeOf(type: string): OperationScope | undefined;
  /**
   * The permission the op TYPE's author must hold (`OperationDeclaration.permission`): `null` for a
   * type no command emits, `undefined` when no module declares the type. Derived from the module
   * declarations like `scopeOf`, so a new op type is checked the moment it is declared.
   */
  permissionOf(type: string): string | null | undefined;
  /** Whether the op TYPE is its author's decision (core `OperationDeclaration.decision`). */
  isDecision(type: string): boolean;
  /**
   * The record kind an op of this type writes (`OperationDeclaration.entityType`), `undefined` when
   * no module declares the type. A pushed op naming another kind is refused: appliers and conflict
   * detection key on `(entityType, entityId)`, so the kind must not be the author's to choose.
   */
  entityTypeOf(type: string): string | undefined;
  /**
   * The second store an accepted op of this type also reaches (`OperationDeclaration.otherStore`),
   * read from its already validated payload; null when the type reaches only its own store.
   */
  otherStoreOf(type: string, payload: unknown): string | null;
  /**
   * The kinds of store an op of this type may be written in (`ModuleManifest.places`); undefined
   * when its module works in every kind, or no module declares the type.
   */
  placesOf(type: string): readonly StoreKind[] | undefined;
  /** Whether an op of this type may be written from another store's device (`OperationDeclaration.anyStore`). */
  anyStore(type: string, closed: boolean): boolean;
  /** The unit ops of this type are accepted in (`OperationDeclaration.unit`), if any. */
  unitOf(type: string): OperationUnit | undefined;
  /**
   * Run the op type's declared rule (core module/op-rules.ts) against the server's records. Throws
   * the rule's DomainError when the op must not be accepted. The module registry's own entry point,
   * so the server runs exactly the rule the device ran before saving.
   */
  checkRule(op: SignedOperation, ctx: OpRuleContext<DB>): Promise<void>;
}

/** Why an accepted op stands despite a rule: the refusal it would have had, by its copy key. */
export interface Standing {
  readonly refusal: string;
  /** A record it names is not here (core `refuseUnlessHappened`): any other flag says more. */
  readonly lacks: boolean;
}

/** Everything the pipeline needs that is an I/O boundary or a not-yet-built collaborator. */
export interface OplogPipelineDeps {
  /** The tenant-bound transaction opener (RLS + set_config); @bolusi/db-server in production. */
  readonly forTenant: ForTenant;
  /** Ed25519 verify + SHA-256 over the JCS bytes (05 §3). */
  readonly crypto: CryptoPort;
  /** Server receipt clock — `receivedAt` and the skew window (05 §6). */
  readonly now: () => number;
  /** Fresh UUIDs for `device_anomalies` rows. */
  readonly newId: () => string;
  /** (type, schemaVersion) → payload validator (task 11's @bolusi/modules registry). */
  readonly registry: OpRegistry;
  /**
   * Op type → projection applier (04 §4) — the SAME appliers the client runs (04 §2, T-8). The
   * pipeline folds every ACCEPTED op into the server read models inside the push transaction
   * (10-db §3 step 6, 04 §5.1 step 6), advancing `applied_server_seq` via the server watermark
   * store. Empty until a module registers (tasks 17/25/43) — with no registered applier every
   * accepted op is a defined no-op (engine.ts: `unregistered`), so the log fills but no projection
   * moves, which is the honest v0 state of a server that folds no modules yet. Derived from the
   * SAME module list as `registry` at the composition root (deps.ts), so validation and folding
   * never diverge (CLAUDE.md §2.8).
   */
  readonly projections: ProjectionRegistry<DB>;
  /**
   * Conflict detection (01 §8.2), run AFTER the acceptance loop inside the push transaction
   * (10-db §3). Injected so the pipeline neither owns the rules nor depends on the system-device
   * key material; absent ⇒ no detection (a deployment that pushes but detects nothing).
   *
   * It receives the pipeline's OWN transaction handle — that is the atomicity contract: the
   * detection ops it emits are inserted, chained and folded in this transaction, so they commit
   * with the push or vanish with it.
   */
  readonly detectConflicts?: (
    db: TenantDb,
    tenantId: string,
    accepted: readonly SignedOperation[],
    /** By op id: the refusal an accepted op stands despite (core `refuseUnlessUnheard`). */
    stands?: ReadonlyMap<string, Standing>,
  ) => Promise<DetectConflictsResult>;
  /**
   * Records the server writes itself (sync/system-writes.ts): run after the acceptance loop inside
   * the push transaction, over the ops just accepted; each op it writes is already in the log and
   * is folded through `fold` before the next. Absent (no system key store) ⇒ nothing is written.
   */
  readonly systemWrites?: (
    db: TenantDb,
    tenantId: string,
    accepted: readonly SignedOperation[],
    fold: (op: SignedOperation) => Promise<void>,
  ) => Promise<void>;
  /**
   * Fired once per SURFACED (significant) conflict, AFTER the transaction commits (03 §7). `deps.ts`
   * binds it to push category `conflict` by default (task 134); absent ⇒ no delivery.
   */
  readonly onConflictSurfaced?: (conflict: SurfacedConflict) => Promise<void>;
  /**
   * Fired once per pushing device that had ≥1 `device_anomalies` row written in this batch
   * (BAD_SIGNATURE / CHAIN_BROKEN / SCOPE_VIOLATION / CLOCK_SKEW — anomalies.ts), AFTER the
   * transaction commits. `deps.ts` binds it to push category `device` by default (api/04-push §3;
   * task 134): owner devices are alerted a device misbehaved. Collected then fired post-commit for
   * the same two reasons as `onConflictSurfaced` — a rolled-back anomaly must not alert, and
   * delivery I/O must not run under the tenant counter lock. Absent ⇒ no delivery.
   */
  readonly onDeviceAnomaly?: (params: {
    readonly tenantId: string;
    readonly deviceId: string;
  }) => Promise<void>;
}

/** The token-authenticated device pushing this batch (api/01 §2; task 16 supplies it). */
export interface PushIdentity {
  readonly deviceId: string;
  readonly tenantId: string;
  /**
   * Person sessions the push carries (`PushRequest.personSessions`): the people it proves were
   * checked by PIN on this device, for the decisions they made on it (steps/decision.ts).
   */
  readonly personSessions?: readonly string[];
  /** Ops the server refused before it was restored from a backup (`PushRequest.refused`). */
  readonly refused?: PushRequest['refused'];
}

/**
 * Per-op result — the api/01 §3 union the client marks each local op against (03 §3):
 *   accepted → `synced` (+ serverSeq), duplicate → `synced`, rejected → `rejected` (+ code).
 */
export type PushOpResult =
  | { readonly id: string; readonly status: 'accepted'; readonly serverSeq: number }
  | { readonly id: string; readonly status: 'duplicate' }
  | {
      readonly id: string;
      readonly status: 'rejected';
      readonly code: RejectionCode;
      readonly reason: string;
      /** With `CHAIN_GAP`: the last position held of the device's chain. */
      readonly lastSeq?: number;
    };

export interface ProcessPushResult {
  readonly results: readonly PushOpResult[];
  /** What the server recorded by itself after the batch, for the stores it reaches to hear of. */
  readonly systemOps: readonly SignedOperation[];
}

/** The directory row for the pushing device, loaded once inside the push transaction. */
export interface DeviceRecord {
  readonly id: string;
  readonly tenantId: string;
  readonly storeId: string | null;
  readonly kind: 'member' | 'system';
  readonly status: 'active' | 'revoked';
  /** The one person a personal device is set up for (migration 0031); null on a shared device. */
  readonly personalUserId: string | null;
  readonly publicKey: Uint8Array;
  readonly lastSeq: number;
  readonly lastHash: string | null;
  readonly lastSyncAt: number | null;
  /** The serverSeq the device had pulled through at its last pull (0: never recorded). */
  readonly lastPullCursor: number;
  /** When it last pulled, having sent all its own changes first; null: never recorded. */
  readonly lastPullAt: number | null;
  /**
   * When the device last read who works here (its bundle, `devices.last_seen_at`, written at most
   * every 5 minutes, so it may have read it a little later), or was enrolled with it.
   */
  readonly directoryHeardAt: number;
}

/** The batch being processed, ascending by per-device seq (api/01 §3). */
export type PushBatch = readonly SignedOperation[];

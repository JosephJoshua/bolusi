// POST /v1/sync/push orchestration (api/01-sync §3). Wires the task-07 op-acceptance pipeline
// (`processPushBatch` — in-order per-op validation, gapless serverSeq, CHAIN_HALTED remainder,
// device anomalies, all inside ONE forTenant transaction) to the wire, then emits a scoped
// `sync.poke` for the accepted ops' pull scope. This task adds NO validation logic — it surfaces
// the pipeline's per-op results faithfully (05 §8) and never reshapes a rejection into an HTTP
// error (HTTP errors ≠ op rejections, api/00 §6).
import { processPushBatch, type OpRegistry } from '../oplog/index.js';
import type { OplogPipelineDeps } from '../oplog/types.js';
import type { DeliveryDispatcher } from '../push/dispatcher.js';
import type { PushDeliveryDeps } from '../push/fanout.js';
import { announceChange, scopesOfOps } from '../realtime/announce.js';
import type { PokeHub } from '../realtime/poke-hub.js';
import type { TenantQueue } from './tenant-queue.js';
import type { CryptoPort, ProjectionRegistry } from '@bolusi/core';
import type { DB, ForTenant } from '@bolusi/db-server';
import type { PushRequest, PushResponse, PushResult } from '@bolusi/schemas';

/** The token-authenticated device pushing (api/00 §3): identity comes from the bearer token, never
 *  the body — a valid token cannot push as another device (05 §9.1, security-guide §4.1). */
export interface PushIdentity {
  readonly deviceId: string;
  readonly tenantId: string;
}

export interface PushDeps {
  readonly forTenant: ForTenant;
  /** Holds a tenant's pushes in memory until the previous one finishes (tenant-queue.ts). Absent ⇒
   *  pushes go straight to the database and wait there. */
  readonly tenantQueue?: TenantQueue;
  /** Ed25519 verify + SHA-256 over the JCS bytes (05 §3) — the task-07 pipeline's crypto port. */
  readonly crypto: CryptoPort;
  readonly now: () => number;
  /** Fresh ids for `device_anomalies` rows (05 §3 alarm). */
  readonly newId: () => string;
  /** (type, schemaVersion) → payload validator. Carries all of SERVER_MODULES — `platform.*` (17),
   *  `auth.*` (43) and `notes.*` (25) are all registered; an unregistered type is UNKNOWN_TYPE. */
  readonly registry: OpRegistry;
  /** Op type → projection applier (04 §4) for the pipeline's apply step. Carries every SERVER_MODULES
   *  applier (`platform`/`auth`/`notes` all fold). Derived from the same list as `registry`. */
  readonly projections: ProjectionRegistry<DB>;
  /** Scoped poke publisher (api/00 §12.1); default hub has zero subscribers (a no-op). */
  readonly pokeHub: PokeHub;
  /** Conflict detection (01 §8.2), run inside the push transaction. `undefined` ⇒ disabled (no
   *  system key store configured — conflict-wiring.ts). Passed straight to the pipeline. */
  readonly detectConflicts?: OplogPipelineDeps['detectConflicts'];
  /** Records the server writes itself (sync/system-writes.ts); `undefined` with no key store. */
  readonly systemWrites?: OplogPipelineDeps['systemWrites'];
  /** Post-commit hook for surfaced conflicts (03 §7). deps.ts binds push delivery by default. */
  readonly onConflictSurfaced?: OplogPipelineDeps['onConflictSurfaced'];
  /** Post-commit hook for device anomalies (api/04-push §3). deps.ts binds push delivery. */
  readonly onDeviceAnomaly?: OplogPipelineDeps['onDeviceAnomaly'];
  /** Push fan-out bundle (api/04-push §7). When present (with `deliveryDispatcher`), an accepted push
   *  also delivers a `sync` wake to the accepted scopes' in-scope, NOT-live-connected devices (§6).
   *  Absent ⇒ no wake (the pipeline-only suites that build their own PushDeps). */
  readonly pushDelivery?: PushDeliveryDeps;
  /** Fire-and-forget boundary for the `sync` wake (api/04-push §1/§6) — the delivery runs OFF the
   *  request path so an Expo outage never blocks the push response. */
  readonly deliveryDispatcher?: DeliveryDispatcher;
}

export async function runPush(
  deps: PushDeps,
  identity: PushIdentity,
  request: PushRequest,
): Promise<PushResponse> {
  // Body/token device binding (05 §9.1, security-guide §4.1): the body's `deviceId` must be the
  // token's device. A mismatch is a whole-request binding violation — no op is evaluated; every op
  // is `SCOPE_VIOLATION`. (Per-op `op.deviceId` binding is the pipeline's, done against this same
  // token device — the identity below is the TOKEN's, never the body's.)
  if (request.deviceId !== identity.deviceId) {
    return {
      results: request.ops.map<PushResult>((op) => ({
        id: op.id,
        status: 'rejected',
        code: 'SCOPE_VIOLATION',
        reason: 'push body deviceId does not match the authenticated device',
      })),
      serverTime: deps.now(),
    };
  }

  const queue = deps.tenantQueue ?? ((_tenantId, task) => task());
  const { results, systemOps } = await queue(identity.tenantId, () =>
    processPushBatch(
      {
        forTenant: deps.forTenant,
        crypto: deps.crypto,
        now: deps.now,
        newId: deps.newId,
        registry: deps.registry,
        projections: deps.projections,
        // Threaded straight through: the pipeline runs detection inside the push transaction and
        // fires the hook post-commit. Both undefined by default (no key store) — detection off.
        ...(deps.detectConflicts === undefined ? {} : { detectConflicts: deps.detectConflicts }),
        ...(deps.systemWrites === undefined ? {} : { systemWrites: deps.systemWrites }),
        ...(deps.onConflictSurfaced === undefined
          ? {}
          : { onConflictSurfaced: deps.onConflictSurfaced }),
        ...(deps.onDeviceAnomaly === undefined ? {} : { onDeviceAnomaly: deps.onDeviceAnomaly }),
      },
      {
        deviceId: identity.deviceId,
        tenantId: identity.tenantId,
        personSessions: request.personSessions ?? [],
        ...(request.refused === undefined ? {} : { refused: request.refused }),
      },
      request.ops,
    ),
  );

  // Announce each DISTINCT pull scope among the accepted ops (api/01-sync §4.1): an op with a store
  // reaches that store and the second store it names (a transfer's destination pulls it too); a
  // tenant-scoped (storeId null) op reaches the whole tenant. Live devices are poked, the rest woken
  // (api/04-push §3/§6) through the shared announcer, so a sync push and a directory write reach
  // devices the same way. What the server wrote itself reaches its stores too. Duplicates and rejections change no reader's view, so an all-duplicate or
  // all-rejected push announces nothing.
  const accepted = new Set(results.filter((r) => r.status === 'accepted').map((r) => r.id));
  announceChange(
    deps,
    scopesOfOps(
      identity.tenantId,
      [...request.ops.filter((op) => accepted.has(op.id)), ...systemOps],
      (type, payload) => deps.registry.otherStoreOf(type, payload),
    ),
  );

  return {
    results: results.map<PushResult>((result) =>
      result.status === 'accepted'
        ? { id: result.id, status: 'accepted', serverSeq: result.serverSeq }
        : result.status === 'duplicate'
          ? { id: result.id, status: 'duplicate' }
          : {
              id: result.id,
              status: 'rejected',
              code: result.code,
              reason: result.reason,
              ...(result.lastSeq === undefined ? {} : { lastSeq: result.lastSeq }),
            },
    ),
    serverTime: deps.now(),
  };
}

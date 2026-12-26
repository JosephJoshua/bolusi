// The client sync loop (api/01-sync §6; machine 03-state-machines §10).
//
//   push all syncStatus=local ops in seq order (batched)   // skipped while SyncState.pushHalted
//   pull until hasMore=false                                // applies devices sidecar when present
//   conditional GET /v1/devices/me/bundle                   // at most every 50 s; 304 steady-state
//   set lastSuccessfulSyncAt / lastServerTime; recompute derived pending counts
//
// THE LOOP NEVER THROWS TO ITS CALLER (api/01 §6). Not on a network error, not on a rejected op, not
// on a revoked device, not on a UI sink that throws. `requestSync` is `void` and every failure path
// speaks through `SyncState`, which drives the staleness indicators (03 §8). This is not defensive
// habit: step 7 of the append path (04 §5.1) fires `SyncSchedulerPort.schedule()` after a command has
// ALREADY committed locally, and a locally durable op is a successful command. If the scheduler could
// throw, an offline device would fail commands for the crime of being offline — the exact opposite of
// the product (FR-1107/FR-1125).
//
// SINGLE-FLIGHT IS CLAIMED SYNCHRONOUSLY, and that is the whole trick. `requestSync` checks the loop
// state and transitions `idle → pushing` with NO `await` between the two. JS concurrency is
// interleaving at await points, so a check that awaited anything before claiming the slot (a
// `syncDisabled` read, say) would let N triggers all pass the check and start N cycles — the classic
// check-then-act hole, and it would not be a rare race but the NORMAL outcome of the periodic timer
// firing while a NetInfo event lands. Hence `syncDisabled`/`pushHalted` are hydrated into memory:
// the guard has to be answerable without yielding. `hydrate()` is therefore mandatory before the
// first trigger, and the loop says so rather than quietly assuming `false`.
import type { CryptoPort } from '../crypto/port.js';
import type { ClockPort } from '../runtime/ports.js';
import { runTransition } from '../state-machines/executor.js';
import type { SignedOperation } from '@bolusi/schemas';
import type { Kysely } from 'kysely';

import { SYNC_UNREACHED_DELAY_CAP_MS, syncBackoffDelayMs } from './backoff.js';
import { clockSetBack } from './clock-guard.js';
import { runCopyPhase, type CopyPhaseDeps } from './copy.js';
import { SYNC_LOOP_MACHINE, type SyncLoopEvent, type SyncLoopState } from './loop-machine.js';
import {
  DEVICE_REVOKED_ERROR_CODE,
  SyncTransportError,
  TOKEN_INVALID_ERROR_CODE,
  type BundleRefreshPort,
  type CancelTimer,
  type SyncSurfacePort,
  type SyncTransportPort,
  type TimerPort,
} from './ports.js';
import {
  AppUpdateRequiredError,
  runPullPhase,
  type PulledBatch,
  type PullReadScope,
} from './pull.js';
import { runPushPhase, type PushSettled, type UnitOf } from './push.js';
import {
  pendingMediaCount,
  pendingOperationCount,
  readSyncState,
  writeSyncState,
  type SyncStatePatch,
} from './state.js';

/** The api/01-sync §5 trigger set. Platform wiring (NetInfo, debounce, interval, …) is task 24. */
export type SyncTriggerReason =
  /** (a) connectivity regained — NetInfo listener. */
  | 'connectivity'
  /** (b) debounced 3 s after any local append. */
  | 'append'
  /** (c) periodic every 60 s while online and foregrounded. */
  | 'periodic'
  /** (d) background task, best-effort — OS-controlled cadence, a bonus not a guarantee. */
  | 'background'
  /** (e) manual pull-to-refresh. */
  | 'manual';

/**
 * The two reasons that CANCEL a running backoff timer (03 §10: "manual trigger **or** connectivity
 * regained"). Everything else is absorbed — it neither shortens nor resets the timer.
 *
 * The asymmetry is the point. A 60 s periodic tick firing inside a 5-minute backoff must not drag
 * the retry forward every minute — that would silently flatten the whole schedule to its shortest
 * interval and hammer a server that is already failing. But a human pressing refresh, or the network
 * genuinely coming back, are NEW INFORMATION: the reason for the wait may be gone. Absorbing those
 * would make the app feel broken.
 */
const EARLY_EXIT_REASONS: ReadonlySet<SyncTriggerReason> = new Set<SyncTriggerReason>([
  'manual',
  'connectivity',
]);

/**
 * The least time between two bundle refreshes, unless a person asked for a sync (pull-to-refresh).
 * The bundle (staff, roles, PIN verifiers) changes rarely, but a store device runs a cycle for every
 * live-update poke and every change it makes, so refreshing once per cycle sent a busy phone past the
 * server's 120-per-hour bundle limit (api/02-auth §9) and into backoff for up to an hour. Every 50 s
 * keeps a device under 72 an hour while a role or PIN change still lands within a minute.
 */
export const BUNDLE_REFRESH_INTERVAL_MS = 50_000;

/**
 * When a server that keeps refusing this device's token counts as "no longer knows this phone".
 * Device tokens never expire, so a lasting `AUTH_TOKEN_INVALID` means the server lost the device
 * (reset, restore, row removed, wrong server). Both limits must be met: three refusals in a row so
 * one odd answer never trips it, and ten minutes so a deploy or a brief server fault rides through.
 * Only a successful sync breaks the streak; a network failure in between proves nothing either way.
 */
export const DEVICE_UNRECOGNISED_AFTER = { refusals: 3, ms: 10 * 60_000 } as const;

/** `syncDisabledReason` for a device the server no longer recognises. */
export const DEVICE_UNRECOGNISED_REASON = 'device_unrecognised';

/** `syncDisabledReason` for a device its owner blocked. The app erases its data once confirmed. */
export const DEVICE_REVOKED_REASON = 'device_revoked';

export interface SyncLoopOptions<DB> {
  readonly db: Kysely<DB>;
  readonly transaction: <T>(fn: () => Promise<T>) => Promise<T>;
  readonly transport: SyncTransportPort;
  readonly bundle: BundleRefreshPort;
  readonly surface: SyncSurfacePort;
  readonly crypto: CryptoPort;
  readonly clock: ClockPort;
  readonly timer: TimerPort;
  readonly deviceId: string;
  readonly applyPulledOp: (op: SignedOperation) => Promise<unknown>;
  /** Passed to the pull phase: can this build fold the op (see `PullPhaseDeps.knowsOp`)? */
  readonly knowsOp?: (op: Pick<SignedOperation, 'type' | 'schemaVersion'>) => boolean;
  /** Passed to the pull phase: follow the server's read set (see `PullPhaseDeps.readScope`). */
  readonly readScope?: PullReadScope;
  /** `ProjectionEngine.refoldRefused`: the push phase takes a refused op back out of its record. */
  readonly refoldRefused: (op: SignedOperation) => Promise<unknown>;
  /** Passed to the pull phase: a refused own change the server took in later folds back in. */
  readonly refoldReinstated?: (op: SignedOperation) => Promise<unknown>;
  /** Which unit each op type belongs to (registry `unitFor`), so a push never splits one. */
  readonly unitOf: UnitOf;
  readonly pushBatchSize?: number;
  readonly pullLimit?: number;
  /** Passed to the pull phase: called after each committed batch (progress display only). */
  readonly onPullBatch?: (batch: PulledBatch) => void;
  /**
   * A new device's ready copy (copy.ts): installed before its first pull, so it does not replay
   * every past change. Absent, a new device replays.
   */
  readonly copy?: Pick<
    CopyPhaseDeps<DB>,
    'transport' | 'store' | 'refoldEntityOf' | 'onProgress' | 'onInstalled'
  >;
  /**
   * Called after each pushed batch that changed ops' sync status (any taken or refused), even when
   * a later batch of the same push then fails.
   */
  readonly onPushed?: (settled: PushSettled) => void;
  /**
   * Changes a server restored from a backup had lost are waiting to be sent again, with their files
   * (restored.ts): their sync status changed and the media queue has work.
   */
  readonly onRequeued?: () => void;
  /**
   * Called when the backoff timer starts a retry. Nobody asked for that cycle, so nobody is
   * waiting on it: the caller uses this to hear when it ends, as it does for the cycles it asks for.
   */
  readonly onRetry?: () => void;
}

/** Observable cycle counters — for tests and diagnostics; not persisted, not a contract with the UI. */
export interface SyncCycleStats {
  readonly cycles: number;
  readonly pushed: number;
  readonly pulled: number;
  readonly quarantined: number;
  readonly bundleRefreshes: number;
}

export class SyncLoop<DB> {
  private loopState: SyncLoopState = 'idle';
  /** In-memory (03 §10: "`failureCount` is in-memory"). A restart retries at once — deliberate. */
  private failureCount = 0;
  private rerun = false;
  /**
   * A person pressed "Sinkronkan sekarang" while a cycle ran. If that cycle fails, the press still gets
   * its own attempt at once, as it would have in backoff, instead of waiting out the backoff.
   */
  private manualRerun = false;
  private cancelBackoff: CancelTimer | null = null;
  private cycle: Promise<void> = Promise.resolve();
  private hydrated = false;
  /** Set by `pause()`: the running cycle stops at its next batch boundary and no rerun follows. */
  private pauseRequested = false;
  /** Set by `stop()`: this loop never starts another cycle. */
  private stopped = false;
  /** Mirrors of the persisted guards, so the trigger guard needs no `await` (see the header). */
  private syncDisabled = false;
  private pushHalted = false;
  /** Mirrors of the persisted token-refusal streak (see DEVICE_UNRECOGNISED_AFTER). */
  private tokenRejectedSince: number | null = null;
  private tokenRejectedCount = 0;
  /** Clock time of the last successful bundle refresh; null until the first (in-memory on purpose). */
  private bundleRefreshedAt: number | null = null;
  /** A manual trigger asked for a fresh bundle, possibly while a cycle was running. */
  private bundleWanted = false;
  private stats: SyncCycleStats = {
    cycles: 0,
    pushed: 0,
    pulled: 0,
    quarantined: 0,
    bundleRefreshes: 0,
  };

  constructor(private readonly options: SyncLoopOptions<DB>) {}

  /** Load the persisted guards. MUST run before the first trigger (see the header). */
  async hydrate(): Promise<void> {
    const state = await readSyncState(this.options.db);
    this.syncDisabled = state.syncDisabled;
    this.pushHalted = state.pushHalted;
    this.tokenRejectedSince = state.tokenRejectedSince;
    this.tokenRejectedCount = state.tokenRejectedCount;
    this.hydrated = true;
  }

  get state(): SyncLoopState {
    return this.loopState;
  }

  getStats(): SyncCycleStats {
    return this.stats;
  }

  /**
   * The single entry point for every api/01 §5 trigger (03 §10). Fire-and-forget by contract.
   *
   * @throws {Error} only if `hydrate()` was never awaited — a programming error, surfaced loudly
   * rather than defaulting `syncDisabled` to `false`, which would let a revoked device sync.
   */
  requestSync(reason: SyncTriggerReason): void {
    if (!this.hydrated) {
      throw new Error('SyncLoop.hydrate() must be awaited before requestSync()');
    }
    // 03 §10 trigger guard: `syncDisabled` ⇒ no cycle starts, for ANY reason including manual.
    if (this.syncDisabled || this.stopped) return;
    // Realtime pokes arrive as `connectivity` too (apps/mobile sync-client), so only a person's
    // explicit refresh skips the bundle interval.
    if (reason === 'manual') this.bundleWanted = true;

    if (this.loopState === 'pushing' || this.loopState === 'pulling') {
      // 03 §10: "any trigger arrives → (no transition), rerun flag set". Coalescing: N triggers
      // during one cycle produce ONE follow-up, because a flag is not a counter.
      this.rerun = true;
      if (reason === 'manual') this.manualRerun = true;
      return;
    }

    if (this.loopState === 'backoff') {
      if (!EARLY_EXIT_REASONS.has(reason)) return; // absorbed; timer untouched
      this.clearBackoffTimer();
    }

    // Claim the slot with NO await in between (see the header).
    this.pauseRequested = false;
    this.transition('trigger');
    this.cycle = this.runCycle();
  }

  /**
   * Stop the running cycle at its next push or committed pull batch, without counting it as a sync.
   * A pause during push ends the push there and lets at most one pull batch through. For a
   * time-limited background run, or handing the database to another owner. The next trigger clears
   * the pause and resumes from the committed cursor. A no-op when nothing is running.
   */
  pause(): void {
    if (this.loopState === 'pushing' || this.loopState === 'pulling') this.pauseRequested = true;
  }

  /**
   * Retire this loop: the running cycle stops as `pause()` would, no rerun or backoff retry
   * follows, and every later trigger is ignored. For an owner that is going away, so a loop left
   * in backoff cannot keep syncing behind the next owner's back.
   */
  stop(): void {
    this.stopped = true;
    this.pause();
    this.rerun = false;
    this.manualRerun = false;
    this.clearBackoffTimer();
  }

  /** Resolves when the current cycle (and any rerun it chains) has settled. Tests only. */
  async settle(): Promise<void> {
    let previous: Promise<void>;
    do {
      previous = this.cycle;
      await previous.catch(() => undefined);
    } while (this.cycle !== previous);
  }

  private transition(event: SyncLoopEvent): void {
    // Through the shared executor (03 §1): an invalid pair throws INVALID_TRANSITION rather than
    // silently landing in a state this table never allowed.
    this.loopState = runTransition(SYNC_LOOP_MACHINE, this.loopState, event).to;
  }

  /**
   * Write sync state in its own transaction. A bare write on the one connection runs at once, and
   * if a command's transaction is open it lands inside it and is lost when that command rolls back.
   * Never call this from inside a transaction: the queue does not nest.
   */
  private persist(patch: SyncStatePatch): Promise<void> {
    return this.options.transaction(() => writeSyncState(this.options.db, patch));
  }

  private clearBackoffTimer(): void {
    this.cancelBackoff?.();
    this.cancelBackoff = null;
  }

  /** Nothing after a broken link can be checked: push stops until the device is enrolled again. */
  private async haltPush(): Promise<void> {
    this.pushHalted = true;
    await this.persist({ pushHalted: true });
  }

  private async runCycle(): Promise<void> {
    this.rerun = false;
    this.manualRerun = false;
    this.stats = { ...this.stats, cycles: this.stats.cycles + 1 };

    try {
      await this.dropVoidClockReading();
      // ── push ────────────────────────────────────────────────────────────────────────────
      // 03 §10: `pushHalted` ⇒ the push phase is SKIPPED and we proceed straight to pulling.
      // Pull must keep draining — a device with a broken chain still needs the rest of the
      // tenant's history, and halting both would turn a push-side fault into total blindness.
      if (!this.pushHalted) {
        const push = await runPushPhase({
          db: this.options.db,
          transport: this.options.transport,
          surface: this.options.surface,
          clock: this.options.clock,
          deviceId: this.options.deviceId,
          shouldContinue: () => !this.pauseRequested,
          onBatchSettled: (settled) => this.notifyPushed(settled),
          transaction: this.options.transaction,
          refoldRefused: this.options.refoldRefused,
          ...(this.options.refoldReinstated === undefined
            ? {}
            : { refoldReinstated: this.options.refoldReinstated }),
          unitOf: this.options.unitOf,
          onRequeued: () => this.notifyRequeued(),
          onChainBroken: () => this.haltPush(),
          ...(this.options.pushBatchSize === undefined
            ? {}
            : { batchSize: this.options.pushBatchSize }),
        });
        this.stats = { ...this.stats, pushed: this.stats.pushed + push.synced };
        await this.persist({ lastPushAt: this.options.clock.now() });
      }
      this.transition('push_drained');

      // ── ready copy (a new device only) ────────────────────────────────────────────────────
      if (this.options.copy !== undefined) {
        const copied = await runCopyPhase({
          ...this.options.copy,
          db: this.options.db,
          transaction: this.options.transaction,
          timer: this.options.timer,
          ...(this.options.knowsOp === undefined ? {} : { knowsOp: this.options.knowsOp }),
          shouldContinue: () => !this.pauseRequested,
        });
        if (copied === 'paused') {
          this.transition('pull_paused');
          this.pauseRequested = false;
          return;
        }
      }

      // ── pull ────────────────────────────────────────────────────────────────────────────
      const pull = await runPullPhase({
        db: this.options.db,
        transaction: this.options.transaction,
        transport: this.options.transport,
        surface: this.options.surface,
        crypto: this.options.crypto,
        clock: this.options.clock,
        applyPulledOp: this.options.applyPulledOp,
        ...(this.options.refoldReinstated === undefined
          ? {}
          : { refoldReinstated: this.options.refoldReinstated }),
        ...(this.options.knowsOp === undefined ? {} : { knowsOp: this.options.knowsOp }),
        ...(this.options.readScope === undefined ? {} : { readScope: this.options.readScope }),
        ...(this.options.pullLimit === undefined ? {} : { limit: this.options.pullLimit }),
        ...(this.options.onPullBatch === undefined
          ? {}
          : { onBatchCommitted: this.options.onPullBatch }),
        shouldContinue: () => !this.pauseRequested,
        own: {
          deviceId: this.options.deviceId,
          onUnsendable: () => this.haltPush(),
        },
      });
      // A restored server lost changes this device had sent: they are pushed right after this cycle.
      if (pull.requeued) {
        this.rerun = true;
        this.notifyRequeued();
      }
      this.stats = {
        ...this.stats,
        pulled: this.stats.pulled + pull.applied,
        quarantined: this.stats.quarantined + pull.quarantined,
      };
      if (!pull.drained) {
        // Paused mid-pull: what was pulled is committed, but the device is not caught up, so this
        // is not a successful sync and nothing reruns until the next trigger.
        this.transition('pull_paused');
        this.pauseRequested = false;
        return;
      }

      // ── bundle refresh (throttled) ──────────────────────────────────────────────────────
      // 304 is SUCCESS (api/02-auth §5): a steady-state device gets one on nearly every refresh, and
      // a loop that treated it as failure would live in permanent backoff.
      //
      // JUDGMENT (api/01 §6 lists this step; 03 §10's table does not mention it): a bundle failure
      // is a transport failure and enters backoff, and `lastSuccessfulSyncAt` is NOT set — the
      // machine only reaches `idle` via `pull_drained`, which we have not yet fired. The device
      // therefore looks staler than it is while the bundle endpoint is down. That is the SAFE
      // direction: a false "your data may be old" costs a banner, a false "you are current" costs
      // a wrong business decision (03 §8 exists to prevent exactly the latter).
      await this.refreshBundleIfDue();

      // ── drain complete (03 §10: `pulling → idle`) ───────────────────────────────────────
      this.transition('pull_drained');
      this.failureCount = 0;
      this.tokenRejectedSince = null;
      this.tokenRejectedCount = 0;
      const now = this.options.clock.now();
      await this.persist({
        lastSuccessfulSyncAt: now,
        lastSyncError: null,
        backoffUntil: null,
        tokenRejectedSince: null,
        tokenRejectedCount: 0,
        ...(pull.serverTime === null
          ? {}
          : { lastServerTime: pull.serverTime, lastServerTimeReceivedAt: now }),
      });
      // Recompute the derived counts (03 §10 / 01 §5.2). Queried, never stored — the call exists
      // for the invalidation it drives; there is deliberately no column to write.
      await pendingOperationCount(this.options.db);
      await pendingMediaCount(this.options.db);
    } catch (error) {
      this.pauseRequested = false;
      await this.handleCycleFailure(error);
      return;
    }

    // A pause that arrived too late to stop the pull still suppresses the rerun.
    const paused = this.pauseRequested;
    this.pauseRequested = false;
    // 03 §10: "if the rerun flag is set, immediately re-enter `pushing`". ONE follow-up regardless
    // of how many triggers coalesced into it.
    if (this.rerun && !this.syncDisabled && !paused && !this.stopped) {
      this.transition('trigger');
      this.cycle = this.runCycle();
    }
  }

  /**
   * A clock that ran ahead and was set back: until a pull measures it again it is taken as right, so
   * the last sync was when the server said.
   */
  private async dropVoidClockReading(): Promise<void> {
    const state = await readSyncState(this.options.db);
    if (!clockSetBack(state, this.options.clock.now())) return;
    await this.persist({
      lastServerTimeReceivedAt: state.lastServerTime,
      ...(state.lastSuccessfulSyncAt === null
        ? {}
        : { lastSuccessfulSyncAt: state.lastServerTime }),
    });
  }

  /** The bundle refresh, at most once per BUNDLE_REFRESH_INTERVAL_MS unless a person asked for it. */
  private async refreshBundleIfDue(): Promise<void> {
    const refreshStartedAt = this.options.clock.now();
    if (
      this.bundleWanted ||
      this.bundleRefreshedAt === null ||
      refreshStartedAt - this.bundleRefreshedAt >= BUNDLE_REFRESH_INTERVAL_MS
    ) {
      // Taken before the refresh starts: a press while it runs asks for another one.
      const wanted = this.bundleWanted;
      this.bundleWanted = false;
      try {
        await this.options.bundle.refresh();
      } catch (error) {
        this.bundleWanted ||= wanted;
        throw error;
      }
      this.bundleRefreshedAt = refreshStartedAt;
      this.stats = { ...this.stats, bundleRefreshes: this.stats.bundleRefreshes + 1 };
    }
  }

  private async handleCycleFailure(error: unknown): Promise<void> {
    // A retired loop records nothing. Above all not a revocation: re-enrolment stops the old loop and
    // then revokes its registration, so a request still in flight comes back DEVICE_REVOKED, and
    // recording that over the new registration would erase the device at its next start.
    if (this.stopped) {
      this.transition(isDeviceRevoked(error) ? 'device_revoked' : 'transport_failure');
      return;
    }
    if (error instanceof AppUpdateRequiredError) {
      // The pull can wait days for an app update, but staff, roles and PIN verifiers cannot: a
      // dismissed employee's PIN must stop working here too. A failed refresh just waits for the
      // next cycle.
      await this.refreshBundleIfDue().catch(() => undefined);
    }

    if (isDeviceRevoked(error)) {
      // 03 §10 "any → idle on 401 DEVICE_REVOKED": all sync stops, no further automatic cycles
      // until re-enrollment. Terminal for this enrollment by design — there is no un-revoke (03 §5).
      await this.disableSync(
        DEVICE_REVOKED_REASON,
        DEVICE_REVOKED_ERROR_CODE,
        'auth.revoked.title',
      );
      return;
    }

    if (isTokenRejected(error)) {
      // The server does not know this token. Count it; past DEVICE_UNRECOGNISED_AFTER it stops
      // sync like a revocation, otherwise it backs off below like any other failure.
      const now = this.options.clock.now();
      this.tokenRejectedSince ??= now;
      this.tokenRejectedCount += 1;
      await this.persist({
        tokenRejectedSince: this.tokenRejectedSince,
        tokenRejectedCount: this.tokenRejectedCount,
      });
      if (
        this.tokenRejectedCount >= DEVICE_UNRECOGNISED_AFTER.refusals &&
        now - this.tokenRejectedSince >= DEVICE_UNRECOGNISED_AFTER.ms
      ) {
        await this.disableSync(
          DEVICE_UNRECOGNISED_REASON,
          TOKEN_INVALID_ERROR_CODE,
          'auth.unrecognised.title',
        );
        return;
      }
    }

    // Transport/server failure ⇒ backoff (03 §10). Op-level rejections never reach here — they are
    // results inside a resolved response, not thrown (push.ts).
    this.transition('transport_failure');
    this.failureCount += 1;
    const scheduled = syncBackoffDelayMs(this.failureCount);
    const delay = isUnreached(error) ? Math.min(scheduled, SYNC_UNREACHED_DELAY_CAP_MS) : scheduled;
    const until = this.options.clock.now() + delay;
    await this.persist({
      lastSyncError: errorCode(error),
      backoffUntil: until,
    });
    this.clearBackoffTimer();
    if (this.manualRerun && !this.syncDisabled) {
      // The press came after this cycle started, so it was not answered by it: one attempt now,
      // as a press in backoff gets (EARLY_EXIT_REASONS). Its failure backs off as usual.
      this.manualRerun = false;
      this.transition('trigger');
      this.cycle = this.runCycle();
      return;
    }
    this.cancelBackoff = this.options.timer.schedule(delay, () => {
      this.cancelBackoff = null;
      if (this.syncDisabled || this.stopped) return;
      if (this.loopState !== 'backoff') return;
      this.transition('timer_elapsed');
      this.cycle = this.runCycle();
      try {
        this.options.onRetry?.();
      } catch {
        // A notification only: the retry is already running.
      }
    });
  }

  /** Stop all automatic sync until the device is enrolled again (03 §10 `syncDisabled`). */
  private async disableSync(reason: string, errorCode: string, labelKey: string): Promise<void> {
    this.transition('device_revoked');
    this.syncDisabled = true;
    this.rerun = false;
    this.clearBackoffTimer();
    await this.persist({
      syncDisabled: true,
      syncDisabledReason: reason,
      lastSyncError: errorCode,
      backoffUntil: null,
    });
    this.emit({ kind: 'sync_disabled', reason, labelKey });
  }

  private notifyRequeued(): void {
    try {
      this.options.onRequeued?.();
    } catch {
      // A notification only, as below.
    }
  }

  private notifyPushed(settled: PushSettled): void {
    try {
      this.options.onPushed?.(settled);
    } catch {
      // A notification only: a throwing listener must not fail the cycle that already pushed.
    }
  }

  private emit(event: Parameters<SyncSurfacePort['emit']>[0]): void {
    try {
      this.options.surface.emit(event);
    } catch {
      // api/01 §6: never throws to the UI — including when the UI is what threw.
    }
  }
}

/**
 * Is this the revoked-device signal (api/01-sync §2)?
 *
 * Discriminates on the api/00 §7 envelope's `error.code`, NOT on the 401 status: `AUTH_TOKEN_MISSING`
 * and `AUTH_TOKEN_INVALID` are also 401s (apps/server/src/errors.ts). `syncDisabled` has no automatic
 * exit (03 §10) and clearing it means re-enrolling the device, so treating an expired token as a
 * revocation would brick a working device on a recoverable error.
 */
function isDeviceRevoked(error: unknown): boolean {
  return error instanceof SyncTransportError && error.code === DEVICE_REVOKED_ERROR_CODE;
}

/**
 * Did the server refuse this device's token as unknown? Only the server's own answer counts: a
 * locally missing token (`AUTH_TOKEN_MISSING`, e.g. a keystore not readable before first unlock)
 * says nothing about whether the server still knows the device.
 */
function isTokenRejected(error: unknown): boolean {
  return (
    error instanceof SyncTransportError &&
    error.code === TOKEN_INVALID_ERROR_CODE &&
    error.status === 401
  );
}

/**
 * Did the request end without any answer from the server? `fetch` rejects a dead line with a
 * `TypeError`; past its deadline a request fails with neither status nor code.
 */
function isUnreached(error: unknown): boolean {
  if (error instanceof SyncTransportError) return error.status === null && error.code === null;
  return error instanceof TypeError;
}

/** The label-catalog code for `lastSyncError` (01 §5.2: "last failure, label-catalog code"). */
function errorCode(error: unknown): string {
  if (error instanceof SyncTransportError && error.code !== null) return error.code;
  if (error instanceof AppUpdateRequiredError) return error.code;
  return 'NETWORK';
}

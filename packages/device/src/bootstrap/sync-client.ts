// The SYNC CLIENT — the construction task 15's loop was waiting for (task 89).
//
// Task 15 shipped a correct `SyncLoop` and nothing built one; task 50 built the transport + trigger
// adapters and nothing wired them to a loop. This file is the missing constructor: it assembles the
// loop with its real deps (the one DB connection, the fetch transport, the bundle producer, the
// clock/timer/crypto ports), attaches the §5 triggers, hydrates, and starts. After this, an enrolled
// device syncs — `lastSuccessfulSyncAt` stops being `null` on the first cycle and the never-connected
// banner clears.
//
// ── WHAT THIS DELIVERS (read before assuming "a real device syncs") ──────────────────────────────
// This makes the loop RUN when given an enrolled device's persisted state (`deviceId` in `meta_kv`,
// the seeded `sync_state`, any local ops). It is proven end-to-end in `sync-client.test.ts` against a
// fake transport with fake timers and ZERO sockets. A production device now REACHES that enrolled
// state: the command-runtime composition + enrollment caller (bootstrap/runtime.ts, bootstrap/
// enrollment.ts — task 92) append the signed genesis and persist `deviceId`, and Root starts THIS
// loop on enroll success (no reboot). What remains headless-only is the on-device/on-server leg — a
// real POST, a real SQLCipher file at rest — owed to task 27a (D12/D13); the fake transport here does
// not exercise it.
//
// ── THE REACTIVE VIEW (why this owns state Root reads) ───────────────────────────────────────────
// Root must reflect two things that change over time: the loop's state (03 §10) and connectivity
// (NetInfo). Rather than have Root poll the DB, this client owns a small reactive view — `state()`,
// `isOffline()`, `syncState()` — and fires `subscribe` listeners after each cycle settles and on
// every connectivity change. `syncState()` is RE-READ from `sync_state` after each cycle, so the
// banner clears from the real column (T-19), never a `?? Date.now()`.
import {
  clearHeldText,
  HELD_TEXT_KEPT_MS,
  deleteMeta,
  drainPendingVerifiers,
  mediaRefsInPayload,
  OP_SYNC_STATUS_TABLE,
  PAID_ELSEWHERE_TABLE,
  readSyncState,
  SyncLoop,
  type CopyProgress,
  type PulledBatch,
  type PullReadScope,
  type BundleRefreshPort,
  type ClockPort,
  type CryptoPort,
  type SyncLoopOptions,
  type SyncLoopState,
  type SyncState,
  type SyncSchedulerPort,
  type SyncSurfacePort,
  type SyncSurfacing,
  type SyncTransportPort,
  type SyncTriggerReason,
  type TimerPort,
  type UnitOf,
} from '@bolusi/core';
import {
  clearCopy,
  copyTables,
  finishCopy,
  installCopyChunks,
  type ClientDatabase,
  type ClientDb,
} from '@bolusi/db-client';
import type { SignedOperation } from '@bolusi/schemas';
import type { FirstSyncProgress } from '../models/sync-status/model.js';

import type { Bootstrapped } from './bootstrap.js';
import { BUNDLE_ETAG_META_KEY, createFetchBundleRefresh } from './bundle.js';
import { createPhoneCatalogRefresher } from './phone-catalog.js';
import { createFetchPinVerifierUpload } from './pin-verifier-transport.js';
import {
  createRealtimeController,
  type RealtimeHandle,
  type RealtimeSocketCtor,
} from './realtime-client.js';
import type {
  BackgroundBinding,
  BackgroundLease,
  BackgroundRegistration,
} from './background-task.js';
import { registerSyncTask } from './background-sync.js';
import { readOldestOpAt } from './sync-status-reads.js';
import { createCopyCheck, type CopyCheck } from './copy-check.js';
import { knowsOp } from './known-op.js';
import { attachMediaToOperation } from '../media/queue.js';
import { createFetchPersonTransport, createFetchSyncTransport } from './transport.js';
import {
  createSyncTriggers,
  type AppStatePort,
  type NetInfoPort,
  type SyncTriggers,
} from './triggers.js';
import { systemTimer } from '../ports/timer.js';
import { workClock } from '../ports/clock.js';

/** Cap on the retained surfacing buffer — a device running for a week must not grow it unbounded. */
const SURFACE_BUFFER_MAX = 100;

/** The raw deps the loop + triggers need. Ports are pre-built so a test injects fakes directly. */
export interface SyncClientDeps {
  /** The one client connection (08 §2.2): `db.db` is the loop's Kysely; `db.transaction` its atom. */
  readonly db: ClientDb;
  /** The enrolled device's id (task 88 persists it to `meta_kv`; bootstrap reads it). */
  readonly deviceId: string;
  readonly transport: SyncTransportPort;
  readonly bundle: BundleRefreshPort;
  /** `ProjectionEngine.applyPulledOp` — the pull phase folds through it inside the batch txn. */
  readonly applyPulledOp: (op: SignedOperation) => Promise<unknown>;
  /** `ProjectionEngine.refoldRefused` — the push phase takes a refused op out of its record. */
  readonly refoldRefused: (op: SignedOperation) => Promise<unknown>;
  /** `ProjectionEngine.refoldEntityOf` — a refused own change the server took in later folds back. */
  readonly refoldReinstated?: (op: SignedOperation) => Promise<unknown>;
  /** Which unit each op type belongs to, so a push batch never splits one (core push.ts). */
  readonly unitOf: UnitOf;
  /** Can this build fold the op? One from a newer app pauses the pull until this app updates. */
  readonly knowsOp: (op: Pick<SignedOperation, 'type' | 'schemaVersion'>) => boolean;
  /** Follow the server's read set: drop what this device may no longer read, catch up on the new. */
  readonly readScope: PullReadScope;
  /** A new device installs the server's ready copy of the store instead of replaying every change. */
  readonly copy?: Omit<NonNullable<SyncLoopOptions<ClientDatabase>['copy']>, 'onProgress'>;
  /** The background check of a copied op log: started with the client and after an install. */
  readonly copyCheck?: CopyCheck;
  readonly crypto: CryptoPort;
  readonly clock: ClockPort;
  readonly timer: TimerPort;
  readonly appState: AppStatePort;
  readonly netInfo: NetInfoPort;
  /** The device's `SyncState` at boot (bootstrap already read it); kept live after each cycle. */
  readonly initialSyncState: SyncState;
  /** Optional surfacing sink; defaults to a bounded in-memory buffer exposed via `surfacings()`. */
  readonly surface?: SyncSurfacePort;
  readonly pushBatchSize?: number;
  readonly pullLimit?: number;
  /** What the store's people were paid at the other stores changed (core paid-elsewhere.ts). */
  readonly onPaidElsewhere?: () => void;
  /** What someone used of their day's limit on another device changed (core limit-uses.ts). */
  readonly onLimitUses?: () => void;
  /** After a push changed ops' sync status (see `SyncLoopOptions.onPushed`). */
  readonly onPushed?: SyncLoopOptions<ClientDatabase>['onPushed'];
  /** See `SyncLoopOptions.onRequeued`. */
  readonly onRequeued?: () => void;
  /** After each cycle settles, through or backed off (the person store follows the device's). */
  readonly onCycleSettled?: () => void;
  /**
   * Task 105: given the loop's trigger, build the realtime controller (task 20). Its `start`/`stop`
   * RIDE the loop's — started after `hydrate()` (a trigger before hydrate throws), stopped on teardown —
   * so realtime is live for exactly an enrolled, running loop and torn down on logout/revocation. The
   * channel is ADDITIVE (FR-1146) and owns no pull cadence: it calls `trigger` on a `sync.poke` and a
   * (re)connect only. Absent in loop-only tests (no realtime), which is the honest "no channel" state.
   */
  readonly createRealtime?: (trigger: () => void) => RealtimeHandle;
  /** Trigger (d): the OS background task, when the platform has one (background-sync.ts). */
  readonly background?: BackgroundBinding;
}

/** The live sync client. Owns the loop + triggers and a small reactive view Root renders from. */
export interface SyncClient {
  /**
   * §5 (b), the append trigger — THE SAME OBJECT `createSyncTriggers` built, not a copy (task 136).
   *
   * Exposed because the command runtime's step-7 hook (04 §5.1) is on the other side of a
   * construction-order cycle: `AppRuntime` exists before any loop does (it appends the ENROLMENT
   * genesis, which is what produces the `deviceId` this client requires), so the runtime cannot be
   * handed a scheduler at construction. `Root` closes the cycle by binding this into the one
   * `AppRuntime` the moment the client starts — see `AppRuntime.bindSyncScheduler`.
   *
   * Until this was exposed, `createSyncTriggers(...).scheduler` had ZERO production consumers and the
   * shipping runtime bound `{ schedule: () => undefined }`, so §5 (b)'s 3 s debounce did not exist on
   * a device. Guarded end to end by `test/live-shell-sync-scheduler.test.tsx`.
   */
  readonly scheduler: SyncSchedulerPort;
  /** Hydrate the loop (mandatory before any trigger), then start the triggers (and the boot sync). */
  start(): Promise<void>;
  /**
   * Hydrate only: no triggers, no realtime, no task registration. For a client built for one
   * headless background pass (a killed app woken by the OS), which `requestBackground` then drives.
   */
  startForBackgroundPass(): Promise<void>;
  /** (e) "Sinkronkan sekarang". */
  requestManual(): void;
  /** (e) the same for a page pulled down: settles with what it failed with, or null once through. */
  syncNow(): Promise<string | null>;
  /**
   * Bring the server's directory (people, roles, stores) here now, after a change to it made
   * online, and let a cycle fetch the rest behind it: the person who made the change does not wait
   * for everything else still to be sent and received.
   */
  refreshDirectory(): Promise<void>;
  /**
   * What became of the last "Sinkronkan sekarang": still sending, or the bare error code its attempt
   * failed with (null once it got through), so the screen answers the press instead of waiting for
   * the next automatic try to say anything.
   */
  manualSync(): ManualSyncStatus;
  /** (d) one background-task pass. */
  requestBackground(): void;
  /** Stop the running cycle at its next committed pull batch, for a background pass out of time. */
  pause(): void;
  /** Whether trigger (d) registered, once `start()` has tried; `null` when there is no platform. */
  backgroundRegistration(): BackgroundRegistration | null;
  /** Cancel every timer + subscription. Idempotent. */
  stop(): void;
  /** The live loop state (03 §10) — Root's `loopState`. */
  state(): SyncLoopState;
  /** Connectivity from NetInfo, as `isOffline` — an INPUT to the UI, never a verdict (sync-status). */
  isOffline(): boolean;
  /** The device's `SyncState`, re-read from `sync_state` after each cycle. Drives the banner (T-19). */
  syncState(): SyncState;
  /**
   * A brand-new device's first pull while it runs, else `null`. Progress arrives per committed batch,
   * so a pull cut short (app closed, network lost) resumes from the last batch and the figure with it.
   */
  firstSync(): FirstSyncProgress | null;
  /** Subscribe to loop/connectivity changes (Root re-renders). Returns an unsubscribe. */
  subscribe(listener: () => void): () => void;
  /** Surfacings captured since boot (05 §8 "never silent"); the DB stays the source of truth. */
  surfacings(): readonly SyncSurfacing[];
  /** Await the current cycle chain and re-read `sync_state`. For deterministic tests (T-6). */
  settle(): Promise<void>;
}

/** The last manual sync's outcome, as `SyncStatusInput.manualSyncBusy` / `manualSyncError`. */
export interface ManualSyncStatus {
  readonly busy: boolean;
  readonly error: string | null;
}

/** The code a failed manual sync shows when the loop recorded none (a bundle refresh, say). */
const MANUAL_SYNC_FALLBACK_ERROR = 'NETWORK';

class SyncClientImpl implements SyncClient {
  private readonly loop: SyncLoop<ClientDatabase>;
  private readonly triggers: SyncTriggers;
  private readonly realtime: RealtimeHandle | null;
  private readonly listeners = new Set<() => void>();
  private readonly surfaceBuffer: SyncSurfacing[] = [];
  private connected = false;
  private currentSyncState: SyncState;
  private uiNetUnsub: (() => void) | null = null;
  private firstSyncProgress: FirstSyncProgress | null = null;
  /** Oldest op time on this device, read once per process when the first pull reports a batch. */
  private historyStart: Promise<number | null> | null = null;
  private background: BackgroundRegistration | null = null;
  private lease: BackgroundLease | null = null;
  private stopped = false;
  private manual: ManualSyncStatus = { busy: false, error: null };
  /** The last cycle ended in backoff, so the next one that gets through also reconnects realtime. */
  private failing = false;
  /** Counts presses, so only the latest one's outcome is shown. */
  private manualPresses = 0;

  constructor(private readonly deps: SyncClientDeps) {
    this.currentSyncState = deps.initialSyncState;

    const surface: SyncSurfacePort = deps.surface ?? {
      emit: (event) => {
        // 05 §8 "never silent": capture for diagnostics + notify. The DB stays the source of truth —
        // the sync-status screen reads rejected/quarantined/syncDisabled from their own tables — so a
        // dropped event here loses a live hint, never a fact. Bounded so it cannot grow without end.
        this.surfaceBuffer.push(event);
        if (this.surfaceBuffer.length > SURFACE_BUFFER_MAX) this.surfaceBuffer.shift();
        this.notify();
      },
    };

    this.loop = new SyncLoop<ClientDatabase>({
      db: deps.db.db,
      // The loop's atom on the SAME connection its `db` uses: ClientDb.transaction runs begin/commit
      // on the driver the Kysely dialect wraps, so the pull phase's isolation is real (pull.ts).
      transaction: (fn) => deps.db.transaction(() => fn()),
      transport: deps.transport,
      bundle: deps.bundle,
      surface,
      crypto: deps.crypto,
      clock: deps.clock,
      timer: deps.timer,
      deviceId: deps.deviceId,
      applyPulledOp: deps.applyPulledOp,
      knowsOp: deps.knowsOp,
      readScope: deps.readScope,
      refoldRefused: deps.refoldRefused,
      ...(deps.refoldReinstated === undefined ? {} : { refoldReinstated: deps.refoldReinstated }),
      unitOf: deps.unitOf,
      ...(deps.pushBatchSize === undefined ? {} : { pushBatchSize: deps.pushBatchSize }),
      ...(deps.pullLimit === undefined ? {} : { pullLimit: deps.pullLimit }),
      onPullBatch: (batch) => {
        // Work is stamped with the server's time from here on (ports/clock.ts `workClock`).
        workClock.anchor(batch.serverTime);
        if (batch.paidElsewhereChanged) deps.onPaidElsewhere?.();
        if (batch.limitUsesChanged) deps.onLimitUses?.();
        void this.noteFirstSyncBatch(batch);
      },
      ...(deps.copy === undefined
        ? {}
        : {
            copy: {
              ...deps.copy,
              onProgress: (progress) => this.noteCopyProgress(progress),
              onInstalled: (head) => {
                // The history the device now holds starts with the copy's oldest change.
                this.historyStart = null;
                deps.copy?.onInstalled?.(head);
                if (!this.stopped) deps.copyCheck?.start();
              },
            },
          }),
      ...(deps.onPushed === undefined ? {} : { onPushed: deps.onPushed }),
      ...(deps.onRequeued === undefined ? {} : { onRequeued: deps.onRequeued }),
      // A retry after a failed cycle reports its end like any requested cycle, or the screens keep
      // showing "sending" and the old counts until the next trigger.
      onRetry: () => void this.afterCycle(),
    });

    this.triggers = createSyncTriggers({
      requestSync: (reason) => this.request(reason),
      timer: deps.timer,
      appState: deps.appState,
      netInfo: deps.netInfo,
    });

    // The realtime controller (task 20), if the app wired one. Constructing it here (not started) closes
    // its ONLY edge into sync — `trigger` — over this loop; `start()` opens the socket, `stop()` tears it
    // down. Built in the constructor so the lifecycle is unconditionally coupled to this client's.
    this.realtime = deps.createRealtime?.(() => this.triggerFromRealtime()) ?? null;
  }

  /** §5 (b) — the triggers' own scheduler, handed out so `Root` can bind it into the runtime. */
  get scheduler(): SyncSchedulerPort {
    return this.triggers.scheduler;
  }

  async start(): Promise<void> {
    const background = this.deps.background;
    // Before hydrating: a headless background pass may be mid-pull on this same database, and the
    // claim waits for it to stop at a committed batch, so hydrate reads where it left off.
    this.lease = background === undefined ? null : await background.host.claim();
    if (this.stopped) {
      // Stopped while waiting for the claim (Root unmounted): hand the host straight back.
      this.lease?.release();
      this.lease = null;
      return;
    }
    try {
      await this.startForBackgroundPass();
      // Stopped during hydrate: `stop()` already ran, so nothing below may start.
      if (this.stopped) return;
      this.deps.copyCheck?.start();
      // The UI half of connectivity (isOffline). The trigger's OWN subscription is inside triggers —
      // this one only mirrors the state Root renders. NetInfo fires immediately with the current value.
      this.uiNetUnsub = this.deps.netInfo.subscribe((connected) => {
        this.connected = connected;
        this.notify();
      });
      this.triggers.start();
      // Realtime rides the loop and can only trigger AFTER hydrate() (requestSync throws un-hydrated), so
      // it is started LAST — a poke now has a hydrated loop to drive. Purely additive (FR-1146): if the
      // channel never connects, the §5 triggers above keep sync converging with no dependency on it.
      this.realtime?.start();
    } catch (error) {
      this.lease?.release();
      this.lease = null;
      throw error;
    }
    // Last, like realtime: a background pass drives the hydrated loop. Attach before registering so a
    // pass the OS runs the moment registration lands already finds this client.
    if (background !== undefined) {
      this.lease?.attach(this);
      this.background = await registerSyncTask(background);
    }
  }

  async startForBackgroundPass(): Promise<void> {
    // hydrate() BEFORE any trigger: the loop throws if a trigger arrives un-hydrated (loop.ts), and
    // the boot connectivity trigger fires inside triggers.start().
    await this.loop.hydrate();
    this.currentSyncState = await readSyncState(this.deps.db.db);
  }

  requestManual(): void {
    void this.syncNow();
  }

  syncNow(): Promise<string | null> {
    this.manualPresses += 1;
    const press = this.manualPresses;
    this.manual = { busy: true, error: null };
    this.triggers.requestManual();
    return this.afterManual(press);
  }

  async refreshDirectory(): Promise<void> {
    this.request('manual');
    await this.deps.bundle.refresh();
  }

  manualSync(): ManualSyncStatus {
    return this.manual;
  }

  requestBackground(): void {
    this.request('background');
  }

  pause(): void {
    this.loop.pause();
  }

  backgroundRegistration(): BackgroundRegistration | null {
    return this.background;
  }

  stop(): void {
    this.stopped = true;
    this.loop.stop();
    this.deps.copyCheck?.stop();
    // The host waits for the retired loop's last batch before anything else drives the database.
    this.lease?.release(this.loop.settle());
    this.lease = null;
    this.realtime?.stop();
    this.triggers.stop();
    this.uiNetUnsub?.();
    this.uiNetUnsub = null;
  }

  state(): SyncLoopState {
    return this.loop.state;
  }

  isOffline(): boolean {
    // Offline until NetInfo confirms otherwise — the honest default (design-system §4: never a
    // cheerful "online" a device that has not reached a network cannot back up).
    return !this.connected;
  }

  syncState(): SyncState {
    return this.currentSyncState;
  }

  firstSync(): FirstSyncProgress | null {
    return this.firstSyncProgress;
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  surfacings(): readonly SyncSurfacing[] {
    return this.surfaceBuffer;
  }

  async settle(): Promise<void> {
    await this.loop.settle().catch(() => undefined);
    this.adopt(await readSyncState(this.deps.db.db));
    if (this.currentSyncState.lastSuccessfulSyncAt !== null) this.firstSyncProgress = null;
    this.notify();
  }

  /**
   * Take in what a cycle left behind. One that got through reached the server, whatever the network
   * report says: a browser can miss the event that it is back, and would read offline for good.
   */
  private adopt(state: SyncState): void {
    const before = this.currentSyncState.lastSuccessfulSyncAt;
    if (state.lastSuccessfulSyncAt !== null && state.lastSuccessfulSyncAt !== before) {
      this.connected = true;
    }
    this.currentSyncState = state;
  }

  private request(reason: SyncTriggerReason): void {
    this.loop.requestSync(reason);
    // Say at once that a cycle is running: a hung server answers nothing for up to a minute.
    this.notify();
    void this.afterCycle();
  }

  /**
   * Once the press's attempt (and a retry it asked for) has settled: through unless the loop backed
   * off, in which case the error it recorded.
   */
  private async afterManual(press: number): Promise<string | null> {
    await this.loop.settle().catch(() => undefined);
    const state = await readSyncState(this.deps.db.db).catch(() => this.currentSyncState);
    const failed = this.loop.state === 'backoff' && !state.syncDisabled;
    const error = failed ? (state.lastSyncError ?? MANUAL_SYNC_FALLBACK_ERROR) : null;
    if (press === this.manualPresses) {
      this.manual = { busy: false, error };
      this.adopt(state);
      this.notify();
    }
    return error;
  }

  /**
   * The realtime channel's ONLY edge into sync (task 20's `RealtimeControllerDeps.trigger`, wired by
   * task 105): run a cycle on a `sync.poke` or a (re)connect backfill.
   *
   * Mapped to the `'connectivity'` reason DELIBERATELY. The controller fires this on exactly the two
   * NEW-INFORMATION events that 03 §10's early-exit class exists for: a poke is the server's own
   * confirmation that (a) it is reachable and (b) there are ops in this device's pull scope, and a
   * (re)connect is "a channel just came up — backfill what was missed". Both mean "the reason for any
   * sync backoff may be gone", so the cycle should run NOW rather than wait out the 5-min timer — which
   * is the whole latency point of realtime. Of the five §5 reasons, only `manual` and `connectivity`
   * break a running backoff (EARLY_EXIT_REASONS), and `manual` means a human pressed refresh; a
   * server-driven realtime event is the automatic analogue of connectivity, so it reuses that reason.
   *
   * It stays ADDITIVE and single-flight: `requestSync` coalesces concurrent triggers into the one
   * in-flight cycle (a rerun flag, not a counter — never a parallel loop), and NOTHING here gates sync,
   * so a dead channel changes nothing (FR-1146). The reason is used ONLY for the backoff early-exit
   * decision (loop.ts) — it is not persisted, surfaced, or logged.
   */
  private triggerFromRealtime(): void {
    this.request('connectivity');
  }

  /**
   * Track progress only until the device's first successful sync: after that a pull is routine and
   * the chip's plain `syncing` says enough. The history start is the oldest op already held, so a
   * pull resumed after a restart keeps its percentage instead of starting over at 0.
   */
  private async noteFirstSyncBatch(batch: PulledBatch): Promise<void> {
    if (this.currentSyncState.lastSuccessfulSyncAt !== null || batch.newestOpAt === null) return;
    this.historyStart ??= readOldestOpAt(this.deps.db.db).catch(() => null);
    const held = await this.historyStart;
    if (this.currentSyncState.lastSuccessfulSyncAt !== null) return;
    this.firstSyncProgress = {
      stage: 'history',
      historyStart: held ?? batch.oldestOpAt ?? batch.newestOpAt,
      reachedAt: Math.max(
        batch.newestOpAt,
        this.firstSyncProgress?.stage === 'history'
          ? this.firstSyncProgress.reachedAt
          : batch.newestOpAt,
      ),
      serverTime: batch.serverTime,
    };
    this.notify();
  }

  /** The ready copy's progress, shown the same way: only until the first successful sync. */
  private noteCopyProgress(progress: CopyProgress): void {
    if (this.currentSyncState.lastSuccessfulSyncAt !== null) return;
    this.firstSyncProgress = progress;
    this.notify();
  }

  private notify(): void {
    for (const listener of this.listeners) listener();
  }

  private async afterCycle(): Promise<void> {
    // The loop never throws to its caller (loop.ts); it speaks through `SyncState`. So after it
    // settles — success OR backoff — re-read `sync_state` and notify, and the banner reflects the
    // real column: `lastSuccessfulSyncAt` from a durable write, never a default (T-19).
    await this.loop.settle().catch(() => undefined);
    this.adopt(await readSyncState(this.deps.db.db).catch(() => this.currentSyncState));
    if (this.currentSyncState.lastSuccessfulSyncAt !== null) this.firstSyncProgress = null;
    const recovered = this.failing && this.loop.state === 'idle';
    this.failing = this.loop.state === 'backoff';
    if (recovered && !this.stopped && !this.currentSyncState.syncDisabled) {
      this.realtime?.reconnect();
    }
    this.notify();
    this.deps.onCycleSettled?.();
  }
}

export function createSyncClient(deps: SyncClientDeps): SyncClient {
  return new SyncClientImpl(deps);
}

/** What the composition root supplies to build the real ports (fetch transport, bundle) over a boot. */
export interface SyncClientForAppConfig {
  /** 08 §6.1's `EXPO_PUBLIC_API_URL`, no trailing slash. */
  readonly baseUrl: string;
  /** The enrolled device's id (bootstrap read it from `meta_kv`). */
  readonly deviceId: string;
  /** The SecureStore keystore — read the device token at call time, never cached (api/02-auth §7.3). */
  readonly loadDeviceToken: () => Promise<string | null>;
  readonly crypto: CryptoPort;
  readonly clock: ClockPort;
  readonly appState: AppStatePort;
  readonly netInfo: NetInfoPort;
  /** Defaults to `systemTimer`. Tests inject a FakeTimer bound to a FakeClock (T-6). */
  readonly timer?: TimerPort;
  /** Injected for tests; defaults to the global `fetch` (used by the sync legs AND the SSE reader). */
  readonly fetchImpl?: typeof fetch;
  /**
   * Injected for the composed realtime test; defaults to the RN/global `WebSocket` (task 105). `null`
   * where there is none (a browser): live updates use SSE alone.
   */
  readonly webSocketImpl?: RealtimeSocketCtor | null;
  /**
   * Invoked AFTER a `'refreshed'` bundle commit so the permission evaluator can invalidate its memo
   * (02-permissions §6 (a): "a bundle refresh wrote a directory table"). Supplied by the composition
   * root once a runtime — hence an evaluator — is composed (the enrollment/runtime task); until then
   * the bundle producer's seam stays `undefined` by design.
   */
  readonly onBundleRefreshed?: () => void | Promise<void>;
  /** Invoked after every successful bundle answer, a 304 included (bundle.ts `onBundleChecked`). */
  readonly onBundleChecked?: () => void | Promise<void>;
  /** Trigger (d)'s native binding and the module-scope host (index.ts). */
  readonly background?: BackgroundBinding;
  /**
   * Captures went back on the upload queue (a refused change taken in, or files a restored server
   * lost): the media drain may run.
   */
  readonly onMediaRequeued?: () => void;
}

/**
 * How a booted app follows its read set (permission-scoped sync): which permission reads each op
 * type, and how to rebuild a record or move the watermarks after a drop. The registry is read
 * lazily, like `knowsOp`: it is looked up when a pull needs it.
 */
export function readScopeOf(
  app: Pick<Bootstrapped, 'registry' | 'engine' | 'deviceReads' | 'person'>,
): PullReadScope {
  return {
    deviceReads: app.deviceReads,
    beforeGrow: (added) => app.person.beforeDeviceGrows(added),
    shrank: (removed) => app.person.afterDeviceShrinks(removed),
    registry: {
      types: () => app.registry.operations.types(),
      readPermissionFor: (type) => app.registry.operations.readPermissionFor(type),
    },
    refold: (record) => app.engine.refoldEntityOf(record),
    catchUpWatermarks: () => app.engine.catchUpPulledWatermarks(),
  };
}

/** Every table a ready copy fills on this app. */
function copyTablesOf(app: Pick<Bootstrapped, 'registry'>): readonly string[] {
  return copyTables(
    app.registry.projections.modules().flatMap((module) => Object.keys(module.tables)),
  );
}

/**
 * How a booted app installs the server's ready copy: its rows go straight into this device's
 * tables (resealed under this device's key), then the device reads what the copy holds and every
 * screen re-reads. A copy built by another app version folds again through this one's code.
 */
function readyCopyOf(
  app: Pick<Bootstrapped, 'db' | 'registry' | 'engine' | 'deviceReads' | 'invalidation'>,
  transport: NonNullable<SyncClientDeps['copy']>['transport'],
  timer: TimerPort,
): NonNullable<SyncClientDeps['copy']> {
  // Read when a copy is offered, like the rest of the registry.
  const tables = () => copyTablesOf(app);
  return {
    transport,
    store: {
      install: (chunks) => installCopyChunks(app.db, tables(), chunks),
      finish: (head) => finishCopy(app.db, head),
      clear: () => clearCopy(app.db, tables()),
    },
    refoldEntityOf: (op) => app.engine.refoldEntityOf(op),
    onInstalled: (head) => {
      app.deviceReads.set(head.readSet ?? []);
      app.invalidation.emit(new Set(tables()));
      void app.engine
        .rebuildOutdated({
          pause: () => new Promise<void>((resolve) => timer.schedule(0, resolve)),
        })
        .then((rebuilt) => {
          if (rebuilt.length > 0) app.invalidation.emit(new Set(tables()));
        })
        .catch(() => undefined);
    },
  };
}

/**
 * Build the real sync client over a booted app. This is the platform-facing assembly: the fetch
 * transport (api/01-sync §3/§4) and the bundle producer (api/02-auth §5.2) are built here from the
 * one connection + the token reader; the loop's projection seam is the boot's own engine.
 */
export function createSyncClientForApp(
  app: Bootstrapped,
  config: SyncClientForAppConfig,
): SyncClient {
  const transport = createFetchSyncTransport({
    baseUrl: config.baseUrl,
    deviceToken: config.loadDeviceToken,
    // Owners' and managers' decisions go with their server-checked sessions (person-access.ts).
    personSessions: (authors) => app.person.proofs(authors),
    ...(config.fetchImpl === undefined ? {} : { fetchImpl: config.fetchImpl }),
  });
  const bundle = createFetchBundleRefresh({
    baseUrl: config.baseUrl,
    deviceToken: config.loadDeviceToken,
    db: app.db,
    ...(config.fetchImpl === undefined ? {} : { fetchImpl: config.fetchImpl }),
    ...(config.onBundleRefreshed === undefined
      ? {}
      : { onBundleRefreshed: config.onBundleRefreshed }),
    ...(config.onBundleChecked === undefined ? {} : { onBundleChecked: config.onBundleChecked }),
  });
  // Read with the directory, so it is read again the way a new directory is.
  const reloadLimitUses = (): void =>
    void Promise.resolve(config.onBundleRefreshed?.()).catch(() => undefined);
  // A signed-in person's reads beyond the device go over the same server and device token.
  const deviceLeg = {
    baseUrl: config.baseUrl,
    deviceToken: config.loadDeviceToken,
    ...(config.fetchImpl === undefined ? {} : { fetchImpl: config.fetchImpl }),
  };
  const uploadPin = createFetchPinVerifierUpload({
    ...deviceLeg,
    // Who changed a PIN is taken only on their server-checked session (person-access.ts).
    pinProof: (userId) => app.person.pinProof(userId),
  });
  app.person.bindTransport({
    ...createFetchPersonTransport(deviceLeg),
    // The same queue the bundle check sends: a send twice is one change on the server.
    sendPendingPins: async () => {
      await drainPendingVerifiers(app.db.db, uploadPin, () =>
        deleteMeta(app.db.db, BUNDLE_ETAG_META_KEY),
      );
    },
  });
  const phoneCatalog = createPhoneCatalogRefresher({
    baseUrl: config.baseUrl,
    deviceToken: config.loadDeviceToken,
    db: app.db,
    invalidation: app.invalidation,
    clock: config.clock,
    ...(config.fetchImpl === undefined ? {} : { fetchImpl: config.fetchImpl }),
  });
  // The bundle refresh is the last step of a drained cycle, so the catalog check starts there. It
  // runs beside the loop, not inside it: a catalog failure must not put sync into backoff
  // (phone-catalog.ts), and the next due check simply tries again.
  const bundleThenCatalog: BundleRefreshPort = {
    async refresh() {
      const outcome = await bundle.refresh();
      void phoneCatalog.refreshIfDue().catch(() => undefined);
      return outcome;
    },
  };
  return createSyncClient({
    db: app.db,
    deviceId: config.deviceId,
    transport,
    bundle: bundleThenCatalog,
    applyPulledOp: (op) => app.engine.applyPulledOp(op),
    knowsOp: (op) => knowsOp(app.registry.operations, op),
    unitOf: (type) => app.registry.operations.unitFor(type),
    readScope: readScopeOf(app),
    copy: readyCopyOf(app, transport, config.timer ?? systemTimer),
    copyCheck: createCopyCheck({
      db: app.db,
      crypto: config.crypto,
      clock: config.clock,
      timer: config.timer ?? systemTimer,
      refoldEntityOf: (op) => app.engine.refoldEntityOf(op),
      onQuarantined: () => app.invalidation.emit(new Set(copyTablesOf(app))),
    }),
    // A refused change never happened, on disk or in the signed-in person's store.
    refoldRefused: async (op) => {
      await app.engine.refoldRefused(op);
      await app.person.refuse(op);
    },
    // The owner took it in after all (work of someone who has since left): it counts again, and
    // its photos not yet sent, released at the refusal, go back on the upload queue.
    onPaidElsewhere: () => app.invalidation.emit(new Set([PAID_ELSEWHERE_TABLE])),
    onLimitUses: reloadLimitUses,
    refoldReinstated: async (op) => {
      await app.engine.refoldEntityOf(op);
      const refs = mediaRefsInPayload(op.payload);
      for (const ref of refs) {
        await attachMediaToOperation(app.db.db, ref, op);
      }
      if (refs.length > 0) config.onMediaRequeued?.();
    },
    crypto: config.crypto,
    clock: config.clock,
    timer: config.timer ?? systemTimer,
    appState: config.appState,
    netInfo: config.netInfo,
    initialSyncState: app.syncState,
    // Pushed ops changed status without a projection write: say so on the bus the screens read, so
    // a ticket's "waiting to sync" chip or rejected banner updates as the push lands.
    // Own changes of types the device does not hold keep only their chain links once sent.
    onPushed: ({ rejected }) => {
      app.invalidation.emit(new Set([OP_SYNC_STATUS_TABLE]));
      // A refused change never happened, so its part of someone's day is free again.
      if (rejected > 0) reloadLimitUses();
      void clearHeldText(
        app.db.db,
        app.deviceReads.heldTypes(),
        config.clock.now() - HELD_TEXT_KEPT_MS,
      ).catch(() => undefined);
    },
    onRequeued: () => {
      app.invalidation.emit(new Set([OP_SYNC_STATUS_TABLE]));
      config.onMediaRequeued?.();
    },
    // The person's store follows the device's after every cycle: a poke, the connection coming
    // back (which is also when a PIN checked offline goes to the server) and the periodic one.
    // Sessions kept for someone who left end once their work is up (person-access.ts `leaving`).
    onCycleSettled: () => {
      void app.person.sync();
      void app.person.pushed();
    },
    ...(config.background === undefined ? {} : { background: config.background }),
    // Task 105: the REAL realtime controller (task 20), wired here so an enrolled device's loop gets
    // pokes. The bearer travels AT CONNECT in a header (SEC-RT-01) and the token is read PER CONNECT
    // from the same SecureStore reader the sync legs use — never cached. `WebSocket`/`fetch` default to
    // the RN/Node globals (no native-binding-site injection needed), and are injectable only for tests.
    createRealtime: (trigger) =>
      createRealtimeController({
        baseUrl: config.baseUrl,
        loadDeviceToken: config.loadDeviceToken,
        trigger,
        clock: config.clock,
        timer: config.timer ?? systemTimer,
        ...(config.webSocketImpl === undefined ? {} : { webSocketImpl: config.webSocketImpl }),
        ...(config.fetchImpl === undefined ? {} : { sseFetchImpl: config.fetchImpl }),
      }),
  });
}
export { knowsOp } from './known-op.js';

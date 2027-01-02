/**
 * The Sync Status screen's view model (design-system §8.4/§4; 03-state-machines §8/§10;
 * 01-domain-model §5.2).
 *
 * ── THE DESIGN PROBLEM THIS FILE EXISTS TO SOLVE ────────────────────────────────────────────────
 * This screen is the app's honesty surface, and its whole job is a distinction most apps get wrong:
 *
 *     "offline — everything is saved here, this is fine"     vs     "something is actually wrong".
 *
 * In most apps those look identical: both render a red banner saying "no connection". On a device
 * that is offline BY DESIGN — a repair shop in West Papua, days between connections (D1/NFR-1001) —
 * that red banner is a lie. It alarms a cashier about the app's NORMAL operating mode, and because
 * it is always on, it trains the whole shop to ignore banners. Then the one that matters — your
 * changes were REJECTED and will never send — arrives in the same red, and nobody reads it. The
 * failure is not the red banner; it is that the red banner spent the shop's attention on nothing.
 *
 * So this model refuses to treat connectivity as health. `isOffline` is an input, never a problem.
 * The four things below are problems, and they have nothing to do with having a connection:
 *
 *   - `deviceRevoked`  — this device is blocked; nothing will EVER send again until re-enrollment.
 *   - `deviceUnrecognised` — the server no longer knows this phone; work goes on and is kept here,
 *                        but nothing sends until an owner re-enrols it (the changes then go with it).
 *   - `pushHalted`     — the local chain is broken (CHAIN_BROKEN, 05 §8); sending has STOPPED.
 *   - `rejected`       — the server refused these changes; they will never send (05 §8).
 *   - `quarantined`    — changes from another device failed verification and are being withheld.
 *   - `appUpdateNeeded` — another device runs a newer app; its changes wait here until this one updates.
 *   - `clockWrong`     — this device's clock is off by enough that work is refused without a connection.
 *
 * Each is permanent-until-a-human-acts, and each means data is not where the user thinks it is.
 * Being offline means none of those things: the work is on the device, it is safe, and it will send
 * itself. `sync.status.offline` says exactly that and says it neutrally — "Tidak ada koneksi.
 * Perubahan tersimpan di perangkat ini." (No connection. Changes are saved on this device.)
 *
 * Likewise a PENDING COUNT IS A RECEIPT, NOT A WARNING (design-system §4 rule 3: "Unsynced ≠
 * unsaved"). "3 perubahan belum terkirim" is the app telling you it is holding your work, not
 * confessing to losing it. It renders neutral, never danger, and never as a problem.
 *
 * The one honest escalation that survives all this is STALENESS (03 §8) — not "you are offline" but
 * "what is on this screen may be old". That is about the data's trustworthiness, which is the user's
 * actual question, and it escalates on a clock rather than on connectivity.
 */

import {
  DEVICE_REVOKED_REASON,
  APP_UPDATE_REQUIRED_ERROR_CODE,
  DEVICE_UNRECOGNISED_REASON,
  isDeviceClockAhead,
  isDeviceClockBehind,
  stalenessLevel,
  type StalenessLevel,
  type SyncLoopState,
  type SyncState,
} from '@bolusi/core';
import { formatDate, formatRelative, formatShortDate, formatTime, t } from '@bolusi/i18n';
import { HELD_FOR_OWNER_REASON } from '@bolusi/schemas';

/** 03-state-machines §Operation.syncStatus. */
export type OperationSyncStatus = 'local' | 'synced' | 'rejected';

/** 03-state-machines §MediaItem.uploadStatus (design-system §8.4 item 5). */
export type MediaUploadStatus = 'pending' | 'uploading' | 'uploaded' | 'failed';

/** A rejected op, as §8.4 item 4 renders it. `rejectionCode` keys `core.rejection.<CODE>`. */
export interface RejectedOpRow {
  readonly opId: string;
  readonly type: string;
  readonly at: number;
  /** 05 §8's closed set. Drives the label key — never rendered raw. */
  readonly rejectionCode: string;
  /** The server's technical detail — collapsed, never the primary message (07-i18n §4.3; `sync.rejected.*`). */
  readonly rejectionReason: string | null;
  /** What the change was about, in the owning module's words ("Servisan K7Q-0042"); null if unknown. */
  readonly subject: string | null;
  /** Refused ops redone with this one, so listed as it: what else a refused intake had saved. */
  readonly with?: readonly string[];
  /** An intake or a sale that "Isi lagi" can open filled in (`readRefill`). */
  readonly refill?: boolean | undefined;
  /** The servisan it was about, where this device has it to open. */
  readonly ticketId?: string | undefined;
}

/**
 * Opens the form of a refused record filled in; false when it cannot be. Null for a row that has no
 * form to fill in, or that this person may no longer record.
 */
export type RefillOf = (row: RejectedOpRow) => (() => Promise<boolean>) | null;

/**
 * A colleague's refused changes on this device: that there are some, not what they were. Their
 * maker may be off or gone, and work that never reached the records must not go unnoticed. It is not
 * a `SyncProblem`: the person reading it has nothing to redo.
 */
export interface ColleagueRefusals {
  readonly userId: string;
  /** Null when this device no longer knows them. */
  readonly name: string | null;
  readonly count: number;
  /**
   * What they were, for an owner of this store once their maker has left: nobody else can check them
   * any more. Null for every other reader and maker.
   */
  readonly toCheck: readonly RejectedOpRow[] | null;
}

/**
 * A media row as the QUERY returns it — any `uploadStatus`, including `uploaded`.
 *
 * The input carries `uploaded` and the output does not, and that asymmetry is deliberate: §8.4's
 * "`uploaded` rows drop off" is then a real transformation this model performs and a test can
 * witness. Typing the input as already-filtered would make `mediaQueue` dead code that no test could
 * exercise — a filter nobody can watch work is a filter nobody can trust.
 */
export interface MediaRow {
  readonly mediaId: string;
  readonly uploadStatus: MediaUploadStatus;
  /** 0–100 while `uploading`; null otherwise. */
  readonly progressPercent: number | null;
}

/** A row the queue actually renders (§8.4 item 5) — `uploaded` is gone by construction. */
export interface MediaQueueRow extends MediaRow {
  readonly uploadStatus: Exclude<MediaUploadStatus, 'uploaded'>;
}

/** A held-out pull-side batch (api/01-sync §4) — surfaced loud via `sync.quarantine.*`. */
export interface QuarantinedOpRow {
  readonly opId: string;
  readonly deviceId: string;
}

/**
 * Everything the screen renders from. `SyncState` and the derived counts arrive SEPARATELY and
 * deliberately (01 §5.2: the counts are derived queries, never stored).
 *
 * `SyncState` is `@bolusi/core`'s, since task 15 landed it and task 50 deleted the local stopgap
 * (`src/sync/contract.ts`) rather than keep a second definition (§2.8). The repoint was a rename,
 * not a rewrite, exactly as task 24 shaped it — with ONE structural difference worth stating:
 * `loopState` is NOT on the real `SyncState`, because 03 §10 says the loop's state is in-memory
 * ("one instance per app process"), never a persisted column. It therefore arrives here as its own
 * field, read from the live `SyncLoop.state`. That is the type system recording a real fact about
 * the system rather than a shape this screen preferred.
 */
export interface SyncStatusInput {
  readonly state: SyncState;
  /** The live loop's state (03 §10) — in-memory, never persisted, so never part of `SyncState`. */
  readonly loopState: SyncLoopState;
  readonly pendingOperationCount: number;
  readonly pendingMediaCount: number;
  /** The signed-in person's own. */
  readonly rejected: readonly RejectedOpRow[];
  readonly colleagueRefusals: readonly ColleagueRefusals[];
  readonly quarantined: readonly QuarantinedOpRow[];
  readonly media: readonly MediaRow[];
  /** Connectivity (NetInfo). An INPUT, never a verdict — see the header. */
  readonly isOffline: boolean;
  /** Is a manual sync in flight? Drives the button's `busy` (design-system §3.1). */
  readonly manualSyncBusy: boolean;
  /**
   * The last manual-sync failure as a BARE `core.errors.*` code (e.g. `NETWORK`, `AUTH_TOKEN_INVALID`) —
   * NOT a full catalog key — shown INLINE (§8.4 item 3 — "never modal"). The screen translates it via
   * `translateErrorCode` (task 144 item 2) and shows the raw code for support (§5). `null` when the last
   * manual sync did not fail.
   */
  readonly manualSyncError: string | null;
  /** The first pull of a brand-new device, while it runs; `null` once the device has synced. */
  readonly firstSync: FirstSyncProgress | null;
  readonly now: number;
}

/**
 * How far a new device's first sync has come. It either installs the server's ready copy of the
 * store (`preparing` while the server builds it, `installing` while it downloads) or pulls history.
 * The server sends history oldest first, so the newest op time applied so far, between the oldest
 * op and the server's clock, is an honest estimate that survives a restart mid-pull.
 */
export type FirstSyncProgress =
  | {
      readonly stage: 'history';
      /** Device time of the oldest op this device holds. */
      readonly historyStart: number;
      /** Device time of the newest op applied so far. */
      readonly reachedAt: number;
      readonly serverTime: number;
    }
  | { readonly stage: 'preparing'; readonly percent: number | null }
  | { readonly stage: 'installing'; readonly percent: number };

/**
 * Whether the store's data is still on its way to a device that has never finished a sync (fresh
 * from setup): lists then show loading rows rather than an empty state. Offline, or with sync
 * stopped, nothing is coming, so an empty list may say so.
 */
export function dataArriving(input: SyncStatusInput): boolean {
  return input.state.lastSuccessfulSyncAt === null && !input.isOffline && !input.state.syncDisabled;
}

/**
 * That first copy of the data is not getting through: the last sync failed and no progress has come
 * since. Perlu dicek then says so instead of spinning.
 */
export function dataStalled(input: SyncStatusInput): boolean {
  const moving = input.loopState === 'pulling' && input.firstSync !== null;
  return dataArriving(input) && input.state.lastSyncError !== null && !moving;
}

/**
 * Whole percent, capped at 99: 100 would claim a finished sync the loop has not reported. A ready
 * copy fills the bar in two halves, the server's build then the download, so it never runs back.
 */
export function firstSyncPercent(progress: FirstSyncProgress): number {
  if (progress.stage === 'preparing') return Math.floor((progress.percent ?? 0) / 2);
  if (progress.stage === 'installing') return Math.min(99, 50 + Math.floor(progress.percent / 2));
  const span = progress.serverTime - progress.historyStart;
  if (span <= 0) return 0;
  const fraction = (progress.reachedAt - progress.historyStart) / span;
  return Math.min(99, Math.max(0, Math.floor(fraction * 100)));
}

/**
 * A thing that is actually WRONG. Being offline is not on this list, and never will be.
 * Every member is permanent until a human acts, and every member means data is not where the user
 * believes it is.
 */
export type SyncProblem =
  | { readonly kind: 'deviceRevoked' }
  | { readonly kind: 'deviceUnrecognised' }
  | { readonly kind: 'pushHalted' }
  | { readonly kind: 'rejected'; readonly count: number }
  | { readonly kind: 'quarantined'; readonly count: number }
  | { readonly kind: 'appUpdateNeeded' }
  | { readonly kind: 'clockWrong' };

/**
 * The problems, worst first. An empty array is the load-bearing case: it means "nothing is wrong",
 * and the screen is then allowed to be calm no matter how offline or how backed-up the device is.
 */
export function syncProblems(input: SyncStatusInput): readonly SyncProblem[] {
  const problems: SyncProblem[] = [];
  // Revocation first: it subsumes everything else. Nothing will send again, ever, until re-enroll.
  if (input.state.syncDisabled && input.state.syncDisabledReason === DEVICE_REVOKED_REASON) {
    problems.push({ kind: 'deviceRevoked' });
  }
  if (input.state.syncDisabled && input.state.syncDisabledReason === DEVICE_UNRECOGNISED_REASON) {
    problems.push({ kind: 'deviceUnrecognised' });
  }
  // A broken chain has stopped the push permanently (05 §8 CHAIN_BROKEN → `pushHalted`).
  if (input.state.pushHalted) problems.push({ kind: 'pushHalted' });
  const refused = refusedOps(input);
  if (refused.length > 0) problems.push({ kind: 'rejected', count: refused.length });
  if (input.quarantined.length > 0) {
    problems.push({ kind: 'quarantined', count: input.quarantined.length });
  }
  // The pull stopped at a change from a newer app (core `AppUpdateRequiredError`); it stays until
  // a pull after the update succeeds and clears `lastSyncError`.
  if (!input.state.syncDisabled && input.state.lastSyncError === APP_UPDATE_REQUIRED_ERROR_CODE) {
    problems.push({ kind: 'appUpdateNeeded' });
  }
  if (clockOff(input) !== null) problems.push({ kind: 'clockWrong' });
  return problems;
}

/** Which way this device's clock is off, and about what time it is really. */
export interface ClockOff {
  readonly fast: boolean;
  readonly rightNow: number;
}

/**
 * This device's clock is off by enough that the command runtime refuses work once the server cannot
 * be reached (core sync/clock-guard.ts); said while there is still internet, not first when a save
 * fails. Null while the clock is right.
 */
export function clockOff(input: SyncStatusInput): ClockOff | null {
  const { lastServerTime, lastServerTimeReceivedAt } = input.state;
  if (lastServerTime === null) return null;
  if (isDeviceClockBehind(input.state, input.now)) {
    return { fast: false, rightNow: lastServerTime };
  }
  if (lastServerTimeReceivedAt === null || !isDeviceClockAhead(input.state, input.now)) return null;
  return { fast: true, rightNow: input.now - (lastServerTimeReceivedAt - lastServerTime) };
}

/** What a clock that is off needs: about what time it is, and the setting that puts it right. */
function clockAdvice(off: ClockOff, now: number, device: SyncDevice): string {
  const time = t('sync.clock.time', { time: formatTime(off.rightNow) });
  // The day is said only where the device has that wrong too.
  const sameDay = formatDate(off.rightNow) === formatDate(now);
  const values = {
    time: (sameDay
      ? time
      : t('sync.clock.dayTime', { day: formatShortDate(off.rightNow, now), time })
    ).replaceAll(' ', '\u00a0'),
  };
  if (device === 'phone')
    return t(off.fast ? 'sync.clock.fastPhone' : 'sync.clock.slowPhone', values);
  return t(off.fast ? 'sync.clock.fastComputer' : 'sync.clock.slowComputer', values);
}

/** The device the words are for. */
export type SyncDevice = 'phone' | 'computer';

/** A problem in words: what is wrong, and what to do about it. */
export interface ProblemWords {
  readonly title: string;
  readonly body: string;
}

/** The words of one problem, the same as the page's title or as a part of its list. */
export function problemWords(
  input: SyncStatusInput,
  kind: SyncProblem['kind'],
  device: SyncDevice,
): ProblemWords {
  const phone = device === 'phone';
  switch (kind) {
    case 'deviceRevoked':
      return { title: t('auth.revoked.title'), body: t('auth.revoked.body') };
    case 'deviceUnrecognised':
      return phone
        ? { title: t('auth.unrecognised.title'), body: t('auth.unrecognised.body') }
        : { title: t('auth.pc.unrecognised.title'), body: t('auth.pc.unrecognised.body') };
    case 'pushHalted':
      return {
        title: t('sync.halted.title'),
        body: t(phone ? 'sync.halted.bodyPhone' : 'sync.halted.bodyComputer'),
      };
    case 'rejected':
      return { title: t('sync.rejected.pageTitle'), body: t('sync.rejected.pageBody') };
    case 'quarantined':
      return { title: t('sync.quarantine.title'), body: t('sync.quarantine.body') };
    case 'appUpdateNeeded':
      return { title: t('sync.updateNeeded.title'), body: t('sync.updateNeeded.body') };
    case 'clockWrong': {
      const off = clockOff(input);
      return {
        title: t(phone ? 'sync.clock.titlePhone' : 'sync.clock.titleComputer'),
        body: off === null ? '' : clockAdvice(off, input.now, device),
      };
    }
  }
}

/** The one problem there is, which the page's title names itself; null with none, or several to list. */
export function soleProblem(input: SyncStatusInput): SyncProblem['kind'] | null {
  const [first, ...others] = syncProblems(input);
  return first === undefined || others.length > 0 ? null : first.kind;
}

/**
 * THE distinction, as one boolean. True ⇒ the device is offline and nothing is wrong: say so
 * neutrally (`sync.status.offline`) and do not spend the user's attention.
 */
export function isOfflineButHealthy(input: SyncStatusInput): boolean {
  return input.isOffline && syncProblems(input).length === 0;
}

/** The last sync failed and the loop waits to try again: the line may look fine, yet nothing gets through. */
function serverUnreached(input: SyncStatusInput): boolean {
  return input.loopState === 'backoff';
}

/**
 * The reassurance line — the answer to the only question the user actually has ("is my work safe?").
 *
 * It leads the screen because it is the answer, and because it is TRUE in every state except the
 * ones where it isn't: local writes are durable the moment they are made (design-system §4 rule 1),
 * so pending work is safe work. `attention` is reserved for the states where the app genuinely
 * cannot promise that a change will reach the server.
 */
export type Reassurance =
  | { readonly kind: 'allSent' }
  | { readonly kind: 'savedHere'; readonly pendingOperationCount: number }
  | { readonly kind: 'photosPending' }
  | { readonly kind: 'heldForOwner' }
  | { readonly kind: 'syncing' }
  | { readonly kind: 'unreached' }
  | { readonly kind: 'attention'; readonly problems: readonly SyncProblem[] };

export function reassurance(input: SyncStatusInput): Reassurance {
  const problems = syncProblems(input);
  if (problems.length > 0) return { kind: 'attention', problems };
  if (input.loopState === 'pushing' || input.loopState === 'pulling') {
    return { kind: 'syncing' };
  }
  if (dataStalled(input)) return { kind: 'unreached' };
  if (input.pendingOperationCount > 0) {
    return { kind: 'savedHere', pendingOperationCount: input.pendingOperationCount };
  }
  if (serverUnreached(input)) return { kind: 'unreached' };
  if (dataArriving(input)) return { kind: 'syncing' };
  // Operations are all sent, but media drains on its OWN schedule (FR-1138, 06-media-pipeline §3):
  // the op loop never waits on media and vice versa, so "ops sent, photos still queued" is a
  // legitimate steady state — not a problem, and NOT "all sent". It is its own honest answer,
  // distinct from `savedHere` (which, keyed on the OP count, would render "0 changes not sent yet"
  // here) and from `allSent` (which would claim the photos were sent too). `syncTitleState` draws
  // the same distinction for the header title, so the answer and the title agree (task 147).
  if (input.pendingMediaCount > 0) return { kind: 'photosPending' };
  // Synced, but not seen by the rest of the store: the server holds it until the owner decides.
  if (heldForOwner(input).length > 0) return { kind: 'heldForOwner' };
  return { kind: 'allSent' };
}

/** The label key for each reassurance state. Keys only (07-i18n). */
export const REASSURANCE_KEY = {
  allSent: 'sync.status.upToDate',
  savedHere: 'sync.status.savedHere',
  photosPending: 'sync.status.photosPending',
  heldForOwner: 'sync.status.heldForOwner',
  syncing: 'sync.status.syncing',
  unreached: 'sync.status.unreached',
  // NOT `sync.rejected.banner` (task 144 item 3): the banner already says "N rejected, tap to view",
  // so keying the tier-1 reassurance to it showed the SAME line twice, ~40px apart. This is the
  // data-safety answer ("the rejected changes are still saved here"), distinct from the count/tap prompt.
  attention: 'sync.status.attentionReassurance',
} as const satisfies Record<Reassurance['kind'], string>;

/** The staleness tier the FreshnessCell and the banner both render (03 §8; design-system §3.11). */
export function staleness(input: SyncStatusInput): StalenessLevel {
  // core's `stalenessLevel` takes a `ClockPort`, not a number: `now` is an INPUT to this screen
  // (design-system renders from a snapshot), so it is adapted rather than read. No `?? Date.now()`
  // anywhere on this path — a default here would compute freshness from a clock the caller never
  // supplied, which is the one lie this screen exists to prevent (T-19).
  return stalenessLevel(input.state, { now: () => input.now });
}

/** design-system §8.1's five header chip states. */
export type SyncChipState = 'synced' | 'pending' | 'syncing' | 'offline' | 'attention';

/**
 * The header chip, from the SAME inputs as the screen — so the chip and the screen can never
 * disagree about whether anything is wrong.
 *
 * PRECEDENCE, and why `offline` beats `pending`: a pending count while offline invites the exact
 * question the chip should already have answered ("why isn't it sending?"). `offline` answers it,
 * and answers it NEUTRALLY (§4 rule 6: "offline is a normal operating mode, not an error" — the
 * glyph is a grey cloud-off, never red). The count is one tap away on this screen, where there is
 * room to say "and your work is safe" alongside it.
 */
export function syncChipState(input: SyncStatusInput): SyncChipState {
  if (syncProblems(input).length > 0) return 'attention';
  // A new change still starts a push while offline, which fails at once. Saying "sending" for
  // that moment would claim something that cannot happen, so offline wins over syncing.
  if (input.isOffline) return 'offline';
  if (input.loopState === 'pushing' || input.loopState === 'pulling') return 'syncing';
  // A new device that never got the store's data: that leads, not what it made itself meanwhile.
  if (dataStalled(input)) return 'offline';
  if (input.pendingOperationCount > 0) return 'pending';
  // Nothing waits here, but what other devices did does not arrive either, so not "all synced".
  if (serverUnreached(input)) return 'offline';
  // Nor before the store's data has come in once: its first sync is about to run.
  if (dataArriving(input)) return 'syncing';
  // Photos still to go up, or work the owner has yet to decide: the tick would say all is done.
  if (input.pendingMediaCount > 0 || heldForOwner(input).length > 0) return 'pending';
  return 'synced';
}

/**
 * The header-title state. It is the five chip states PLUS those the chip cannot carry: `photosPending`
 * — operations all sent, photos still on their own drain schedule (FR-1138); see `syncTitleState` —
 * `heldForOwner`, and `unreached`, the chip's `offline` on a device that has a connection.
 */
export type SyncTitleState = SyncChipState | 'photosPending' | 'heldForOwner' | 'unreached';

/**
 * The state the HEADER TITLE names: the chip's verdict, and what it is that waits where the chip's
 * clock alone cannot say so. Photos drain apart from the rest (FR-1138) and the owner decides in their
 * own time, so neither is ever a problem, and neither is "all synced".
 */
export function syncTitleState(input: SyncStatusInput): SyncTitleState {
  const chip = syncChipState(input);
  if (chip === 'offline' && !input.isOffline) return 'unreached';
  if (chip !== 'pending' || input.pendingOperationCount > 0) return chip;
  // Held for the owner, the rest of the store does not see it yet, so not "all synced".
  return input.pendingMediaCount > 0 ? 'photosPending' : 'heldForOwner';
}

/**
 * Photos whose sending failed. None on a device the server refuses: they go up once it is
 * registered again, so that problem is the one thing said.
 */
export function photosFailed(input: SyncStatusInput): number {
  const refused = syncProblems(input).some(
    ({ kind }) => kind === 'deviceUnrecognised' || kind === 'deviceRevoked',
  );
  return refused ? 0 : input.media.filter((row) => row.uploadStatus === 'failed').length;
}

/** Photos still to go up, besides those that failed (06 §4: orphans never count). */
export function photosWaiting(input: SyncStatusInput): number {
  return Math.max(0, input.pendingMediaCount - photosFailed(input));
}

/** Photos that failed are all there is to say, so the page's title names them itself. */
export function photosFailedLead(input: SyncStatusInput): boolean {
  return syncTitleState(input) === 'photosPending' && photosFailed(input) > 0;
}

/** The words of photos that failed: how many, and what to do about it. */
export function photosFailedWords(input: SyncStatusInput, device: SyncDevice): ProblemWords {
  const count = photosFailed(input);
  return {
    title: t('sync.media.failedTitle', { count }),
    body: t(device === 'phone' ? 'sync.media.failedBodyPhone' : 'sync.media.failedBodyComputer'),
  };
}

/**
 * The screen's HEADER TITLE, one key per title state (design-system §8.1/§8.4; task 126, task 147).
 *
 * ── WHY THIS MAP EXISTS (task 126) ──────────────────────────────────────────────────────────────
 * The screen used to hardcode `sync.rejected.title` — "Perubahan Ditolak" / "Rejected Changes" —
 * for EVERY state. A fully-synced device was headed by a report of a problem it did not have, over
 * a body reading "Semua perubahan terkirim". On the one screen whose entire job is telling a shop
 * owner whether their work is safe, that is the failure this whole model exists to prevent
 * (see the header): spending the shop's attention on nothing until nobody reads the header at all.
 *
 * It is keyed on `syncTitleState` — the chip's verdict, plus the `photosPending` distinction the chip
 * cannot draw (task 147). The chip and the title never disagree about whether anything is WRONG (both
 * read `attention` together, `synced` together); the title only adds `photosPending`, which the chip
 * renders as `synced`. `offline` still gets its own title: offline is an input, never a problem (the
 * header's thesis), so it gets its own calm words instead of borrowing `pending`'s.
 *
 * `sync.rejected.title` stays what it always should have been: the header of the rejected SECTION,
 * rendered only when that section renders. `attention` titles the screen `sync.status.titleAttention`
 * instead, so the phrase appears once rather than three times.
 */
export const SYNC_TITLE_KEY = {
  synced: 'sync.status.titleSynced',
  pending: 'sync.status.titlePending',
  photosPending: 'sync.status.titlePhotosPending',
  heldForOwner: 'sync.status.titleHeldForOwner',
  syncing: 'sync.status.titleSyncing',
  offline: 'sync.status.titleOffline',
  unreached: 'sync.status.titleUnreached',
  attention: 'sync.status.titleAttention',
} as const satisfies Record<SyncTitleState, string>;

/**
 * The page's title: the one problem by its own name, a new device's first copy of the data by what
 * it is doing, and "all synced" only of the reader's own work above a colleague's that was refused.
 */
export function syncTitle(input: SyncStatusInput, device: SyncDevice): string {
  const sole = soleProblem(input);
  if (sole !== null) return problemWords(input, sole, device).title;
  if (photosFailedLead(input)) return photosFailedWords(input, device).title;
  const state = syncTitleState(input);
  if (state === 'syncing' && input.firstSync !== null) return t('sync.firstSync.title');
  if (state === 'unreached' && dataStalled(input)) return t('sync.firstSync.stalled');
  if (state === 'synced' && input.colleagueRefusals.length > 0)
    return t('sync.status.titleYoursSynced');
  return t(SYNC_TITLE_KEY[state]);
}

/**
 * §8.4 item 3: manual sync is disabled, WITH an explanation, when the loop cannot run at all.
 * A disabled button with no reason is how a user concludes the app is broken; `reasonCode` is the BARE
 * `core.rejection.*` code the screen renders beside it via `translateRejectionCode` (the same shape the
 * rejected rows use). It used to be `reasonKey` — a full catalog key the screen never read (it hardcoded
 * the code instead), so the value had zero callers and a sound test guarded a decoy (task 144 item 1).
 */
export type ManualSync =
  | { readonly kind: 'ready' }
  | { readonly kind: 'busy' }
  | { readonly kind: 'disabled'; readonly reasonCode: string }
  /** Syncing cannot help until an owner re-enrols the phone, so that is the one action offered. */
  | { readonly kind: 'reenroll' };

export function manualSync(input: SyncStatusInput): ManualSync {
  if (input.state.syncDisabled && input.state.syncDisabledReason === DEVICE_REVOKED_REASON) {
    return { kind: 'disabled', reasonCode: 'DEVICE_REVOKED' };
  }
  if (input.state.syncDisabled && input.state.syncDisabledReason === DEVICE_UNRECOGNISED_REASON) {
    return { kind: 'reenroll' };
  }
  if (input.manualSyncBusy) return { kind: 'busy' };
  // Deliberately ENABLED while offline: pressing it is how a user finds out whether the connection
  // is back, and the loop is what decides. Greying it out because NetInfo says offline would make
  // the app's opinion of the network override the user's — and NetInfo is often wrong on a phone
  // hopping between a flaky shop hotspot and cellular.
  return { kind: 'ready' };
}

/**
 * What the Status data screen leads with, as its one filled action (design guide §2), on the phone
 * and the PC alike:
 *
 * - `reenroll`: the server forgot the device, and registering it again is the only way on.
 * - `markHandled`: refused changes wait to be checked, which only a person can do; the loop keeps
 *   sending by itself, so "Sinkronkan sekarang" steps back. Work held for the owner does not lead:
 *   the owner decides it, not the person holding the device.
 * - `update`: a newer app holds the store's data back, and updating is the only way to get it.
 * - `syncNow`: work is waiting to go up and there is a connection (or sending is blocked, with its
 *   reason beside it).
 * - `none`: nothing waits, sending has stopped for good, or the device is offline and the loop sends by itself once it is back.
 *   "Sinkronkan sekarang" stays as a quiet link, since pressing it is how someone checks the
 *   connection or pulls the newest data, but it does not lead.
 */
export type SyncLead = 'reenroll' | 'markHandled' | 'update' | 'syncNow' | 'none';

export function syncLead(input: SyncStatusInput, canMarkHandled: boolean): SyncLead {
  const manual = manualSync(input);
  if (manual.kind === 'reenroll') return 'reenroll';
  if (canMarkHandled && refusedOps(input).length > 0) return 'markHandled';
  if (manual.kind === 'disabled') return 'syncNow';
  if (syncProblems(input).some(({ kind }) => kind === 'appUpdateNeeded')) return 'update';
  // Sending is stopped for good, so pressing it again moves nothing.
  if (isOfflineButHealthy(input) || input.state.pushHalted) return 'none';
  return input.pendingOperationCount > 0 || input.pendingMediaCount > 0 ? 'syncNow' : 'none';
}

/**
 * The last "Sinkronkan sekarang" failure to show, or null: hidden while a new attempt runs, so the line
 * never says the connection failed beside "Sedang mengirim", and hidden where the page says it already:
 * the title for a connection that fails, the update notice for a newer app.
 */
export function manualSyncErrorShown(input: SyncStatusInput): string | null {
  const sending =
    input.manualSyncBusy || input.loopState === 'pushing' || input.loopState === 'pulling';
  if (sending || input.manualSyncError === APP_UPDATE_REQUIRED_ERROR_CODE) return null;
  const title = syncTitleState(input);
  const saidByTitle = title === 'offline' || title === 'unreached';
  return input.manualSyncError === 'NETWORK' && saidByTitle ? null : input.manualSyncError;
}

/** §8.4 item 4: the rejected section renders only when non-empty. */
export function showsRejectedSection(input: SyncStatusInput): boolean {
  return refusedOps(input).length > 0;
}

/** §8.4 item 5: the media queue renders only when non-empty; `uploaded` rows drop off. */
export function mediaQueue(input: SyncStatusInput): readonly MediaQueueRow[] {
  return input.media.filter((row): row is MediaQueueRow => row.uploadStatus !== 'uploaded');
}

// NOTE: there is deliberately NO `rejectionKey()` helper here. `@bolusi/i18n`'s
// `translateRejectionCode(code)` already owns the `core.rejection.<CODE>` derivation AND the
// unknown-code fallback + warn-once (07-i18n §4.2/§4.3), so the screen calls that. A local helper
// that rebuilt the same key would be a second answer to one question (CLAUDE.md §2.8) — and the
// copy without the fallback would render a raw missing key to a cashier the first time 05 §8 gained
// a code. `rejection-keys.test.ts` proves every code in the closed set resolves in BOTH catalogs.

/**
 * The setup box's two lines on a new device: where its first sync stands, and what happens if the
 * connection drops. Only the step that installs, and the explanation, name the device.
 */
export function firstSyncLines(
  progress: FirstSyncProgress,
  device: SyncDevice,
): { readonly progress: string; readonly explain: string } {
  const phone = device === 'phone';
  return {
    progress:
      progress.stage === 'history'
        ? t('sync.firstSync.progress', {
            date: formatDate(progress.reachedAt),
            percent: firstSyncPercent(progress),
          })
        : progress.stage === 'preparing'
          ? t('sync.firstSync.preparing')
          : t(phone ? 'sync.firstSync.installing' : 'sync.pc.firstSyncInstalling'),
    // Nothing downloads while the server is still assembling the copy; while it downloads, the
    // step already says where to, so only what a cut connection does is left to say.
    explain: t(
      progress.stage === 'preparing'
        ? 'sync.firstSync.explainPreparing'
        : progress.stage === 'installing'
          ? 'sync.firstSync.explainInstalling'
          : phone
            ? 'sync.firstSync.explain'
            : 'sync.pc.firstSyncExplain',
    ),
  };
}

/**
 * "Terakhir terhubung …", or nothing for a device that has never synced: it has no last contact to
 * report. While a newer app holds the pull, pushes still reach the server, so "last connected" would
 * read as offline: the line says what actually stopped.
 */
export function lastContactLine(input: SyncStatusInput): string | null {
  const updateNeeded = syncProblems(input).some((problem) => problem.kind === 'appUpdateNeeded');
  if (input.state.lastSuccessfulSyncAt === null && !updateNeeded) return null;
  const relative = relativeLabel(input);
  if (updateNeeded) return t('sync.updateNeeded.lastArrived', { relative });
  // A device that does not get through says already, above this line, that its data may be old.
  const old = staleness(input) !== 'fresh' && syncTitleState(input) !== 'unreached';
  return t(old ? 'sync.status.lastSyncedOld' : 'sync.status.lastSynced', { relative });
}

/** `{relative}` arrives PRE-FORMATTED (07-i18n): the formatter is i18n's, never Intl here. */
export function relativeLabel(input: SyncStatusInput): string {
  if (input.state.lastSuccessfulSyncAt === null) return t('core.status.empty');
  return formatRelative(input.now - input.state.lastSuccessfulSyncAt);
}

/**
 * Tier 1's sentence — the answer to "is my work safe?".
 *
 * The key per `Reassurance` kind is read from `REASSURANCE_KEY` (model.ts), the ONE view→key mapping
 * (§2.8); this function supplies only the per-arm params. That makes `model.test.ts`'s
 * `REASSURANCE_KEY` assertions load-bearing rather than a decoy (task 65) — break a slot and both
 * this line AND those tests change. `offline-but-healthy` is handled BEFORE the map because it is not
 * a `Reassurance` kind at all: offline is an input, never a problem (model.ts's thesis), so it has
 * its own one-sentence copy.
 */
export function reassuranceMessage(input: SyncStatusInput, device: SyncDevice): string {
  if (isOfflineButHealthy(input)) {
    return t(device === 'phone' ? 'sync.status.offline' : 'sync.pc.offline');
  }

  const answer = reassurance(input);
  switch (answer.kind) {
    case 'allSent':
      return t(REASSURANCE_KEY[answer.kind]);
    case 'savedHere':
      // The count is said once, by the "Perubahan" fact below the line.
      return t(device === 'phone' ? REASSURANCE_KEY[answer.kind] : 'sync.pc.savedHere');
    case 'photosPending':
      // Ops sent, photos still draining (FR-1138) — honest and calm, never "all sent".
      return photosFailedLead(input)
        ? photosFailedWords(input, device).body
        : t(REASSURANCE_KEY[answer.kind]);
    case 'heldForOwner':
      return t(REASSURANCE_KEY[answer.kind]);
    case 'syncing':
      return t(REASSURANCE_KEY[answer.kind]);
    case 'unreached':
      return t(dataStalled(input) ? 'sync.firstSync.stalledHint' : REASSURANCE_KEY[answer.kind]);
    case 'attention': {
      // One problem is the page's answer; several are listed under it.
      const sole = soleProblem(input);
      return sole === null
        ? t(REASSURANCE_KEY[answer.kind])
        : problemWords(input, sole, device).body;
    }
  }
}

/**
 * The person's refusals that will never count: what to redo or let go. Work the server holds for the
 * owner is apart (`heldForOwner`): the owner may still take it in, so it is not called refused.
 */
export function refusedOps(input: Pick<SyncStatusInput, 'rejected'>): readonly RejectedOpRow[] {
  return input.rejected.filter((row) => row.rejectionReason !== HELD_FOR_OWNER_REASON);
}

/** The person's changes the server holds for the owner (their role or rights changed meanwhile). */
export function heldForOwner(input: Pick<SyncStatusInput, 'rejected'>): readonly RejectedOpRow[] {
  return input.rejected.filter((row) => row.rejectionReason === HELD_FOR_OWNER_REASON);
}

/** Every refused op the rows on screen stand for, to mark checked together: never one not yet seen. */
export function refusedOpIds(shown: readonly RejectedOpRow[]): readonly string[] {
  return shown.flatMap((row) => [row.opId, ...(row.with ?? [])]);
}

/** "Rina: 4 ditolak", for whoever else is signed in on the device. */
export function colleagueRefusalLine({ name, count }: ColleagueRefusals): string {
  return t('sync.colleague.refused', { name: name ?? t('sync.colleague.unknown'), count });
}

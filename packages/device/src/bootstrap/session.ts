/**
 * The MINIMAL live session construction (task 119) — what turns a PIN keypress into an open session,
 * which is what the notes runtime needs to exist at all.
 *
 * ── WHY THIS FILE HAD TO BE WRITTEN FOR A NOTES TASK ────────────────────────────────────────────
 * Task 119's job is to make the notes screens reachable in the running app. They are gated behind
 * `resolveZone`'s shell arm, which needs a non-null session — and `Root` hardcoded `session: null`,
 * `users: null` and `onSubmitPin: () => undefined`. So the notes runtime could be composed perfectly
 * and still never mount: there was no way for a real device to be in a post-session state. Wiring the
 * runtime without wiring this would have re-created the exact inert-mechanism bug the task exists to
 * close, one layer up.
 *
 * ── IT COMPOSES TASK 14, IT DOES NOT RE-IMPLEMENT IT (§2.8) ─────────────────────────────────────
 * Every auth DECISION here belongs to core and is tested there: `verifyPin` owns the gate ordering,
 * the KDF, the lockout counter and SEC-AUTH-02/05; `SessionManager` owns the session lifecycle and
 * SEC-AUTH-07/08; `listSwitcherUsers` owns §5.1's active-only filter. This file contains no `if`
 * that decides whether a PIN is correct and no arithmetic on an attempt counter. What it contributes
 * is the wiring those pieces were built for and had never been given: a runtime to emit through, a
 * device identity to scope to, and one place holding "who is signed in".
 *
 * ── THE IDLE LOCK IS COMPOSED HERE SINCE TASK 133 (api/02-auth §6.4; SEC-AUTH-08) ───────────────
 * This file used to say the idle-lock TICK was "deliberately not here", and that honesty is exactly
 * what let it sit: `ShellSession` shipped with no caller, `SessionManager` was constructed WITHOUT
 * `idleLockSeconds` (so the tenant's configured value never reached the device), and `Root` passed
 * `locked={false}` as a literal. Eight green tests covered a mechanism nothing ran.
 *
 * Now: the manager is constructed with the tenant's persisted `idleLockSeconds`, a `ShellSession` is
 * composed over it, and the controller exposes the three things the composition root needs — a
 * `tick()` for the platform ticker to drive, `locked` on the snapshot for the gate to read, and
 * `recordActivity()` for the shell's touch handler. `Root` supplies the timer and the app-state
 * signal; nothing here decides WHEN the check runs and nothing here decides WHETHER to lock — that
 * stays 14's `checkIdle()` (§2.8: one implementation, and it is core's).
 *
 * ── WHAT IS STILL DELIBERATELY NOT HERE ─────────────────────────────────────────────────────────
 * The DRAFT PRODUCER. `updateWorkspace` is live and its retention round-trips through 14's
 * per-user map. **Task 155 wired the producer:** `NoteEditor` now write-throughs its in-flight
 * title/body/mediaRef into the workspace on every keystroke (a draft seam on `NoteEditor`, a prop on
 * `App`), so an idle lock PRESERVES a half-typed note and the SAME user's unlock restores it — the
 * §6.4 requirement (a lock that loses work is a lock that gets disabled). The per-user map key +
 * `App`'s `retained.ownerUserId === sessionUserId` owner check keep a different user from inheriting
 * the draft. (This comment used to say "no SCREEN writes into it yet"; task 155 made that false, and
 * a header that under-describes a live producer is the exact "comment was the guard" hazard.)
 *
 * NODE-SAFE: core + types only. Ports arrive injected.
 */
import {
  AUTH_PERMISSION,
  PLATFORM_PERMISSION,
  readPersonalUserId,
  changePin as changePinFlow,
  deleteMeta,
  firstPinUserOnThisDevice,
  listSignInUsers,
  replaceForgottenPin as replaceForgottenPinFlow,
  setFirstPin as setFirstPinFlow,
  clearPinLockoutFlow as clearLockoutFlow,
  createLockedOutEmitter,
  derivePinAuthState,
  drainPendingVerifiers,
  resetPin as resetPinFlow,
  DomainError,
  errorCodeOrUnexpected,
  listSwitcherUsers,
  mayManageOwnerPin,
  resolveDisplayRoleKeys,
  readIdleLockSeconds,
  readPinAttempt,
  readBusinessStores,
  readStaffDirectory,
  readPeopleNames,
  readPinHolders,
  readOtherStores,
  reachesEveryStoreOf,
  readVerifier,
  SessionManager,
  createWorkStore,
  deleteWorkExcept,
  verifyPin,
  type ActiveSession,
  type ClockPort,
  type CryptoPort,
  type IdSource,
  type PinAttemptRow,
  type PinAuthState,
  type PinFlowDeps,
  type PinVerifierUploadPort,
  type BusinessStores,
  type StaffAdminPort,
  type StaffDirectory,
} from '@bolusi/core';
import { deleteChatCacheExcept } from './chat-cache.js';
import type { ClientDatabase } from '@bolusi/db-client';
import { sql, type Kysely } from 'kysely';

import { consoleDiagnostics } from '../ports/diagnostics.js';
import type { PinTargetUser } from '../models/pin/pin-target.js';
import type { SwitcherUser } from '../models/switcher/model.js';
import { ShellSession, type LockReason } from '../session/shell-session.js';
import { parseUserWorkspace, type UserWorkspace } from '../state/user-workspaces.js';

import type { Bootstrapped } from './bootstrap.js';
import { BUNDLE_ETAG_META_KEY } from './bundle.js';
import { readDeviceIdentity } from './notes.js';
import type { AppRuntime } from './runtime.js';
import type { DecisionOpening } from './person-access.js';

/** What a PIN submission produced. Every arm is a state the shell already knows how to render. */
export type PinOutcome =
  /** Verified — a session is open and `current` now holds it. */
  | { readonly kind: 'opened'; readonly session: ActiveSession }
  /** Wrong PIN. `state` is 14's own `PinAuthState`, rendered as-is (task 24 renders, never re-derives). */
  | { readonly kind: 'wrong'; readonly state: PinAuthState; readonly lockedOut: boolean }
  /** api/02-auth §6.6: this user has no verifier yet; the shell sends them to make one first. */
  | { readonly kind: 'needs_first_pin' }
  /** The attempt was refused BEFORE the KDF ran (SEC-AUTH-02): `PIN_LOCKED` / `PIN_RATE_LIMITED`. */
  | { readonly kind: 'gated'; readonly code: string };

/** What the shell reads. Plain data, so the gate (navigation/zone.ts) stays pure. */
export interface AppSessionSnapshot {
  readonly session: ActiveSession | null;
  readonly users: readonly SwitcherUser[] | null;
  readonly usersError: string | null;
  /** Everyone's name by id, from the directory: also the colleagues a personal device never signs in. */
  readonly names: Readonly<Record<string, string>>;
  /**
   * A lock ended the session (api/02-auth §6.4) — `resolveZone`'s `locked` input, which is what turns
   * the switcher into the LOCK screen (no header back, §8.2) rather than a voluntary switch.
   *
   * Derived from `ShellSession`, never a literal: a hardcoded `false` makes an idle lock look like a
   * sign-out, and the lock screen would offer a back button into the previous user's session.
   */
  readonly locked: boolean;
  /** Why (§6.2's `session_ended` reasons). Null when nothing is locked. */
  readonly lockReason: LockReason | null;
  /** Their name when the lock is because they may no longer sign in here; null otherwise. */
  readonly removedName: string | null;
  /** The ACTIVE user's retained work (SEC-AUTH-08), or null at the switcher/lock. */
  readonly workspace: UserWorkspace | null;
  /** Drafts that belong to the device (an intake anyone here may carry on), or null when locked. */
  readonly deviceDrafts: Readonly<Record<string, unknown>> | null;
  /**
   * Does the ACTIVE user hold `auth.pin_unlock` (02-permissions §5.4.6)? Gates the Settings "Unlock a
   * PIN" entry (task 186b). Recomputed from the enforcement point each snapshot, so a user switch (which
   * emits) re-derives it — never a stale literal. False when nobody is signed in. This is a UX gate;
   * core's `clearPinLockoutFlow` still enforces the permission, so a wrongly-shown entry fails closed.
   */
  readonly canUnlock: boolean;
  /**
   * Does the ACTIVE user hold `auth.user_reset_pin` (02-permissions §5.4.6)? Gates the Settings "Reset a
   * PIN" entry (task 186b-2). Same reactive derivation as {@link canUnlock}; false with no session. A UX
   * gate — core's `resetPin` enforces the permission (and the §6.6 privileged-target rule), so a
   * wrongly-shown entry fails closed.
   */
  readonly canReset: boolean;
  /**
   * Does the ACTIVE user hold `auth.user_create` here (owner decision 2026-10-27)? Gates the Settings
   * "Karyawan" entry. A UX gate like the two above: the server decides every staff change.
   */
  readonly canManageStaff: boolean;
  /**
   * Does the ACTIVE user hold `auth.limit_manage` here? Gates "Batas wewenang", a UX gate like the
   * others: the server decides every change.
   */
  readonly canSetLimits: boolean;
  /**
   * Does the ACTIVE user hold `platform.conflict_acknowledge` here? Gates the Settings row for the
   * notifications about data that needs an owner's decision: nobody else can act on one.
   */
  readonly canDecideConflicts: boolean;
  /**
   * Does the ACTIVE user hold `platform.ai_ask` here? Gates "Tanya AI", a UX gate: the server
   * counts only the stores where they hold it and may read what is counted.
   */
  readonly canAskAi: boolean;
  /**
   * May the ACTIVE user open Beranda here (`opensBeranda`)? Gates its cards and reports, which stay when
   * Tanya AI is off; the server counts only what they may read.
   */
  readonly canSeeOverview: boolean;
  /**
   * Does the ACTIVE user hold `auth.device_enroll` here? Gates renaming this device in Settings, a UX
   * gate like the others: the server decides.
   */
  readonly canRenameDevice: boolean;
  /**
   * Does the ACTIVE user hold `auth.device_revoke` here? Gates Settings › Perangkat, where a lost
   * device is blocked and erased: the server decides each block.
   */
  readonly canBlockDevices: boolean;
  /**
   * Is the ACTIVE user a tenant admin (tenant-wide `auth.role_manage`, the main owner)? Only they are
   * offered owner roles and other owners to manage; the server enforces the same rule.
   */
  readonly tenantAdmin: boolean;
  /**
   * Does the ACTIVE user make owner's or manager's decisions here (any `decision` permission)? Gates
   * "PIN persetujuan" in Settings: the server takes their decisions from a shared device only with it.
   */
  readonly makesDecisions: boolean;
  /** Is this device someone's own phone (null until read)? There it proves its person by itself. */
  readonly personalDevice: boolean | null;
}

export interface AppSessionController {
  snapshot(): AppSessionSnapshot;
  subscribe(listener: () => void): () => void;
  /** Load the switcher roster (api/02-auth §5.1) + each user's attempt row. Safe to call repeatedly. */
  refresh(): Promise<void>;
  /** The cached attempt row — SYNCHRONOUS because `App`'s `pinRow` prop is. Refreshed by `refresh`
   *  and after every attempt, so the pad's lockout view reflects the row the last attempt wrote. */
  pinRow(userId: string): PinAttemptRow | null;
  submitPin(userId: string, pin: string): Promise<PinOutcome>;
  /**
   * The owner who enrolled this device makes their own first PIN (api/02-auth §6.6), before any
   * session exists: the roster marks them `canMakeOwnPin`. Core refuses it for anyone else and for a
   * user who already has a PIN. Re-reads the roster so the mark clears; the caller then signs them in
   * with `submitPin`.
   */
  setFirstPin(userId: string, pin: string): Promise<void>;
  /**
   * A main owner makes a new PIN on their own phone or browser without the old one, proven by their
   * account password (core `replaceForgottenPin`). Online only; REJECTS with a `StaffAdminError`.
   */
  replaceForgottenPin(
    port: Pick<StaffAdminPort, 'forgottenPin'>,
    input: { readonly userId: string; readonly password: string; readonly newPin: string },
  ): Promise<void>;
  /**
   * Change the SIGNED-IN user's own PIN (api/02-auth §6.6). Runs core's `changePin` flow: it verifies
   * the CURRENT PIN locally (gated by the lockout machine), computes + applies the new verifier at the
   * op's `asOf`, emits `auth.pin_changed`, and queues the verifier for POST on next online contact.
   * REJECTS with the flow's DomainError (`NOT_AUTHENTICATED` wrong current, `PIN_LOCKED`,
   * `PIN_RATE_LIMITED`) so the screen maps it; resolves on success.
   */
  changePin(currentPin: string, newPin: string): Promise<void>;
  /**
   * Clear another user's PIN lockout (api/02-auth §6.5.1; 02-permissions §5.4.6) — the owner "Unlock a
   * PIN" action (task 186b). Runs core's `clearPinLockoutFlow` as the SIGNED-IN owner over the target:
   * it checks `auth.pin_unlock`, requires the target actually locked (`INVALID_TRANSITION` otherwise),
   * resets the attempt counter, and emits `auth.pin_lockout_cleared`. No verifier is computed — the
   * owner never learns the PIN — so nothing is queued and no POST drains (contrast `changePin`). REJECTS
   * with the flow's DomainError so `ClearLockoutScreen` maps it (`INVALID_TRANSITION → notLocked`);
   * resolves on success.
   */
  clearLockout(targetUserId: string): Promise<void>;
  /**
   * Reset another user's PIN to `newPin` (api/02-auth §6.6; 02-permissions §5.4.6) — the owner "Reset a
   * PIN" action (task 186b-2). Runs core's `resetPin` as the SIGNED-IN owner: it checks
   * `auth.user_reset_pin` (and the §6.6 privileged-target rule — only a main owner may reset a main
   * owner), computes a new verifier for the target at the op's `asOf`, clears the target's lockout, and
   * ENQUEUES the verifier for POST on next online contact. Unlike `changePin` the acting user ≠ the
   * target, so the queued verifier carries the OWNER as its `actorUserId` and the drain sends the owner
   * in `X-Acting-User` (the server checks THAT user for the reset permission). REJECTS with the flow's
   * DomainError so `ResetPinScreen` maps it (`PERMISSION_DENIED`/`restriction_violated` → the §6.6
   * privileged-target refusal); resolves on success.
   */
  resetPin(targetUserId: string, newPin: string): Promise<void>;
  /**
   * The device directory as owner-actionable targets (`PinTargetUser[]`) — each user plus a
   * caller-derived `lockedOut` flag from task 14's `derivePinAuthState` over their `pin_attempt_state`
   * row ON THIS DEVICE. The owner unlock screen picks from this; the flag is derived HERE (once) so the
   * screen never re-runs the lockout machine (a second copy could disagree with the one that gates
   * entry). Reads fresh, so it reflects a lockout that landed after the last `refresh`.
   */
  listPinTargets(): Promise<readonly PinTargetUser[]>;
  /**
   * POST every queued PIN verifier to the server (api/02-auth §5.4; task 186a-2). Called on next
   * online contact (Root wires it to the sync client's `onBundleChecked`, which fires on every online bundle answer):
   * a change applied LOCALLY at once (`changePin`) reaches the server here, and from there every other
   * device via bundle refresh (§5.2). Idempotent — a stale POST is a no-op (§5.3); a network fault
   * keeps the item queued for the next contact. Never throws: the drain swallows per-item transport
   * errors (they re-queue), so a bundle refresh is never blocked by an unreachable verifier POST.
   */
  drainVerifiers(port: PinVerifierUploadPort): Promise<void>;
  /** The staff list and pickable roles from this device's directory mirrors (core `staff.ts`). */
  listStaff(): Promise<StaffDirectory>;
  /** Every store of the business, for the main owner's "Toko & Gudang". */
  listStores(): Promise<BusinessStores>;
  /** The business's lock time in seconds, as the last bundle said (not a browser's own). */
  idleLockSetting(): Promise<number>;
  /**
   * Who a staff change is made as and for which store: the signed-in user and this device's store.
   * Null with no session, so a change can never be sent anonymously.
   */
  staffContext(): { readonly actingUserId: string; readonly storeId: string } | null;
  /**
   * ONE idle check (api/02-auth §6.4). Driven by the platform ticker (`session/idle-ticker.ts`),
   * which owns the cadence; the DECISION is 14's `checkIdle()` and is not re-derived anywhere above
   * it. Resolves true iff this call locked the session.
   */
  tick(): Promise<boolean>;
  /** Lock now (api/02-auth §6.4 `manual_lock`): the counter PC's "Kunci" before walking away. */
  lockNow(): Promise<void>;
  /** Any user interaction resets the idle deadline (§6.4). Called from the shell's touch handler. */
  recordActivity(): void;
  /**
   * Retain the signed-in user's in-progress work (SEC-AUTH-08). Write-through on every edit, keyed
   * by the ACTIVE user — a write for anyone else is ignored, so a stale screen cannot overwrite the
   * person who is actually signed in.
   */
  updateWorkspace(next: UserWorkspace): void;
  /** Keep a draft that belongs to the device (null drops it); ignored while nobody is signed in. */
  updateDeviceDraft(moduleId: string, draft: unknown): void;
  /**
   * Re-read the tenant's `idleLockSeconds` after a bundle refresh (§6.4) and hand it to
   * `SessionManager`. Wired to the sync client's `onBundleRefreshed` — without it a tenant tightening
   * the timeout would reach the device's database and never reach its session.
   */
  refreshSettings(): Promise<void>;
  /**
   * Open a decision session for the signed-in person with their approval PIN, which only the
   * server checks (person-access.ts `openDecision`). Without one signed in, `failed`.
   */
  openDecision(approvalPin: string): Promise<DecisionOpening>;
}

export interface AppSessionDeps {
  readonly app: Bootstrapped;
  /** THE app runtime — shared with enrollment, so session ops and note writes share one op store. */
  readonly runtime: AppRuntime;
  readonly crypto: CryptoPort;
  readonly clock: ClockPort;
  readonly idSource: IdSource;
  /**
   * A lock time of the device's own, in place of the tenant's: a browser that is one person's own
   * (the web app) locks after its own time, where the tenant's setting is for shared counters.
   */
  readonly idleLockSeconds?: number;
}

/**
 * Compose the session controller over a booted, ENROLLED app. Returns `null` for a device with no
 * persisted identity — there is nobody to sign in as, and a controller scoped to a placeholder
 * identity would emit session ops into a tenant that does not exist.
 */
export async function createAppSession(deps: AppSessionDeps): Promise<AppSessionController | null> {
  const device = await readDeviceIdentity(deps.app);
  if (device === null) return null;

  const db = deps.app.db.db;
  const lockSeconds = async (): Promise<number> =>
    deps.idleLockSeconds ?? (await readIdleLockSeconds(db));
  const reportWorkStoreError = (error: unknown): void =>
    consoleDiagnostics.warn('saved work store failed', {
      error: error instanceof Error ? error.message : String(error),
    });
  // The command runtime session ops are emitted through — the SAME composition the genesis and every
  // note write use, so a session op joins the one hash chain rather than a second one.
  const commands = deps.runtime.runtimeFor(device);
  const manager = new SessionManager<UserWorkspace>({
    runtime: commands,
    idSource: deps.idSource,
    clock: deps.clock,
    // 02-permissions §6 (b): the active user changed ⇒ drop the effective-set memo. This is the SAME
    // evaluator the query runtime enforces reads against, so a switch cannot leave the incoming user
    // reading through the outgoing user's cached grants.
    memo: deps.runtime.evaluator,
    // THE TENANT'S §6.4 SETTING, from the bundle `applyBundle` persisted (enroll + every refresh),
    // unless the device has a lock time of its own.
    // Omitting it silently pins every device to the 300 s default, so a shop that tightened the lock
    // to 60 s would get 300 s and never know.
    idleLockSeconds: await lockSeconds(),
    // Each user's drafts also go to disk (sealed), so a half-entered servisan survives Android
    // recreating the activity or killing the app; only that user's next PIN unlock reads it back.
    workStore: createWorkStore(
      db,
      parseUserWorkspace,
      () => deps.clock.now(),
      (fn) => deps.app.db.transaction(() => fn()),
    ),
    onWorkStoreError: reportWorkStoreError,
  });
  const lockedOut = createLockedOutEmitter(commands);
  let users: readonly SwitcherUser[] | null = null;
  let names: Readonly<Record<string, string>> = {};
  let usersError: string | null = null;
  const rows = new Map<string, PinAttemptRow | null>();
  const listeners = new Set<() => void>();
  const emit = (): void => {
    for (const listener of listeners) listener();
  };

  /**
   * SEC-AUTH-08's UI half, over the REAL manager. `assertSessionManagerSatisfiesPort` (session/port.ts)
   * is the compile-time witness that `SessionManager` still satisfies the narrow port this takes, so
   * the fake in `shell-session.test.ts` cannot drift away from the class composed here.
   */
  const shell = new ShellSession({ session: manager, clock: deps.clock });
  // A lock happens inside the shell, on a timer — not inside any method below. Without this bridge
  // the tick would end the session and the mounted tree would never re-render, which is a lock that
  // is real in memory and invisible on screen.
  shell.subscribe(emit);

  // The signed-in person's reads beyond the device (person-access.ts) last exactly as long as their
  // session here: a lock, a switch or a sign-out ends them. If the server ends them first (expired,
  // or the person left the store), the session locks, and their PIN opens it all again.
  const person = deps.app.person;
  shell.subscribe(() => {
    const active = shell.snapshot().locked ? null : (manager.current?.userId ?? null);
    if (person.userId() !== null && person.userId() !== active) void person.end();
  });
  person.subscribe(() => {
    if (person.status() === 'ended' && person.userId() === manager.current?.userId) {
      void person.end().then(() => shell.lockNow('session_ended'));
    }
  });
  person.onVisitPeople(async () => {
    names = await readPeopleNames(db);
    emit();
  });
  const beginPerson = async (userId: string, pin: string): Promise<void> => {
    const holds = (permissionId: string) =>
      commands.enforcementPoint.hasPermission({ ...device, userId }, permissionId);
    await person.begin({ userId, pin, mayRead: holds });
    // A lock or switch while the last person's store was closing found nobody to end.
    if (
      person.userId() === userId &&
      (shell.snapshot().locked || manager.current?.userId !== userId)
    ) {
      await person.end();
    }
  };

  const loadRow = async (userId: string): Promise<void> => {
    rows.set(userId, await readPinAttempt(db, userId, device.deviceId));
  };

  /**
   * Does the ACTIVE user hold `permissionId`? Built from the SAME enforcement point every command goes
   * through (`commands.enforcementPoint`) over the same identity shape `readSessionIdentity` uses
   * (`{ ...device, userId }`, notes.ts) — so a Settings gate reads the exact grants that will decide the
   * flow, not a second copy that could drift. Synchronous (the evaluator is memoized), false with no
   * session. These only show/hide an entry; core re-checks in the flow, so a wrongly-shown entry fails
   * closed. One helper for both owner gates (unlock / reset) — CLAUDE.md §2.8.
   */
  const { permissions, operations } = deps.app.registry;
  const decisionPermissions = [
    ...permissions
      .all()
      .filter((entry) => entry.decision === true)
      .map((entry) => entry.id),
    ...operations
      .types()
      .filter((type) => operations.decisionFor(type))
      .flatMap((type) => operations.permissionFor(type) ?? []),
  ];
  // Whose own phone this is (null: shared). Read at start and with each refresh of the roster: a
  // phone enrolled as someone's own learns it only once enrolment has finished.
  let personalUserId: string | null | undefined;
  void readPersonalUserId(db)
    .then((userId) => {
      personalUserId = userId;
      emit();
    })
    .catch(() => undefined);

  const actingUserHolds = (permissionId: string): boolean => {
    const active = manager.current;
    if (active === null) return false;
    return commands.enforcementPoint.hasPermission(
      { ...device, userId: active.userId },
      permissionId,
    );
  };

  /**
   * The shared shape of the three offline PIN-command wrappers (changePin / clearLockout / resetPin) —
   * CLAUDE.md §2.8. Each: refuse when no session is open (a defensive guard — every screen is behind the
   * shell zone), run the core flow over the ONE `PinFlowDeps` this session composes, then — REGARDLESS of
   * outcome — re-read the affected user's cached attempt row so the login pad reflects it. The `finally`
   * NEVER swallows the flow's DomainError (it propagates to the screen's mapper); the row re-read is
   * `.catch`-swallowed so a read failing AFTER a successful command cannot surface that success as an
   * error. `run` returns the flow's own result (a `PendingVerifier`/`CommandOutcome`), discarded here.
   */
  const pinFlowDeps: PinFlowDeps<ClientDatabase> = {
    runtime: commands,
    db,
    crypto: deps.crypto,
    clock: deps.clock,
    idSource: deps.idSource,
    deviceId: device.deviceId,
    emitter: lockedOut,
  };
  const runPinFlow = async (
    method: string,
    affectedUserId: (session: ActiveSession) => string,
    run: (deps: PinFlowDeps<ClientDatabase>, session: ActiveSession) => Promise<unknown>,
  ): Promise<void> => {
    const session = manager.current;
    if (session === null) {
      throw new Error(`${method} requires an open session (SessionManager.current is null)`);
    }
    try {
      await run(pinFlowDeps, session);
    } finally {
      await loadRow(affectedUserId(session)).catch(() => undefined);
      emit();
    }
  };

  const controller: AppSessionController = {
    snapshot: () => {
      const shellState = shell.snapshot();
      return {
        session: manager.current,
        users,
        usersError,
        names,
        locked: shellState.locked,
        lockReason: shellState.lockReason,
        removedName:
          shellState.removedUserId === null ? null : (names[shellState.removedUserId] ?? null),
        workspace: shellState.workspace,
        deviceDrafts: shellState.deviceDrafts,
        canUnlock: actingUserHolds(AUTH_PERMISSION.pinUnlock),
        canReset: actingUserHolds(AUTH_PERMISSION.userResetPin),
        canManageStaff: actingUserHolds(AUTH_PERMISSION.userCreate),
        canSetLimits: actingUserHolds(AUTH_PERMISSION.limitManage),
        canDecideConflicts: actingUserHolds(PLATFORM_PERMISSION.conflictAcknowledge),
        canAskAi: actingUserHolds(PLATFORM_PERMISSION.aiAsk),
        canSeeOverview:
          actingUserHolds(PLATFORM_PERMISSION.viewOverview) ||
          actingUserHolds(PLATFORM_PERMISSION.readBooks),
        canRenameDevice: actingUserHolds(AUTH_PERMISSION.deviceEnroll),
        canBlockDevices: actingUserHolds(AUTH_PERMISSION.deviceRevoke),
        tenantAdmin: actingUserHolds(AUTH_PERMISSION.roleManage),
        makesDecisions: decisionPermissions.some(actingUserHolds),
        personalDevice: personalUserId === undefined ? null : personalUserId !== null,
      };
    },

    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },

    tick: () => shell.tick(),
    lockNow: () => shell.lockNow(),

    recordActivity: () => shell.recordActivity(),

    updateWorkspace: (next) => shell.updateWorkspace(next),
    updateDeviceDraft: (moduleId, draft) => shell.updateDeviceDraft(moduleId, draft),

    async refreshSettings(): Promise<void> {
      manager.setIdleLockSeconds(await lockSeconds());
    },

    async refresh(): Promise<void> {
      try {
        const [directory, firstPinUserId, everyone] = await Promise.all([
          listSignInUsers(db),
          firstPinUserOnThisDevice(db),
          readPeopleNames(db),
        ]);
        names = everyone;
        // Deactivated, or moved to another store, on another device: their session ends here too,
        // before their work is dropped below, so nothing of it is written again after. The screen
        // locks even when recording it fails.
        await shell.keepSignIns(directory.map((user) => user.id)).catch(reportWorkStoreError);
        // Someone who left the roster can never unlock again: drop their saved drafts. Best
        // effort, so a failed delete never costs the switcher its list.
        await deleteWorkExcept(
          db,
          directory.map((user) => user.id),
        ).catch(reportWorkStoreError);
        // Their kept chats go the same way (chat-cache.ts).
        await deleteChatCacheExcept(
          db,
          directory.map((user) => user.id),
          (fn) => deps.app.db.transaction(() => fn()),
        ).catch(reportWorkStoreError);
        users = await Promise.all(
          directory.map(async (user) => {
            const [verifier, lastActiveAt, roleKeys] = await Promise.all([
              readVerifier(db, user.id),
              lastActiveOnThisDevice(db, user.id, device.deviceId),
              resolveDisplayRoleKeys(db, user.id),
            ]);
            const ownFirstPin = user.id === firstPinUserId;
            return {
              id: user.id,
              name: user.name,
              photoMediaId: user.photoMediaId,
              lastActiveAt,
              // §6.6: a bundle row with no verifier is a user who has never set a PIN here.
              needsFirstPin: verifier === null,
              canMakeOwnPin: verifier === null && ownFirstPin,
              // design-system §8.2: the top-privilege role name(s); empty ⇒ no role line.
              roleKeys,
            } satisfies SwitcherUser;
          }),
        );
        usersError = null;
        personalUserId = await readPersonalUserId(db);
        await Promise.all(directory.map((user) => loadRow(user.id)));
      } catch (error: unknown) {
        // The switcher's `error` state (design-system §5). A closed CODE, never a raw server string.
        users = null;
        usersError = errorCodeOrUnexpected(error);
      }
      emit();
    },

    pinRow: (userId) => rows.get(userId) ?? null,

    async submitPin(userId, pin): Promise<PinOutcome> {
      let outcome: PinOutcome;
      try {
        const result = await verifyPin(
          {
            db,
            crypto: deps.crypto,
            clock: deps.clock,
            deviceId: device.deviceId,
            emitter: lockedOut,
          },
          { userId, pin },
        );
        if (result.ok) {
          // AUTHENTICATED. Only now does a session exist — and only now can a notes runtime be
          // scoped to this user.
          //
          // Through the SHELL, not straight to `manager.switchTo`: `unlock` runs the same
          // `switchTo` (emitting `session_ended`/`user_switched`, api/02-auth §6.3, and invalidating
          // the permission memo) and then restores THIS user's retained workspace through
          // `restoreWorkspace`'s owner check, clears the lock flag, and resets the idle deadline.
          // Calling `switchTo` directly — which is what this did before task 133 — left the shell
          // locked forever and silently dropped the work SEC-AUTH-08 exists to preserve.
          await shell.unlock(userId);
          const session = manager.current;
          // `switchTo` always sets `current`; asserted rather than assumed so a future refactor
          // cannot turn a failed unlock into an `opened` outcome the gate would act on.
          if (session === null) {
            throw new Error('unlock did not open a session (SessionManager.current stayed null)');
          }
          outcome = { kind: 'opened', session };
          await beginPerson(userId, pin);
        } else {
          outcome = { kind: 'wrong', state: result.state, lockedOut: result.lockedOut };
        }
      } catch (error: unknown) {
        if (error instanceof DomainError && error.code === 'ENTITY_NOT_FOUND') {
          outcome = { kind: 'needs_first_pin' };
        } else if (error instanceof DomainError) {
          // `PIN_LOCKED` / `PIN_RATE_LIMITED` — refused before the KDF ran (SEC-AUTH-02).
          outcome = { kind: 'gated', code: error.code };
        } else {
          throw error;
        }
      }
      // Re-read the row REGARDLESS of the arm: a failed attempt is what moves the counter, and the
      // pad renders its lockout view from this row. Reading it only on success would leave the pad
      // showing a clean slate for a user who is one attempt from a lockout.
      await loadRow(userId);
      emit();
      return outcome;
    },

    async setFirstPin(userId, pin): Promise<void> {
      try {
        await setFirstPinFlow(pinFlowDeps, { userId, pin });
      } finally {
        await controller.refresh().catch(() => undefined);
      }
    },

    async replaceForgottenPin(port, { userId, password, newPin }): Promise<void> {
      try {
        await replaceForgottenPinFlow(pinFlowDeps, { userId, newPin }, (verifier) =>
          port.forgottenPin({ userId, password, verifier }),
        );
      } finally {
        await controller.refresh().catch(() => undefined);
      }
    },

    // Change the signed-in user's OWN PIN. Affects the acting user's row; a wrong current PIN burns a
    // lockout attempt, a success clears the counter (§6.5) — either way `runPinFlow` re-reads it.
    changePin: (currentPin, newPin) =>
      runPinFlow(
        'changePin',
        (session) => session.userId,
        async (flowDeps, session) => {
          await changePinFlow(flowDeps, { userId: session.userId, currentPin, newPin });
          await person.pinChanged(session.userId, currentPin, newPin);
        },
      ),

    // Clear another user's lockout as the acting owner. Affects the TARGET's row (its counter was reset).
    clearLockout: (targetUserId) =>
      runPinFlow(
        'clearLockout',
        () => targetUserId,
        (flowDeps, session) =>
          clearLockoutFlow(flowDeps, { actorUserId: session.userId, targetUserId }),
      ),

    // Reset another user's PIN as the acting owner. Enqueues a verifier carrying THIS owner as
    // `actorUserId`, so the drain POSTs the owner in `X-Acting-User` (task 186b-2). Affects the target.
    // A reset can also give a first PIN to someone who had none, so the roster is re-read too.
    async resetPin(targetUserId, newPin): Promise<void> {
      try {
        await runPinFlow(
          'resetPin',
          () => targetUserId,
          (flowDeps, session) =>
            resetPinFlow(flowDeps, { actorUserId: session.userId, targetUserId, newPin }),
        );
      } finally {
        await controller.refresh().catch(() => undefined);
      }
    },

    listStaff: () => readStaffDirectory(db),
    listStores: () => readBusinessStores(db),
    idleLockSetting: () => readIdleLockSeconds(db),

    staffContext: () => {
      const active = manager.current;
      // A store device always has a store; only the server's system device has none.
      if (active === null || device.storeId === null) return null;
      return { actingUserId: active.userId, storeId: device.storeId };
    },

    async listPinTargets(): Promise<readonly PinTargetUser[]> {
      // Colleagues' PIN and lockout state is for those who may unlock or reset a PIN, on every device.
      if (
        !actingUserHolds(AUTH_PERMISSION.pinUnlock) &&
        !actingUserHolds(AUTH_PERMISSION.userResetPin)
      ) {
        throw new DomainError('PERMISSION_DENIED');
      }
      // An owner's PIN is the main owner's to manage (core `mayManageOwnerPin`, which the PIN
      // commands and the server also apply): a store owner is not offered a peer owner at all.
      const actorUserId = manager.current?.userId;
      const directory = (
        await Promise.all(
          (await listSwitcherUsers(db)).map(async (user) =>
            actorUserId !== undefined && (await mayManageOwnerPin(db, actorUserId, user.id))
              ? [user]
              : [],
          ),
        )
      ).flat();
      const pinHolders = await readPinHolders(db);
      const [elsewhere, { stores }] = await Promise.all([
        readOtherStores(db),
        readBusinessStores(db),
      ]);
      /** Those stores by name, unless this actor holds both PIN rights at every one of them. */
      const alsoAt = async (targetUserId: string): Promise<readonly string[] | undefined> => {
        if (actorUserId === undefined || targetUserId === actorUserId) return undefined;
        const who = { actorUserId, targetUserId };
        const reaches = await Promise.all(
          [AUTH_PERMISSION.pinUnlock, AUTH_PERMISSION.userResetPin].map((permissionId) =>
            reachesEveryStoreOf(db, who, permissionId),
          ),
        );
        if (reaches.every(Boolean)) return undefined;
        const ids = elsewhere.get(targetUserId) ?? [];
        return stores.filter((store) => ids.includes(store.id)).map((store) => store.name);
      };
      return Promise.all(
        directory.map(async (user) => {
          const [roleKeys, attempt, verifier] = await Promise.all([
            resolveDisplayRoleKeys(db, user.id),
            readPinAttempt(db, user.id, device.deviceId),
            readVerifier(db, user.id),
          ]);
          return {
            id: user.id,
            name: user.name,
            roleKeys,
            // A personal device holds only its own person's verifier: the bundle names the others.
            needsFirstPin: verifier === null && !pinHolders.has(user.id),
            // Caller-derived lockout (pin-target.ts's contract): the ONE lockout machine (task 14), read
            // fresh here and never re-derived in the screen. Locked iff this device's attempt row for this
            // user is at the hard-lock threshold.
            lockedOut: derivePinAuthState(attempt) === 'locked_out',
            alsoAt: await alsoAt(user.id),
          };
        }),
      );
    },

    openDecision(approvalPin): Promise<DecisionOpening> {
      const userId = shell.snapshot().locked ? undefined : manager.current?.userId;
      if (userId === undefined) return Promise.resolve('failed');
      return person.openDecision(userId, approvalPin);
    },

    async drainVerifiers(port): Promise<void> {
      // A PIN change queues its verifier on disk (`pending_pin_verifiers`), so one made before the app
      // was killed is still sent here. The drain POSTs each, drops the ones the server answered
      // (applied true OR false), and keeps the ones whose POST threw. A failed read of the queue is
      // swallowed too: the rows stay on disk and the next bundle refresh tries again.
      // For one the server refused, the next bundle is asked for in full (bundle.ts `refresh`).
      await drainPendingVerifiers(db, port, () => deleteMeta(db, BUNDLE_ETAG_META_KEY)).catch(
        () => undefined,
      );
    },
  };
  return controller;
}

/**
 * ms epoch of this user's most recent session ON THIS DEVICE, or null if they have never used it
 * here (§8.2's ordering input). Read from the `auth_sessions` projection — the same rows
 * `userSwitchedApplier` writes, so the switcher's ordering is a fact about the op log rather than a
 * separate bookkeeping table that could disagree with it.
 */
async function lastActiveOnThisDevice(
  db: Kysely<ClientDatabase>,
  userId: string,
  deviceId: string,
): Promise<number | null> {
  const result = await sql<{ startedAt: number | null }>`
    SELECT MAX(started_at) AS "startedAt" FROM auth_sessions
    WHERE user_id = ${userId} AND device_id = ${deviceId}
  `.execute(db);
  const value = result.rows[0]?.startedAt;
  return value === null || value === undefined ? null : Number(value);
}

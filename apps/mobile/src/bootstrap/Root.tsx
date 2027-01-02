/**
 * The composition root — the one place that knows about both the platform and the shell.
 *
 * `App` takes every input as a prop (so it is drivable from fakes); this file is what supplies them
 * on a real device. It is the only component `index.ts` registers.
 *
 * ── WHAT IS REAL AND WHAT IS ABSENT, STATED PLAINLY ─────────────────────────────────────────────
 *
 *   REAL:    i18n boot at the device locale (07-i18n §1.2), the notification channels
 *            (api/04-push §5), the clock/location ports, the gate + every screen, THE DATA LAYER
 *            (the SQLCipher key, the encrypted DB, client migrations, module registration, a
 *            `SyncState` READ FROM THE DATABASE), and — since task 89 — THE SYNC LOOP: when the boot
 *            reports an enrolled `deviceId` (`meta_kv`, task 88), `createSync` constructs and starts
 *            the real loop, and this component reads `loopState` / `isOffline` / `SyncState` from that
 *            LIVE client. On the first cycle `lastSuccessfulSyncAt` becomes real and the banner clears.
 *   REAL (task 92):  the ENROLLMENT PATH. `createEnrollment` wires `App`'s `onLogin`/`onEnroll` to the
 *            login + enroll transports → `runEnrollment` → the composed `CommandRuntime`'s genesis
 *            append (bootstrap/runtime.ts) over the production `OpAppendStore` → `deviceId`/`storeId`
 *            persisted (task 88). On enroll SUCCESS `onEnrolled` re-derives the enrolled `Bootstrapped`
 *            and starts the loop LIVE — no reboot — and wires the evaluator's `onBundleRefresh` memo
 *            invalidation into the bundle refresh. A FRESH device still starts unenrolled (`deviceId`
 *            null, no loop) — the true state — until the wizard runs. What stays headless-only is the
 *            on-device/on-server leg (a real POST, SQLCipher at rest), owed to task 27a (D12/D13).
 *
 * ── THE GATE IS STILL A GATE (task 24's property — do not break it) ────────────────────────────
 * `resolveZone` is a pure function of device status + session + lock, recomputed on every render,
 * "so an idle lock can't strand a screen behind a stale route". The bootstrap below does NOT touch
 * that: it resolves BEFORE any zone renders (this component returns `null` until it has), and it
 * feeds the gate's inputs rather than bypassing them. `device` is DERIVED from the real `deviceId`
 * (and `syncDisabled`), so a revoked device beats an enrolled one — the same ordering task 24 tested.
 *
 * ── THE IDLE LOCK, COMPOSED (task 133; api/02-auth §6.4, SEC-AUTH-08) ───────────────────────────
 * `locked` was the literal `false` here. The gate's third input was therefore a constant, nothing
 * called `ShellSession.tick`, and `SessionManager.checkIdle()` had no production caller at all — a
 * security control that was green in eight unit tests and inert on every device. Three lines fixed
 * it and all three are below: `locked` is DERIVED from the session snapshot, `createIdleTicker`
 * drives the check while the app is foregrounded (and once on every resume), and the responder-
 * capture wrapper resets the deadline on interaction so the lock fires on IDLE rather than on
 * elapsed time. The DECISION is still 14's — nothing here re-derives a deadline.
 */
import {
  useCallback,
  useEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import { View } from 'react-native';

import { bootstrapI18n, writeDeviceLocale, type LocaleStorePort } from '../i18n.js';
import type { DeviceInfo } from '@bolusi/device/models/settings/model';
import { systemClock } from '@bolusi/device/ports/clock';
import { startLocationWatcher } from '../ports/location.js';
import { useLatestCallback } from '../hooks/useLatestCallback.js';
import type { Locale } from '@bolusi/i18n';
import { markFresh } from '@bolusi/ui/fresh';

import type { Bootstrapped } from '@bolusi/device/bootstrap/bootstrap';
import type { AppEnrollment, EnrollmentController } from '@bolusi/device/bootstrap/enrollment';
import { readSessionIdentity } from '@bolusi/device/bootstrap/notes';
import { createUserLocaleWriter } from '@bolusi/device/bootstrap/user-locale';
import { useApprovalPinHost } from './approval-pin-host.js';
import type { UpdateCheckResult } from './app-updates.js';
import { BrandIntro } from './BrandIntro.js';
import {
  answerNotificationAsk,
  shouldAskForNotifications,
  type NotificationPermissionPort,
  type PermissionPort,
} from '../push/permission.js';
import type { PhoneNotices } from '../push/notices.js';
import { useChatTone, useNotices } from '../push/use-notices.js';
import {
  registerPushTokenOnAppStart,
  registerPushTokenOnEnrollment,
  type PushRegistrationPorts,
} from '../push/registration.js';
import {
  resolvePushRequest,
  type PushResponse,
  type PushRouteRequest,
  type PushRouterPort,
} from '../push/router.js';
import { REPAIR_REJECTED_SUBJECTS } from '@bolusi/device/bootstrap/repair';
import type { AppRuntime } from '@bolusi/device/bootstrap/runtime';
import type { AppSessionController as AppSession } from '@bolusi/device/bootstrap/session';
import { isBlockedSyncState } from '@bolusi/device/bootstrap/blocked-wipe';
import { resolveShellInputs } from '@bolusi/device/bootstrap/shell-inputs';
import { changeAccountPassword } from '@bolusi/device/bootstrap/account-password';
import { renameDevice } from '@bolusi/device/bootstrap/device-info';
import { createAiLimitControls } from '@bolusi/device/bootstrap/ai-limits';
import type {
  AiLimitsPort,
  AssistantPort,
  ChartsPort,
  ConversationsPort,
} from '@bolusi/device/bootstrap/ai-transport';
import {
  createAssistantControls,
  createOverviewControls,
} from '@bolusi/device/bootstrap/assistant';
import type { ChatController, ChatControllerDeps } from '@bolusi/device/bootstrap/chat';
import { createDeviceControls } from '@bolusi/device/bootstrap/devices';
import { createStaffControls } from '@bolusi/device/bootstrap/staff';
import type { UserWorkspace } from '@bolusi/device/state/user-workspaces';
import {
  NO_SYNC_STATUS_READS,
  markRejectionsHandled,
  readSyncStatusRows,
  type SyncStatusReads,
} from '@bolusi/device/bootstrap/sync-status-reads';
import { useCaptureHost, type CapturePlatform } from '../media/CaptureHost.js';
import { useSignatureHost } from '../media/SignatureHost.js';
import { useVideoHost, type VideoPlatform } from '../media/VideoHost.js';
import { useScanHost, type ScanPlatform } from '../media/ScanHost.js';
import type { SyncClient } from '@bolusi/device/bootstrap/sync-client';
import type { AppStatePort } from '@bolusi/device/bootstrap/triggers';
import { createIdleTicker } from '@bolusi/device/session/idle-ticker';
import { consoleDiagnostics } from '@bolusi/device/ports/diagnostics';
import type { MediaClient } from '@bolusi/device/media/client';
import {
  askingDecision,
  changedRemotely,
  finishDeviceSetup,
  readDeviceId,
  readDeviceSetupFor,
  readSyncState,
  readVisitableStores,
  type CommandIdentity,
  type DecisionPrompt,
  type PinVerifierUploadPort,
  type StaffAdminPort,
  type TimerPort,
} from '@bolusi/core';
import type { NotesRuntime } from '@bolusi/modules/notes/screens';
import type { LessonVoice, RepairRuntime } from '@bolusi/modules/repair/screens';
import type { PersonPhotoPicker } from '../media/person-photo-picker.js';
import type {
  ChatPhotoParts,
  PersonPhotoControls,
  StoreVisits,
  VisitStore,
} from '@bolusi/modules/screen-kit';
import {
  useOnLeave,
  useStaffChatActive,
  useTick,
  type PhotoCapture,
  type PhotosCapture,
  type ScanCode,
  type SignatureCapture,
  type VideoCapture,
  type VideoPlayback,
  type VoiceClip,
  type HushableVoiceDeck,
  type VoiceTuning,
  type VoiceRecorder,
  voicePlaybackOf,
  type LocationAccess,
} from '@bolusi/modules/screen-kit';
import { createPhoneChatFiles, type ChatFilePlatform } from '../media/chat-files.js';
import { createShareKeeper, type PhoneShareIn } from '../share-in/keeper.js';
import { useSharedIn } from '../share-in/use-shared-in.js';
import { AppWithPractice } from '../practice/AppWithPractice.js';

/** How often the sync line's age is read again without anything else moving. */
const SYNC_AGE_REFRESH_MS = 30_000;

/**
 * The fallback enrollment controller when none is injected (Node-driven Root with no `createEnrollment`).
 * It REJECTS rather than no-ops: an unwired enroll button that silently does nothing is the
 * working-looking lie task 24 refuses. Production always injects a real one (index.ts).
 */
const UNWIRED_ENROLLMENT: EnrollmentController = {
  login: () => Promise.reject(new Error('enrollment is not wired (no createEnrollment injected)')),
  enroll: () => Promise.reject(new Error('enrollment is not wired (no createEnrollment injected)')),
  heldPhone: () => Promise.resolve(null),
  // `finish` is reachable only after a successful `enroll`, which this stub rejects — so a call here
  // is a bug, not a no-op. Throw for the same reason the others reject: no working-looking lie.
  finish: () => {
    throw new Error('enrollment is not wired (no createEnrollment injected)');
  },
};

export interface RootProps {
  /** Fetch and restart into a newer app update; `undefined` where updates are off (src/bootstrap/app-updates.ts). */
  readonly checkForUpdate?: (() => Promise<UpdateCheckResult>) | undefined;
  /** The running app learnt the device is blocked: restart it, so the start erases the device. */
  readonly onDeviceBlocked?: (() => void) | undefined;
  /** §1.2's plain local storage. Injected so the root is drivable from Node. */
  readonly localeStore: LocaleStorePort;
  /**
   * Derive the Settings device-info block from the booted app's persisted state (task 94) — injected
   * (like `boot`) so the read lives at the one native-binding site (index.ts supplies `platform` +
   * `appVersion`) and this component stays drivable from Node. Re-read after boot AND after enroll,
   * so a device that enrolls live shows its real identity without a reboot. Replaces the hardcoded
   * empty `deviceInfo` literal that rendered every field blank for an enrolled device.
   */
  readonly readDeviceInfo: (app: Bootstrapped) => Promise<DeviceInfo>;
  /**
   * The data layer, injected.
   *
   * `index.ts` supplies the real one (it is the only file that imports the op-sqlite adapter — a
   * JSI native module that cannot load under Node). Injecting it keeps this component drivable and
   * keeps `bootstrap()` testable against better-sqlite3 in CI, which is what makes the migrations
   * run against a REAL SQLite engine rather than a fake handle.
   */
  readonly boot: () => Promise<Bootstrapped>;
  /**
   * Build the sync client for a booted app, or `null` when the device is not enrolled — injected for
   * the same reason as `boot`: the real one (index.ts) binds NetInfo/AppState (native modules) and
   * the fetch transport, none of which load under Node. Returning `null` for an unenrolled device is
   * the gate the sync loop gates on (bootstrap's `deviceId`), made real rather than commented.
   *
   * `onBundleRefreshed` is passed the evaluator's memo-invalidation hook (02-permissions §6 (a)) so a
   * bundle refresh drops the permission memo; `undefined` when no runtime is composed.
   */
  readonly createSync?: (
    app: Bootstrapped,
    onBundleRefreshed?: () => void | Promise<void>,
    onBundleChecked?: () => void | Promise<void>,
    onMediaRequeued?: () => void,
  ) => SyncClient | null;
  /**
   * Wire the enrollment caller over a booted app (api/02-auth §4) — injected for the same reason as
   * `boot`: it binds the SecureStore keystore + quick-crypto + the fetch transports (index.ts). Given
   * the app and an `onEnrolled` callback, it returns the controller `App` drives and the evaluator the
   * sync loop invalidates. Absent under Node-driven Root, where the fallback controller rejects.
   */
  readonly createEnrollment?: (
    app: Bootstrapped,
    onEnrolled: (deviceId: string, ownerUserId: string) => void,
  ) => AppEnrollment;
  /**
   * Build the media client for a booted app, or `null` when the device is not enrolled (task 82) —
   * injected for the same reason as `boot` and `createSync`: the real one (index.ts) binds
   * expo-file-system, expo-image-manipulator and expo-background-task, none of which load under Node.
   *
   * It RIDES THE SYNC LOOP'S LIFECYCLE and is deliberately independent of it (FR-1138): started in
   * the same place, for the same enrolled-device condition, and stopped on the same teardown — but
   * neither loop can block the other, because they share no state. A stalled 3 G photo upload must
   * never delay an op push; 06 §1 is explicit that "a note/ticket is usable before its media has
   * uploaded".
   */
  readonly createMedia?: (
    app: Bootstrapped,
    hooks: { readonly onQueueChanged: () => void },
  ) => MediaClient | null;
  /**
   * Build the session controller for a booted app, or `null` when the device is not enrolled
   * (task 119) — injected for the same reason as `createSync`: the real one binds quick-crypto and the
   * UUIDv7 source, and returning `null` for an unenrolled device is the honest "there is nobody to
   * sign in as" rather than a controller scoped to a placeholder tenant.
   *
   * THIS IS WHAT MAKES `session` REAL. Before task 119 this component passed `session={null}`,
   * `users={null}` and `onSubmitPin={() => undefined}` as literals, so an enrolled device reached the
   * switcher, listed nobody, and had a PIN pad whose submit did nothing. The shell zone — and every
   * module screen behind it — was unreachable on a real device by construction.
   */
  readonly createSession?: (app: Bootstrapped, runtime: AppRuntime) => Promise<AppSession | null>;
  /**
   * Bind the notes module surface for an open session (task 119) — the producer `App.notes` was
   * waiting for. Injected because its media half binds native modules (camera, file system), the same
   * reason `createMedia` is. Absent ⇒ `notes` stays `undefined` and `home` renders the empty shell,
   * which is exactly the pre-task-119 behaviour.
   */
  readonly createNotes?: (
    app: Bootstrapped,
    runtime: AppRuntime,
    identity: CommandIdentity,
    /**
     * The ALREADY-CONSTRUCTED media client, or `null` on a device that has none. Passed rather than
     * built here so the notes thumbnail path and the upload drain share ONE client over one DB
     * connection — a second client would mean a second drain loop competing for the same rows.
     */
    media: MediaClient | null,
    /**
     * The in-app capture entry point (06 §2.1; task 130) — the seam that turns the editor's attach
     * button from a rejecting stub into a camera. Passed rather than built inside `createNotes`
     * because the promise it returns is settled by a SCREEN that only the shell can mount.
     */
    capturePhoto: NotesRuntime['capturePhoto'],
  ) => NotesRuntime;
  /**
   * Bind the repair surface for an open session, the twin of `createNotes`: the same identity, the
   * same media client, plus the signature pad for handover. Absent ⇒ `home` stays notes.
   */
  readonly createRepair?: (
    app: Bootstrapped,
    runtime: AppRuntime,
    identity: CommandIdentity,
    media: MediaClient | null,
    capture: {
      readonly capturePhoto: PhotoCapture;
      readonly capturePhotos: PhotosCapture;
      readonly captureSignature: SignatureCapture;
      /** The ownership video recorder and player; absent without a camera. */
      readonly recordVideo: VideoCapture | undefined;
      readonly playVideo: VideoPlayback | undefined;
      /** Reads a barcode or QR code for the items screens and the IMEI; absent without a camera. */
      readonly scanCode: ScanCode | undefined;
    },
    /** Another store the person has open (a store visit): the surface acts there. */
    visited?: VisitStore,
  ) => RepairRuntime;
  /**
   * RN `AppState`, injected — the idle ticker's foreground/resume signal (api/02-auth §6.4).
   *
   * REQUIRED, not optional, and that is the whole point: an optional platform input with a no-op
   * default is how a security control ends up composed on paper and absent on device (this task's
   * entire finding). `tsc` now refuses a `Root` that has no way to run the idle check. It is the same
   * `AppStatePort` the sync triggers take (§2.8) and it is native, so it is bound at `index.ts`.
   */
  readonly appState: AppStatePort;
  /**
   * Core's one-shot `TimerPort` — the idle tick's cadence, and the pause between projection-rebuild
   * batches. Node-safe (`ports/timer.ts` is plain `setTimeout`), but injected rather than imported so
   * a test drives the tick deterministically instead of sleeping (T-6). REQUIRED for the reason
   * `appState` is.
   */
  readonly timer: TimerPort;
  /**
   * Build the push-token registration ports for a booted app + the acting user, or `undefined` when
   * push is not wired (a build with no EAS project id — api/04-push §7; index.ts). Injected for the
   * same reason as `createSync`: `postToken` binds the fetch transport + the SecureStore device bearer,
   * and `getExpoPushTokenAsync` is a native module — none load under Node. `Root` calls
   * `registerPushTokenOnAppStart` with it once a session exists and `registerPushTokenOnEnrollment` on
   * enroll (api/04-push §2). `actingUserId` rides the `X-Acting-User` header: the session user, or
   * `null` pre-login. Push is best-effort (§1), so a failure here NEVER blocks or crashes the boot.
   */
  readonly createPushRegistration?:
    | ((app: Bootstrapped, actingUserId: string | null) => PushRegistrationPorts | undefined)
    | undefined;
  /**
   * The notification-tap seam (api/04-push §4/§6), or `undefined` when unwired — injected because it
   * binds `expo-notifications` (native). `Root` subscribes to warm taps and reads the cold-start tap,
   * resolves each through `resolvePushShellRoute`, and drives the shell's route. A tap NEVER navigates
   * to an unreachable surface (the resolver maps only to `ShellRoute` members) and an unknown payload
   * navigates nowhere.
   */
  readonly pushRouter?: PushRouterPort | undefined;
  /** This phone's notifications (`push/notices.ts`); absent on the web and in most tests. */
  readonly notices?: PhoneNotices | undefined;
  /**
   * The `POST /v1/users/:userId/pin-verifier` transport (api/02-auth §5.4; task 186a-2), injected for
   * the same reason as `createSync`/`postToken`: it binds the fetch wire + the SecureStore device
   * bearer, neither Node-safe. Drained on `onBundleChecked` (every online bundle answer) so a locally-applied PIN
   * change reaches the server. Absent in tests that do not exercise the drain.
   */
  readonly uploadPinVerifier?: PinVerifierUploadPort | undefined;
  /**
   * The owner's staff calls (`POST/PATCH /v1/users…`; owner decision 2026-10-27), injected for the
   * same reason as `uploadPinVerifier`: the fetch wire + the SecureStore device bearer. Absent ⇒ no
   * "Karyawan" row.
   */
  readonly staffAdmin?: StaffAdminPort | undefined;
  /** "Batas biaya AI": the server's month and limits (`/v1/ai/usage`, `/v1/ai/limits`). */
  readonly aiLimits?: AiLimitsPort | undefined;
  /**
   * The staff chat for one signed-in person (index.ts binds the server calls and the cache);
   * `keepConversations` is true on a phone that is one person's own, so only there are chats kept
   * on disk. Absent on a build with no server.
   */
  readonly createChat?:
    | ((
        app: Bootstrapped,
        userId: string,
        keepConversations: boolean,
        holdMedia: NonNullable<ChatControllerDeps['holdMedia']>,
      ) => ChatController)
    | undefined;
  /** Profile photos for one signed-in person, following who has one from their chats. */
  readonly createPersonPhotos?:
    ((app: Bootstrapped, userId: string, chat: ChatController) => PersonPhotoControls) | undefined;
  /** This phone's camera and gallery for the person's own profile photo. */
  readonly personPhotoPicker?: PersonPhotoPicker | undefined;
  /** "Tanya AI" on the server, as the signed-in person. */
  readonly assistant?: AssistantPort | undefined;
  /** Ids for the questions asked of it. */
  readonly newAskId?: (() => string) | undefined;
  /** Beranda's saved charts on the server, as the signed-in person. */
  readonly charts?: ChartsPort | undefined;
  /** Tanya AI's conversations on the server, as the signed-in person. */
  readonly conversations?: ConversationsPort | undefined;
  /**
   * The in-app camera's native seams (06 §2.1; task 130) — `expo-camera`'s permission call, its
   * `CameraView`, and the still renderer. Injected for exactly the reason `createMedia` is: none of
   * them load under Node, and injecting them is what lets the composed test lane press a real
   * shutter against a fake camera and watch `MediaClient.capturePhoto` run.
   *
   * `undefined` ⇒ no in-app camera on this build, and the notes attach seam stays the REJECTING
   * `UNWIRED_NOTES_MEDIA.capturePhoto` rather than a stub that behaves like a cancel.
   */
  readonly capturePlatform?: CapturePlatform | undefined;
  /** The camera's code scanner, bound at index.ts like `capturePlatform`. `undefined` ⇒ no scan. */
  readonly scanPlatform?: ScanPlatform | undefined;
  /** The video recorder and player (`expo-camera`, `expo-video`). `undefined` ⇒ no video. */
  readonly videoPlatform?: VideoPlatform | undefined;
  /** The microphone for questions asked out loud (`expo-audio`). `undefined` ⇒ no microphone. */
  readonly useVoiceRecorder?: (() => VoiceRecorder | undefined) | undefined;
  /** Reads a file of the app's in base64; absent, Tanya AI is asked about no photo. */
  readonly fileBase64?: ((uri: string) => Promise<string>) | undefined;
  /** Chooses a PDF, Excel or CSV file for a question to Tanya AI. */
  readonly pickQuestionFile?: ChatPhotoParts['pickFile'];
  /** The phone's one player for voice notes in the staff chat; absent where nothing can play. */
  readonly voiceDeck?: HushableVoiceDeck | undefined;
  /** How this phone plays voice notes: the speed it remembers, and the ear until it locks. */
  readonly voiceTuning?: VoiceTuning | undefined;
  /** The recordings of Latihan, played on the same one player. */
  readonly lessonVoice?: LessonVoice | undefined;
  /** Chat: the phone's file and video pickers, and what it does with a sent file; absent on the web. */
  readonly chatFiles?: ChatFilePlatform | undefined;
  /** Chat: reads where the phone is, for "Kirim lokasi saya". */
  readonly chatLocation?: LocationAccess | undefined;
  /** What other apps share in; absent where nothing can. */
  readonly shareIn?: PhoneShareIn | undefined;
  /**
   * The notification permission (Android 13+ POST_NOTIFICATIONS), bound over `expo-notifications` at
   * index.ts. `undefined` ⇒ never asked (tests, web). See `push/permission.ts` for when it asks.
   */
  readonly notificationPermission?: NotificationPermissionPort | undefined;
  /** Hides the native splash once the opening cover is drawn over it (index.ts). */
  readonly hideSplash?: (() => void) | undefined;
  /** The camera permission, asked up front by the new-phone setup. `undefined` ⇒ not asked there. */
  readonly cameraPermission?: PermissionPort | undefined;
}

/** The longest the data layer waits for the opening hop to start (BrandIntro `onPlaying`). */
const INTRO_WAIT_MS = 600;

function deferred(): { readonly promise: Promise<void>; readonly resolve: () => void } {
  let resolve = (): void => undefined;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

export function Root({
  localeStore,
  readDeviceInfo,
  boot,
  createSync,
  createEnrollment,
  createMedia,
  createSession,
  createNotes,
  createRepair,
  appState,
  timer,
  createPushRegistration,
  pushRouter,
  notices,
  uploadPinVerifier,
  staffAdmin,
  aiLimits,
  createChat,
  createPersonPhotos,
  personPhotoPicker,
  assistant,
  newAskId,
  charts,
  conversations,
  capturePlatform,
  scanPlatform,
  videoPlatform,
  useVoiceRecorder,
  fileBase64,
  pickQuestionFile,
  voiceDeck,
  voiceTuning,
  lessonVoice,
  chatFiles: chatFilePlatform,
  chatLocation,
  shareIn,
  notificationPermission,
  hideSplash,
  checkForUpdate,
  onDeviceBlocked,
  cameraPermission,
}: RootProps): React.JSX.Element | null {
  // `setLocaleState`, NOT `setLocale`. This setter holds the locale the SHELL RENDERS WITH; the
  // function that changes the language the catalog resolves in is `@bolusi/i18n`'s `setLocale`,
  // reached through `writeDeviceLocale`. Task 211 shipped because the toggle called this setter and
  // nothing else: the checkmark moved and the language never changed. Nothing was shadowed — the
  // i18next applier is not imported here and never was — which is precisely why no compiler or lint
  // rule could have caught it. `setLocale(next)` was a valid call to the only `setLocale` in scope.
  // The name is the guard that remains: with the two spellings distinct, a future import of the real
  // applier cannot be masked, and a reader can see which of the two things a call site does.
  const [locale, setLocaleState] = useState<Locale | null>(null);
  const [firstScreenShown, setFirstScreenShown] = useState(false);
  const introPlaying = useRef(deferred()).current;
  const [app, setApp] = useState<Bootstrapped | null>(null);
  const [deviceInfo, setDeviceInfo] = useState<DeviceInfo | null>(null);
  /** How many bundle refreshes landed: what is read from the store list is read again on each. */
  const [bundlesRead, setBundlesRead] = useState(0);
  /** The owner this phone's first-run setup waits for (core device-setup.ts), or null. */
  const [setupFor, setSetupFor] = useState<string | null>(null);
  const [enrollment, setEnrollment] = useState<AppEnrollment | null>(null);
  const [sync, setSync] = useState<SyncClient | null>(null);
  /**
   * The media client, mirrored into state alongside `mediaRef` (task 120).
   *
   * WHY STATE AND NOT JUST THE REF. The notes runtime binds this client once, at the instant a
   * session opens (below). A ref read there is not reactive, so if the client is constructed AFTER
   * the session effect first runs, `createNotes` receives `null`, silently falls back to
   * `UNWIRED_NOTES_MEDIA`, and every note photo renders `unavailable` FOREVER — and because
   * api/03 §8 makes `unavailable` an expected, transient state, nothing throws, nothing logs, and no
   * test reds. That is the "silently checks nothing" class (CLAUDE.md §2.11): the honest answer to
   * "if this binding were wrong, what would notice?" would be "nothing". Holding the client in state
   * — exactly as `sync` is held in both `syncRef` and `setSync` — makes the session effect re-run
   * when the client lands, so the binding is correct by construction rather than by boot ordering.
   */
  const [media, setMedia] = useState<MediaClient | null>(null);
  const [session, setSession] = useState<AppSession | null>(null);
  /**
   * The deep link a notification tap requested (api/04-push §4), handed to `App` to apply. A FRESH
   * object per tap, set by the push-router effect below, kept while the phone is locked, and `null`
   * again once `App` has taken it up.
   */
  const [pushRoute, setPushRoute] = useState<PushRouteRequest | null>(null);
  // Who has read more than this phone holds since they signed in (or another store, on a visit):
  // that leaves its memory at a lock, and so do their screens; anyone else's stay for their return.
  const readBeyond = useRef<string | null>(null);
  const pullSync = useCallback(() => sync?.syncNow() ?? Promise.resolve(null), [sync]);
  const forgetPushRoute = useCallback(() => setPushRoute(null), []);
  /**
   * The notes surface for the CURRENT session (task 119).
   *
   * Keyed by userId, and rebuilt when it changes, because a `NotesRuntime` closes over a
   * `CommandIdentity` — reusing one across a user switch would attribute the incoming user's notes to
   * the outgoing user, which is the attribution failure the switcher exists to prevent (04 §5.2). Null
   * whenever no session is open, so the shell falls back to the empty `home` rather than holding a
   * runtime scoped to somebody who has signed out.
   */
  const [notes, setNotes] = useState<{
    readonly userId: string;
    /**
     * The acting identity this runtime was built for. Held alongside the runtime — not re-derived —
     * because the capture host stamps it onto every photo (06 §4, frozen at capture) and the two must
     * be the same object by construction: a separately-resolved identity could drift from the one the
     * notes commands sign with, and the photo would then be attributed to a different user than the
     * note that carries it.
     */
    readonly identity: CommandIdentity;
    readonly runtime: NotesRuntime;
    /**
     * Emit the acting user's locale preference as a `platform.user_locale_changed` op (task 138 item 4;
     * 07-i18n §1.1). Session-scoped like the runtime — rebuilt on user switch so the op is signed by
     * and attributed to the CURRENT user, never a carried-over identity.
     */
    readonly setUserLocale: (locale: Locale) => Promise<void>;
    /** The repair surface for the same user and identity, or null on a build without it. */
    readonly repair: RepairRuntime | null;
  } | null>(null);
  /**
   * §8.4's derived reads (01 §5.2), re-read on every projection write and every loop tick — see the
   * effect below. `NO_SYNC_STATUS_READS` until the first read lands, which is the honest "not read
   * yet" rather than a fabricated all-clear.
   */
  const [syncReads, setSyncReads] = useState<SyncStatusReads>(NO_SYNC_STATUS_READS);
  // A monotonic tick the live client bumps on every loop/connectivity change, so the shell re-reads
  // `loopState` / `isOffline` / `SyncState` from it. Without this, the banner would never clear on
  // the first sync — the value would be right in the DB and stale on screen.
  // Read as `syncTick` since task 130: the §8.4 derived reads need the same "something moved" signal
  // the render already keys off, and a counter nobody reads cannot be a dependency.
  const [syncTick, bump] = useReducer((n: number) => n + 1, 0);
  // The render reads the clock (`systemClock.now()` below), so it is read again on this beat:
  // "Terakhir terhubung baru saja" and the staleness must age while a hung server sends nothing.
  useTick(SYNC_AGE_REFRESH_MS);
  // The sync client lives OUTSIDE the effect's re-run cycle: it is constructed at most once (at boot
  // if enrolled, or on enroll success), and only stopped on unmount. Holding it in a ref rather than
  // reconstructing it per render is what lets `onEnrolled` start the loop WITHOUT the boot effect
  // re-running and stopping the loop it just started.
  const syncRef = useRef<SyncClient | null>(null);
  const unsubRef = useRef<(() => void) | null>(null);
  /** The media client (task 82), held for the same reason as `syncRef`: constructed at most once. */
  const mediaRef = useRef<MediaClient | null>(null);
  /** The approval PIN prompt's ask, read at each decision (bound into the runtime below). */
  const approvalAskRef = useRef<DecisionPrompt>(() => Promise.resolve(false));
  /**
   * The `AppRuntime` whose step-7 hook currently points at the live loop (task 136), held in a ref so
   * the effect's teardown can detach it — the cleanup closure cannot see the `enroll` local, which is
   * created inside the async body. Detaching matters because the loop is stopped on the same
   * teardown: a scheduler left pointing at stopped triggers would arm a debounce nothing tears down.
   */
  const boundRuntimeRef = useRef<AppRuntime | null>(null);
  /** The session controller (task 119), held for the same reason: constructed at most once. */
  const sessionRef = useRef<AppSession | null>(null);
  const sessionUnsubRef = useRef<(() => void) | null>(null);

  /**
   * A `[]`-stable identity for `readDeviceInfo`. In production `index.ts` calls `Root({...})` as a
   * function and rebuilds this arrow on every render, so threading the raw prop into the boot effect's
   * deps below re-fires the effect on unrelated renders — each `setState` here rebuilds the arrow,
   * disposes the in-flight boot before it commits `deviceInfo`, and the `deviceInfo === null` gate
   * blanks the tree forever (task 201). The wrapper dispatches to the latest prop, so the effect keys
   * on a value that never churns. `test/live-shell-boot-once.test.tsx` guards it.
   */
  const readDeviceInfoStable = useLatestCallback(readDeviceInfo);

  /**
   * The camera seam, fixed at the first render. Same reason as `readDeviceInfoStable`: a platform
   * built inline in `index.ts` was a new object every render, which rebuilt `capture.capturePhoto`,
   * which re-ran the session effect below, which rebuilt the screens and rendered again: an endless
   * loop on every signed-in screen. The native camera binding never changes while the app runs.
   * `test/live-shell-dead-controls.test.tsx` guards it.
   */
  const [capturePlatformFixed] = useState(capturePlatform ?? null);
  const [scanPlatformFixed] = useState(scanPlatform ?? null);
  const [videoPlatformFixed] = useState(videoPlatform ?? null);

  useEffect(() => {
    let disposed = false;

    // Construct + start the loop for an enrolled device — idempotent (a second call is a no-op once
    // the ref holds a client). Primes the evaluator first (§6 bootstrap rule) and wires its memo
    // invalidation to the bundle refresh, so a directory change drops the memo (02-permissions §6 (a)).
    const startSyncIfEnrolled = async (
      booted: Bootstrapped,
      enroll: AppEnrollment | null,
    ): Promise<void> => {
      if (disposed || syncRef.current !== null || booted.deviceId === null) return;
      if (enroll !== null) await enroll.evaluator.prime();
      const client =
        createSync?.(
          booted,
          enroll === null
            ? undefined
            : async () => {
                await enroll.evaluator.onBundleRefresh();
                // The tenant's `idleLockSeconds` rides the same bundle (api/02-auth §6.4) and
                // `applyBundle` has just persisted it. Read through the REF, not a captured value:
                // this callback is created before the session controller exists, and a bundle
                // refresh that landed a tighter timeout in the database while the session kept the
                // old one is a setting that "took effect" nowhere the user could see.
                await sessionRef.current?.refreshSettings();
                // The bundle may carry new staff or PINs made elsewhere (or reset by an owner), so the
                // switcher's roster and "no PIN yet" marks are re-read with it.
                await sessionRef.current?.refresh();
                // It carries this phone's own name and its store's, as renamed on another device.
                const info = await readDeviceInfoStable(booted);
                setDeviceInfo((shown) =>
                  JSON.stringify(shown) === JSON.stringify(info) ? shown : info,
                );
                // It may name a store opened since: the store switch reads its list again.
                setBundlesRead((read) => read + 1);
              },
          // Any bundle answer, a 304 included, means the server was just reached (§5.2), so this is
          // the moment to POST any PIN verifier queued by a local change (§5.4). It must not wait for
          // a CHANGED bundle: an offline PIN change alters nothing the server sends back, so the next
          // answer is a 304. `drainVerifiers` never throws, so it cannot block the sync cycle.
          uploadPinVerifier === undefined
            ? undefined
            : async () => {
                await sessionRef.current?.drainVerifiers(uploadPinVerifier);
              },
          // Photos of a refused change the owner took in go back on the upload queue.
          () => mediaRef.current?.notifyAttached(),
        ) ?? null;
      if (client === null || disposed) {
        client?.stop();
        return;
      }
      syncRef.current = client;
      unsubRef.current = client.subscribe(() => bump());
      await client.start();
      // `start` can wait on a background pass that is still finishing (background-task.ts). If Root
      // unmounted meanwhile, the teardown already stopped this client: do not bind its scheduler.
      if (disposed) return;
      // ── STEP 7 GETS ITS PRODUCER (04 §5.1; api/01-sync §5 (b); task 136) ────────────────────────
      // The one place in the app where the runtime and the loop are both in scope, which is the only
      // place this bind can happen: the runtime is built BEFORE any loop (it appends the genesis that
      // produces the `deviceId` a client needs), so it carries an indirected step-7 hook that is inert
      // until pointed at a real trigger. Until this line existed the app bound
      // `{ schedule: () => undefined }` and every local append scheduled a sync into nothing.
      //
      // AFTER `start()`, deliberately: `hydrate()` runs there, and `SyncLoop.requestSync` throws on an
      // un-hydrated loop. The scheduler must never throw (a locally durable op is a successful
      // command), so it is not reachable before the loop can answer.
      enroll?.runtime.bindSyncScheduler(client.scheduler);
      boundRuntimeRef.current = enroll?.runtime ?? null;
      setSync(client);
    };

    /**
     * The media pipeline (task 82) — 06 §5.1's drain loop, §5.2's triggers, §5.4's background task
     * and §7's pruning pass, for an enrolled device.
     *
     * Deliberately NOT awaited inside `startSyncIfEnrolled`, and not gated on it: FR-1138 says the
     * two loops are independent, and a media start that failed (a background registration the OS
     * refused, say) must not stop the op sync from running. Its own `start()` reports what happened
     * rather than throwing (`MediaStartReport`), so a failure here is visible without being fatal.
     */
    const startMediaIfEnrolled = async (booted: Bootstrapped): Promise<void> => {
      if (disposed || mediaRef.current !== null || booted.deviceId === null) return;
      // A photo that finishes uploading re-reads the sync status now, not at the next sync tick.
      const client = createMedia?.(booted, { onQueueChanged: bump }) ?? null;
      if (client === null || disposed) {
        client?.stop();
        return;
      }
      mediaRef.current = client;
      // Mirror into state so the notes session effect re-runs and binds the REAL client, rather than
      // whatever `mediaRef.current` happened to be when it first ran (see the `media` state comment).
      setMedia(client);
      await client.start();
    };

    /**
     * The session controller (task 119), for an enrolled device — idempotent, like the two above.
     *
     * Gated on `deviceId` for the same reason the loop is: an unenrolled device has no directory to
     * list and no identity to emit session ops under. It needs the SAME `AppRuntime` the enrollment
     * caller built (`enroll.runtime`), so session ops, the genesis, and every note write share one op
     * store and one enforcement point (§2.8) — which is why this runs after `createEnrollment`.
     */
    const startSessionIfEnrolled = async (
      booted: Bootstrapped,
      enroll: AppEnrollment | null,
    ): Promise<void> => {
      if (disposed || sessionRef.current !== null || booted.deviceId === null) return;
      if (enroll === null) return;
      // COLD-START SIGNING KEY (api/02-auth §3; `KeyStorePort.loadSigningKey` — "MUST be awaited
      // once at startup before the command runtime signs its first op"; task 201). On an
      // already-enrolled cold start no enrollment runs, so `runEnrollment`'s mid-flow reload — which
      // covers a resume DURING enrollment — never fires, yet the session op emitted at this first PIN
      // unlock must be signed. Reload the persisted seed into the keystore's in-memory cache BEFORE
      // composing the session, so the runtime's SYNCHRONOUS `getSigningKey()` (it signs inside the
      // append transaction, so it cannot await Keychain per op) finds the seed. Idempotent on the
      // just-enrolled path, where enroll already cached it; `enroll` is non-null here (guarded above).
      await enroll.loadSigningKey();
      const controller = (await createSession?.(booted, enroll.runtime)) ?? null;
      if (controller === null || disposed) return;
      sessionRef.current = controller;
      sessionUnsubRef.current = controller.subscribe(() => bump());
      setSession(controller);
      // The roster the switcher renders. Without this the switcher's `users` stays null and nobody
      // can be tapped — the surface would render its loading state forever.
      await controller.refresh();
    };

    // Stop the sync and media loops: on unmount, and while a re-enrolment replaces the registration
    // they push under (they would otherwise send its changes with a token that is being replaced).
    const stopLoops = (): void => {
      unsubRef.current?.();
      unsubRef.current = null;
      // Detach step 7 BEFORE stopping the loop, so no append can arm a debounce on triggers that are
      // about to be torn down. Back to inert — the same state the runtime is built in.
      boundRuntimeRef.current?.bindSyncScheduler(null);
      boundRuntimeRef.current = null;
      syncRef.current?.stop();
      syncRef.current = null;
      if (!disposed) setSync(null);
      mediaRef.current?.stop();
      mediaRef.current = null;
      setMedia(null);
    };

    // Stop every enrolled-device service: on unmount, and before a re-enrolment restarts them.
    const stopServices = (): void => {
      stopLoops();
      sessionUnsubRef.current?.();
      sessionUnsubRef.current = null;
      sessionRef.current = null;
    };

    /**
     * Start the enrolled-device services in the ONE order that keeps the switcher live: session
     * FIRST, then device-info + the sync/media loops. Session-open populates the switcher roster
     * (`controller.refresh()`); the loops await native/DB work (op-sqlite hydrate; a media
     * background-task registration that can stall on the Play-Services-less CI emulator), so running
     * them ahead of session — as the boot path once did, and the enrollment callback did with session
     * LAST — let a stall (or a synchronous throw) there leave `users` null and the switcher stuck on
     * its loading skeleton forever (task 201). Shared by BOTH the already-enrolled boot path (awaited)
     * and the just-enrolled callback (fire-and-forget) so the two can never drift apart (§2.8).
     * Session-open and the device-info+loops step each run in their OWN try/catch, so a throw in
     * EITHER is surfaced as a diagnostic and never stops the other: a session-open throw still lets
     * device-info be read (so the app renders the enrolled pre-unlock surface, never a blank tree), and
     * a loops throw never stops session-open, which has already settled. `via` tags which path ran, so
     * each diagnostic names whether the boot path or the just-enrolled callback hit it.
     */
    const startServicesForEnrolled = async (
      booted: Bootstrapped,
      enroll: AppEnrollment | null,
      via: 'boot' | 'enroll',
    ): Promise<void> => {
      // Session-open gets its OWN try/catch, SEPARATE from the loops below: a throw here (a rejecting
      // `createSession`, a `loadSigningKey`/`refresh` that throws) must degrade to the enrolled
      // pre-unlock surface — NOT skip the device-info read that follows. Sharing one try with the loops
      // would let a session throw jump past `setDeviceInfo`, leaving `deviceInfo` null and Root's gate
      // blanking the whole app; and because the already-enrolled boot path awaits this inside a
      // no-`.catch` IIFE, that same throw also surfaced as an unhandled rejection (task 201, V6/R10).
      try {
        await startSessionIfEnrolled(booted, enroll);
      } catch (error) {
        consoleDiagnostics.warn('session open failed; degrading to the pre-unlock surface', {
          via,
          error: error instanceof Error ? error.message : String(error),
        });
      }
      try {
        const info = await readDeviceInfoStable(booted);
        const waitsFor = await readDeviceSetupFor(booted.db.db);
        if (!disposed) {
          setDeviceInfo(info);
          setSetupFor(waitsFor);
        }
      } catch (error) {
        consoleDiagnostics.warn('enrolled-services start failed after session open', {
          via,
          error: error instanceof Error ? error.message : String(error),
        });
      }
      // The two loops start side by side (FR-1138: independent), so a sync start that waits for a
      // background pass to hand over (background-task.ts) does not hold up the media queue.
      const loops = await Promise.allSettled([
        startSyncIfEnrolled(booted, enroll),
        startMediaIfEnrolled(booted),
      ]);
      for (const [index, outcome] of loops.entries()) {
        if (outcome.status === 'rejected') {
          consoleDiagnostics.warn('enrolled-services start failed after session open', {
            via,
            service: index === 0 ? 'sync' : 'media',
            error:
              outcome.reason instanceof Error ? outcome.reason.message : String(outcome.reason),
          });
        }
      }
      // Through the ref, so an append after teardown (ref cleared) notifies nothing.
      enroll?.runtime.bindMediaAttached(() => mediaRef.current?.notifyAttached());
      // A decision refused for want of the approval PIN asks for it, then runs once more.
      enroll?.runtime.bindDecisionPrompt((userId, about) => approvalAskRef.current(userId, about));
    };

    void (async () => {
      // Order matters (08 §6.3). i18n FIRST: the notification channels' names are catalog strings.
      const booted = await bootstrapI18n(localeStore);
      setLocaleState(booted);
      void notices?.prepare();
      // Fire-and-forget: the watcher is telemetry (PRD-009 FR-802) and its port is NON-BLOCKING by
      // contract (ports/location.ts), so its START must never gate the shell. `await`-ing it here made
      // boot hostage to the location provider: on a device with no/ wedged Google fused provider (the
      // AOSP CI emulator, a de-Googled or location-off phone) `watchPositionAsync` never resolves and
      // the app hangs on a white screen forever (task 199). `getBestFix()` already returns `null` until
      // a fix lands — a late fix stamps the next op, a fix that never arrives is a supported state. The
      // `.catch` swallows a native rejection (a throwing permission check or a rejecting
      // `watchPositionAsync`) so a failed start never surfaces as an unhandled rejection; a denied
      // permission (never asked for here) just takes the port's `if (!granted) return` fast path.
      void startLocationWatcher().catch(() => {});

      // The data layer. Deliberately NOT wrapped in a try/catch that renders the shell anyway: a
      // failure here means the app has no database, and booting the screens over that would be the
      // working-looking shape this task exists to refuse (02 §3.2: a startup failure, not a warning).
      //
      // NAMING THE CASES THIS NO-CATCH DOES NOT HANDLE (security-guide §6.6; task 91): this stance is
      // right for a genuinely corrupt or transiently unopenable DB — fail loud, don't fake a shell.
      // The injected `boot` (index.ts wires `bootWithLocalRecovery`) self-heals a DB that throws
      // `not_a_database`/`missing_key` by wiping and re-enrolling, so those classes never reach here.
      //
      // A restored device (an iOS restore brings back `bolusi.db` but not its key) opens fine, so it
      // is caught earlier: boot's key-tag probe (`@bolusi/device` db-identity.ts) throws
      // `ForeignDatabaseError`, and the recovery wrapper heals it like the cases above.
      // The opening hop first: loading holds the JS thread, and the hop must already be running on
      // the UI thread by then (BrandIntro `onPlaying`). Never more than a moment's wait, and only
      // where there is a native splash to hand over from (not on web or in tests).
      if (hideSplash !== undefined) {
        await Promise.race([
          introPlaying.promise,
          new Promise((done) => setTimeout(done, INTRO_WAIT_MS)),
        ]);
      }
      const booting = await boot();

      // Wire the enrollment caller over the booted app. `onEnrolled` fires AFTER `runEnrollment`
      // persisted `deviceId`/`storeId` to `meta_kv` (task 88): it re-derives the enrolled `Bootstrapped`
      // (same connection, new deviceId) and starts the loop live — no reboot (task 89). `let` so the
      // callback can close over the value assigned on the same line (called only later, never in TDZ).
      let enroll: AppEnrollment | null = null;
      // The identity the services run under; a re-enrolment replaces it.
      let current: Bootstrapped = booting;
      /**
       * Run the services under `deviceId`, the registration enrolment just made: session FIRST, so
       * the switcher can list users and a PIN can open a session live, without a reboot; then the
       * Settings device-info (enrollment.ts persisted the names to meta_kv first, task 94) and the
       * loops. Fire-and-forget so a stall in a loop cannot starve the switcher (task 201). A no-op
       * when the services already run under it.
       */
      const adopt = async (deviceId: string): Promise<void> => {
        if (current.deviceId === deviceId) return;
        const reenrolled = current.deviceId !== null;
        if (reenrolled) {
          // RE-ENROLMENT: the loops, the session and every module surface were bound to the old
          // registration's device id, and each start below is a no-op while one is running. Stop
          // them all so they start again under the new id, from the sync state enrolment reset.
          stopServices();
          setSession(null);
        }
        const enrolled: Bootstrapped = {
          ...current,
          deviceId,
          syncState: reenrolled ? await readSyncState(current.db.db) : current.syncState,
        };
        current = enrolled;
        if (disposed) return;
        setApp(enrolled);
        void startServicesForEnrolled(enrolled, enroll, 'enroll');
      };
      enroll =
        createEnrollment?.(booting, (deviceId, ownerUserId) => {
          void (async () => {
            // A first enrolment starts its services here, once the owner has seen the success step
            // (starting them sooner recomputes the zone and unmounts the wizard, task 201). A
            // re-enrolment already started them when the bind succeeded.
            await adopt(deviceId);
            if (disposed) return;
            // Register the push token immediately post-enrollment (api/04-push §2 (b)) — ALWAYS, so the
            // server stamps `user_id` for the just-enrolled device even if the token has not changed.
            // The acting user is the OWNER who enrolled (the only user known at this instant; no PIN
            // session is open yet — the gate shows the switcher next). Fire-and-forget: push is
            // best-effort and this must not delay or fail the enroll-success path (§1).
            if (createPushRegistration !== undefined) {
              const ports = createPushRegistration(current, ownerUserId);
              if (ports !== undefined) void registerPushTokenOnEnrollment(ports);
            }
          })();
        }) ?? null;
      if (enroll !== null) {
        // Enrolling a phone that is already enrolled replaces its registration. Everything bound to
        // the old one stops first: the loops would send under a token being replaced, and an open
        // session would keep signing (a lock, a switch) under the old device id, which the server
        // refuses once the phone pushes as the new one. The open session ends without a record; the
        // wizard holds the screen while `reenrolling` is set, and the switcher follows.
        const composed = enroll;
        enroll = {
          ...composed,
          controller: {
            ...composed.controller,
            enroll: async (req) => {
              if (current.deviceId === null) return composed.controller.enroll(req);
              stopServices();
              setSession(null);
              try {
                await composed.controller.enroll(req);
              } catch (error) {
                // Nothing was replaced: pick up where the phone was.
                if (!disposed) void startServicesForEnrolled(current, enroll, 'enroll');
                throw error;
              }
              // The new registration runs at once, not when the owner leaves the success step: the
              // phone has work to send, and leaving that step some other way must not strand it.
              const deviceId = await readDeviceId(current.db.db);
              if (deviceId !== null) await adopt(deviceId);
            },
          },
        };
      }
      setEnrollment(enroll);
      setApp(booting);
      // Start the enrolled-device services on the already-enrolled boot path. Awaited so boot
      // sequences them; the shared helper runs session-open FIRST so a stalled sync/media start
      // cannot starve the switcher roster (task 201). A no-op on a never-enrolled device (deviceId
      // null) — nothing starts on a device that cannot sync, no faked loop.
      await startServicesForEnrolled(booting, enroll, 'boot');
    })();

    return () => {
      disposed = true;
      stopServices();
    };
  }, [
    localeStore,
    boot,
    createSync,
    createEnrollment,
    createMedia,
    createSession,
    readDeviceInfoStable,
    createPushRegistration,
  ]);

  const sessionSnapshot = session?.snapshot() ?? null;
  const sessionUserId = sessionSnapshot?.session?.userId ?? null;
  const unlocked = sessionUserId !== null && !(sessionSnapshot?.locked ?? false);
  // A locked phone falls silent: a voice note playing stops, and one still loading never starts.
  useEffect(() => {
    voiceDeck?.hush(!unlocked);
    if (!unlocked) voiceTuning?.setEar(false);
  }, [voiceDeck, voiceTuning, unlocked]);
  // What they opened from a chat goes with them.
  useOnLeave(unlocked ? sessionUserId : null, chatFilePlatform?.forget);

  // The signed-in person's chats: made at unlock, dropped at lock or a switch of person, so on a
  // shared device nothing of one person's talk is in memory for the next.
  const personalDevice = sessionSnapshot?.personalDevice ?? null;
  const chat = useMemo(
    () =>
      app === null || createChat === undefined || !unlocked || sessionUserId === null
        ? undefined
        : createChat(app, sessionUserId, personalDevice === true, (messageId, sent) => {
            // The upload queue sends only what something names: here, the message.
            const client = mediaRef.current;
            if (client === null) return;
            void Promise.all(
              sent.map((item) => client.attach(item, { id: messageId, userId: sessionUserId })),
            ).then(() => client.notifyAttached());
          }),
    [app, createChat, unlocked, sessionUserId, personalDevice],
  );
  useEffect(() => {
    void chat?.start();
  }, [chat]);
  const personPhotos = useMemo(
    () =>
      app === null || chat === undefined || sessionUserId === null
        ? undefined
        : createPersonPhotos?.(app, sessionUserId, chat),
    [app, chat, sessionUserId, createPersonPhotos],
  );
  useNotices({
    notices,
    chat,
    lastSyncAt: sync?.syncState().lastSuccessfulSyncAt ?? null,
    userId: sessionUserId,
    personalDevice,
  });
  // Said to be here only as the person who unlocked, with the app in front and a connection.
  const inFront = useSyncExternalStore(appState.subscribe, () => appState.current() === 'active');
  useStaffChatActive(chat ?? null, inFront && syncRef.current?.isOffline() !== true);

  /**
   * The one-time notification ask: after someone unlocks on an enrolled device, so the sheet lands
   * on the work screen with its reason, never at boot or during setup (`push/permission.ts`).
   */
  const [notificationAsk, setNotificationAsk] = useState(false);
  const enrolled = app !== null && app.deviceId !== null;
  useEffect(() => {
    // The new-phone setup asks with its own reasons; the sheet waits until it is over.
    const inSetup = setupFor !== null && setupFor === sessionUserId;
    if (notificationPermission === undefined || !enrolled || !unlocked || inSetup) return;
    let live = true;
    void shouldAskForNotifications(notificationPermission).then((ask) => {
      if (live && ask) setNotificationAsk(true);
    });
    return () => {
      live = false;
    };
  }, [notificationPermission, enrolled, unlocked, setupFor, sessionUserId]);
  const finishSetup = useCallback(() => {
    // The setup showed the notification row with its reason, so the sheet does not ask again after.
    void (notificationPermission?.writeAsked() ?? Promise.resolve())
      .catch(() => undefined)
      .then(() => setSetupFor(null));
    if (app !== null) {
      void finishDeviceSetup(app.db.db).catch((error: unknown) =>
        consoleDiagnostics.warn('device setup could not be marked done', {
          error: error instanceof Error ? error.message : String(error),
        }),
      );
    }
  }, [app, notificationPermission]);
  const answerNotifications = useCallback(
    (allow: boolean) => {
      setNotificationAsk(false);
      if (notificationPermission !== undefined) {
        void answerNotificationAsk(notificationPermission, allow);
      }
    },
    [notificationPermission],
  );

  /**
   * The retention write-back (SEC-AUTH-08; task 155), as a STABLE callback.
   *
   * Stability is not a nicety here — it is what keeps the write-through from running away. `App`'s
   * draft/route publishers are `useCallback`s keyed off this prop, and the editor subscribes to them
   * in an effect; a fresh arrow each render would re-fire that effect every render and re-publish an
   * equal draft forever (an OOM, observed before this was memoized). Reads the LIVE controller through
   * `sessionRef` rather than closing over `session`, so it stays identity-stable across a re-render
   * while still writing to whatever controller is current. `updateWorkspace` itself is keyed by the
   * signed-in user (bootstrap/session.ts), so a write for anyone else is ignored downstream.
   */
  const handleWorkspaceChange = useCallback((next: UserWorkspace): void => {
    sessionRef.current?.updateWorkspace(next);
  }, []);
  /** A draft that belongs to the device (an unfinished intake), stable for the same reason. */
  const handleDeviceDraftChange = useCallback((moduleId: string, draft: unknown): void => {
    sessionRef.current?.updateDeviceDraft(moduleId, draft);
  }, []);

  /**
   * THE IN-APP CAMERA (06 §2.1; task 130) — the production consumer `MediaClient.capturePhoto()` and
   * `MediaClient.storageBand()` never had, and the owner tasks 18 and 82 left behind when both went
   * `done`.
   *
   * Two halves come out of it: `capturePhoto` is the seam `createNotes` binds (so the editor's attach
   * button stops rejecting), and `surface` is what `App` renders while a capture runs. Built HERE,
   * above both, because the promise the notes runtime awaits has to outlive the screen that shows the
   * viewfinder.
   *
   * The identity is the notes runtime's OWN — the object the note's command signs with — so a photo
   * and the note carrying it can never be attributed to two different users (06 §4).
   */
  const capture = useCaptureHost({
    media,
    platform: capturePlatformFixed,
    identity: notes?.identity ?? null,
  });

  /** The signature pad (06 §2.3) for handover, stamped with the same session identity. */
  const signature = useSignatureHost({ media, identity: notes?.identity ?? null });

  /** The approval PIN prompt over the screen whose decision needs it, and its Settings entry. */
  const approval = useApprovalPinHost({
    session,
    staffAdmin,
    // Read on each render, which `syncTick` brings on every connectivity change.
    offline: syncRef.current?.isOffline() ?? false,
  });
  approvalAskRef.current = approval.ask;
  /**
   * The owner's online changes (staff, roles, limits, devices, AI limits) through the same prompt:
   * one the server takes only with the approval PIN on this shared phone asks for it and is sent
   * once more (core port.ts `askingDecision`).
   */
  const decidingStaffAdmin = useMemo(
    () =>
      staffAdmin === undefined || sessionUserId === null
        ? staffAdmin
        : askingDecision(staffAdmin, (about) => approvalAskRef.current(sessionUserId, about)),
    [staffAdmin, sessionUserId],
  );
  const decidingAiLimits = useMemo(
    () =>
      aiLimits === undefined || sessionUserId === null
        ? aiLimits
        : askingDecision(aiLimits, (about) => approvalAskRef.current(sessionUserId, about)),
    [aiLimits, sessionUserId],
  );
  // Beranda's cards for owners and Manajer, counted on the server as them, Tanya AI or not. Kept
  // across renders so the cards are not counted again each time the phone redraws.
  const canSeeOverview = sessionSnapshot?.canSeeOverview === true;
  const overview = useMemo(
    () =>
      session === null || sessionUserId === null || charts === undefined || !canSeeOverview
        ? undefined
        : // Tutup bulan asks for the approval PIN on this shared phone, then is sent once more.
          askingDecision(createOverviewControls({ charts, session }), (about) =>
            approvalAskRef.current(sessionUserId, about),
          ),
    [session, sessionUserId, charts, canSeeOverview],
  );
  // Kept across renders too, so what Tanya AI says first is not counted again on every redraw.
  const canAskAi = sessionSnapshot?.canAskAi === true;
  const assistantControls = useMemo(
    () =>
      session === null ||
      assistant === undefined ||
      newAskId === undefined ||
      charts === undefined ||
      conversations === undefined ||
      !canAskAi
        ? undefined
        : createAssistantControls({
            app: 'phone',
            newId: newAskId,
            port: assistant,
            charts,
            conversations,
            session,
          }),
    [session, assistant, newAskId, charts, conversations, canAskAi],
  );

  /** The code scanner for the items list and form. It reads a code and stores nothing. */
  const scan = useScanHost(scanPlatformFixed);

  /** The ownership video recorder and player, stamped with the same session identity. */
  const video = useVideoHost({
    media,
    platform: videoPlatformFixed,
    identity: notes?.identity ?? null,
  });
  const videoAvailable = videoPlatformFixed !== null;

  // Voice notes in chat: recorded by the same microphone as a spoken question, kept by the media
  // client under the signed-in person, and played by the phone's one player.
  const voiceIdentity = notes?.identity ?? null;
  const chatVoices = useMemo(
    () =>
      voiceDeck === undefined || media === null || voiceIdentity === null
        ? undefined
        : {
            keep: (clip: VoiceClip) => media.keepVoice(voiceIdentity, clip),
            usePlayback: voicePlaybackOf(voiceDeck, voiceTuning),
          },
    [media, voiceDeck, voiceTuning, voiceIdentity],
  );

  // A document or a saved video in chat: chosen with the phone's own pickers, kept by the media
  // client under the signed-in person, and a sent one handed to what the phone opens it with.
  const chatFiles = useMemo(
    () =>
      chatFilePlatform === undefined || media === null || voiceIdentity === null
        ? undefined
        : createPhoneChatFiles({ platform: chatFilePlatform, media, identity: voiceIdentity }),
    [chatFilePlatform, media, voiceIdentity],
  );
  const sharedIn = useSharedIn(shareIn, voiceIdentity?.userId ?? null);
  const shareInParts = useMemo(
    () =>
      shareIn === undefined
        ? undefined
        : {
            port: shareIn,
            keeper:
              media === null || voiceIdentity === null
                ? undefined
                : createShareKeeper({
                    media,
                    identity: voiceIdentity,
                    photo: shareIn.photo,
                  }),
          },
    [media, shareIn, voiceIdentity],
  );
  // Short videos in chat: the recorder and player the servisan ownership video uses.
  const chatVideos = useMemo(
    () => (videoAvailable ? { record: video.recordVideo, play: video.playVideo } : undefined),
    [video.playVideo, video.recordVideo, videoAvailable],
  );

  /**
   * THE IDLE TICK (task 133; api/02-auth §6.4) — the production caller `SessionManager.checkIdle()`
   * never had.
   *
   * Keyed on the session CONTROLLER, not on the open session: the controller is what owns the shell
   * session and the deadline, and it outlives every individual lock/unlock. Keying on `sessionUserId`
   * would stop the ticker the moment a lock cleared the identity — i.e. exactly when the shell most
   * needs to keep asking — and would restart the interval on every switch.
   *
   * The cleanup is not tidiness: `stop()` cancels the pending one-shot and unsubscribes `AppState`.
   * A leaked ticker over an unmounted tree would go on emitting `session_ended` ops into the log.
   */
  useEffect(() => {
    if (session === null) return;
    const ticker = createIdleTicker({
      tick: () => session.tick(),
      timer,
      appState,
      // A tick can only fail by failing to append `session_ended`. Route it to the app's ONE client
      // diagnostics channel (§2.8) rather than swallowing it — a lock that believes it happened and
      // a log that has no record of it is precisely the silent state this task exists to remove.
      onError: (error) =>
        consoleDiagnostics.warn('idle lock tick failed', {
          error: error instanceof Error ? error.message : String(error),
        }),
    });
    ticker.start();
    return () => ticker.stop();
  }, [session, timer, appState]);

  /**
   * PUSH-TOKEN REGISTRATION, once a session exists (api/04-push §2 (a)) — the production caller
   * `registerPushTokenOnAppStart` never had (this task's finding: the function shipped with unit tests
   * and ZERO importers). Keyed on the enrolled app + the session user, so it fires when a PIN opens a
   * session and re-checks on a user switch. The acting user rides `X-Acting-User` so the server stamps
   * `user_id` (§2/§4); it is diff-gated inside (an unchanged token issues no request), and it swallows
   * offline/permission-denied/token-unavailable to `skipped` — a device that refuses notifications
   * still boots and works (deliverable 3; §1 "push is best-effort and never load-bearing"). Gated on a
   * NON-null `deviceId` because an unenrolled device has no bearer to register with.
   */
  const registerForPush = useCallback(() => {
    if (createPushRegistration === undefined) return;
    if (app === null || app.deviceId === null || sessionUserId === null) return;
    // The factory may decline (a build with no EAS project id, api/04-push §7) — then push simply is
    // not registered, and the boot is unaffected (§1).
    const ports = createPushRegistration(app, sessionUserId);
    if (ports !== undefined) void registerPushTokenOnAppStart(ports);
  }, [app, sessionUserId, createPushRegistration]);
  useEffect(registerForPush, [registerForPush]);
  const chatTone = useChatTone(notices, registerForPush);

  /**
   * THE NOTIFICATION-TAP ROUTER (api/04-push §4/§6) — the production caller `resolvePushRoute` never
   * had. Subscribe to warm taps AND read the cold-start tap that launched the app from a killed state,
   * resolve each through `resolvePushRequest`, and hand `App` a route to apply. `null` (an unknown
   * route, a missing id, a `sync` data-only wake) sets NOTHING — the positive control that keeps
   * "always navigates" from passing. A fresh object per tap so a repeat tap re-navigates.
   */
  useEffect(() => {
    if (pushRouter === undefined) return;
    const handle = (response: PushResponse): void => {
      const request = resolvePushRequest(response.data);
      if (request !== null) setPushRoute({ ...request });
    };
    const unsubscribe = pushRouter.subscribeToResponses(handle);
    void pushRouter.getInitialResponse().then((initial) => {
      if (initial !== null) handle(initial);
    });
    return unsubscribe;
  }, [pushRouter]);

  /**
   * THE ACTIVATION (task 119): a session exists ⇒ build the notes surface for that user.
   *
   * This effect is the producer `App.notes` never had. It runs on the session's USER ID, so signing
   * out drops the runtime and switching users builds a new one rather than carrying the previous
   * user's `CommandIdentity` into the incoming user's screens.
   *
   * `readSessionIdentity` can answer `null` (an unenrolled device); that leaves `notes` null and the
   * shell renders the empty `home` — the honest "this device cannot query yet" rather than a runtime
   * scoped to a tenant that does not exist.
   */
  useEffect(() => {
    if (
      app === null ||
      enrollment === null ||
      createNotes === undefined ||
      sessionUserId === null
    ) {
      setNotes(null);
      return;
    }
    let cancelled = false;
    void readSessionIdentity(app, sessionUserId).then((identity) => {
      if (cancelled || identity === null) return;
      setNotes({
        userId: sessionUserId,
        identity,
        // `media` (state), not `mediaRef.current`: reading the reactive value with `media` in the
        // deps means this effect RE-RUNS and re-binds when the client lands, so the notes runtime
        // never gets stuck on the `null` it saw before the media pipeline started (06 §6 thumbnail
        // verify needs a real client — a stale null would silently downgrade every photo to
        // `unavailable`, the failure the `media` state comment describes).
        runtime: createNotes(app, enrollment.runtime, identity, media, capture.capturePhoto),
        setUserLocale: createUserLocaleWriter(enrollment.runtime, identity),
        repair:
          createRepair?.(app, enrollment.runtime, identity, media, {
            capturePhoto: capture.capturePhoto,
            capturePhotos: capture.capturePhotos,
            captureSignature: signature.captureSignature,
            recordVideo: videoAvailable ? video.recordVideo : undefined,
            playVideo: videoAvailable ? video.playVideo : undefined,
            scanCode: scan.scanCode,
          }) ?? null,
      });
    });
    return () => {
      cancelled = true;
    };
  }, [
    app,
    enrollment,
    createNotes,
    createRepair,
    sessionUserId,
    media,
    capture.capturePhoto,
    capture.capturePhotos,
    signature.captureSignature,
    videoAvailable,
    video.recordVideo,
    video.playVideo,
    scan.scanCode,
  ]);

  useEffect(
    () =>
      app?.person.subscribe(() => {
        const { person } = app;
        if (person.status() !== 'open' && person.visiting() === null) return;
        if (readBeyond.current === person.userId()) return;
        readBeyond.current = person.userId();
        bump();
      }),
    [app],
  );

  /**
   * A STORE VISIT (owner decision 2026-12-09): another store the signed-in person works at, opened
   * live from the server, and the repair surface acting there. It ends when they go back, and with
   * the person store under it (sign-out, switch, lock), which the subscription notices.
   */
  const [visit, setVisit] = useState<{
    readonly userId: string;
    readonly store: VisitStore;
    readonly repair: RepairRuntime;
  } | null>(null);
  useEffect(() => {
    if (app === null || visit === null) return;
    const check = (): void => {
      if (app.person.visiting()?.storeId !== visit.store.id) setVisit(null);
    };
    check();
    return app.person.subscribe(check);
  }, [app, visit]);
  const storeVisits = useMemo((): StoreVisits | undefined => {
    if (
      app === null ||
      enrollment === null ||
      createRepair === undefined ||
      notes === null ||
      deviceInfo === null
    ) {
      return undefined;
    }
    const { identity } = notes;
    if (identity.storeId === null) return undefined;
    const home = { id: identity.storeId, name: deviceInfo.storeName };
    return {
      home,
      visiting: visit !== null && visit.userId === notes.userId ? visit.store : null,
      others: () => readVisitableStores(app.db.db, identity.userId),
      visit: async (store) => {
        const outcome = await app.person.visit(store.id);
        if (outcome !== 'opened') return outcome;
        setVisit({
          userId: identity.userId,
          store,
          repair: createRepair(
            app,
            enrollment.runtime,
            identity,
            media,
            {
              capturePhoto: capture.capturePhoto,
              capturePhotos: capture.capturePhotos,
              captureSignature: signature.captureSignature,
              recordVideo: videoAvailable ? video.recordVideo : undefined,
              playVideo: videoAvailable ? video.playVideo : undefined,
              scanCode: scan.scanCode,
            },
            store,
          ),
        });
        return outcome;
      },
      leave: async () => {
        setVisit(null);
        await app.person.leaveVisit();
      },
    };
  }, [
    app,
    enrollment,
    createRepair,
    notes,
    deviceInfo,
    visit,
    media,
    capture.capturePhoto,
    capture.capturePhotos,
    signature.captureSignature,
    videoAvailable,
    video.recordVideo,
    video.playVideo,
    scan.scanCode,
    bundlesRead,
  ]);

  /**
   * PROJECTION UPGRADES (04 §4.4). An app update that bumps a module's projectionVersion re-folds that
   * module from the op log, in the background: every screen keeps its rows and every command keeps
   * working while it runs (core projection/rebuild.ts). It pauses on the timer between batches so the
   * UI and queued queries go first, and if the app closes first it resumes from its cursor on the next
   * launch. Keyed on the engine, which enrollment keeps, so enrolling does not restart it.
   */
  const engine = app?.engine ?? null;
  useEffect(() => {
    if (engine === null) return;
    let stopped = false;
    void engine
      .rebuildOutdated({
        pause: () => new Promise<void>((resolve) => timer.schedule(0, resolve)),
        isStopped: () => stopped,
      })
      .catch((error: unknown) => {
        // The projection keeps its previous rows; the next launch retries from the cursor.
        consoleDiagnostics.warn('projection rebuild failed', {
          error: error instanceof Error ? error.message : String(error),
        });
      });
    return () => {
      stopped = true;
    };
  }, [engine, timer]);

  /**
   * §8.4's DERIVED READS (01 §5.2; task 130) — the producer `SyncStatusInput.rejected` / `.media` /
   * `.pendingOperationCount` never had. Until this effect they were the literals `[]`/`[]`/`0`, so
   * the rejected list and the media queue could not render on any device in any state, and the two
   * controls on those rows were unpressable as well as unwired.
   *
   * RE-READ ON EVERY PROJECTION WRITE, via the SAME invalidation bus the notes list subscribes to
   * (04 §7). That is the one signal that fires for BOTH an own-device append and a pulled remote op,
   * which is exactly the set of events that can change an op's `syncStatus` or add a media row.
   * `bump()` (the loop/session tick) covers the rest — a push that flips `local` → `synced`/`rejected`
   * runs inside the loop, whose subscribers already re-render this component.
   */
  // Only the person signed in is asked about their own refused changes; while locked, nobody.
  const rejectedFor = unlocked ? sessionUserId : null;
  useEffect(() => {
    if (app === null) return;
    let cancelled = false;
    const reread = (): void => {
      void readSyncStatusRows(app.db.db, REPAIR_REJECTED_SUBJECTS, rejectedFor)
        .then((rows) => {
          if (!cancelled) setSyncReads(rows);
        })
        .catch((error: unknown) => {
          // The screen keeps its last rows and the next bump reads again. A read that lands after
          // the database closed must not become an unhandled rejection.
          consoleDiagnostics.warn('sync status read failed', {
            error: error instanceof Error ? error.message : String(error),
          });
        });
    };
    reread();
    const unsubscribe = app.invalidation.subscribe(reread);
    return () => {
      cancelled = true;
      unsubscribe();
    };
    // `syncTick` is the loop/session bump: a pushed batch changes `syncStatus` without writing a
    // projection table, so the invalidation bus alone would leave the counters one push behind.
  }, [app, syncTick, rejectedFor]);

  // The server just said this device is blocked: restart, so the start confirms it and erases the
  // device (blocked-wipe.ts). Only on the change while running; a start that could not ask the
  // server leaves the device on the blocked setup screen rather than restarting forever.
  const blockedWhileRunning =
    app !== null &&
    !isBlockedSyncState(app.syncState) &&
    sync !== null &&
    isBlockedSyncState(sync.syncState());
  useEffect(() => {
    if (blockedWhileRunning) onDeviceBlocked?.();
  }, [blockedWhileRunning, onDeviceBlocked]);

  // What a colleague just changed on another device glows once wherever it shows (ui `FreshGlow`).
  useEffect(() => {
    if (app === null) return;
    return app.invalidation.subscribeChanges((_tables, change) => {
      for (const id of changedRemotely(change)) markFresh(id);
    });
  }, [app]);

  // Render nothing until the locale is resolved AND the data layer is up. One frame of the wrong
  // language on the enrollment screen is the first thing this shop would see every morning
  // (07-i18n §1.2) — and a frame of the shell over a database that is not open is the other thing
  // worth never showing. `deviceInfo` resolves in the same boot pass (from the same booted app), so
  // gating on it here costs no extra wait and keeps the Settings screen from rendering blanks.
  // The opening cover stays over everything until then, in the same place in the tree either way, so
  // its animation carries on from the splash instead of restarting when the app appears.
  // The cover leaves once the first screen is laid out under it, not merely rendered: on a cheap
  // phone mounting that screen holds the UI thread, and a fade started then would be skipped.
  const opening = (content: React.JSX.Element | null): React.JSX.Element => (
    <View style={FILL}>
      {content === null ? null : (
        <View style={FILL} onLayout={() => setFirstScreenShown(true)}>
          {content}
        </View>
      )}
      <BrandIntro
        ready={content !== null && firstScreenShown}
        onCovered={hideSplash}
        onPlaying={introPlaying.resolve}
      />
    </View>
  );
  if (locale === null || app === null || deviceInfo === null) return opening(null);

  const shell = resolveShellInputs(app, sync, systemClock.now(), syncReads);
  const openSession = sessionSnapshot?.session ?? null;
  // The person signed in has their places, and the new phone's setup is over: what waits for them
  // from outside the app (a tapped notification, something shared in) can be shown.
  const settled =
    openSession !== null &&
    (createNotes === undefined || notes?.userId === openSession.userId) &&
    setupFor !== openSession.userId;
  if (openSession === null) readBeyond.current = null;
  const keepsThroughLock = openSession !== null && readBeyond.current !== openSession.userId;
  /**
   * The notes runtime, IFF it belongs to the user who is signed in right now.
   *
   * The `userId` comparison is not defensive noise: `notes` is set asynchronously, so a fast user
   * switch can land a runtime built for the OUTGOING user into state after the INCOMING user's
   * session opened. Handing that to the screens would file the new user's notes under the old user's
   * identity — silently, and permanently, in a signed op. Mismatch ⇒ `undefined` ⇒ the empty shell
   * for one frame, until this effect catches up.
   */
  const notesForSession =
    openSession !== null && notes !== null && notes.userId === openSession.userId
      ? notes.runtime
      : undefined;
  const repairForSession =
    openSession !== null && notes !== null && notes.userId === openSession.userId
      ? visit !== null && visit.userId === openSession.userId
        ? visit.repair
        : (notes.repair ?? undefined)
      : undefined;

  return opening(
    /**
     * THE ACTIVITY RESET (api/02-auth §6.4 — "any interaction resets the idle deadline"), as RN's
     * gesture-responder CAPTURE phase.
     *
     * `onStartShouldSetResponderCapture` runs for every touch that STARTS inside this view, before
     * any child can claim the responder, and returning `false` declines to capture — so this
     * observes every tap in the app without intercepting a single one. It is the one place that can
     * see all interaction without every screen having to remember to report it, which matters
     * because a screen that forgot would lock a user mid-work and teach the shop to raise
     * `idleLockSeconds` to its ceiling (§6.4; SwitcherScreen.tsx:11 makes the same argument).
     *
     * HONEST LIMIT: this sees touch STARTS. A user typing on a hardware keyboard, or reading without
     * touching, is idle by this definition and will be locked — which is the spec's definition too
     * ("idle"), but it is a definition, and it is stated here rather than left to be discovered.
     * `View` is layout-neutral (`flex: 1` over `App`'s own fill), so the tree geometry is unchanged.
     */
    <View
      style={FILL}
      testID="root-activity"
      onStartShouldSetResponderCapture={() => {
        session?.recordActivity();
        return false;
      }}
    >
      <AppWithPractice
        lessonVoice={lessonVoice}
        ownPhone={personalDevice}
        keepsThroughLock={keepsThroughLock}
        device={shell.device}
        users={sessionSnapshot?.users ?? null}
        usersError={sessionSnapshot?.usersError ?? null}
        names={sessionSnapshot?.names ?? {}}
        pinRow={(userId) => session?.pinRow(userId) ?? null}
        now={systemClock.now()}
        session={openSession === null ? null : { userId: openSession.userId }}
        notes={notesForSession}
        repair={repairForSession}
        stores={openSession === null ? undefined : storeVisits}
        // DERIVED, never a literal (task 133). `false` here made an idle lock indistinguishable from
        // a sign-out: `resolveZone` would render the switcher in `choose` mode, with a header back
        // that walks straight into the previous user's session (design-system §8.2).
        locked={sessionSnapshot?.locked ?? false}
        lockReason={sessionSnapshot?.lockReason}
        removedName={sessionSnapshot?.removedName}
        sync={shell.sync}
        onSyncNow={() => sync?.requestManual()}
        onPullSync={sync === null ? undefined : pullSync}
        // 06 §5.2 (e) — the media loop's manual trigger, the exact counterpart of `onSyncNow` one
        // line up. `MediaClient.requestManual()` shipped in task 82 with ZERO production callers
        // while `SyncClient.requestManual()` was wired here all along; this is the missing line.
        // Optional chaining, not a fallback: a device with no media pipeline (never enrolled) has
        // nothing to drain, and there is no media queue on its Sync Status screen to press.
        onRetryMedia={() => media?.requestManual()}
        onMarkRejectedHandled={(opIds) => {
          if (app === null || rejectedFor === null) return;
          void markRejectionsHandled(app.db, rejectedFor, opIds, Date.now())
            .then(bump)
            .catch((error: unknown) => {
              consoleDiagnostics.warn('marking refused changes handled failed', {
                error: error instanceof Error ? error.message : String(error),
              });
            });
        }}
        onCheckForUpdate={checkForUpdate}
        // §5's Error retry on the switcher — the read that failed, run again. `void`, because the
        // controller reports through its subscription (which re-renders this component), never
        // through this promise; the shell's retry button is not a place to await a directory read.
        onRetryUsers={() => void session?.refresh()}
        // The in-app capture surface while one is running (06 §2.1), else null.
        capture={capture.surface}
        // The signature pad while a customer signs at handover (06 §2.3), else null.
        signature={signature.surface}
        // The code scanner while it looks for a code, else null.
        scan={scan.surface}
        // The video recorder or player while one is open, else null.
        video={video.surface}
        // The approval PIN prompt while a decision waits on it, or Settings opened it; else null.
        approval={approval.surface}
        onOpenApprovalPin={approval.openSetup}
        // SEC-AUTH-08 work retention (task 155) — the READ and WRITE halves of task 133's path, which
        // shipped with a producer (`updateWorkspace`) and NO consumer, so a half-typed note was still
        // lost on a real device. `workspace` is the active user's retained work from the shell session
        // snapshot (null while locked, `App` re-checks the owner); `onWorkspaceChange` is the
        // controller's `updateWorkspace`, keyed by the SIGNED-IN user so a write for anyone else is
        // ignored. Optional chaining because an unenrolled device has no controller to retain into.
        workspace={sessionSnapshot?.workspace ?? null}
        onWorkspaceChange={handleWorkspaceChange}
        // An unfinished intake belongs to the phone: whoever signs in may carry on with it.
        deviceDrafts={sessionSnapshot?.deviceDrafts ?? null}
        onDeviceDraftChange={handleDeviceDraftChange}
        // The PIN pad's one egress (task 24's PinPad contract), and — since task 133 — the UNLOCK
        // path too: the controller runs the REAL `verifyPin` and, on success, `ShellSession.unlock`,
        // which restores this user's retained workspace and clears the lock. The subscription above
        // re-renders the shell, which is what moves the gate from `pin` to `shell`.
        //
        // The boolean is what lets the shell retire the pending PIN target (see `AppProps.onSubmitPin`).
        // Every EXPECTED failure is an outcome arm (`wrong` / `gated` / `needs_first_pin`). A throw is
        // the phone failing (its storage): logged, and told apart from a wrong PIN on the pad.
        onSubmitPin={async (userId, pin) => {
          if (session === null) return false;
          try {
            return (await session.submitPin(userId, pin)).kind === 'opened';
          } catch (error: unknown) {
            consoleDiagnostics.warn('a PIN could not be checked', {
              error: error instanceof Error ? error.message : String(error),
            });
            throw error;
          }
        }}
        // First PIN (api/02-auth §6.6): the owner who enrolled this phone makes their PIN, then is signed
        // in with it. Staff get their first PIN from an owner (Settings, staff PINs).
        onSetFirstPin={(userId, pin) =>
          session === null
            ? Promise.reject(new Error('setFirstPin: no session controller'))
            : session.setFirstPin(userId, pin)
        }
        onReplaceForgottenPin={
          session === null || staffAdmin === undefined || personalDevice !== true
            ? undefined
            : (userId, password, newPin) =>
                session.replaceForgottenPin(staffAdmin, { userId, password, newPin })
        }
        // Change PIN (api/02-auth §6.6; task 186a). Delegates to the session controller, which runs
        // the real `auth.changePin` flow and REJECTS with its DomainError — propagated to the screen's
        // mapper. `session === null` is unreachable here (Change PIN is a shell route, session-gated),
        // so the null arm is a defensive reject rather than a live path.
        // A PIN changed on another device comes down with the next sync, so the lock screen knows it.
        onLock={
          session === null
            ? undefined
            : () => {
                sync?.requestManual();
                void session.lockNow();
              }
        }
        onChangePin={(currentPin, newPin) =>
          session === null
            ? Promise.reject(new Error('changePin: no session controller (session-gated route)'))
            : session.changePin(currentPin, newPin)
        }
        // Owner Unlock (api/02-auth §6.5.1; task 186b). `canUnlock` from the snapshot gates the Settings
        // entry (re-derived on a user switch); `listPinTargets` loads the target directory + lockout
        // flags on demand; `onClearLockout` runs the real `clearPinLockoutFlow` as the acting owner and
        // REJECTS with its DomainError for the screen's mapper. `session === null` is unreachable (Unlock
        // is a session-gated shell route); the null arms are defensive, not live paths.
        canUnlock={sessionSnapshot?.canUnlock ?? false}
        canDecideConflicts={sessionSnapshot?.canDecideConflicts ?? false}
        listPinTargets={() => session?.listPinTargets() ?? Promise.resolve([])}
        onClearLockout={(targetUserId) =>
          session === null
            ? Promise.reject(new Error('clearLockout: no session controller (session-gated route)'))
            : session.clearLockout(targetUserId)
        }
        // Owner Reset (api/02-auth §6.6; task 186b-2). `canReset` gates the Settings entry; `onResetPin`
        // runs the real `resetPin` flow as the acting owner — it enqueues a verifier carrying the owner
        // as its actor, so the drain (already wired via `onBundleChecked`) POSTs the owner in
        // `X-Acting-User`. `session === null` is unreachable (Reset is a session-gated shell route).
        canReset={sessionSnapshot?.canReset ?? false}
        // Settings › Karyawan (owner decision 2026-10-27), for someone who may add staff here. Each
        // change is a server call as the signed-in owner, then a sync so this phone's directory holds
        // the server's answer before the screen re-reads it.
        staff={
          session === null || staffAdmin === undefined || sessionSnapshot?.canManageStaff !== true
            ? undefined
            : createStaffControls({
                port: decidingStaffAdmin ?? staffAdmin,
                tenantAdmin: sessionSnapshot.tenantAdmin,
                canSetLimits: sessionSnapshot.canSetLimits,
                load: () => session.listStaff(),
                loadStores: () => session.listStores(),
                loadIdleLock: () => session.idleLockSetting(),
                context: () => session.staffContext(),
                refreshDirectory: async () => {
                  await syncRef.current?.refreshDirectory();
                },
              })
        }
        // "Tanya AI" from the account menu, for someone who may ask: answered on the server, as them.
        assistant={assistantControls}
        overview={overview}
        chat={chat}
        personPhotos={personPhotos}
        personPhotoPicker={personPhotoPicker}
        chatVoices={chatVoices}
        chatVideos={chatVideos}
        chatFiles={chatFiles}
        chatLocation={chatLocation}
        shareIn={shareInParts}
        sharedIn={settled ? sharedIn.share : null}
        onSharedInDone={sharedIn.done}
        useVoiceRecorder={useVoiceRecorder}
        fileBase64={fileBase64}
        pickQuestionFile={pickQuestionFile}
        // Settings › Batas biaya AI, for the main owner: the server's month, as them.
        aiLimits={
          session === null || aiLimits === undefined || sessionSnapshot?.tenantAdmin !== true
            ? undefined
            : createAiLimitControls({ port: decidingAiLimits ?? aiLimits, session })
        }
        // Settings › Perangkat (owner decision 2026-11-25), for someone who may block devices here:
        // the server's list of this store's devices, and its revoke, made as the signed-in owner.
        devices={
          session === null ||
          staffAdmin === undefined ||
          app === null ||
          app.deviceId === null ||
          sessionSnapshot?.canBlockDevices !== true
            ? undefined
            : createDeviceControls({
                port: decidingStaffAdmin ?? staffAdmin,
                session,
                thisDeviceId: app.deviceId,
                leaving: {
                  db: app.db,
                  syncNow: pullSync,
                  restart: () => onDeviceBlocked?.(),
                },
                now: () => systemClock.now(),
              })
        }
        // Settings › rename this phone, for someone who may register devices here: the server takes
        // the name first, then this phone's Settings reads it back.
        onRenameDevice={
          staffAdmin === undefined ||
          sessionUserId === null ||
          sessionSnapshot?.canRenameDevice !== true
            ? undefined
            : async (name) => {
                await renameDevice(app, decidingStaffAdmin ?? staffAdmin, {
                  actingUserId: sessionUserId,
                  name,
                });
                setDeviceInfo(await readDeviceInfoStable(app));
              }
        }
        // Settings › the account password, for the main owner: the server checks the current one.
        onChangePassword={
          staffAdmin === undefined || session === null || sessionSnapshot?.tenantAdmin !== true
            ? undefined
            : (currentPassword, newPassword) =>
                changeAccountPassword(
                  { port: staffAdmin, session },
                  { currentPassword, newPassword },
                )
        }
        onResetPin={(targetUserId, newPin) =>
          session === null
            ? Promise.reject(new Error('resetPin: no session controller (session-gated route)'))
            : session.resetPin(targetUserId, newPin)
        }
        onSelectLocale={(next) => {
          // `writeDeviceLocale` APPLIES the locale (synchronously, before its first `await`) and then
          // persists it. Task 211: this handler used to do only the persisting half — `localeStore
          // .write(...)` plus the `useState` setter below — so the language the catalog resolved in
          // was never touched. The toggle moved its own checkmark and left every string on screen in
          // the old language until the next launch, when boot re-read the persisted value. The apply
          // was not broken; it simply had no caller, which is why every test of it stayed green.
          void writeDeviceLocale(localeStore, next);
          // React state, for the active-row marker — the rendered STRINGS come from the apply above.
          setLocaleState(next);
          // The channels and the buttons under a message are named in it too.
          void notices?.prepare();
          // The DEVICE locale (above) applies immediately (07-i18n §1.2). The per-user PREFERENCE is a
          // signed, replicated op (§1.1, task 138 item 4) — best-effort: a stuck op-append must not block
          // the language switch the user just made, so a failure is surfaced to the diagnostics channel
          // (§2.8) rather than thrown. `notes` is null on an unenrolled device — then there is no user to
          // record a preference for, and only the device locale changes.
          void notes?.setUserLocale(next).catch((error: unknown) =>
            consoleDiagnostics.warn('per-user locale op failed', {
              error: error instanceof Error ? error.message : String(error),
            }),
          );
        }}
        locale={locale}
        chatTone={chatTone}
        deviceInfo={deviceInfo}
        enrollment={enrollment?.controller ?? UNWIRED_ENROLLMENT}
        // The notification-tap deep link (api/04-push §4), or null until a tap resolves to a reachable
        // route. `App` applies it via `setRoute`; the gate still decides what actually shows.
        pushRoute={settled ? pushRoute : null}
        onPushRouteTaken={forgetPushRoute}
        onAnswerNotifications={notificationAsk ? answerNotifications : null}
        setupPending={setupFor !== null && setupFor === sessionUserId}
        onSetupDone={finishSetup}
        cameraPermission={cameraPermission}
        notificationPermission={notificationPermission}
      />
    </View>,
  );
}

/** The activity-wrapper's fill — layout-neutral over `App`'s own `flex: 1` root. */
const FILL = { flex: 1 } as const;

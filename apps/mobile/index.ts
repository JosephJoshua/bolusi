import { registerRootComponent } from 'expo';
import { createElement, useMemo } from 'react';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import * as Notifications from 'expo-notifications';
import { Platform } from 'react-native';
import * as SplashScreen from 'expo-splash-screen';

import { createUuidV7Generator, readPersonalUserId, type CommandIdentity } from '@bolusi/core';
import { t } from '@bolusi/i18n';
import { FontScaleProvider } from '@bolusi/ui';
import type { NotesRuntime } from '@bolusi/modules/notes/screens';
import type { RepairRuntime } from '@bolusi/modules/repair/screens';
import { DEFAULT_DATABASE_NAME } from '@bolusi/db-client';
import { deleteOpSqliteDatabase, openOpSqliteDriver } from '@bolusi/db-client/op-sqlite';

import { bootOncePerRealm, bootstrap, type Bootstrapped } from '@bolusi/device/bootstrap/bootstrap';
import { bootErasingBlocked, createBlockProbe } from '@bolusi/device/bootstrap/blocked-wipe';
import { bootWithLocalRecovery } from '@bolusi/device/bootstrap/recovery';
import { pushProjectId, requireApiBaseUrl } from './src/bootstrap/config.js';
import {
  createEnrollTransport,
  createLoginTransport,
} from '@bolusi/device/bootstrap/enroll-transport';
import {
  createAppEnrollment,
  type AppEnrollment,
  type EnrollmentPlatform,
} from '@bolusi/device/bootstrap/enrollment';
import { readDeviceInfo } from '@bolusi/device/bootstrap/device-info';
import { createSessionNotesRuntime, notesMediaSeamsFor } from '@bolusi/device/bootstrap/notes';
import {
  createSessionRepairRuntime,
  galleryPickerFor,
  repairMediaSeamsFor,
  type RepairMediaSeams,
} from '@bolusi/device/bootstrap/repair';
import type { NotificationPermissionPort } from './src/push/permission.js';
import { registeredTone, type PushRegistrationPorts } from './src/push/registration.js';
import { createFetchPushTransport } from './src/push/transport.js';
import { MeasuredBottomInset } from './src/bottom-inset.js';
import { createChatController } from '@bolusi/device/bootstrap/chat';
import { createPersonPhotoStore } from '@bolusi/device/bootstrap/person-photos';
import { createPersonPhotos } from '@bolusi/device/models/person-photos';
import { emptyChatState } from '@bolusi/device/models/chat/state';
import { isOwnNotice } from '@bolusi/device/push/chat-notices';
import { sendWaitingChats } from '@bolusi/device/bootstrap/chat-background';
import { createChatCache, type KeptChatCache } from '@bolusi/device/bootstrap/chat-cache';
import { createChatTransport } from '@bolusi/device/bootstrap/chat-transport';
import { createFetchPinVerifierUpload } from '@bolusi/device/bootstrap/pin-verifier-transport';
import {
  createFetchElsewhereDays,
  createFetchOwnPay,
} from '@bolusi/device/bootstrap/pay-transport';
import {
  createFetchAiLimits,
  createFetchAssistant,
  createFetchCharts,
  createFetchConversations,
  createFetchCountSheetReader,
  createFetchOftenFaulty,
  createFetchSpendCheck,
  createFetchLateDevices,
  createFetchStatementElsewhere,
  createFetchStockElsewhere,
  createFetchHandoverPhotoCheck,
  createFetchPriceListReader,
  createFetchReceiptReader,
  createFetchNotaReader,
  createFetchOrderReader,
} from '@bolusi/device/bootstrap/ai-transport';
import {
  createFetchAutomaticStatus,
  createFetchCustomerReplies,
  createFetchWhatsAppNumber,
} from '@bolusi/device/bootstrap/whatsapp-transport';
import { createFetchQris } from '@bolusi/device/bootstrap/qris-transport';
import { createFetchStaffAdmin } from '@bolusi/device/bootstrap/staff-transport';
import {
  createPhoneNotices,
  unlockedChats,
  unlockedUser,
  type OpenChats,
} from './src/push/notices.js';
import { expoNotices, hearNotices, tick } from './src/push/notices-native.js';
import { createPushRouter, showsInFront, ticksInFront } from './src/push/tap-source.js';
import { Root, type RootProps } from './src/bootstrap/Root.js';
import { bootstrapI18n, isI18nReady } from './src/i18n.js';
import { lockPhonesToPortrait } from './src/ports/orientation.js';
import type { AppRuntime } from '@bolusi/device/bootstrap/runtime';
import { createAppSession, type AppSessionController } from '@bolusi/device/bootstrap/session';
import { SYNC_BACKGROUND_TASK } from '@bolusi/device/bootstrap/background-sync';
import {
  createBackgroundHost,
  type BackgroundHost,
} from '@bolusi/device/bootstrap/background-task';
import { headlessPass } from '@bolusi/device/bootstrap/headless';
import { createSyncClientForApp, type SyncClient } from '@bolusi/device/bootstrap/sync-client';
import { MEDIA_DRAIN_TASK } from '@bolusi/device/media/background-task';
import type { MediaClient } from '@bolusi/device/media/client';
import { createMediaClientForApp } from './src/media/native.js';
import {
  createExpoCapturePlatform,
  createExpoScanPlatform,
  expoCameraPermission,
  readPrintedLines,
} from './src/media/native-capture.js';
import { createExpoVideoPlatform } from './src/media/native-video.js';
import {
  createVoiceTuning,
  hushable,
  type VisitStore,
  type VoiceRecorder,
} from '@bolusi/modules/screen-kit';
import {
  clearHeldVoice,
  createNativeVoiceDeck,
  useNativeVoiceRecorder,
} from './src/media/native-voice.js';
import { lessonVoice } from './src/practice/lesson-recordings.js';
import { expoGallery, expoPersonPhotoPicker } from './src/media/native-gallery.js';
import { pickQuestionFile, pickSpreadsheet } from './src/media/native-documents.js';
import { clearSentFiles, expoChatFiles } from './src/media/native-sent-files.js';
import { expoShareIn, shareWaits } from './src/share-in/native-share-in.js';
import { expoSaveFile, expoSharePlatform } from './src/media/native-share.js';
import { createKtpTextReader } from '@bolusi/device/media/ktp-reader';
import { createFetchMediaTransport } from '@bolusi/device/media/transport';
import { eraseAppFiles, fileBase64, phonePhotoFiles, sha256Hex } from './src/media/files.js';
import { createPhonePhotoLoader } from '@bolusi/device/media/phone-photos';
import { appStatePort } from './src/ports/app-state.js';
import { startAppUpdates, updateNow } from './src/bootstrap/app-updates.js';
import { expoUpdatesPort } from './src/ports/updates.js';
import { blePrinterPort } from './src/ports/bluetooth.js';
import { labelSheets } from './src/ports/labels.js';
import { expoPrintPlatform } from './src/ports/print.js';
import { expoBackgroundTaskPlatform } from './src/ports/background-task.js';
import { systemClock, workClock } from '@bolusi/device/ports/clock';
import { deviceColumnAead } from './src/ports/aead.js';
import { quickCryptoPort } from './src/ports/crypto.js';
import { consoleDiagnostics } from '@bolusi/device/ports/diagnostics';
import { SecureStoreDbKeyStore } from './src/ports/db-keystore.js';
import { heldDecisionsItem, SecureStoreKeyStore } from './src/ports/keystore.js';
import { fileLocaleStore } from './src/ports/locale-store.js';
import { expoLocationAccess, expoLocationPort } from './src/ports/location.js';
import { netInfoPort } from './src/ports/netinfo.js';
import { systemTimer } from '@bolusi/device/ports/timer';
// Side-effect import (task 27a/175): flag-gated `AppRegistry.registerComponent('BolusiHarness', …)`.
// This bundle is loaded by BOTH MainActivity and the test-profile-only HarnessActivity, so the harness
// root must be registered here; it is a no-op unless `EXPO_PUBLIC_BOLUSI_TEST_HARNESS=1`.
import './src/harness/register.js';

/**
 * The registered root.
 *
 * `Root` (src/bootstrap/Root.tsx) is the composition root; its header states exactly what is real,
 * what is a seam, and what is not built yet — read it before wiring task 15. `App` is deliberately
 * NOT registered directly any more: it takes every input as a prop so it stays drivable from fakes,
 * which means something has to supply them, and that something is `Root`.
 *
 * DEVICE INFO IS DERIVED FROM PERSISTED STATE (task 94), not a literal. Every field except
 * `platform`/`appVersion` is a fact the SERVER establishes: `api/02-auth` §4.3's enroll response
 * carries the deviceId, tenant and store; enrollment persists the ids to meta_kv (task 88) and the
 * NAMES alongside them (bootstrap/device-info.ts). So `readDeviceInfo` reads the real identity of an
 * enrolled device here, and returns the honest empty block for a device that has not enrolled yet —
 * never a plausible-looking placeholder that has nothing to do with the device row an owner is about
 * to revoke. `appVersion` stays `''`: `expo-constants` is not pinned in 08 §2.2, and pinning it is a
 * spec-table change that needs a stop-and-ask (CLAUDE.md §4/§6) — deferred, see
 * `decisions/2026-07-20-appversion-source.md`, and left empty rather than faked (T-19).
 */
/**
 * THE ONE op-sqlite BINDING SITE in the app (08 §3.2; testing-guide §2.3).
 *
 * `@bolusi/db-client/op-sqlite` is a JSI native module that cannot load under Node, which is why it
 * is imported HERE — the one file no Node test imports — and injected downward. Everything below
 * (`bootstrap`, `Root`) names only `DbDriverFactory`, so the whole data layer runs against
 * better-sqlite3 in CI and against op-sqlite on device, through identical code — with the SAME
 * app-layer column cipher on both (D22), so at-rest behaviour is no longer platform-dependent.
 *
 * The op-sqlite CONFIG (`performanceMode: true`) is not here and cannot be: 08 §2.2 says it goes in
 * `package.json`'s `op-sqlite` block, read at native build time. It is there. **`sqlcipher` is NOT
 * set, deliberately** (D22/task 148: it vendored a second `libcrypto.so` and the Android APK would
 * not link). At-rest confidentiality is the app-layer column cipher wired below via `aead`.
 */
/**
 * The app version string reported to the server on enroll AND shown on the Settings device block —
 * ONE source, so the two never disagree. Empty in v0: `expo-constants` is not pinned in 08 §2.2 and
 * pinning it (to read `Constants.expoConfig?.version`) is a spec-table change needing a stop-and-ask
 * (CLAUDE.md §4/§6). Deferred in `decisions/2026-07-20-appversion-source.md`; `''` is VALID per the
 * server's `EnrollReq` (`z.string().max(32)`) and honest — a plausible-but-wrong version is the T-19
 * lie this abstains from.
 */
const APP_VERSION = '';

function bootDataLayer(launch: 'foreground' | 'background'): Promise<Bootstrapped> {
  // ONE key store serves BOTH the boot (mint/read the at-rest column-encryption key — security-guide §6.4; quick-
  // crypto is the CSPRNG, §6.4/D8) AND the recovery wipe (crypto-erase that key).
  const keyStore = new SecureStoreDbKeyStore(quickCryptoPort);
  // `bootWithLocalRecovery` self-heals a boot that fails because the data layer is genuinely
  // unreadable-with-our-key — by wiping and dropping to enrollment; every other failure still
  // surfaces through Root's no-catch.
  //
  // POST-D22 THE LIVE TRIGGER IS THE KEY-TAG PROBE, NOT `not_a_database` (task 160). On an iOS
  // restore-to-new-hardware (security-guide §6.6) `bolusi.db` restores but the THIS_DEVICE_ONLY key
  // does not. Under SQLCipher that was a LOUD `not_a_database`; now `open()` takes no key and the
  // restored PLAINTEXT file opens successfully. What catches it instead is `bootstrap()`'s key-tag
  // probe (bootstrap/db-identity.ts): it compares the on-disk column-cipher tag against the key this
  // boot minted and throws `ForeignDatabaseError` on a mismatch, which `isUnrecoverableLocalDbError`
  // routes into the SAME wipe below. The old `missing_key`/`not_a_database` branches remain as
  // defensive backstops. Same defence covers the Android partial-data-clear (file kept, key lost).
  const open = (): Promise<Bootstrapped> =>
    bootstrap({
      driverFactory: openOpSqliteDriver,
      keyStore,
      crypto: quickCryptoPort,
      // D22: the 32-byte SecureStore key now drives app-layer AES-256-GCM over the sensitive columns
      // (via quick-crypto's OpenSSL), replacing SQLCipher's whole-file encryption — task 148.
      aead: deviceColumnAead,
      clock: systemClock,
      heldDecisions: heldDecisionsItem,
    });
  // A BACKGROUND LAUNCH NEVER WIPES. Nobody is there to re-enroll, and a locked iPhone's keychain is
  // no evidence that the key is gone. The background boot fails instead, the shared boot forgets
  // the failure (`bootOncePerRealm`), and the next foreground boot decides.
  if (launch === 'background') return open();
  return bootWithLocalRecovery({
    boot: open,
    // The api/02-auth §7.3 wipe legs this recovery owns, IN ORDER: (1) crypto-erase the column-cipher
    // key FIRST (from this moment the PROTECTED COLUMNS are unrecoverable — the file itself is still a
    // readable SQLite file since D22, so this is a value-erase, not a file-erase), then (2) delete the DB file(s) +
    // WAL/SHM. On new hardware the identity keys (private key, token) are already absent
    // (THIS_DEVICE_ONLY, never restored), and a fresh empty DB reads `deviceId: null` → the
    // enrollment wizard, so this destroys exactly what makes the re-open clean. It NEVER opens the DB
    // unencrypted (SEC-DEV-06). Native, and unverifiable on this infra (no iOS/Android target,
    // D12/D13) — the heal LOGIC is unit-verified against the `DbOpenError` kinds AND the key-tag
    // probe's `ForeignDatabaseError` (recovery.test.ts, boot-decrypt-probe.test.ts).
    wipeLocalData: async () => {
      await keyStore.wipe();
      deleteOpSqliteDatabase({ name: DEFAULT_DATABASE_NAME });
    },
  });
}

/**
 * ONE BOOT PER PROCESS. Root boots again whenever Android recreates the activity in the same process,
 * and the background tasks below boot when the OS wakes a killed app. They all share one connection
 * to one database (see `bootOncePerRealm`).
 */
const boot = bootOncePerRealm(bootDataLayer);

/**
 * Erase everything the app keeps on this phone, for a blocked device (blocked-wipe.ts), in its
 * order: photos, videos and caches, then the device's own keys and token, then the database file
 * and its key.
 * The language choice (bolusi-prefs.json) is not data and stays.
 */
async function eraseThisPhone(): Promise<void> {
  // First: a chat message still on the screen is the last person's too.
  await notices.forget();
  await fileLocaleStore.write(PUSH_LAST_REGISTERED_KEY, '');
  eraseAppFiles();
  await new SecureStoreKeyStore().wipe();
  deleteOpSqliteDatabase({ name: DEFAULT_DATABASE_NAME });
  await new SecureStoreDbKeyStore(quickCryptoPort).wipe();
}

/** A restart is how a running phone gets erased: the start does it (foregroundBoot). */
function restartAfterBlock(): void {
  void expoUpdatesPort.reload().catch((error: unknown) =>
    consoleDiagnostics.warn('restart after block failed', {
      error: error instanceof Error ? error.message : String(error),
    }),
  );
}

/**
 * The app's start: a blocked phone is erased here, before any screen shows its data. One at a time:
 * a second start during the server check (the activity recreated) waits for the first, so the
 * phone is never erased twice and the fresh database the first opened is kept.
 */
let starting: Promise<Bootstrapped> | null = null;
const foregroundBoot = (): Promise<Bootstrapped> => {
  starting ??= startErasingBlocked().finally(() => {
    starting = null;
  });
  return starting;
};
const startErasingBlocked = (): Promise<Bootstrapped> =>
  bootErasingBlocked({
    boot: () => boot('foreground'),
    forgetBoot: boot.forget,
    probe: (deviceId) =>
      createBlockProbe({
        baseUrl: apiBaseUrl(),
        deviceToken: () => new SecureStoreKeyStore().loadDeviceToken(),
      })(deviceId),
    eraseDevice: eraseThisPhone,
    clock: systemClock,
  });
const backgroundBoot = (): Promise<Bootstrapped> => boot('background');

/**
 * THE OTHER NATIVE-BINDING SITE (task 89): NetInfo and RN `AppState` are native modules that cannot
 * load under Node, so — like op-sqlite above — they are imported HERE and injected downward through
 * `createSync`. `Root`/`sync-client` name only the `NetInfoPort` / `AppStatePort` interfaces, so the
 * whole sync client runs under fakes in CI.
 *
 * Returns `null` for an UNENROLLED device (`app.deviceId === null`): no loop is constructed for a
 * device that cannot sync. Since task 92 the enrollment path is REAL — `createEnrollment` (below)
 * appends the genesis and persists `deviceId`, and Root starts this loop on enroll success — so a FRESH
 * device returns `null` here only until the wizard runs, not forever. `EXPO_PUBLIC_API_URL` is the
 * server base (08 §6.1); Expo inlines `EXPO_PUBLIC_*` into the bundle at build. The `bdt_` device token
 * is read PER CALL from SecureStore (never cached), so a revoked device stops authenticating at once
 * (api/02-auth §7.3).
 */
// `EXPO_PUBLIC_API_URL` is read HERE (the native-binding site) so Expo inlines it at build; the guard
// itself lives in bootstrap/config.ts, pure and unit-tested. `?? ''` used to sit on this read — the
// T-19 bug the carry-in flagged. Now an unset URL fails loud (see requireApiBaseUrl).
function apiBaseUrl(): string {
  return requireApiBaseUrl(process.env['EXPO_PUBLIC_API_URL']);
}

function reportBackgroundError(task: string): (error: unknown) => void {
  return (error) =>
    consoleDiagnostics.warn('background pass failed', {
      task,
      error: error instanceof Error ? error.message : String(error),
    });
}

/**
 * TRIGGER (d) FOR SYNC AND MEDIA, DEFINED AT MODULE SCOPE. An OS launch straight into the background
 * runs this file and then dispatches the task; a task with no executor at that moment is
 * unregistered by expo-task-manager and never runs again. Each host drives the client Root started,
 * or, when Root never mounts (a killed Android app woken by WorkManager), boots and drives a client
 * for that one pass (bootstrap/background-task.ts).
 */
const backgroundSync: BackgroundHost = createBackgroundHost({
  timer: systemTimer,
  startHeadless: headlessPass(backgroundBoot, (app) => buildSync(app, { background: false })),
  onError: reportBackgroundError(SYNC_BACKGROUND_TASK),
});
const backgroundMedia: BackgroundHost = createBackgroundHost({
  timer: systemTimer,
  startHeadless: headlessPass(backgroundBoot, (app) => buildMedia(app, { background: false })),
  onError: reportBackgroundError(MEDIA_DRAIN_TASK),
});
expoBackgroundTaskPlatform.defineTask(SYNC_BACKGROUND_TASK, async () => {
  await backgroundSync.runPass();
  await sendWaitingInBackground().catch(reportBackgroundError(SYNC_BACKGROUND_TASK));
});
expoBackgroundTaskPlatform.defineTask(MEDIA_DRAIN_TASK, () => backgroundMedia.runPass());

/**
 * The foreground app, whose signed-in person the online calls act as. The server takes that person
 * only on proof it checked their PIN itself (server auth/acting-user.ts), so each call asks for their
 * person session; the headless background passes make no such calls.
 */
let foregroundApp: Bootstrapped | null = null;
const personSession = (userId: string): Promise<string | null> =>
  foregroundApp?.person.sessionFor(userId) ?? Promise.resolve(null);

/** The signed-in person's session, once Root has made it: says whether the app is unlocked. */
let foregroundSession: AppSessionController | null = null;

function chatCacheOf(app: Bootstrapped, keepConversations: boolean): KeptChatCache {
  return createChatCache(app.db.db, {
    keepConversations,
    now: () => systemClock.now(),
    transaction: (fn) => app.db.transaction(() => fn()),
  });
}

const PUSH_LAST_REGISTERED_KEY = 'bolusi.push_last_registered';

/** The open chats of whoever has the app unlocked, for a reply typed into a notification. */
let openChats: OpenChats | null = null;

/** This phone's notifications (src/push/notices.ts). Heard from here on, also with no screen up. */
const notices = createPhoneNotices({
  platform: expoNotices,
  prefs: fileLocaleStore,
  say: (key) => t(key),
  wait: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  newId: createUuidV7Generator({
    now: () => systemClock.now(),
    randomBytes: (n) => quickCryptoPort.randomBytes(n),
  }),
  personalUserId: async () => readPersonalUserId((await backgroundBoot()).db.db),
  open: () =>
    unlockedChats(
      () => foregroundSession,
      () => openChats,
    ),
  keep: async (userId, change) => {
    const cache = chatCacheOf(await backgroundBoot(), true);
    if ((await cache.change(userId, change)) === null) {
      await cache.save(change(emptyChatState(userId)));
    }
  },
  sendWaiting: () => sendWaitingInBackground(),
  registeredTone: async () => registeredTone(await fileLocaleStore.read(PUSH_LAST_REGISTERED_KEY)),
  onError: (where) => consoleDiagnostics.warn('notification call failed', { where }),
});
// The words it shows and says are in the phone's language, also when no screen ever asks for them.
const inWords = async (work: () => Promise<void>): Promise<void> => {
  if (!isI18nReady()) await bootstrapI18n(fileLocaleStore);
  await work();
};
hearNotices({
  acted: (action) => inWords(() => notices.acted(action)),
  woken: (data) => inWords(() => notices.woken(data)),
});

/** Chat messages written with no connection, sent as the owner of this phone (chat-background.ts). */
async function sendWaitingInBackground(): Promise<void> {
  const app = await backgroundBoot();
  if (app.deviceId === null) return;
  await sendWaitingChats({
    personalUserId: () => readPersonalUserId(app.db.db),
    cache: chatCacheOf(app, true),
    transport: createChatTransport({
      baseUrl: apiBaseUrl(),
      deviceToken: () => new SecureStoreKeyStore().loadDeviceToken(),
    }),
    open: () => unlockedUser(foregroundSession) !== null,
  });
}

function createSync(
  app: Bootstrapped,
  onBundleRefreshed?: () => void | Promise<void>,
  onBundleChecked?: () => void | Promise<void>,
  onMediaRequeued?: () => void,
): SyncClient | null {
  foregroundApp = app;
  return buildSync(app, { background: true, onBundleRefreshed, onBundleChecked, onMediaRequeued });
}

/** `background: false` builds a client for one headless pass: the host drives it directly. */
function buildSync(
  app: Bootstrapped,
  options: {
    readonly background: boolean;
    readonly onBundleRefreshed?: (() => void | Promise<void>) | undefined;
    readonly onBundleChecked?: (() => void | Promise<void>) | undefined;
    readonly onMediaRequeued?: (() => void) | undefined;
  },
): SyncClient | null {
  if (app.deviceId === null) return null;
  const keystore = new SecureStoreKeyStore();
  const { onBundleRefreshed, onBundleChecked, onMediaRequeued } = options;
  return createSyncClientForApp(app, {
    baseUrl: apiBaseUrl(),
    deviceId: app.deviceId,
    loadDeviceToken: () => keystore.loadDeviceToken(),
    crypto: quickCryptoPort,
    clock: systemClock,
    appState: appStatePort,
    netInfo: netInfoPort,
    ...(options.background
      ? { background: { platform: expoBackgroundTaskPlatform, host: backgroundSync } }
      : {}),
    ...(onBundleRefreshed === undefined ? {} : { onBundleRefreshed }),
    ...(onBundleChecked === undefined ? {} : { onBundleChecked }),
    ...(onMediaRequeued === undefined ? {} : { onMediaRequeued }),
  });
}

/**
 * THE MEDIA PIPELINE (task 82) — 06-media-pipeline's mobile half, bound to its native modules.
 *
 * `src/media/native.ts` supplies expo-file-system, expo-image-manipulator, expo-background-task and
 * expo-task-manager; this function supplies the rest — the one DB connection, the fetch media
 * transport (api/03 §3), and the same clock/crypto/NetInfo/AppState/location ports the sync client
 * uses. Constructed HERE for the same reason `createSync` is: those are native modules that cannot
 * load under Node, and everything below them names only interfaces.
 *
 * `null` for an UNENROLLED device: api/03 §2 requires a device token on every media endpoint, so a
 * device that has not enrolled has nothing to upload with. Capture itself would still work — the
 * pipeline is offline-first — but the queue would have no drain, and starting a loop that can only
 * fail is the working-looking shape this repo refuses.
 *
 * The `bdt_` token is read PER CALL from SecureStore, never cached, so a revoked device stops
 * authenticating at once (api/02-auth §7.3) — the same rule the sync legs follow.
 */
function createMedia(
  app: Bootstrapped,
  hooks: { readonly onQueueChanged: () => void },
): MediaClient | null {
  return buildMedia(app, { background: true, onQueueChanged: hooks.onQueueChanged });
}

/** `background: false` builds a client for one headless pass: the host drives it directly. */
function buildMedia(
  app: Bootstrapped,
  options: { readonly background: boolean; readonly onQueueChanged?: () => void },
): MediaClient | null {
  if (app.deviceId === null) return null;
  const keystore = new SecureStoreKeyStore();
  // Reads (never mints) the at-rest DB key so the media-file cipher can derive its sibling key (task
  // 158). It is the SAME `bolusi.db_encryption_key` bootstrap ensured; a media file op before boot
  // completes would see `null` and fail closed rather than write plaintext.
  const dbKeyStore = new SecureStoreDbKeyStore(quickCryptoPort);
  return createMediaClientForApp({
    background: options.background ? { host: backgroundMedia } : null,
    db: app.db,
    heldOpTypes: () => app.deviceReads.heldTypes(),
    dbKeyHex: () => dbKeyStore.getDatabaseEncryptionKey(),
    transport: createFetchMediaTransport({
      baseUrl: apiBaseUrl(),
      deviceToken: () => keystore.loadDeviceToken(),
      personSession: () => foregroundApp?.person.readingSession() ?? null,
    }),
    crypto: quickCryptoPort,
    clock: systemClock,
    timer: systemTimer,
    appState: appStatePort,
    netInfo: netInfoPort,
    newId: createUuidV7Generator({
      now: () => systemClock.now(),
      randomBytes: (n) => quickCryptoPort.randomBytes(n),
    }),
    location: expoLocationPort,
    ...(options.onQueueChanged === undefined ? {} : { onQueueChanged: options.onQueueChanged }),
    // 06 §8: silent failure is unacceptable. The client buffers per-item surfacings for the
    // sync-status screen; THIS sink is only for the rejections that escape a trigger (a drain that
    // could not even read the queue). It routes through the app's ONE client diagnostics channel
    // (§2.8 — the same object the denial audit and i18n write to), never a bare `console`.
    onError: (error) =>
      consoleDiagnostics.warn('media drain trigger failed', {
        error: error instanceof Error ? error.message : String(error),
      }),
  });
}

/**
 * Wire the enrollment caller over a booted app (api/02-auth §4) — THE native binding for enrollment.
 *
 * ONE `SecureStoreKeyStore` serves as both the enroll keystore (persists the device seed) AND the
 * command runtime's signing key, so the seed `runEnrollment` caches on generation is exactly what the
 * genesis op is signed with. quick-crypto is the CSPRNG + Ed25519 (D8); the UUIDv7 id source is bound
 * over the clock + that CSPRNG; expo-location feeds the envelope. The genesis runs through the composed
 * command runtime + the production op store (bootstrap/runtime.ts). Requires the server URL, so an
 * unset `EXPO_PUBLIC_API_URL` fails loud at boot rather than later, mid-enrollment.
 */
function createEnrollment(
  app: Bootstrapped,
  onEnrolled: (deviceId: string, ownerUserId: string) => void,
): AppEnrollment {
  const baseUrl = apiBaseUrl();
  const keystore = new SecureStoreKeyStore();
  const platform: EnrollmentPlatform = {
    loginTransport: createLoginTransport({ baseUrl }),
    enrollTransport: createEnrollTransport({ baseUrl }),
    keystore,
    crypto: quickCryptoPort,
    // The runtime stamps work with the server's time carried forward (ports/clock.ts).
    clock: workClock,
    idSource: createUuidV7Generator({
      now: () => systemClock.now(),
      randomBytes: (n) => quickCryptoPort.randomBytes(n),
    }),
    location: expoLocationPort,
    // NO `syncScheduler` HERE ANY MORE (task 136), and its absence is the fix rather than an
    // omission. This site used to bind `{ schedule: () => undefined }` — "honest, no loop runs during
    // enrollment" — but the object it fed is the app's ONE `AppRuntime`, reused by the session
    // controller and every notes command, so step 7 (04 §5.1) called that no-op after EVERY local
    // append forever and §5 (b)'s 3 s debounce did not exist on a device. It went unnoticed because
    // NOTHING imports this file: corrupting the binding to throw failed zero tests. The step-7 hook is
    // now owned by `createAppRuntime` and pointed at the real `SyncClient.scheduler` by `Root` — a
    // decision that lives where a composed test can watch it (test/live-shell-sync-scheduler.test.tsx)
    // instead of here, where nothing can.
    platform: Platform.OS === 'ios' ? 'ios' : 'android',
    // Same `APP_VERSION` the Settings block shows — empty in v0 (expo-constants unpinned, decision
    // deferred). Valid per the server's EnrollReq (`z.string().max(32)`); not faked (T-19).
    appVersion: APP_VERSION,
    onBlocked: restartAfterBlock,
  };
  return createAppEnrollment(app, platform, onEnrolled);
}

/**
 * THE SESSION CONTROLLER (task 119) — what turns a PIN keypress into an open session.
 *
 * Bound here, alongside the other composition factories, because it needs quick-crypto (the KDF
 * `verifyPin` runs) and the UUIDv7 source (the session id). It takes the SAME `AppRuntime` the
 * enrollment caller built, so session ops ride the one op store and one enforcement point.
 *
 * `null` for an unenrolled device (`createAppSession` reads the identity and answers null): there is
 * nobody to sign in as before enrollment, and the gate routes such a device to the wizard anyway.
 */
async function createSession(
  app: Bootstrapped,
  runtime: AppRuntime,
): Promise<AppSessionController | null> {
  foregroundSession = await createAppSession({
    app,
    runtime,
    crypto: quickCryptoPort,
    clock: systemClock,
    idSource: createUuidV7Generator({
      now: () => systemClock.now(),
      randomBytes: (n) => quickCryptoPort.randomBytes(n),
    }),
  });
  return foregroundSession;
}

/**
 * THE NOTES SURFACE (task 119) — the producer `App.notes` was waiting for.
 *
 * The command/query half is Node-safe and composed in `bootstrap/notes.ts`; what this site adds is
 * the MEDIA half, which is native. BOTH seams are now real:
 *
 * `loadThumbnail` became real in task 120. It was `unavailable` because 06 §6 needs the signed
 * sha256/mime to verify a downloaded photo against, and schemaVersion 2's `notes.note_created`
 * carried only a bare `mediaId` — so for a PULLED note no hash existed on this device at any price.
 * schemaVersion 3 carries the whole signed `mediaRef`, so the verify has something to check against
 * and the bridge binds to the real media client. A device with no media client still gets the honest
 * `unavailable` seams rather than a thumbnail loader that cannot load.
 *
 * `capturePhoto` became real in task 130. It was the rejecting `UNWIRED_NOTES_MEDIA` seam because
 * the in-app capture flow — a `CameraView` ref reaching `MediaClient.capturePhoto` — lived in a
 * screen nothing routed to, and no task owned the wiring (18 and 82 are both `done`). `Root` now
 * hosts that flow (`media/CaptureHost.tsx`) and hands the seam in here, so the editor's attach button
 * opens a camera instead of throwing. A build with no `capturePlatform`, or a device with no media
 * client, still gets the REJECTING seam — never a stub that resolves `null` and reads as a cancel.
 *
 * The reads, writes, permission enforcement and live-query invalidation are all REAL regardless: the
 * notes list, detail and editor work over the live database today.
 */
function createNotes(
  app: Bootstrapped,
  runtime: AppRuntime,
  identity: CommandIdentity,
  media: MediaClient | null,
  capturePhoto: NotesRuntime['capturePhoto'],
): NotesRuntime {
  return createSessionNotesRuntime({
    app,
    runtime,
    identity,
    media: notesMediaSeamsFor(media, capturePhoto),
  });
}

/** The repair surface: Node-safe composition in `bootstrap/repair.ts`, native media seams here. */
function createRepair(
  app: Bootstrapped,
  runtime: AppRuntime,
  identity: CommandIdentity,
  media: MediaClient | null,
  capture: Pick<
    RepairMediaSeams,
    'capturePhoto' | 'captureSignature' | 'recordVideo' | 'playVideo'
  > & {
    readonly scanCode: (() => Promise<string | null>) | undefined;
  },
  visited?: VisitStore,
): RepairRuntime {
  const { scanCode, ...photos } = capture;
  const sendPhoto = (mediaId: string): Promise<void> =>
    media?.sendForReading(mediaId) ?? Promise.resolve();
  const keystore = new SecureStoreKeyStore();
  const loadModelPhoto = createPhonePhotoLoader({
    baseUrl: apiBaseUrl(),
    deviceToken: () => keystore.loadDeviceToken(),
    sha256Hex,
    files: phonePhotoFiles,
  });
  const seams = repairMediaSeamsFor(
    media,
    { ...photos, loadModelPhoto },
    expoSharePlatform,
    galleryPickerFor(media, identity, expoGallery),
    expoSaveFile,
  );
  return createSessionRepairRuntime({
    app,
    runtime,
    identity,
    ...(visited === undefined ? {} : { visit: visited }),
    media:
      readPrintedLines === null
        ? seams
        : { ...seams, readKtp: createKtpTextReader(seams.loadThumbnail, readPrintedLines) },
    // Receipts go straight to a Bluetooth printer once one is picked in Settings.
    print: { ...expoPrintPlatform, bluetooth: blePrinterPort },
    pickSpreadsheet,
    labelPrinter: labelSheets(expoPrintPlatform),
    scanCode,
    // QRIS through Xendit: online-only server calls as the signed-in person, on the device bearer.
    qris: createFetchQris({
      baseUrl: apiBaseUrl(),
      deviceToken: () => keystore.loadDeviceToken(),
      personSession: (userId) => app.person.sessionFor(userId),
    }),
    // Which days this store's people were at another one, for its Absensi.
    elsewhereDays: createFetchElsewhereDays({
      baseUrl: apiBaseUrl(),
      deviceToken: () => keystore.loadDeviceToken(),
      personSession: (userId) => app.person.sessionFor(userId),
    }),
    // "Gaji saya": the person's own pay, read live as them (no device keeps it for them).
    ownPay: createFetchOwnPay({
      baseUrl: apiBaseUrl(),
      deviceToken: () => keystore.loadDeviceToken(),
      personSession: (userId) => app.person.sessionFor(userId),
    }),
    // Reading a supplier's nota with AI: the photo rides its op, the server reads it.
    readNota: createFetchNotaReader({
      sendPhoto,
      baseUrl: apiBaseUrl(),
      deviceToken: () => keystore.loadDeviceToken(),
      personSession: (userId) => app.person.sessionFor(userId),
    }),
    // And a filled opname count sheet, from a photo uploaded through the media queue.
    readCountSheet: createFetchCountSheetReader({
      sendPhoto,
      baseUrl: apiBaseUrl(),
      deviceToken: () => keystore.loadDeviceToken(),
      personSession: (userId) => app.person.sessionFor(userId),
    }),
    // Stok di toko lain, read live as the person.
    stockElsewhere: createFetchStockElsewhere({
      baseUrl: apiBaseUrl(),
      deviceToken: () => keystore.loadDeviceToken(),
      personSession: (userId) => app.person.sessionFor(userId),
    }),
    // Other devices whose cash sales may be missing, said as the drawer is counted.
    lateDevices: createFetchLateDevices({
      baseUrl: apiBaseUrl(),
      deviceToken: () => keystore.loadDeviceToken(),
      personSession: (userId) => app.person.sessionFor(userId),
    }),
    // A shared bank account's statement: the other stores' money on it, read live as the person.
    statementElsewhere: createFetchStatementElsewhere({
      baseUrl: apiBaseUrl(),
      deviceToken: () => keystore.loadDeviceToken(),
      personSession: (userId) => app.person.sessionFor(userId),
    }),
    // What keeps coming back faulty, said on an order form.
    oftenFaulty: createFetchOftenFaulty({
      baseUrl: apiBaseUrl(),
      deviceToken: () => keystore.loadDeviceToken(),
      personSession: (userId) => app.person.sessionFor(userId),
    }),
    // What spending an amount would do to Perkiraan uang.
    checkSpend: createFetchSpendCheck({
      baseUrl: apiBaseUrl(),
      deviceToken: () => keystore.loadDeviceToken(),
      personSession: (userId) => app.person.sessionFor(userId),
    }),
    // And a store cost's receipt, with the categories it may suggest.
    readReceipt: createFetchReceiptReader({
      sendPhoto,
      baseUrl: apiBaseUrl(),
      deviceToken: () => keystore.loadDeviceToken(),
      personSession: (userId) => app.person.sessionFor(userId),
    }),
    // And the shop's own price list, into the price list's rows.
    readPriceList: createFetchPriceListReader({
      sendPhoto,
      baseUrl: apiBaseUrl(),
      deviceToken: () => keystore.loadDeviceToken(),
      personSession: (userId) => app.person.sessionFor(userId),
    }),
    // The store's WhatsApp number and this month's cost, read live as the person.
    automaticStatus: createFetchAutomaticStatus({
      baseUrl: apiBaseUrl(),
      deviceToken: () => keystore.loadDeviceToken(),
      personSession: (userId) => app.person.sessionFor(userId),
    }),
    // What a servisan's customer wrote back on WhatsApp, read live as the person.
    customerReplies: createFetchCustomerReplies({
      baseUrl: apiBaseUrl(),
      deviceToken: () => keystore.loadDeviceToken(),
      personSession: (userId) => app.person.sessionFor(userId),
    }),
    whatsAppNumber: createFetchWhatsAppNumber({
      baseUrl: apiBaseUrl(),
      deviceToken: () => keystore.loadDeviceToken(),
      personSession: (userId) => app.person.sessionFor(userId),
    }),
    // A handover photo held against the intake photo, before the phone leaves.
    checkHandoverPhoto: createFetchHandoverPhotoCheck({
      sendPhoto,
      baseUrl: apiBaseUrl(),
      deviceToken: () => keystore.loadDeviceToken(),
      personSession: (userId) => app.person.sessionFor(userId),
    }),
    readOrder: createFetchOrderReader({
      sendPhoto,
      baseUrl: apiBaseUrl(),
      deviceToken: () => keystore.loadDeviceToken(),
      personSession: (userId) => app.person.sessionFor(userId),
    }),
    statusSite: apiBaseUrl(),
    location: expoLocationAccess,
  });
}

/**
 * THE PUSH-TOKEN REGISTRATION PORTS (api/04-push §2) — bound to the native seams `registration.ts`
 * leaves to the composition root: `getExpoPushTokenAsync` (native, inside `registration.ts`), the
 * `POST /v1/push/tokens` transport (device bearer, read per call from SecureStore), and the
 * last-registered value in plain local storage.
 *
 * The last-registered token lives in the SHARED prefs file `fileLocaleStore` owns (07-i18n §1.2's
 * "plain local storage") rather than a second file store (§2.8 — one implementation): it is unsigned
 * UI state, not a secret, so it does NOT belong behind the SecureStore keystore (which owns exactly the
 * two credentials of api/02-auth §3). `null` for an unenrolled device (no `deviceId`, no bearer) or an
 * absent EAS project id (`pushProjectId` is `null` without `EXPO_PUBLIC_PROJECT_ID`) — either way `Root`
 * simply does not register, and the boot is unaffected (push is best-effort, §1).
 */
function createPushRegistration(
  app: Bootstrapped,
  actingUserId: string | null,
): PushRegistrationPorts | undefined {
  const projectId = pushProjectId(process.env['EXPO_PUBLIC_PROJECT_ID']);
  if (projectId === null || app.deviceId === null) return undefined;
  const keystore = new SecureStoreKeyStore();
  const postToken = createFetchPushTransport({
    baseUrl: apiBaseUrl(),
    deviceId: app.deviceId,
    deviceToken: () => keystore.loadDeviceToken(),
    personSession: (userId) => app.person.sessionFor(userId),
  });
  return {
    projectId,
    readLastRegistered: () => fileLocaleStore.read(PUSH_LAST_REGISTERED_KEY),
    writeLastRegistered: (token) => fileLocaleStore.write(PUSH_LAST_REGISTERED_KEY, token),
    now: systemClock.now,
    postToken: (expoPushToken, phone) => postToken(expoPushToken, actingUserId, phone),
    phone: async () => ({
      platform: expoNotices.os,
      chatTone: await notices.tone(),
      personalUserId: await readPersonalUserId(app.db.db),
    }),
    // The server sends to the new tone's channel now, so the older ones can go.
    onRegistered: () => void notices.prepare(),
    // Best-effort diagnostics through the app's ONE client channel (§2.8), never a bare console: a
    // token that could not be acquired or POSTed is expected offline, and must not surface as an error.
    onError: (error) =>
      consoleDiagnostics.warn('push token registration failed', {
        error: error instanceof Error ? error.message : String(error),
      }),
  };
}

/** THE NOTIFICATION-TAP SEAM (api/04-push §4/§6): `src/push/tap-source.ts` over the native module. */
const expoPushRouter = createPushRouter(Notifications);

// Without a handler the system shows nothing while the app is in front.
Notifications.setNotificationHandler({
  handleNotification: (notification) => {
    const { identifier, content } = notification.request;
    const shown = showsInFront(content.data);
    // Put up by the app itself: the same message again, or a note, which made its sound already.
    const own = isOwnNotice(identifier);
    if (!own && ticksInFront(content.data)) tick();
    return Promise.resolve({
      shouldShowBanner: shown && !own,
      shouldShowList: shown,
      shouldPlaySound: shown && !own,
      // Read as it came, its number is out of date.
      shouldSetBadge: Platform.OS === 'ios' && !ticksInFront(content.data),
    });
  },
});

/**
 * THE NOTIFICATION PERMISSION SEAM (`src/push/permission.ts`), bound over `expo-notifications` here
 * like the tap router. The "already asked" flag shares the prefs file the push token uses: UI state,
 * not a secret.
 */
const NOTIFICATIONS_ASKED_KEY = 'bolusi.notifications_asked';

const expoNotificationPermission: NotificationPermissionPort = {
  async status() {
    const { granted, canAskAgain } = await Notifications.getPermissionsAsync();
    return { granted, canAskAgain };
  },
  async request() {
    await Notifications.requestPermissionsAsync();
  },
  readAsked: async () => (await fileLocaleStore.read(NOTIFICATIONS_ASKED_KEY)) !== null,
  writeAsked: () => fileLocaleStore.write(NOTIFICATIONS_ASKED_KEY, '1'),
};

/**
 * Root's props, built ONCE. `Bootstrapped` calls `Root(...)` as a function, so Root's hooks run in
 * this component and every prop built inline was a new object on every render. A seam that keys an
 * effect then re-fired it on every render: a fresh `capturePlatform` rebuilt the capture callbacks,
 * which rebuilt the signed-in user's screens, which rendered again, forever (the idle Servisan
 * board at 120% CPU, October 2026; task 201's blank screen was the same churn on `readDeviceInfo`).
 * Built on the first render and kept, every identity holds for the app's life. (First render, not
 * module load: a build missing its API URL still fails where it always did, after the background
 * tasks above are registered.)
 */
let rootProps: RootProps | null = null;

/** How fast voice notes play on this phone, whoever holds it. */
const VOICE_RATE_KEY = 'voiceRate';

function buildRootProps(): RootProps {
  clearHeldVoice();
  const voiceDeck = hushable(createNativeVoiceDeck());
  const useVoiceRecorder = (): VoiceRecorder | undefined => {
    const recorder = useNativeVoiceRecorder();
    return useMemo(
      () => (recorder === undefined ? undefined : voiceDeck.quietFor(recorder)),
      [recorder],
    );
  };
  return {
    checkForUpdate: expoUpdatesPort.isEnabled ? () => updateNow(expoUpdatesPort) : undefined,
    onDeviceBlocked: restartAfterBlock,
    boot: foregroundBoot,
    createSync,
    createEnrollment,
    createMedia,
    createSession,
    createNotes,
    createRepair,
    // THE PUSH VERTICAL, CLIENT HALF (api/04-push §2/§4; task 135). `createPushRegistration` returns
    // `undefined` on an unenrolled device or a build with no EAS project id — `Root` then simply does
    // not register (push is best-effort, §1). `expoPushRouter` binds the native tap listener so a
    // notification deep-links into the reachable shell route.
    createPushRegistration,
    // The staff chat as the signed-in person: the server keeps every conversation, this phone a
    // cache of them (sealed, and only on a phone that is one person's own) and what waits to be sent.
    createChat: (app, userId, keepConversations, holdMedia) => {
      const chat = createChatController({
        userId,
        holdMedia,
        transport: createChatTransport({
          baseUrl: apiBaseUrl(),
          deviceToken: () => new SecureStoreKeyStore().loadDeviceToken(),
          personSession,
        })(userId),
        cache: chatCacheOf(app, keepConversations),
        now: () => systemClock.now(),
        newId: createUuidV7Generator({
          now: () => systemClock.now(),
          randomBytes: (n) => quickCryptoPort.randomBytes(n),
        }),
      });
      openChats = {
        userId,
        send: (conversationId, text) => {
          chat.send(conversationId, text);
          return chat.sync();
        },
        read: (conversationId, throughSeq) => {
          chat.markRead(conversationId, throughSeq ?? undefined);
          return chat.sync();
        },
      };
      return chat;
    },
    // Profile photos, fetched as the signed-in person and kept small and sealed on this phone.
    createPersonPhotos: (app, userId, chat) =>
      createPersonPhotos({
        userId,
        store: createPersonPhotoStore(
          {
            baseUrl: apiBaseUrl(),
            deviceToken: () => new SecureStoreKeyStore().loadDeviceToken(),
            personSession,
          },
          userId,
          app.db.db,
        ),
        people: chat,
        now: () => systemClock.now(),
      }),
    personPhotoPicker: expoPersonPhotoPicker,
    notices,
    pushRouter: expoPushRouter,
    notificationPermission: expoNotificationPermission,
    // THE PIN-VERIFIER POST TRANSPORT (api/02-auth §5.4; task 186a-2). Bound here for the same reason
    // `postToken` is: the fetch wire + the SecureStore device bearer, neither Node-safe. `Root` drains
    // it on `onBundleChecked` (every online bundle answer), so a locally-applied PIN change reaches the server and
    // every other device (§5.2). A fresh keystore per call reads the bearer at call time (§7.3).
    uploadPinVerifier: createFetchPinVerifierUpload({
      baseUrl: apiBaseUrl(),
      deviceToken: () => new SecureStoreKeyStore().loadDeviceToken(),
      pinProof: (userId) => foregroundApp?.person.pinProof(userId) ?? Promise.resolve(null),
    }),
    // THE OWNER'S STAFF CALLS (owner decision 2026-10-27): online-only `POST/PATCH /v1/users…` as the
    // signed-in owner, on the same per-call device bearer.
    staffAdmin: createFetchStaffAdmin({
      baseUrl: apiBaseUrl(),
      deviceToken: () => new SecureStoreKeyStore().loadDeviceToken(),
      personSession,
      newId: createUuidV7Generator({
        now: () => systemClock.now(),
        randomBytes: (n) => quickCryptoPort.randomBytes(n),
      }),
    }),
    aiLimits: createFetchAiLimits({
      baseUrl: apiBaseUrl(),
      deviceToken: () => new SecureStoreKeyStore().loadDeviceToken(),
      personSession,
    }),
    newAskId: createUuidV7Generator({
      now: () => systemClock.now(),
      randomBytes: (n) => quickCryptoPort.randomBytes(n),
    }),
    assistant: createFetchAssistant({
      baseUrl: apiBaseUrl(),
      deviceToken: () => new SecureStoreKeyStore().loadDeviceToken(),
      personSession,
    }),
    charts: createFetchCharts({
      baseUrl: apiBaseUrl(),
      deviceToken: () => new SecureStoreKeyStore().loadDeviceToken(),
      personSession,
    }),
    conversations: createFetchConversations({
      baseUrl: apiBaseUrl(),
      deviceToken: () => new SecureStoreKeyStore().loadDeviceToken(),
      personSession,
    }),
    // THE IDLE LOCK'S PLATFORM INPUTS (api/02-auth §6.4; task 133). `appStatePort` is the same native
    // `AppState` binding the sync triggers take (§2.8) and is bound here for the same reason NetInfo
    // is; `systemTimer` is the app's one `setTimeout`. Both are REQUIRED props on `Root`, so a build
    // that fails to supply them does not compile — which is the only reason this composition cannot
    // quietly go missing again the way `ShellSession` did.
    appState: appStatePort,
    timer: systemTimer,
    // THE IN-APP CAMERA'S NATIVE SEAMS (06 §2.1; task 130) — `expo-camera`'s permission call, its
    // `CameraView` and the still renderer, bound at the one site that may import them. Supplying
    // this is what turns the notes editor's attach button from a rejecting stub into a camera, and
    // what gives 06 §7's storage banners their first production render.
    capturePlatform: createExpoCapturePlatform(),
    scanPlatform: createExpoScanPlatform(),
    videoPlatform: createExpoVideoPlatform(),
    useVoiceRecorder,
    fileBase64,
    pickQuestionFile,
    voiceDeck,
    voiceTuning: createVoiceTuning({
      store: {
        read: () => fileLocaleStore.read(VOICE_RATE_KEY),
        write: (value) => fileLocaleStore.write(VOICE_RATE_KEY, value),
      },
      ear: true,
    }),
    lessonVoice: lessonVoice(voiceDeck),
    chatFiles: expoChatFiles,
    chatLocation: expoLocationAccess,
    shareIn: expoShareIn,
    cameraPermission: expoCameraPermission,
    localeStore: fileLocaleStore,
    // Synchronous, so the splash lets go on this frame even while loading keeps the JS thread busy.
    hideSplash: () => {
      try {
        SplashScreen.hide();
      } catch {
        // No splash to hide (already gone): nothing to do.
      }
    },
    // The Settings device block, DERIVED from the booted app's persisted state (task 94) rather than
    // a hardcoded empty literal. This is the only site that knows `platform`/`appVersion` (process
    // facts, not DB values); the deviceId + names come from meta_kv.
    readDeviceInfo: (app) =>
      readDeviceInfo(app, {
        platform: Platform.OS === 'ios' ? 'ios' : 'android',
        appVersion: APP_VERSION,
      }),
  };
}

function Bootstrapped(): React.JSX.Element | null {
  rootProps ??= buildRootProps();
  // Live system insets for the shell, so the header follows the status bar when a tablet turns and
  // the bottom clears this phone's own navigation bar (three buttons or gesture).
  // The font scale redraws every text after a system font size change (packages/ui/src/text.tsx).
  return createElement(
    SafeAreaProvider,
    null,
    createElement(
      MeasuredBottomInset,
      null,
      createElement(FontScaleProvider, null, Root(rootProps)),
    ),
  );
}

// Before the first screen, so a phone held sideways at launch turns upright straight away.
lockPhonesToPortrait();
// The splash stays until the opening cover (BrandIntro) is drawn over it, so no blank frame shows.
void SplashScreen.preventAutoHideAsync().catch(() => {});
// The cover is the splash's exact twin, so the splash goes at once rather than with its default
// 400 ms fade, which kept it on top of the cover's whole intro on Android.
SplashScreen.setOptions({ duration: 0, fade: false });
// A file opened from the chat before leaves no copy behind.
clearSentFiles();
// Over-the-air updates apply on a fresh start or after a long break (src/bootstrap/app-updates.ts).
startAppUpdates({
  updates: expoUpdatesPort,
  appState: appStatePort,
  now: () => Date.now(),
  holds: shareWaits,
  onError: (error) => consoleDiagnostics.warn('app update check failed', { error: String(error) }),
});
registerRootComponent(Bootstrapped);

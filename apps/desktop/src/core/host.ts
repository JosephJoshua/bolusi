// The offline core of the PC app and the web app: the same composition the phone's `Root` makes,
// run in Electron's utility process or a browser tab's worker instead of a React tree. The machine
// underneath comes in as a `CorePlatform`. It boots the encrypted database, enrols the PC, opens PIN
// sessions, runs the sync and media loops and binds the repair module for whoever is signed in.
// The window reaches it only through the calls in `handlers` and the `state` it is sent; the
// database, the keys and the server token never leave this process.

import {
  base64ToBytes,
  bytesToHex,
  changedRemotely,
  createUuidV7Generator,
  deleteMeta,
  DomainError,
  finishDeviceSetup,
  platformModule,
  readDeviceId,
  readDeviceSetupFor,
  readEnrollmentDraft,
  readMeta,
  readSyncState,
  readVisitableStores,
  StaffAdminError,
  type ApprovalPinProof,
  type ClockPort,
  type CommandFrom,
  type CommandIdentity,
  type EnrollTransportPort,
  type LimitAmounts,
  type LocationPort,
  type TimerPort,
  writeMeta,
} from '@bolusi/core';
import { bootstrap, type Bootstrapped } from '@bolusi/device/bootstrap/bootstrap';
import { changeAccountPassword } from '@bolusi/device/bootstrap/account-password';
import {
  keepServerDeviceName,
  readDeviceInfo,
  renameDevice,
} from '@bolusi/device/bootstrap/device-info';
import { drawerChoiceStorage, statementQrisStorage } from '@bolusi/device/bootstrap/drawer-choice';
import {
  createDeviceRequestTransport,
  createEnrollTransport,
  createLoginTransport,
  DeviceRequestWaiting,
  withdrawDeviceRequest,
} from '@bolusi/device/bootstrap/enroll-transport';
import { createAppEnrollment, type AppEnrollment } from '@bolusi/device/bootstrap/enrollment';
import { readSessionIdentity } from '@bolusi/device/bootstrap/notes';
import { withDeadline } from '@bolusi/device/bootstrap/transport';
import { createUserLocaleWriter } from '@bolusi/device/bootstrap/user-locale';
import { createFetchPinVerifierUpload } from '@bolusi/device/bootstrap/pin-verifier-transport';
import {
  bootErasingBlocked,
  createBlockProbe,
  isBlockedSyncState,
} from '@bolusi/device/bootstrap/blocked-wipe';
import { bootWithLocalRecovery } from '@bolusi/device/bootstrap/recovery';
import { bootErasingUnused, recordSignIn } from '@bolusi/device/bootstrap/unused-wipe';
import {
  createSessionRepairRuntime,
  REPAIR_REJECTED_SUBJECTS,
  repairMediaSeamsFor,
} from '@bolusi/device/bootstrap/repair';
import {
  createApprovalPinControls,
  type ApprovalPinControls,
} from '@bolusi/device/bootstrap/approval-pin';
import { createDeviceControls, type DeviceControls } from '@bolusi/device/bootstrap/devices';
import { createAppSession, type AppSessionController } from '@bolusi/device/bootstrap/session';
import {
  createStaffControls,
  type RoleChange,
  type StaffControls,
} from '@bolusi/device/bootstrap/staff';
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
  createFetchHandoverPhotoCheck,
  createFetchPriceListReader,
  createFetchOftenFaulty,
  createFetchSpendCheck,
  createFetchLateDevices,
  createFetchStatementElsewhere,
  createFetchStockElsewhere,
  createFetchReceiptReader,
  createFetchKtpReader,
  createFetchOrderReader,
  type KtpImage,
  createFetchNotaReader,
  type AskSent,
  type VoiceRecording,
} from '@bolusi/device/bootstrap/ai-transport';
import { createAiLimitControls, type AiLimitControls } from '@bolusi/device/bootstrap/ai-limits';
import {
  createAssistantControls,
  createOverviewControls,
  type AssistantControls,
  type OverviewControls,
  type ReportAsk,
} from '@bolusi/device/bootstrap/assistant';
import type { ChatCache } from '@bolusi/device/bootstrap/chat';
import { createChatCache } from '@bolusi/device/bootstrap/chat-cache';
import {
  createPersonPhotoStore,
  type PersonPhotoStore,
} from '@bolusi/device/bootstrap/person-photos';
import { createChatTransport, type ChatTransport } from '@bolusi/device/bootstrap/chat-transport';
import {
  packChatState,
  unpackChatState,
  type ChatKept,
  type PackedChatState,
} from '@bolusi/device/models/chat/pack';
import type { OverviewOpen } from '@bolusi/device/models/assistant/overview';
import type { AiLimitRow } from '@bolusi/device/models/ai-limits/model';
import {
  createFetchAutomaticStatus,
  createFetchCustomerReplies,
  createFetchWhatsAppNumber,
} from '@bolusi/device/bootstrap/whatsapp-transport';
import { createFetchQris } from '@bolusi/device/bootstrap/qris-transport';
import { createFetchStaffAdmin } from '@bolusi/device/bootstrap/staff-transport';
import { resolveShellInputs } from '@bolusi/device/bootstrap/shell-inputs';
import { createSyncClientForApp, type SyncClient } from '@bolusi/device/bootstrap/sync-client';
import {
  NO_SYNC_STATUS_READS,
  markRejectionsHandled,
  readSyncStatusRows,
  type SyncStatusReads,
} from '@bolusi/device/bootstrap/sync-status-reads';
import type { AppStatePort, NetInfoPort } from '@bolusi/device/bootstrap/triggers';
import {
  createMediaClient,
  type DocumentKeeping,
  type VideoKeeping,
  type KeptVoice,
  type MediaClient,
  type VoiceClipBytes,
} from '@bolusi/device/media/client';
import { createFetchMediaTransport } from '@bolusi/device/media/transport';
import { createPhonePhotoLoader } from '@bolusi/device/media/phone-photos';
import type { SignatureStroke, PadSize } from '@bolusi/device/media/signature-png';
import type { DeviceInfo } from '@bolusi/device/models/settings/model';
import type { LoginResult } from '@bolusi/device/models/enrollment/model';
import { systemClock, workClock } from '@bolusi/device/ports/clock';
import { consoleDiagnostics } from '@bolusi/device/ports/diagnostics';
import {
  SecretDbKeyStore,
  heldDecisionsItem,
  SecretKeyStore,
  type SecretsPort,
} from '@bolusi/device/ports/secret-keystores';
import { systemTimer } from '@bolusi/device/ports/timer';
import { createIdleTicker, type IdleTicker } from '@bolusi/device/session/idle-ticker';
import type { UserWorkspace } from '@bolusi/device/state/user-workspaces';
import { DEFAULT_LOCALE, setLocale, type Locale } from '@bolusi/i18n';
import {
  approvalsModule,
  inventoryModule,
  moneyModule,
  payModule,
  salesModule,
  purchasingModule,
} from '@bolusi/modules';
import { QrisError, type QrisPort } from '@bolusi/modules/money';
import { repairModule, type WhatsAppNumberPort } from '@bolusi/modules/repair';
import {
  searchWordsOperations,
  type ThumbnailRef,
  type VideoMediaRef,
  type VisitOutcome,
  type VisitStore,
} from '@bolusi/modules/screen-kit';
import {
  MEDIA_EXTENSION,
  VIDEO_MAX_SIZE_BYTES,
  isVideoMime,
  type AiFindingVerdict,
  type ChartSpec,
  type ChatOverseeSearchAsk,
  type ChatSearchAsk,
  type ChatPresenceRequest,
  type ChatSyncRequest,
  type MonthCloseReq,
  type OverviewPeriod,
  type AheadSettings,
  type TaxSettings,
  type ReportId,
  type HandoffAsk,
  type HandoffPageLabels,
  type MediaRef,
  type QrisChargeBody,
  type AheadSpendReq,
  type StatementElsewhereReq,
  type ReceiptCategoryChoice,
  type Location,
  type MissedRepairVerdict,
  type StoreKind,
  type VideoMime,
  zLocation,
} from '@bolusi/schemas';

import type { Handlers, PlainAnswers } from '../main/rpc.js';
import {
  actingDeviceAdmin,
  actingDeviceBlocker,
  actingSession,
  actingStaffAdmin,
  chatKeeping,
  readForActing,
} from './acting.js';
import type {
  AskProgress,
  CoreState,
  CoreVideoLoad,
  CoreVideoOutcome,
  DeviceRequestView,
  HandoffEvent,
  RepairChange,
  SessionView,
  SignOutOutcome,
  WebPushKeyOutcome,
  WebPushSaveOutcome,
  WebPushSubscription,
} from './api.js';
import { createHandoffClient } from './handoff.js';
import { colleaguePermissions, heldPermissions } from './permissions.js';
import { initCoreI18n, loadDeviceLocale, saveDeviceLocale, selectableLocale } from './i18n.js';

/** The repair runtime the core builds for whoever is signed in. */
type RepairRuntime = ReturnType<typeof createSessionRepairRuntime>;
type InventoryRuntime = NonNullable<RepairRuntime['inventory']>;
type PurchasingRuntime = NonNullable<RepairRuntime['purchasing']>;
type PayPort = NonNullable<RepairRuntime['pay']>;
type SalesPort = NonNullable<RepairRuntime['sales']>;

import { createMediaFiles, createPhonePhotoFiles, fileDataUri } from './media-files.js';
import type { CorePlatform } from './platform.js';

export interface CoreHostDeps {
  /** The machine underneath: database, files, crypto, socket. */
  readonly platform: CorePlatform;
  /** The server, no trailing slash. */
  readonly apiBaseUrl: string;
  readonly appVersion: string;
  /** The sealed secret store in the main process. */
  readonly secrets: SecretsPort;
  readonly netInfo: NetInfoPort;
  readonly appState: AppStatePort;
  readonly clock?: ClockPort;
  readonly timer?: TimerPort;
  readonly fetchImpl?: typeof fetch;
  /** Clear what the window's browser engine cached (main owns it), when a blocked PC is erased. */
  readonly clearWebData?: () => Promise<void>;
  /**
   * Restart the core: it learnt the PC is blocked (the start erases it), or a personal device was
   * signed out and erased.
   */
  readonly onBlocked?: () => void;
}

export interface CoreHost<M extends string = string> {
  /** The calls the window may make, by name. */
  readonly handlers: Readonly<Record<M, Handlers[string]>>;
  start(): Promise<void>;
  state(): CoreState;
  /** Fires with every new state; returns the unsubscribe. */
  onState(listener: (state: CoreState) => void): () => void;
  /** Sync now (the PC woke up, or someone asked). */
  requestSync(): void;
  /**
   * Resolves once the sync running now, and the one it chains for a request made meanwhile, ends,
   * and the signed-in person's store has pulled after it (a cycle only starts that pull).
   */
  syncSettled(): Promise<void>;
  /**
   * Fires when a repair read may have changed (the live-query signal), naming the record when the
   * change came from another device so the window can let it glow.
   */
  onRepairChanged(listener: (change: RepairChange | null) => void): () => void;
  /** Fires with what the paired phone did (the phone handoff). */
  onHandoff(listener: (event: HandoffEvent) => void): () => void;
  /** Fires as a Tanya AI question asked with an id is answered; returns the unsubscribe. */
  onAskProgress(listener: (progress: AskProgress) => void): () => void;
  stop(): Promise<void>;
}

/** A place older than this no longer says where the work happened. */
const PLACE_KEPT_MS = 60_000;

/**
 * A query or command named by the window. Only the module's own names run; the input itself is
 * checked by the runtime's strict schema, as for any caller.
 */
function knownName(operations: object, name: string): string {
  if (!Object.hasOwn(operations, name)) {
    throw new DomainError('VALIDATION_FAILED', { operation: name });
  }
  return name;
}

/** The port's typed `query`/`run`, called with a name and input that crossed the process boundary. */
function untyped(
  call: unknown,
): (name: string, input: unknown, from?: CommandFrom) => Promise<unknown> {
  return call as (name: string, input: unknown, from?: CommandFrom) => Promise<unknown>;
}

/** A form's Tanya AI origin as it crossed the process boundary: a turn id, or nothing. */
function commandFrom(from: unknown): CommandFrom | undefined {
  if (from === undefined || from === null) return undefined;
  const turnId = (from as { aiTurnId?: unknown }).aiTurnId;
  if (typeof turnId !== 'string' || !/^[0-9a-f-]{36}$/i.test(turnId)) {
    throw new DomainError('VALIDATION_FAILED', { field: 'from' });
  }
  return { aiTurnId: turnId };
}

function warn(message: string, error: unknown): void {
  consoleDiagnostics.warn(message, {
    error: error instanceof Error ? error.message : String(error),
  });
}

/** The browser a person asked an owner for, while it waits (`meta_kv`). */
const ASKED_BROWSER_META_KEY = 'auth.askedBrowser';
/** How often a waiting browser looks whether an owner decided. */
const ASK_POLL_MS = 15_000;
/** How long leaving waits for the server before it says there is no internet. */
const LEAVE_TIMEOUT_MS = 15_000;

interface AskedBrowser {
  readonly tenantId: string;
  readonly tenantName: string;
  readonly user: { readonly id: string; readonly name: string };
  readonly storeId: string;
  readonly storeName: string;
  readonly deviceName: string;
}

function parseAskedBrowser(raw: string | null): AskedBrowser | null {
  if (raw === null) return null;
  try {
    return JSON.parse(raw) as AskedBrowser;
  } catch {
    return null;
  }
}

/** The host typed by the names it answers, and no more of its handlers' types than that. */
const namedHost = <M extends string>(host: CoreHost<M>): CoreHost<M> => host;

/** Every call the window may make: one the host does not answer does not compile there. */
export type CoreMethod = keyof ReturnType<typeof createCoreHost>['handlers'];

export function createCoreHost(deps: CoreHostDeps) {
  initCoreI18n();
  const clock = deps.clock ?? systemClock;
  // The runtime stamps work with the server's time carried forward (ports/clock.ts).
  const workTime = deps.clock ?? workClock;
  const timer = deps.timer ?? systemTimer;
  const { platform } = deps;
  const crypto = platform.crypto;
  const fetchOptions = deps.fetchImpl === undefined ? {} : { fetchImpl: deps.fetchImpl };
  const newId = createUuidV7Generator({
    now: () => clock.now(),
    randomBytes: (n) => crypto.randomBytes(n),
  });
  const dbKeyStore = new SecretDbKeyStore(deps.secrets, crypto);
  // ONE keystore for enrolment and the runtime's signing key: the seed enrolment caches is the
  // seed the genesis and every later op are signed with.
  const keystore = new SecretKeyStore(deps.secrets);
  const loadDeviceToken = (): Promise<string | null> => keystore.loadDeviceToken();
  /**
   * A call to the server as this personal device, for its signed-in person: the response, or
   * `offline` when the server could not be reached and `failed` with no registration to send.
   */
  async function deviceRequest(
    userId: string,
    method: 'GET' | 'PUT' | 'DELETE',
    path: string,
    body?: unknown,
  ): Promise<Response | 'offline' | 'failed'> {
    if (platform.personal === null || signedInUserId() !== userId) {
      throw new DomainError('PERMISSION_DENIED');
    }
    const token = await loadDeviceToken();
    if (token === null) return 'failed';
    try {
      return await (deps.fetchImpl ?? fetch)(`${deps.apiBaseUrl}${path}`, {
        method,
        headers: {
          Authorization: `Bearer ${token}`,
          ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
    } catch {
      return 'offline';
    }
  }
  const mediaFiles = createMediaFiles(platform.files, platform.aead, platform.sha256, () =>
    dbKeyStore.getDatabaseEncryptionKey(),
  );
  const loadModelPhotoPath = createPhonePhotoLoader({
    baseUrl: deps.apiBaseUrl,
    deviceToken: loadDeviceToken,
    sha256Hex: (bytes) => bytesToHex(crypto.sha256(bytes)),
    files: createPhonePhotoFiles(platform.files),
    ...fetchOptions,
  });
  // The online calls act as the signed-in person, whom the server takes only on proof it checked
  // their PIN itself (server auth/acting-user.ts): their person session, opened on demand.
  const personSession = (userId: string): Promise<string | null> =>
    app?.person.sessionFor(userId) ?? Promise.resolve(null);
  const uploadPinVerifier = createFetchPinVerifierUpload({
    baseUrl: deps.apiBaseUrl,
    deviceToken: loadDeviceToken,
    pinProof: (userId) => app?.person.pinProof(userId) ?? Promise.resolve(null),
  });
  const staffAdmin = createFetchStaffAdmin({
    baseUrl: deps.apiBaseUrl,
    newId,
    deviceToken: loadDeviceToken,
    personSession,
    ...fetchOptions,
  });
  const charts = createFetchCharts({
    baseUrl: deps.apiBaseUrl,
    deviceToken: loadDeviceToken,
    personSession,
    ...fetchOptions,
  });
  const conversations = createFetchConversations({
    baseUrl: deps.apiBaseUrl,
    deviceToken: loadDeviceToken,
    personSession,
    ...fetchOptions,
  });
  const chatTransport = createChatTransport({
    baseUrl: deps.apiBaseUrl,
    deviceToken: loadDeviceToken,
    personSession,
    ...fetchOptions,
  });
  const assistant = createFetchAssistant({
    baseUrl: deps.apiBaseUrl,
    deviceToken: loadDeviceToken,
    personSession,
    ...fetchOptions,
  });
  const aiLimits = createFetchAiLimits({
    baseUrl: deps.apiBaseUrl,
    deviceToken: loadDeviceToken,
    personSession,
    ...fetchOptions,
  });
  // Read at call time: the media client starts after enrolment.
  const sendPhoto = (mediaId: string): Promise<void> =>
    media?.sendForReading(mediaId) ?? Promise.resolve();
  const notaReaderFor = createFetchNotaReader({
    sendPhoto,
    baseUrl: deps.apiBaseUrl,
    deviceToken: loadDeviceToken,
    personSession,
    ...fetchOptions,
  });
  const priceListReaderFor = createFetchPriceListReader({
    sendPhoto,
    baseUrl: deps.apiBaseUrl,
    deviceToken: loadDeviceToken,
    personSession,
    ...fetchOptions,
  });
  const automaticStatusFor = createFetchAutomaticStatus({
    baseUrl: deps.apiBaseUrl,
    deviceToken: loadDeviceToken,
    personSession,
    ...fetchOptions,
  });
  const customerRepliesFor = createFetchCustomerReplies({
    baseUrl: deps.apiBaseUrl,
    deviceToken: loadDeviceToken,
    personSession,
    ...fetchOptions,
  });
  const whatsAppNumberFor = createFetchWhatsAppNumber({
    baseUrl: deps.apiBaseUrl,
    deviceToken: loadDeviceToken,
    personSession,
    ...fetchOptions,
  });
  const handoverPhotoCheckFor = createFetchHandoverPhotoCheck({
    sendPhoto,
    baseUrl: deps.apiBaseUrl,
    deviceToken: loadDeviceToken,
    personSession,
    ...fetchOptions,
  });
  const countSheetReaderFor = createFetchCountSheetReader({
    sendPhoto,
    baseUrl: deps.apiBaseUrl,
    deviceToken: loadDeviceToken,
    personSession,
    ...fetchOptions,
  });
  const stockElsewhereFor = createFetchStockElsewhere({
    baseUrl: deps.apiBaseUrl,
    deviceToken: loadDeviceToken,
    personSession,
    ...fetchOptions,
  });
  const lateDevicesFor = createFetchLateDevices({
    baseUrl: deps.apiBaseUrl,
    deviceToken: loadDeviceToken,
    personSession,
    ...fetchOptions,
  });
  const statementElsewhereFor = createFetchStatementElsewhere({
    baseUrl: deps.apiBaseUrl,
    deviceToken: loadDeviceToken,
    personSession,
    ...fetchOptions,
  });
  const oftenFaultyFor = createFetchOftenFaulty({
    baseUrl: deps.apiBaseUrl,
    deviceToken: loadDeviceToken,
    personSession,
    ...fetchOptions,
  });
  const spendCheckFor = createFetchSpendCheck({
    baseUrl: deps.apiBaseUrl,
    deviceToken: loadDeviceToken,
    personSession,
    ...fetchOptions,
  });
  const orderReaderFor = createFetchOrderReader({
    sendPhoto,
    baseUrl: deps.apiBaseUrl,
    deviceToken: loadDeviceToken,
    personSession,
    ...fetchOptions,
  });
  const ktpReaderFor = createFetchKtpReader({
    baseUrl: deps.apiBaseUrl,
    deviceToken: loadDeviceToken,
    personSession,
    ...fetchOptions,
  });
  const receiptReaderFor = createFetchReceiptReader({
    sendPhoto,
    baseUrl: deps.apiBaseUrl,
    deviceToken: loadDeviceToken,
    personSession,
    ...fetchOptions,
  });
  const qrisFor = createFetchQris({
    baseUrl: deps.apiBaseUrl,
    deviceToken: loadDeviceToken,
    personSession,
    ...fetchOptions,
  });
  const ownPayFor = createFetchOwnPay({
    baseUrl: deps.apiBaseUrl,
    deviceToken: loadDeviceToken,
    personSession,
    ...fetchOptions,
  });
  const elsewhereDaysFor = createFetchElsewhereDays({
    baseUrl: deps.apiBaseUrl,
    deviceToken: loadDeviceToken,
    personSession,
    ...fetchOptions,
  });

  let app: Bootstrapped | null = null;
  let chatCaches: ChatCache | null = null;
  /** Whose chats were last read here. */
  let chatKeeper: string | null = null;
  let enrollment: AppEnrollment | null = null;
  let session: AppSessionController | null = null;
  let sync: SyncClient | null = null;
  let media: MediaClient | null = null;
  let ticker: IdleTicker | null = null;
  let deviceInfo: DeviceInfo | null = null;
  /** The owner this PC's first-run setup waits for (core device-setup.ts), or null. */
  let setupFor: string | null = null;
  let syncReads: SyncStatusReads = NO_SYNC_STATUS_READS;
  let bootError: string | null = null;
  /** The language this PC shows; read from its database at boot. */
  let locale: Locale = DEFAULT_LOCALE;
  // A counter PC has no GPS: only a phone's browser says where it is (`device.place`).
  let lastPlace: { readonly fix: Location; readonly at: number } | null = null;
  const place: LocationPort = {
    getBestFix: () =>
      lastPlace !== null && Math.abs(clock.now() - lastPlace.at) <= PLACE_KEPT_MS
        ? lastPlace.fix
        : null,
  };
  let stopped = false;
  /** The owner's login, kept here so the control-session token never reaches the window. */
  let heldLogin: LoginResult | null = null;
  /**
   * A browser asked for and waiting for an owner (someone who may not register one): what it asked,
   * kept in `meta_kv` so a reload keeps waiting, and how it stands. Null otherwise.
   */
  let asked: AskedBrowser | null = null;
  let askedStatus: DeviceRequestView['status'] = 'pending';
  let askTimer: ReturnType<typeof setTimeout> | null = null;
  /** The repair surface for whoever is signed in; rebuilt on a switch or when media lands. */
  let repair: {
    readonly userId: string;
    readonly identity: CommandIdentity;
    readonly runtime: RepairRuntime;
  } | null = null;
  /**
   * A store visit (owner decision 2026-12-09): the other stores the person signed in may open here,
   * and the one open, with the repair surface acting there. It ends with the person's store under
   * it (sign-out, switch, lock), which `activeVisit` notices.
   */
  let visitable: { readonly userId: string; readonly stores: readonly VisitStore[] } | null = null;
  let visit: {
    readonly userId: string;
    readonly store: VisitStore;
    readonly runtime: RepairRuntime;
  } | null = null;
  const cleanups: (() => void)[] = [];
  /** What the session and the loops subscribed; a re-enrolment drops them with the services. */
  const serviceCleanups: (() => void)[] = [];
  // Bumped by `stopServices`: a start still awaiting when the services stop must not install itself.
  let generation = 0;

  const stateListeners = new Set<(state: CoreState) => void>();
  const repairListeners = new Set<(change: RepairChange | null) => void>();
  const handoffListeners = new Set<(event: HandoffEvent) => void>();
  const askListeners = new Set<(progress: AskProgress) => void>();
  // Questions being answered, by the window's id for them, so the window can stop one.
  const asking = new Map<string, AbortController>();
  // The phone handoff talks to the server with this PC's token, so it lives here; the window gets
  // ids and what the phone sent, and keeps that through `media.*` like its own capture.
  const handoff = createHandoffClient({
    baseUrl: deps.apiBaseUrl,
    deviceToken: loadDeviceToken,
    emit: (event) => {
      for (const listener of handoffListeners) listener(event);
    },
    ...fetchOptions,
  });
  let current: CoreState = {
    phase: 'booting',
    bootError: null,
    device: 'unenrolled',
    deviceInfo: null,
    setupFor: null,
    session: null,
    sync: null,
    statusSite: deps.apiBaseUrl,
    locale: DEFAULT_LOCALE,
    platform: platform.kind,
    request: null,
  };

  // Many changes land together (a pull applies ops one by one), so the window gets one state per
  // turn of the event loop, not one per change.
  let emitQueued = false;
  const emit = (): void => {
    if (emitQueued) return;
    emitQueued = true;
    queueMicrotask(() => {
      emitQueued = false;
      current = computeState();
      for (const listener of stateListeners) listener(current);
      if (!blockedSeen && sync !== null && isBlockedSyncState(sync.syncState())) {
        blockedSeen = true;
        deps.onBlocked?.();
      }
    });
  };
  /** Once per run, and not for a block the start already knew: the restart is asked for once. */
  let blockedSeen = false;

  function sessionView(): SessionView | null {
    if (session === null) return null;
    const snapshot = session.snapshot();
    const users = snapshot.users ?? [];
    const pinRows = Object.fromEntries(users.map((user) => [user.id, session!.pinRow(user.id)]));
    const active = snapshot.session;
    const repairRuntime = activeRepair();
    const permissions =
      repairRuntime === null
        ? []
        : heldPermissions((permission) => repairRuntime.hasPermission(permission));
    const limits =
      repairRuntime === null
        ? {}
        : Object.fromEntries(
            // Every one held, also one a store visit does not offer: approving still counts it.
            heldPermissions((permission) => repairRuntime.limitOf(permission) !== 0).map(
              (permission) => [permission, repairRuntime.limitOf(permission)],
            ),
          );
    return {
      active,
      users: snapshot.users,
      usersError: snapshot.usersError,
      names: snapshot.names,
      pinRows,
      locked: snapshot.locked,
      lockReason: snapshot.lockReason,
      removedName: snapshot.removedName,
      workspace: snapshot.workspace,
      deviceDrafts: snapshot.deviceDrafts,
      canUnlock: snapshot.canUnlock,
      canReset: snapshot.canReset,
      canManageStaff: snapshot.canManageStaff,
      canSetLimits: snapshot.canSetLimits,
      canAskAi: snapshot.canAskAi,
      canSeeOverview: snapshot.canSeeOverview,
      canRenameDevice: snapshot.canRenameDevice,
      canBlockDevices: snapshot.canBlockDevices,
      tenantAdmin: snapshot.tenantAdmin,
      personal: platform.personal !== null,
      makesDecisions: snapshot.makesDecisions,
      stores: storesView(),
      rightsRead: repairRuntime !== null,
      permissions,
      colleaguePermissions:
        repairRuntime === null
          ? {}
          : colleaguePermissions(snapshot.names, (id, permission) =>
              repairRuntime.colleagueHasPermission(id, permission),
            ),
      limits,
    };
  }

  function computeState(): CoreState {
    if (app === null) {
      return { ...current, phase: bootError === null ? 'booting' : 'failed', bootError };
    }
    const shell = resolveShellInputs(app, sync, clock.now(), syncReads);
    return {
      phase: 'ready',
      bootError: null,
      device: shell.device,
      deviceInfo,
      setupFor,
      session: sessionView(),
      sync: shell.sync,
      statusSite: deps.apiBaseUrl,
      locale,
      platform: platform.kind,
      request:
        asked === null || app.deviceId !== null
          ? null
          : { storeName: asked.storeName, status: askedStatus },
    };
  }

  /** Who is signed in now, or null while nobody is or the screen is locked. */
  function signedInUserId(): string | null {
    const snapshot = session?.snapshot();
    if (snapshot === undefined || snapshot.locked) return null;
    return snapshot.session?.userId ?? null;
  }

  /** The repair runtime for the user signed in now, or null with nobody signed in. */
  function activeRepair(): RepairRuntime | null {
    const active = session?.snapshot().session ?? null;
    if (active === null || session?.snapshot().locked === true) return null;
    const visiting = activeVisit();
    if (visiting !== null && visiting.userId === active.userId) return visiting.runtime;
    return repair !== null && repair.userId === active.userId ? repair.runtime : null;
  }

  /** The store visit still open: the person's store under it is the visited store's. */
  function activeVisit(): typeof visit {
    if (visit !== null && app?.person.visiting()?.storeId !== visit.store.id) visit = null;
    return visit;
  }

  /** The switch the window draws: this PC's store, the one open, and the others to open. */
  function storesView(): SessionView['stores'] {
    const active = session?.snapshot().session ?? null;
    if (
      active === null ||
      repair === null ||
      repair.userId !== active.userId ||
      repair.identity.storeId === null ||
      deviceInfo === null ||
      visitable === null ||
      visitable.userId !== active.userId
    ) {
      return null;
    }
    const visiting = activeVisit();
    return {
      home: { id: repair.identity.storeId, name: deviceInfo.storeName },
      visiting: visiting !== null && visiting.userId === active.userId ? visiting.store : null,
      others: visitable.stores,
    };
  }

  /** Rebuild the repair runtime for whoever is signed in now. Run unawaited, so it never rejects. */
  async function bindRepair(): Promise<void> {
    try {
      const active = session?.snapshot().session ?? null;
      if (app === null || enrollment === null || active === null) {
        repair = null;
        return;
      }
      if (repair?.userId === active.userId) return;
      const booted = app;
      const enroll = enrollment;
      const identity = await readForActing(
        () => session,
        active.userId,
        (userId) => readSessionIdentity(booted, userId),
      );
      // Dropped when someone else signed in or the PC was re-registered while the read ran; the
      // change that did it has already asked for a fresh bind.
      if (identity === null || app !== booted || enrollment !== enroll) return;
      if (repair?.userId === active.userId) return;
      repair = { userId: active.userId, identity, runtime: buildRepair(booted, enroll, identity) };
      visit = null;
      visitable = {
        userId: active.userId,
        stores: await readVisitableStores(booted.db.db, active.userId),
      };
      emit();
    } catch (error) {
      warn('repair runtime could not be built', error);
    }
  }

  function buildRepair(
    booted: Bootstrapped,
    enroll: AppEnrollment,
    identity: CommandIdentity,
    visited?: VisitStore,
  ): RepairRuntime {
    // The window owns the camera, the signature pad and the print dialog; their results come back
    // through `media.*` and the window's own printing, so these seams are never called here.
    const windowOnly = (): Promise<never> =>
      Promise.reject(new Error('capture runs in the window on a PC'));
    return createSessionRepairRuntime({
      app: booted,
      runtime: enroll.runtime,
      identity,
      media: repairMediaSeamsFor(media, {
        capturePhoto: windowOnly,
        captureSignature: windowOnly,
        loadModelPhoto: async (photo) => {
          const path = await loadModelPhotoPath(photo);
          return path === null ? null : fileDataUri(platform.files, path);
        },
      }),
      print: {
        print: () => Promise.reject(new Error('printing runs in the window on a PC')),
        sharePdf: () => Promise.reject(new Error('printing runs in the window on a PC')),
        // A PC's thumbnails are already `data:` URIs.
        readBase64: (uri) => Promise.resolve(uri.slice(uri.indexOf(',') + 1)),
      },
      qris: qrisFor,
      ownPay: ownPayFor,
      elsewhereDays: elsewhereDaysFor,
      readNota: notaReaderFor,
      readCountSheet: countSheetReaderFor,
      stockElsewhere: stockElsewhereFor,
      lateDevices: lateDevicesFor,
      statementElsewhere: statementElsewhereFor,
      oftenFaulty: oftenFaultyFor,
      checkSpend: spendCheckFor,
      readReceipt: receiptReaderFor,
      readPriceList: priceListReaderFor,
      automaticStatus: automaticStatusFor,
      customerReplies: customerRepliesFor,
      whatsAppNumber: whatsAppNumberFor,
      checkHandoverPhoto: handoverPhotoCheckFor,
      readOrder: orderReaderFor,
      statusSite: deps.apiBaseUrl,
      ...(visited === undefined ? {} : { visit: visited }),
    });
  }

  /**
   * The repair runtime a window call runs on. The window names the user it was built for, and a call
   * made for anyone but the person signed in now is refused: a screen left over from before a switch
   * must never write as the next person.
   */
  function repairFor(userId: string): RepairRuntime {
    const runtime = activeRepair();
    if (runtime === null || runtime.userId !== userId) throw new DomainError('NOT_AUTHENTICATED');
    return runtime;
  }

  /** QRIS for the person signed in now; a call for anyone else is refused like a repair call. */
  function numberOf(userId: string): WhatsAppNumberPort {
    const port = repairFor(userId).whatsAppNumber;
    if (port === undefined) throw new Error('this session is at no store');
    return port;
  }

  function qrisOf(userId: string): QrisPort {
    const port = repairFor(userId).money.qris;
    if (port === undefined) throw new QrisError('unavailable');
    return port;
  }

  function inventoryFor(userId: string): InventoryRuntime {
    const inventory = repairFor(userId).inventory;
    if (inventory === undefined) throw new Error('stock is not running on this PC');
    return inventory;
  }

  function conflictsFor(userId: string): NonNullable<RepairRuntime['conflicts']> {
    const conflicts = repairFor(userId).conflicts;
    if (conflicts === undefined) throw new Error('conflicts are not read on this PC');
    return conflicts;
  }

  function purchasingFor(userId: string): PurchasingRuntime {
    const purchasing = repairFor(userId).purchasing;
    if (purchasing === undefined) throw new Error('buying is not running on this PC');
    return purchasing;
  }

  function salesFor(userId: string): SalesPort {
    const sales = repairFor(userId).sales;
    if (sales === undefined) throw new Error('sales is not running on this PC');
    return sales;
  }

  function payFor(userId: string): PayPort {
    const pay = repairFor(userId).pay;
    if (pay === undefined) throw new Error('pay is not running on this PC');
    return pay;
  }

  /** Who a photo or signature from the window is stamped with: the person signed in now. */
  function captureFor(userId: string): { identity: CommandIdentity; client: MediaClient } {
    repairFor(userId);
    if (media === null || repair === null) throw new Error('media is not running on this PC yet');
    return { identity: repair.identity, client: media };
  }

  function requireSession(): AppSessionController {
    if (session === null) throw new DomainError('NOT_AUTHENTICATED');
    return session;
  }

  /**
   * "Karyawan" as the person signed in now, the phone's composition: each change is a server call
   * as them, then a sync so this PC's directory holds the server's answer before the window reads
   * it again.
   */
  function staffFor(userId: string): StaffControls {
    const current = actingStaffAdmin(session, userId);
    return createStaffControls({
      port: staffAdmin,
      tenantAdmin: current.snapshot().tenantAdmin,
      canSetLimits: current.snapshot().canSetLimits,
      load: () => current.listStaff(),
      loadStores: () => current.listStores(),
      loadIdleLock: () => current.idleLockSetting(),
      context: () => current.staffContext(),
      refreshDirectory: async () => {
        await sync?.refreshDirectory();
      },
    });
  }

  /** "Perangkat" as the person signed in now, the phone's composition. */
  function devicesFor(userId: string): DeviceControls {
    const current = actingDeviceBlocker(session, userId);
    const deviceId = app?.deviceId ?? null;
    if (deviceId === null) throw new DomainError('NOT_AUTHENTICATED');
    return createDeviceControls({
      port: staffAdmin,
      session: current,
      thisDeviceId: deviceId,
      // A personal browser signs out instead.
      leaving:
        platform.personal === null && app !== null && sync !== null
          ? {
              db: app.db,
              syncNow: () => sync?.syncNow() ?? Promise.resolve('NOT_READY'),
              restart: () => deps.onBlocked?.(),
            }
          : undefined,
      onOwnName: async (name) => {
        const booted = app;
        if (booted === null || !(await keepServerDeviceName(booted, name))) return;
        await rereadDeviceInfo(booted);
        emit();
      },
      now: () => clock.now(),
    });
  }

  /** "Batas biaya AI" as the person signed in now: someone who sets limits. */
  function aiLimitsFor(userId: string): AiLimitControls {
    const current = actingSession(session, userId);
    if (!current.snapshot().canSetLimits) throw new StaffAdminError('denied');
    return createAiLimitControls({ port: aiLimits, session: current });
  }

  /** The staff chat's server calls as the person signed in now; anyone signed in may chat. */
  function chatFor(userId: string): ChatTransport {
    actingSession(session, userId);
    return chatTransport(userId);
  }

  /** Profile photos as the person signed in now. */
  function personPhotosFor(userId: string): PersonPhotoStore {
    actingSession(session, userId);
    if (app === null) throw new DomainError('NOT_AUTHENTICATED');
    return createPersonPhotoStore(
      { baseUrl: deps.apiBaseUrl, deviceToken: loadDeviceToken, personSession, ...fetchOptions },
      userId,
      app.db.db,
    );
  }

  /**
   * Where the person's chats are kept between runs. A shared PC keeps only what waits to be sent;
   * a browser that is one person's own keeps their conversations too, sealed.
   */
  function chatCache(): ChatCache {
    const booted = app;
    if (booted === null) throw new DomainError('NOT_AUTHENTICATED');
    chatCaches ??= createChatCache(booted.db.db, {
      keepConversations: platform.personal !== null,
      now: () => clock.now(),
      transaction: (fn) => booted.db.transaction(() => fn()),
    });
    return chatCaches;
  }

  /** "Tanya AI" as the person signed in now: someone who may ask. */
  function assistantFor(userId: string): AssistantControls {
    const current = actingSession(session, userId);
    if (!current.snapshot().canAskAi) throw new StaffAdminError('denied');
    return createAssistantControls({
      app: 'pc',
      newId,
      port: assistant,
      charts,
      conversations,
      session: current,
    });
  }

  /** Beranda's cards as the person signed in now: someone who may open Beranda. */
  function overviewFor(userId: string): OverviewControls {
    const current = actingSession(session, userId);
    if (!current.snapshot().canSeeOverview) throw new StaffAdminError('denied');
    return createOverviewControls({ charts, session: current });
  }

  /** The approval PIN of the person signed in now. */
  function approvalPinFor(userId: string): ApprovalPinControls {
    return createApprovalPinControls({ port: staffAdmin, session: actingSession(session, userId) });
  }

  /** The PIN session, for a window call made for the person signed in now. */
  const sessionFor = (userId: string): AppSessionController => actingSession(session, userId);

  function requireEnrollment(): AppEnrollment {
    if (enrollment === null) throw new Error('the core has not booted');
    return enrollment;
  }

  // One read at a time; asks during a read fold into one more after it (a first pull writes a lot).
  let reading: Promise<void> | null = null;
  let readAgain = false;
  async function rereadSyncStatus(): Promise<void> {
    if (app === null) return;
    if (reading !== null) {
      readAgain = true;
      return reading;
    }
    const booted = app;
    reading = (async () => {
      do {
        readAgain = false;
        try {
          syncReads = await readSyncStatusRows(
            booted.db.db,
            REPAIR_REJECTED_SUBJECTS,
            signedInUserId(),
          );
          emit();
        } catch (error) {
          warn('sync status read failed', error);
        }
      } while (readAgain);
    })();
    try {
      await reading;
    } finally {
      reading = null;
    }
  }

  /** The database files, removed by both erases below. */
  function removeDatabaseFiles(): void {
    platform.removeDatabase();
  }

  /**
   * Erase everything the app keeps on this PC, for a blocked device (blocked-wipe.ts), in its
   * order: photos, videos and the window's caches, then the PC's own keys and token, then the
   * database files and key. Printer, paper, camera and language settings (device-settings.json) are not data and
   * stay, so the PC is ready again once it is registered.
   */
  async function eraseThisPc(): Promise<void> {
    platform.files.removeAll();
    // The window's caches hold nothing the database does not; a failure there must not stop the
    // erase of the rest.
    await deps.clearWebData?.().catch((error: unknown) => warn('web data not cleared', error));
    await keystore.wipe();
    removeDatabaseFiles();
    await dbKeyStore.wipe();
  }

  /** The start: a blocked PC is erased here, before any screen shows its data. */
  function bootDataLayer(): Promise<Bootstrapped> {
    const personal = platform.personal;
    // A personal device unused for too long is erased first, like a blocked one.
    const boot =
      personal === null
        ? bootRecovering
        : () =>
            bootErasingUnused({
              boot: bootRecovering,
              eraseDevice: eraseThisPc,
              clock,
              forgetAfterMs: personal.forgetAfterUnusedMs,
            });
    return bootErasingBlocked({
      boot,
      probe: createBlockProbe({
        baseUrl: deps.apiBaseUrl,
        deviceToken: loadDeviceToken,
        ...fetchOptions,
      }),
      eraseDevice: eraseThisPc,
      clock,
    });
  }

  /**
   * The owner the first-run setup waits for. Its steps (printer, webcam) are the counter PC's own;
   * a personal browser has none.
   */
  async function setupWaitingFor(booted: Bootstrapped): Promise<string | null> {
    return platform.personal === null ? readDeviceSetupFor(booted.db.db) : null;
  }

  async function bootRecovering(): Promise<Bootstrapped> {
    const location = platform.databaseLocation;
    return bootWithLocalRecovery({
      boot: () =>
        bootstrap({
          driverFactory: platform.driverFactory,
          keyStore: dbKeyStore,
          crypto,
          aead: platform.aead,
          clock,
          databaseLocation: location,
          heldDecisions: heldDecisionsItem(deps.secrets),
        }),
      wipeLocalData: async () => {
        await dbKeyStore.wipe();
        removeDatabaseFiles();
      },
    });
  }

  async function startSession(booted: Bootstrapped, enroll: AppEnrollment): Promise<void> {
    if (session !== null || booted.deviceId === null) return;
    const started = generation;
    await enroll.loadSigningKey();
    const controller = await createAppSession({
      app: booted,
      runtime: enroll.runtime,
      crypto,
      clock,
      idSource: newId,
      ...(platform.personal === null ? {} : { idleLockSeconds: platform.personal.idleLockSeconds }),
    });
    if (controller === null || stopped || started !== generation) return;
    session = controller;
    serviceCleanups.push(
      controller.subscribe(() => {
        // A switch or a lock changes who the repair runtime is for, and whose refusals are listed.
        void bindRepair();
        void rereadSyncStatus();
        emit();
      }),
    );
    ticker = createIdleTicker({
      tick: () => controller.tick(),
      timer,
      appState: deps.appState,
      onError: (error) => warn('idle lock tick failed', error),
    });
    ticker.start();
    await controller.refresh();
    emit();
  }

  /** What this PC is called, and its store: set up, renamed here, or brought by a bundle. */
  async function rereadDeviceInfo(booted: Bootstrapped): Promise<void> {
    deviceInfo = await readDeviceInfo(booted, {
      platform: platform.kind,
      appVersion: deps.appVersion,
    });
  }

  async function startSync(booted: Bootstrapped, enroll: AppEnrollment): Promise<void> {
    if (sync !== null || booted.deviceId === null) return;
    const started = generation;
    await enroll.evaluator.prime();
    const client = createSyncClientForApp(booted, {
      baseUrl: deps.apiBaseUrl,
      deviceId: booted.deviceId,
      loadDeviceToken,
      crypto,
      clock,
      timer,
      appState: deps.appState,
      netInfo: deps.netInfo,
      ...fetchOptions,
      webSocketImpl: platform.realtimeSocket,
      onMediaRequeued: () => media?.notifyAttached(),
      onBundleRefreshed: async () => {
        await enroll.evaluator.onBundleRefresh();
        await session?.refreshSettings();
        await session?.refresh();
        await rereadDeviceInfo(booted);
        // The bundle may name a store opened since: the switch offers it at once.
        if (visitable !== null) {
          const { userId } = visitable;
          const stores = await readVisitableStores(booted.db.db, userId);
          if (visitable?.userId === userId) visitable = { userId, stores };
        }
        emit();
      },
      onBundleChecked: async () => {
        await session?.drainVerifiers(uploadPinVerifier);
      },
    });
    if (stopped || started !== generation) {
      client.stop();
      return;
    }
    sync = client;
    serviceCleanups.push(
      client.subscribe(() => {
        void rereadSyncStatus();
        emit();
      }),
    );
    await client.start();
    enroll.runtime.bindSyncScheduler(client.scheduler);
  }

  async function startMedia(booted: Bootstrapped, enroll: AppEnrollment): Promise<void> {
    if (media !== null || booted.deviceId === null) return;
    const client = createMediaClient({
      db: booted.db,
      heldOpTypes: () => booted.deviceReads.heldTypes(),
      transport: createFetchMediaTransport({
        baseUrl: deps.apiBaseUrl,
        deviceToken: loadDeviceToken,
        personSession: () => app?.person.readingSession() ?? null,
        ...fetchOptions,
      }),
      ...mediaFiles,
      // Photos reach the core already compressed by the window (see `media.importImage`), so
      // the phone's camera path, the one caller of the compressor, never runs here.
      compressor: {
        compress: () => Promise.reject(new Error('the window compresses photos on a PC')),
      },
      crypto,
      clock,
      timer,
      appState: deps.appState,
      netInfo: deps.netInfo,
      newId,
      location: place,
      background: null,
      onQueueChanged: () => void rereadSyncStatus(),
      onError: (error) => warn('media drain trigger failed', error),
    });
    media = client;
    enroll.runtime.bindMediaAttached(() => media?.notifyAttached());
    // The thumbnails the repair runtime loads go through the client, so rebind it.
    repair = null;
    void bindRepair();
    await client.start();
  }

  /**
   * Stop everything bound to this PC's registration: the loops would send under a token being
   * replaced, and an open session would keep signing under the old device id, which the server
   * refuses once the PC pushes as the new one. The session ends without a record, like the phone's.
   */
  function stopServices(): void {
    generation += 1;
    ticker?.stop();
    ticker = null;
    for (const cleanup of serviceCleanups.splice(0)) cleanup();
    enrollment?.runtime.bindSyncScheduler(null);
    enrollment?.runtime.bindMediaAttached(null);
    sync?.stop();
    sync = null;
    media?.stop();
    media = null;
    session = null;
    repair = null;
    emit();
  }

  /** Run the services under `deviceId`, the registration enrolment just made; a no-op when they do. */
  async function adopt(deviceId: string): Promise<void> {
    if (app === null || enrollment === null || app.deviceId === deviceId) return;
    const reenrolled = app.deviceId !== null;
    if (reenrolled) stopServices();
    // Claimed before the await, so a second signal for the same registration is the no-op above.
    app = { ...app, deviceId };
    // Enrolment reset the sync state for the new registration; the boot-time copy is the old one's.
    if (reenrolled) app = { ...app, syncState: await readSyncState(app.db.db) };
    heldLogin = null;
    emit();
    void startEnrolledServices(app, enrollment);
  }

  /** Session first, so the switcher lists people even if a loop stalls (the phone's order). */
  async function startEnrolledServices(booted: Bootstrapped, enroll: AppEnrollment): Promise<void> {
    try {
      await startSession(booted, enroll);
    } catch (error) {
      warn('session open failed', error);
    }
    try {
      await rereadDeviceInfo(booted);
      setupFor = await setupWaitingFor(booted);
      emit();
      const started = generation;
      await startSync(booted, enroll);
      if (started === generation) await startMedia(booted, enroll);
    } catch (error) {
      warn('enrolled services failed to start', error);
    }
    emit();
  }

  function startProjectionRebuild(booted: Bootstrapped): void {
    void booted.engine
      .rebuildOutdated({
        pause: () => new Promise<void>((resolve) => timer.schedule(0, resolve)),
        isStopped: () => stopped,
      })
      .catch((error: unknown) => warn('projection rebuild failed', error));
  }

  async function start(): Promise<void> {
    let booting: Bootstrapped;
    try {
      booting = await bootDataLayer();
    } catch (error) {
      bootError = error instanceof Error ? error.message : String(error);
      emit();
      throw error;
    }
    if (stopped) {
      await booting.close();
      return;
    }
    app = booting;
    // Still blocked after the start means the server could not be asked: stay on the blocked
    // setup screen rather than restart again and again. Only a block learnt while running restarts.
    blockedSeen = isBlockedSyncState(booting.syncState);
    locale = await loadDeviceLocale(booting.db.db);
    const enroll = createAppEnrollment(
      booting,
      {
        loginTransport: createLoginTransport({ baseUrl: deps.apiBaseUrl, ...fetchOptions }),
        enrollTransport: enrollOrAsk,
        keystore,
        crypto,
        clock: workTime,
        idSource: newId,
        location: place,
        platform: platform.kind,
        appVersion: deps.appVersion,
        onBlocked: deps.onBlocked,
      },
      (deviceId) => void adopt(deviceId),
    );
    enrollment = enroll;
    // A browser waiting for an owner's approval keeps waiting after a reload.
    if (booting.deviceId === null) {
      asked = parseAskedBrowser(await readMeta(booting.db.db, ASKED_BROWSER_META_KEY));
      if (asked !== null) scheduleCollect(0);
    }
    let changedByOthers: string[] = [];
    cleanups.push(
      booting.invalidation.subscribeChanges((_tables, change) => {
        changedByOthers.push(...changedRemotely(change));
      }),
      booting.invalidation.subscribe(() => {
        const freshIds = changedByOthers;
        changedByOthers = [];
        const fresh: RepairChange | null = freshIds.length > 0 ? { freshIds } : null;
        for (const listener of repairListeners) listener(fresh);
        void rereadSyncStatus();
      }),
    );
    startProjectionRebuild(booting);
    await rereadDeviceInfo(booting);
    setupFor = await setupWaitingFor(booting);
    emit();
    await startEnrolledServices(booting, enroll);
    await rereadSyncStatus();
  }

  async function stop(): Promise<void> {
    stopped = true;
    if (askTimer !== null) clearTimeout(askTimer);
    stopServices();
    for (const cleanup of cleanups.splice(0)) cleanup();
    handoff.stop();
    await app?.close();
  }

  // Registering, or asking an owner for this browser: asking goes through the server's request and
  // claim, and the rest of enrolment (key, genesis, bundle) is the same either way.
  const ownerEnroll = createEnrollTransport({ baseUrl: deps.apiBaseUrl, ...fetchOptions });
  let askingTenant: string | null = null;
  const enrollTransport = (): EnrollTransportPort =>
    askingTenant === null
      ? ownerEnroll
      : createDeviceRequestTransport({
          baseUrl: deps.apiBaseUrl,
          tenantId: askingTenant,
          ...fetchOptions,
        });
  const enrollOrAsk: EnrollTransportPort = {
    enroll: (controlSession, idempotencyKey, body) =>
      enrollTransport().enroll(controlSession, idempotencyKey, body),
    withdraw: async (idempotencyKey, deviceId) =>
      enrollTransport().withdraw?.(idempotencyKey, deviceId),
  };

  /**
   * Ask (with a control session) or collect (without): the browser is registered once an owner
   * approved it. Throws `DeviceRequestWaiting` until then.
   */
  async function askOrCollect(browser: AskedBrowser, controlSession: string): Promise<void> {
    const enroll = requireEnrollment();
    askingTenant = browser.tenantId;
    try {
      await enroll.controller.enroll({
        login: {
          controlSession,
          tenantId: browser.tenantId,
          tenantName: browser.tenantName,
          user: browser.user,
          stores: [],
        },
        storeId: browser.storeId,
        deviceName: browser.deviceName,
        personalUserId: browser.user.id,
      });
    } finally {
      askingTenant = null;
    }
    const booted = app;
    if (booted !== null) await deleteMeta(booted.db.db, ASKED_BROWSER_META_KEY);
    asked = null;
    if (askTimer !== null) clearTimeout(askTimer);
    // Approved and registered: the person signs in with their PIN at once.
    enroll.controller.finish();
  }

  /** Look again whether an owner decided, in `delayMs`; a no-op once nothing waits. */
  function scheduleCollect(delayMs: number): void {
    if (askTimer !== null) clearTimeout(askTimer);
    askTimer = setTimeout(() => {
      askTimer = null;
      void collectAsked().catch(() => undefined);
    }, delayMs);
  }

  async function collectAsked(): Promise<void> {
    const browser = asked;
    if (browser === null || stopped) return;
    try {
      await askOrCollect(browser, '');
    } catch (error) {
      if (error instanceof DeviceRequestWaiting) {
        askedStatus = error.status;
        emit();
        if (error.status === 'pending') scheduleCollect(ASK_POLL_MS);
        return;
      }
      // Offline or the server busy: look again later, and tell whoever asked.
      scheduleCollect(ASK_POLL_MS);
      emit();
      throw error;
    }
    emit();
  }

  /** End this browser's registration on the server, then erase it and start again on an empty one. */
  async function leaveBrowser(): Promise<SignOutOutcome> {
    const token = await loadDeviceToken();
    // Without a token there is no registration of this browser's to end.
    if (token !== null) {
      let response: Response;
      try {
        response = await withDeadline(LEAVE_TIMEOUT_MS, (signal) =>
          (deps.fetchImpl ?? fetch)(`${deps.apiBaseUrl}/v1/devices/me/sign-out`, {
            method: 'POST',
            headers: { Authorization: `Bearer ${token}` },
            signal,
          }),
        );
      } catch {
        return 'offline';
      }
      // Already ended (blocked on Perangkat meanwhile): erase all the same.
      if (!response.ok && response.status !== 401) return 'failed';
    }
    await stop();
    await eraseThisPc();
    deps.onBlocked?.();
    return 'signedOut';
  }

  const handlers = {
    // ── Enrolment ───────────────────────────────────────────────────────────────────────────────
    async 'enrollment.login'(request: { loginIdentifier: string; password: string }) {
      const login = await requireEnrollment().controller.login(request);
      heldLogin = login;
      // The control session is the owner's sign-in to the server: it stays in this process.
      return { ...login, controlSession: '' } satisfies LoginResult;
    },
    async 'enrollment.enroll'(request: { storeId: string; deviceName: string }) {
      if (heldLogin === null) throw new DomainError('NOT_AUTHENTICATED');
      const login = heldLogin;
      const enroll = requireEnrollment();
      const booted = app;
      // A personal device (the web app's browser) is the signing-in person's own; the counter PC
      // is shared by its store.
      const personalUserId = platform.personal === null ? null : login.user.id;
      if (booted === null || booted.deviceId === null) {
        await enroll.controller.enroll({ login, ...request, personalUserId });
        return;
      }
      // Re-enrolling replaces this PC's registration (and carries its unsent work over), so
      // nothing may keep running under the old one meanwhile.
      stopServices();
      try {
        await enroll.controller.enroll({ login, ...request, personalUserId });
      } catch (error) {
        // Nothing was replaced: pick up where the PC was.
        if (!stopped) void startEnrolledServices(booted, enroll);
        throw error;
      }
      // The new registration runs at once: the PC has work to send, and the owner leaving the
      // success step some other way must not strand it.
      const deviceId = await readDeviceId(booted.db.db);
      if (deviceId !== null) await adopt(deviceId);
    },
    // Someone who may not register a browser asks an owner for it (the web app): the browser waits
    // on the approval and is registered as theirs once approved.
    async 'enrollment.request'(request: { storeId: string; deviceName: string }) {
      const login = heldLogin;
      const booted = app;
      if (login === null || booted === null) throw new DomainError('NOT_AUTHENTICATED');
      const store = login.requestStores?.find((one) => one.id === request.storeId);
      if (platform.personal === null || store === undefined) {
        throw new DomainError('PERMISSION_DENIED');
      }
      const browser: AskedBrowser = {
        tenantId: login.tenantId,
        tenantName: login.tenantName,
        user: login.user,
        storeId: store.id,
        storeName: store.name,
        deviceName: request.deviceName,
      };
      try {
        await askOrCollect(browser, login.controlSession);
      } catch (error) {
        if (!(error instanceof DeviceRequestWaiting)) throw error;
        await writeMeta(booted.db.db, ASKED_BROWSER_META_KEY, JSON.stringify(browser));
        asked = browser;
        askedStatus = error.status;
        heldLogin = null;
        emit();
        scheduleCollect(ASK_POLL_MS);
      }
    },
    /** "Periksa sekarang": look now whether an owner decided; rejects when it could not look. */
    async 'enrollment.checkRequest'() {
      await collectAsked();
    },
    /**
     * Give up waiting (or a refused one): the owner is no longer asked, and this browser forgets it
     * and starts again. Without internet it starts again all the same.
     */
    async 'enrollment.cancelRequest'() {
      const browser = asked;
      if (browser === null || app === null) return;
      if (askTimer !== null) clearTimeout(askTimer);
      const draft = await readEnrollmentDraft(app.db.db);
      if (draft !== null && askedStatus === 'pending') {
        await withdrawDeviceRequest(
          { baseUrl: deps.apiBaseUrl, timeoutMs: LEAVE_TIMEOUT_MS, ...fetchOptions },
          { tenantId: browser.tenantId, deviceId: draft.deviceId, key: draft.idempotencyKey },
        ).catch((error: unknown) => warn('the browser request was not withdrawn', error));
      }
      await stop();
      await eraseThisPc();
      deps.onBlocked?.();
    },
    // What a PC enrolled before holds: its store (the only one it may join again) and the unsent
    // changes the owner sees before they are carried over.
    'enrollment.heldPhone': () => requireEnrollment().controller.heldPhone(),
    'enrollment.finish'() {
      requireEnrollment().controller.finish();
    },
    // The first-run setup is finished or skipped: it does not open by itself again.
    async 'device.finishSetup'() {
      if (app === null) return;
      await finishDeviceSetup(app.db.db);
      setupFor = null;
      emit();
    },

    /**
     * "Keluar" on a personal device (the web app's browser): the server ends its registration, then
     * everything on it is erased and the core starts again on an empty one. Online only: the
     * registration must end on the server, or the browser would stay listed as active on Perangkat.
     * Unsent changes are lost; the window asks before calling this when there are any.
     */
    async 'device.signOut'(userId: string): Promise<SignOutOutcome> {
      if (platform.personal === null || signedInUserId() !== userId) {
        throw new DomainError('PERMISSION_DENIED');
      }
      return leaveBrowser();
    },
    /**
     * "Keluar" before anyone can sign in: this browser holds another store's data (its person now
     * works elsewhere), so whoever just signed in with their password erases it to start again.
     */
    async 'enrollment.leave'(): Promise<SignOutOutcome> {
      if (platform.personal === null || heldLogin === null) {
        throw new DomainError('PERMISSION_DENIED');
      }
      return leaveBrowser();
    },

    // ── Web Push (a personal browser's notifications, owner decision 2026-12-16) ───────────────
    // The browser asks the server's key, then keeps its subscription on the server under this
    // device. Only on a personal device, for its one person.
    async 'push.webKey'(userId: string): Promise<WebPushKeyOutcome> {
      const response = await deviceRequest(userId, 'GET', '/v1/push/web-key');
      if (response === 'offline' || response === 'failed') return { kind: response };
      if (!response.ok) return { kind: 'failed' };
      const body = (await response.json()) as { publicKey?: unknown };
      return {
        kind: 'key',
        publicKey: typeof body.publicKey === 'string' ? body.publicKey : null,
      };
    },
    async 'push.saveWeb'(
      userId: string,
      subscription: WebPushSubscription,
    ): Promise<WebPushSaveOutcome> {
      const response = await deviceRequest(userId, 'PUT', '/v1/push/web-subscription', {
        endpoint: subscription.endpoint,
        p256dh: subscription.p256dh,
        auth: subscription.auth,
      });
      if (response === 'offline' || response === 'failed') return response;
      return response.ok ? 'saved' : 'failed';
    },
    async 'push.forgetWeb'(userId: string): Promise<WebPushSaveOutcome> {
      const response = await deviceRequest(userId, 'DELETE', '/v1/push/web-subscription');
      if (response === 'offline' || response === 'failed') return response;
      return response.ok ? 'saved' : 'failed';
    },

    // ── PIN session ─────────────────────────────────────────────────────────────────────────────
    'session.refresh': () => requireSession().refresh(),

    // A store visit: another store this person works at, opened live from the server (online only).
    async 'stores.visit'(userId: string, storeId: string): Promise<VisitOutcome> {
      repairFor(userId);
      const booted = app;
      const enroll = enrollment;
      const home = repair;
      const store = visitable?.stores.find((one) => one.id === storeId);
      if (booted === null || enroll === null || home === null || store === undefined) {
        return 'failed';
      }
      const outcome = await booted.person.visit(storeId);
      if (outcome !== 'opened') return outcome;
      visit = {
        userId,
        store,
        runtime: buildRepair(booted, enroll, home.identity, store),
      };
      emit();
      return outcome;
    },
    async 'stores.leave'(userId: string) {
      if (visit?.userId !== userId) return;
      visit = null;
      emit();
      await app?.person.leaveVisit();
    },
    async 'session.submitPin'(userId: string, pin: string) {
      const outcome = await requireSession().submitPin(userId, pin);
      // A personal device counts its days unused from the last sign-in.
      if (platform.personal !== null && signedInUserId() === userId && app !== null) {
        await recordSignIn(app, clock).catch((error: unknown) =>
          warn('sign-in not stamped', error),
        );
      }
      emit();
      return outcome;
    },
    async 'session.setFirstPin'(userId: string, pin: string) {
      await requireSession().setFirstPin(userId, pin);
      emit();
    },
    // Their own browser only, which the server checks as well.
    async 'session.replaceForgottenPin'(userId: string, password: string, newPin: string) {
      if (platform.personal === null) throw new StaffAdminError('denied');
      await requireSession().replaceForgottenPin(staffAdmin, { userId, password, newPin });
      emit();
    },
    // Every call below names the person its screen was built for, as repair calls do.
    'session.changePin': (userId: string, currentPin: string, newPin: string) =>
      sessionFor(userId).changePin(currentPin, newPin),
    // A colleague's PIN, from "PIN karyawan". The core flows check the owner's permission.
    'session.listPinTargets': (userId: string) => sessionFor(userId).listPinTargets(),
    'session.clearLockout': (userId: string, targetUserId: string) =>
      sessionFor(userId).clearLockout(targetUserId),
    'session.resetPin': (userId: string, targetUserId: string, newPin: string) =>
      sessionFor(userId).resetPin(targetUserId, newPin),
    // The approval PIN, checked only by the server: a decision session for the next ten minutes,
    // and setting or clearing one (device approval-pin.ts). Online only.
    'session.openDecision': (userId: string, approvalPin: string) =>
      sessionFor(userId).openDecision(approvalPin),
    'approvalPin.set': (userId: string, pin: string, proof?: ApprovalPinProof) =>
      approvalPinFor(userId).set(pin, proof),
    // A PC is never someone's own phone: only whether one is set crosses to the page.
    'approvalPin.isSet': async (userId: string) => (await approvalPinFor(userId).isSet()).set,
    'approvalPin.clear': (userId: string, targetUserId: string, ownPin: string) =>
      approvalPinFor(userId).clear(targetUserId, ownPin),
    // The main owner's account password, which the server checks and keeps. Online only.
    'account.changePassword': (userId: string, currentPassword: string, newPassword: string) =>
      changeAccountPassword(
        { port: staffAdmin, session: actingSession(session, userId) },
        { currentPassword, newPassword },
      ),
    // The screen locks even when `session_ended` cannot be written; the lost record is logged.
    'session.lock': () =>
      requireSession()
        .lockNow()
        .catch((error: unknown) => warn('manual lock was not recorded', error)),
    // Where the phone this browser runs on is, read by its page for a clock about to be recorded.
    'device.place'(found: unknown) {
      lastPlace = { fix: zLocation.parse(found), at: clock.now() };
    },
    'session.recordActivity'() {
      session?.recordActivity();
    },
    // The window is back in view: its computer or browser may have slept past the idle deadline.
    'session.checkIdle': () =>
      session?.tick().catch((error: unknown) => warn('idle lock tick failed', error)),
    'session.updateWorkspace'(next: UserWorkspace) {
      session?.updateWorkspace(next);
    },
    'session.updateDeviceDraft'(moduleId: string, draft: unknown) {
      session?.updateDeviceDraft(moduleId, draft);
    },

    // ── Karyawan (online only; each change is a server call as the signed-in owner) ────────────
    'staff.list': (userId: string) => staffFor(userId).load(),
    'staff.create': (userId: string, draft: Parameters<StaffControls['onCreate']>[0]) =>
      staffFor(userId).onCreate(draft),
    'staff.update': (
      userId: string,
      memberId: string,
      change: Parameters<StaffControls['onUpdate']>[1],
    ) => staffFor(userId).onUpdate(memberId, change),
    'staff.workplaces': (userId: string) => staffFor(userId).workplaces(),
    'staff.setActive': (userId: string, memberId: string, active: boolean) =>
      staffFor(userId).onSetActive(memberId, active),
    'staff.setLimits': (userId: string, roleId: string, limits: LimitAmounts) =>
      staffFor(userId).onSetLimits(roleId, limits),
    'staff.createRole': (userId: string, name: string, copyFromRoleId: string) =>
      staffFor(userId).onCreateRole(name, copyFromRoleId),
    'staff.updateRole': (userId: string, roleId: string, change: RoleChange) =>
      staffFor(userId).onUpdateRole(roleId, change),
    'staff.deleteRole': (userId: string, roleId: string) => staffFor(userId).onDeleteRole(roleId),
    'staff.stores': (userId: string) => staffFor(userId).loadStores(),
    'staff.addStore': (userId: string, name: string, kind: StoreKind) =>
      staffFor(userId).onAddStore(name, kind),
    'staff.renameStore': (userId: string, storeId: string, name: string) =>
      staffFor(userId).onRenameStore(storeId, name),
    'staff.storeClosing': (userId: string, storeId: string) =>
      staffFor(userId).storeClosing.read(storeId),
    'staff.closeStore': (userId: string, storeId: string, remove: boolean) =>
      staffFor(userId).storeClosing.close(storeId, remove),
    'staff.reopenStore': (userId: string, storeId: string) =>
      staffFor(userId).storeClosing.reopen(storeId),
    'staff.idleLock': (userId: string) => staffFor(userId).idleLock.read(),
    'staff.setIdleLock': (userId: string, seconds: number) =>
      staffFor(userId).idleLock.set(seconds),
    'staff.missedRepairs': (userId: string) => staffFor(userId).missedRepairs.read(),
    'staff.missedRepairPhoto': (userId: string, itemId: string) =>
      staffFor(userId).missedRepairs.photo(itemId),
    'staff.decideMissedRepair': (
      userId: string,
      itemId: string,
      verdict: MissedRepairVerdict | null,
    ) => staffFor(userId).missedRepairs.decide(itemId, verdict),
    'staff.reportLink': (userId: string, storeId: string, replace: boolean) =>
      staffFor(userId).missedRepairs.link(storeId, replace),
    'staff.beforeLeaving': (userId: string, memberId: string) =>
      staffFor(userId).beforeLeaving(memberId),
    'staff.webLogin': (userId: string, memberId: string) =>
      staffFor(userId).webLogin.read(memberId),
    'staff.setWebLogin': (userId: string, memberId: string, login: string, password: string) =>
      staffFor(userId).webLogin.set(memberId, login, password),
    'staff.clearWebLogin': (userId: string, memberId: string) =>
      staffFor(userId).webLogin.clear(memberId),
    'heldWork.list': (userId: string) => staffFor(userId).heldWork.list(),
    'audit.read': (userId: string, query: Parameters<StaffControls['auditLog']>[0]) =>
      staffFor(userId).auditLog(query),
    'heldWork.decide': (
      userId: string,
      group: Parameters<StaffControls['heldWork']['decide']>[0],
      decision: 'accept' | 'decline',
    ) => staffFor(userId).heldWork.decide(group, decision),

    // ── Perangkat (online only; the server's list and its revoke, as the signed-in owner) ───────
    'devices.list': (userId: string) => devicesFor(userId).load(),
    'devices.block': (userId: string, deviceId: string) => devicesFor(userId).block(deviceId),
    'devices.decide': (userId: string, requestId: string, approve: boolean) =>
      devicesFor(userId).decide(requestId, approve),
    'devices.move': (userId: string) => devicesFor(userId).move(),

    // ── Batas biaya AI (online only; the server's month and limits, as the signed-in owner) ───
    'aiLimits.load': (userId: string) => aiLimitsFor(userId).load(),
    'aiLimits.set': (userId: string, target: AiLimitRow, monthlyRp: number | null) =>
      aiLimitsFor(userId).set(target, monthlyRp),

    // ── Chat (the server keeps every conversation; the window holds them, the core fetches) ────
    'chat.sync': (userId: string, request: ChatSyncRequest) => chatFor(userId).sync(request),
    'chat.history': (userId: string, conversationId: string, before: number, limit: number) =>
      chatFor(userId).history(conversationId, before, limit),
    'chat.versions': (userId: string, messageId: string) => chatFor(userId).versions(messageId),
    'chat.search': (userId: string, request: ChatSearchAsk) => chatFor(userId).search(request),
    'chat.day': (userId: string, conversationId: string, day: string) =>
      chatFor(userId).day(conversationId, day),
    'chat.people': (userId: string) => chatFor(userId).people(),
    // ── Profile photos (kept small and sealed on this PC; set and removed as the person) ───────
    'people.photosKept': (userId: string) => personPhotosFor(userId).kept(),
    'people.photo': (userId: string, personId: string, version: string) =>
      personPhotosFor(userId).photo(personId, version),
    'people.keepOnly': (userId: string, personIds: readonly string[]) =>
      personPhotosFor(userId).keepOnly(personIds),
    'people.setPhoto': (userId: string, jpeg: string) => personPhotosFor(userId).setOwn(jpeg),
    'people.removePhoto': (userId: string, personId: string) =>
      personPhotosFor(userId).remove(personId),
    'chat.oversee': (userId: string) => chatFor(userId).oversee(),
    'chat.overseeHistory': (
      userId: string,
      conversationId: string,
      before: number,
      limit: number,
    ) => chatFor(userId).overseeHistory(conversationId, before, limit),
    'chat.overseeSearch': (userId: string, request: ChatOverseeSearchAsk) =>
      chatFor(userId).overseeSearch(request),
    'chat.active': (userId: string, active: boolean) => chatFor(userId).active(active),
    'chat.typing': (userId: string, conversationId: string, typing: boolean) =>
      chatFor(userId).typing(conversationId, typing),
    'chat.presence': (userId: string, request: ChatPresenceRequest) =>
      chatFor(userId).presence(request),
    // A message's photos are uploaded once the message names them, like a change's.
    'chat.holdMedia': async (
      userId: string,
      messageId: string,
      media: readonly Pick<MediaRef, 'mediaId' | 'sha256'>[],
    ): Promise<void> => {
      const { client } = captureFor(userId);
      for (const item of media) await client.attach(item, { id: messageId, userId });
      client.notifyAttached();
    },
    // A voice note is kept like any capture: sealed on this PC and queued once a message names it.
    'chat.keepVoice': (userId: string, clip: VoiceClipBytes): Promise<KeptVoice | null> => {
      const { identity, client } = captureFor(userId);
      return client.keepVoice(identity, clip);
    },
    // A clip already on this PC, its length as the window's player read it.
    async 'chat.keepVideo'(
      userId: string,
      clip: { bytes: Uint8Array; mime: VideoMime; durationMs: number | null },
    ): Promise<VideoKeeping> {
      const { identity, client } = captureFor(userId);
      if (!isVideoMime(clip.mime)) return 'notVideo';
      if (clip.bytes.length > VIDEO_MAX_SIZE_BYTES) return 'videoTooLarge';
      const uri = mediaFiles.writeToCache(clip.bytes, newId(), MEDIA_EXTENSION[clip.mime]);
      return client.keepSavedVideo(identity, { uri, mime: clip.mime, durationMs: clip.durationMs });
    },
    // A chosen document is kept the same way; the window learns why when it is not.
    'chat.keepDocument': (userId: string, file: VoiceClipBytes): Promise<DocumentKeeping> => {
      const { identity, client } = captureFor(userId);
      return client.keepDocument(identity, file);
    },
    'chat.load': async (userId: string): Promise<ChatKept> => {
      actingSession(session, userId);
      chatKeeper = userId;
      const kept = await chatCache().load(userId);
      return {
        state: kept === null ? null : packChatState(kept),
        keepsConversations: platform.personal !== null,
      };
    },
    'chat.save': async (userId: string, packed: PackedChatState): Promise<void> => {
      if (packed.userId !== userId) throw new DomainError('PERMISSION_DENIED');
      chatKeeping(session, chatKeeper, userId);
      await chatCache().save(unpackChatState(packed));
    },

    // ── Tanya AI (online only; answered on the server, as the signed-in person) ────────────────
    'assistant.ask': async (
      userId: string,
      question: string,
      conversationId?: string,
      askId?: string,
      sent: AskSent = {},
    ) => {
      if (askId === undefined) return assistantFor(userId).ask(question, conversationId);
      const abort = new AbortController();
      asking.set(askId, abort);
      const tell = (progress: AskProgress) => {
        for (const listener of askListeners) listener(progress);
      };
      try {
        return await assistantFor(userId).ask(question, conversationId, {
          ...sent,
          askId,
          signal: abort.signal,
          onStep: (step) => tell({ askId, step }),
          onText: (text) => tell({ askId, text }),
        });
      } finally {
        asking.delete(askId);
      }
    },
    'assistant.stopAsk': (askId: string) => {
      asking.get(askId)?.abort();
    },
    'assistant.conversations': (
      userId: string,
      search: string,
      after: Parameters<AssistantControls['conversations']>[1],
    ) => assistantFor(userId).conversations(search, after),
    'assistant.questionPhoto': (userId: string, conversationId: string, photoId: string) =>
      assistantFor(userId).questionPhoto(conversationId, photoId),
    'assistant.openConversation': (userId: string, id: string) =>
      assistantFor(userId).openConversation(id),
    'assistant.openSummary': (userId: string, day?: string) =>
      assistantFor(userId).openSummary(day),
    'assistant.removeConversation': (userId: string, id: string) =>
      assistantFor(userId).removeConversation(id),
    'assistant.memories': (userId: string) => assistantFor(userId).memories(),
    'assistant.forgetMemory': (userId: string, id: string) => assistantFor(userId).forgetMemory(id),
    'assistant.shareMemory': (userId: string, id: string) => assistantFor(userId).shareMemory(id),
    'assistant.sawMemories': (userId: string, ids: readonly string[]) =>
      assistantFor(userId).sawMemories(ids),
    'assistant.setLearning': (userId: string, learns: boolean) =>
      assistantFor(userId).setLearning(learns),
    'assistant.reminders': (userId: string) => assistantFor(userId).reminders(),
    'assistant.startReminder': (userId: string, turnId: string) =>
      assistantFor(userId).startReminder(turnId),
    'assistant.switchReminder': (userId: string, id: string, active: boolean) =>
      assistantFor(userId).switchReminder(id, active),
    'assistant.removeReminder': (userId: string, id: string) =>
      assistantFor(userId).removeReminder(id),
    'assistant.rateTurn': (
      userId: string,
      conversationId: string,
      turnId: string,
      helpful: boolean,
    ) => assistantFor(userId).rateTurn(conversationId, turnId, helpful),
    'assistant.dropDraft': (userId: string, conversationId: string, turnId: string) =>
      assistantFor(userId).dropDraft(conversationId, turnId),
    'assistant.judgeFinding': (
      userId: string,
      findingId: string,
      verdict: AiFindingVerdict | null,
    ) => assistantFor(userId).judgeFinding(findingId, verdict),
    'assistant.transcribe': (userId: string, recording: VoiceRecording) =>
      assistantFor(userId).transcribe(recording),
    'assistant.charts': (userId: string) => assistantFor(userId).charts(),
    'assistant.saveChart': (userId: string, spec: ChartSpec) =>
      assistantFor(userId).saveChart(spec),
    'assistant.removeChart': (userId: string, id: string) => assistantFor(userId).removeChart(id),
    'assistant.overview': (userId: string, period: OverviewPeriod, storeId: string | null) =>
      overviewFor(userId).overview(period, storeId),
    'assistant.overviewRecords': (
      userId: string,
      period: OverviewPeriod,
      storeId: string | null,
      figure: OverviewOpen,
    ) => overviewFor(userId).overviewRecords(period, storeId, figure),
    'assistant.report': (
      userId: string,
      report: ReportId,
      range: { readonly from: string; readonly to: string },
      storeId: string | null,
      open: ReportAsk | null,
    ) => overviewFor(userId).report(report, range, storeId, open),
    'assistant.month': (userId: string, req: MonthCloseReq) => overviewFor(userId).month(req),
    'assistant.tax': (userId: string, settings: TaxSettings | null) =>
      overviewFor(userId).tax(settings),
    'assistant.ahead': (userId: string, storeId: string | null) =>
      overviewFor(userId).ahead(storeId),
    'assistant.aheadSettings': (userId: string, settings: AheadSettings) =>
      overviewFor(userId).aheadSettings(settings),
    'assistant.opening': (userId: string) => assistantFor(userId).opening(),
    'assistant.latestSummary': (userId: string) => assistantFor(userId).latestSummary(),

    // Online only, like Karyawan: the server takes the new name first, then this PC shows it.
    async 'device.rename'(userId: string, name: string) {
      actingDeviceAdmin(session, userId);
      const booted = app;
      if (booted === null) throw new Error('the core has not booted');
      await renameDevice(booted, staffAdmin, { actingUserId: userId, name });
      await rereadDeviceInfo(booted);
      emit();
    },

    // This PC's language, for everyone using it, as on the phone. It is also the person's own
    // preference (a signed change that follows them), but that part must never hold up the switch.
    async 'device.setLocale'(userId: string, next: string) {
      actingSession(session, userId);
      const chosen = selectableLocale(next);
      const booted = app;
      if (chosen === null || booted === null) throw new DomainError('VALIDATION_FAILED');
      setLocale(chosen);
      locale = chosen;
      emit();
      await saveDeviceLocale(booted.db.db, chosen).catch((error: unknown) =>
        warn('the language was not saved for the next start', error),
      );
      const acting = repair;
      if (enrollment !== null && acting !== null && acting.userId === userId) {
        void createUserLocaleWriter(
          enrollment.runtime,
          acting.identity,
        )(chosen).catch((error: unknown) => warn('per-user locale op failed', error));
      }
    },

    // ── Sync ────────────────────────────────────────────────────────────────────────────────────
    'sync.requestManual'() {
      sync?.requestManual();
      media?.requestManual();
    },
    // The person signed in has dealt with these refused changes: theirs, or of someone who left.
    async 'sync.markRejectedHandled'(opIds: readonly string[]) {
      const userId = signedInUserId();
      if (app === null || userId === null) return;
      await markRejectionsHandled(app.db, userId, opIds, clock.now());
      await rereadSyncStatus();
    },

    // ── Repair (every call names the user its screen was built for) ─────────────────────────────
    'repair.query': (userId: string, name: string, input: unknown) =>
      untyped(repairFor(userId).query)(knownName(repairModule.queries, name), input),
    'repair.run': (userId: string, name: string, input: unknown, from?: unknown) =>
      untyped(repairFor(userId).run)(
        knownName(repairModule.commands, name),
        input,
        commandFrom(from),
      ),
    // The money a servisan takes (payment methods, a DP, the handover payment), for the same person.
    'money.query': (userId: string, name: string, input: unknown) =>
      untyped(repairFor(userId).money.query)(knownName(moneyModule.queries, name), input),
    'money.run': (userId: string, name: string, input: unknown, from?: unknown) =>
      untyped(repairFor(userId).money.run)(
        knownName(moneyModule.commands, name),
        input,
        commandFrom(from),
      ),
    'money.stores': (userId: string) => repairFor(userId).money.stores(),
    'money.booksOpenFrom': (userId: string) =>
      repairFor(userId).money.booksOpenFrom?.() ?? Promise.resolve(null),
    'money.roles': (userId: string) => repairFor(userId).money.roles(),
    'money.readReceipt': (
      userId: string,
      mediaId: string,
      categories: readonly ReceiptCategoryChoice[],
    ) => {
      const read = repairFor(userId).money.readReceipt;
      return read === undefined
        ? Promise.resolve({ kind: 'unavailable' })
        : read(mediaId, categories);
    },
    'money.checkSpend': (userId: string, asked: AheadSpendReq) =>
      repairFor(userId).money.checkSpend?.(asked) ?? Promise.resolve(null),
    'money.lateDevices': (userId: string) =>
      repairFor(userId).money.lateDevices?.() ?? Promise.resolve({ kind: 'unavailable' as const }),
    'money.statementElsewhere': (userId: string, ask: StatementElsewhereReq) =>
      repairFor(userId).money.statementElsewhere?.(ask) ??
      Promise.resolve({ kind: 'unavailable' as const }),
    // The drawer this PC takes cash into: the PC's own setting, whoever is signed in.
    'money.drawer.read': async (userId: string) => {
      repairFor(userId);
      return app === null ? null : drawerChoiceStorage(app.db.db).read();
    },
    'money.drawer.write': async (userId: string, drawer: string) => {
      repairFor(userId);
      if (app !== null) await drawerChoiceStorage(app.db.db).write(drawer);
    },
    // The bank account each QRIS is paid into, for checking a statement: the PC's own too.
    'money.statementQris.read': async (userId: string) => {
      repairFor(userId);
      return app === null ? null : statementQrisStorage(app.db.db).read();
    },
    'money.statementQris.write': async (userId: string, paidInto: string) => {
      repairFor(userId);
      if (app !== null) await statementQrisStorage(app.db.db).write(paidInto);
    },
    // QRIS through Xendit: server calls as the same person, made from here like the staff calls.
    'money.qris.connections': (userId: string) => qrisOf(userId).connections(),
    'money.qris.connect': (userId: string, accountId: string, secretKey: string) =>
      qrisOf(userId).connect(accountId, secretKey),
    'money.qris.disconnect': (userId: string, accountId: string) =>
      qrisOf(userId).disconnect(accountId),
    'money.qris.createCharge': (userId: string, body: QrisChargeBody) =>
      qrisOf(userId).createCharge(body),
    'money.qris.charge': (userId: string, id: string) => qrisOf(userId).charge(id),
    'money.qris.openCharges': (userId: string, documentId: string) =>
      qrisOf(userId).openCharges(documentId),
    'money.qris.cancel': (userId: string, id: string) => qrisOf(userId).cancel(id),
    'money.qris.simulate': (userId: string, id: string) => qrisOf(userId).simulate(id),
    // Approval requests on servisan (a discount or a cancel asked of an owner), for the same person.
    'approvals.query': (userId: string, name: string, input: unknown) =>
      untyped(repairFor(userId).approvals.query)(knownName(approvalsModule.queries, name), input),
    'approvals.run': (userId: string, name: string, input: unknown, from?: unknown) =>
      untyped(repairFor(userId).approvals.run)(
        knownName(approvalsModule.commands, name),
        input,
        commandFrom(from),
      ),
    // Salaries, commission and kasbon ("Gaji"), and the store's staff they are for.
    'pay.query': (userId: string, name: string, input: unknown) =>
      untyped(payFor(userId).query)(knownName(payModule.queries, name), input),
    'pay.run': (userId: string, name: string, input: unknown, from?: unknown) =>
      untyped(payFor(userId).run)(knownName(payModule.commands, name), input, commandFrom(from)),
    'pay.staff': (userId: string) => payFor(userId).staff(),
    'pay.formerStaff': (userId: string) => payFor(userId).formerStaff(),
    'pay.elsewhereDays': (userId: string, month: string) =>
      payFor(userId).elsewhereDays?.(month) ?? null,
    'pay.own': (userId: string, at: number) =>
      payFor(userId).own?.(at) ?? Promise.resolve({ ok: false, reason: 'failed' } as const),
    // Price categories and what each customer buys at.
    'sales.query': (userId: string, name: string, input: unknown) =>
      untyped(salesFor(userId).query)(knownName(salesModule.queries, name), input),
    // "Isi dari pesan": pasted text or a chat screenshot read by the server's AI, as the person.
    'sales.readOrder': (userId: string, order: { text: string } | { mediaId: string }) => {
      const read = salesFor(userId).readOrder;
      return read === undefined ? Promise.resolve({ kind: 'unavailable' }) : read(order);
    },
    // "Baca KTP": the picture the window shrank, read by the server's AI, as the person.
    'sales.readKtp': (userId: string, picture: KtpImage) =>
      ktpReaderFor(repairFor(userId).userId)(picture),
    'sales.run': (userId: string, name: string, input: unknown, from?: unknown) =>
      untyped(salesFor(userId).run)(
        knownName(salesModule.commands, name),
        input,
        commandFrom(from),
      ),
    // Conflicts the server flagged (a cash record dated before a count), for an owner to check.
    'conflicts.query': (userId: string, name: string, input: unknown) =>
      untyped(conflictsFor(userId).query)(knownName(platformModule.queries, name), input),
    'conflicts.run': (userId: string, name: string, input: unknown, from?: unknown) =>
      untyped(conflictsFor(userId).run)(
        knownName(platformModule.commands, name),
        input,
        commandFrom(from),
      ),
    // The owner's search words, which every search uses; the main owner saves them.
    'searchWords.query': (userId: string, name: string, input: unknown) =>
      untyped(repairFor(userId).searchWords.query)(
        knownName(searchWordsOperations.queries, name),
        input,
      ),
    'searchWords.run': (userId: string, name: string, input: unknown, from?: unknown) =>
      untyped(repairFor(userId).searchWords.run)(
        knownName(searchWordsOperations.commands, name),
        input,
        commandFrom(from),
      ),
    // The parts list and each servisan's parts, for the same person.
    'inventory.query': (userId: string, name: string, input: unknown) =>
      untyped(inventoryFor(userId).query)(knownName(inventoryModule.queries, name), input),
    'inventory.run': (userId: string, name: string, input: unknown, from?: unknown) =>
      untyped(inventoryFor(userId).run)(
        knownName(inventoryModule.commands, name),
        input,
        commandFrom(from),
      ),
    'inventory.readCountSheet': (userId: string, mediaId: string) => {
      const read = inventoryFor(userId).readCountSheet;
      return read === undefined ? Promise.resolve({ kind: 'unavailable' }) : read(mediaId);
    },
    'inventory.stockElsewhere': (userId: string, itemIds: readonly string[]) => {
      const read = inventoryFor(userId).stockElsewhere;
      return read === undefined ? Promise.resolve({ kind: 'unavailable' }) : read(itemIds);
    },
    'inventory.loadPhoto': (userId: string, ref: ThumbnailRef) => {
      const load = inventoryFor(userId).loadPhoto;
      return load === undefined ? Promise.resolve({ kind: 'unavailable' }) : load(ref);
    },
    'inventory.opnameApprovals': (userId: string, opnameIds: readonly string[]) =>
      inventoryFor(userId).opnameApprovals?.(opnameIds) ?? Promise.resolve({}),
    // The business's other stores (where a Kiriman goes) and what kind of store this PC is in.
    'inventory.otherStores': (userId: string) =>
      inventoryFor(userId).otherStores?.() ?? Promise.resolve([]),
    'inventory.storeKind': (userId: string) =>
      inventoryFor(userId).storeKind?.() ?? Promise.resolve('store'),
    // Orders to suppliers and their deliveries, for the same person.
    'purchasing.query': (userId: string, name: string, input: unknown) =>
      untyped(purchasingFor(userId).query)(knownName(purchasingModule.queries, name), input),
    'purchasing.run': (userId: string, name: string, input: unknown, from?: unknown) =>
      untyped(purchasingFor(userId).run)(
        knownName(purchasingModule.commands, name),
        input,
        commandFrom(from),
      ),
    'purchasing.storeName': (userId: string) =>
      purchasingFor(userId).storeName?.() ?? Promise.resolve(null),
    'purchasing.gudangs': (userId: string) => purchasingFor(userId).gudangs(),
    'purchasing.readNota': (userId: string, mediaId: string) => {
      const read = purchasingFor(userId).readNota;
      return read === undefined ? Promise.resolve({ kind: 'unavailable' }) : read(mediaId);
    },
    'purchasing.oftenFaulty': (userId: string) =>
      purchasingFor(userId).oftenFaulty?.() ?? Promise.resolve({ kind: 'unavailable' }),
    'purchasing.loadPhoto': (userId: string, ref: ThumbnailRef) => {
      const load = purchasingFor(userId).loadPhoto;
      return load === undefined ? Promise.resolve({ kind: 'unavailable' }) : load(ref);
    },
    'repair.ticketSyncStatuses': (userId: string, ticketIds: readonly string[]) =>
      repairFor(userId).ticketSyncStatuses(ticketIds),
    'repair.technicians': (userId: string) => repairFor(userId).technicians(),
    // The shop's own price list read from a photo by the server's AI, as the person.
    'repair.readPriceList': (userId: string, mediaId: string) => {
      const read = repairFor(userId).readPriceList;
      return read === undefined ? Promise.resolve({ kind: 'unavailable' }) : read(mediaId);
    },
    // The store's WhatsApp number and this month's cost, from the server.
    'repair.automaticStatus': (userId: string) => {
      const ask = repairFor(userId).automaticStatus;
      return ask === undefined ? Promise.resolve({ kind: 'unavailable' }) : ask();
    },
    // What a servisan's customer wrote back on WhatsApp, from the server.
    'repair.refused': (userId: string, opId: string) =>
      repairFor(userId).refused?.(opId) ?? Promise.resolve(null),
    'repair.customerReplies': (userId: string, ticketId: string) => {
      const read = repairFor(userId).customerReplies;
      return read === undefined ? Promise.resolve(null) : read(ticketId);
    },
    'repair.number.read': (userId: string) => numberOf(userId).read(),
    'repair.number.begin': (userId: string, phoneNumber: string, personal: boolean) =>
      numberOf(userId).begin(phoneNumber, personal),
    'repair.number.saveKey': (userId: string, id: string, apiKey: string) =>
      numberOf(userId).saveKey(id, apiKey),
    'repair.number.unlink': (userId: string, id: string) => numberOf(userId).unlink(id),
    // A handover photo held against the intake photo by the server's AI, as the person.
    'repair.checkHandoverPhoto': (userId: string, ticketId: string, mediaId: string) => {
      const check = repairFor(userId).checkHandoverPhoto;
      return check === undefined ? Promise.resolve(null) : check(ticketId, mediaId);
    },
    'repair.loadThumbnail': (userId: string, ref: ThumbnailRef) =>
      repairFor(userId).loadThumbnail(ref),
    'repair.loadModelPhoto': (
      userId: string,
      photo: Parameters<RepairRuntime['loadModelPhoto']>[0],
    ) => repairFor(userId).loadModelPhoto(photo),
    'repair.print.storeName': (userId: string) => repairFor(userId).printing!.storeName(),
    'repair.print.readPaper': (userId: string) => repairFor(userId).printing!.readPaper(),
    'repair.print.writePaper': (
      userId: string,
      paper: Parameters<NonNullable<RepairRuntime['printing']>['writePaper']>[0],
    ) => repairFor(userId).printing!.writePaper(paper),
    'repair.print.imageDataUri': (userId: string, ref: ThumbnailRef) =>
      repairFor(userId).printing!.imageDataUri(ref),

    // ── Media from the window: a webcam photo (already compressed) or a signature ───────────────
    async 'media.importImage'(
      userId: string,
      image: { bytes: Uint8Array; mime: MediaRef['mime'] },
    ) {
      const { identity, client } = captureFor(userId);
      const extension = image.mime === 'image/png' ? 'png' : 'jpg';
      const scratch = mediaFiles.writeToCache(image.bytes, newId(), extension);
      const outcome = await client.importImage(identity, { uri: scratch, mime: image.mime });
      if (outcome.kind !== 'imported') return { kind: outcome.kind } as const;
      return { kind: 'captured', mediaRef: outcome.ref } as const;
    },
    // The ownership video as the webcam recorded it, kept like the phone's: encrypted and queued.
    async 'media.importVideo'(
      userId: string,
      video: { bytes: Uint8Array; mime: VideoMime },
    ): Promise<CoreVideoOutcome> {
      const { identity, client } = captureFor(userId);
      // The window is trusted only as far as the server would trust it.
      if (!isVideoMime(video.mime)) throw new DomainError('VALIDATION_FAILED');
      if (video.bytes.length > VIDEO_MAX_SIZE_BYTES) return { kind: 'refused_too_large' };
      // `importVideo` deletes the scratch copy whenever it does not keep it.
      const scratch = mediaFiles.writeToCache(video.bytes, newId(), MEDIA_EXTENSION[video.mime]);
      const outcome = await client.importVideo(identity, { uri: scratch, mime: video.mime });
      if (outcome.kind !== 'imported') return { kind: outcome.kind };
      return { kind: 'captured', videoRef: outcome.ref };
    },
    'media.hasLocal': (userId: string, mediaId: string) =>
      captureFor(userId).client.hasLocal(mediaId),
    /** A stored clip's bytes to play, checked against its signed hash; downloaded when not here. */
    async 'media.loadVideo'(userId: string, ref: VideoMediaRef): Promise<CoreVideoLoad> {
      const { client } = captureFor(userId);
      const rendered = await client.loadForRender(ref);
      if (rendered.kind === 'unavailable') return { kind: 'unavailable' };
      if (rendered.kind === 'mismatch') return { kind: 'failed' };
      // `toRenderUri` hands the window a data uri; the bytes cross the port as they are.
      const base64 = rendered.uri.slice(rendered.uri.indexOf(',') + 1);
      return {
        kind: 'ready',
        bytes: base64ToBytes(base64),
        mime: ref.mime,
      };
    },
    async 'media.captureSignature'(userId: string, strokes: SignatureStroke[], pad: PadSize) {
      const { identity, client } = captureFor(userId);
      const outcome = await client.captureSignature(identity, strokes, pad);
      if (outcome.kind !== 'captured') return { kind: outcome.kind } as const;
      return { kind: 'captured', mediaRef: outcome.ref } as const;
    },

    // ── Phone handoff: a store phone takes the photo or signature for this PC ───────────────────
    'handoff.pair': (labels: HandoffPageLabels) => handoff.pair(labels),
    'handoff.ask': (id: string, ask: HandoffAsk) => handoff.ask(id, ask),
    'handoff.withdraw': (id: string, seq: number) => handoff.withdraw(id, seq),
    'handoff.unpair': (id: string) => handoff.unpair(id),
  } satisfies Handlers;
  handlers satisfies PlainAnswers<typeof handlers>;

  return namedHost({
    handlers,
    start,
    requestSync: () => handlers['sync.requestManual'](),
    syncSettled: async () => {
      await sync?.settle();
      await app?.person.sync();
    },
    stop,
    state: () => current,
    onState(listener) {
      stateListeners.add(listener);
      return () => stateListeners.delete(listener);
    },
    onRepairChanged(listener) {
      repairListeners.add(listener);
      return () => repairListeners.delete(listener);
    },
    onAskProgress(listener) {
      askListeners.add(listener);
      return () => askListeners.delete(listener);
    },
    onHandoff(listener) {
      handoffListeners.add(listener);
      return () => handoffListeners.delete(listener);
    },
  });
}

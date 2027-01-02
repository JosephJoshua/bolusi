/** App shell: session gates, navigation, retained drafts and screen callbacks.
 * Native services and sync state are supplied by the bootstrap composition root.
 */
import {
  Avatar,
  AvatarButton,
  ConfirmSheet,
  Icon,
  ListRow,
  useBottomInset,
  OutOfSight,
  Sheet,
  ShellBannerProvider,
  ShellSearchProvider,
  ShellTabsProvider,
  SyncChip,
  TabBar,
  color,
  size,
  space,
  RailFrame,
  TapGuard,
  useScreenBack,
  useSheetBack,
  useTabsAsRail,
  type TabBarTab,
  Rows,
} from '@bolusi/ui';
import { StatusBar } from 'expo-status-bar';
import {
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import { SafeAreaInsetsContext, type EdgeInsets } from 'react-native-safe-area-context';
import {
  Keyboard,
  Linking,
  Platform,
  StatusBar as RNStatusBar,
  StyleSheet,
  View,
} from 'react-native';

import { ToastHost } from './src/shell/ToastHost.js';
import { NothingHere } from './src/screens/NothingHere.js';
import { NotesHome } from './src/screens/notes/NotesHome.js';
import { RepairSettingsRoute } from './src/screens/repair/RepairSettingsRoute.js';
import { RepairHome, type RepairOpenTarget } from './src/screens/repair/RepairHome.js';
import { AttentionHome, type AttentionTarget } from './src/screens/repair/AttentionHome.js';
import {
  StoreSwitchButton,
  StoreSwitchSheet,
  VisitBanner,
} from './src/screens/stores/StoreSwitch.js';
import { KasHome } from './src/screens/money/KasHome.js';
import { TeamHome } from './src/screens/team/TeamHome.js';
import { ClockRoute } from './src/screens/pay/ClockRoute.js';
import { PaymentMethodsRoute } from './src/screens/money/PaymentMethodsRoute.js';
import { PriceCategoriesRoute } from './src/screens/sales/PriceCategoriesRoute.js';
import { WarrantiesRoute } from './src/screens/sales/WarrantiesRoute.js';
import { CashRoundingRoute } from './src/screens/sales/CashRoundingRoute.js';
import { PaketsRoute } from './src/screens/sales/PaketsRoute.js';
import {
  managesPriceCategories,
  managesWarranties,
  managesCashRounding,
  managesPakets,
  useOrdersWaiting,
  parseSalesDraft,
  receiptPrinter,
  SALES_MODULE_ID,
  tsales,
  type SaleDraftKeeping,
  SalesPricesCard,
  SalesRuntimeProvider,
} from '@bolusi/modules/sales/screens';
import { cartsLeft, SALES_DOCUMENT_KIND, SALES_PERMISSION } from '@bolusi/modules/sales';
import {
  QUOTE_RECORD_KIND,
  saleCardHit,
  salesCardSources,
  type SaleCustomerRow,
} from '@bolusi/modules/sales/screens';
import type { RefillOf } from '@bolusi/device/models/sync-status/model';
import { SellHome, type SellOpenTarget } from './src/screens/sales/SellHome.js';
import { EverywhereButton } from './src/screens/search/EverywhereButton.js';
import {
  ItemsHome,
  type ItemsOpen,
  type ItemsOpenTarget,
} from './src/screens/inventory/ItemsHome.js';
import { AuditLogScreen } from '@bolusi/modules/audit/screens';
import {
  DownloadProvider,
  downloadsFor,
  NO_STORE_VISITS,
  PERSON_RECORD_KIND,
  RecordHistoryProvider,
  RecordOpenerProvider,
  ToastProvider,
  useStoreSwitch,
  type HistoryRecord,
  type PlaceOpen,
  type StoreVisits,
  type VisitStore,
  type VoiceRecorder,
  staffChatCardsOf,
  useLeftChat,
  LeftAsProvider,
  PersonPhotos,
  type PersonPhotoControls,
  type HeldRecords,
  type StaffChatCards,
  type LocationAccess,
  type StaffChatFiles,
  type StaffChatPhotos,
  type ChatPhotoParts,
  type StaffChatVideos,
  type VideoCapture,
  type VideoPlayback,
} from '@bolusi/modules/screen-kit';
import { PersonPhotoSheet } from './src/screens/PersonPhotoSheet.js';
import { useBrowserHost } from './src/browser/host.js';
import { RequestWaitingScreen } from './src/browser/RequestWaitingScreen.js';
import { SignOutSheet } from './src/browser/SignOutSheet.js';
import type { PersonPhotoPicker } from './src/media/person-photo-picker.js';
import { leaveStep, Shown } from '@bolusi/modules/screen-kit/screens/leave-step';
import { systemClock } from '@bolusi/device/ports/clock';
import { renderZone } from './src/navigation/RootNavigator.js';
import { placeTabsShow, type SurfaceNav } from './src/navigation/surface.js';
import {
  emptyWorkspace,
  withDraft,
  withRoute,
  type UserWorkspace,
} from '@bolusi/device/state/user-workspaces';
import type { PlaceKeeping } from '@bolusi/device/state/kept-place';
import { ShareInSheet } from './src/screens/chat/ShareInSheet.js';
import type { SharedIn, ShareInPort, ShareKeeper } from './src/share-in/share-in.js';
import { useHardwareBack } from './src/navigation/useHardwareBack.js';
import {
  backTarget,
  resolveZone,
  type DeviceStatus,
  type ShellRoute,
} from '@bolusi/device/navigation/zone';
import type { LockReason } from '@bolusi/device/session/shell-session';
import { EnrollmentScreen } from './src/screens/enrollment/EnrollmentScreen.js';
import {
  afterLogin,
  canSubmitConfirm,
  canSubmitCredentials,
  chosenPersonalUserId,
  chosenStoreId,
  classifyFailure,
  initialEnrollmentState,
  needsDiscardConfirm,
  type EnrollmentState,
} from '@bolusi/device/models/enrollment/model';
import type { EnrollmentController } from '@bolusi/device/bootstrap/enrollment';
import {
  ApprovalPinScreen,
  type ApprovalPinScreenProps,
} from './src/screens/pin/ApprovalPinScreen.js';
import { ChangePinScreen } from './src/screens/pin/ChangePinScreen.js';
import { useLatestCallback } from './src/hooks/useLatestCallback.js';
import { StaffPinScreen } from './src/screens/pin/StaffPinScreen.js';
import { LimitsScreen } from './src/screens/staff/LimitsScreen.js';
import { RolesScreen } from './src/screens/staff/RolesScreen.js';
import { StoresScreen } from './src/screens/staff/StoresScreen.js';
import { StaffScreen } from './src/screens/staff/StaffScreen.js';
import type { PinTargetUser } from '@bolusi/device/models/pin/pin-target';
import { PinScreen } from './src/screens/pin/PinScreen.js';
import { PinSetupScreen } from './src/screens/pin/PinSetupScreen.js';
import { pinView } from '@bolusi/device/models/pin/model';
import { CHAT_VIDEO_MAX_SECONDS, phoneChannelId, REPORTS, type AppScreen } from '@bolusi/schemas';
import { AiLimitsScreen } from './src/screens/settings/AiLimitsScreen.js';
import { IdleLockScreen } from './src/screens/settings/IdleLockScreen.js';
import { AssistantScreen, type DraftCards } from './src/screens/assistant/AssistantScreen.js';
import { BackToAnswer } from './src/screens/assistant/BackToAnswer.js';
import { TaskDraftCard } from './src/screens/assistant/TaskDraftCard.js';
import { copyText } from './src/screens/chat/copy-text.js';
import { ChatHome, type ChatAsked } from './src/screens/chat/ChatHome.js';
import type { ChatVoices } from './src/screens/chat/voice.js';
import { AheadScreen } from './src/screens/assistant/AheadScreen.js';
import { BerandaScreen } from './src/screens/assistant/BerandaScreen.js';
import {
  BerandaReportsSheet,
  BerandaSections,
  type BerandaSectionsProps,
  ReportsScreen,
  type BerandaSection,
} from './src/screens/assistant/ReportsScreen.js';
import type { AheadPlace } from '@bolusi/device/models/assistant/ahead';
import type { OverviewPlace } from '@bolusi/device/models/assistant/overview';
import { DevicesScreen } from './src/screens/settings/DevicesScreen.js';
import { ChangePasswordScreen } from './src/screens/settings/ChangePasswordScreen.js';
import { RenameDeviceScreen } from './src/screens/settings/RenameDeviceScreen.js';
import { SettingsScreen } from './src/screens/settings/SettingsScreen.js';
import { DeviceSetupRoute } from './src/screens/setup/DeviceSetupRoute.js';
import type { PermissionPort } from './src/push/permission.js';
import { SwitcherScreen } from './src/screens/switcher/SwitcherScreen.js';
import { roleLabel } from './src/screens/switcher/UserRow.js';
import {
  initialsOf,
  switcherState,
  tapTarget,
  type SwitcherUser,
} from '@bolusi/device/models/switcher/model';
import { SyncStatusScreen } from './src/screens/sync-status/SyncStatusScreen.js';
import type { UpdateCheckResult } from './src/bootstrap/app-updates.js';
import {
  dataArriving,
  dataStalled,
  firstSyncPercent,
  syncChipState,
  type SyncStatusInput,
} from '@bolusi/device/models/sync-status/model';
import { setDataArriving } from '@bolusi/ui/arrival';
import { syncChipAccessibilityLabels } from './src/screens/sync-status/chip-a11y.js';
import { CaptureScreen } from './src/media/CaptureScreen.js';
import type { CaptureSurface } from './src/media/CaptureHost.js';
import { createAskPhotoReader } from '@bolusi/device/media/ask-photo';
import type { SignatureSurface } from './src/media/SignatureHost.js';
import { SignaturePadScreen } from './src/media/SignaturePadScreen.js';
import { phoneHandoff, type SentFilesPlatform } from './src/media/sent-files.js';
import type { VideoSurface } from './src/media/VideoHost.js';
import { VideoScreen } from './src/media/VideoScreen.js';
import type { ScanSurface } from './src/media/ScanHost.js';
import { ScanScreen } from './src/media/ScanScreen.js';
import {
  MUTABLE_PUSH_CATEGORIES,
  type DeviceInfo,
  type MutablePushCategory,
} from '@bolusi/device/models/settings/model';
import {
  openAppNotificationSettings,
  openNotificationSettings,
} from './src/push/notification-settings.js';
import { DEFAULT_TONE } from './src/push/notices.js';
import type { ChatToneChoice } from './src/push/use-notices.js';
import type { PushRouteRequest } from './src/push/router.js';
import { errorCodeOrUnexpected, PLATFORM_PERMISSION, type PinAttemptRow } from '@bolusi/core';
import type { AiLimitControls } from '@bolusi/device/bootstrap/ai-limits';
import type { AssistantControls, OverviewControls } from '@bolusi/device/bootstrap/assistant';
import type { ChatController } from '@bolusi/device/bootstrap/chat';
import { unreadTotal } from '@bolusi/device/models/chat/view';
import { storeKindOf } from '@bolusi/device/models/staff/stores';
import type { DeviceControls } from '@bolusi/device/bootstrap/devices';
import type { StaffControls } from '@bolusi/device/bootstrap/staff';
import { NOTES_MODULE_ID } from '@bolusi/modules/notes';
import {
  REPAIR_DOCUMENT_KIND,
  REPAIR_MODULE_ID,
  customerIntakeDraft,
  keptIntakeDraft,
  landsOnBeranda,
  parseIntakeDraft,
  REPAIR_OP,
  parseRepairDraft,
  placeMap,
  readableReports,
  jobsOf,
  placesAt,
  sectionsOf,
  shows,
  repairAbilities,
  repairSettingsAccess,
  startedByOther,
  type PlaceKey,
  type PlaceSections,
  type RepairDraft,
  BELANJA_TAB,
  screenOpener,
} from '@bolusi/modules/repair';
import { APPROVAL_PERMISSION } from '@bolusi/modules/approvals';
import {
  CUSTOMER_RECORD_KIND,
  bookingsCount,
  everywhereSources,
  AnsweredRequests,
  type AnswerTap,
  leaverHolds,
  useBookingsWaiting,
  BOOKING_RECORD_KIND,
  recordOpener,
  type OpenedKind,
  NewServisanCard,
  RepairPricesCard,
  MessageDraftCard,
  EverywhereSearch,
  repairSearchSources,
  customerCardHit,
  customerSearchSources,
  ticketCardHit,
  moneyRuntimeOf,
  payRuntimeOf,
  phoneDocumentPrinter,
  salesRuntimeOf,
  canUseOpeningKit,
  tn,
  whatsAppAppUrl,
  whatsAppUrl,
  type RepairRuntime,
  type StoreSetup,
  type StoreSetupStep,
  type LearnPage,
  LearnHereProvider,
  MissedRepairsScreen,
  PracticeOffer,
  PracticeProgress,
  RepairRuntimeProvider,
  StartScreen,
  type StartJob,
  type PracticeStart,
  openLink,
  useRequestsWaiting,
} from '@bolusi/modules/repair/screens';
import {
  OwnPay,
  opensOwnPay,
  opensClock,
  ClockAsk,
  ClockReminder,
  noteSignIn,
  PayRuntimeProvider,
  tpay,
  type PayRuntime,
} from '@bolusi/modules/pay/screens';
import {
  keepsBooks,
  managesCategories,
  managesPaymentMethods,
  recordsCosts,
  type CostPrefill,
  type KasOpenTarget,
} from '@bolusi/modules/money';
import {
  CostDraftCard,
  MoneyRuntimeProvider,
  OpenFirstProvider,
  tm,
  type MoneyRuntime,
  type TaxPaymentOpen,
} from '@bolusi/modules/money/screens';
import { INVENTORY_PERMISSION, MOVEMENT_RECORD, opensTransfers } from '@bolusi/modules/inventory';
import {
  ITEM_RECORD_KIND,
  TRANSFER_RECORD_KIND,
  inventorySearchSources,
  itemCardHit,
  TransferDraftCard,
  transferCardHit,
  transferCardSources,
} from '@bolusi/modules/inventory/screens';
import {
  buysParts,
  opensBills,
  opensPurchasing,
  type OrderDraft,
} from '@bolusi/modules/purchasing';
import {
  BILL_RECORD_KIND,
  billCardHit,
  billCardSources,
  ORDER_RECORD_KIND,
  OrderDraftCard,
  PurchasingRuntimeProvider,
  SUPPLIER_RECORD_KIND,
} from '@bolusi/modules/purchasing/screens';
import { managesSearchWords } from '@bolusi/modules/search-words';
import {
  InventoryRuntimeProvider,
  requestsAskedLabel,
  ti,
  useRequestsAsked,
} from '@bolusi/modules/inventory/screens';
import { parseNoteDraft, type NoteDraft, type NotesRuntime } from '@bolusi/modules/notes/screens';
import { formatRelative, t, type Locale } from '@bolusi/i18n';

/**
 * Services and state supplied by bootstrap; tests can supply the same interface.
 */
export interface AppProps {
  /** Opens Latihan from Mulai; absent while practising. */
  readonly onPractice?: ((start: PracticeStart) => void) | undefined;
  /** The page a lesson just left was opened from: shown again, then `onLearnedOn`. */
  readonly learnedOn?: LearnPage | null | undefined;
  readonly onLearnedOn?: (() => void) | undefined;
  /** Whether this is the person's own phone, not one of the store's; null until that is known. */
  readonly ownPhone?: boolean | null | undefined;
  /**
   * This is the practice: its strip stays over every screen, and switching person, Tanya AI and the
   * settings are not offered, because those are real. Absen and Tim are the made-up store's.
   */
  readonly practice?:
    | { readonly bar: (topInset: number) => React.JSX.Element; readonly onLeave: () => void }
    | undefined;
  readonly device: DeviceStatus;
  readonly users: readonly SwitcherUser[] | null;
  readonly usersError: string | null;
  /** Everyone's name by id, from the directory: a personal phone signs in only its own person. */
  readonly names?: Readonly<Record<string, string>>;
  readonly pinRow: (userId: string) => PinAttemptRow | null;
  readonly now: number;
  /**
   * The clock the repair screens count from (an intake's ready-by, how long a phone has waited).
   * The system clock unless a preview pins its demo time.
   */
  readonly clock?: (() => number) | undefined;
  readonly session: { readonly userId: string } | null;
  readonly locked: boolean;
  /** Why it is locked, and whose account it is about when they may no longer sign in here. */
  readonly lockReason?: LockReason | null | undefined;
  readonly removedName?: string | null | undefined;
  /** Live operation-sync state. */
  readonly sync: SyncStatusInput;
  readonly onSyncNow: () => void;
  /**
   * Syncs for a page pulled down: settles with what it failed with, or null once through. Absent
   * where nothing syncs (Latihan): pages are not pulled down.
   */
  readonly onPullSync?: (() => Promise<string | null>) | undefined;
  /**
   * 06 §5.2 (e)'s "manual retry from the sync-status screen" — `MediaClient.requestManual()` (task 130).
   *
   * A SEPARATE PROP FROM `onSyncNow`, because they are separate loops. FR-1138 makes the media drain
   * and the op push independent by construction (`media/client.ts`'s header: they share no state), so
   * folding the media retry into the sync button would make the tap on a `failed` photo chip either
   * do nothing to that photo or restart something the user did not ask for.
   */
  readonly onRetryMedia: () => void;
  /** The signed-in person has dealt with these refused changes: theirs, or of someone who left. */
  readonly onMarkRejectedHandled?: (opIds: readonly string[]) => void;
  /** "Cek pembaruan" when another device runs a newer app; absent where updates are off. */
  readonly onCheckForUpdate?: (() => Promise<UpdateCheckResult>) | undefined;
  /**
   * §5's Error retry on the User Switcher — re-run the directory read (`AppSessionController.refresh`).
   *
   * The switcher's error state is reached when that read THREW (`usersError`), so the only action
   * that can clear it is running it again. Nothing else on this shell can.
   */
  readonly onRetryUsers: () => void;
  /**
   * The in-app capture surface while a capture is running, or `null`/`undefined` when none is
   * (06 §2.1; task 130). Built by `useCaptureHost` at the composition root, because the promise the
   * notes editor awaits has to outlive the screen that shows the viewfinder.
   *
   * It replaces the SHELL ZONE only — never the gate's verdict. `resolveZone` still decides first,
   * so an idle lock, a revocation or a pending PIN beats an open camera (see the render below).
   */
  readonly capture?: CaptureSurface | null;
  /**
   * The signature pad while a customer is signing (06 §2.3), from `useSignatureHost`. Rendered
   * exactly like `capture`: it wins the screen inside the shell zone only, so a lock still wins.
   */
  readonly signature?: SignatureSurface | null;
  /** The code scanner while it looks for a barcode or QR code, from `useScanHost`; like `capture`. */
  readonly scan?: ScanSurface | null;
  /** The video recorder or player while one is open, from `useVideoHost`; like `capture`. */
  readonly video?: VideoSurface | null;
  /** The approval PIN prompt or its setup while open, from `useApprovalPinHost`; like `capture`. */
  readonly approval?: ApprovalPinScreenProps | null;
  /** Settings › PIN persetujuan, for someone who makes decisions here; absent hides the row. */
  readonly onOpenApprovalPin?: (() => void) | undefined;
  /**
   * The notes module surface at the `home` route (task 96). A `NotesRuntime` bound over the composed
   * command/query runtimes + media client + a session identity (04 §7). `undefined` until a live
   * session-scoped runtime is wired (the shell is still pre-session — `session` is `null` today), in
   * which case `home` stays the empty shell rather than faking a surface that cannot query.
   */
  readonly notes?: NotesRuntime | undefined;
  /**
   * The repair module surface (slice 1). When present it is the `home` surface, ahead of notes,
   * because the repair ticket is what the stores use the app for.
   */
  readonly repair?: RepairRuntime | undefined;
  /**
   * The other stores this person may act on from here (a store visit, owner decision 2026-12-09).
   * While one is open, `repair` is that store's runtime and the shell offers its Perlu dicek and Kas
   * only. Absent on a device whose person works at one store.
   */
  readonly stores?: StoreVisits | undefined;
  /**
   * Submit a PIN for `userId`. Resolves TRUE when a session opened (task 119), FALSE when the PIN was
   * wrong or not taken now, and REJECTS when it could not be checked (the phone's storage failed).
   *
   * The result is load-bearing, not informational. `resolveZone` step 3 keeps rendering the pad
   * while `pinFor` is set — even once a session exists — so something has to tell the shell the
   * unlock succeeded and the pending PIN target is spent. Nothing did, because until this task
   * `onSubmitPin` was `() => undefined` and no submission had ever succeeded: the shell had a
   * success path it could not reach and therefore never had to clear. A caller that does not
   * authenticate (the web harness) returns `void` and the pad simply stays put.
   */
  readonly onSubmitPin: (userId: string, pin: string) => void | Promise<boolean>;
  /**
   * THE ACTIVE USER'S RETAINED WORK (SEC-AUTH-08; api/02-auth §6.4; task 155) — `ShellSession`'s
   * workspace, forwarded by `Root`, or `null` when nobody is signed in.
   *
   * This is the READ half of task 133's retention path, which shipped with a producer and no
   * consumer: a lock preserved the workspace, an unlock restored it, and no screen ever looked at
   * it, so a half-typed note was still lost on a real device. The shell reads two things out of it —
   * the route the user was on, and the notes module's draft — and treats the draft as OPAQUE
   * (`drafts` is `Record<string, unknown>` by design; only the module knows the shape).
   *
   * Absent for hosts with no session to retain into (the web gallery), which is why it is optional.
   */
  readonly workspace?: UserWorkspace | null;
  /**
   * Write the active user's work back into retention (task 155). Bound to
   * `AppSessionController.updateWorkspace`, which is keyed by the SIGNED-IN user and ignores a write
   * for anyone else — so this seam cannot be used to smuggle one user's work into another's slot.
   */
  readonly onWorkspaceChange?: ((next: UserWorkspace) => void) | undefined;
  /**
   * Drafts that belong to the device, by module id: an unfinished intake anyone signed in here may
   * carry on with (Joseph, 2026-10-31). Null when nobody is signed in; absent without a session.
   */
  readonly deviceDrafts?: Readonly<Record<string, unknown>> | null;
  readonly onDeviceDraftChange?: ((moduleId: string, draft: unknown) => void) | undefined;
  readonly onSelectLocale: (locale: Locale) => void;
  /** "Nada pesan" on this phone; absent where nothing notifies (web). */
  readonly chatTone?: ChatToneChoice | undefined;
  /**
   * Change the signed-in user's PIN (api/02-auth §6.6; task 186a), driven by the session controller.
   * Resolves on success; REJECTS with the flow's DomainError so `ChangePinScreen` maps it to the pad.
   */
  readonly onChangePin: (currentPin: string, newPin: string) => Promise<void>;
  /**
   * Lock now, so the signed-in person enters their PIN again: what a read the server refused their
   * PIN for offers (core `PIN_REFUSED`). Absent where there is no session to lock (the web gallery).
   */
  readonly onLock?: (() => void) | undefined;
  /**
   * Make a first PIN for a user who has none (api/02-auth §6.6). Resolves once it is stored; REJECTS
   * with the flow's DomainError. The shell then signs them in through `onSubmitPin`.
   */
  readonly onSetFirstPin?: ((userId: string, pin: string) => Promise<void>) | undefined;
  /**
   * On a person's own phone: a main owner makes a new PIN with their account password instead of the
   * old PIN. REJECTS with an `ApprovalPinError`. Absent on a store's phone.
   */
  readonly onReplaceForgottenPin?:
    ((userId: string, password: string, newPin: string) => Promise<void>) | undefined;
  /**
   * Does the signed-in user hold `auth.pin_unlock` (task 186b)? Drives whether the Settings "Unlock a
   * PIN" row is offered — the owner Unlock entry is absent for a non-owner. From the session snapshot,
   * so it re-derives on a user switch. Core still enforces the permission, so this is a UX gate.
   */
  readonly canUnlock: boolean;
  /** May the signed-in person decide conflicts (`platform.conflict_acknowledge`)? Absent: no. */
  readonly canDecideConflicts?: boolean | undefined;
  /**
   * The device directory as owner-unlock targets (task 186b), each with a caller-derived `lockedOut`
   * flag. Loaded on demand when the Unlock screen opens (the effect below), so the owner sees the
   * current lockout state rather than a snapshot from an earlier refresh. Bound to
   * `AppSessionController.listPinTargets`.
   */
  readonly listPinTargets: () => Promise<readonly PinTargetUser[]>;
  /**
   * Clear a target user's PIN lockout (api/02-auth §6.5.1; task 186b), driven by the session
   * controller as the acting owner. Resolves on success; REJECTS with the flow's DomainError so
   * `StaffPinScreen` maps it (`INVALID_TRANSITION → notLocked`). No verifier is computed — the
   * owner never learns the PIN — so unlike Change PIN there is nothing to drain afterward.
   */
  readonly onClearLockout: (targetUserId: string) => Promise<void>;
  /**
   * Does the signed-in user hold `auth.user_reset_pin` (task 186b-2)? Gates the Settings "Reset a PIN"
   * row. From the session snapshot; core still enforces it, so this is a UX gate.
   */
  readonly canReset: boolean;
  /**
   * Reset a target user's PIN to the owner-typed `newPin` (api/02-auth §6.6; task 186b-2), driven by the
   * session controller as the acting owner. Resolves on success; REJECTS with the flow's DomainError so
   * `StaffPinScreen` maps it (the §6.6 privileged-target refusal). Enqueues a verifier carrying the OWNER
   * as its actor, so the drain POSTs the owner in `X-Acting-User` (never the target).
   */
  readonly onResetPin: (targetUserId: string, newPin: string) => Promise<void>;
  /**
   * The owner's staff management, Settings › Karyawan (owner decision 2026-10-27). Absent for anyone
   * who may not add staff here, and on a build with no server wire; then the row is absent too.
   */
  readonly staff?: StaffControls | undefined;
  /**
   * Rename this phone (Settings › device), for someone who may register devices here. Online only;
   * REJECTS with a `StaffAdminError`. Absent for everyone else, and then the action is absent too.
   */
  readonly onRenameDevice?: ((name: string) => Promise<void>) | undefined;
  /**
   * Change the account password (Settings › security), for the main owner, who registers devices
   * with it. Online only; REJECTS with a `PasswordChangeError`. Absent for everyone else.
   */
  readonly onChangePassword?:
    ((currentPassword: string, newPassword: string) => Promise<void>) | undefined;
  /**
   * Settings › Perangkat (owner decision 2026-11-25): the store's devices and blocking a lost one, for
   * someone who may block devices here. Online only. Absent for everyone else, and then the row too.
   */
  readonly devices?: DeviceControls | undefined;
  /** "Batas biaya AI", for someone who sets limits; REJECTS with a `StaffAdminError`. */
  readonly aiLimits?: AiLimitControls | undefined;
  /** "Tanya AI"; absent for someone who may not ask, so the account menu has no row for it. */
  readonly assistant?: AssistantControls | undefined;
  /** The signed-in person's chats; absent where the device cannot reach the staff chat. */
  readonly chat?: ChatController | undefined;
  /** Colleagues' profile photos, for the avatars; absent, and in Latihan, they are initials. */
  readonly personPhotos?: PersonPhotoControls | undefined;
  /** This phone's camera and gallery for the person's own profile photo. */
  readonly personPhotoPicker?: PersonPhotoPicker | undefined;
  /** Beranda's cards; absent for someone who may not open Beranda (`platform.view_overview`). */
  readonly overview?: OverviewControls | undefined;
  /** The microphone for Tanya AI's questions asked out loud; absent where nothing can record. */
  readonly useVoiceRecorder?: (() => VoiceRecorder | undefined) | undefined;
  /** Reads a file of the app's in base64, bound at index.ts; absent, no photo is asked about. */
  readonly fileBase64?: ((uri: string) => Promise<string>) | undefined;
  /** Chooses a PDF, Excel or CSV file for a question to Tanya AI. */
  readonly pickQuestionFile?: ChatPhotoParts['pickFile'];
  /** Keeping and playing voice notes in the staff chat; absent where the device can do neither. */
  readonly chatVoices?: Pick<ChatVoices, 'keep' | 'usePlayback'> | undefined;
  /** Chat: choosing a document or a saved video, and what the phone does with a sent file. */
  readonly chatFiles?:
    | (Pick<StaffChatFiles, 'pick' | 'pickVideo'> &
        ({ readonly hand: SentFilesPlatform } | Pick<StaffChatFiles, 'handoff'>))
    | undefined;
  /** Chat: reads where the phone is, for "Kirim lokasi saya"; absent where it cannot. */
  readonly chatLocation?: LocationAccess | undefined;
  /** What another app shared in, waiting for the person signed in; null for nothing. */
  readonly sharedIn?: SharedIn | null | undefined;
  /** How it is read, and kept as theirs once they send it. */
  readonly shareIn?:
    { readonly port: ShareInPort; readonly keeper: ShareKeeper | undefined } | undefined;
  /** It was sent, or let go. */
  readonly onSharedInDone?: ((share: SharedIn) => void) | undefined;
  /** Chat: the video recorder and player; absent on a device without them. */
  readonly chatVideos?: { readonly record: VideoCapture; readonly play: VideoPlayback } | undefined;
  readonly locale: Locale;
  readonly deviceInfo: DeviceInfo;
  /**
   * A deep-link navigation requested by a notification tap (api/04-push §4), driven by `Root`'s push
   * router. A fresh object per tap, applied by the effect below via `setRoute` — the shell owns its
   * route, so the composition root asks rather than reaches in. `null`/`undefined` on every render
   * that is not a tap (the web harness never sets it). See `src/push/router.ts`.
   */
  readonly pushRoute?: PushRouteRequest | null;
  /**
   * The enrollment caller (api/02-auth §4). `login` mints the control session + store list;
   * `enroll` registers the device, appends the genesis, persists the identity, and starts the loop.
   * Root supplies the real one (index.ts binds the transports + keystore + runtime); a test injects a
   * fake. Both reject on failure, and the wizard buckets it (`classifyFailure`).
   */
  readonly enrollment: EnrollmentController;
  /**
   * Set while this device should be asked, once, to allow notifications (`push/permission.ts`):
   * `true` is "Nyalakan" (the OS prompt follows), `false` is "Nanti saja". Null when not asking.
   */
  readonly onAnswerNotifications?: ((allow: boolean) => void) | null | undefined;
  /** The tapped notification was taken up (or could not be opened): it is not handed over again. */
  readonly onPushRouteTaken?: (() => void) | undefined;
  /** Mounted out of sight behind the lock, until its person is back (`bootstrap/HeldApp.tsx`). */
  readonly held?: boolean | undefined;
  /** A lock now keeps what is open for this person's return. */
  readonly keepsThroughLock?: boolean | undefined;
  /** The web app's: the place a person was on, kept for when its page is loaded again. */
  readonly placeKept?: PlaceKeeping | undefined;
  /** Told the page or place in front whenever it changes (`bootstrap/HeldApp.tsx`). */
  readonly onPageShown?: ((page: ShownPage) => void) | undefined;
  /** The lock in front dropped what was open, so it promises nothing. */
  readonly lockDropped?: boolean | undefined;
  /** This phone's first-run setup waits for the signed-in person: it opens on their first unlock. */
  readonly setupPending?: boolean | undefined;
  /** The setup was finished or put off, so it does not open by itself again. */
  readonly onSetupDone?: (() => void) | undefined;
  /** The permissions the setup asks up front, with their reason; absent where none are bound. */
  readonly cameraPermission?: PermissionPort | undefined;
  readonly notificationPermission?: PermissionPort | undefined;
}

/** A page over the places, or the place in front. */
export type ShownPage = ShellRoute | HomeTab;

/** The app, and how each screen was left: kept over a lock, and gone once somebody else signs in. */
export default function App(props: AppProps): React.JSX.Element {
  return (
    <LeftAsProvider personId={props.session?.userId ?? null}>
      <PersonPhotos
        photos={props.personPhotos}
        mayRemove={props.repair?.hasPermission(PLATFORM_PERMISSION.chatReadAll) === true}
      >
        <AppScreens {...props} />
      </PersonPhotos>
    </LeftAsProvider>
  );
}

function AppScreens(props: AppProps): React.JSX.Element {
  // Live system insets from the entry's SafeAreaProvider; null where there is none (tests, web).
  const safeArea = useContext(SafeAreaInsetsContext);
  const bottomInset = useBottomInset();
  const [route, setRoute] = useState<ShellRoute>('home');
  /** "PIN karyawan" opened from "Karyawan" for one person's first PIN; back returns to Karyawan. */
  const [staffPinFor, setStaffPinFor] = useState<string | null>(null);
  const [pinFor, setPinFor] = useState<string | null>(null);
  // Wrong PINs typed for one person since their pad opened. Each one remounts the pad in its error
  // state, which clears the dots and shows "PIN salah" again, even on a second wrong PIN in a row.
  // `checked` is false when the last one could not be checked at all, which is no wrong PIN.
  const [wrongPins, setWrongPins] = useState<{
    readonly userId: string;
    readonly count: number;
    readonly checked: boolean;
  }>({ userId: '', count: 0, checked: true });
  // A pad opened afresh starts clean, not with the last visit's "PIN salah".
  useEffect(() => setWrongPins({ userId: '', count: 0, checked: true }), [pinFor]);
  /**
   * The user asked to open the switcher while a session is open — the voluntary quick-switch
   * (task 143; api/02-auth §6.2). `resolveZone` turns this into the switcher zone only when a session
   * is live; it is cleared the moment the switch lands on a shell surface (abandoned back, or a
   * completed switch), so a stale intent can never re-open the roster over the incoming user's shell.
   */
  const [switching, setSwitching] = useState(false);
  // The avatar's menu (switch user, settings), open over the home surface.
  const [accountMenu, setAccountMenu] = useState(false);
  /** "Foto profil", opened from the account menu. */
  const [ownPhoto, setOwnPhoto] = useState(false);
  // The search over every place shown here, opened from the header over the place in front.
  const [searching, setSearching] = useState(false);
  // What was searched, kept when a result opens so the next search starts on it. Back drops it, and
  // it is only ever given to the person who typed it.
  const searched = useRef({ userId: '', text: '' });
  const closeSearch = useCallback((): void => {
    searched.current = { userId: '', text: '' };
    setSearching(false);
  }, []);
  // The home tab (Servisan or Kas) is the person's own: whoever signs in next starts on Servisan.
  const [homeTab, setHomeTab] = useState<{
    readonly userId: string;
    readonly tab: HomeTab;
    /** The place that opened this one, which back returns to. */
    readonly returnTo: HomeTab | null;
  }>({ userId: '', tab: 'repair', returnTo: null });
  /**
   * The user asked to RE-ENROL this device from the empty-roster switcher (task 168, D27). Feeds
   * `resolveZone`, which decides whether it is honoured — device status, an idle lock and a pending
   * PIN all beat it, so setting this can never render the wizard over a locked device that someone
   * can still open.
   */
  const [reenrolling, setReenrolling] = useState(false);
  /** True while a login or enroll request is in flight (see `runLogin`). */
  const enrollRequestRef = useRef(false);
  const browser = useBrowserHost();
  /** The wizard from its first step; a browser suggests its own name. */
  const freshEnrollment = (revoked = false): EnrollmentState => ({
    ...initialEnrollmentState(revoked),
    deviceName: browser?.name ?? '',
  });
  const [enrollment, setEnrollment] = useState<EnrollmentState>(() =>
    freshEnrollment(props.device === 'revoked'),
  );
  /** "Keluar" was tapped in a browser's account menu. */
  const [signingOut, setSigningOut] = useState(false);
  const [discardPrompt, setDiscardPrompt] = useState(false);
  /**
   * Which rejected op has its §8.4-item-4 technical detail disclosed (task 130).
   *
   * The op ID rather than a boolean, so opening a second row closes the first — a list where every
   * tap leaves another block expanded turns the one section that must never be skimmed into a wall.
   * Tapping the open row closes it, which is the only way back out of a disclosure with no chrome.
   */
  const [rejectedDetailFor, setRejectedDetailFor] = useState<string | null>(null);
  /**
   * The owner's staff PIN list, loaded ON DEMAND when the `staffPins` route opens. The screen takes a
   * caller-loaded list; loading it only while that screen shows keeps a directory + per-user lockout
   * read off every other render. `loading` starts true so the screen shows its loading state until the
   * first read resolves — never an empty list flash before data.
   */
  const [pinTargets, setPinTargets] = useState<{
    readonly loading: boolean;
    readonly users: readonly PinTargetUser[];
    readonly error: string | null;
  }>({ loading: true, users: [], error: null });

  /**
   * ── WORK RETENTION ACROSS A LOCK (SEC-AUTH-08; task 155) ──────────────────────────────────────
   *
   * THE ONE DISTINCTION THIS CODE EXISTS TO GET RIGHT, in task 130's words: a transient null identity
   * is a LOCK, not a switch. `A → null → A` must return A's editor exactly as they left it (the
   * switcher promises it in so many words — "Pekerjaanmu aman", SwitcherScreen.tsx:7-11), while
   * `A → null → B` must land B on B's own home with none of A's work anywhere near the screen.
   * Retention that restored A's draft into B's session would be a PRIVACY DEFECT, not a UX bug.
   *
   * HOW THE DISTINCTION IS ENFORCED, in three layers, none of which is a comment:
   *   1. The KEY. `SessionManager` stores work under `userId` and hands back only that user's on
   *      `switchTo` (task 14); `restoreWorkspace` re-checks `ownerUserId` at the boundary (task 133).
   *      B's unlock therefore yields `emptyWorkspace(B)` — there is no path by which A's bytes are
   *      handed to B in the first place. That is the load-bearing control and it is not mine.
   *   2. NO SHELL-LOCAL COPY. `App` survives the lock (only the ZONE changes), so the obvious
   *      implementation — remember the draft in `useState` here and hand it back on remount — leaks
   *      A's work to B by construction. There is deliberately no such state: the ONLY draft this
   *      component knows is derived, every render, from the workspace of whoever is signed in NOW.
   *   3. The owner check below, which selects that workspace. Belt and braces over (1), in the same
   *      spirit as `ShellSession.snapshot`'s own — it makes a future refactor that starts forwarding
   *      a stale snapshot fail closed (empty screen) rather than open (B reads A's note).
   */
  const sessionUserId = props.session?.userId ?? null;
  // A read the server refused this person's PIN for offers the lock screen, where the PIN they
  // enter goes to the server afresh.
  const { onLock, keepsThroughLock } = props;
  const signInAgain = useMemo(
    () =>
      onLock === undefined
        ? null
        : {
            label: t('core.action.signInAgain'),
            hint: t('core.pinRefused.hint'),
            onPress: () => (keepsThroughLock === true ? onLock() : leaveHome(onLock)),
          },
    [onLock, keepsThroughLock],
  );
  const retained = props.workspace ?? null;
  const workspace =
    retained !== null && sessionUserId !== null && retained.ownerUserId === sessionUserId
      ? retained
      : null;

  /**
   * THE ROUTE COMES BACK WITH THE USER — and only with the RIGHT user (task 155, consuming task 133's
   * `withRoute`, which until now was a genuinely dead export).
   *
   * `route` is `App` state and `App` does not unmount across a lock, so without this the shell simply
   * kept whatever route was showing: A locked on Sync Status and B unlocked onto Sync Status, A's
   * position inherited by a different person. Adjusting state DURING render (React's documented
   * alternative to a prop-change effect) rather than in a `useEffect` is what keeps B from rendering
   * one frame of A's surface before the correction lands.
   *
   * `workspace` is null while locked and for a user with nothing retained, so the fallback is `home`
   * — B's own landing surface, never the outgoing user's.
   */
  const [routeOwner, setRouteOwner] = useState<string | null>(sessionUserId);
  /**
   * Where Back from Sync Status goes: the route it was opened from, however it was opened (a header
   * chip, the Settings row, a notification tap). Recorded during render, like `routeOwner`, so the
   * frame that first shows Sync Status already knows its way back.
   */
  const [shownRoute, setShownRoute] = useState<ShellRoute>(route);
  const [syncReturn, setSyncReturn] = useState<ShellRoute>('home');
  /**
   * Sync Status or Absen was opened over the home surface, which stays mounted underneath (see the
   * `shell` renderer), so the open servisan, its step and anything typed are still there.
   */
  const [homeUnder, setHomeUnder] = useState(false);
  // The setup ends where it was opened from: Settings when reopened there, else the home surface.
  const [setupReturn, setSetupReturn] = useState<ShellRoute>('home');
  if (routeOwner !== sessionUserId) {
    const restored = workspace?.route ?? 'home';
    setRouteOwner(sessionUserId);
    setRoute(restored);
    // Never another user's way back: a restored Sync Status returns home.
    setShownRoute(restored);
    setSyncReturn('home');
    setHomeUnder(false);
  } else if (shownRoute !== route) {
    setShownRoute(route);
    setHomeUnder(
      (route === 'syncStatus' || route === 'clock') && (shownRoute === 'home' || homeUnder),
    );
    if (route === 'syncStatus') setSyncReturn(shownRoute);
  }

  /**
   * The freshest workspace, readable synchronously by the publishers below. A ref because two
   * publishes can happen in the SAME commit (a keystroke that also moved the route): the second must
   * compose onto the first's result, not onto the props of a render that has already been superseded.
   */
  const workspaceRef = useRef<UserWorkspace | null>(workspace);
  workspaceRef.current = workspace;
  const userIdRef = useRef<string | null>(sessionUserId);
  userIdRef.current = sessionUserId;
  const onWorkspaceChange = props.onWorkspaceChange;

  /**
   * Apply `mutate` to the ACTIVE user's workspace and write it through. No session ⇒ nothing is
   * retained: a lock has already cleared the identity, and a write with no owner is exactly the
   * cross-user smuggling the `ownerUserId` field exists to make impossible.
   *
   * A mutation that returns its own input publishes NOTHING — every write emits, and an emit
   * re-renders this tree, so an unconditional publish would be an infinite loop rather than a
   * write-through.
   */
  const publishWorkspace = useCallback(
    (mutate: (base: UserWorkspace) => UserWorkspace): void => {
      const userId = userIdRef.current;
      if (userId === null || onWorkspaceChange === undefined) return;
      const held = workspaceRef.current;
      const base = held !== null && held.ownerUserId === userId ? held : emptyWorkspace(userId);
      const next = mutate(base);
      if (next === base) return;
      workspaceRef.current = next;
      onWorkspaceChange(next);
    },
    [onWorkspaceChange],
  );

  /** The notes module's retained draft, re-derived every render — see layer 2 above. */
  const restoredNotesDraft = useMemo<NoteDraft | null>(
    () => (workspace === null ? null : parseNoteDraft(workspace.drafts[NOTES_MODULE_ID])),
    [workspace],
  );

  /**
   * The notes surface's write-through. Stable, so the editor's publish effect does not re-fire on
   * every render of this component — which is what stops the keystroke → publish → re-render →
   * publish cycle from running away.
   */
  const publishNotesDraft = useCallback(
    (draft: NoteDraft | null): void => {
      publishWorkspace((base) => {
        const current = base.drafts[NOTES_MODULE_ID] ?? null;
        // STRUCTURAL, not identity. The editor builds a fresh draft object on the render its publish
        // effect fires, so an identity check (`current === draft`) never matches an unchanged draft
        // and every render would write a new object — a re-render-per-write feedback loop that OOMs
        // the composed lane (observed). Comparing VALUES makes an equal re-publish a genuine no-op, so
        // only a real edit moves retention.
        if (sameNotesDraft(current, draft)) return base;
        return withDraft(base, NOTES_MODULE_ID, draft);
      });
    },
    [publishWorkspace],
  );

  /**
   * The repair draft to restore. A handover in progress is this person's own, retained in their
   * workspace like a notes draft. An unfinished intake belongs to the device: whoever signs in may
   * carry on with it, and it names who started it. One an older version kept in the workspace still
   * comes back, and moves to the device on its next change.
   */
  const deviceIntake = useMemo(
    () =>
      sessionUserId === null ? null : parseIntakeDraft(props.deviceDrafts?.[REPAIR_MODULE_ID]),
    [sessionUserId, props.deviceDrafts],
  );
  const restoredRepairDraft = useMemo<RepairDraft | null>(() => {
    const own = workspace === null ? null : parseRepairDraft(workspace.drafts[REPAIR_MODULE_ID]);
    return own?.kind === 'handover' ? own : (deviceIntake ?? own);
  }, [workspace, deviceIntake]);
  const intakeStartedBy =
    sessionUserId === null ? null : startedByOther(deviceIntake, sessionUserId);

  const sessionName = (props.users ?? []).find((user) => user.id === sessionUserId)?.name ?? '';
  const sessionNameRef = useRef(sessionName);
  sessionNameRef.current = sessionName;
  const deviceIntakeRef = useRef<unknown>(props.deviceDrafts?.[REPAIR_MODULE_ID] ?? null);
  deviceIntakeRef.current = props.deviceDrafts?.[REPAIR_MODULE_ID] ?? null;
  // A null clears the slot of whatever this person last kept: the intake's on the device, a
  // handover's here. Never a colleague's: an empty handover a colleague opens must not drop the
  // intake waiting on the device.
  const lastRepairKind = useRef<{ userId: string | null; kind: RepairDraft['kind'] | null }>({
    userId: sessionUserId,
    kind: null,
  });
  if (lastRepairKind.current.userId !== sessionUserId) {
    lastRepairKind.current = { userId: sessionUserId, kind: null };
  }
  const onDeviceDraftChange = props.onDeviceDraftChange;

  const publishRepairDraft = useCallback(
    (draft: RepairDraft | null): void => {
      const userId = userIdRef.current;
      const kind = draft?.kind ?? lastRepairKind.current.kind;
      if (draft !== null) lastRepairKind.current = { userId, kind: draft.kind };
      if (kind === 'intake' && userId !== null && onDeviceDraftChange !== undefined) {
        const kept =
          draft === null || draft.kind !== 'intake'
            ? null
            : keptIntakeDraft(draft, { userId, name: sessionNameRef.current });
        // Structural, for the same reason as `publishNotesDraft`: an equal re-publish is a no-op.
        if (JSON.stringify(deviceIntakeRef.current) !== JSON.stringify(kept)) {
          deviceIntakeRef.current = kept;
          onDeviceDraftChange(REPAIR_MODULE_ID, kept);
        }
      }
      publishWorkspace((base) => {
        const current = base.drafts[REPAIR_MODULE_ID] ?? null;
        // The intake no longer lives here; a handover does.
        const mine = kind === 'intake' && onDeviceDraftChange !== undefined ? null : draft;
        if (JSON.stringify(current) === JSON.stringify(mine)) return base;
        return withDraft(base, REPAIR_MODULE_ID, mine);
      });
    },
    [publishWorkspace, onDeviceDraftChange],
  );

  // The counter's carts belong to the phone, like an intake: the one in hand and those held survive
  // a lock, a colleague signing in and a restart. Jual reads them each time it opens, so they are
  // the device's as they are now, not as they were when the app started.
  const deviceSales = props.deviceDrafts?.[SALES_MODULE_ID] ?? null;
  const deviceSalesRef = useRef<unknown>(deviceSales);
  deviceSalesRef.current = deviceSales;
  const salesKeeping = useMemo<SaleDraftKeeping>(
    () => ({
      restored: parseSalesDraft(deviceSales),
      onChange: (draft) => {
        if (onDeviceDraftChange === undefined) return;
        if (JSON.stringify(deviceSalesRef.current) === JSON.stringify(draft)) return;
        deviceSalesRef.current = draft;
        onDeviceDraftChange(SALES_MODULE_ID, draft);
      },
    }),
    [deviceSales, onDeviceDraftChange],
  );

  // Lists read it: while a new phone's first sync brings the store's data, empty is loading.
  const arriving = dataArriving(props.sync);
  const stalled = dataStalled(props.sync);
  useEffect(() => setDataArriving(arriving, stalled), [arriving, stalled]);

  // Record where this user is, continuously (never on a lock signal — by then the shell no longer
  // knows whose route it was; `shell-session.ts`'s header states the race in full).
  useEffect(() => {
    publishWorkspace((base) => (base.route === route ? base : withRoute(base, route)));
  }, [route, sessionUserId, publishWorkspace]);

  const pushRoute = props.pushRoute;
  // The evening summary (its notification, or Beranda's card) opens Tanya AI on its store day, and
  // a reminder's notification on what it told, once per tap.
  const [assistantOpen, setAssistantOpen] = useState<{
    readonly summaryDay?: string | undefined;
    readonly toldIn?: string | undefined;
    readonly tap: number;
  } | null>(null);
  const assistantTaps = useRef(0);
  // An approval request's notification opens Perlu dicek on that request, once per tap.
  const [approvalOpen, setApprovalOpen] = useState<{
    readonly requestId: string;
    readonly storeId: string | undefined;
  } | null>(null);
  // Where Perangkat's back arrow returns: Settings, or Perlu dicek and a tapped notification.
  // The section of Pengaturan open on its own page, so back from a setting returns to it.
  const [settingsSection, setSettingsSection] = useState<string | null>(null);
  const [devicesBack, setDevicesBack] = useState<'settings' | 'home'>('settings');
  // A page opened from elsewhere than its menu (a step of "Siapkan toko" on Perlu dicek, an answer
  // of Tanya AI): its back returns there.
  const [jumped, setJumped] = useState<{
    readonly to: ShellRoute;
    readonly back: 'home' | 'assistant';
  } | null>(null);
  useEffect(() => {
    if (route === 'home' || route === 'assistant') setJumped(null);
  }, [route]);
  // A part's notification opens the servisan that waited for it, once per tap.
  const [partTicket, setPartTicket] = useState<{ readonly ticketId: string } | null>(null);
  // The answer to a request of the person's opens what it was about, once per tap.
  const [answerTap, setAnswerTap] = useState<AnswerTap | null>(null);
  // A customer's ask for a booking opens Janji servis on it, once per tap.
  const [askedBooking, setAskedBooking] = useState<{ readonly bookingId: string } | null>(null);
  // Goods, or phones from another store, that a tapped notification told of.
  const [goodsTap, setGoodsTap] = useState<PushRouteRequest['goods']>();
  const [phonesTap, setPhonesTap] = useState(false);
  // A link order's notification opens Pesanan on it, once per tap.
  const [orderQuote, setOrderQuote] = useState<{ readonly quoteId: string } | null>(null);
  // A run-out notification opens Barang on Perlu dipesan, once per tap.
  const [reorderTap, setReorderTap] = useState<{ readonly storeId: string } | null>(null);
  // A shortage notification opens Perkiraan uang in Beranda.
  const [aheadTap, setAheadTap] = useState<'ahead' | 'tax' | null>(null);
  // A chat notification opens Chat on its conversation, once per tap.
  const [chatTap, setChatTap] = useState<{
    readonly conversationId: string;
    readonly nonce: number;
  } | null>(null);
  const [chatOpen, setChatOpen] = useState<ChatAsked | null>(null);
  const chatOpened = useCallback(() => setChatOpen(null), []);
  const chatTaps = useRef(0);
  // However Tanya AI is left (its back, Android's, a record it opens), what was tapped is done with.
  useEffect(() => {
    if (route !== 'assistant') setAssistantOpen(null);
  }, [route]);

  /**
   * Load the owner-Unlock target list (task 186b). A closed CODE on failure, never a raw string — the
   * screen renders §5 Error from it. `loading: true` up front so a re-read shows loading, not stale
   * rows. The Unlock screen's `onReload` calls this directly (error retry); the effect below calls it
   * once on entry.
   */
  // `useLatestCallback` gives the loader a STABLE identity even though `Root` hands a fresh inline
  // `listPinTargets` arrow each render — without it the entry effect below re-fired on every unrelated
  // Root bump, flashing the list to its spinner and re-reading the DB (task 186b-1 review). `loadPinTargets`
  // depends only on that stable wrapper, so it too stays stable and the effect fires "only on entry".
  const listPinTargets = useLatestCallback(props.listPinTargets);
  const loadPinTargets = useCallback(() => {
    setPinTargets({ loading: true, users: [], error: null });
    void listPinTargets().then(
      (users) => setPinTargets({ loading: false, users, error: null }),
      (error: unknown) =>
        setPinTargets({ loading: false, users: [], error: errorCodeOrUnexpected(error) }),
    );
  }, [listPinTargets]);

  // Load the staff list when the owner's staff PIN screen opens, not before, and fresh on each ENTRY.
  // `loadPinTargets` is stable and the effect keys on the derived `onOwnerPicker` flag, so it fires only
  // when that flag TOGGLES, never on an unrelated Root bump that leaves the route put. The cleanup resets
  // to loading when the screen closes, so a later re-entry never flashes the previous visit's list.
  const onOwnerPicker = route === 'staffPins';
  useEffect(() => {
    if (!onOwnerPicker) return undefined;
    loadPinTargets();
    return () => setPinTargets({ loading: true, users: [], error: null });
  }, [onOwnerPicker, loadPinTargets]);

  // Stabilize the owner-flow callbacks the same way: each screen's submit effect depends on the callback,
  // so a fresh Root arrow mid-flow (a `finally` emit bumps Root) would re-fire the submit and run the
  // flow a SECOND time — `clearPinLockoutFlow`/`resetPin` then throw on the already-acted target and the
  // screen shows a spurious failure over a real success. The stable wrapper keeps each submit single-shot.
  const clearLockout = useLatestCallback(props.onClearLockout);
  const resetPin = useLatestCallback(props.onResetPin);

  /**
   * The new-phone setup opens for the owner who registered the phone, on their unlock (after the
   * route they left is restored above). Leaving it any way, "Mulai", "Nanti saja" or back, ends it.
   */
  const setupPending = props.setupPending === true;
  useEffect(() => {
    if (setupPending && sessionUserId !== null) setRoute('deviceSetup');
  }, [setupPending, sessionUserId]);
  const onSetupDone = useLatestCallback(() => props.onSetupDone?.());
  const lastRoute = useRef(route);
  useEffect(() => {
    if (lastRoute.current === 'deviceSetup' && route !== 'deviceSetup') onSetupDone();
    lastRoute.current = route;
  }, [route, onSetupDone]);

  const zone = resolveZone({
    device: props.device,
    session: props.session,
    locked: props.locked,
    pinFor,
    reenrolling,
    nobodyLeft: props.users?.length === 0,
    switching,
    route,
  });

  /**
   * The shown page's own back/leave delegate (task 145). A page may own a list→detail→editor stack
   * the pure zone gate cannot see, so it publishes this while it is off its root;
   * the shell reads it at the moment of a back/leave. A ref, not state — a registration change must not
   * re-render the shell, and `goBack`/`leaveHome` must see the LIVE value, not a captured one.
   */
  const surfaceNavRef = useRef<SurfaceNav | null>(null);
  const registerSurfaceNav = useCallback((nav: SurfaceNav | null): void => {
    surfaceNavRef.current = nav;
  }, []);
  /** The same for the tabs, which register again as they close under another page. */
  const homeNavRef = useRef<SurfaceNav | null>(null);
  const registerHomeNav = useCallback((nav: SurfaceNav | null): void => {
    homeNavRef.current = nav;
  }, []);

  /**
   * Navigate away from the `home` surface toward `proceed`, but let the surface guard the leave first
   * (task 145): a dirty editor raises its ConfirmSheet and proceeds only on confirm; anything else
   * proceeds at once. Every header-chrome control on the notes surface goes through this, so a chip /
   * avatar / sync-chip tap can no longer unmount a half-written draft with no confirm.
   */
  const leaveHome = useCallback((proceed: () => void): void => {
    leaveStep(() => {
      const nav = surfaceNavRef.current ?? homeNavRef.current;
      if (nav !== null) nav.requestLeave(proceed);
      else proceed();
    });
  }, []);

  const openSyncStatus = useCallback((): void => setRoute('syncStatus'), []);

  // Behind the lock: no PIN, password or own pay stays typed or read, and the person comes back to
  // their page, not to a menu or the switcher they left open over it.
  const { held } = props;
  useEffect(() => {
    if (held !== true) return;
    Keyboard.dismiss();
    setAccountMenu(false);
    setSwitching(false);
    setPinFor(null);
    setRoute((from) =>
      from === 'changePin' || from === 'changePassword' || from === 'ownPay'
        ? 'settings'
        : from === 'staffPins'
          ? 'home'
          : from,
    );
  }, [held]);

  const captureSurface = props.capture ?? null;
  const signatureSurface = props.signature ?? null;
  const scanSurface = props.scan ?? null;
  const videoSurface = props.video ?? null;
  // "Riwayat perubahan" of one record, over whatever it was opened from, which stays as it was.
  const [history, setHistory] = useState<HistoryRecord | null>(null);
  const historyFilterClose = useRef<(() => void) | null>(null);
  const onHistoryFilter = useCallback((close: (() => void) | null) => {
    historyFilterClose.current = close;
  }, []);
  const approvalSurface = props.approval ?? null;
  const goBack = useCallback((): boolean => {
    if (approvalSurface !== null) {
      approvalSurface.onDone(false);
      return true;
    }
    // A capture owns the screen while it runs (see the early return below), so back IS its cancel —
    // §8.1's "hardware back always equals the header back action", applied to the surface actually
    // showing. Without this the press would fall through to the zone underneath and navigate a tree
    // the user cannot see, leaving the viewfinder on top of it.
    if (captureSurface !== null) {
      captureSurface.onBack();
      return true;
    }
    if (signatureSurface !== null) {
      signatureSurface.onBack();
      return true;
    }
    if (scanSurface !== null) {
      scanSurface.onBack();
      return true;
    }
    if (videoSurface !== null) {
      videoSurface.onBack();
      return true;
    }
    if (searching && zone.kind === 'shell' && zone.route === 'home') {
      closeSearch();
      return true;
    }
    // The wizard asks before discarding typed input (§8.1) — BEFORE any target dispatch, because
    // where back would otherwise go is irrelevant to whether the user is about to lose work.
    //
    // This used to sit in the `exitApp` branch below, where it was DEAD: `backTarget` only returns
    // `exitApp` for `shell`+`home`, so `zone.kind === 'enrollment'` could never be true there. The
    // forced wizard's back fell into `target === null` and was silently swallowed; the voluntary
    // wizard task 168 added fell into the `switcher` branch and silently destroyed the typed input.
    // Found by a QA sweep of this surface. Checking here covers both, which is why it is not a
    // `voluntary`-only fix.
    if (zone.kind === 'enrollment' && (enrollment.busy || enrollment.step === 'done')) return true;
    if (zone.kind === 'enrollment' && enrollment.step === 'confirm') {
      setEnrollment((s) => ({
        ...s,
        step: 'credentials',
        login: null,
        selectedStoreId: null,
        personalUserId: null,
        failure: null,
      }));
      return true;
    }
    if (zone.kind === 'enrollment' && needsDiscardConfirm(enrollment)) {
      setDiscardPrompt(true);
      return true;
    }
    const leavePage = (): boolean => {
      const target = backTarget(zone);
      if (target === null) return true; // Nothing behind this surface — consume, never exit past a lock.
      if (target.kind === 'switcher') {
        // Back from the PIN pad to the roster — a mis-tapped face costs no attempt (§8.2). The switch is
        // still in progress, so `switching` STAYS set: clearing it here would drop straight to the shell.
        setPinFor(null);
        // `reenrolling` is the OPPOSITE case and must be cleared (task 168). `resolveZone` re-derives
        // the zone from state on every render, so leaving it set means back lands on the switcher and
        // the very next render computes the wizard again — a dead loop, and afterwards every
        // logged-out render shows the wizard instead of the roster for the life of the process.
        // Abandoning a voluntary re-enrolment is exactly what this clear makes possible.
        setReenrolling(false);
        return true;
      }
      if (target.kind === 'shellRoute') {
        // Landing on a shell surface ends any voluntary switch (task 143): the abandoned switcher returns
        // to its `origin`, a shell sub-route returns home. `setSwitching(false)` is a no-op off the
        // switcher and the load-bearing clear on it — without it `resolveZone` would re-open the roster.
        setPinFor(null);
        setSwitching(false);
        // Sync Status backs to where it was opened from, the same as its header back.
        // A page opened from elsewhere than its menu backs to where that was.
        setRoute(
          zone.kind === 'shell' && zone.route === 'syncStatus'
            ? syncReturn
            : zone.kind === 'shell' && zone.route === jumped?.to
              ? jumped.back
              : target.route,
        );
        return true;
      }
      return false; // Let Android exit.
    };
    if (zone.kind !== 'shell') return leavePage();
    // The page's own stack first (NotesHome: list→detail→editor), then out of the page. Sync Status
    // covers the tabs without closing them, so theirs waits (design-system §8.1; task 145).
    const nav =
      zone.route === 'home'
        ? homeNavRef.current
        : zone.route === 'syncStatus'
          ? null
          : surfaceNavRef.current;
    let handled = true;
    leaveStep(() => {
      handled = nav?.handleBack() === true || leavePage();
    });
    return handled;
  }, [
    searching,
    closeSearch,
    zone,
    enrollment,
    captureSurface,
    signatureSurface,
    scanSurface,
    videoSurface,
    approvalSurface,
    syncReturn,
    jumped,
  ]);

  // An idle lock or a sign-out takes the shell away under an open menu; it must not reappear after.
  useEffect(() => {
    if (zone.kind !== 'shell') {
      setAccountMenu(false);
      setSearching(false);
    }
  }, [zone.kind]);

  // A phone enrolled before goes back to its own store, and its owner sees the unsynced changes
  // that will be carried over (core auth/carry-over.ts). Read each time the wizard opens.
  const inEnrollment = zone.kind === 'enrollment';
  const readHeldPhone = props.enrollment.heldPhone;
  useEffect(() => {
    if (!inEnrollment) return;
    let live = true;
    readHeldPhone()
      .then((phone) => {
        if (live) setEnrollment((s) => ({ ...s, phone }));
      })
      // Unreadable: the wizard still works, and core refuses a bind into another store anyway.
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [inEnrollment, readHeldPhone]);

  // Hardware back IS the header back (§8.1) — one function, so they cannot drift.
  // While practising, back with nowhere left to go leaves the practice, not the app.
  const leavePractice = props.practice?.onLeave;
  const goBackOrLeave = useCallback((): boolean => {
    if (goBack()) return true;
    if (leavePractice === undefined) return false;
    leavePractice();
    return true;
  }, [goBack, leavePractice]);
  useHardwareBack(goBackOrLeave);

  // Step 1 (§4.2): log in. On success, advance to the confirm step carrying the tenant/store choices;
  // auto-select the store when there is exactly one (nothing to disambiguate). On failure, bucket it
  // into one of the four human actions (`classifyFailure`) — never a raw server string.
  // `enrollRequestRef` closes the gap between a tap and the re-render that sets `busy`: two quick
  // taps both saw `busy: false` and fired two requests, and binding cannot be undone.
  const runLogin = (): void => {
    if (enrollRequestRef.current || enrollment.busy || !canSubmitCredentials(enrollment)) return;
    enrollRequestRef.current = true;
    setEnrollment((s) => ({ ...s, busy: true, failure: null }));
    props.enrollment
      .login({ loginIdentifier: enrollment.loginIdentifier.trim(), password: enrollment.password })
      .then((login) =>
        setEnrollment((s) => {
          const next = afterLogin(s, login, { mayRequest: browser !== null });
          // A web page does not keep the password once the server took it.
          return browser === null ? next : { ...next, password: '' };
        }),
      )
      .catch((error: unknown) =>
        setEnrollment((s) => ({ ...s, busy: false, failure: classifyFailure(error) })),
      )
      .finally(() => {
        enrollRequestRef.current = false;
      });
  };

  // Step 2 (§4.3 + §4.1 steps 4–6): register + genesis + persist. The state is captured BEFORE the
  // async call so a concurrent edit cannot change what was submitted. On success the wizard shows the
  // done step; the enrolled-zone handoff and sync loop wait for the owner's Continue tap (`finish`,
  // §8.5 step 3) so the done step is not unmounted before it renders (task 201).
  const runEnroll = (): void => {
    if (enrollRequestRef.current || enrollment.busy || !canSubmitConfirm(enrollment)) return;
    const { login } = enrollment;
    const storeId = chosenStoreId(enrollment);
    if (login === null || storeId === null) return;
    const deviceName = enrollment.deviceName.trim();
    const personalUserId = chosenPersonalUserId(enrollment);
    enrollRequestRef.current = true;
    setEnrollment((s) => ({ ...s, busy: true, failure: null }));
    if (enrollment.requesting && browser !== null) {
      browser
        .ask({ storeId, deviceName })
        // The waiting page takes over once the core says the browser was asked for.
        .then(() => setEnrollment(freshEnrollment()))
        .catch((error: unknown) =>
          setEnrollment((s) => ({ ...s, busy: false, failure: classifyFailure(error) })),
        )
        .finally(() => {
          enrollRequestRef.current = false;
        });
      return;
    }
    props.enrollment
      .enroll({ login, storeId, deviceName, personalUserId })
      // The done step names the store from `selectedStoreId`, so it is set to what was bound.
      .then(() =>
        setEnrollment((s) => ({ ...s, busy: false, step: 'done', selectedStoreId: storeId })),
      )
      .catch((error: unknown) =>
        setEnrollment((s) => ({
          ...s,
          busy: false,
          failure: classifyFailure(error),
        })),
      )
      .finally(() => {
        enrollRequestRef.current = false;
      });
  };

  const chip = useMemo(() => syncChipState(props.sync), [props.sync]);
  // The places a store has are those of the store open here: a Gudang visited keeps no servisan.
  const visited = props.stores?.visiting ?? null;
  const storeKind = visited === null ? props.deviceInfo.storeKind : storeKindOf(visited);
  const repairSettings = useMemo(() => {
    const repair = props.repair;
    return repairSettingsAccess(
      repairAbilities((id) => repair !== undefined && repair.hasPermission(id)),
      placesAt(storeKind),
    );
  }, [props.repair, storeKind]);
  const backTo = useCallback(
    (menu: ShellRoute) => setRoute((from) => (from === jumped?.to ? jumped.back : menu)),
    [jumped],
  );
  const backToSettings = useCallback(() => backTo('settings'), [backTo]);
  const backToHome = useCallback(() => backTo('home'), [backTo]);
  const backToTeam = useCallback(() => backTo('team'), [backTo]);
  const setupPercent =
    props.sync.firstSync === null ? null : firstSyncPercent(props.sync.firstSync);
  // The ledger as the Kas screens read it: repair's money port, live on the same tables.
  const moneyRuntime = useMemo((): MoneyRuntime | null => {
    if (props.repair === undefined) return null;
    const users = props.users ?? [];
    const names = props.names ?? {};
    return moneyRuntimeOf(
      props.repair,
      (userId) => names[userId] ?? users.find((user) => user.id === userId)?.name ?? null,
    );
  }, [props.repair, props.users, props.names]);
  // A stock opname's paper sheet, a sale's invoice and a pay slip print through the same dialog as the slips.
  const documentPrinter = useMemo(
    () => (props.repair === undefined ? null : phoneDocumentPrinter(props.repair)),
    [props.repair],
  );
  // Gaji, under Kas: the same people names, the money port its kasbon and pay leave through.
  const payRuntime = useMemo((): PayRuntime | null => {
    if (props.repair === undefined) return null;
    const users = props.users ?? [];
    const names = props.names ?? {};
    return payRuntimeOf(
      props.repair,
      (userId) => names[userId] ?? users.find((user) => user.id === userId)?.name ?? null,
      documentPrinter,
    );
  }, [props.repair, props.users, props.names, documentPrinter]);
  // Another store open from here: every place it keeps, to read. The runtime offers no action a
  // visit refuses, so the screens leave out what only that store's own devices may do.
  const visiting = visited !== null;
  // The places and sections this person sees, from the map the PC's sidebar draws from too.
  // Read each render: the runtime stays the same object when another person signs in.
  const placesShown =
    props.repair === undefined
      ? []
      : placeMap({
          runtime: props.repair,
          storeKind,
          visiting,
          overview: props.overview !== undefined,
          managesStaff: props.staff !== undefined || props.canUnlock || props.canReset,
          readsAudit: props.staff !== undefined,
          chat: props.chat !== undefined,
        });
  // Tim opens from the account menu: Absensi, Gaji and the colleagues' pages. A build without the
  // modules still has the colleagues' pages.
  const teamSections =
    props.repair === undefined
      ? props.staff !== undefined || props.canUnlock || props.canReset
        ? (['staff'] as const)
        : []
      : sectionsOf(placesShown, 'team');
  const showsRepair = shows(placesShown, 'repair');
  // A record's own "Riwayat perubahan", where Tim offers the log.
  const readsHistory = (teamSections as readonly string[]).includes('audit');
  // Kas is a tab for whoever counts the drawer or reads the store's money.
  const showsDrawer = shows(placesShown, 'kas', 'kas');
  // A store cost Tanya AI drafted is saved on its card: only for whoever records costs.
  const recordsCost = moneyRuntime !== null && recordsCosts(moneyRuntime);
  // "Gaji saya": for everyone paid here, where the device can ask the server.
  const showsOwnPay = payRuntime !== null && opensOwnPay(payRuntime);
  // "Absen": everyone who works here clocks in and out, from the account menu.
  const showsClock = payRuntime !== null && opensClock(payRuntime) && !visiting;
  const canManageAccounts = moneyRuntime !== null && managesPaymentMethods(moneyRuntime);
  const canManageCategories = moneyRuntime !== null && managesCategories(moneyRuntime);
  const canKeepBooks = moneyRuntime !== null && keepsBooks(moneyRuntime);
  const canOpeningKit = props.repair !== undefined && canUseOpeningKit(props.repair);
  const salesRuntime = useMemo(
    () => (props.repair === undefined ? null : salesRuntimeOf(props.repair)),
    [props.repair],
  );
  const canManagePriceCategories = salesRuntime !== null && managesPriceCategories(salesRuntime);
  const canManageWarranties = salesRuntime !== null && managesWarranties(salesRuntime);
  const canManageCashRounding = salesRuntime !== null && managesCashRounding(salesRuntime);
  const canManagePakets = salesRuntime !== null && managesPakets(salesRuntime);
  // Orders from customers' links and quotes they agreed to, waiting in Pesanan: the count on Jual.
  const ordersWaiting = useOrdersWaiting(salesRuntime, props.clock ?? systemClock.now);
  // Customers who asked for a time, and today's still to come: the count on Servisan, and on Janji.
  const bookingsWaiting = bookingsCount(
    useBookingsWaiting(props.repair ?? null, props.clock ?? systemClock.now),
  );
  // Stock other stores asked this one for: the count on Barang, and on Kiriman in it.
  const requestsAsked = useRequestsAsked(props.repair?.inventory ?? null);
  // Approvals waiting for this person: the count on Perlu dicek, or on Beranda, which opens on it.
  const requestsWaiting = useRequestsWaiting(props.repair ?? null);
  const currentUser = useMemo(() => {
    if (props.session === null) return null;
    const found = (props.users ?? []).find((user) => user.id === props.session?.userId);
    return found === undefined
      ? null
      : {
          id: found.id,
          initials: initialsOf(found.name),
          name: found.name,
          roleKeys: found.roleKeys,
        };
  }, [props.session, props.users]);

  // Barang is a tab for whoever may read the store's items; Belanja sits inside it for buyers.
  const itemsRuntime = props.repair?.inventory;
  const showsItems = shows(placesShown, 'items');
  // A sale's receipt, on the phone's receipt printer.
  const saleReceipts = useMemo(
    () => (props.repair === undefined ? null : receiptPrinter(props.repair)),
    [props.repair],
  );
  // Perlu dicek leads for whoever answers requests: it is where their day starts.
  // Perlu dicek is Beranda's first section where Beranda shows, else a place of its own. Either way
  // it is a tab of the home surface; the tab bar names it Beranda when it sits inside.
  // Unread messages across the person's chats, on the Chat tab wherever they are.
  // Photos in chat ride the same camera, gallery and checked download as every other photo.
  const chatPhotoSource = props.repair ?? props.notes;
  const chatPick = props.repair?.pickPhoto;
  const chatPickMany = props.repair?.pickPhotos;
  const chatPhotos = useMemo<StaffChatPhotos | undefined>(
    () =>
      chatPhotoSource === undefined
        ? undefined
        : {
            capture: chatPhotoSource.capturePhoto,
            pick: chatPick,
            pickMany: chatPickMany,
            load: chatPhotoSource.loadThumbnail,
          },
    [chatPhotoSource, chatPick, chatPickMany],
  );
  // And in a question to Tanya AI, sent as a small copy; the file stays on this phone.
  const base64Of = props.fileBase64;
  const { pickQuestionFile } = props;
  const askPhotos = useMemo<ChatPhotoParts | undefined>(
    () =>
      chatPhotos === undefined || base64Of === undefined
        ? undefined
        : {
            ...chatPhotos,
            read: createAskPhotoReader(chatPhotos.load, base64Of),
            pickFile: pickQuestionFile,
          },
    [base64Of, chatPhotos, pickQuestionFile],
  );
  const chatVideoParts = props.chatVideos;
  const chatVideos = useMemo<StaffChatVideos | undefined>(
    () =>
      chatVideoParts === undefined
        ? undefined
        : {
            record: () =>
              chatVideoParts.record({
                title: t('auth.chat.video.record'),
                hint: t('auth.chat.video.hint'),
                maxMs: CHAT_VIDEO_MAX_SECONDS * 1000,
              }),
            play: (clip, title) => {
              void chatVideoParts
                .play({ mediaId: clip.mediaId, sha256: clip.sha256, mime: clip.mime }, { title })
                .catch(() => undefined);
            },
          },
    [chatVideoParts],
  );
  const chatFileParts = props.chatFiles;
  const chatFiles = useMemo<StaffChatFiles | undefined>(
    () =>
      chatPhotoSource === undefined || chatFileParts === undefined
        ? undefined
        : {
            pick: chatFileParts.pick,
            pickVideo: chatFileParts.pickVideo,
            handoff:
              'hand' in chatFileParts
                ? phoneHandoff(chatPhotoSource.loadThumbnail, chatFileParts.hand)
                : chatFileParts.handoff,
          },
    [chatPhotoSource, chatFileParts],
  );
  const chatVoiceParts = props.chatVoices;
  const useChatRecorder = props.useVoiceRecorder;
  const chatVoices = useMemo<ChatVoices | undefined>(
    () =>
      chatPhotoSource === undefined || chatVoiceParts === undefined
        ? undefined
        : {
            ...chatVoiceParts,
            useRecorder: useChatRecorder,
            load: chatPhotoSource.loadThumbnail,
          },
    [chatPhotoSource, chatVoiceParts, useChatRecorder],
  );
  const unreadChats = useSyncExternalStore(props.chat?.subscribe ?? subscribeToNothing, () =>
    props.chat === undefined ? 0 : unreadTotal(props.chat.state()),
  );
  const attentionInBeranda = sectionsOf(placesShown, 'beranda').includes('attention');
  const showsAttention = attentionInBeranda || shows(placesShown, 'attention');
  // Beranda leads for owners and Manajer, Tanya AI on or off: the business's figures at a glance.
  const showsBeranda = shows(placesShown, 'beranda');
  // Beranda's sections: the cards (Ringkasan), Perkiraan uang, and Laporan.
  const [picked, setPicked] = useState<{
    readonly section: Exclude<BerandaSection, 'attention'>;
    /** Opened from Ringkasan's card, which back returns to. */
    readonly fromSummary?: true;
  }>({ section: 'summary' });
  const pickedSection = picked.section;
  const setBerandaSection = useCallback(
    (section: Exclude<BerandaSection, 'attention'>): void => setPicked({ section }),
    [],
  );
  // The table a report was opened for from Perlu dicek, until another section is picked.
  const [reportLead, setReportLead] = useState<string | undefined>(undefined);
  // The PPh payment opened from Pajak, over the owners' book.
  const [taxOpen, setTaxOpen] = useState<TaxPaymentOpen | null>(null);
  const openTaxPayment = (open: TaxPaymentOpen): void => {
    setTaxOpen(open);
    setRoute('moneyBooks');
  };
  const closeBooks = (): void => {
    setTaxOpen(null);
    setRoute('home');
  };
  const withMoney = (screen: React.JSX.Element): React.JSX.Element =>
    moneyRuntime === null ? (
      screen
    ) : (
      <MoneyRuntimeProvider runtime={moneyRuntime}>{screen}</MoneyRuntimeProvider>
    );
  const showsAhead = shows(placesShown, 'beranda', 'ahead');
  const homeTabs: readonly HomeTab[] = [
    // Tim is no tab: it opens from the account menu.
    ...placesShown.flatMap((place) => (place.key === 'team' ? [] : [place.key])),
    ...(attentionInBeranda ? (['attention'] as const) : []),
  ];
  // The tabs along the bottom (or the rail): Perlu dicek inside Beranda has none of its own.
  const barTabs = attentionInBeranda ? homeTabs.filter((key) => key !== 'attention') : homeTabs;
  // The stores this person may open, read once per store visits; a Beranda card of another store
  // opens its Kas once the visit has landed.
  const afterVisit = useRef<(() => void) | null>(null);
  const storeSwitch = useStoreSwitch(props.stores ?? NO_STORE_VISITS, () => {
    const next = afterVisit.current;
    afterVisit.current = null;
    next?.();
  });
  // Whether there is another store to open: the switch shows only then.
  const otherStores =
    props.stores !== undefined &&
    storeSwitch.list.status === 'ready' &&
    storeSwitch.list.stores.length > 1;
  const reports = props.repair === undefined ? [] : readableReports(props.repair, otherStores);
  // The next person on this phone may not read what the last one left open.
  const showsSummary = shows(placesShown, 'beranda', 'summary');
  const showsPicked =
    pickedSection === 'summary'
      ? showsSummary
      : pickedSection === 'ahead'
        ? showsAhead
        : reports.includes(pickedSection);
  const berandaSection = showsPicked
    ? pickedSection
    : showsSummary
      ? 'summary'
      : (reports[0] ?? 'summary');
  const [pickingStore, setPickingStore] = useState(false);
  // A tapped request of another store opens that store first (a store visit), then the request;
  // one that cannot be opened (offline, no longer theirs) is left to the store switch.
  const shownStoreId = props.stores?.visiting?.id ?? props.stores?.home.id;
  const approvalStoreId = approvalOpen?.storeId;
  const approvalHere =
    approvalOpen !== null && (approvalStoreId === undefined || approvalStoreId === shownStoreId);
  const storesRef = useRef(props.stores);
  storesRef.current = props.stores;
  /** Shows a store: this phone's own, or a visit to another; false when it cannot be opened. */
  const openStore = async (storeId: string): Promise<boolean> => {
    // Read through a ref: a visit re-renders with new store visits, which must not open it twice.
    const stores = storesRef.current;
    if (stores === undefined) return false;
    try {
      if (storeId === stores.home.id) {
        await stores.leave();
        return true;
      }
      const store = (await stores.others()).find((one) => one.id === storeId);
      return store !== undefined && (await stores.visit(store)) === 'opened';
    } catch {
      return false;
    }
  };
  useEffect(() => {
    if (approvalStoreId === undefined || storesRef.current === undefined) return;
    if (approvalStoreId === shownStoreId) return;
    let live = true;
    void openStore(approvalStoreId).then((opened) => {
      if (live && !opened) setApprovalOpen(null);
    });
    return () => {
      live = false;
    };
    // Once per tapped request: the store it is opening is shown when it lands.
  }, [approvalOpen]);
  /** Closes what lies over the page or place in front: Cari, a record's history and the menus. */
  const closeOverlays = (): void => {
    setSearching(false);
    setAccountMenu(false);
    setPickingStore(false);
    setHistory(null);
  };
  // Asked once what covered the half-filled step is gone, so its question stands in view.
  const [leaving, setLeaving] = useState<(() => void) | null>(null);
  useEffect(() => {
    if (leaving === null) return;
    setLeaving(null);
    leaveHome(leaving);
  }, [leaving, leaveHome]);
  /** `leaveHome` from under anything that covers the home surface or lies over the page in front. */
  const leaveUncovered = (proceed: () => void): void => {
    const uncover = (): void => {
      closeOverlays();
      if (homeUnder) setRoute('home');
      setLeaving(() => proceed);
    };
    // Absen asks for its own work before the home surface under it does.
    if (homeUnder && route === 'clock') leaveHome(uncover);
    else uncover();
  };
  /** The page a tapped notification opens, for whoever is signed in. */
  const pageOfTap = (request: PushRouteRequest): ShellRoute =>
    // Perangkat is only for someone who may block devices here; anyone else sees Sync Status.
    request.route === 'devices' && props.devices === undefined
      ? 'syncStatus'
      : (request.route === 'automaticMessages' && !repairSettings.messages) ||
          (request.route === 'whatsAppNumber' && !repairSettings.whatsAppNumber) ||
          (request.route === 'assistant' && props.assistant === undefined)
        ? 'home'
        : request.route;
  /**
   * A tapped notification (api/04-push §4). `Root` hands it over once someone is signed in and their
   * places are ready; it waits here while the switcher or a PIN pad is in front, so it opens for
   * whoever signs in, as far as they may see it, and while a camera, a signature or another capture
   * is, so what it brings lands first. Typed work it would drop asks before it opens; staying drops
   * the tap. A record opens in the store it is in, leaving or
   * starting a store visit first; one whose store cannot be opened leaves the person at home.
   */
  const [tapped, setTapped] = useState<{
    readonly request: PushRouteRequest;
    readonly storeId: string | undefined;
  } | null>(null);
  const takenTap = useRef<PushRouteRequest | null>(null);
  const inShell = zone.kind === 'shell';
  const capturing =
    (captureSurface ?? signatureSurface ?? scanSurface ?? videoSurface ?? approvalSurface) !== null;
  // True until the form that asked has what a closed capture brought it, a moment later.
  const [landing, setLanding] = useState(false);
  if (capturing && !landing) setLanding(true);
  useEffect(() => {
    if (capturing || !landing) return undefined;
    const timer = setTimeout(() => setLanding(false), 0);
    return () => clearTimeout(timer);
  }, [capturing, landing]);
  const onPushRouteTaken = useLatestCallback(() => props.onPushRouteTaken?.());
  // Something shared in is asked about over whatever is open, which stays as it was under it.
  const shareInParts = props.shareIn;
  const sharedIn =
    inShell && !capturing && shareInParts !== undefined ? (props.sharedIn ?? null) : null;
  useEffect(() => {
    if (!inShell) {
      // Never the next person's: a store still opening when the phone locked opens nothing.
      setTapped(null);
      return;
    }
    if (landing) return;
    if (pushRoute === undefined || pushRoute === null || pushRoute === takenTap.current) return;
    takenTap.current = pushRoute;
    onPushRouteTaken();
    const tap = { request: pushRoute, storeId: storeOfTap(pushRoute, props.stores?.home.id) };
    // Sync Status covers the home surface without closing it: nothing there is lost.
    const losesNothing =
      pageOfTap(pushRoute) === 'syncStatus' &&
      (route === 'home' || route === 'syncStatus') &&
      (tap.storeId === undefined || tap.storeId === shownStoreId);
    if (losesNothing) {
      closeOverlays();
      setTapped(tap);
    } else leaveUncovered(() => setTapped(tap));
  }, [inShell, landing, pushRoute, onPushRouteTaken]);
  useEffect(() => {
    const storeId = tapped?.storeId;
    if (storeId === undefined || storeId === shownStoreId) return;
    let live = true;
    void openStore(storeId).then((opened) => {
      if (live && !opened) setTapped({ request: { route: 'home' }, storeId: undefined });
    });
    return () => {
      live = false;
    };
  }, [tapped]);
  useEffect(() => {
    if (tapped === null) return;
    if (tapped.storeId !== undefined && tapped.storeId !== shownStoreId) return;
    setTapped(null);
    const { request } = tapped;
    const { summaryDay, toldConversationId: toldIn } = request;
    const opensOn = summaryDay !== undefined || toldIn !== undefined;
    if (opensOn) assistantTaps.current += 1;
    setAssistantOpen(opensOn ? { summaryDay, toldIn, tap: assistantTaps.current } : null);
    const requestId = request.approvalRequestId;
    setApprovalOpen(
      requestId === undefined ? null : { requestId, storeId: request.approvalStoreId },
    );
    const ticketId = request.ticketId;
    setPartTicket(ticketId === undefined ? null : { ticketId });
    const answered = request.answeredRequestId;
    setAnswerTap(answered === undefined ? null : { requestId: answered });
    const bookingId = request.bookingId;
    setAskedBooking(bookingId === undefined ? null : { bookingId });
    const quoteId = request.quoteId;
    setOrderQuote(quoteId === undefined ? null : { quoteId });
    const reorderStoreId = request.reorderStoreId;
    setReorderTap(reorderStoreId === undefined ? null : { storeId: reorderStoreId });
    setGoodsTap(request.goods);
    setPhonesTap(request.phones === true);
    setAheadTap(request.ahead === true ? 'ahead' : request.tax === true ? 'tax' : null);
    const conversationId = request.chatConversationId;
    if (conversationId !== undefined) chatTaps.current += 1;
    setChatTap(conversationId === undefined ? null : { conversationId, nonce: chatTaps.current });
    if (request.route === 'devices') setDevicesBack('home');
    setRoute(pageOfTap(request));
  }, [tapped, shownStoreId]);
  // A tab taken away (a grant changed) or another person's pick falls back to where their day
  // starts: Mulai for whoever works the counter or the bench, Perlu dicek for whoever decides (inside Beranda where it shows), Beranda for other
  // owners, else the first place where work waits (Servisan, or Barang at a Gudang).
  const startTab: HomeTab = homeTabs.includes('start')
    ? 'start'
    : attentionInBeranda
      ? 'attention'
      : showsBeranda && props.repair !== undefined && landsOnBeranda(props.repair)
        ? 'beranda'
        : (homeTabs.find(
            (one) => one === 'attention' || one === (showsRepair ? 'repair' : 'items'),
          ) ??
          homeTabs.find((one) => one !== 'beranda') ??
          homeTabs[0] ??
          'repair');
  const tab: HomeTab =
    currentUser !== null && homeTab.userId === currentUser.id && homeTabs.includes(homeTab.tab)
      ? homeTab.tab
      : startTab;
  const { onPageShown } = props;
  const pageShown: ShownPage = route === 'home' || homeUnder ? tab : route;
  useEffect(() => onPageShown?.(pageShown), [onPageShown, pageShown]);
  // The way back from a record opened out of a page over the places (a Tanya AI answer, someone's
  // pay) or out of Cari: back on the record returns there. Null for one opened from a place.
  const backToPage = useRef<(() => void) | null>(null);
  // The place that was under Tanya AI then: closing the answer returns to it.
  const tabUnderAnswer = useRef<HomeTab | null>(null);
  // Whether an answer of Tanya AI opened the place shown, until the person goes elsewhere.
  const [fromAnswer, setFromAnswer] = useState(false);
  // All of that is of one person's page: whoever signs in next was never in it.
  const wayBackOwner = useRef<string | null>(null);
  if (currentUser !== null && wayBackOwner.current !== currentUser.id) {
    wayBackOwner.current = currentUser.id;
    backToPage.current = null;
    tabUnderAnswer.current = null;
    if (fromAnswer) setFromAnswer(false);
  }
  const selectTab = useCallback(
    (next: HomeTab, returnTo: HomeTab | null = null): void => {
      backToPage.current = null;
      setFromAnswer(false);
      setHomeTab({ userId: currentUser?.id ?? '', tab: next, returnTo });
    },
    [currentUser],
  );
  // The web app's page was loaded again: back on the place they were.
  const { placeKept } = props;
  const keptTab =
    placeKept === undefined || currentUser === null || homeTab.userId === currentUser.id
      ? null
      : (homeTabs.find((one) => one === placeKept.read(currentUser.id)) ?? null);
  if (keptTab !== null && currentUser !== null) {
    setHomeTab({ userId: currentUser.id, tab: keptTab, returnTo: null });
  }
  useEffect(() => {
    if (!visiting && homeTab.userId !== '') placeKept?.keep(homeTab.userId, homeTab.tab);
  }, [placeKept, visiting, homeTab]);
  // Someone who comes back to their own half-done intake or handover (the app was closed) lands on it,
  // not on Mulai; a colleague's waits behind Terima HP.
  if (
    startTab === 'start' &&
    keptTab === null &&
    currentUser !== null &&
    homeTab.userId !== currentUser.id &&
    homeTabs.includes('repair') &&
    restoredRepairDraft !== null &&
    (restoredRepairDraft.kind === 'handover' || intakeStartedBy === null)
  ) {
    setHomeTab({ userId: currentUser.id, tab: 'repair', returnTo: null });
  }
  useScreenBack(
    route === 'home' && tab === 'beranda' && picked.fromSummary === true
      ? () => setBerandaSection('summary')
      : undefined,
  );
  // Beranda's tab comes back to the section it was left on, Perlu dicek included.
  const [berandaOnAttention, setBerandaOnAttention] = useState(true);
  useEffect(() => {
    if (tab === 'attention') setBerandaOnAttention(true);
    else if (tab === 'beranda') setBerandaOnAttention(false);
  }, [tab]);
  /** Back to the Tanya AI answer that opened a record, over the place that was under it. */
  const backToAssistant = useCallback((): void => {
    if (tabUnderAnswer.current !== null) selectTab(tabUnderAnswer.current);
    else backToPage.current = null;
    setRoute('assistant');
  }, [selectTab]);
  /**
   * The one way out of an answer of Tanya AI to a place: `open` picks the place and what it shows
   * there. Back and the strip over the place ("Kembali ke Tanya AI") both return to the answer.
   */
  const openFromAnswer = useCallback(
    (open: () => void): void => {
      tabUnderAnswer.current = tab;
      setRoute('home');
      open();
      backToPage.current = backToAssistant;
      setFromAnswer(true);
    },
    [tab, backToAssistant],
  );
  const selectBarTab = useCallback(
    (next: HomeTab): void =>
      selectTab(
        next === 'beranda' && attentionInBeranda && berandaOnAttention ? 'attention' : next,
      ),
    [selectTab, attentionInBeranda, berandaOnAttention],
  );
  const [picksReport, setPicksReport] = useState(false);
  const openBerandaSection = (next: BerandaSection): void => {
    if (next === 'attention') {
      selectTab('attention');
      return;
    }
    setReportLead(undefined);
    setBerandaSection(next);
    selectTab('beranda');
  };
  const berandaRow: BerandaSectionsProps = {
    value: tab === 'attention' ? 'attention' : berandaSection,
    attentionLabel: attentionInBeranda ? tn('repair.attention.title') : undefined,
    summary: showsSummary,
    ahead: showsAhead,
    reports,
    onChange: openBerandaSection,
  };
  const berandaSections = <BerandaSections {...berandaRow} onMore={() => setPicksReport(true)} />;
  // A tapped approval notification shows Perlu dicek, which opens the request; someone who
  // cannot answer requests here stays where their day starts.
  useEffect(() => {
    if (approvalOpen === null) return;
    if (showsAttention) selectTab('attention');
    else setApprovalOpen(null);
  }, [approvalOpen, showsAttention, selectTab]);
  // Back from a place another one opened goes back to that one (Perlu dicek); else the first place.
  const backTab: HomeTab =
    homeTab.returnTo !== null && homeTabs.includes(homeTab.returnTo) ? homeTab.returnTo : startTab;
  // What Perlu dicek asked the other places to show, each ask a new nonce.
  const askNonce = useRef(0);
  const [repairOpen, setRepairOpen] = useState<PlaceOpen<RepairOpenTarget> | null>(null);
  const [itemsOpen, setItemsOpen] = useState<ItemsOpen | null>(null);
  const [kasOpen, setKasOpen] = useState<PlaceOpen<KasOpenTarget> | null>(null);
  useEffect(() => {
    if (kasOpen !== null) setKasOpen(null);
  }, [kasOpen]);
  // An ask is taken up by the place in the same commit (a child's effect runs before this one), so
  // it is dropped at once: a later remount (a lock, another person) must not open it again.
  useEffect(() => {
    if (repairOpen !== null) setRepairOpen(null);
  }, [repairOpen]);
  // A tapped part notification shows Servisan, opened on the servisan that waited for it.
  useEffect(() => {
    if (partTicket === null) return;
    setPartTicket(null);
    if (!homeTabs.includes('repair')) return;
    askNonce.current += 1;
    setRepairOpen({
      nonce: askNonce.current,
      target: { kind: 'ticket', ticketId: partTicket.ticketId },
    });
    selectTab('repair');
  }, [partTicket, homeTabs, selectTab]);
  // A tapped booking notification shows Servisan, opened on it in Janji servis.
  useEffect(() => {
    if (askedBooking === null) return;
    setAskedBooking(null);
    if (!homeTabs.includes('repair')) return;
    askNonce.current += 1;
    setRepairOpen({
      nonce: askNonce.current,
      target: { kind: 'booking', bookingId: askedBooking.bookingId },
    });
    selectTab('repair');
  }, [askedBooking, homeTabs, selectTab]);
  // The section of Jual, and of Tim, an answer of Tanya AI opens.
  const [sellOpen, setSellOpen] = useState<PlaceOpen<SellOpenTarget> | null>(null);
  useEffect(() => {
    if (sellOpen !== null) setSellOpen(null);
  }, [sellOpen]);
  const [teamOpen, setTeamOpen] = useState<{
    readonly section: PlaceSections['team'];
    /** Whose pay to show in Gaji. */
    readonly payOf?: string;
  } | null>(null);
  useEffect(() => {
    if (teamOpen !== null) setTeamOpen(null);
  }, [teamOpen]);
  // Left from a lesson, the page it was opened from shows again, to do the work for real.
  const { learnedOn, onLearnedOn } = props;
  useEffect(() => {
    if (learnedOn === null || learnedOn === undefined || currentUser === null) return;
    onLearnedOn?.();
    if (learnedOn === 'attendance' || learnedOn === 'pay' || learnedOn === 'staff') {
      setTeamOpen({ section: learnedOn });
      setRoute('team');
      return;
    }
    if (!homeTabs.includes('items')) return;
    askNonce.current += 1;
    setItemsOpen({
      nonce: askNonce.current,
      target:
        learnedOn === 'orders' ? { section: 'orders', orders: 'open' } : { section: learnedOn },
    });
    selectTab('items');
  }, [learnedOn, onLearnedOn, currentUser, homeTabs, selectTab]);
  // A tapped link-order notification shows Jual, opened on the order in Pesanan.
  const [quoteOpen, setQuoteOpen] = useState<{
    readonly nonce: number;
    readonly quoteId: string;
  } | null>(null);
  useEffect(() => {
    if (orderQuote === null) return;
    setOrderQuote(null);
    if (!homeTabs.includes('sell')) return;
    askNonce.current += 1;
    setQuoteOpen({ nonce: askNonce.current, quoteId: orderQuote.quoteId });
    selectTab('sell');
  }, [orderQuote, homeTabs, selectTab]);
  // Goods that reached someone show in Barang, opened on their own record.
  useEffect(() => {
    if (goodsTap === undefined) return;
    setGoodsTap(undefined);
    if (!homeTabs.includes('items')) return;
    askNonce.current += 1;
    setItemsOpen({
      nonce: askNonce.current,
      target: { section: 'transfers', ...goodsTap },
    });
    selectTab('items');
  }, [goodsTap, homeTabs, selectTab]);
  // Phones another store sent wait at the top of Servisan.
  useEffect(() => {
    if (!phonesTap) return;
    setPhonesTap(false);
    if (!homeTabs.includes('repair')) return;
    askNonce.current += 1;
    setRepairOpen({ nonce: askNonce.current, target: { kind: 'board', view: 'inStore' } });
    selectTab('repair');
  }, [phonesTap, homeTabs, selectTab]);
  // A tapped run-out notification shows Barang on Perlu dipesan, where the parts to order are.
  useEffect(() => {
    if (reorderTap === null) return;
    setReorderTap(null);
    if (!homeTabs.includes('items')) return;
    askNonce.current += 1;
    setItemsOpen({ nonce: askNonce.current, target: { section: 'stock', stock: 'low' } });
    selectTab('items');
  }, [reorderTap, homeTabs, selectTab]);
  // A tapped shortage notification shows Perkiraan uang, and one of PPh to pay shows Pajak, to
  // someone who may read it here.
  useEffect(() => {
    if (aheadTap === null) return;
    setAheadTap(null);
    if (aheadTap === 'ahead' ? !showsAhead : !reports.includes(aheadTap)) return;
    setBerandaSection(aheadTap);
    selectTab('beranda');
  }, [aheadTap, showsAhead, reports, selectTab, setBerandaSection]);
  // A tapped chat notification shows Chat on the conversation it is about.
  useEffect(() => {
    if (chatTap === null) return;
    setChatTap(null);
    if (!homeTabs.includes('chat')) return;
    setChatOpen(chatTap);
    selectTab('chat');
  }, [chatTap, homeTabs, selectTab]);
  /** A customer's servisan, from their page in Jual: Servisan opens it, back returning to Jual. */
  // A job on Mulai opens its place on that job, and back returns here.
  const openStartTicket = useCallback(
    (ticketId: string): void => {
      askNonce.current += 1;
      setRepairOpen({ nonce: askNonce.current, target: { kind: 'ticket', ticketId } });
      selectTab('repair', 'start');
    },
    [selectTab],
  );
  const openStartList = useCallback(
    (view: 'pickup' | 'mine'): void => {
      askNonce.current += 1;
      setRepairOpen({ nonce: askNonce.current, target: { kind: 'board', view } });
      selectTab('repair', 'start');
    },
    [selectTab],
  );
  const { onPractice, repair: practisedFrom } = props;
  const practiceStart =
    practisedFrom === undefined
      ? undefined
      : {
          tasks: jobsOf(placesShown, practisedFrom),
          hasPermission: practisedFrom.hasPermission,
          limitOf: practisedFrom.limitOf,
          chats: props.chat !== undefined,
          ownPhone: props.ownPhone === true,
        };
  const openPractice =
    onPractice === undefined || practiceStart === undefined
      ? undefined
      : (): void => onPractice(practiceStart);
  const openLesson =
    onPractice === undefined
      ? undefined
      : (start: PracticeStart): void => leaveHome(() => onPractice(start));
  const practiceOffer =
    openPractice === undefined ||
    practiceStart === undefined ||
    props.ownPhone === null ||
    practisedFrom === undefined ? null : (
      <RepairRuntimeProvider key={practisedFrom.userId} runtime={practisedFrom}>
        <PracticeOffer start={practiceStart} onPractice={openPractice} />
      </RepairRuntimeProvider>
    );
  const practiceOf =
    practisedFrom === undefined
      ? undefined
      : (userId: string, name: string, ask: (sheet: React.JSX.Element | null) => void) => (
          <RepairRuntimeProvider runtime={practisedFrom}>
            <PracticeProgress userId={userId} name={name} ask={ask} />
          </RepairRuntimeProvider>
        );
  /** "Isi lagi" on Status data: Terima HP or Jual, filled in as the refused record was. */
  const refillWith =
    (leave: (proceed: () => void) => void): RefillOf =>
    (row) => {
      const read = props.repair?.refused;
      const intake = row.type === REPAIR_OP.ticketOpened;
      const may = intake
        ? homeTabs.includes('repair') &&
          props.repair !== undefined &&
          repairAbilities(props.repair.hasPermission).intake
        : shows(placesShown, 'sell', 'sale');
      if (row.refill !== true || read === undefined || visiting || !may) return null;
      return async () => {
        const refill = await read(row.opId);
        if (refill === null) return false;
        leave(() => {
          askNonce.current += 1;
          const nonce = askNonce.current;
          setRoute('home');
          if (refill.kind === 'intake') {
            setRepairOpen({ nonce, target: { kind: 'newIntake', draft: refill.draft } });
            selectTab('repair');
          } else {
            setSellOpen({ nonce, target: { refused: refill.cart } });
            selectTab('sell');
          }
        });
        return true;
      };
    };
  /** Jual on its counter, whichever of its sections was left open. */
  const openCounter = useCallback(
    (returnTo: HomeTab | null = null): void => {
      askNonce.current += 1;
      setSellOpen({ nonce: askNonce.current, target: 'sale' });
      selectTab('sell', returnTo);
    },
    [selectTab],
  );
  const openStartJob = useCallback(
    (job: StartJob): void => {
      switch (job) {
        case 'receive':
          askNonce.current += 1;
          setRepairOpen({ nonce: askNonce.current, target: { kind: 'intake' } });
          selectTab('repair', 'start');
          return;
        case 'handover':
          openStartList('pickup');
          return;
        case 'sell':
          openCounter('start');
          return;
        case 'arrived':
          askNonce.current += 1;
          setItemsOpen({ nonce: askNonce.current, target: { section: 'arrivals' } });
          selectTab('items', 'start');
          return;
        case 'closeKas':
          askNonce.current += 1;
          setKasOpen({ nonce: askNonce.current, target: { kind: 'count' } });
          selectTab('kas', 'start');
          return;
      }
    },
    [selectTab, openStartList],
  );
  const openTicketFromSell = useCallback(
    (ticketId: string): void => {
      if (!homeTabs.includes('repair')) return;
      askNonce.current += 1;
      setRepairOpen({ nonce: askNonce.current, target: { kind: 'ticket', ticketId } });
      selectTab('repair', 'sell');
    },
    [homeTabs, selectTab],
  );
  /** "Servisan baru" from a customer's page: the intake opens with them already on it. */
  const newServisanFor = useMemo(
    () =>
      props.repair === undefined ||
      visiting ||
      !homeTabs.includes('repair') ||
      !repairAbilities(props.repair.hasPermission).intake
        ? undefined
        : (customer: SaleCustomerRow): void => {
            askNonce.current += 1;
            const draft = customerIntakeDraft(customer);
            setRepairOpen({ nonce: askNonce.current, target: { kind: 'newIntake', draft } });
            selectTab('repair');
          },
    [props.repair, visiting, homeTabs, selectTab],
  );
  /** Money owed back, from a customer's page: Kas opens on giving it back, or on its board. */
  const openKasFor = useMemo(
    () =>
      visiting || !homeTabs.includes('kas')
        ? undefined
        : (target: KasOpenTarget | null): void => {
            askNonce.current += 1;
            if (target !== null) setKasOpen({ nonce: askNonce.current, target });
            selectTab('kas', 'sell');
          },
    [visiting, homeTabs, selectTab],
  );
  // A Kas record's servisan or sale, opened in its own place; back returns to Kas.
  const [saleOpen, setSaleOpen] = useState<{
    readonly nonce: number;
    readonly saleId: string;
    readonly soldAt: number;
  } | null>(null);
  useEffect(() => {
    if (itemsOpen !== null) setItemsOpen(null);
  }, [itemsOpen]);
  const [customerOpen, setCustomerOpen] = useState<{
    readonly nonce: number;
    readonly customerId: string;
  } | null>(null);
  const searchSources = useMemo(
    () =>
      props.repair === undefined ? [] : everywhereSources(placesShown, props.repair, salesRuntime),
    [placesShown, props.repair, salesRuntime],
  );
  // A part taken for a servisan opens on its Barang page; back returns to the servisan.
  const openPart = useCallback(
    (itemId: string): void => {
      askNonce.current += 1;
      setItemsOpen({ nonce: askNonce.current, target: { section: 'stock', part: itemId } });
      selectTab('items', 'repair');
    },
    [selectTab],
  );
  /** Kas's store-cost form filled in from a servisan, with back returning to it. */
  const recordRepairCost = useCallback(
    (prefill: CostPrefill): void => {
      askNonce.current += 1;
      setKasOpen({ nonce: askNonce.current, target: { kind: 'move', prefill } });
      selectTab('kas', 'repair');
    },
    [selectTab],
  );
  /**
   * Every name and number that stands for a record, opened in the place that keeps it, with back
   * returning to `from`; the search, over every place, names none.
   */
  const openRecordFrom = useCallback(
    (
      record: { readonly kind: OpenedKind; readonly id: string; readonly at: number },
      from: HomeTab | null,
    ): void => {
      const { id } = record;
      askNonce.current += 1;
      const nonce = askNonce.current;
      const show = (next: HomeTab): void => {
        // Within its own place, back goes on to wherever that place was opened from.
        if (next !== from) selectTab(next, from);
      };
      const items = (target: ItemsOpenTarget): void => {
        setItemsOpen({ nonce, target, within: from === 'items' });
        show('items');
      };
      switch (record.kind) {
        case REPAIR_DOCUMENT_KIND:
          setRepairOpen({ nonce, target: { kind: 'ticket', ticketId: id } });
          show('repair');
          return;
        case BOOKING_RECORD_KIND:
          setRepairOpen({ nonce, target: { kind: 'booking', bookingId: id } });
          show('repair');
          return;
        case SALES_DOCUMENT_KIND:
          setSaleOpen({ nonce, saleId: id, soldAt: record.at });
          show('sell');
          return;
        case QUOTE_RECORD_KIND:
          setQuoteOpen({ nonce, quoteId: id });
          show('sell');
          return;
        case CUSTOMER_RECORD_KIND:
          setCustomerOpen({ nonce, customerId: id });
          show('sell');
          return;
        case ITEM_RECORD_KIND:
          items({ section: 'stock', part: id });
          return;
        case ORDER_RECORD_KIND:
          items({ section: 'orders', orders: 'open', orderId: id });
          return;
        case SUPPLIER_RECORD_KIND:
          items({ section: 'orders', orders: 'open', supplierId: id });
          return;
        case BILL_RECORD_KIND:
          items({ section: 'orders', orders: 'bills', billId: id });
          return;
        case TRANSFER_RECORD_KIND:
          items({ section: 'transfers', transferId: id });
          return;
        case MOVEMENT_RECORD.supplierReturn:
          items({ section: 'orders', orders: 'returns', returnId: id });
          return;
        case MOVEMENT_RECORD.opname:
          items({ section: 'opname', show: { opnameId: id } });
          return;
        case PERSON_RECORD_KIND:
          leaveHome(() => {
            setTeamOpen({ section: 'pay', payOf: id });
            setJumped({ to: 'team', back: 'home' });
            setRoute('team');
          });
      }
    },
    [selectTab, leaveHome],
  );
  const recordOwners = useMemo(
    () => ({ purchasing: props.repair?.purchasing, sales: salesRuntime }),
    [props.repair, salesRuntime],
  );
  const records = useMemo(
    () => recordOpener(placesShown, recordOwners, (record) => openRecordFrom(record, tab)),
    [placesShown, recordOwners, openRecordFrom, tab],
  );
  const openHit = useMemo(
    () =>
      recordOpener(placesShown, recordOwners, (record) => {
        openRecordFrom(record, null);
        // Back on the record shows what was found, over the place Cari was opened from.
        backToPage.current = () => {
          selectTab(tab, homeTab.returnTo);
          setSearching(true);
        };
      }).open,
    [placesShown, recordOwners, openRecordFrom, selectTab, tab, homeTab.returnTo],
  );
  // From a note over any page, asking first about anything unsaved on it.
  const answerOpener = useMemo(
    () =>
      recordOpener(placesShown, recordOwners, (record) =>
        leaveHome(() => {
          setRoute('home');
          openRecordFrom(record, null);
        }),
      ),
    [placesShown, recordOwners, openRecordFrom, leaveHome],
  );
  // Out of someone's pay, a page over the places: the record shows in its place, and back returns to
  // that person.
  const payPerson = useRef<string | null>(null);
  const onPayPerson = useCallback((userId: string | null) => {
    payPerson.current = userId;
  }, []);
  const recordsFromPay = useMemo(
    () =>
      recordOpener(placesShown, recordOwners, (record) => {
        const from = route;
        const person = payPerson.current;
        leaveHome(() => {
          setRoute('home');
          openRecordFrom(record, null);
          backToPage.current = () => {
            selectTab(tab);
            if (from === 'team') {
              setTeamOpen({ section: 'pay', ...(person === null ? {} : { payOf: person }) });
            }
            setRoute(from);
          };
        });
      }),
    [placesShown, recordOwners, openRecordFrom, leaveHome, selectTab, route, tab],
  );
  // Cards in the chat: a record of each place this person has here, found by that place's own
  // search, read by its own read, and opened where it lives.
  const cardRepair = homeTabs.includes('repair') ? props.repair : undefined;
  const cardCustomers = homeTabs.includes('sell') ? props.repair : undefined;
  const cardSales = homeTabs.includes('sell') ? salesRuntime : null;
  const cardItems = homeTabs.includes('items') ? itemsRuntime : undefined;
  const cardTransfers =
    cardItems !== undefined && opensTransfers(cardItems) ? cardItems : undefined;
  const cardBills =
    cardItems !== undefined &&
    props.repair?.purchasing !== undefined &&
    opensPurchasing(cardItems, props.repair.purchasing) &&
    opensBills(props.repair.purchasing)
      ? props.repair.purchasing
      : undefined;
  const chatCards = useMemo<StaffChatCards>(
    () =>
      staffChatCardsOf(
        [
          ...(cardRepair === undefined
            ? []
            : [
                {
                  kind: REPAIR_DOCUMENT_KIND,
                  sources: repairSearchSources(cardRepair),
                  lookup: (id: string) => ticketCardHit(cardRepair, id),
                },
              ]),
          ...(cardItems === undefined
            ? []
            : [
                {
                  kind: ITEM_RECORD_KIND,
                  sources: inventorySearchSources(cardItems),
                  lookup: (id: string) => itemCardHit(cardItems, id),
                },
              ]),
          ...(cardCustomers === undefined
            ? []
            : [
                {
                  kind: CUSTOMER_RECORD_KIND,
                  sources: customerSearchSources(cardCustomers),
                  lookup: (id: string) => customerCardHit(cardCustomers, id),
                },
              ]),
          ...(cardSales === null
            ? []
            : [
                {
                  kind: SALES_DOCUMENT_KIND,
                  sources: salesCardSources(cardSales),
                  lookup: (id: string) => saleCardHit(cardSales, id),
                },
              ]),
          ...(cardBills === undefined
            ? []
            : [
                {
                  kind: BILL_RECORD_KIND,
                  sources: billCardSources(cardBills),
                  lookup: (id: string) => billCardHit(cardBills, id),
                },
              ]),
          ...(cardTransfers === undefined
            ? []
            : [
                {
                  kind: TRANSFER_RECORD_KIND,
                  sources: transferCardSources(cardTransfers),
                  lookup: (id: string) => transferCardHit(cardTransfers, id),
                },
              ]),
        ],
        records.open,
      ),
    [cardRepair, cardCustomers, cardSales, cardItems, cardBills, cardTransfers, records],
  );
  // A message Tanya AI showed or sent, in its chat: closing it comes back to the answer.
  const openChatAt = useCallback(
    ({
      conversationId,
      messageId,
    }: {
      readonly conversationId: string;
      readonly messageId: string;
    }) => {
      chatTaps.current += 1;
      setChatOpen({ conversationId, messageId, nonce: chatTaps.current });
      openFromAnswer(() => selectTab('chat'));
    },
    [openFromAnswer, selectTab],
  );
  /** A screen an answer of Tanya AI is about. Back returns to the answer, a place's by the strip over it. */
  const openScreen = (screen: AppScreen): void => {
    askNonce.current += 1;
    const nonce = askNonce.current;
    const page = (to: ShellRoute): void => {
      setJumped({ to, back: 'assistant' });
      setRoute(to);
    };
    const place = (key: HomeTab): void => openFromAnswer(() => selectTab(key));
    const team = (section: PlaceSections['team']): void => {
      setTeamOpen({ section });
      page('team');
    };
    switch (screen) {
      case 'start':
      case 'attention':
      case 'kas':
      case 'chat':
        place(screen);
        return;
      case 'summary':
      case 'ahead':
      case 'reports':
        setBerandaSection(screen === 'reports' ? REPORTS[0] : screen);
        place('beranda');
        return;
      case 'sale':
      case 'quotes':
      case 'customers':
        setSellOpen({ nonce, target: screen });
        place('sell');
        return;
      case 'priceCheck':
        setSellOpen({ nonce, target: 'prices' });
        place('sell');
        return;
      case 'salesHistory':
        setSellOpen({ nonce, target: 'history' });
        place('sell');
        return;
      case 'board':
        setRepairOpen({ nonce, target: { kind: 'board', view: 'inStore' } });
        place('repair');
        return;
      case 'intake':
        setRepairOpen({ nonce, target: { kind: 'intake' } });
        place('repair');
        return;
      case 'bookings':
        setRepairOpen({ nonce, target: { kind: 'section', section: 'bookings' } });
        place('repair');
        return;
      case 'repairPrices':
        setRepairOpen({ nonce, target: { kind: 'section', section: 'prices' } });
        place('repair');
        return;
      case 'stock':
        setItemsOpen({ nonce, target: { section: 'stock', stock: 'active' } });
        place('items');
        return;
      case 'orders':
      case 'supplierBills':
      case 'supplierReturns':
      case 'suppliers':
        setItemsOpen({ nonce, target: { section: 'orders', orders: BELANJA_TAB[screen] } });
        place('items');
        return;
      case 'transfers':
      case 'opname':
        setItemsOpen({ nonce, target: { section: screen } });
        place('items');
        return;
      case 'attendance':
      case 'audit':
        team(screen);
        return;
      case 'payroll':
        team('pay');
        return;
      case 'practice':
        openPractice?.();
        return;
      case 'account':
      case 'device':
        setSettingsSection(null);
        page('settings');
        return;
      case 'uncollected':
        page('uncollectedDays');
        return;
      case 'storeHours':
        page('storeHours');
        return;
      case 'messages':
        page('automaticMessages');
        return;
      case 'skills':
        page('technicianSkills');
        return;
      case 'slip':
        page('printSettings');
        return;
      default:
        page(screen);
    }
  };
  // What Tanya AI drafts is checked and saved on a card under its answer, by whoever could save it
  // in its own place: a store cost, a supplier order, a message to a customer.
  const buying = props.repair?.purchasing;
  const buysHere =
    showsItems &&
    itemsRuntime !== undefined &&
    opensPurchasing(itemsRuntime, buying) &&
    buysParts(buying);
  const draftCards: DraftCards = ({ draft, turnId, receipt }, leave, corrected) => {
    const openOrders = (
      target: { readonly orderId: string } | { readonly newOrder: OrderDraft },
    ): void => {
      leave();
      askNonce.current += 1;
      setItemsOpen({
        nonce: askNonce.current,
        target: { section: 'orders', orders: 'open', ...target },
      });
      openFromAnswer(() => selectTab('items'));
    };
    switch (draft.kind) {
      case 'money.cost':
        return moneyRuntime !== null && recordsCost ? (
          <MoneyRuntimeProvider runtime={moneyRuntime}>
            <CostDraftCard
              draft={{ ...draft, turnId, corrected, receipt }}
              onOpenKas={() => {
                leave();
                openFromAnswer(() => selectTab('kas'));
              }}
            />
          </MoneyRuntimeProvider>
        ) : null;
      case 'purchasing.order':
        return buying !== undefined && buysHere ? (
          <PurchasingRuntimeProvider runtime={buying}>
            <OrderDraftCard
              draft={{ ...draft, turnId, corrected }}
              onOpenOrder={(orderId) => openOrders({ orderId })}
              onOpenForm={(newOrder) => openOrders({ newOrder })}
            />
          </PurchasingRuntimeProvider>
        ) : null;
      case 'chat.task':
        return props.chat !== undefined && homeTabs.includes('chat') ? (
          <TaskDraftCard
            draft={draft}
            turnId={turnId}
            corrected={corrected}
            chat={props.chat}
            onOpenChat={(at) => {
              leave();
              openChatAt(at);
            }}
          />
        ) : null;
      case 'inventory.transfer': {
        const openKiriman = (target: {
          readonly transferId?: string;
          readonly requestId?: string;
        }): void => {
          leave();
          askNonce.current += 1;
          setItemsOpen({ nonce: askNonce.current, target: { section: 'transfers', ...target } });
          openFromAnswer(() => selectTab('items'));
        };
        return itemsRuntime !== undefined &&
          itemsRuntime.hasPermission(INVENTORY_PERMISSION.transfer) ? (
          <InventoryRuntimeProvider runtime={itemsRuntime}>
            <TransferDraftCard
              draft={{ ...draft, turnId, corrected }}
              onOpenTransfer={(transferId) => openKiriman({ transferId })}
              onOpenRequest={(requestId) => openKiriman({ requestId })}
            />
          </InventoryRuntimeProvider>
        ) : null;
      }
      case 'repair.intake': {
        const { repair } = props;
        const open = (target: RepairOpenTarget): void => {
          leave();
          askNonce.current += 1;
          setRepairOpen({ nonce: askNonce.current, target });
          openFromAnswer(() => selectTab('repair'));
        };
        return repair === undefined || !repairAbilities(repair.hasPermission).intake ? null : (
          <RepairRuntimeProvider runtime={repair}>
            <NewServisanCard
              draft={{ ...draft, turnId, corrected }}
              onOpenForm={(intake) => open({ kind: 'newIntake', draft: intake })}
              onOpenTicket={(ticketId) => open({ kind: 'ticket', ticketId })}
            />
          </RepairRuntimeProvider>
        );
      }
      case 'repair.prices':
        return props.repair === undefined ? null : (
          <RepairRuntimeProvider runtime={props.repair}>
            <RepairPricesCard draft={{ ...draft, turnId, corrected }} />
          </RepairRuntimeProvider>
        );
      case 'sales.prices':
        return salesRuntime === null || itemsRuntime === undefined ? null : (
          <InventoryRuntimeProvider runtime={itemsRuntime}>
            <SalesRuntimeProvider runtime={salesRuntime}>
              <SalesPricesCard draft={{ ...draft, turnId, corrected }} />
            </SalesRuntimeProvider>
          </InventoryRuntimeProvider>
        );
      case 'repair.message': {
        const { repair } = props;
        return repair === undefined ? null : (
          <MessageDraftCard
            draft={draft}
            runtime={repair}
            onOpen={({ number, text }) => {
              const url = (Platform.OS === 'web' ? whatsAppUrl : whatsAppAppUrl)(number, text);
              return openLink(url).then(
                () => true,
                () => false,
              );
            }}
          />
        );
      }
    }
  };
  // What Tanya AI lists opens from its answer as the chat's cards do, over home.
  const leftAssistant = useLeftChat(currentUser?.id ?? null);
  const answerRecords = useMemo<HeldRecords>(
    () => ({
      lookup: chatCards.lookup,
      ...(homeTabs.includes('chat') ? { openMessage: openChatAt } : {}),
      ...(chatCards.opener === undefined
        ? {}
        : {
            opener: {
              kinds: chatCards.opener.kinds,
              open: (record) => {
                openFromAnswer(() => chatCards.opener?.open(record));
              },
            },
          }),
    }),
    [chatCards, homeTabs, openChatAt, openFromAnswer],
  );
  // Barang mounts on its first visit and then stays, like Servisan; it unmounts with the session.
  const [itemsOpenedBy, setItemsOpenedBy] = useState<string | null>(null);
  if (tab === 'items' && currentUser !== null && itemsOpenedBy !== currentUser.id) {
    setItemsOpenedBy(currentUser.id);
  }
  const itemsOpened = currentUser !== null && itemsOpenedBy === currentUser.id;
  // Jual too, so a cart is still there after a look at another place.
  const [sellOpenedBy, setSellOpenedBy] = useState<string | null>(null);
  if (tab === 'sell' && currentUser !== null && sellOpenedBy !== currentUser.id) {
    setSellOpenedBy(currentUser.id);
  }
  const sellOpened = currentUser !== null && sellOpenedBy === currentUser.id;
  /**
   * The home surface's back/leave with tabs. On Servisan it is repair's own. On another tab, back
   * closes that place's open step or returns to Servisan (never an app exit from a later tab), and
   * leaving home still asks about a half-done intake on the hidden Servisan, after showing it.
   */
  const repairNavRef = useRef<SurfaceNav | null>(null);
  const placeNavRef = useRef<
    Readonly<Record<'kas' | 'items' | 'sell' | 'chat', SurfaceNav | null>>
  >({
    kas: null,
    items: null,
    sell: null,
    chat: null,
  });
  const tabRef = useRef<HomeTab>(tab);
  const backTabRef = useRef<HomeTab>(backTab);
  backTabRef.current = backTab;
  const selectTabRef = useRef(selectTab);
  selectTabRef.current = selectTab;
  const answerBehind = fromAnswer && route === 'home';
  const backToAnswer = useRef<(() => void) | null>(null);
  backToAnswer.current = answerBehind ? backToAssistant : null;
  const syncHomeNav = useCallback((): void => {
    const shown = tabRef.current;
    const placeNav = (): SurfaceNav | null =>
      shown === 'repair'
        ? repairNavRef.current
        : shown === 'start' || shown === 'attention' || shown === 'beranda'
          ? null
          : placeNavRef.current[shown];
    // The first place at its own top level: back leaves the app, as on any home screen.
    if (
      (shown === backTabRef.current && backToAnswer.current === null) ||
      (shown === 'repair' && repairNavRef.current !== null)
    ) {
      registerHomeNav(placeNav());
      return;
    }
    registerHomeNav(
      shown === 'repair'
        ? {
            handleBack: () => {
              (backToAnswer.current ?? (() => selectTabRef.current(backTabRef.current)))();
              return true;
            },
            requestLeave: (proceed) => proceed(),
          }
        : {
            handleBack: () => {
              const place = placeNav();
              if (place !== null) return place.handleBack();
              (backToAnswer.current ?? (() => selectTabRef.current(backTabRef.current)))();
              return true;
            },
            requestLeave: (proceed) => {
              const toServisan = (): void => {
                const repair = repairNavRef.current;
                if (repair === null) {
                  proceed();
                  return;
                }
                selectTabRef.current('repair');
                repair.requestLeave(proceed);
              };
              // A half-typed step on this tab asks first, then the intake behind it.
              const place = placeNav();
              if (place === null) toServisan();
              else place.requestLeave(toServisan);
            },
          },
    );
  }, [registerHomeNav]);
  // Tabs show only on a place's top level: a screen with its own back (a servisan, an intake, a Kas
  // step) owns the bottom for its action, and a Kas step would lose what was typed on a switch.
  const [repairTabs, setRepairTabs] = useState(true);
  const registerRepairNav = useCallback(
    (nav: SurfaceNav | null): void => {
      repairNavRef.current = nav;
      setRepairTabs(placeTabsShow(nav));
      syncHomeNav();
    },
    [syncHomeNav],
  );
  const [kasTabs, setKasTabs] = useState(true);
  const registerKasNav = useCallback(
    (nav: SurfaceNav | null): void => {
      placeNavRef.current = { ...placeNavRef.current, kas: nav };
      setKasTabs(placeTabsShow(nav));
      syncHomeNav();
    },
    [syncHomeNav],
  );
  const [sellTabs, setSellTabs] = useState(true);
  const registerSellNav = useCallback(
    (nav: SurfaceNav | null): void => {
      placeNavRef.current = { ...placeNavRef.current, sell: nav };
      setSellTabs(placeTabsShow(nav));
      syncHomeNav();
    },
    [syncHomeNav],
  );
  const [chatTabs, setChatTabs] = useState(true);
  const registerChatNav = useCallback(
    (nav: SurfaceNav | null): void => {
      placeNavRef.current = { ...placeNavRef.current, chat: nav };
      setChatTabs(placeTabsShow(nav));
      syncHomeNav();
    },
    [syncHomeNav],
  );
  const [itemsTabs, setItemsTabs] = useState(true);
  const registerItemsNav = useCallback(
    (nav: SurfaceNav | null): void => {
      placeNavRef.current = { ...placeNavRef.current, items: nav };
      setItemsTabs(placeTabsShow(nav));
      syncHomeNav();
    },
    [syncHomeNav],
  );
  // A wide tablet keeps the tabs down the left edge, so the bottom is the open servisan's alone.
  const tabsAsRail = useTabsAsRail();
  useEffect(() => {
    tabRef.current = tab;
    syncHomeNav();
  }, [tab, backTab, answerBehind, route, syncHomeNav]);
  /** A row of Perlu dicek: the place that does that work, showing it, with back returning here. */
  const openFromAttention = useCallback(
    (target: AttentionTarget): void => {
      if (target.place === 'syncStatus') {
        openSyncStatus();
        return;
      }
      askNonce.current += 1;
      const nonce = askNonce.current;
      // A month of a monthly cost opens Kas's store-cost form filled in.
      if (target.place === 'kas' && target.cost !== undefined) {
        setKasOpen({ nonce, target: { kind: 'move', prefill: target.cost } });
      } else if (target.place === 'kas' && target.entry !== undefined) {
        setKasOpen({ nonce, target: { kind: 'void', entry: target.entry } });
      }
      if (target.place === 'kas' || target.place === 'sell') {
        selectTab(target.place, 'attention');
        return;
      }
      if (target.place === 'pay') {
        leaveHome(() => {
          setTeamOpen({ section: 'pay', payOf: target.userId });
          setJumped({ to: 'team', back: 'home' });
          setRoute('team');
        });
        return;
      }
      if (target.place === 'customer') {
        // Pelanggan, under Jual, opens on them.
        setCustomerOpen({ nonce, customerId: target.customerId });
        selectTab('sell', 'attention');
        return;
      }
      if (target.place === 'reports') {
        setReportLead(target.report.table);
        setBerandaSection(target.report.id);
        selectTab('beranda', 'attention');
        return;
      }
      if (target.place === 'repair') setRepairOpen({ nonce, target: target.open });
      else setItemsOpen({ nonce, target: target.open });
      selectTab(target.place, 'attention');
    },
    [leaveHome, openSyncStatus, selectTab],
  );
  /** A step of "Siapkan toko": its place or its page, each coming back to Perlu dicek. */
  const openSetupStep = useCallback(
    (step: StoreSetupStep): void => {
      const open = (page: ShellRoute): void =>
        leaveHome(() => {
          setJumped({ to: page, back: 'home' });
          setRoute(page);
        });
      switch (step) {
        case 'items':
          openFromAttention({ place: 'items', open: { section: 'stock', stock: 'active' } });
          return;
        case 'cash':
          openFromAttention({ place: 'kas' });
          return;
        case 'oldDebts':
          open('openingKit');
          return;
        case 'resellerPrices':
          open('priceCategories');
          return;
        case 'staff':
        case 'limits':
        case 'paymentMethods':
          open(step);
          return;
        case 'slipHeader':
        case 'logo':
        case 'terms':
          open('printSettings');
      }
    },
    [leaveHome, openFromAttention],
  );
  const chooseStore = storeSwitch.choose;
  /**
   * A Beranda card: the list its figure comes from, back returning here; another store's Kas opens
   * as a visit to that store.
   */
  const openFromBeranda = useCallback(
    (place: OverviewPlace | AheadPlace, partId: string | null, store: VisitStore | null): void => {
      if (store !== null) {
        afterVisit.current = () => selectTab('kas');
        chooseStore(store);
        return;
      }
      askNonce.current += 1;
      const nonce = askNonce.current;
      switch (place) {
        case 'kas':
          selectTab('kas', 'beranda');
          return;
        case 'history':
          setKasOpen({ nonce, target: { kind: 'history' } });
          selectTab('kas', 'beranda');
          return;
        case 'board':
        case 'pickup':
          setRepairOpen({
            nonce,
            target: { kind: 'board', view: place === 'board' ? 'inStore' : place },
          });
          selectTab('repair', 'beranda');
          return;
        case 'owing':
          setSellOpen({ nonce, target: 'owing' });
          selectTab('sell', 'beranda');
          return;
        case 'parts':
        case 'low':
        case 'idle':
          setItemsOpen({
            nonce,
            target: { section: 'stock', stock: BERANDA_STOCK[place] },
          });
          selectTab('items', 'beranda');
          return;
        case 'bills':
          setItemsOpen({ nonce, target: { section: 'orders', orders: 'bills' } });
          selectTab('items', 'beranda');
          return;
        case 'price':
          if (partId === null) return;
          setItemsOpen({ nonce, target: { section: 'stock', part: partId } });
          selectTab('items', 'beranda');
          return;
      }
    },
    [selectTab, chooseStore],
  );
  // Out of a servisan Perlu dicek opened: back to Perlu dicek, if that is where the person came from.
  const returnToRef = useRef<HomeTab | null>(null);
  returnToRef.current = homeTab.returnTo;
  const returnToOpener = useCallback((): void => {
    const back = backToPage.current;
    if (back !== null) back();
    else if (returnToRef.current !== null) selectTabRef.current(returnToRef.current);
  }, []);

  // The shell's edge-to-edge insets, resolved once per render and applied at BOTH `bolusi-app-shell`
  // returns below — so the capture zone and the main zone can never drift on the top inset. The top
  // inset is read here (not at module scope) because `RNStatusBar.currentHeight` is not reliably ready
  // at bundle-eval; see `androidStatusBarInset`.
  const shellStyle = [styles.shell, { paddingTop: topInset(safeArea), paddingBottom: bottomInset }];

  // The chrome for a capture or signature surface: the sync chip goes to Sync Status the way every
  // other screen's does; the avatar slot stays empty so the identity cannot switch mid-capture.
  const modalSyncChip =
    props.practice !== undefined ? null : (
      <SyncChip
        state={chip}
        pendingCount={props.sync.pendingOperationCount}
        progressPercent={setupPercent}
        accessibilityLabels={syncChipAccessibilityLabels({
          pendingCount: props.sync.pendingOperationCount,
          firstSyncPercent: setupPercent,
        })}
        onPress={openSyncStatus}
      />
    );

  /*
   * THE CAPTURE OR SIGNATURE SURFACE COVERS THE SCREEN, BUT ONLY INSIDE THE SHELL ZONE.
   *
   * It is an OVERLAY above the zone, never a replacement for it. The screen that asked for the photo
   * (a repair step holding the photos taken so far, the intake wizard, the notes editor) awaits the
   * capture's promise in its own state, so it must stay mounted underneath: returning the camera
   * INSTEAD of the zone unmounted it, and the photo resolved into a screen that no longer existed.
   * Guarded by `the screen that asked for the photo stays mounted` in
   * `test/live-shell-dead-controls.test.tsx`.
   *
   * `zone.kind === 'shell'` is the whole security content of this line, and it is here because
   * the first version of it was wrong in the direction that matters. That version returned on
   * `capture !== null` alone, with a comment asserting that a mid-capture idle lock would still
   * lock — which was exactly backwards: `resolveZone` is recomputed on every render (above), but
   * an unconditional early return never reads it, so a device that locked with the camera open
   * kept showing a LIVE VIEWFINDER over a locked session. The comment was the guard, and the
   * guard was false (CLAUDE.md §2.11). Deferring to the zone makes the lock win by construction.
   * Falsified: dropping this conjunct turns `capture surface yields to an idle lock` red in
   * `test/live-shell-dead-controls.test.tsx`.
   *
   * The pending capture survives the lock for the SAME user only — the host holds the deferred in
   * `Root`, which does not unmount, so THIS user's PIN unlock returns to the viewfinder with the
   * notes editor still waiting behind it ("Pekerjaanmu aman", SwitcherScreen.tsx:7-11). If a
   * DIFFERENT user unlocks (an idle lock ended the session and someone else signed in), the host
   * cancels the capture rather than handing the incoming user the outgoing user's live camera —
   * that identity guard lives in `useCaptureHost` (`openedForUserRef`/`stranded`), because it needs
   * the acting-identity change the zone gate cannot see, and it is covered by
   * `a pending capture does not survive an idle lock into a different user's session`.
   *
   * The chrome comes from here because this is where chrome is built (§8.1: both slots always
   * present). The sync chip goes to Sync Status the way every other screen's does; the avatar
   * slot renders empty during a capture — a switcher hop from inside a half-finished photo would
   * strand the capture behind an identity change, and 06 §4 freezes the capturing user at the
   * shutter, so the identity must not be switchable between opening the camera and pressing it.
   */
  const capture = zone.kind === 'shell' ? captureSurface : null;
  const signing = zone.kind === 'shell' ? signatureSurface : null;
  const scanning = zone.kind === 'shell' ? scanSurface : null;
  const filming = zone.kind === 'shell' ? videoSurface : null;
  const approving = zone.kind === 'shell' ? approvalSurface : null;
  const modal =
    approving !== null ? (
      <ApprovalPinScreen {...approving} />
    ) : capture !== null ? (
      <CaptureScreen
        // Already-localized, per `CaptureScreenProps.title`. `media.action.takePhoto` is the
        // catalog's own name for this action ("Ambil foto") — no new key, no hardcoded string.
        title={capture.title ?? t('media.action.takePhoto')}
        state={capture.state}
        preview={capture.preview}
        syncChip={modalSyncChip}
        avatar={<View testID="capture-no-avatar" />}
        onShutter={capture.onShutter}
        onRetake={capture.onRetake}
        onUsePhoto={capture.onUsePhoto}
        onRetry={capture.onRetry}
        onSwitchCamera={capture.onSwitchCamera}
        onBack={capture.onBack}
      />
    ) : signing !== null ? (
      <SignaturePadScreen
        title={signing.title}
        state={signing.state}
        strokes={signing.strokes}
        syncChip={modalSyncChip}
        avatar={<View testID="signature-no-avatar" />}
        onStrokeStart={signing.onStrokeStart}
        onStrokeMove={signing.onStrokeMove}
        onStrokeEnd={signing.onStrokeEnd}
        onClear={signing.onClear}
        onSave={signing.onSave}
        onRetry={signing.onRetry}
        onBack={signing.onBack}
        onPadLayout={signing.onPadLayout}
      />
    ) : scanning !== null ? (
      <ScanScreen
        state={scanning.state}
        hint={scanning.hint}
        preview={scanning.preview}
        syncChip={modalSyncChip}
        avatar={<View testID="scan-no-avatar" />}
        onBack={scanning.onBack}
        onRetry={scanning.onRetry}
        onTyped={scanning.onTyped}
        refused={scanning.refused}
        digits={scanning.digits}
        readText={scanning.readText}
        readTextLabel={scanning.readTextLabel}
        reading={scanning.reading}
        textMissing={scanning.textMissing}
      />
    ) : filming !== null ? (
      <VideoScreen
        title={filming.title}
        hint={filming.hint}
        state={filming.state}
        view={filming.view}
        maxMs={filming.maxMs}
        syncChip={modalSyncChip}
        avatar={<View testID="video-no-avatar" />}
        onStart={filming.onStart}
        onStop={filming.onStop}
        onRetake={filming.onRetake}
        onUse={filming.onUse}
        onRetry={filming.onRetry}
        onBack={filming.onBack}
      />
    ) : null;

  return (
    <View
      testID="bolusi-app-shell"
      style={props.practice === undefined ? shellStyle : [shellStyle, styles.underBar]}
    >
      {props.practice?.bar(topInset(safeArea))}
      {zone.kind === 'shell' && answerBehind && modal === null ? (
        <BackToAnswer onBack={() => leaveHome(() => backToAnswer.current?.())} />
      ) : null}
      {/* Dark icons: the app is light-only (app.config.ts), even when the phone is in dark mode. */}
      <StatusBar style="dark" />
      {/* Hidden from touch, back and screen readers while the overlay covers it, but still mounted. */}
      <OutOfSight style={styles.zone} hidden={modal !== null}>
        {/* Batalkan belongs to whoever made the slip: a new person signing in starts with none. */}
        <ToastProvider
          key={currentUser?.id ?? 'nobody'}
          // A note stays with the place that raised it: another tab or Pengaturan drops it.
          place={route === 'home' ? tab : route}
        >
          <ToastHost signInAgain={signInAgain} pullSync={props.onPullSync}>
            <LearnHereProvider
              start={practiceStart}
              port={props.repair?.conflicts}
              onPractice={openLesson}
            >
              {zone.kind === 'shell' && currentUser !== null && props.repair !== undefined ? (
                <AnsweredRequests
                  runtime={props.repair}
                  userId={currentUser.id}
                  opener={answerOpener}
                  tapped={answerTap}
                  onTapped={() => setAnswerTap(null)}
                />
              ) : null}
              {/* "Unduh Excel" on every list, for whoever may download (the owners). */}
              <DownloadProvider
                save={
                  props.repair === undefined
                    ? null
                    : downloadsFor(props.repair.saveFile, (id) => props.repair!.hasPermission(id))
                }
              >
                <RecordHistoryProvider open={readsHistory ? setHistory : null}>
                  <RecordOpenerProvider
                    value={route === 'team' || route === 'ownPay' ? recordsFromPay : records}
                  >
                    {renderZone(zone, {
                      enrollment: (revoked) =>
                        browser !== null && browser.request !== null ? (
                          <RequestWaitingScreen
                            request={browser.request}
                            onCheck={browser.checkRequest}
                            onCancel={browser.cancelRequest}
                          />
                        ) : (
                          <EnrollmentScreen
                            state={{ ...enrollment, revoked }}
                            onChange={(patch) =>
                              setEnrollment((previous) => ({ ...previous, ...patch }))
                            }
                            onLogin={runLogin}
                            onEnroll={runEnroll}
                            // §8.5 step 3: the owner taps Continue on the success step. `finish` fires the deferred
                            // `onEnrolled` (zone flip + loop/push start); resetting the wizard state is just hygiene for
                            // a future re-enroll, since the zone has already handed off to the switcher (task 201).
                            onFinish={() => {
                              props.enrollment.finish();
                              setEnrollment(freshEnrollment());
                              // Same re-derivation hazard as the back path: the zone hands off to the switcher, and a
                              // still-set `reenrolling` would immediately pull it back into the wizard (task 168).
                              setReenrolling(false);
                            }}
                            // No arrow where nothing is behind it: a phone that must be registered starts
                            // here, and a registered one goes on with Continue.
                            onBack={
                              enrollment.busy ||
                              enrollment.step === 'done' ||
                              (enrollment.step === 'credentials' &&
                                !(zone.kind === 'enrollment' && zone.voluntary))
                                ? undefined
                                : goBack
                            }
                            discardPrompt={discardPrompt}
                            onConfirmDiscard={() => {
                              setDiscardPrompt(false);
                              setEnrollment((previous) => ({
                                ...freshEnrollment(revoked),
                                phone: previous.phone,
                              }));
                            }}
                            onCancelDiscard={() => setDiscardPrompt(false)}
                          />
                        ),
                      switcher: (switcherZone) => (
                        <SwitcherScreen
                          state={switcherState(props.users, props.usersError)}
                          mode={switcherZone.mode}
                          lockReason={props.lockReason}
                          removedName={props.removedName}
                          workDropped={props.lockDropped}
                          // §8.2: the LOCK has no back. `backTarget` is the single source of that rule.
                          // Before anyone signs in there is no page to go back to either.
                          onBack={
                            backTarget(switcherZone) === null || sessionUserId === null
                              ? null
                              : goBack
                          }
                          onSelect={(user) => setPinFor(tapTarget(user).userId)}
                          // §8.2's empty-roster recovery, LIVE since task 168 / D27 (which amends D23 §3). D23 §3
                          // removed this control because nothing could service it: reaching Device Enrolment from
                          // an `active` device needed a new input on `resolveZone`, and completing it left the old
                          // registration `active` server-side. Both are now built — `reenrolling` feeds the gate
                          // (device status, lock and pending PIN all still beat it), and the enrol request carries
                          // `replacesDeviceId` so the server revokes the outgoing device in the same transaction.
                          //
                          // Still not a stub: the handler is REAL, and `EmptyState` renders the CTA only because
                          // one exists. §5's "a control that cannot work must not render" is satisfied by the
                          // control now working, not by hiding it.
                          onReenroll={() => setReenrolling(true)}
                          //
                          // §5's Error retry — the real producer (`AppSessionController.refresh`), reached through
                          // Root. This is the read that FAILED; running it again is the only thing that can clear
                          // the state, and until now it was `noop`, so the retry button on a directory failure
                          // left the user with a permanently broken switcher and no way back.
                          onRetry={props.onRetryUsers}
                          // A DIFFERENT function from `onRetry`, which is the point (see SwitcherScreen's prop
                          // doc). Back from the unauthorized state is the shell's ONE back — the same `goBack`
                          // hardware back and the header run, so §8.2's "the lock has no back" holds here too:
                          // `backTarget` returns null for the lock and `goBack` consumes the press rather than
                          // walking into the previous user's session.
                          onUnauthorizedBack={goBack}
                          syncChip={chip}
                          pendingCount={props.sync.pendingOperationCount}
                          currentUserId={switcherZone.mode === 'lock' ? null : sessionUserId}
                          lockedUserIds={lockedUserIds(props.users, props.pinRow, props.now)}
                        />
                      ),
                      pin: (pinZone) => {
                        const again = (checked: boolean): void =>
                          setWrongPins((prior) => ({
                            userId: pinZone.userId,
                            count: prior.userId === pinZone.userId ? prior.count + 1 : 1,
                            checked,
                          }));
                        const signIn = (pin: string): void => {
                          // Clear the pending PIN target only on a CONFIRMED unlock. On a wrong PIN the pad
                          // stays exactly where it is (its own `state` renders the failure), which is why this
                          // waits for the result rather than clearing optimistically — an optimistic clear
                          // would drop a failed attempt straight into the shell.
                          const submitted = props.onSubmitPin(pinZone.userId, pin);
                          if (submitted !== undefined) {
                            void submitted.then(
                              (opened) => {
                                if (!opened) again(true);
                                if (opened) {
                                  // Absen masuk is asked of whoever opens the app with their PIN.
                                  noteSignIn(pinZone.userId);
                                  // The switch completed (§6.3's ops are appended inside `onSubmitPin`). Retire both
                                  // the pending target AND the switch intent, so the gate lands on the incoming
                                  // user's shell rather than re-rendering the roster over their session (task 143).
                                  setPinFor(null);
                                  setSwitching(false);
                                  setReenrolling(false);
                                }
                              },
                              () => again(false),
                            );
                          }
                        };
                        const user = userOf(props.users, pinZone.userId);
                        const tap = user === undefined ? null : tapTarget(user);
                        // §6.6: the enrolling owner with no PIN yet makes one, then is signed in with it. Anyone
                        // else with no PIN is told to ask an owner (PinScreen's `needsFirstPin` state).
                        if (
                          tap?.kind === 'firstPinSetup' &&
                          user !== undefined &&
                          props.onSetFirstPin !== undefined
                        ) {
                          return (
                            <PinSetupScreen
                              userId={pinZone.userId}
                              userName={user.name}
                              roleKeys={user.roleKeys}
                              onSetFirstPin={props.onSetFirstPin}
                              onSignIn={signIn}
                              onBack={() => setPinFor(null)}
                              syncChip={chip}
                              pendingCount={props.sync.pendingOperationCount}
                            />
                          );
                        }
                        const wrong = wrongPins.userId === pinZone.userId ? wrongPins.count : 0;
                        return (
                          <PinScreen
                            key={`${pinZone.userId}:${wrong}`}
                            userId={pinZone.userId}
                            userName={nameOf(props.users, pinZone.userId)}
                            roleKeys={user?.roleKeys}
                            needsFirstPin={tap?.kind === 'askOwnerForPin'}
                            row={props.pinRow(pinZone.userId)}
                            now={props.now}
                            lastAttempt={wrong > 0 && wrongPins.checked ? 'wrong' : 'none'}
                            notChecked={wrong > 0 && !wrongPins.checked}
                            onSubmit={signIn}
                            onSwitchUser={() => setPinFor(null)}
                            onReplaceForgotten={
                              props.onReplaceForgottenPin === undefined
                                ? undefined
                                : (password, newPin) =>
                                    props.onReplaceForgottenPin!(pinZone.userId, password, newPin)
                            }
                            syncChip={chip}
                            pendingCount={props.sync.pendingOperationCount}
                          />
                        );
                      },
                      shell: (shellZone) => {
                        // Switching user, or re-enrolling (which ends the session), unmounts the home surface
                        // kept under Sync Status, so go back to it first and let its discard question run where
                        // the person can see it.
                        const leaveSyncStatusThen = homeUnder
                          ? leaveUncovered
                          : (proceed: () => void): void => proceed();
                        const syncStatus =
                          shellZone.route === 'syncStatus' ? (
                            <SyncStatusScreen
                              input={props.sync}
                              currentUser={currentUser}
                              onBack={() => setRoute(syncReturn)}
                              onSyncNow={props.onSyncNow}
                              // 05 §2.3 / 06 §8: "rejections must be surfaced, never silent". The row already
                              // carries the code's explanation; the tap discloses the server's own words under
                              // `sync.rejected.technicalDetails` (a catalog key that shipped with no consumer).
                              // Tapping the open row closes it — see `rejectedDetailFor`.
                              onOpenRejected={(row) =>
                                setRejectedDetailFor((current) =>
                                  current === row.opId ? null : row.opId,
                                )
                              }
                              expandedRejectedOpId={rejectedDetailFor}
                              // 06 §5.2 (e). The row-level chip is per item and the producer is loop-level
                              // (`requestManual` coalesces into one immediate drain pass), which is the honest
                              // shape: the drain is single-flight and processes oldest-evidence-first (§5.1), so
                              // there is no per-item retry to call and pretending otherwise would be a control
                              // that looks more precise than the engine underneath it.
                              onRetryMedia={props.onRetryMedia}
                              onMarkRejectedHandled={props.onMarkRejectedHandled}
                              refillOf={refillWith(leaveSyncStatusThen)}
                              onOpenTicket={
                                visiting || !homeTabs.includes('repair')
                                  ? undefined
                                  : (ticketId) =>
                                      leaveSyncStatusThen(() => {
                                        setRejectedDetailFor(null);
                                        askNonce.current += 1;
                                        setRoute('home');
                                        setRepairOpen({
                                          nonce: askNonce.current,
                                          target: { kind: 'ticket', ticketId },
                                        });
                                        selectTab('repair');
                                      })
                              }
                              onCheckForUpdate={props.onCheckForUpdate}
                              onOpenSwitcher={() =>
                                browser === null
                                  ? leaveSyncStatusThen(() => setSwitching(true))
                                  : setAccountMenu(true)
                              }
                              onReenroll={() => leaveSyncStatusThen(() => setReenrolling(true))}
                            />
                          ) : null;
                        // The chip on a settings page or the parts list: tapping it leaves through the page's guard.
                        const routeSyncChip =
                          props.practice !== undefined ? null : (
                            <SyncChip
                              state={chip}
                              pendingCount={props.sync.pendingOperationCount}
                              accessibilityLabels={syncChipAccessibilityLabels({
                                pendingCount: props.sync.pendingOperationCount,
                              })}
                              onPress={() => leaveHome(() => setRoute('syncStatus'))}
                            />
                          );
                        // Absen, or Sync Status: each may cover the home surface.
                        const cover =
                          shellZone.route === 'clock' && payRuntime !== null ? (
                            <PayRuntimeProvider runtime={payRuntime}>
                              <ClockRoute
                                chrome={{ syncChip: routeSyncChip, avatar: null }}
                                now={props.clock ?? systemClock.now}
                                onClose={backToHome}
                                onRegisterSurfaceNav={registerSurfaceNav}
                              />
                            </PayRuntimeProvider>
                          ) : (
                            syncStatus
                          );
                        if (cover !== null && !homeUnder) return cover;
                        if (shellZone.route === 'settings' && currentUser !== null) {
                          return (
                            <SettingsScreen
                              section={settingsSection}
                              onSection={setSettingsSection}
                              locale={props.locale}
                              onSelectLocale={props.onSelectLocale}
                              chatTone={props.chatTone}
                              onOpenNotificationSettings={(category: MutablePushCategory | null) =>
                                category === null
                                  ? openAppNotificationSettings()
                                  : openNotificationSettings(
                                      phoneChannelId(
                                        category,
                                        props.chatTone?.tone ?? DEFAULT_TONE,
                                      ),
                                    )
                              }
                              // Data that needs an owner's decision is for whoever can decide it, and
                              // requests are for whoever asks or decides them; the evening summary is told to owners who
                              // ask Tanya AI.
                              notificationCategories={MUTABLE_PUSH_CATEGORIES.filter((category) =>
                                category === 'conflict'
                                  ? props.canDecideConflicts === true
                                  : category === 'approval'
                                    ? props.repair?.approvals.hasPermission(
                                        APPROVAL_PERMISSION.use,
                                      ) === true
                                    : category === 'ahead'
                                      ? // Told to whoever keeps the books.
                                        showsAhead
                                      : category === 'reorder'
                                        ? // Told to whoever buys for the store.
                                          props.repair?.purchasing !== undefined &&
                                          buysParts(props.repair.purchasing)
                                        : category === 'messages'
                                          ? // Told to whoever sets the store's WhatsApp limit.
                                            repairSettings.messages
                                          : category === 'work'
                                            ? // Told to whoever repairs, takes phones in, or sends or counts in goods.
                                              // And to whoever clocks in, for a clock out they forgot.
                                              showsRepair ||
                                              shows(placesShown, 'items') ||
                                              payRuntime !== null
                                            : category === 'part' || category === 'price'
                                              ? // Told to whoever works on servisan: a part came in, or a
                                                // customer answered a price change.
                                                props.repair !== undefined &&
                                                repairAbilities(props.repair.hasPermission).work
                                              : category === 'booking'
                                                ? // Told to whoever takes phones in, who answers it in Janji servis.
                                                  props.repair !== undefined &&
                                                  repairAbilities(props.repair.hasPermission).intake
                                                : category === 'order'
                                                  ? // Told to whoever sells, who takes the order up in Pesanan.
                                                    salesRuntime !== null &&
                                                    salesRuntime.hasPermission(
                                                      SALES_PERMISSION.sell,
                                                    )
                                                  : category !== 'summary' ||
                                                    (props.assistant !== undefined &&
                                                      props.repair !== undefined &&
                                                      landsOnBeranda(props.repair)),
                              )}
                              device={props.deviceInfo}
                              currentUser={currentUser}
                              onBack={() => backTo('home')}
                              // A browser is one person's: their menu, not the people list.
                              onOpenSwitcher={() =>
                                browser === null ? setSwitching(true) : setAccountMenu(true)
                              }
                              onOpenChangePin={() => setRoute('changePin')}
                              onOpenApprovalPin={props.onOpenApprovalPin}
                              onOpenChangePassword={
                                props.onChangePassword === undefined
                                  ? undefined
                                  : () => setRoute('changePassword')
                              }
                              onRenameDevice={
                                props.onRenameDevice === undefined
                                  ? undefined
                                  : () => setRoute('renameDevice')
                              }
                              onOpenSetup={() => {
                                setSetupReturn('settings');
                                setRoute('deviceSetup');
                              }}
                              onOpenStores={
                                props.staff?.tenantAdmin === true
                                  ? () => setRoute('stores')
                                  : undefined
                              }
                              onOpenIdleLock={
                                props.staff?.tenantAdmin === true
                                  ? () => setRoute('idleLock')
                                  : undefined
                              }
                              onOpenStoreHours={
                                repairSettings.storeHours ? () => setRoute('storeHours') : undefined
                              }
                              onOpenDevices={
                                props.devices === undefined
                                  ? undefined
                                  : () => {
                                      setDevicesBack('settings');
                                      setRoute('devices');
                                    }
                              }
                              // Each row for whoever may change it here: the store's settings for owners, the
                              // phone's paper for anyone who prints.
                              modules={[
                                {
                                  section: tpay('pay.place.title'),
                                  icon: 'money',
                                  testID: 'settings-section-pay',
                                  // One's own pay is one's own, not the business's setup.
                                  part: 'you',
                                  rows: showsOwnPay
                                    ? [
                                        {
                                          icon: 'money' as const,
                                          title: tpay('pay.own.title'),
                                          summary: tpay('pay.own.summary'),
                                          onOpen: () => setRoute('ownPay'),
                                          testID: 'settings-own-pay',
                                        },
                                      ]
                                    : [],
                                },
                                {
                                  section: tn('repair.board.title'),
                                  icon: 'repair',
                                  testID: 'settings-section-repair',
                                  rows: [
                                    ...(repairSettings.intakeOptions
                                      ? [
                                          {
                                            icon: 'list' as const,
                                            title: tn('repair.options.title'),
                                            summary: tn('repair.options.summary'),
                                            onOpen: () => setRoute('intakeOptions'),
                                            testID: 'settings-intake-options',
                                          },
                                        ]
                                      : []),
                                    ...(repairSettings.cancelFees
                                      ? [
                                          {
                                            icon: 'money' as const,
                                            title: tn('repair.fees.title'),
                                            summary: tn('repair.fees.summary'),
                                            onOpen: () => setRoute('cancelFees'),
                                            testID: 'settings-cancel-fees',
                                          },
                                        ]
                                      : []),
                                    ...(repairSettings.uncollected
                                      ? [
                                          {
                                            icon: 'clock' as const,
                                            title: tn('repair.uncollected.title'),
                                            summary: tn('repair.uncollected.summary'),
                                            onOpen: () => setRoute('uncollectedDays'),
                                            testID: 'settings-uncollected-days',
                                          },
                                        ]
                                      : []),
                                    ...(repairSettings.whatsAppNumber
                                      ? [
                                          {
                                            icon: 'phone' as const,
                                            title: tn('repair.number.title'),
                                            summary: tn('repair.number.summary'),
                                            onOpen: () => setRoute('whatsAppNumber'),
                                            testID: 'settings-whatsapp-number',
                                          },
                                        ]
                                      : []),
                                    ...(repairSettings.messages
                                      ? [
                                          {
                                            icon: 'chat' as const,
                                            title: tn('repair.messages.title'),
                                            summary: tn('repair.messages.summary'),
                                            onOpen: () => setRoute('automaticMessages'),
                                            testID: 'settings-automatic-messages',
                                          },
                                        ]
                                      : []),
                                    ...(repairSettings.skills
                                      ? [
                                          {
                                            icon: 'staff' as const,
                                            title: tn('repair.skills.title'),
                                            summary: tn('repair.skills.summary'),
                                            onOpen: () => setRoute('technicianSkills'),
                                            testID: 'settings-technician-skills',
                                          },
                                        ]
                                      : []),
                                    ...(repairSettings.printSettings
                                      ? [
                                          {
                                            icon: 'print' as const,
                                            title: tn('repair.printSettings.title'),
                                            summary: tn('repair.printSettings.summary'),
                                            onOpen: () => setRoute('printSettings'),
                                            testID: 'settings-print-settings',
                                          },
                                        ]
                                      : []),
                                    ...(props.staff?.tenantAdmin === true &&
                                    props.repair !== undefined
                                      ? [
                                          {
                                            icon: 'bill' as const,
                                            title: tn('repair.missed.title'),
                                            summary: tn('repair.missed.summary'),
                                            onOpen: () => setRoute('missedRepairs'),
                                            testID: 'settings-missed-repairs',
                                          },
                                        ]
                                      : []),
                                  ],
                                },
                                {
                                  section: t('core.settings.printing'),
                                  icon: 'print',
                                  testID: 'settings-section-printing',
                                  // This phone's paper and printer, for anyone who prints here.
                                  part: 'device',
                                  rows: [
                                    ...(props.repair?.printing !== undefined
                                      ? [
                                          {
                                            icon: 'paper' as const,
                                            title: tn('repair.paper.title'),
                                            summary: tn('repair.paper.phoneSummary'),
                                            onOpen: () => setRoute('printPaper'),
                                            testID: 'settings-print-paper',
                                          },
                                        ]
                                      : []),
                                    // The phone's Bluetooth receipt printer, where the build has one.
                                    ...(props.repair?.printing?.receipt?.printers !== undefined
                                      ? [
                                          {
                                            icon: 'print' as const,
                                            title: tsales('sales.receipt.printer'),
                                            summary: tsales('sales.receipt.printerSummary'),
                                            onOpen: () => setRoute('receiptPrinter'),
                                            testID: 'settings-receipt-printer',
                                          },
                                        ]
                                      : []),
                                  ],
                                },
                                {
                                  section: tm('money.kas.title'),
                                  icon: 'money',
                                  testID: 'settings-section-money',
                                  rows: [
                                    ...(canManageAccounts
                                      ? [
                                          {
                                            icon: 'paymentMethods' as const,
                                            title: tm('money.methods.title'),
                                            summary: tm('money.methods.summary'),
                                            onOpen: () => setRoute('paymentMethods'),
                                            testID: 'settings-payment-methods',
                                          },
                                        ]
                                      : []),
                                    ...(canManageCategories
                                      ? [
                                          {
                                            icon: 'list' as const,
                                            title: tm('money.categories.title'),
                                            summary: tm('money.categories.summary'),
                                            onOpen: () => setRoute('moneyCategories'),
                                            testID: 'settings-money-categories',
                                          },
                                        ]
                                      : []),
                                    ...(canManageAccounts
                                      ? [
                                          {
                                            icon: 'calendar' as const,
                                            title: tm('money.recurring.title'),
                                            summary: tm('money.recurring.summary'),
                                            onOpen: () => setRoute('moneyRecurring'),
                                            testID: 'settings-money-recurring',
                                          },
                                        ]
                                      : []),
                                  ],
                                },
                                {
                                  section: tsales('sales.settings.section'),
                                  icon: 'sell',
                                  testID: 'settings-section-sales',
                                  rows: [
                                    ...(canManagePriceCategories
                                      ? [
                                          {
                                            icon: 'list' as const,
                                            title: tsales('sales.categories.title'),
                                            summary: tsales('sales.categories.summary'),
                                            onOpen: () => setRoute('priceCategories'),
                                            testID: 'settings-price-categories',
                                          },
                                        ]
                                      : []),
                                    ...(canManageWarranties
                                      ? [
                                          {
                                            icon: 'list' as const,
                                            title: tsales('sales.warranty.title'),
                                            summary: tsales('sales.warranty.summary'),
                                            onOpen: () => setRoute('warranties'),
                                            testID: 'settings-warranties',
                                          },
                                        ]
                                      : []),
                                    ...(canManagePakets && props.repair?.inventory !== undefined
                                      ? [
                                          {
                                            icon: 'paket' as const,
                                            title: tsales('sales.pakets.title'),
                                            summary: tsales('sales.pakets.summary'),
                                            onOpen: () => setRoute('pakets'),
                                            testID: 'settings-pakets',
                                          },
                                        ]
                                      : []),
                                    ...(canManageCashRounding
                                      ? [
                                          {
                                            icon: 'list' as const,
                                            title: tsales('sales.rounding.title'),
                                            summary: tsales('sales.rounding.summary'),
                                            onOpen: () => setRoute('cashRounding'),
                                            testID: 'settings-cash-rounding',
                                          },
                                        ]
                                      : []),
                                  ],
                                },
                                {
                                  section: t('core.settings.other'),
                                  icon: 'settings',
                                  testID: 'settings-section-other',
                                  rows: [
                                    ...(props.repair !== undefined &&
                                    managesSearchWords(props.repair.searchWords)
                                      ? [
                                          {
                                            icon: 'search' as const,
                                            title: t('platform.searchWords.title'),
                                            summary: t('platform.searchWords.summary'),
                                            onOpen: () => setRoute('searchWords'),
                                            testID: 'settings-search-words',
                                          },
                                        ]
                                      : []),
                                    ...(props.aiLimits === undefined
                                      ? []
                                      : [
                                          {
                                            icon: 'money' as const,
                                            title: t('auth.aiLimits.title'),
                                            summary: t('auth.aiLimits.settingsSummary'),
                                            onOpen: () => setRoute('aiLimits'),
                                            testID: 'settings-ai-limits',
                                          },
                                        ]),
                                  ],
                                },
                              ]}
                              syncChip={chip}
                              pendingCount={props.sync.pendingOperationCount}
                              onOpenSync={openSyncStatus}
                            />
                          );
                        }
                        if (
                          (shellZone.route === 'intakeOptions' ||
                            shellZone.route === 'cancelFees' ||
                            shellZone.route === 'uncollectedDays' ||
                            shellZone.route === 'storeHours' ||
                            shellZone.route === 'automaticMessages' ||
                            shellZone.route === 'whatsAppNumber' ||
                            shellZone.route === 'technicianSkills' ||
                            shellZone.route === 'printSettings' ||
                            shellZone.route === 'printPaper' ||
                            shellZone.route === 'receiptPrinter' ||
                            shellZone.route === 'searchWords' ||
                            shellZone.route === 'openingKit') &&
                          props.repair !== undefined
                        ) {
                          return (
                            <RepairSettingsRoute
                              page={shellZone.route}
                              runtime={props.repair}
                              syncChip={routeSyncChip}
                              // "Mulai pakai Bolusi" opens from Kas, so it closes back there.
                              onClose={
                                shellZone.route === 'openingKit'
                                  ? () => setRoute('home')
                                  : backToSettings
                              }
                              onRegisterSurfaceNav={registerSurfaceNav}
                            />
                          );
                        }
                        if (shellZone.route === 'team' && currentUser !== null) {
                          return (
                            <TeamHome
                              sections={teamSections}
                              opensOn={teamOpen?.section}
                              payOf={teamOpen?.payOf}
                              onPayPerson={onPayPerson}
                              pay={payRuntime}
                              now={props.clock ?? systemClock.now}
                              syncChip={routeSyncChip}
                              onBack={() => backTo('home')}
                              onOpenSyncStatus={() => leaveHome(() => setRoute('syncStatus'))}
                              onRegisterSurfaceNav={registerSurfaceNav}
                              audit={props.staff?.auditLog}
                              staff={{
                                onOpenStaff:
                                  props.staff === undefined ? undefined : () => setRoute('staff'),
                                // Only for whoever may unlock or reset a colleague's PIN.
                                onOpenStaffPins:
                                  props.canUnlock || props.canReset
                                    ? () => setRoute('staffPins')
                                    : undefined,
                                // The role editor is the main owner's alone.
                                onOpenRoles:
                                  props.staff?.tenantAdmin === true
                                    ? () => setRoute('roles')
                                    : undefined,
                                onOpenLimits:
                                  props.staff?.canSetLimits === true
                                    ? () => setRoute('limits')
                                    : undefined,
                                lockedStaffCount: [
                                  ...lockedUserIds(props.users, props.pinRow, props.now),
                                ].filter((id) => id !== currentUser.id).length,
                              }}
                            />
                          );
                        }
                        if (shellZone.route === 'ownPay' && payRuntime !== null) {
                          return (
                            <PayRuntimeProvider runtime={payRuntime}>
                              <OwnPay
                                chrome={{ syncChip: routeSyncChip, avatar: null }}
                                now={props.clock ?? systemClock.now}
                                onBack={backToSettings}
                              />
                            </PayRuntimeProvider>
                          );
                        }
                        if (
                          (shellZone.route === 'paymentMethods' ||
                            shellZone.route === 'moneyCategories' ||
                            shellZone.route === 'moneyRecurring' ||
                            shellZone.route === 'moneyBooks') &&
                          moneyRuntime !== null
                        ) {
                          return (
                            <PaymentMethodsRoute
                              page={shellZone.route}
                              tax={taxOpen}
                              runtime={moneyRuntime}
                              now={props.clock ?? systemClock.now}
                              syncChip={routeSyncChip}
                              // Peralatan dan pinjaman opens from Kas, and a PPh payment from Pajak: each
                              // closes back there.
                              onClose={
                                shellZone.route === 'moneyBooks' ? closeBooks : backToSettings
                              }
                              onRegisterSurfaceNav={registerSurfaceNav}
                            />
                          );
                        }
                        if (
                          shellZone.route === 'pakets' &&
                          salesRuntime !== null &&
                          props.repair?.inventory !== undefined
                        ) {
                          return (
                            <PaketsRoute
                              runtime={salesRuntime}
                              inventory={props.repair.inventory}
                              syncChip={routeSyncChip}
                              onClose={backToSettings}
                              onRegisterSurfaceNav={registerSurfaceNav}
                            />
                          );
                        }
                        if (shellZone.route === 'cashRounding' && salesRuntime !== null) {
                          return (
                            <CashRoundingRoute
                              runtime={salesRuntime}
                              syncChip={routeSyncChip}
                              onClose={backToSettings}
                              onRegisterSurfaceNav={registerSurfaceNav}
                            />
                          );
                        }
                        if (shellZone.route === 'warranties' && salesRuntime !== null) {
                          return (
                            <WarrantiesRoute
                              runtime={salesRuntime}
                              syncChip={routeSyncChip}
                              onClose={backToSettings}
                              onRegisterSurfaceNav={registerSurfaceNav}
                            />
                          );
                        }
                        if (shellZone.route === 'priceCategories' && salesRuntime !== null) {
                          return (
                            <PriceCategoriesRoute
                              runtime={salesRuntime}
                              syncChip={routeSyncChip}
                              onClose={backToSettings}
                              onRegisterSurfaceNav={registerSurfaceNav}
                            />
                          );
                        }
                        if (shellZone.route === 'deviceSetup') {
                          return (
                            <DeviceSetupRoute
                              repair={props.repair}
                              syncChip={routeSyncChip}
                              camera={props.cameraPermission}
                              notifications={props.notificationPermission}
                              onOpenSystemSettings={() => void Linking.openSettings()}
                              onOpenSetting={setRoute}
                              onDone={() => {
                                setRoute(setupReturn);
                                setSetupReturn('home');
                              }}
                              onRegisterSurfaceNav={registerSurfaceNav}
                            />
                          );
                        }
                        if (shellZone.route === 'assistant' && props.assistant !== undefined) {
                          // "Tanya AI": a question about the figures, answered on the server.
                          return (
                            <AssistantScreen
                              key={`open-${String(assistantOpen?.tap ?? 0)}`}
                              controls={props.assistant}
                              useVoiceRecorder={props.useVoiceRecorder}
                              photoParts={askPhotos}
                              summaryDay={assistantOpen?.summaryDay}
                              toldIn={assistantOpen?.toldIn}
                              offline={props.sync.isOffline}
                              records={answerRecords}
                              left={leftAssistant}
                              screenOpener={
                                props.repair === undefined
                                  ? undefined
                                  : screenOpener(
                                      {
                                        hasPermission: props.repair.hasPermission,
                                        storeKind,
                                        visiting,
                                      },
                                      openScreen,
                                    )
                              }
                              onClose={() => setRoute('home')}
                              draftCards={draftCards}
                            />
                          );
                        }
                        if (shellZone.route === 'aiLimits' && props.aiLimits !== undefined) {
                          // The owner's "Batas biaya AI": this month's AI cost and its limits, online.
                          return (
                            <AiLimitsScreen
                              controls={props.aiLimits}
                              onClose={backToSettings}
                              onRegisterSurfaceNav={registerSurfaceNav}
                            />
                          );
                        }
                        if (shellZone.route === 'devices' && props.devices !== undefined) {
                          // The owner's "Perangkat": the store's devices, and blocking a lost one, online.
                          return (
                            <DevicesScreen
                              load={props.devices.load}
                              onBlock={props.devices.block}
                              onDecide={props.devices.decide}
                              onMove={props.devices.move}
                              onClose={() => backTo(devicesBack)}
                              onRegisterSurfaceNav={registerSurfaceNav}
                            />
                          );
                        }
                        if (
                          shellZone.route === 'renameDevice' &&
                          props.onRenameDevice !== undefined
                        ) {
                          return (
                            <RenameDeviceScreen
                              current={props.deviceInfo.deviceName}
                              onRename={props.onRenameDevice}
                              onClose={backToSettings}
                            />
                          );
                        }
                        if (
                          shellZone.route === 'changePassword' &&
                          props.onChangePassword !== undefined
                        ) {
                          return (
                            <ChangePasswordScreen
                              onChange={props.onChangePassword}
                              onClose={backToSettings}
                            />
                          );
                        }
                        if (shellZone.route === 'changePin') {
                          // Reached from Settings (task 186a). `onChangePin` runs the real `auth.changePin` flow
                          // through the session controller and REJECTS with its DomainError; the screen maps it.
                          // Back / done returns to Settings — the surface it was opened from (see `backTarget`).
                          return (
                            <ChangePinScreen
                              person={currentUser ?? undefined}
                              onChangePin={props.onChangePin}
                              onClose={backToSettings}
                            />
                          );
                        }
                        if (shellZone.route === 'staffPins') {
                          // The owner's "PIN karyawan": unlock a locked PIN or have a colleague make a new one, each
                          // offered only with its permission (core enforces both, plus the §6.6 privileged-target
                          // rule). The list is loaded on entry (the effect above); back returns to Settings.
                          return (
                            <StaffPinScreen
                              canUnlock={props.canUnlock}
                              canReset={props.canReset}
                              loading={pinTargets.loading}
                              error={pinTargets.error}
                              users={pinTargets.users}
                              actorUserId={sessionUserId ?? ''}
                              onClearLockout={clearLockout}
                              onResetPin={resetPin}
                              onReload={loadPinTargets}
                              startWith={staffPinFor}
                              onClose={() => {
                                if (staffPinFor === null) backToTeam();
                                else setRoute('staff');
                                setStaffPinFor(null);
                              }}
                              onRegisterSurfaceNav={registerSurfaceNav}
                            />
                          );
                        }
                        if (
                          shellZone.route === 'staff' &&
                          props.staff !== undefined &&
                          currentUser !== null
                        ) {
                          // The owner's "Karyawan": add, change and deactivate staff, online. A new person's first
                          // PIN is made in "PIN karyawan", opened at their hand-over and returning here.
                          const staff = props.staff;
                          return (
                            <StaffScreen
                              actor={{ userId: currentUser.id, tenantAdmin: staff.tenantAdmin }}
                              load={staff.load}
                              onCreate={staff.onCreate}
                              onUpdate={staff.onUpdate}
                              onSetActive={staff.onSetActive}
                              beforeLeaving={staff.beforeLeaving}
                              workplaces={staff.workplaces}
                              holds={
                                props.repair === undefined
                                  ? undefined
                                  : (member) => leaverHolds(props.repair!, member)
                              }
                              onMakePin={
                                props.canReset
                                  ? (userId) => {
                                      setStaffPinFor(userId);
                                      setRoute('staffPins');
                                    }
                                  : undefined
                              }
                              webLogin={props.canReset ? staff.webLogin : undefined}
                              practiceOf={practiceOf}
                              onClose={backToTeam}
                              onRegisterSurfaceNav={registerSurfaceNav}
                            />
                          );
                        }
                        if (
                          shellZone.route === 'limits' &&
                          props.staff !== undefined &&
                          currentUser !== null
                        ) {
                          // The store owner's "Batas wewenang": the store's cost limit and the limited roles'.
                          const staff = props.staff;
                          return (
                            <LimitsScreen
                              actor={{ userId: currentUser.id, tenantAdmin: staff.tenantAdmin }}
                              money={moneyRuntime}
                              load={staff.load}
                              onSave={staff.onSetLimits}
                              onClose={backToTeam}
                              onRegisterSurfaceNav={registerSurfaceNav}
                            />
                          );
                        }
                        if (shellZone.route === 'roles' && props.staff?.tenantAdmin === true) {
                          // The main owner's "Tugas karyawan": the store roles and their switches, online.
                          const staff = props.staff;
                          return (
                            <RolesScreen
                              load={staff.load}
                              onCreate={staff.onCreateRole}
                              onUpdate={staff.onUpdateRole}
                              onDelete={staff.onDeleteRole}
                              onClose={backToTeam}
                              onRegisterSurfaceNav={registerSurfaceNav}
                            />
                          );
                        }
                        if (shellZone.route === 'stores' && props.staff?.tenantAdmin === true) {
                          // The main owner's "Toko & Gudang": the business's stores, added and renamed online.
                          const staff = props.staff;
                          return (
                            <StoresScreen
                              load={staff.loadStores}
                              onAdd={staff.onAddStore}
                              onRename={staff.onRenameStore}
                              closing={staff.storeClosing}
                              onClose={backToSettings}
                              onRegisterSurfaceNav={registerSurfaceNav}
                            />
                          );
                        }
                        if (shellZone.route === 'idleLock' && props.staff?.tenantAdmin === true) {
                          return (
                            <IdleLockScreen
                              controls={props.staff.idleLock}
                              onClose={backToSettings}
                            />
                          );
                        }
                        if (
                          shellZone.route === 'missedRepairs' &&
                          props.staff?.tenantAdmin === true &&
                          props.repair !== undefined
                        ) {
                          return (
                            <RepairRuntimeProvider runtime={props.repair}>
                              <MissedRepairsScreen
                                chrome={{ syncChip: routeSyncChip, avatar: null }}
                                controls={props.staff.missedRepairs}
                                printer={documentPrinter}
                                onClose={backToSettings}
                              />
                            </RepairRuntimeProvider>
                          );
                        }
                        const homeSurface = (): React.JSX.Element => {
                          // `home` is the module surface (task 96): the notes screens, when a live `NotesRuntime` is
                          // available. The session IS wired now (task 119); `props.notes` is `undefined` only when there
                          // is no runtime at all — an unenrolled device, or the Node/test harness with no media pipeline
                          // (`CaptureHost`: "null on a device with no media pipeline (never enrolled)"). In that case it
                          // stays the empty shell rather than a placeholder string — a hardcoded "coming soon" is exactly
                          // the copy the label catalog exists to prevent (07-i18n).
                          if (props.notes === undefined && props.repair === undefined) {
                            return <View testID="shell-home" style={FILL} />;
                          }
                          // The header chrome every home surface shares (§8.1).
                          const homeSyncChip =
                            props.practice !== undefined ? null : (
                              <SyncChip
                                state={chip}
                                pendingCount={props.sync.pendingOperationCount}
                                progressPercent={setupPercent}
                                accessibilityLabels={syncChipAccessibilityLabels({
                                  relative:
                                    props.sync.state.lastSuccessfulSyncAt === null
                                      ? t('core.status.empty')
                                      : formatRelative(
                                          props.now - props.sync.state.lastSuccessfulSyncAt,
                                        ),
                                  pendingCount: props.sync.pendingOperationCount,
                                  firstSyncPercent: setupPercent,
                                })}
                                // No leave guard: Sync Status keeps the surface mounted, so nothing is lost.
                                onPress={openSyncStatus}
                              />
                            );
                          const homeAvatar =
                            currentUser === null ||
                            (props.practice !== undefined &&
                              !showsClock &&
                              teamSections.length === 0) ? (
                              <View testID="notes-no-avatar" />
                            ) : (
                              // THE HEADER CHROME (§8.1): the avatar, which opens the account menu: switch user
                              // (the User Switcher) and Settings. It is the ONLY producer of `route: 'settings'`.
                              //
                              // Settings holds the language toggle, the owner's intake lists, the PIN and
                              // notification rows and the device readout. On an Indonesian-first product the
                              // language rows are the ONLY way out of a wrong locale (07-i18n §1.2), so both menu
                              // rows carry an icon that reads by shape: a cog and a person swap.
                              //
                              // THE AVATAR → SWITCHER HOP §8.1 DESCRIBES (task 143) now goes through the menu.
                              // `setSwitching(true)` produces the switcher zone from a live session, and
                              // `backTarget` returns to `home` (this surface's route) when the switch is abandoned.
                              // Both rows go through `leaveHome` (task 145), so an open editor's discard gate runs
                              // before either leaves the surface.
                              <AvatarButton
                                userId={currentUser.id}
                                initials={currentUser.initials}
                                accessibilityLabel={t('core.account.menu')}
                                onPress={() => setAccountMenu(true)}
                              />
                            );
                          // Perlu dicek and Kas carry the store switch beside the avatar, for whoever has
                          // another store to open, and say so while one is.
                          const stores = props.stores;
                          const switchesStore = stores !== undefined && (otherStores || visiting);
                          const storeAvatar = switchesStore ? (
                            <>
                              <StoreSwitchButton onPress={() => setPickingStore(true)} />
                              {homeAvatar}
                            </>
                          ) : (
                            homeAvatar
                          );
                          const visitBanner =
                            stores === undefined || !visiting ? undefined : (
                              <VisitBanner visits={stores} />
                            );
                          // On a visit every place says whose it is and keeps the way back.
                          const placeAvatar = visiting ? storeAvatar : homeAvatar;
                          const storeSheet =
                            pickingStore && stores !== undefined ? (
                              <StoreSwitchSheet
                                visits={stores}
                                onClose={() => setPickingStore(false)}
                              />
                            ) : null;
                          // Repair is the slice-1 home; notes stays the home on a build without it.
                          if (props.repair !== undefined) {
                            const repairHome = (
                              <RepairHome
                                runtime={props.repair}
                                // The clock itself, not this render's reading: an intake can sit open for hours.
                                now={props.clock ?? systemClock.now}
                                onRegisterSurfaceNav={registerRepairNav}
                                // A visit starts no intake: a half-done one stays with the home store.
                                restoredDraft={visiting ? null : restoredRepairDraft}
                                waitingIntake={visiting ? null : deviceIntake}
                                intakeStartedBy={visiting ? null : intakeStartedBy}
                                onDraftChange={visiting ? undefined : publishRepairDraft}
                                onOpenSyncStatus={openSyncStatus}
                                syncChip={homeSyncChip}
                                avatar={placeAvatar}
                                open={repairOpen}
                                onReturn={returnToOpener}
                                onOpenPart={homeTabs.includes('items') ? openPart : undefined}
                                onRecordCost={
                                  visiting ||
                                  !homeTabs.includes('kas') ||
                                  !recordsCosts(props.repair.money)
                                    ? undefined
                                    : recordRepairCost
                                }
                              />
                            );
                            if (homeTabs.length === 1 && showsRepair) return repairHome;
                            // Someone a Gudang offers no place to (no Barang, Kas or Perlu dicek here).
                            if (homeTabs.length === 0) {
                              return (
                                <NothingHere
                                  storeName={props.deviceInfo.storeName}
                                  syncChip={homeSyncChip}
                                  avatar={homeAvatar}
                                />
                              );
                            }
                            // Servisan stays mounted behind the other places, so a half-done intake survives a
                            // look at the drawer. Barang stays mounted once opened, so its filter and a
                            // half-written order survive too. Kas holds nothing worth keeping.
                            const tabsShow =
                              tab === 'start' || tab === 'attention' || tab === 'beranda'
                                ? true
                                : tab === 'repair'
                                  ? repairTabs
                                  : tab === 'kas'
                                    ? kasTabs
                                    : tab === 'sell'
                                      ? sellTabs
                                      : tab === 'chat'
                                        ? chatTabs
                                        : itemsTabs;
                            const tabs =
                              tabsShow && barTabs.length > 1 ? (
                                <TabBar
                                  tabs={barTabs.map((key) =>
                                    homeTabItem(key, showsDrawer, {
                                      unreadChats,
                                      ordersWaiting,
                                      requestsWaiting,
                                      bookingsWaiting,
                                      requestsAsked,
                                    }),
                                  )}
                                  selected={
                                    tab === 'attention' && attentionInBeranda ? 'beranda' : tab
                                  }
                                  onSelect={selectBarTab}
                                  variant={tabsAsRail ? 'rail' : 'bar'}
                                  testID="shell-tabs"
                                />
                              ) : null;
                            // Along the bottom, the tabs go into the showing screen's own shell (one dock with
                            // its action, under its sheets); only the place in front gets them.
                            const bottomTabs = (place: HomeTab): React.ReactNode =>
                              !tabsAsRail && tab === place ? tabs : null;
                            // Perlu dicek inside Beranda carries Beranda's name and sections.
                            const attentionPlace = attentionInBeranda
                              ? { title: t('auth.charts.title'), sections: berandaSections }
                              : undefined;
                            const staff = props.staff;
                            const storeSetup: StoreSetup = {
                              port: {
                                places: placesAt(storeKind),
                                staff:
                                  staff === undefined || currentUser === null
                                    ? undefined
                                    : {
                                        actor: {
                                          userId: currentUser.id,
                                          tenantAdmin: staff.tenantAdmin,
                                        },
                                        canSetLimits: staff.canSetLimits,
                                        load: staff.load,
                                      },
                              },
                              onOpen: openSetupStep,
                            };
                            return (
                              <View style={FILL}>
                                {searching ? (
                                  <View style={FILL}>
                                    <EverywhereSearch
                                      chrome={{ syncChip: homeSyncChip, avatar: homeAvatar }}
                                      sources={searchSources}
                                      onOpen={(hit) => {
                                        setSearching(false);
                                        openHit(hit);
                                      }}
                                      onBack={closeSearch}
                                      initialText={
                                        searched.current.userId === currentUser?.id
                                          ? searched.current.text
                                          : ''
                                      }
                                      onText={(text) => {
                                        searched.current = { userId: currentUser?.id ?? '', text };
                                      }}
                                    />
                                  </View>
                                ) : null}
                                <Shown when={!searching}>
                                  <ShellSearchProvider
                                    search={
                                      searchSources.length === 0 ? null : (
                                        <EverywhereButton onPress={() => setSearching(true)} />
                                      )
                                    }
                                  >
                                    <ShellBannerProvider banner={visitBanner}>
                                      <RailFrame
                                        // Another store's places are other records: nothing open carries over.
                                        key={shownStoreId ?? 'home'}
                                        rail={tabsAsRail ? tabs : null}
                                      >
                                        {tab === 'start' &&
                                        props.repair !== undefined &&
                                        moneyRuntime !== null &&
                                        currentUser !== null ? (
                                          <View style={FILL}>
                                            <ShellTabsProvider tabs={bottomTabs('start')}>
                                              <StartScreen
                                                runtime={props.repair}
                                                money={moneyRuntime}
                                                tasks={sectionsOf(placesShown, 'start')}
                                                name={currentUser.name}
                                                now={props.clock ?? systemClock.now}
                                                syncChip={homeSyncChip}
                                                avatar={placeAvatar}
                                                reminder={
                                                  showsClock ? (
                                                    <PayRuntimeProvider runtime={payRuntime}>
                                                      <ClockReminder
                                                        key={currentUser.id}
                                                        now={props.clock ?? systemClock.now}
                                                        onClock={() => setRoute('clock')}
                                                      />
                                                    </PayRuntimeProvider>
                                                  ) : undefined
                                                }
                                                intakeWaiting={
                                                  restoredRepairDraft?.kind === 'intake'
                                                }
                                                onJob={openStartJob}
                                                onOpenTicket={openStartTicket}
                                                onMine={() => openStartList('mine')}
                                                onPractice={openPractice}
                                              />
                                            </ShellTabsProvider>
                                          </View>
                                        ) : null}
                                        {tab === 'beranda' &&
                                        props.overview !== undefined &&
                                        berandaSection === 'ahead' ? (
                                          <View style={FILL}>
                                            <ShellTabsProvider tabs={bottomTabs('beranda')}>
                                              <AheadScreen
                                                controls={props.overview}
                                                live={{
                                                  changes: props.repair,
                                                  offline: props.sync.isOffline,
                                                }}
                                                syncChip={homeSyncChip}
                                                avatar={homeAvatar}
                                                sections={berandaSections}
                                                onOpen={(place) =>
                                                  openFromBeranda(place, null, null)
                                                }
                                              />
                                            </ShellTabsProvider>
                                          </View>
                                        ) : null}
                                        {tab === 'beranda' &&
                                        props.overview !== undefined &&
                                        berandaSection !== 'ahead' &&
                                        berandaSection !== 'summary' ? (
                                          <View style={FILL}>
                                            <ShellTabsProvider tabs={bottomTabs('beranda')}>
                                              {withMoney(
                                                <ReportsScreen
                                                  controls={props.overview}
                                                  syncChip={homeSyncChip}
                                                  avatar={homeAvatar}
                                                  sections={berandaSections}
                                                  report={berandaSection}
                                                  lead={reportLead}
                                                  saveFile={props.repair?.saveFile}
                                                  hasPermission={(id) =>
                                                    props.repair?.hasPermission(id) === true
                                                  }
                                                  onTaxPayment={
                                                    canKeepBooks && !visiting
                                                      ? openTaxPayment
                                                      : undefined
                                                  }
                                                />,
                                              )}
                                            </ShellTabsProvider>
                                          </View>
                                        ) : null}
                                        {tab === 'beranda' &&
                                        props.overview !== undefined &&
                                        berandaSection === 'summary' ? (
                                          <View style={FILL}>
                                            <ShellTabsProvider tabs={bottomTabs('beranda')}>
                                              <BerandaScreen
                                                sections={berandaSections}
                                                controls={props.overview}
                                                live={{
                                                  changes: props.repair,
                                                  offline: props.sync.isOffline,
                                                }}
                                                assistant={props.assistant}
                                                syncChip={homeSyncChip}
                                                avatar={homeAvatar}
                                                onAsk={() => leaveHome(() => setRoute('assistant'))}
                                                onOpen={openFromBeranda}
                                                visit={storeSwitch}
                                                onOpenProfit={
                                                  reports.includes('profit')
                                                    ? () => setBerandaSection('profit')
                                                    : undefined
                                                }
                                                onOpenAhead={
                                                  showsAhead
                                                    ? () =>
                                                        setPicked({
                                                          section: 'ahead',
                                                          fromSummary: true,
                                                        })
                                                    : undefined
                                                }
                                                missedRepairs={
                                                  props.staff?.tenantAdmin === true
                                                    ? {
                                                        controls: props.staff.missedRepairs,
                                                        onOpen: () =>
                                                          leaveHome(() => {
                                                            setJumped({
                                                              to: 'missedRepairs',
                                                              back: 'home',
                                                            });
                                                            setRoute('missedRepairs');
                                                          }),
                                                      }
                                                    : undefined
                                                }
                                                onOpenSummary={(day) =>
                                                  leaveHome(() => {
                                                    assistantTaps.current += 1;
                                                    setAssistantOpen({
                                                      summaryDay: day,
                                                      tap: assistantTaps.current,
                                                    });
                                                    setRoute('assistant');
                                                  })
                                                }
                                              />
                                            </ShellTabsProvider>
                                          </View>
                                        ) : null}
                                        {tab === 'attention' ? (
                                          <View style={FILL}>
                                            <ShellTabsProvider tabs={bottomTabs('attention')}>
                                              <AttentionHome
                                                runtime={props.repair}
                                                now={props.clock ?? systemClock.now}
                                                refused={props.sync.rejected.length}
                                                syncChip={homeSyncChip}
                                                avatar={storeAvatar}
                                                visiting={visiting}
                                                opensPay={(
                                                  teamSections as readonly string[]
                                                ).includes('pay')}
                                                banner={visitBanner}
                                                onOpen={openFromAttention}
                                                opensReports={showsBeranda}
                                                onOpenSyncStatus={openSyncStatus}
                                                openRequestId={
                                                  approvalHere ? approvalOpen.requestId : undefined
                                                }
                                                onOpenedRequest={() => setApprovalOpen(null)}
                                                heldWork={props.staff?.heldWork}
                                                browsers={
                                                  props.devices === undefined
                                                    ? undefined
                                                    : {
                                                        load: props.devices.load,
                                                        onOpen: () =>
                                                          leaveHome(() => {
                                                            setDevicesBack('home');
                                                            setRoute('devices');
                                                          }),
                                                      }
                                                }
                                                setup={storeSetup}
                                                place={attentionPlace}
                                              />
                                            </ShellTabsProvider>
                                          </View>
                                        ) : null}
                                        {shows(placesShown, 'sell') &&
                                        sellOpened &&
                                        props.repair !== undefined &&
                                        salesRuntime !== null &&
                                        itemsRuntime !== undefined &&
                                        moneyRuntime !== null ? (
                                          <Shown when={tab === 'sell'}>
                                            <ShellTabsProvider tabs={bottomTabs('sell')}>
                                              <SellHome
                                                sales={salesRuntime}
                                                inventory={itemsRuntime}
                                                money={moneyRuntime}
                                                now={props.clock ?? systemClock.now}
                                                repair={props.repair}
                                                onOpenTicket={openTicketFromSell}
                                                onNewServisan={newServisanFor}
                                                onOpenKas={openKasFor}
                                                openSale={saleOpen}
                                                openCustomer={customerOpen}
                                                onReturn={returnToOpener}
                                                openQuote={quoteOpen}
                                                openSection={sellOpen}
                                                ordersWaiting={ordersWaiting}
                                                syncChip={homeSyncChip}
                                                avatar={placeAvatar}
                                                onOpenSyncStatus={openSyncStatus}
                                                onRegisterSurfaceNav={registerSellNav}
                                                keeping={salesKeeping}
                                                receiptPrinter={saleReceipts}
                                                documentPrinter={documentPrinter}
                                                sections={sectionsOf(placesShown, 'sell')}
                                              />
                                            </ShellTabsProvider>
                                          </Shown>
                                        ) : null}
                                        {showsRepair ? (
                                          <Shown when={tab === 'repair'}>
                                            <ShellTabsProvider tabs={bottomTabs('repair')}>
                                              {repairHome}
                                            </ShellTabsProvider>
                                          </Shown>
                                        ) : null}
                                        {tab === 'kas' && moneyRuntime !== null ? (
                                          <View style={FILL}>
                                            <ShellTabsProvider tabs={bottomTabs('kas')}>
                                              <KasHome
                                                runtime={moneyRuntime}
                                                now={props.clock ?? systemClock.now}
                                                cartsLeft={cartsLeft(parseSalesDraft(deviceSales))}
                                                onOpenSell={() => openCounter()}
                                                syncChip={homeSyncChip}
                                                avatar={storeAvatar}
                                                visiting={visiting}
                                                banner={visitBanner}
                                                onRegisterSurfaceNav={registerKasNav}
                                                open={kasOpen}
                                                onReturn={returnToOpener}
                                                openDocument={records}
                                                documentPrinter={documentPrinter}
                                                onOpenBooks={
                                                  canKeepBooks && !visiting
                                                    ? () => setRoute('moneyBooks')
                                                    : undefined
                                                }
                                                beforeBolusi={
                                                  canOpeningKit && !visiting
                                                    ? {
                                                        label: tn('repair.opening.title'),
                                                        caption: tn('repair.opening.link'),
                                                        onPress: () => setRoute('openingKit'),
                                                      }
                                                    : undefined
                                                }
                                              />
                                            </ShellTabsProvider>
                                          </View>
                                        ) : null}
                                        {tab === 'chat' && props.chat !== undefined ? (
                                          <View style={FILL}>
                                            <ShellTabsProvider tabs={bottomTabs('chat')}>
                                              <ChatHome
                                                controller={props.chat}
                                                copyText={copyText}
                                                now={props.clock ?? systemClock.now}
                                                offline={props.sync.isOffline}
                                                syncChip={homeSyncChip}
                                                avatar={homeAvatar}
                                                onRegisterSurfaceNav={registerChatNav}
                                                open={chatOpen}
                                                onOpened={chatOpened}
                                                onReturn={returnToOpener}
                                                photos={chatPhotos}
                                                voices={chatVoices}
                                                videos={chatVideos}
                                                files={chatFiles}
                                                location={props.chatLocation}
                                                cards={chatCards}
                                                canAnnounce={
                                                  props.practice === undefined &&
                                                  props.repair.hasPermission(
                                                    PLATFORM_PERMISSION.chatAnnounce,
                                                  )
                                                }
                                                canOversee={
                                                  props.practice === undefined &&
                                                  props.repair.hasPermission(
                                                    PLATFORM_PERMISSION.chatReadAll,
                                                  )
                                                }
                                              />
                                            </ShellTabsProvider>
                                          </View>
                                        ) : null}
                                        {showsItems && itemsRuntime !== undefined && itemsOpened ? (
                                          <Shown when={tab === 'items'}>
                                            <ShellTabsProvider tabs={bottomTabs('items')}>
                                              <ItemsHome
                                                inventory={itemsRuntime}
                                                openRecord={records}
                                                purchasing={props.repair.purchasing}
                                                sales={salesRuntime}
                                                printer={documentPrinter}
                                                syncChip={homeSyncChip}
                                                avatar={placeAvatar}
                                                onOpenSyncStatus={openSyncStatus}
                                                onRegisterSurfaceNav={registerItemsNav}
                                                open={itemsOpen}
                                                requestsAsked={requestsAsked}
                                                onReturn={returnToOpener}
                                                sections={sectionsOf(placesShown, 'items')}
                                              />
                                            </ShellTabsProvider>
                                          </Shown>
                                        ) : null}
                                      </RailFrame>
                                    </ShellBannerProvider>
                                  </ShellSearchProvider>
                                </Shown>
                                {storeSheet}
                              </View>
                            );
                          }
                          if (props.notes === undefined)
                            return <View testID="shell-home" style={FILL} />;
                          return (
                            <NotesHome
                              runtime={props.notes}
                              now={props.now}
                              // The surface publishes its internal back/leave here (task 145) — see `leaveHome`/`goBack`.
                              onRegisterSurfaceNav={registerHomeNav}
                              // SEC-AUTH-08 retention (task 155): the draft this user had in flight when they last
                              // locked (owner-checked above, so it is theirs), and the write-back that keeps it
                              // current. On a clean editor `restoredNotesDraft` is null and nothing is restored.
                              restoredDraft={restoredNotesDraft}
                              onDraftChange={publishNotesDraft}
                              onOpenSyncStatus={openSyncStatus}
                              syncChip={homeSyncChip}
                              avatar={homeAvatar}
                            />
                          );
                        };
                        // Sync Status and Absen opened from home sit OVER the home surface instead of replacing it:
                        // the surface keeps its own state (the open servisan, its step, anything typed), so Back
                        // lands exactly where the person was. Same element shape on each route, so React keeps it
                        // mounted.
                        return (
                          <>
                            <Shown key="home" testID="shell-home-surface" when={cover === null}>
                              {moneyRuntime === null ? (
                                homeSurface()
                              ) : (
                                <MoneyRuntimeProvider runtime={moneyRuntime}>
                                  <OpenFirstProvider
                                    enabled={!visiting && props.practice === undefined}
                                    now={props.clock ?? systemClock.now}
                                    chrome={{ syncChip: null, avatar: null }}
                                  >
                                    {homeSurface()}
                                  </OpenFirstProvider>
                                </MoneyRuntimeProvider>
                              )}
                            </Shown>
                            {cover}
                          </>
                        );
                      },
                    })}
                    {history === null || props.staff === undefined || !readsHistory ? null : (
                      <View style={[StyleSheet.absoluteFill, shellStyle]}>
                        <OverlayBack
                          onBack={() => (historyFilterClose.current ?? (() => setHistory(null)))()}
                        />
                        <AuditLogScreen
                          chrome={{ syncChip: null, avatar: null }}
                          place={{ title: t('auth.audit.title'), onBack: () => setHistory(null) }}
                          read={props.staff.auditLog}
                          now={props.clock ?? systemClock.now}
                          record={history}
                          onFilterStep={onHistoryFilter}
                          testID="record-history"
                        />
                      </View>
                    )}
                  </RecordOpenerProvider>
                </RecordHistoryProvider>
              </DownloadProvider>
            </LearnHereProvider>
          </ToastHost>
        </ToastProvider>
      </OutOfSight>
      {/* Asked once a day of whoever signs in here without having clocked in; then, once, Latihan. */}
      {currentUser === null ||
      zone.kind !== 'shell' ||
      zone.route !== 'home' ||
      sharedIn !== null ||
      accountMenu ||
      ownPhoto ? null : showsClock && payRuntime !== null ? (
        <PayRuntimeProvider runtime={payRuntime}>
          <ClockAsk
            key={currentUser.id}
            now={props.clock ?? systemClock.now}
            onClock={() => setRoute('clock')}
            next={practiceOffer}
          />
        </PayRuntimeProvider>
      ) : (
        practiceOffer
      )}
      {picksReport && zone.kind === 'shell' && zone.route === 'home' ? (
        <BerandaReportsSheet {...berandaRow} onClose={() => setPicksReport(false)} />
      ) : null}
      {accountMenu && currentUser !== null && zone.kind === 'shell' ? (
        <Sheet
          title={currentUser.name}
          subtitle={roleLabel(currentUser.roleKeys) || undefined}
          leading={
            <Avatar
              userId={currentUser.id}
              initials={currentUser.initials}
              size="row"
              testID="account-menu-avatar"
            />
          }
          closeLabel={t('core.action.close')}
          onClose={() => setAccountMenu(false)}
          testID="account-menu"
        >
          <Rows style={styles.menuRows}>
            {props.practice !== undefined || browser !== null ? null : (
              <ListRow
                leading={<Icon name="switchUser" size={size.iconInline} color={color.text} />}
                primaryText={t('core.account.switchUser')}
                onPress={() => {
                  setAccountMenu(false);
                  // An intake carries on for whoever signs in next, so handing the phone over asks
                  // nothing; anything else asks before it is dropped.
                  if ((surfaceNavRef.current ?? homeNavRef.current)?.keepsWorkOnSwitch === true)
                    setSwitching(true);
                  else leaveHome(() => setSwitching(true));
                }}
                testID="account-menu-switch-user"
              />
            )}
            {props.personPhotos === undefined || props.personPhotoPicker === undefined ? null : (
              <ListRow
                leading={<Icon name="camera" size={size.iconInline} color={color.text} />}
                primaryText={t('auth.profilePhoto.title')}
                onPress={() => {
                  setAccountMenu(false);
                  setOwnPhoto(true);
                }}
                testID="account-menu-photo"
              />
            )}
            {showsClock ? (
              <ListRow
                leading={<Icon name="clock" size={size.iconInline} color={color.text} />}
                primaryText={tpay('pay.clock.title')}
                onPress={() => {
                  setAccountMenu(false);
                  // No leave guard: Absen keeps the surface mounted, so nothing is lost.
                  setRoute('clock');
                }}
                testID="account-menu-clock"
              />
            ) : null}
            {props.assistant === undefined ? null : (
              <ListRow
                leading={<Icon name="search" size={size.iconInline} color={color.text} />}
                primaryText={t('auth.assistant.title')}
                onPress={() => {
                  setAccountMenu(false);
                  leaveHome(() => setRoute('assistant'));
                }}
                testID="account-menu-assistant"
              />
            )}
            {/* Tim sits apart from Absen, which is the person's own clocking. */}
            {teamSections.length === 0 ? null : (
              <ListRow
                leading={<Icon name="staff" size={size.iconInline} color={color.text} />}
                primaryText={t('core.nav.team')}
                onPress={() => {
                  setAccountMenu(false);
                  leaveHome(() => setRoute('team'));
                }}
                testID="account-menu-team"
              />
            )}
            {openPractice === undefined ? null : (
              <ListRow
                leading={<Icon name="practice" size={size.iconInline} color={color.text} />}
                primaryText={tn('repair.practice.title')}
                onPress={() => {
                  setAccountMenu(false);
                  leaveHome(openPractice);
                }}
                testID="account-menu-practice"
              />
            )}
            {props.practice !== undefined ? null : (
              <ListRow
                leading={<Icon name="settings" size={size.iconInline} color={color.text} />}
                primaryText={t('core.settings.title')}
                onPress={() => {
                  setAccountMenu(false);
                  leaveHome(() => {
                    setSettingsSection(null);
                    setRoute('settings');
                  });
                }}
                testID="shell-open-settings"
              />
            )}
            {browser === null || props.practice !== undefined || signInAgain === null ? null : (
              <>
                <ListRow
                  leading={<Icon name="lock" size={size.iconInline} color={color.text} />}
                  primaryText={t('auth.pc.lock')}
                  onPress={() => {
                    setAccountMenu(false);
                    signInAgain.onPress();
                  }}
                  testID="account-menu-lock"
                />
                <ListRow
                  leading={<Icon name="signOut" size={size.iconInline} color={color.danger} />}
                  primaryText={t('auth.web.signOut')}
                  danger
                  onPress={() => {
                    setAccountMenu(false);
                    leaveHome(() => setSigningOut(true));
                  }}
                  testID="account-menu-sign-out"
                />
              </>
            )}
          </Rows>
        </Sheet>
      ) : null}
      {signingOut && browser !== null && currentUser !== null && zone.kind === 'shell' ? (
        <SignOutSheet
          unsent={props.sync.pendingOperationCount + props.sync.pendingMediaCount}
          onSignOut={browser.signOut}
          onClose={() => setSigningOut(false)}
        />
      ) : null}
      {sharedIn !== null && shareInParts !== undefined && currentUser !== null ? (
        <ShareInSheet
          key={sharedIn.id}
          share={sharedIn}
          port={shareInParts.port}
          chat={props.chat}
          keeper={shareInParts.keeper}
          now={props.clock ?? systemClock.now}
          onSent={(conversationId) => {
            props.onSharedInDone?.(sharedIn);
            leaveUncovered(() =>
              setTapped({
                request: { route: 'home', chatConversationId: conversationId },
                storeId: undefined,
              }),
            );
          }}
          onClose={() => props.onSharedInDone?.(sharedIn)}
        />
      ) : null}
      {ownPhoto &&
      currentUser !== null &&
      zone.kind === 'shell' &&
      props.personPhotoPicker !== undefined ? (
        <PersonPhotoSheet
          userId={currentUser.id}
          initials={currentUser.initials}
          picker={props.personPhotoPicker}
          onClose={() => setOwnPhoto(false)}
        />
      ) : null}
      {props.onAnswerNotifications != null &&
      sharedIn === null &&
      zone.kind === 'shell' &&
      zone.route !== 'deviceSetup' &&
      !accountMenu &&
      !ownPhoto &&
      modal === null ? (
        // On the work screen, after unlock, with the reason before the OS asks (never at boot).
        <ConfirmSheet
          tone="primary"
          title={t('push.permission.title')}
          message={t('push.permission.message')}
          confirmLabel={t('push.permission.allow')}
          onConfirm={() => props.onAnswerNotifications?.(true)}
          cancelLabel={t('push.permission.later')}
          onCancel={() => props.onAnswerNotifications?.(false)}
          testID="notification-ask"
        />
      ) : null}
      {modal === null ? null : <View style={[StyleSheet.absoluteFill, shellStyle]}>{modal}</View>}
      <TapGuard />
    </View>
  );
}

/** Back closes what lies over the place it was opened from, before any sheet left open there. */
function OverlayBack({ onBack }: { readonly onBack: () => void }): null {
  useSheetBack(onBack);
  return null;
}

/** Users whose PIN is locked on this device, read from the same lockout machine as the PIN pad. */
function lockedUserIds(
  users: readonly SwitcherUser[] | null,
  pinRow: (userId: string) => PinAttemptRow | null,
  now: number,
): ReadonlySet<string> {
  return new Set(
    (users ?? [])
      .filter((user) => pinView(pinRow(user.id), now, 'none').kind === 'lockedOut')
      .map((user) => user.id),
  );
}

function userOf(users: readonly SwitcherUser[] | null, userId: string): SwitcherUser | undefined {
  return (users ?? []).find((user) => user.id === userId);
}

function nameOf(users: readonly SwitcherUser[] | null, userId: string): string {
  return userOf(users, userId)?.name ?? '';
}

/**
 * VALUE equality between a stored draft (opaque `unknown` off the workspace) and the editor's freshly
 * built one (task 155). This is the guard that makes an unchanged re-publish a no-op — see
 * `publishNotesDraft`. A media ref is identified by `mediaId` + `sha256` (its signed identity, 06 §6),
 * so key-order or object-identity differences after a restore round-trip do not read as a change.
 */
function sameNotesDraft(stored: unknown, next: NoteDraft | null): boolean {
  if (stored === null || stored === undefined) return next === null;
  if (next === null) return false;
  const a = stored as NoteDraft;
  return (
    a.mode === next.mode &&
    a.noteId === next.noteId &&
    a.title === next.title &&
    a.body === next.body &&
    sameMediaRef(a.mediaRef, next.mediaRef)
  );
}

function sameMediaRef(a: NoteDraft['mediaRef'], b: NoteDraft['mediaRef']): boolean {
  if (a === null || a === undefined) return b === null || b === undefined;
  if (b === null || b === undefined) return false;
  return a.mediaId === b.mediaId && a.sha256 === b.sha256;
}

/** The home surface's tabs, shown when the person may see Kas. */
type HomeTab = Exclude<PlaceKey, 'team'>;

/** A place's tab: its name, read at render so it follows the language, and its icon. */
/** The home tabs; Kas without the drawer is Gaji alone, as on the PC. */
function homeTabItem(
  key: HomeTab,
  showsDrawer: boolean,
  {
    unreadChats,
    ordersWaiting,
    requestsWaiting,
    bookingsWaiting,
    requestsAsked,
  }: {
    readonly unreadChats: number;
    readonly ordersWaiting: number;
    readonly requestsWaiting: number;
    readonly bookingsWaiting: { readonly count: number; readonly label: string } | null;
    readonly requestsAsked: number;
  },
): TabBarTab<HomeTab> {
  const requests =
    requestsWaiting > 0
      ? {
          count: requestsWaiting,
          countLabel: tn('repair.attention.requestsWaiting', { count: requestsWaiting }),
        }
      : {};
  switch (key) {
    case 'chat':
      return {
        key,
        label: t('auth.chat.title'),
        icon: 'chat',
        count: unreadChats,
        ...(unreadChats > 0 ? { countLabel: t('auth.chat.unread', { count: unreadChats }) } : {}),
      };
    case 'start':
      return { key, label: tn('repair.start.title'), icon: 'start' };
    case 'beranda':
      return { key, label: t('auth.charts.title'), icon: 'beranda', ...requests };
    case 'attention':
      return { key, label: tn('repair.attention.title'), icon: 'attention', ...requests };
    case 'sell':
      return {
        key,
        label: tsales('sales.sell.title'),
        icon: 'sell',
        count: ordersWaiting,
        ...(ordersWaiting > 0
          ? { countLabel: tsales('sales.sell.ordersWaiting', { count: ordersWaiting }) }
          : {}),
      };
    case 'repair':
      return {
        key,
        label: tn('repair.board.title'),
        icon: 'repair',
        ...(bookingsWaiting === null
          ? {}
          : { count: bookingsWaiting.count, countLabel: bookingsWaiting.label }),
      };
    case 'kas':
      return {
        key,
        label: showsDrawer ? tm('money.kas.title') : tpay('pay.place.title'),
        icon: showsDrawer ? 'money' : 'pay',
      };
    case 'items':
      return {
        key,
        label: ti('inventory.list.title'),
        icon: 'parts',
        count: requestsAsked,
        ...(requestsAsked > 0 ? { countLabel: requestsAskedLabel(requestsAsked) } : {}),
      };
  }
}

/**
 * The store a tapped record is in: the one it names, else this phone's own, which its notifications
 * come from. Undefined where the store does not matter, and for a request, which finds its own.
 */
function storeOfTap(request: PushRouteRequest, home: string | undefined): string | undefined {
  if (home === undefined) return undefined;
  if (request.reorderStoreId !== undefined) return request.reorderStoreId;
  if (request.storeId !== undefined) return request.storeId;
  const record =
    request.ticketId ?? request.bookingId ?? request.quoteId ?? request.answeredRequestId;
  return record === undefined ? undefined : home;
}

const subscribeToNothing = (): (() => void) => () => undefined;
const FILL = { flex: 1 } as const;

/** The view of Stok each way in from Beranda opens on. */
const BERANDA_STOCK = { parts: 'active', low: 'low', idle: 'slow' } as const;
/**
 * Fallback status-bar inset (dp) for the rare render where `RNStatusBar.currentHeight` is not yet
 * populated. 24 dp is the standard Android status-bar height; over-insetting by a hairline is harmless,
 * under-insetting occludes a control (see `androidStatusBarInset`), so the fallback errs high, never 0.
 */
const ANDROID_STATUS_BAR_FALLBACK_DP = 24;

/**
 * Android 15 (Expo SDK 57 / RN 0.81, targetSdk 35) enforces edge-to-edge: the app draws under the
 * system status bar, whose window sits z-above ours and eats any touch that lands in it. The header
 * chrome (sync chip, language chip, avatar) is laid out at y=0, so at center it falls under the
 * status bar and is un-tappable — invisible to prop-level render tests, caught only on-device.
 * Inset the shell by the status-bar height so the header (and body) render below it. This is the
 * fallback behind the live safe-area inset (`topInset`), for a render before the insets arrive.
 *
 * READ AT RENDER, never at module-eval. `RNStatusBar.currentHeight` is a native constant marshalled
 * across the bridge; on a cold launch it is not reliably populated the instant the JS bundle evaluates.
 * A module-scope `const STATUS_BAR_INSET = RNStatusBar.currentHeight ?? 0` (the shape this replaced)
 * froze whatever was there at import — on the emulator lane that was 0, so the shell got `paddingTop: 0`,
 * the header drew under the status bar, and its language chip was occluded, absent from the a11y
 * hierarchy, and un-tappable (flow 06 flaked; the same run's warmer flow 03 inset correctly and passed).
 * Calling this per render moves the read past bundle-eval so the constant is populated in the normal
 * case, and the non-zero fallback guarantees the header is never un-inset even on a render where the
 * value is still missing. Reading here (not at module scope) also means importing `App` performs no
 * native member read (task 207).
 */
function androidStatusBarInset(): number {
  if (Platform.OS !== 'android') return 0;
  const measured = RNStatusBar.currentHeight;
  return typeof measured === 'number' && measured > 0 ? measured : ANDROID_STATUS_BAR_FALLBACK_DP;
}

/**
 * The shell's top inset. The live safe-area inset when the entry provides one: it follows a tablet
 * turning, where the status bar's height changes and `currentHeight`, read once at launch, does not
 * (a header launched in landscape slid under the taller portrait status bar). The status-bar read is
 * the fallback for a render before the insets arrive, and where there is no provider.
 */
export function topInset(safeArea: EdgeInsets | null): number {
  if (safeArea !== null && safeArea.top > 0) return safeArea.top;
  return androidStatusBarInset();
}

const styles = StyleSheet.create({
  /**
   * The app shell: fills the screen and clears the system nav bar so the bottom-docked primary action
   * stays tappable under edge-to-edge (§8.1). The TOP inset is applied per render via
   * `topInset()` (see its docblock) — a static `paddingTop` here would freeze a possibly-
   * unpopulated status-bar height at module-eval.
   *
   * The BOTTOM inset is this phone's measured navigation bar (`useBottomInset`, packages/ui
   * `platform-insets.tsx`), also applied per render; surfaces mounted OUTSIDE this shell — the
   * ConfirmSheet overlay — read the same value themselves (task 205).
   */
  // Painted, so the bands under the status and navigation bars match the screens.
  shell: { flex: 1, backgroundColor: color.surface },
  /** The practice strip above takes the status bar's room itself. */
  underBar: { paddingTop: 0 },
  zone: { flex: 1 },
  /** The header-right group's own spacing rule (§1.4 `touch.gap`) — adjacent targets never touch. */
  // The menu's rows run edge to edge, like every list.
  menuRows: { marginHorizontal: -space.lg },
});

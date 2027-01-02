// The counter app's frame once someone is signed in: the title bar (store, update, sync, who is
// here), the sidebar's sections, and the servisan board, the intake page, parts, Kas or Settings
// beside them. The same frame runs over the offline core and over the seeded demo; what differs (who is
// here, the person menu, the sync status) comes in as props.
import { t } from '@bolusi/i18n';
import {
  InventoryRuntimeProvider,
  NO_FILTER,
  PART_SORTABLE,
  PartsSection,
  INVENTORY_PERMISSION,
  MOVEMENT_RECORD,
  PriceCheckPage,
  OpnamePage,
  partsView,
  type PartsView,
  TransferDraftCard,
  TransfersPage,
  ti,
  type KirimanView,
  requestsAskedLabel,
  useRequestsAsked,
} from '@bolusi/modules/inventory/desktop';
import {
  CostDraftCard,
  KasPage,
  MoneyRuntimeProvider,
  OpenFirstProvider,
  recordsCosts,
  tm,
} from '@bolusi/modules/money/desktop';
import type { CostPrefill } from '@bolusi/modules/money';
import {
  CustomersPage,
  QuotesPage,
  receiptPrinter,
  useOrdersWaiting,
  SalePage,
  SalesHistoryPage,
  SalesPricesCard,
  SalesRuntimeProvider,
  tsales,
  type PrinterKind,
  type SaleDraftKeeping,
  type SellTo,
} from '@bolusi/modules/sales/desktop';
import {
  GajiPage,
  AttendancePage,
  ClockAsk,
  ClockReminder,
  ClockDialog,
  OwnPayDialog,
  PayRuntimeProvider,
  opensClock,
  opensOwnPay,
  tpay,
  WeekPage,
} from '@bolusi/modules/pay/desktop';
import { AuditPage } from '@bolusi/modules/audit/desktop';
import {
  keptIntakeDraft,
  placeMap,
  readableReports,
  placesAt,
  customerIntakeDraft,
  emptyIntakeDraft,
  replacesIntakeText,
  sameIntakeSource,
  jobsOf,
  sectionsOf,
  shows,
  REPAIR_DOCUMENT_KIND,
  startedByOther,
  BELANJA_TAB,
  screenOpener,
  REPAIR_OP,
} from '@bolusi/modules/repair';
import { cartsLeft, SALES_DOCUMENT_KIND } from '@bolusi/modules/sales';
import { QUOTE_RECORD_KIND, saleCardHit, salesCardSources } from '@bolusi/modules/sales/desktop';
import {
  ITEM_RECORD_KIND,
  TRANSFER_RECORD_KIND,
  inventorySearchSources,
  itemCardHit,
  transferCardHit,
  transferCardSources,
} from '@bolusi/modules/inventory/desktop';
import {
  BILL_RECORD_KIND,
  billCardHit,
  billCardSources,
  ORDER_RECORD_KIND,
  SUPPLIER_RECORD_KIND,
} from '@bolusi/modules/purchasing/desktop';
import {
  INTAKE_OPTION_LISTS,
  BookingsPage,
  CUSTOMER_RECORD_KIND,
  everywhereSources,
  BOOKING_RECORD_KIND,
  recordOpener,
  type OpenedKind,
  bookingsCount,
  useBookingsToday,
  customerCardHit,
  customerSearchSources,
  openLink,
  LEARN_PAGES,
  LearnHere,
  LearnHereProvider,
  type LearnPage,
  PracticeOffer,
  type PracticeStart,
  repairSearchSources,
  ticketCardHit,
  AnsweredRequests,
  type AnswerTap,
  useHeldWork,
  useRequestsWaiting,
  useWaitingBrowsers,
  useWaitingHere,
  useWorkReached,
  whatsAppUrl,
} from '@bolusi/modules/repair/desktop';
import { placeKeeping } from '@bolusi/device/state/kept-place';
import type { RefillOf } from '@bolusi/device/models/sync-status/model';
import type { PushNavigation } from '@bolusi/device/push/routes';
import {
  CHAT_VIDEO_MAX_SECONDS,
  type AppScreen,
  type ReportId,
  type StoreKind,
} from '@bolusi/schemas';
import {
  changeView,
  NO_STORE_VISITS,
  PERSON_RECORD_KIND,
  RecordHistoryProvider,
  LeftAsProvider,
  RecordOpenerProvider,
  TableViewProvider,
  useStoreSwitch,
  useTableView,
  type HistoryRecord,
  type PlaceOpen,
  type StoreVisits,
  type TableViewStore,
  type VisitStore,
  staffChatCardsOf,
  useLeftChat,
  type StaffChatCards,
  type StaffChatFiles,
  type StaffChatPhotos,
  type ChatPhotoParts,
  type StaffChatVideos,
  type StaffChatVoices,
  useOnChange,
} from '@bolusi/modules/screen-kit';
import type { KasOpenTarget } from '@bolusi/modules/money';
import {
  OrderDraftCard,
  ArrivalsPage,
  OrdersPage,
  PurchasingRuntimeProvider,
  tp,
  type BelanjaTab,
} from '@bolusi/modules/purchasing/desktop';
import { EMPTY_ORDER, buysParts, opensBills, type OrderDraft } from '@bolusi/modules/purchasing';
import {
  AttentionPage,
  StartPage,
  type BoardView,
  type StartJob,
  IntakePage,
  PricesPage,
  PhoneCheckPage,
  RepairBoardPage,
  BOARD_SORTABLE,
  MessageDraftCard,
  NewServisanCard,
  RepairPricesCard,
  boardFilters,
  onQueue,
  moneyRuntimeOf,
  landsOnBeranda,
  payRuntimeOf,
  salesRuntimeOf,
  deskDocumentPrinter,
  readerAbilities,
  repairAbilities,
  canUseOpeningKit,
  type StoreSetupStep,
  OpeningKitPanel,
  tn,
  useRepairRuntime,
  type AttentionCount,
  type BoardFilters,
  type IntakeDraft,
} from '@bolusi/modules/repair/desktop';
import {
  AppShell,
  Avatar,
  ConfirmDialog,
  Menu,
  OverflowText,
  Sidebar,
  SidebarToggle,
  type MenuItem,
  ForgottenWhenHidden,
} from '@bolusi/ui-web';
import {
  ArrowLeftRight,
  Banknote,
  CalendarClock,
  CalendarDays,
  HandCoins,
  ChevronDown,
  ClipboardCheck,
  ClipboardList,
  FileText,
  Package,
  Settings,
  ShoppingBag,
  History,
  House,
  ShoppingCart,
  Tags,
  Users,
  UsersRound,
  Camera,
  UserCheck,
  Wallet,
  Wrench,
  LayoutDashboard,
  MessagesSquare,
  ChartColumn,
  ChartLine,
  FileClock,
  GraduationCap,
} from 'lucide-react';
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from 'react';

import type { SettingsAccess } from './settings/access.js';
import {
  managesStaff,
  SettingsPage,
  type LeaveGuard,
  type SettingsPageKey,
} from './settings/SettingsPage.js';
import { DeviceSetupPage } from './setup/DeviceSetupPage.js';
import { PrinterReminder } from './setup/PrinterReminder.js';
import { PrintersDialog } from './PrintersDialog.js';
import { StoreBanner, StoreMenu } from './StoreMenu.js';
import { BAR_CONTROL, TitleBar } from './TitleBar.js';
import { useLockKey } from './lock-key.js';
import { ToastHost } from './ToastHost.js';
import { UpdateNotice } from './updates.js';
import { EverywhereControl } from './Everywhere.js';
import { pickQuestionFile } from './assistant/QuestionFiles.js';
import { askPhotoReader, type PcCapture } from './capture.js';
import { PersonPhotoDialog } from './PersonPhotoDialog.js';
import { AssistantPage, type DraftCards } from './assistant/AssistantPage.js';
import { BackBar } from './BackBar.js';
import { PLATFORM_PERMISSION } from '@bolusi/core';
import { TaskDraftCard } from './assistant/TaskDraftCard.js';
import { ChatPage } from './chat/ChatPage.js';
import type { ChatController } from '@bolusi/device/bootstrap/chat';
import { newGroups, unreadMessages, unreadTotal } from '@bolusi/device/models/chat/view';
import { BrowserAlertsOffer } from './browser-push.js';
import { windowFront } from '@bolusi/modules/screen-kit/desktop/front';
import type { Reached } from '@bolusi/modules/reached';
import { useWindowAlerts } from './window-alerts.js';
import { useWindowVoiceRecorder } from './window-voice.js';
import { ReportsPage } from './assistant/ReportsPage.js';
import { AheadPage } from './assistant/AheadPage.js';
import { BerandaPage } from './assistant/BerandaPage.js';
import type { AheadPlace } from '@bolusi/device/models/assistant/ahead';
import type { OverviewPlace } from '@bolusi/device/models/assistant/overview';
import type { AssistantControls, OverviewControls } from '@bolusi/device/bootstrap/assistant';

/** The page each of the lessons offered on a page is on. */
const LEARN_PAGE_KIND = {
  orders: 'purchasing',
  transfers: 'transfers',
  opname: 'opname',
  attendance: 'attendance',
  pay: 'pay',
  staff: 'team',
} as const satisfies Readonly<Record<LearnPage, Page['kind']>>;

/**
 * The pages a store visit never shows: they work the store's own counter (an intake, a sale, the
 * phones check) or this PC (settings, setup), or read the whole business (Beranda, Tanya AI).
 */
const HOME_STORE_PAGES: ReadonlySet<Page['kind']> = new Set([
  'start',
  'arrivals',
  'intake',
  'check',
  'sell',
  'quotes',
  'settings',
  'team',
  'setup',
  'assistant',
  'beranda',
  'ahead',
  'reports',
]);

type Page =
  // Mulai: the few jobs of whoever works the counter or the bench.
  | { readonly kind: 'start' }
  /** `openId`: the request or flag a clicked notification is about. */
  | { readonly kind: 'attention'; readonly openId?: string }
  | {
      readonly kind: 'chat';
      readonly conversationId?: string | undefined;
      /** The message to show in it. */
      readonly messageId?: string | undefined;
    }
  | { readonly kind: 'board' }
  // Checking the phones in the store, from the board's Di toko view.
  | { readonly kind: 'check' }
  // Janji: the customers who will come, by day and hour.
  | { readonly kind: 'bookings'; readonly bookingId?: string | undefined }
  // An intake filled in beforehand (`from`): from the servisan a claim is on, or from a booking.
  // `returns`: started from Mulai, which leaving it goes back to.
  | { readonly kind: 'intake'; readonly from?: IntakeDraft; readonly returns?: true }
  | { readonly kind: 'parts' }
  | { readonly kind: 'priceCheck' }
  // Selling over the counter: the items, the cart and the payment.
  // `sellTo`: a customer's page started a sale to them.
  | { readonly kind: 'sell'; readonly sellTo?: SellTo | undefined }
  // Pesanan: the quotes written for named buyers, beside Jual.
  | { readonly kind: 'quotes'; readonly quoteId?: string | undefined }
  | {
      readonly kind: 'salesHistory';
      /** A sale opened from a customer's page, shown on its day. */
      readonly open?: { readonly saleId: string; readonly soldAt: number } | undefined;
    }
  | {
      readonly kind: 'customers';
      readonly customerId?: string | undefined;
      readonly list?: 'owing' | undefined;
    }
  | { readonly kind: 'prices' }
  | {
      readonly kind: 'purchasing';
      readonly orderId?: string | undefined;
      /** A supplier opened on their page (from the search). */
      readonly supplierId?: string | undefined;
      /** A supplier's parts ready to claim, opened on Retur (from Perlu dicek). */
      readonly claimsOf?: string | undefined;
      /** A return to a supplier opened on Retur (from an item's history). */
      readonly returnId?: string | undefined;
      /** A supplier's bill opened on Tagihan (a card in the chat). */
      readonly billId?: string | undefined;
      /** A new order Tanya AI filled in, with when it was asked, so each opens afresh. */
      readonly newOrder?: { readonly nonce: number; readonly draft: OrderDraft } | undefined;
      /** "Pesan semua" on Perlu dipesan, with when it was asked, so each opens afresh. */
      readonly restock?: number | undefined;
    }
  /** Barang datang, from Mulai. */
  | { readonly kind: 'arrivals' }
  | {
      readonly kind: 'transfers';
      /** A Kiriman opened beside the list (from an item's history). */
      readonly transferId?: string | undefined;
      /** What another store asked for, opened beside the requests (from Tanya AI). */
      readonly requestId?: string | undefined;
    }
  /** One opname opened by an item's history, or the approved one Perlu dicek points at. */
  | {
      readonly kind: 'opname';
      readonly unapplied?: boolean;
      readonly opnameId?: string | undefined;
    }
  | {
      readonly kind: 'kas';
      /** Tutup kas from Mulai, or a monthly cost's Uang keluar, filled in to check and save. */
      readonly open?: PlaceOpen<KasOpenTarget> | undefined;
      /** Opens on where the money sits, or there on what the store owed before Bolusi. */
      readonly positions?: true | 'beforeBolusi';
    }
  | { readonly kind: 'pay'; readonly userId?: string | undefined }
  | { readonly kind: 'attendance' }
  | { readonly kind: 'schedule' }
  // Tim's Karyawan: the store's people, their PINs, jabatan and limits.
  | { readonly kind: 'team'; readonly page?: SettingsPageKey }
  // Tim's Riwayat perubahan: who changed what and when, read live from the server; opened from a
  // record, that record's lines, with the page it came from to go back to.
  | { readonly kind: 'audit'; readonly record?: HistoryRecord; readonly back?: Page }
  | { readonly kind: 'settings'; readonly section?: SettingsPageKey }
  // "Tanya AI", and Beranda's saved charts, for an owner or Manajer.
  // Tanya AI, opened on a store day's evening summary from Beranda's card.
  | { readonly kind: 'assistant'; readonly summaryDay?: string; readonly toldIn?: string }
  | { readonly kind: 'beranda' }
  // Perkiraan uang, for whoever keeps the books.
  | { readonly kind: 'ahead' }
  // Laporan, beside Beranda for whoever may open it.
  /** Laporan, on the first report or the one asked for. */
  | { readonly kind: 'reports'; readonly report?: ReportId; readonly table?: string }
  // The first-run setup of this PC (setup/DeviceSetupPage.tsx).
  | { readonly kind: 'setup' };

/** The pages of Servisan, which a Gudang does not have. */
const SERVISAN_PAGES: ReadonlySet<Page['kind']> = new Set([
  'board',
  'check',
  'intake',
  'bookings',
  'prices',
]);

/** The screen a toast belongs to: the page, and on the board the servisan open beside it. */
function toastPlace(page: Page, ticketId: string | null): string {
  return page.kind === 'board' ? `board:${ticketId ?? ''}` : page.kind;
}

const KEPT_PLACE = placeKeeping(window.sessionStorage);

/** What a page of the web app is opened on again after a reload: the records it shows, by their ids. */
const KEPT_AIMS = [
  'conversationId',
  'bookingId',
  'quoteId',
  'open',
  'customerId',
  'list',
  'orderId',
  'supplierId',
  'claimsOf',
  'returnId',
  'billId',
  'transferId',
  'requestId',
  'opnameId',
  'userId',
  'page',
  'section',
  'report',
] as const;
/** Started or asked for once: never opened again by itself. */
const ONCE_PAGES: ReadonlySet<Page['kind']> = new Set(['setup', 'check']);

function placeOf(page: Page, ticketId: string | null): unknown {
  if (ONCE_PAGES.has(page.kind)) return null;
  const aims = Object.entries(page).filter(
    // Kas opens on work to fill in, a sale of the history on its day.
    ([key]) => KEPT_AIMS.includes(key as never) && !(key === 'open' && page.kind === 'kas'),
  );
  return { page: { kind: page.kind, ...Object.fromEntries(aims) }, ticketId };
}

const SIDEBAR_KEY = 'bolusi.sidebar';
const NARROW_PX = 1280;

/**
 * Whether the sidebar is down to icons: as the person last left it on this PC, else collapsed while
 * the window is too narrow for the board and an open servisan beside a full sidebar.
 */
function useSidebarCollapsed(): readonly [boolean, () => void] {
  const [saved, setSaved] = useState<boolean | null>(() => {
    try {
      const value = window.localStorage.getItem(SIDEBAR_KEY);
      return value === null ? null : value === 'collapsed';
    } catch {
      // Storage blocked: follow the window's width.
      return null;
    }
  });
  const [narrow, setNarrow] = useState(() => window.innerWidth < NARROW_PX);
  useEffect(() => {
    const onResize = (): void => setNarrow(window.innerWidth < NARROW_PX);
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);
  const collapsed = saved ?? narrow;
  const toggle = useCallback(() => {
    const next = !collapsed;
    setSaved(next);
    try {
      window.localStorage.setItem(SIDEBAR_KEY, next ? 'collapsed' : 'expanded');
    } catch {
      // Not remembered; the toggle still works.
    }
  }, [collapsed]);
  return [collapsed, toggle];
}

/** Who is signed in, as the sidebar shows them. */
export interface CounterPerson {
  readonly userId: string;
  readonly name: string;
  /** Their roles, already in words. */
  readonly role: string;
  /** The same roles by key: who can help with their PIN depends on them. */
  readonly roleKeys?: readonly string[] | undefined;
}

interface CounterProps {
  readonly storeName: string;
  /** A shop, or a Gudang: a Gudang has no Servisan, and a pure one no Kas drawer. */
  readonly storeKind: StoreKind;
  readonly person: CounterPerson;
  /** A colleague's name, for who counted the drawer; null for someone this PC does not know. */
  readonly nameOf: (userId: string) => string | null;
  readonly menuHeader?: ReactNode;
  /** What the person menu offers: switching to someone else, locking the screen. */
  readonly menuItems: readonly MenuItem[];
  /** The sync status in the title bar; absent in the demo, which has nothing to send. */
  readonly sync?: ((refillOf: RefillOf) => ReactNode) | undefined;
  /** Opens the sync panel, from a servisan the server refused a change on. */
  readonly onOpenSyncStatus?: (() => void) | undefined;
  /** This PC has no connection now, for the pages that work only online to say so as they open. */
  readonly offline?: boolean | undefined;
  /** When this PC last synced: a new time says the server was just reached. */
  readonly lastSyncAt?: number | null | undefined;
  /** This person's own changes the server refused, still to be looked at (Perlu dicek counts them). */
  readonly refused?: number | undefined;
  /** What Settings may do for this person besides the repair settings; the demo has only staff. */
  readonly settings?: SettingsAccess | undefined;
  /** "Tanya AI"; absent for someone who may not ask, so the sidebar has no entry for it. */
  readonly assistant?: AssistantControls | undefined;
  /** The person's staff chat; absent where this window cannot reach it. */
  readonly chat?: ChatController | undefined;
  /**
   * Keeping and playing voice notes in the chat. The microphone is this window's own unless one is
   * handed in (the demo's, which hears a made-up voice).
   */
  readonly chatVoices?: Omit<StaffChatVoices, 'load'> | undefined;
  /** Choosing a PDF for the chat and saving a sent one; absent where this window cannot. */
  readonly chatFiles?: StaffChatFiles | undefined;
  /** The camera for the person's own profile photo; absent where photos cannot be set. */
  readonly photoCapture?: Pick<PcCapture, 'photo'> | undefined;
  /** Whether the chat's person may announce, where the chat is not this session's (the demo). */
  readonly chatAnnounces?: boolean | undefined;
  /** Whether the chat's person reads every conversation, where the chat is not this session's. */
  readonly chatOversees?: boolean | undefined;
  /** Beranda's cards; absent for someone who may not open Beranda (`platform.view_overview`). */
  readonly overview?: OverviewControls | undefined;
  /** This PC's unfinished intake, kept across a lock, a restart or a switch to someone else. */
  readonly restoredDraft: IntakeDraft | null;
  readonly onDraftChange: (draft: IntakeDraft | null) => void;
  /** This PC's carts at Jual, the one in hand and those held; absent where none are kept (the demo). */
  readonly salesKeeping?: SaleDraftKeeping | undefined;
  /** This PC's first-run setup waits for this person: it opens first. */
  readonly setupPending?: boolean;
  /**
   * The web app in a browser, used away from the store: signing in does not ask "Belum absen hari
   * ini" (the person menu's Absen stays), and Pengaturan names this browser, not a PC.
   */
  readonly inBrowser?: boolean;
  /** The setup was finished or put off; absent where there is none to record (the demo). */
  readonly onSetupDone?: (() => void) | undefined;
  /**
   * The other stores this person may act on from here (a store visit, owner decision 2026-12-09).
   * While one is open, the repair runtime is that store's and the PC offers its Perlu dicek and Kas
   * only; the window remounts the pages when it opens or closes.
   */
  readonly stores?: StoreVisits | undefined;
  /**
   * Where the next store visit starts, kept by the window across the remount a visit causes: Kas
   * when a Beranda card asked for it, else null (Perlu dicek).
   */
  readonly visitLanding?: 'kas' | null | undefined;
  readonly onVisitLanding?: ((place: 'kas' | null) => void) | undefined;
  /**
   * The place a clicked notification is about (the web app), kept by the window across the remount
   * a store visit causes; `onPushOpened` once it is opened.
   */
  readonly pushOpened?:
    { readonly place: PushNavigation; readonly nonce: number } | null | undefined;
  readonly onPushOpened?: (() => void) | undefined;
  /** Opens Latihan from Mulai; absent while practising. */
  readonly onPractice?: ((start: PracticeStart) => void) | undefined;
  /** The page a lesson just left was opened from: shown first, then `onLearnedOn`. */
  readonly learnedOn?: LearnPage | null | undefined;
  readonly onLearnedOn?: (() => void) | undefined;
  /**
   * The strip over every page while practising. With it the PC offers only the jobs: nothing about
   * the person, this PC or its settings, which are real.
   */
  readonly practiceBar?: ReactNode;
}

const NOTHING = (): void => undefined;
/** Nothing to listen to where there is no chat. */
const NO_CHAT = (): (() => void) => NOTHING;

/** Tables remember how each person likes them (sort, rows per page, columns) on this PC. */
const TABLE_STORE: TableViewStore = {
  read: (key) => window.localStorage.getItem(`bolusi.${key}`),
  write: (key, value) => window.localStorage.setItem(`bolusi.${key}`, value),
};

function forgottenTableStore(): TableViewStore {
  const kept = new Map<string, string>();
  return {
    read: (key) => kept.get(key) ?? null,
    write: (key, value) => void kept.set(key, value),
  };
}

export function Counter(props: CounterProps): React.JSX.Element {
  const practising = props.practiceBar !== undefined;
  // A practice remembers its tables no longer than itself.
  const [store] = useState(() => (practising ? forgottenTableStore() : TABLE_STORE));
  const pages = <CounterPages {...props} />;
  return (
    <TableViewProvider personId={props.person.userId} store={store}>
      {practising ? (
        // Nor what the real pages were left on.
        <LeftAsProvider personId={props.person.userId}>{pages}</LeftAsProvider>
      ) : (
        pages
      )}
    </TableViewProvider>
  );
}

function CounterPages({
  storeName,
  storeKind,
  person,
  nameOf,
  menuHeader,
  menuItems,
  sync,
  onOpenSyncStatus,
  offline = false,
  lastSyncAt = null,
  refused = 0,
  settings = {},
  restoredDraft,
  onDraftChange,
  salesKeeping,
  setupPending = false,
  inBrowser = false,
  onSetupDone,
  stores,
  visitLanding = null,
  onVisitLanding = NOTHING,
  pushOpened = null,
  onPushOpened = NOTHING,
  assistant: assistantHere,
  overview: overviewHere,
  chat,
  chatVoices,
  chatFiles,
  photoCapture,
  chatAnnounces,
  chatOversees,
  onPractice,
  learnedOn,
  onLearnedOn,
  practiceBar,
}: CounterProps): React.JSX.Element {
  // Another store open: every place of it to read, and only the decisions made from afar to make
  // (the core offers no other action on a visit). Its own devices sell, take servisan and keep the
  // drawer; this PC's settings and drafts stay its own.
  const visiting = stores?.visiting != null;
  const practising = practiceBar !== undefined;
  const storeSwitch = useStoreSwitch(stores ?? NO_STORE_VISITS, NOTHING);
  // "Belum terhubung" over the page is about the try that made it: it goes once the line is back.
  useEffect(() => {
    if (!offline && storeSwitch.problem === 'offline') storeSwitch.dismiss();
  }, [offline, lastSyncAt]);
  // A Beranda card of another store asked for its Kas: the visit's pages start there, once.
  const landsOnKas = visiting && visitLanding === 'kas';
  useEffect(() => {
    if (visitLanding !== null && (visiting || storeSwitch.problem !== null)) onVisitLanding(null);
  }, [visitLanding, visiting, storeSwitch.problem, onVisitLanding]);
  const otherStores = storeSwitch.list.status === 'ready' && storeSwitch.list.stores.length > 1;
  const switchesStore = stores !== undefined && (visiting || otherStores);
  const assistant = visiting ? undefined : assistantHere;
  const overview = visiting ? undefined : overviewHere;
  // Someone who left an intake half done comes back to it, as on the phone. One a colleague left
  // waits on the board instead, for whoever picks it up.
  const startedBy = startedByOther(restoredDraft, person.userId);
  const ownDraft = restoredDraft !== null && startedBy === null;
  // Whoever answers requests starts on Perlu dicek, as on the phone.
  const repair = useRepairRuntime();
  // The places and sections this person sees, from the map the phone's tabs draw from too.
  // Read each render: what the person may do can change under the same runtime.
  const placesShown = placeMap({
    runtime: repair,
    storeKind,
    visiting,
    overview: overview !== undefined,
    managesStaff: managesStaff(settings),
    readsAudit: settings?.staff !== undefined,
    chat: chat !== undefined,
  });
  // Photos in chat ride the same camera, file picker and checked download as every other photo.
  const chatPhotos = useMemo<StaffChatPhotos>(
    () => ({
      capture: repair.capturePhoto,
      pick: repair.pickPhoto,
      pickMany: repair.pickPhotos,
      keep: repair.keepPhoto,
      load: repair.loadThumbnail,
    }),
    [repair],
  );
  // And in a question to Tanya AI, sent as a small copy; the file stays on this PC.
  const askPhotos = useMemo<ChatPhotoParts>(
    () => ({
      ...chatPhotos,
      keep: repair.keepPhoto,
      read: askPhotoReader(repair.loadThumbnail),
      pickFile: pickQuestionFile,
    }),
    [chatPhotos, repair],
  );
  // Short videos in chat: the recorder and player the servisan ownership video uses.
  const chatVideos = useMemo<StaffChatVideos | undefined>(() => {
    const { recordVideo, playVideo } = repair;
    if (playVideo === undefined) return undefined;
    return {
      record:
        recordVideo === undefined
          ? undefined
          : () =>
              recordVideo({
                title: t('auth.chat.video.record'),
                hint: t('auth.chat.video.hint'),
                maxMs: CHAT_VIDEO_MAX_SECONDS * 1000,
              }),
      play: (clip, title) => {
        void playVideo(
          { mediaId: clip.mediaId, sha256: clip.sha256, mime: clip.mime },
          { title },
        ).catch(() => undefined);
      },
    };
  }, [repair]);
  const windowRecorder = useWindowVoiceRecorder();
  const chatVoiceKit = useMemo<StaffChatVoices | undefined>(
    () =>
      chatVoices === undefined
        ? undefined
        : {
            ...chatVoices,
            recorder: chatVoices.recorder ?? windowRecorder,
            load: repair.loadThumbnail,
          },
    [chatVoices, repair, windowRecorder],
  );
  const unreadChats = useSyncExternalStore(chat?.subscribe ?? NO_CHAT, () =>
    chat === undefined ? 0 : unreadTotal(chat.state()),
  );
  // Null until fetched: what waited before they signed in is not new.
  const newMessages = useSyncExternalStore(chat?.subscribe ?? NO_CHAT, () =>
    chat?.fetched() === true ? unreadMessages(chat.state()) : null,
  );
  const groupsAdded = useSyncExternalStore(chat?.subscribe ?? NO_CHAT, () =>
    chat?.fetched() === true ? newGroups(chat.state()).length : null,
  );
  // Perlu dicek is Beranda's first section where Beranda shows, else a place of its own.
  const attentionInBeranda = shows(placesShown, 'beranda', 'attention');
  const showsAttention = attentionInBeranda || shows(placesShown, 'attention');
  const showsAhead = shows(placesShown, 'beranda', 'ahead');
  // A Gudang takes no servisan, and a pure Gudang keeps no drawer.
  const places = placesAt(storeKind);
  const showsRepair = shows(placesShown, 'repair');
  const inventory = repair.inventory;
  const showsParts = shows(placesShown, 'items');
  // Beranda opens on its cards, or on Laporan for whoever reads only the books.
  const berandaPage: Page = shows(placesShown, 'beranda', 'summary')
    ? { kind: 'beranda' }
    : { kind: 'reports' };
  // Where a person lands when no other place is theirs: Servisan, or Barang at a Gudang.
  const firstPlace: Page = showsRepair
    ? { kind: 'board' }
    : showsParts
      ? { kind: 'parts' }
      : { kind: 'settings' };
  const showsStart = shows(placesShown, 'start');
  // Whoever decides starts on Perlu dicek (Beranda's first section), as on the phone; other owners
  // on Beranda; whoever works the counter or the bench on Mulai; everyone else where work waits.
  const home: Page = visiting
    ? { kind: showsAttention && !landsOnKas ? 'attention' : 'kas' }
    : showsStart
      ? { kind: 'start' }
      : attentionInBeranda
        ? { kind: 'attention' }
        : overview !== undefined && landsOnBeranda(repair)
          ? berandaPage
          : showsAttention
            ? { kind: 'attention' }
            : firstPlace;
  // The intake belongs to the PC; it names who started it the first time it is kept.
  const { userId: personId, name: personName } = person;
  const keepDraft = useCallback(
    (draft: IntakeDraft | null) =>
      onDraftChange(
        draft === null ? null : keptIntakeDraft(draft, { userId: personId, name: personName }),
      ),
    [onDraftChange, personId, personName],
  );
  // In a browser, a page loaded again opens where this person was.
  const [reopened] = useState(() =>
    inBrowser && !visiting
      ? (KEPT_PLACE.read(person.userId) as { page: Page; ticketId: string | null } | null)
      : null,
  );
  const [selectedTicketId, setSelectedTicketId] = useState<string | null>(
    reopened?.ticketId ?? null,
  );
  // The answer to a request of the person's, from a notification: what it was about opens.
  const [answerTap, setAnswerTap] = useState<AnswerTap | null>(null);
  // The servisan an intake just opened, so its number is stamped in once; any other pick clears it.
  const [justOpenedTicketId, setJustOpenedTicketId] = useState<string | null>(null);
  const selectTicket = useCallback((ticketId: string | null) => {
    setJustOpenedTicketId(null);
    setSelectedTicketId(ticketId);
  }, []);
  // The servisan an intake just saved: its pane offers the slip once.
  const [openedTicketId, setOpenedTicketId] = useState<string | null>(null);
  // An intake asked for from a claim or a booking while another waits unsaved, whose place it would
  // take.
  const [intakeAsked, setIntakeAsked] = useState<IntakeDraft | null>(null);
  const startIntakeFrom = (draft: IntakeDraft): void => {
    if (restoredDraft === null) setPage({ kind: 'intake', from: draft });
    // Already started from the same servisan or booking: carry on with it.
    else if (sameIntakeSource(restoredDraft, draft)) setPage({ kind: 'intake' });
    else setIntakeAsked(draft);
  };
  /** "Isi lagi" on Status data: Terima HP or Jual, filled in as the refused record was. */
  const refillOf: RefillOf = (row) => {
    const read = repair.refused;
    const may =
      row.type === REPAIR_OP.ticketOpened
        ? showsRepair && repairAbilities(repair.hasPermission).intake
        : showsSale;
    if (row.refill !== true || read === undefined || visiting || !may) return null;
    return async () => {
      const refill = await read(row.opId);
      if (refill === null) return false;
      if (refill.kind === 'sale') {
        go({ kind: 'sell', sellTo: { nonce: Date.now(), refused: refill.cart } });
      } else leave(() => startIntakeFrom(refill.draft));
      return true;
    };
  };
  const replaceText = replacesIntakeText(intakeAsked ?? emptyIntakeDraft());
  // Customers who asked for a booking, and those who booked for today and are still to come.
  const bookingsToday = useBookingsToday(Date.now);
  const bookingsWaiting = bookingsCount(bookingsToday);
  // The queue and search the person was on are still there when they come back from an intake.
  const [filters, setFilters] = useTableView<BoardFilters>(
    'repair.board',
    () => boardFilters(readerAbilities(repair)),
    { sortable: BOARD_SORTABLE },
  );
  const [collapsed, toggleSidebar] = useSidebarCollapsed();
  // The ledger as Kas and the payment settings read it: repair's money port, live on its feed.
  const money = useMemo(() => moneyRuntimeOf(repair, nameOf), [repair, nameOf]);
  // Parts, for whoever may read the list; their filter is still there when they come back.
  const sales = useMemo(() => salesRuntimeOf(repair), [repair]);
  // Orders from customers' links and quotes they agreed to, waiting in Pesanan.
  const ordersWaiting = useOrdersWaiting(sales, Date.now);
  // Stock other stores asked this one for, counted on Kiriman.
  const requestsAsked = useRequestsAsked(inventory ?? null);
  // Approvals waiting for this person, counted on Perlu dicek from every page.
  const requestsWaiting = useRequestsWaiting(repair);
  // With what else waits for this person's decision, the count on Perlu dicek is its "Menunggu Anda".
  const waitingHere = useWaitingHere(repair, visiting ? 0 : refused);
  const heldWork = useHeldWork(settings.staff?.heldWork);
  const waitingBrowsers = useWaitingBrowsers(
    visiting || settings.devices === undefined
      ? undefined
      : { load: settings.devices.load, onOpen: () => go({ kind: 'settings', section: 'devices' }) },
    windowFront,
  );
  const waitingForMe = waitingHere + heldWork.groups.length + waitingBrowsers.length;
  // Other modules' pages (a stock count sheet, a sale's invoice) print as the slips do: this PC's printer and paper.
  const saleReceipts = useMemo(() => receiptPrinter(repair), [repair]);
  const [openPart, setOpenPart] = useState<{ readonly itemId: string } | undefined>(undefined);
  const [partsList, setPartsList] = useTableView<PartsView>('inventory.parts', partsView, {
    sortable: PART_SORTABLE,
  });
  // Belanja, for whoever orders from suppliers; it picks parts from the same list.
  const purchasing = repair.purchasing;
  const showsPurchasing = shows(placesShown, 'items', 'orders');
  const [ordersFilter, setOrdersFilter] = useState<BelanjaTab>('open');
  // Kiriman, for whoever sends or receives parts between the business's stores.
  const showsTransfers = shows(placesShown, 'items', 'transfers');
  const [transfersFilter, setTransfersFilter] = useState<KirimanView>('open');
  // Stock opname, for whoever counts the stock or runs and approves the store's counts.
  const showsOpname = shows(placesShown, 'items', 'opname');
  // Cek harga, for whoever may see sell prices as well as the stock.
  const showsPriceCheck = shows(placesShown, 'sell', 'prices');
  // Barang has sections when there is more than the stock to show.
  const itemSections = showsPurchasing || showsTransfers || showsOpname;
  // Stok, Belanja and Kiriman sit under Barang, which is no page of its own: its crumb only names the place.
  const itemsTrail = [{ key: 'items', label: ti('inventory.list.title') }];
  // Janji and Daftar harga sit under Servisan beside the board, for everyone who reads servisan.
  const repairTrail = [{ key: 'repair', label: tn('repair.board.title') }];
  // Kas is for whoever counts the drawer or reads the store's money, as on the phone.
  const showsKas = shows(placesShown, 'kas', 'kas');
  // Jual, for whoever may sell, wherever the store keeps a counter.
  const showsSale = shows(placesShown, 'sell', 'sale');
  const showsQuotes = shows(placesShown, 'sell', 'quotes');
  // Riwayat penjualan and Pelanggan, for whoever reads the store's sales.
  const showsSalesRecords = shows(placesShown, 'sell', 'history');
  // A cart left open at Jual (an idle lock, a restart) is where the counter carries on.
  const cartOpen = showsSale && (salesKeeping?.restored?.current?.lines.length ?? 0) > 0;
  // A visit opens where it was asked to, whatever waits unfinished at this PC's own counter.
  const [chosen, setPage] = useState<Page>(() =>
    learnedOn !== null && learnedOn !== undefined
      ? { kind: LEARN_PAGE_KIND[learnedOn] }
      : visiting
        ? home
        : setupPending
          ? { kind: 'setup' }
          : reopened !== null && (reopened.page.kind !== 'intake' || ownDraft)
            ? reopened.page
            : ownDraft && showsRepair
              ? { kind: 'intake' }
              : cartOpen
                ? { kind: 'sell' }
                : home,
  );
  // A servisan page asked for at a Gudang (a kept intake, a stale link) shows its first place.
  const page: Page =
    visiting && HOME_STORE_PAGES.has(chosen.kind)
      ? home
      : showsRepair || !SERVISAN_PAGES.has(chosen.kind)
        ? chosen
        : firstPlace;
  useEffect(() => {
    if (inBrowser && !visiting) KEPT_PLACE.keep(person.userId, placeOf(page, selectedTicketId));
  }, [inBrowser, visiting, person.userId, page, selectedTicketId]);
  const attentionItem = {
    key: 'attention',
    label: tn('repair.attention.title'),
    icon: ClipboardList,
    active: page.kind === 'attention',
    onSelect: () => go({ kind: 'attention' }),
    ...(waitingForMe > 0
      ? {
          count: waitingForMe,
          countLabel: tn('repair.attention.waitingForYou', { count: waitingForMe }),
        }
      : {}),
  };
  // Tim: Absensi for owners and Manajer, Gaji for whoever reads pay or keeps kasbon, and Karyawan
  // for whoever looks after colleagues. Salary paid out still posts to Kas.
  const documentPrinter = useMemo(() => deskDocumentPrinter(repair), [repair]);
  const pay = useMemo(
    () => payRuntimeOf(repair, nameOf, documentPrinter, !inBrowser),
    [repair, nameOf, documentPrinter, inBrowser],
  );
  const showsPay = shows(placesShown, 'team', 'pay');
  const showsStaff = shows(placesShown, 'team', 'staff');
  const showsAudit = shows(placesShown, 'team', 'audit');
  // A record's own "Riwayat perubahan" opens the log narrowed to it, and back returns to it.
  const openHistory = showsAudit
    ? (record: HistoryRecord) => go({ kind: 'audit', record, back: page })
    : null;
  const teamTrail = [{ key: 'team', label: t('core.nav.team') }];
  // "Gaji saya": everyone paid here reads their own, from the person menu.
  const showsOwnPay = pay !== null && opensOwnPay(pay);
  const [ownPayOpen, setOwnPayOpen] = useState(false);
  // The printer a print needed, picked over the page it was asked on, which keeps its sale.
  const [printerAsked, setPrinterAsked] = useState<PrinterKind | null>(null);
  // Absen for whoever works at this store.
  const showsClock = pay !== null && opensClock(pay) && !visiting;
  const [clockOpen, setClockOpen] = useState(false);
  const [photoOpen, setPhotoOpen] = useState(false);
  const showsAttendance = shows(placesShown, 'team', 'attendance');
  const showsSchedule = shows(placesShown, 'team', 'schedule');
  const sellTrail = [{ key: 'sell', label: tsales('sales.sell.title') }];
  // Settings asks before it is left with unsaved changes.
  const leaveGuard = useRef<LeaveGuard | null>(null);
  const leave = (proceed: () => void): void => {
    const guard = leaveGuard.current;
    if (guard === null) proceed();
    else guard(proceed);
  };
  // A page asked for at one of its records or sections opens afresh there, also from that same
  // page and after the person has moved on within it. Its own place in the sidebar leaves it be.
  const [visit, setVisit] = useState(0);
  // The page an answer of Tanya AI opened, until another is.
  const [fromAnswer, setFromAnswer] = useState<Page['kind'] | null>(null);
  useEffect(() => {
    setFromAnswer((from) => (from === page.kind ? from : null));
  }, [page.kind]);
  // Where a record another page opened goes back to: the pages come from, the latest last.
  const [cameFrom, setCameFrom] = useState<
    readonly { readonly from: Page; readonly to: Page['kind'] }[]
  >([]);
  useEffect(() => {
    setCameFrom((steps) => (steps.length === 0 || steps.at(-1)!.to === page.kind ? steps : []));
  }, [page.kind]);
  const jumping = useRef(false);
  /** Runs what opens a record, noting this page as the one its "Kembali" returns to. */
  const jump = (open: () => void): void => {
    jumping.current = true;
    try {
      open();
    } finally {
      jumping.current = false;
    }
  };
  const go = (next: Page): void => {
    const jumped = jumping.current && next.kind !== page.kind;
    const { kind, ...at } = next;
    const aimed = Object.values(at).some((value) => value !== undefined);
    if (kind !== page.kind || aimed) {
      leave(() => {
        if (aimed) setVisit((n) => n + 1);
        setPage(next);
        if (jumped) setCameFrom((steps) => [...steps, { from: page, to: next.kind }]);
      });
    }
  };
  // Stok chosen again on a page within it (Kategori, Tambah banyak, Impor) goes back to the list.
  const [stockHome, setStockHome] = useState(0);
  const openStock = (): void => {
    if (page.kind === 'parts') leave(() => setStockHome((n) => n + 1));
    else go({ kind: 'parts' });
  };
  // An empty Jual or Cek harga leads whoever may add items to where they are added.
  const fillItems =
    showsParts && inventory?.hasPermission(INVENTORY_PERMISSION.manageItems) === true
      ? openStock
      : undefined;
  const sellItems = [
    ...(showsSale
      ? [
          {
            key: 'sell',
            label: tsales('sales.sell.title'),
            icon: ShoppingBag,
            active: page.kind === 'sell',
            onSelect: () => go({ kind: 'sell' }),
          },
        ]
      : []),
    ...(showsQuotes
      ? [
          {
            key: 'quotes',
            label: tsales('sales.quotes.title'),
            icon: FileText,
            active: page.kind === 'quotes',
            onSelect: () => go({ kind: 'quotes' }),
            ...(ordersWaiting > 0
              ? {
                  count: ordersWaiting,
                  countLabel: tsales('sales.sell.ordersWaiting', { count: ordersWaiting }),
                }
              : {}),
          },
        ]
      : []),
    ...(showsPriceCheck
      ? [
          {
            key: 'priceCheck',
            label: ti('inventory.priceCheck.section'),
            icon: Tags,
            active: page.kind === 'priceCheck',
            onSelect: () => go({ kind: 'priceCheck' }),
          },
        ]
      : []),
    ...(showsSalesRecords
      ? [
          {
            key: 'salesHistory',
            label: tsales('sales.history.title'),
            icon: History,
            active: page.kind === 'salesHistory',
            onSelect: () => go({ kind: 'salesHistory' }),
          },
          {
            key: 'customers',
            label: tsales('sales.customerList.title'),
            icon: Users,
            active: page.kind === 'customers',
            onSelect: () => go({ kind: 'customers' }),
          },
        ]
      : []),
  ];
  const teamItems = [
    ...(showsAttendance
      ? [
          {
            key: 'attendance',
            label: tpay('pay.attendance.title'),
            icon: UserCheck,
            active: page.kind === 'attendance',
            onSelect: () => go({ kind: 'attendance' }),
          },
        ]
      : []),
    ...(showsSchedule
      ? [
          {
            key: 'schedule',
            label: tpay('pay.week.title'),
            icon: CalendarDays,
            active: page.kind === 'schedule',
            onSelect: () => go({ kind: 'schedule' }),
          },
        ]
      : []),
    ...(showsPay
      ? [
          {
            key: 'pay',
            label: tpay('pay.place.title'),
            icon: HandCoins,
            active: page.kind === 'pay',
            onSelect: () => go({ kind: 'pay' }),
          },
        ]
      : []),
    ...(showsStaff
      ? [
          {
            key: 'team',
            label: t('auth.staff.title'),
            icon: Users,
            active: page.kind === 'team',
            onSelect: () => go({ kind: 'team' }),
          },
        ]
      : []),
    ...(showsAudit
      ? [
          {
            key: 'audit',
            label: t('auth.audit.title'),
            icon: FileClock,
            active: page.kind === 'audit',
            onSelect: () => go({ kind: 'audit' }),
          },
        ]
      : []),
  ];
  // The core reads whom the setup waits for just after the session opens; it may land after this.
  useOnChange(() => {
    if (setupPending) setPage({ kind: 'setup' });
  }, [setupPending]);
  const finishSetup = (): void => {
    onSetupDone?.();
    setPage(ownDraft && showsRepair ? { kind: 'intake' } : home);
  };
  /** The board on one of its queues. */
  const openBoardOn = (view: BoardView): void => {
    setFilters(onQueue(filters, view));
    go({ kind: 'board' });
  };
  // A count on Perlu dicek opens the page where it is worked off, narrowed to it.
  const openFromAttention = (list: AttentionCount): void => {
    switch (list) {
      case 'missing':
      case 'outside':
      case 'uncollected':
        openBoardOn(list);
        return;
      case 'belowZero':
        setPartsList(
          changeView(partsList, { text: '', facets: { ...NO_FILTER, stock: 'belowZero' } }),
        );
        go({ kind: 'parts' });
        return;
      case 'ordersOverdue':
      case 'partlyReceived':
        setOrdersFilter('open');
        go({ kind: 'purchasing' });
        return;
      case 'transfersOver':
      case 'transfersBroken':
      case 'transfersLate':
        go({ kind: 'transfers' });
        return;
      case 'opnameWaiting':
        // The page opens on the store's open opname.
        go({ kind: 'opname' });
        return;
      case 'opnameUnapplied':
        go({ kind: 'opname', unapplied: true });
        return;
      case 'kasDifference':
      case 'kasOpening':
        // Kas settles the drawer's difference.
        go({ kind: 'kas' });
        return;
      case 'refused':
        onOpenSyncStatus?.();
        return;
    }
  };
  // A Beranda card opens the list its figure comes from; another store's Kas as a visit there.
  const openFromBeranda = (
    place: OverviewPlace | AheadPlace,
    partId: string | null,
    store: VisitStore | null,
  ): void => {
    if (store !== null) {
      onVisitLanding('kas');
      storeSwitch.choose(store);
      return;
    }
    switch (place) {
      case 'kas':
        go({ kind: 'kas' });
        return;
      case 'history':
        go({ kind: 'kas', open: { nonce: Date.now(), target: { kind: 'history' } } });
        return;
      case 'board':
      case 'pickup':
        openBoardOn(place === 'board' ? 'inStore' : place);
        return;
      case 'owing':
        go({ kind: 'customers', list: 'owing' });
        return;
      case 'parts':
      case 'low':
      case 'idle':
        setPartsList(
          changeView(partsList, {
            text: '',
            facets:
              place === 'parts'
                ? NO_FILTER
                : { ...NO_FILTER, stock: place === 'low' ? 'low' : 'slow' },
          }),
        );
        go({ kind: 'parts' });
        return;
      case 'bills':
        setOrdersFilter('bills');
        go({ kind: 'purchasing' });
        return;
      case 'price':
        if (partId !== null) setOpenPart({ itemId: partId });
        go({ kind: 'parts' });
        return;
    }
  };
  // Settings opens from the person menu too, as on the phone. Switching person and locking leave
  // the page, so they ask about unsaved changes first.
  // A destructive item (the web app's "Keluar") goes last, apart from the rest.
  const leaving = (item: MenuItem): MenuItem => ({
    ...item,
    onSelect: () => leave(item.onSelect),
  });
  // Offered to everyone: whoever has no Mulai learns their jobs from here.
  const practiceStart: PracticeStart = {
    tasks: jobsOf(placesShown, repair),
    hasPermission: repair.hasPermission,
    limitOf: repair.limitOf,
    chats: chat !== undefined,
    // A PC is always the store's.
    ownPhone: false,
  };
  const openPractice = (): void => onPractice?.(practiceStart);
  // Tim's jabatan and limits are pages of their own, taught by neither lesson of Karyawan's list.
  const learnPage =
    page.kind === 'team' && page.page !== undefined && page.page !== 'staff'
      ? undefined
      : LEARN_PAGES.find((one) => LEARN_PAGE_KIND[one] === page.kind);
  useEffect(() => {
    if (learnedOn !== null && learnedOn !== undefined) onLearnedOn?.();
  }, [learnedOn, onLearnedOn]);
  const practiceOffer =
    onPractice === undefined ? null : (
      <PracticeOffer key={person.userId} start={practiceStart} onPractice={openPractice} />
    );
  const lockItem = inBrowser ? undefined : menuItems.find((item) => item.key === 'lock');
  useLockKey(lockItem === undefined ? null : leaving(lockItem).onSelect);
  const personMenu: readonly MenuItem[] = [
    ...menuItems.filter((item) => item.tone !== 'danger').map(leaving),
    ...(photoCapture === undefined
      ? []
      : [
          {
            key: 'photo',
            label: t('auth.profilePhoto.title'),
            icon: Camera,
            separated: true,
            onSelect: () => setPhotoOpen(true),
            testId: 'desktop.person.photo',
          },
        ]),
    ...(showsClock
      ? [
          {
            key: 'clock',
            label: tpay('pay.clock.title'),
            icon: UserCheck,
            separated: photoCapture === undefined,
            onSelect: () => setClockOpen(true),
            testId: 'desktop.person.clock',
          },
        ]
      : []),
    ...(showsOwnPay
      ? [
          {
            key: 'ownPay',
            label: tpay('pay.own.title'),
            icon: Wallet,
            separated: !showsClock && photoCapture === undefined,
            onSelect: () => setOwnPayOpen(true),
          },
        ]
      : []),
    ...(onPractice === undefined
      ? []
      : [
          {
            key: 'practice',
            label: tn('repair.practice.title'),
            icon: GraduationCap,
            separated: !showsOwnPay && !showsClock && photoCapture === undefined,
            onSelect: () => leave(openPractice),
          },
        ]),
    {
      key: 'settings',
      label: t('core.settings.title'),
      icon: Settings,
      separated:
        onPractice === undefined && !showsOwnPay && !showsClock && photoCapture === undefined,
      onSelect: () => go({ kind: 'settings' }),
    },
    ...menuItems
      .filter((item) => item.tone === 'danger')
      .map((item) => ({ ...leaving(item), separated: true })),
  ];
  /** A screen an answer of Tanya AI is about, with the way back to it above. */
  const openScreen = (screen: AppScreen): void => {
    const visit = (next: Page): void => {
      setFromAnswer(next.kind);
      go(next);
    };
    switch (screen) {
      case 'summary':
        visit({ kind: 'beranda' });
        return;
      case 'sale':
        visit({ kind: 'sell' });
        return;
      case 'repairPrices':
        visit({ kind: 'prices' });
        return;
      case 'stock':
        visit({ kind: 'parts' });
        return;
      case 'orders':
      case 'supplierBills':
      case 'supplierReturns':
      case 'suppliers':
        setOrdersFilter(BELANJA_TAB[screen]);
        visit({ kind: 'purchasing' });
        return;
      case 'payroll':
        visit({ kind: 'pay' });
        return;
      case 'clock':
        setClockOpen(true);
        return;
      case 'ownPay':
        setOwnPayOpen(true);
        return;
      case 'practice':
        leave(openPractice);
        return;
      case 'staff':
      case 'staffPins':
      case 'limits':
      case 'roles':
        visit({ kind: 'team', page: screen });
        return;
      case 'cancelFees':
        visit({ kind: 'settings', section: 'fees' });
        return;
      case 'intakeOptions':
        visit({ kind: 'settings', section: `options.${INTAKE_OPTION_LISTS[0]}` });
        return;
      case 'device':
        visit({ kind: 'settings', section: 'computer' });
        return;
      case 'account':
      case 'uncollected':
      case 'storeHours':
      case 'messages':
      case 'whatsAppNumber':
      case 'skills':
      case 'slip':
      case 'paymentMethods':
      case 'moneyCategories':
      case 'moneyRecurring':
      case 'priceCategories':
      case 'warranties':
      case 'pakets':
      case 'cashRounding':
      case 'stores':
      case 'devices':
      case 'searchWords':
      case 'aiLimits':
      case 'idleLock':
      case 'missedRepairs':
        visit({ kind: 'settings', section: screen });
        return;
      default:
        visit({ kind: screen });
    }
  };
  const registerLeaveGuard = useCallback((guard: LeaveGuard | null) => {
    leaveGuard.current = guard;
  }, []);

  const settingsSection = page.kind === 'settings' ? page.section : undefined;
  const settingsPage = (
    <SettingsPage
      key={`${settingsSection ?? 'settings'}.${visit}`}
      person={person}
      access={settings}
      places={places}
      initialPage={settingsSection}
      onOpenSetup={() => setPage({ kind: 'setup' })}
      onRegisterLeaveGuard={registerLeaveGuard}
      inBrowser={inBrowser}
    />
  );
  // "Siapkan toko" on Perlu dicek: each step opens the page that does it.
  const openSetupStep = (step: StoreSetupStep): void => {
    switch (step) {
      case 'staff':
        go({ kind: 'team' });
        return;
      case 'limits':
        go({ kind: 'team', page: 'limits' });
        return;
      case 'items':
        go({ kind: 'parts' });
        return;
      case 'cash':
        go({ kind: 'kas' });
        return;
      case 'oldDebts':
        go({ kind: 'kas', positions: 'beforeBolusi' });
        return;
      case 'resellerPrices':
        go({ kind: 'settings', section: 'priceCategories' });
        return;
      case 'paymentMethods':
        go({ kind: 'settings', section: 'paymentMethods' });
        return;
      case 'slipHeader':
      case 'logo':
      case 'terms':
        go({ kind: 'settings', section: 'slip' });
    }
  };
  const openTicket = (ticketId: string): void => {
    setSelectedTicketId(ticketId);
    go({ kind: 'board' });
  };
  // A job on Mulai opens its place on that job.
  const openStartJob = (job: StartJob): void => {
    switch (job) {
      case 'receive':
        go({ kind: 'intake', returns: true });
        return;
      case 'handover':
        openBoardOn('pickup');
        return;
      case 'sell':
        go({ kind: 'sell' });
        return;
      case 'arrived':
        go({ kind: 'arrivals' });
        return;
      case 'closeKas':
        go({ kind: 'kas', open: { nonce: Date.now(), target: { kind: 'count' } } });
        return;
    }
  };
  // A clicked notification opens its place, in the store it is about.
  const openPushed = useRef<() => void>(NOTHING);
  const pushStoreTried = useRef<number | null>(null);
  openPushed.current = () => {
    if (pushOpened === null) return;
    const { place } = pushOpened;
    // A chat is not a store's: it opens wherever the person is.
    if (place.screen === 'chat') {
      onPushOpened();
      if (chat !== undefined) go({ kind: 'chat', conversationId: place.params.conversationId });
      return;
    }
    // The whole business's money, so whatever store is shown.
    if (place.screen === 'ahead') {
      onPushOpened();
      if (showsAhead) go({ kind: 'ahead' });
      return;
    }
    if (place.screen === 'tax') {
      onPushOpened();
      if (overview !== undefined && readableReports(repair, otherStores).includes('tax')) {
        go({ kind: 'reports', report: 'tax' });
      }
      return;
    }
    // Another store's opens that store first; what names no store is this device's own store's. The
    // pages of the store that opens take the place up, and one that does not open drops it.
    const here = stores?.visiting ?? stores?.home ?? null;
    const at =
      'storeId' in place.params && place.params.storeId !== undefined
        ? place.params.storeId
        : stores?.home.id;
    if (here !== null && at !== here.id) {
      if (storeSwitch.list.status !== 'ready') return;
      const there = storeSwitch.list.stores.find((store) => store.id === at);
      const tried = pushStoreTried.current === pushOpened.nonce;
      if (there === undefined || (tried && storeSwitch.problem !== null)) onPushOpened();
      else if (!tried) {
        pushStoreTried.current = pushOpened.nonce;
        storeSwitch.choose(there);
      }
      return;
    }
    onPushOpened();
    switch (place.screen) {
      case 'approvals':
        if (showsAttention) go({ kind: 'attention', openId: place.params.requestId });
        return;
      case 'conflicts':
        if (showsAttention) go({ kind: 'attention', openId: place.params.conflictId });
        return;
      case 'reorder':
        openFromBeranda('low', null, null);
        return;
      case 'messages':
      case 'whatsAppNumber':
        go({ kind: 'settings', section: place.screen });
        return;
      case 'clock':
        if (showsClock) setClockOpen(true);
        return;
      case 'devices':
        if (settings.devices !== undefined) go({ kind: 'settings', section: 'devices' });
        return;
      case 'summary':
        if (assistant !== undefined) go({ kind: 'assistant', summaryDay: place.params.day });
        return;
      case 'assistant':
        if (assistant !== undefined) {
          go({ kind: 'assistant', toldIn: place.params.conversationId });
        }
        return;
      case 'answers':
        setAnswerTap({ requestId: place.params.requestId });
        return;
      case 'servisan':
        if (showsRepair) openTicket(place.params.ticketId);
        return;
      case 'phones':
        if (showsRepair) go({ kind: 'board' });
        return;
      case 'transfers':
        openReached({ kind: 'goodsSent', id: place.params.transferId });
        return;
      case 'stockRequests':
        openReached({ kind: 'goodsAsked', id: place.params.requestId });
        return;
      case 'bookings':
        if (showsRepair) {
          go({ kind: 'bookings', bookingId: place.params.bookingId });
        }
        return;
      case 'quotes':
        if (showsQuotes) go({ kind: 'quotes', quoteId: place.params.quoteId });
        return;
      default:
        place satisfies never;
    }
  };
  // How many answers to this person's requests were told since they signed in, and the latest.
  const [answers, setAnswers] = useState<{
    readonly count: number;
    readonly latest: AnswerTap | null;
  }>({ count: 0, latest: null });
  const workReached = useWorkReached(
    repair,
    {
      userId: person.userId,
      storeId: practising ? 'practice' : ((stores?.visiting ?? stores?.home)?.id ?? 'home'),
    },
    Date.now,
  );
  /** Opens what reached the person, where it is kept. */
  const openReached = ({ kind, id }: Pick<Reached, 'kind' | 'id'>): void => {
    switch (kind) {
      case 'assigned':
      case 'finished':
      case 'unrepairable':
        if (showsRepair) openTicket(id);
        return;
      case 'phoneSent':
        if (showsRepair) go({ kind: 'board' });
        return;
      case 'goodsSent':
        if (transfersFilter === 'requests') setTransfersFilter('all');
        if (showsTransfers) go({ kind: 'transfers', transferId: id });
        return;
      case 'goodsAsked':
      case 'goodsDeclined':
        setTransfersFilter('requests');
        if (showsTransfers) go({ kind: 'transfers', requestId: id });
        return;
    }
  };
  // What came in while Bolusi was behind another program, said by Windows.
  useWindowAlerts(
    {
      answer: answers.count,
      approval: showsAttention ? requestsWaiting : 0,
      reached: workReached.count,
      order: showsQuotes ? ordersWaiting : 0,
      booking: showsRepair ? bookingsToday.requests : 0,
      added: groupsAdded,
      chat: newMessages,
    },
    (kind) => {
      if (typeof kind !== 'string') {
        openReached(kind);
        return;
      }
      switch (kind) {
        case 'answer':
          setAnswerTap(answers.latest);
          return;
        case 'approval':
          go({ kind: 'attention' });
          return;
        case 'order':
          go({ kind: 'quotes' });
          return;
        case 'booking':
          go({ kind: 'bookings' });
          return;
        case 'added':
          go({
            kind: 'chat',
            conversationId: chat === undefined ? undefined : newGroups(chat.state())[0],
          });
          return;
        case 'chat':
          go({ kind: 'chat' });
          return;
      }
    },
    practising,
    page.kind === 'chat',
    workReached.news,
  );
  const pushNonce = pushOpened?.nonce ?? null;
  const storesReady = storeSwitch.list.status === 'ready';
  const storeProblem = storeSwitch.problem;
  useEffect(() => {
    if (pushNonce !== null) openPushed.current();
  }, [pushNonce, storesReady, storeProblem]);
  const openSaleRecord = (sale: { readonly id: string; readonly at: number }): void =>
    go({ kind: 'salesHistory', open: { saleId: sale.id, soldAt: sale.at } });
  // The search over every place shown here, each hit opened where its record lives.
  const searchSources = everywhereSources(placesShown, repair, sales);
  // An order shows beside Berjalan or Selesai, never over the bills, returns or suppliers.
  const openOrder = (orderId: string): void => {
    if (ordersFilter !== 'open' && ordersFilter !== 'done') setOrdersFilter('open');
    go({ kind: 'purchasing', orderId });
  };
  // A part taken for a servisan opens on its Barang page, where this person may open Barang.
  const openPartPage = showsParts
    ? (itemId: string): void => {
        setOpenPart({ itemId });
        go({ kind: 'parts' });
      }
    : undefined;
  // Kas's store-cost form filled in, from Perlu dicek or a servisan, for whoever records costs here.
  const recordCost =
    visiting || !recordsCosts(money)
      ? undefined
      : (prefill: CostPrefill): void =>
          go({ kind: 'kas', open: { nonce: Date.now(), target: { kind: 'move', prefill } } });
  /** Every name and number on these screens that stands for a record, each opened where it lives. */
  const openHere = (record: {
    readonly kind: OpenedKind;
    readonly id: string;
    readonly at: number;
  }): void => {
    const { id } = record;
    // "Gaji saya" is a dialog over the page the record opens on.
    setOwnPayOpen(false);
    switch (record.kind) {
      case REPAIR_DOCUMENT_KIND:
        openTicket(id);
        return;
      case BOOKING_RECORD_KIND:
        go({ kind: 'bookings', bookingId: id });
        return;
      case SALES_DOCUMENT_KIND:
        openSaleRecord(record);
        return;
      case QUOTE_RECORD_KIND:
        go({ kind: 'quotes', quoteId: id });
        return;
      case CUSTOMER_RECORD_KIND:
        go({ kind: 'customers', customerId: id });
        return;
      case ITEM_RECORD_KIND:
        setOpenPart({ itemId: id });
        go({ kind: 'parts' });
        return;
      case ORDER_RECORD_KIND:
        openOrder(id);
        return;
      case SUPPLIER_RECORD_KIND:
        setOrdersFilter('suppliers');
        go({ kind: 'purchasing', supplierId: id });
        return;
      case BILL_RECORD_KIND:
        setOrdersFilter('bills');
        go({ kind: 'purchasing', billId: id });
        return;
      case TRANSFER_RECORD_KIND:
        if (transfersFilter === 'requests') setTransfersFilter('all');
        go({ kind: 'transfers', transferId: id });
        return;
      case MOVEMENT_RECORD.opname:
        go({ kind: 'opname', opnameId: id });
        return;
      case PERSON_RECORD_KIND:
        go({ kind: 'pay', userId: id });
        return;
      case MOVEMENT_RECORD.supplierReturn:
        setOrdersFilter('returns');
        go({ kind: 'purchasing', returnId: id });
    }
  };
  const openRecord = (record: Parameters<typeof openHere>[0]): void => jump(() => openHere(record));
  const records = recordOpener(placesShown, { purchasing: repair.purchasing, sales }, openRecord);
  // Cards in the chat: a record of each place this person has here, found by that place's own
  // search, read by its own read, and opened where it lives.
  // What Tanya AI drafts is checked and saved on a card under its answer, by whoever could save it
  // on its own page: a store cost, a supplier order, a message to a customer.
  const draftCards: DraftCards = ({ draft, turnId, receipt }, leave, corrected) => {
    const open = (page: Page): void => {
      leave();
      go(page);
    };
    switch (draft.kind) {
      case 'money.cost':
        return recordsCosts(money) ? (
          <CostDraftCard
            draft={{ ...draft, turnId, corrected, receipt }}
            onOpenKas={() => open({ kind: 'kas' })}
          />
        ) : null;
      case 'purchasing.order':
        return showsPurchasing && purchasing !== undefined && buysParts(purchasing) ? (
          <PurchasingRuntimeProvider runtime={purchasing}>
            <OrderDraftCard
              draft={{ ...draft, turnId, corrected }}
              onOpenOrder={(orderId) => {
                leave();
                openOrder(orderId);
              }}
              onOpenForm={(order) => {
                setOrdersFilter('open');
                open({ kind: 'purchasing', newOrder: { nonce: Date.now(), draft: order } });
              }}
            />
          </PurchasingRuntimeProvider>
        ) : null;
      case 'chat.task':
        return chat !== undefined ? (
          <TaskDraftCard
            draft={draft}
            turnId={turnId}
            corrected={corrected}
            chat={chat}
            onOpenChat={(at) => open({ kind: 'chat', ...at })}
          />
        ) : null;
      case 'inventory.transfer':
        return showsTransfers &&
          inventory !== undefined &&
          inventory.hasPermission(INVENTORY_PERMISSION.transfer) ? (
          <InventoryRuntimeProvider runtime={inventory}>
            <TransferDraftCard
              draft={{ ...draft, turnId, corrected }}
              onOpenTransfer={(transferId) => {
                if (transfersFilter === 'requests') setTransfersFilter('all');
                open({ kind: 'transfers', transferId });
              }}
              onOpenRequest={(requestId) => {
                setTransfersFilter('requests');
                open({ kind: 'transfers', requestId });
              }}
            />
          </InventoryRuntimeProvider>
        ) : null;
      case 'repair.intake':
        return showsRepair && repairAbilities(repair.hasPermission).intake ? (
          <NewServisanCard
            draft={{ ...draft, turnId, corrected }}
            onOpenForm={(intake) => {
              leave();
              startIntakeFrom(intake);
            }}
            onOpenTicket={(ticketId) => {
              selectTicket(ticketId);
              open({ kind: 'board' });
            }}
          />
        ) : null;
      case 'repair.prices':
        return showsRepair ? <RepairPricesCard draft={{ ...draft, turnId, corrected }} /> : null;
      case 'sales.prices':
        return sales === null || inventory === undefined ? null : (
          <InventoryRuntimeProvider runtime={inventory}>
            <SalesRuntimeProvider runtime={sales}>
              <SalesPricesCard draft={{ ...draft, turnId, corrected }} />
            </SalesRuntimeProvider>
          </InventoryRuntimeProvider>
        );
      case 'repair.message':
        return (
          <MessageDraftCard
            draft={draft}
            runtime={repair}
            onOpen={({ number, text }) => {
              openLink(whatsAppUrl(number, text));
              return Promise.resolve(true);
            }}
          />
        );
    }
  };
  const leftAssistant = useLeftChat(person.userId);
  const recordsRef = useRef(records);
  recordsRef.current = records;
  const cardInventory = showsParts ? inventory : undefined;
  const cardSales = showsSalesRecords ? sales : null;
  const cardTransfers = showsTransfers ? cardInventory : undefined;
  const cardBills =
    showsPurchasing && purchasing !== undefined && opensBills(purchasing) ? purchasing : undefined;
  const chatCards = useMemo<StaffChatCards>(
    () =>
      staffChatCardsOf(
        [
          ...(showsRepair
            ? [
                {
                  kind: REPAIR_DOCUMENT_KIND,
                  sources: repairSearchSources(repair),
                  lookup: (id: string) => ticketCardHit(repair, id),
                },
              ]
            : []),
          ...(cardInventory === undefined
            ? []
            : [
                {
                  kind: ITEM_RECORD_KIND,
                  sources: inventorySearchSources(cardInventory),
                  lookup: (id: string) => itemCardHit(cardInventory, id),
                },
              ]),
          ...(showsSalesRecords
            ? [
                {
                  kind: CUSTOMER_RECORD_KIND,
                  sources: customerSearchSources(repair),
                  lookup: (id: string) => customerCardHit(repair, id),
                },
              ]
            : []),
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
        (record) => recordsRef.current.open(record),
      ),
    [repair, cardInventory, cardSales, cardBills, cardTransfers, showsRepair, showsSalesRecords],
  );
  // Whoever buys reads the deliveries and returns an item's history names.
  const buysHere = showsPurchasing && purchasing !== undefined && buysParts(purchasing);
  const partsPage =
    showsParts && inventory !== undefined ? (
      <InventoryRuntimeProvider runtime={inventory}>
        <SalesRuntimeProvider runtime={sales}>
          <PartsSection
            purchasing={showsPurchasing ? (purchasing ?? null) : null}
            view={partsList}
            onViewChange={setPartsList}
            onRegisterLeaveGuard={registerLeaveGuard}
            home={stockHome}
            openPart={openPart}
            onOrderLow={
              buysHere && purchasing !== undefined
                ? () => go({ kind: 'purchasing', restock: Date.now() })
                : undefined
            }
            openRecord={records}
            place={
              itemSections ? { title: ti('inventory.place.stock'), trail: itemsTrail } : undefined
            }
          />
        </SalesRuntimeProvider>
      </InventoryRuntimeProvider>
    ) : null;

  const shell = (
    <AppShell
      testId="desktop.shell"
      collapsed={collapsed}
      pageKey={page.kind}
      titleBar={
        <>
          <TitleBar
            storeName={storeName}
            storeControl={switchesStore ? <StoreMenu stores={storeSwitch} /> : undefined}
            leading={
              <SidebarToggle
                collapsed={collapsed}
                onToggle={toggleSidebar}
                labels={{ collapse: t('core.nav.collapse'), expand: t('core.nav.expand') }}
                tooltipSide="bottom"
                tone="inverse"
              />
            }
          >
            <UpdateNotice />
            {page.kind === 'setup' || practising ? null : (
              <PrinterReminder
                recheck={page.kind}
                onChoose={() => go({ kind: 'settings', section: 'computer' })}
              />
            )}
            {page.kind === 'setup' ? null : (
              <EverywhereControl sources={searchSources} onOpen={records.open} />
            )}
            {sync?.(refillOf)}
            {practising && !showsClock ? null : (
              <PersonMenu
                person={person}
                header={menuHeader}
                // Settings and the way back to Latihan are the real store's; Absen is practised.
                items={practising ? personMenu.filter((item) => item.key === 'clock') : personMenu}
              />
            )}
          </TitleBar>
          {practiceBar}
          {fromAnswer === page.kind ? (
            <BackBar
              label={t('auth.assistant.backTo')}
              onBack={() => go({ kind: 'assistant' })}
              testId="desktop.assistant.backTo"
            />
          ) : cameFrom.at(-1)?.to === page.kind ? (
            <BackBar
              label={t('core.action.back')}
              onBack={() => {
                const { from } = cameFrom.at(-1)!;
                leave(() => {
                  setCameFrom(cameFrom.slice(0, -1));
                  setVisit((n) => n + 1);
                  setPage(from);
                });
              }}
              testId="desktop.backTo"
            />
          ) : null}
        </>
      }
      sidebar={
        <Sidebar
          label={t('core.nav.main')}
          collapsed={collapsed}
          onToggle={toggleSidebar}
          nav={[
            // Mulai: the few jobs of whoever works the counter or the bench.
            ...(showsStart
              ? [
                  {
                    key: 'start',
                    label: tn('repair.start.title'),
                    icon: House,
                    active: page.kind === 'start' || page.kind === 'arrivals',
                    onSelect: () => go({ kind: 'start' }),
                  },
                ]
              : []),
            ...(overview !== undefined
              ? [
                  {
                    key: 'berandaPlace',
                    label: t('auth.charts.title'),
                    icon: LayoutDashboard,
                    items: [
                      ...(attentionInBeranda ? [attentionItem] : []),
                      ...(berandaPage.kind === 'beranda'
                        ? [
                            {
                              key: 'beranda',
                              label: t('auth.reports.summary'),
                              icon: LayoutDashboard,
                              active: page.kind === 'beranda' || page.kind === 'assistant',
                              onSelect: () => go(berandaPage),
                            },
                          ]
                        : []),
                      ...(showsAhead
                        ? [
                            {
                              key: 'ahead',
                              label: t('auth.ahead.title'),
                              icon: ChartLine,
                              active: page.kind === 'ahead',
                              onSelect: () => go({ kind: 'ahead' }),
                            },
                          ]
                        : []),
                      {
                        key: 'reports',
                        label: t('auth.reports.title'),
                        icon: ChartColumn,
                        active: page.kind === 'reports',
                        onSelect: () => go({ kind: 'reports' }),
                      },
                    ],
                  },
                ]
              : assistant === undefined
                ? []
                : [
                    {
                      key: 'beranda',
                      // Tanya AI opens from Beranda, so the sidebar keeps one place for both; it is
                      // Tanya AI itself for someone who may ask but not open Beranda.
                      label:
                        overview === undefined ? t('auth.assistant.title') : t('auth.charts.title'),
                      icon: LayoutDashboard,
                      active: page.kind === 'beranda' || page.kind === 'assistant',
                      onSelect: () =>
                        go(overview === undefined ? { kind: 'assistant' } : berandaPage),
                    },
                  ]),
            ...(showsAttention && !attentionInBeranda ? [attentionItem] : []),
            // Jual: the counter, Cek harga, Riwayat (the store's sales by day) and Pelanggan, as on
            // the phone. One of them alone is a single row named Jual.
            ...(sellItems.length > 1
              ? [
                  {
                    key: 'sellPlace',
                    label: tsales('sales.sell.title'),
                    icon: ShoppingBag,
                    items: sellItems,
                  },
                ]
              : sellItems.map((item) => ({ ...item, label: tsales('sales.sell.title') }))),
            // Servisan, with its price list: a shop's alone.
            ...(showsRepair
              ? [
                  {
                    key: 'repairPlace',
                    label: tn('repair.board.title'),
                    icon: Wrench,
                    items: [
                      {
                        key: 'repair',
                        label: tn('repair.board.title'),
                        icon: Wrench,
                        active:
                          page.kind === 'board' ||
                          page.kind === 'check' ||
                          page.kind === 'intake' ||
                          (page.kind === 'start' && !showsStart) ||
                          (page.kind === 'attention' && !showsAttention) ||
                          (page.kind === 'kas' && !showsKas) ||
                          (page.kind === 'pay' && !showsPay) ||
                          (page.kind === 'attendance' && !showsAttendance) ||
                          (page.kind === 'schedule' && !showsSchedule) ||
                          (page.kind === 'team' && !showsStaff) ||
                          (page.kind === 'audit' && !showsAudit) ||
                          (page.kind === 'parts' && !showsParts) ||
                          (page.kind === 'purchasing' && !showsPurchasing) ||
                          (page.kind === 'transfers' && !showsTransfers) ||
                          (page.kind === 'priceCheck' && !showsPriceCheck) ||
                          (page.kind === 'sell' && !showsSale) ||
                          (page.kind === 'quotes' && !showsQuotes) ||
                          (page.kind === 'salesHistory' && !showsSalesRecords) ||
                          (page.kind === 'customers' && !showsSalesRecords) ||
                          (page.kind === 'opname' && !showsOpname),
                        onSelect: () => go({ kind: 'board' }),
                      },
                      {
                        key: 'bookings',
                        label: tn('repair.booking.section'),
                        icon: CalendarClock,
                        active: page.kind === 'bookings',
                        onSelect: () => go({ kind: 'bookings' }),
                        ...(bookingsWaiting === null
                          ? {}
                          : { count: bookingsWaiting.count, countLabel: bookingsWaiting.label }),
                      },
                      {
                        key: 'prices',
                        label: tn('repair.prices.title'),
                        icon: Tags,
                        active: page.kind === 'prices',
                        onSelect: () => go({ kind: 'prices' }),
                      },
                    ],
                  },
                ]
              : []),
            // Kas: the drawer and the store's money.
            ...(showsKas
              ? [
                  {
                    key: 'kas',
                    label: tm('money.kas.title'),
                    icon: Banknote,
                    active: page.kind === 'kas',
                    onSelect: () => go({ kind: 'kas' }),
                  },
                ]
              : []),
            // Barang: the stock, with Belanja for whoever buys from suppliers and Kiriman for
            // whoever sends or receives parts between stores.
            ...(!showsParts
              ? []
              : !itemSections
                ? [
                    {
                      key: 'parts',
                      label: ti('inventory.list.title'),
                      icon: Package,
                      active: page.kind === 'parts',
                      onSelect: openStock,
                    },
                  ]
                : [
                    {
                      key: 'items',
                      label: ti('inventory.list.title'),
                      icon: Package,
                      items: [
                        {
                          key: 'parts',
                          label: ti('inventory.place.stock'),
                          icon: Package,
                          active: page.kind === 'parts',
                          onSelect: openStock,
                        },
                        ...(showsPurchasing
                          ? [
                              {
                                key: 'purchasing',
                                label: tp('purchasing.list.title'),
                                icon: ShoppingCart,
                                active: page.kind === 'purchasing',
                                onSelect: () => go({ kind: 'purchasing' }),
                              },
                            ]
                          : []),
                        ...(showsTransfers
                          ? [
                              {
                                key: 'transfers',
                                label: ti('inventory.transfer.section'),
                                icon: ArrowLeftRight,
                                active: page.kind === 'transfers',
                                ...(requestsAsked > 0
                                  ? {
                                      count: requestsAsked,
                                      countLabel: requestsAskedLabel(requestsAsked),
                                    }
                                  : {}),
                                onSelect: () => go({ kind: 'transfers' }),
                              },
                            ]
                          : []),
                        ...(showsOpname
                          ? [
                              {
                                key: 'opname',
                                label: ti('inventory.opname.section'),
                                icon: ClipboardCheck,
                                active: page.kind === 'opname',
                                onSelect: () => go({ kind: 'opname' }),
                              },
                            ]
                          : []),
                      ],
                    },
                  ]),
            // Tim: Absensi, Gaji and Karyawan; one of them alone is a single row named Tim.
            ...(teamItems.length > 1
              ? [
                  {
                    key: 'teamPlace',
                    label: t('core.nav.team'),
                    icon: UsersRound,
                    items: teamItems,
                  },
                ]
              : teamItems.map((item) => ({ ...item, label: t('core.nav.team') }))),
            // Chat is the person's own, on a visit too.
            ...(chat !== undefined && shows(placesShown, 'chat')
              ? [
                  {
                    key: 'chat',
                    label: t('auth.chat.title'),
                    icon: MessagesSquare,
                    active: page.kind === 'chat',
                    onSelect: () => go({ kind: 'chat' }),
                    ...(unreadChats > 0
                      ? {
                          count: unreadChats,
                          countLabel: t('auth.chat.unread', { count: unreadChats }),
                        }
                      : {}),
                  },
                ]
              : []),
            // Settings are this PC's store's: back there first.
            ...(visiting || practising
              ? []
              : [
                  {
                    key: 'settings',
                    label: t('core.settings.title'),
                    icon: Settings,
                    active: page.kind === 'settings',
                    onSelect: () => go({ kind: 'settings' }),
                  },
                ]),
          ]}
        />
      }
    >
      {stores === undefined ? null : <StoreBanner stores={storeSwitch} />}
      {learnPage === undefined ? null : <LearnHere page={learnPage} />}
      {page.kind === 'setup' ? (
        <DeviceSetupPage
          onDone={finishSetup}
          onOpenSetting={(section) => {
            onSetupDone?.();
            setVisit((n) => n + 1);
            setPage({ kind: 'settings', section });
          }}
        />
      ) : page.kind === 'chat' && chat !== undefined ? (
        <ChatPage
          openNonce={visit}
          onRegisterLeaveGuard={registerLeaveGuard}
          key={page.messageId ?? 'chat'}
          initialOpen={page.conversationId}
          initialFind={page.messageId}
          onReturn={
            page.messageId === undefined || assistant === undefined
              ? undefined
              : () => go({ kind: 'assistant' })
          }
          controller={chat}
          now={Date.now}
          offline={offline}
          photos={chatPhotos}
          voices={chatVoiceKit}
          videos={chatVideos}
          files={chatFiles}
          cards={chatCards}
          canAnnounce={chatAnnounces ?? repair.hasPermission(PLATFORM_PERMISSION.chatAnnounce)}
          canOversee={chatOversees ?? repair.hasPermission(PLATFORM_PERMISSION.chatReadAll)}
        />
      ) : page.kind === 'assistant' && assistant !== undefined ? (
        <AssistantPage
          key={visit}
          controls={assistant}
          summaryDay={page.summaryDay}
          toldIn={page.toldIn}
          offline={offline}
          records={
            chat === undefined
              ? chatCards
              : {
                  ...chatCards,
                  openMessage: ({ conversationId, messageId }) =>
                    go({ kind: 'chat', conversationId, messageId }),
                }
          }
          screenOpener={screenOpener(
            { hasPermission: repair.hasPermission, storeKind, visiting },
            openScreen,
          )}
          left={leftAssistant}
          photoParts={askPhotos}
          onBack={() => go(overview === undefined ? home : berandaPage)}
          draftCards={draftCards}
        />
      ) : page.kind === 'start' && showsStart ? (
        <StartPage
          tasks={sectionsOf(placesShown, 'start')}
          name={person.name}
          now={Date.now}
          reminder={
            !inBrowser && showsClock ? (
              <PayRuntimeProvider runtime={pay}>
                <ClockReminder
                  key={person.userId}
                  now={Date.now}
                  onClock={() => setClockOpen(true)}
                />
              </PayRuntimeProvider>
            ) : undefined
          }
          intakeWaiting={restoredDraft !== null}
          onJob={openStartJob}
          onOpenTicket={openTicket}
          onMine={() => openBoardOn('mine')}
          onPractice={onPractice === undefined ? undefined : openPractice}
        />
      ) : page.kind === 'beranda' && berandaPage.kind === 'beranda' && overview !== undefined ? (
        <BerandaPage
          controls={overview}
          live={{ changes: repair, offline }}
          assistant={assistant}
          onAsk={() => go({ kind: 'assistant' })}
          onOpen={openFromBeranda}
          onOpenSummary={(day) => go({ kind: 'assistant', summaryDay: day })}
          onOpenAhead={showsAhead ? () => go({ kind: 'ahead' }) : undefined}
          missedRepairs={
            settings?.staff?.tenantAdmin === true
              ? {
                  controls: settings.staff.missedRepairs,
                  onOpen: () => go({ kind: 'settings', section: 'missedRepairs' }),
                }
              : undefined
          }
          onOpenProfit={
            readableReports(repair, otherStores).includes('profit')
              ? () => jump(() => go({ kind: 'reports', report: 'profit' }))
              : undefined
          }
        />
      ) : page.kind === 'ahead' && showsAhead && overview !== undefined ? (
        <AheadPage
          controls={overview}
          live={{ changes: repair, offline }}
          onOpen={(place) => openFromBeranda(place, null, null)}
        />
      ) : page.kind === 'reports' && overview !== undefined ? (
        <ReportsPage
          key={visit}
          controls={overview}
          reports={readableReports(repair, otherStores)}
          report={page.report}
          saveFile={repair.saveFile}
          hasPermission={(id) => repair.hasPermission(id)}
          lead={page.table}
        />
      ) : page.kind === 'settings' ? (
        settingsPage
      ) : page.kind === 'parts' && showsParts ? (
        partsPage
      ) : page.kind === 'sell' && showsSale && inventory !== undefined && sales !== null ? (
        <InventoryRuntimeProvider runtime={inventory}>
          <SalesRuntimeProvider runtime={sales}>
            <SalePage
              place={{ title: tsales('sales.sell.title'), trail: [] }}
              onFillItems={fillItems}
              keeping={salesKeeping}
              receiptPrinter={saleReceipts}
              documentPrinter={documentPrinter}
              onOpenPrinterSettings={setPrinterAsked}
              sellTo={page.sellTo ?? null}
              onOpenSale={
                showsSalesRecords
                  ? (saleId, soldAt) =>
                      jump(() => go({ kind: 'salesHistory', open: { saleId, soldAt } }))
                  : undefined
              }
            />
          </SalesRuntimeProvider>
        </InventoryRuntimeProvider>
      ) : page.kind === 'quotes' && showsQuotes && sales !== null ? (
        <SalesRuntimeProvider runtime={sales}>
          <QuotesPage
            key={visit}
            quoteId={page.quoteId}
            place={{ title: tsales('sales.quotes.title'), trail: sellTrail }}
            now={Date.now}
            receiptPrinter={saleReceipts}
            documentPrinter={documentPrinter}
            onOpenPrinterSettings={setPrinterAsked}
            onSell={
              showsSale
                ? (quote) => go({ kind: 'sell', sellTo: { nonce: Date.now(), quote } })
                : undefined
            }
          />
        </SalesRuntimeProvider>
      ) : page.kind === 'salesHistory' && showsSalesRecords && sales !== null ? (
        <SalesRuntimeProvider runtime={sales}>
          <SalesHistoryPage
            key={visit}
            place={{ title: tsales('sales.history.title'), trail: sellTrail }}
            now={Date.now}
            receiptPrinter={saleReceipts}
            documentPrinter={documentPrinter}
            onOpenPrinterSettings={setPrinterAsked}
            open={page.open}
            onOpenCustomer={(customerId) => jump(() => go({ kind: 'customers', customerId }))}
            onExchange={
              showsSale
                ? (exchange) => go({ kind: 'sell', sellTo: { nonce: Date.now(), exchange } })
                : undefined
            }
          />
        </SalesRuntimeProvider>
      ) : page.kind === 'customers' && showsSalesRecords && sales !== null ? (
        <SalesRuntimeProvider runtime={sales}>
          <CustomersPage
            key={visit}
            place={{ title: tsales('sales.customerList.title'), trail: sellTrail }}
            openCustomerId={page.customerId}
            openList={page.list}
            onOpenKas={
              showsKas && !visiting
                ? (target) =>
                    jump(() =>
                      go({
                        kind: 'kas',
                        ...(target === null ? {} : { open: { nonce: Date.now(), target } }),
                      }),
                    )
                : undefined
            }
            onSell={
              showsSale
                ? (customer) => go({ kind: 'sell', sellTo: { nonce: Date.now(), customer } })
                : undefined
            }
            onOpenSale={(saleId, soldAt) =>
              jump(() => go({ kind: 'salesHistory', open: { saleId, soldAt } }))
            }
            onOpenTicket={(ticketId) => jump(() => openTicket(ticketId))}
            onNewServisan={
              showsRepair && !visiting && repairAbilities(repair.hasPermission).intake
                ? (customer) => startIntakeFrom(customerIntakeDraft(customer))
                : undefined
            }
          />
        </SalesRuntimeProvider>
      ) : page.kind === 'priceCheck' &&
        showsPriceCheck &&
        inventory !== undefined &&
        sales !== null ? (
        <InventoryRuntimeProvider runtime={inventory}>
          <SalesRuntimeProvider runtime={sales}>
            <PriceCheckPage
              place={{ title: ti('inventory.priceCheck.section'), trail: sellTrail }}
              onFillItems={fillItems}
            />
          </SalesRuntimeProvider>
        </InventoryRuntimeProvider>
      ) : page.kind === 'purchasing' &&
        showsPurchasing &&
        inventory !== undefined &&
        purchasing !== undefined ? (
        <InventoryRuntimeProvider runtime={inventory}>
          <PurchasingRuntimeProvider runtime={purchasing}>
            <OrdersPage
              key={visit}
              restock={page.restock !== undefined}
              openOrderId={page.orderId}
              openClaimsOf={page.claimsOf}
              openReturnId={page.returnId}
              openBillId={page.billId}
              openSupplierId={page.supplierId}
              newOrder={page.newOrder?.draft}
              filter={ordersFilter}
              onFilterChange={setOrdersFilter}
              place={{ title: tp('purchasing.list.title'), trail: itemsTrail }}
              openRecord={records}
            />
          </PurchasingRuntimeProvider>
        </InventoryRuntimeProvider>
      ) : page.kind === 'arrivals' &&
        showsPurchasing &&
        inventory !== undefined &&
        purchasing !== undefined ? (
        <InventoryRuntimeProvider runtime={inventory}>
          <PurchasingRuntimeProvider runtime={purchasing}>
            <ArrivalsPage
              onBack={() => setPage(home)}
              onNewOrder={() =>
                go({ kind: 'purchasing', newOrder: { nonce: Date.now(), draft: EMPTY_ORDER } })
              }
            />
          </PurchasingRuntimeProvider>
        </InventoryRuntimeProvider>
      ) : page.kind === 'transfers' && showsTransfers && inventory !== undefined ? (
        <InventoryRuntimeProvider runtime={inventory}>
          <TransfersPage
            key={visit}
            openTransferId={page.transferId}
            openRequestId={page.requestId}
            filter={transfersFilter}
            onFilterChange={setTransfersFilter}
            place={{ title: ti('inventory.transfer.section'), trail: itemsTrail }}
            printer={documentPrinter}
          />
        </InventoryRuntimeProvider>
      ) : page.kind === 'opname' && showsOpname && inventory !== undefined ? (
        <InventoryRuntimeProvider runtime={inventory}>
          <OpnamePage
            key={page.opnameId === undefined ? 'opname' : visit}
            openOpnameId={page.opnameId}
            place={{ title: ti('inventory.opname.section'), trail: itemsTrail }}
            printer={documentPrinter}
            showUnapplied={page.unapplied === true}
          />
        </InventoryRuntimeProvider>
      ) : page.kind === 'attention' && showsAttention ? (
        <AttentionPage
          key={page.openId === undefined ? 'attention' : visit}
          openId={page.openId}
          servisan={showsRepair}
          now={Date.now}
          refused={visiting ? 0 : refused}
          onOpenList={openFromAttention}
          onOpenOrder={(orderId) => {
            setOrdersFilter('done');
            jump(() => go({ kind: 'purchasing', orderId }));
          }}
          onOpenPay={
            visiting || !showsPay ? undefined : (userId) => jump(() => go({ kind: 'pay', userId }))
          }
          onOpenEntry={
            visiting
              ? undefined
              : (entry, opensTo) =>
                  jump(() =>
                    go({
                      kind: 'kas',
                      open: {
                        nonce: Date.now(),
                        target: { kind: opensTo === 'read' ? 'record' : 'void', entry },
                      },
                    }),
                  )
          }
          onOpenReport={
            visiting || overview === undefined
              ? undefined
              : ({ id, table }) => go({ kind: 'reports', report: id, table })
          }
          onOpenReturns={
            visiting
              ? undefined
              : (opened) => {
                  setOrdersFilter('returns');
                  jump(() => go({ kind: 'purchasing', ...opened }));
                }
          }
          onOpenTicket={showsRepair ? (ticketId) => jump(() => openTicket(ticketId)) : undefined}
          onOpenCustomer={
            showsSalesRecords && sales !== null
              ? (customerId) => jump(() => go({ kind: 'customers', customerId }))
              : undefined
          }
          onRecordCost={recordCost}
          onOpenSyncStatus={onOpenSyncStatus}
          onStartClaim={visiting ? undefined : startIntakeFrom}
          onOpenPart={
            openPartPage === undefined ? undefined : (itemId) => jump(() => openPartPage(itemId))
          }
          visiting={visiting}
          heldWork={settings.staff?.heldWork === undefined ? undefined : heldWork}
          browsers={
            visiting || settings.devices === undefined
              ? undefined
              : {
                  waiting: waitingBrowsers,
                  onOpen: () => go({ kind: 'settings', section: 'devices' }),
                }
          }
          setup={
            visiting
              ? undefined
              : {
                  port: {
                    places,
                    staff:
                      settings.staff === undefined
                        ? undefined
                        : {
                            actor: {
                              userId: person.userId,
                              tenantAdmin: settings.staff.tenantAdmin,
                            },
                            canSetLimits: settings.staff.canSetLimits,
                            load: settings.staff.load,
                          },
                  },
                  onOpen: openSetupStep,
                }
          }
          notice={visiting ? undefined : <BrowserAlertsOffer alerts={settings.browserAlerts} />}
        />
      ) : page.kind === 'bookings' ? (
        <BookingsPage
          key={visit}
          bookingId={page.bookingId}
          trail={repairTrail}
          now={Date.now}
          onArrive={visiting ? undefined : startIntakeFrom}
          onOpenTicket={openTicket}
        />
      ) : page.kind === 'prices' ? (
        <PricesPage trail={repairTrail} onRegisterLeaveGuard={registerLeaveGuard} now={Date.now} />
      ) : page.kind === 'kas' && showsKas ? (
        <KasPage
          now={Date.now}
          cartsLeft={cartsLeft(salesKeeping?.restored ?? null)}
          onOpenSell={showsSale ? () => go({ kind: 'sell' }) : undefined}
          beforeBolusi={canUseOpeningKit(repair) ? <OpeningKitPanel /> : undefined}
          open={page.open}
          visiting={visiting}
          onPositions={landsOnKas || page.positions !== undefined}
          beforeBolusiFirst={page.positions === 'beforeBolusi'}
          openDocument={records}
          printer={documentPrinter}
        />
      ) : page.kind === 'pay' && showsPay && pay !== null ? (
        <PayRuntimeProvider runtime={pay}>
          <GajiPage
            key={page.userId ?? 'all'}
            now={Date.now}
            openUserId={page.userId}
            place={{ title: tpay('pay.place.title'), trail: teamTrail }}
          />
        </PayRuntimeProvider>
      ) : page.kind === 'attendance' && showsAttendance && pay !== null ? (
        <PayRuntimeProvider runtime={pay}>
          <AttendancePage now={Date.now} trail={teamTrail} />
        </PayRuntimeProvider>
      ) : page.kind === 'schedule' && showsSchedule && pay !== null ? (
        <PayRuntimeProvider runtime={pay}>
          <WeekPage now={Date.now} trail={teamTrail} />
        </PayRuntimeProvider>
      ) : page.kind === 'audit' && showsAudit && settings?.staff !== undefined ? (
        <AuditPage
          key={page.record?.id ?? 'all'}
          read={settings.staff.auditLog}
          now={Date.now}
          trail={page.record === undefined ? teamTrail : undefined}
          record={page.record}
          onBack={page.back === undefined ? undefined : () => go(page.back!)}
        />
      ) : page.kind === 'team' && showsStaff && settings !== undefined ? (
        <SettingsPage
          key={page.page ?? 'staff'}
          scope="staff"
          initialPage={page.page}
          trail={teamTrail}
          person={person}
          access={settings}
          places={places}
          onRegisterLeaveGuard={registerLeaveGuard}
        />
      ) : page.kind === 'check' ? (
        <PhoneCheckPage
          onCancel={() => setPage({ kind: 'board' })}
          onDone={(missing) => {
            // Back on the board, on the phones the check did not find, or on all of them.
            setFilters(boardFilters(readerAbilities(repair), missing > 0 ? 'missing' : 'inStore'));
            setPage({ kind: 'board' });
          }}
          onRegisterLeaveGuard={registerLeaveGuard}
        />
      ) : page.kind === 'intake' ? (
        <IntakePage
          // Started from a claim or a booking; kept like any intake, it survives a lock or a visit to
          // another section and reopens as the intake in progress.
          key={
            page.from === undefined
              ? 'intake'
              : `from:${page.from.ticketId ?? page.from.bookingId ?? page.from.claimOf?.ticketId ?? ''}`
          }
          now={Date.now}
          restoredDraft={page.from ?? restoredDraft}
          prefilled={page.from !== undefined}
          startedBy={page.from === undefined ? startedBy : null}
          onDraftChange={keepDraft}
          onOpened={(ticketId) => {
            keepDraft(null);
            setSelectedTicketId(ticketId);
            setJustOpenedTicketId(ticketId);
            setOpenedTicketId(ticketId);
            // Out of a search or a filter it does not match, so the list shows it.
            setFilters(onQueue(filters, filters.view));
            setPage({ kind: 'board' });
          }}
          // The intake waits on this computer meanwhile, and the board offers to carry on with it.
          onOpenTicket={(ticketId) => {
            setSelectedTicketId(ticketId);
            setPage({ kind: 'board' });
          }}
          onCancel={() => setPage(page.returns === true ? home : { kind: 'board' })}
        />
      ) : !showsRepair ? (
        // At a Gudang, a page this person may not open shows their first place instead.
        (partsPage ?? settingsPage)
      ) : (
        <RepairBoardPage
          selectedTicketId={selectedTicketId}
          onSelectTicket={selectTicket}
          justOpenedTicketId={justOpenedTicketId}
          openedTicketId={openedTicketId}
          onOpenedShown={() => setOpenedTicketId(null)}
          filters={filters}
          onFiltersChange={setFilters}
          onNewIntake={() => setPage({ kind: 'intake' })}
          waitingDraft={
            restoredDraft === null || visiting
              ? null
              : restoredDraft.claimOf === null
                ? 'intake'
                : 'claim'
          }
          onStartClaim={startIntakeFrom}
          onTakeStoreJob={visiting ? undefined : startIntakeFrom}
          onOpenPart={openPartPage}
          onRecordCost={recordCost}
          onOpenSyncStatus={onOpenSyncStatus}
          onCheckPhones={() => setPage({ kind: 'check' })}
        />
      )}
      <ConfirmDialog
        open={intakeAsked !== null}
        title={tn(replaceText.title)}
        message={tn('repair.warrantyClaim.replaceMessage')}
        confirmLabel={tn(replaceText.confirm)}
        cancelLabel={t('core.action.back')}
        closeLabel={t('core.action.close')}
        destructive
        onConfirm={() => {
          if (intakeAsked !== null) setPage({ kind: 'intake', from: intakeAsked });
          setIntakeAsked(null);
        }}
        onCancel={() => setIntakeAsked(null)}
        testId="desktop.claimReplacesIntake"
      />
      <PrintersDialog printer={printerAsked} onClose={() => setPrinterAsked(null)} />
      {ownPayOpen && pay !== null ? (
        <PayRuntimeProvider runtime={pay}>
          <ForgottenWhenHidden>
            <OwnPayDialog now={Date.now} onClose={() => setOwnPayOpen(false)} />
          </ForgottenWhenHidden>
        </PayRuntimeProvider>
      ) : null}
      {photoOpen && photoCapture !== undefined ? (
        <PersonPhotoDialog
          person={person}
          capture={photoCapture}
          onClose={() => setPhotoOpen(false)}
        />
      ) : null}
      {clockOpen && showsClock && pay !== null ? (
        <PayRuntimeProvider runtime={pay}>
          <ClockDialog now={Date.now} onClose={() => setClockOpen(false)} />
        </PayRuntimeProvider>
      ) : null}
    </AppShell>
  );
  // Asked once a day of whoever signs in here without having clocked in, after this PC's setup; then,
  // once, Latihan. Beside the shell, whose page starts over at every move: an answer given is not
  // asked for again on the next page.
  const asks =
    clockOpen || page.kind === 'setup' ? null : !inBrowser && showsClock && pay !== null ? (
      <PayRuntimeProvider runtime={pay}>
        <ClockAsk
          key={person.userId}
          now={Date.now}
          onClock={() => setClockOpen(true)}
          next={practiceOffer}
        />
      </PayRuntimeProvider>
    ) : (
      practiceOffer
    );
  return (
    <MoneyRuntimeProvider runtime={money}>
      <OpenFirstProvider enabled={!practising && !visiting} now={Date.now}>
        <RecordHistoryProvider open={openHistory}>
          <RecordOpenerProvider value={records}>
            <ToastHost
              key={person.userId}
              place={toastPlace(page, selectedTicketId)}
              collapsed={collapsed}
            >
              <AnsweredRequests
                runtime={repair}
                userId={person.userId}
                opener={records}
                tapped={answerTap}
                onTapped={() => setAnswerTap(null)}
                onTold={(requestId) =>
                  setAnswers(({ count }) => ({ count: count + 1, latest: { requestId } }))
                }
              />
              <LearnHereProvider
                start={practiceStart}
                port={repair.conflicts}
                onPractice={
                  onPractice === undefined ? undefined : (start) => leave(() => onPractice(start))
                }
              >
                {shell}
              </LearnHereProvider>
              {asks}
            </ToastHost>
          </RecordOpenerProvider>
        </RecordHistoryProvider>
      </OpenFirstProvider>
    </MoneyRuntimeProvider>
  );
}

function PersonMenu({
  person,
  header,
  items,
}: {
  readonly person: CounterPerson;
  readonly header?: ReactNode;
  readonly items: readonly MenuItem[];
}): React.JSX.Element {
  // The bar gives the face and, when there is room, the name; the menu says who in full, with roles.
  return (
    <Menu
      align="end"
      tooltip={{ label: person.name, side: 'bottom' }}
      header={
        <span className="flex max-w-64 flex-col gap-2">
          <span className="flex flex-col">
            <span className="break-words text-body font-semibold text-text">{person.name}</span>
            {person.role === '' ? null : (
              <span className="break-words text-small font-normal text-text-muted">
                {person.role}
              </span>
            )}
          </span>
          {header}
        </span>
      }
      items={items}
      trigger={
        <button
          type="button"
          aria-label={t('core.account.menu')}
          data-testid="desktop.person"
          className={`${BAR_CONTROL} pl-1`}
        >
          <Avatar userId={person.userId} name={person.name} size={28} />
          <span className="hidden max-w-40 min-w-0 font-semibold text-chrome-text @min-[56rem]:block">
            <OverflowText text={person.name} />
          </span>
          <ChevronDown size={14} aria-hidden className="shrink-0" />
        </button>
      }
    />
  );
}

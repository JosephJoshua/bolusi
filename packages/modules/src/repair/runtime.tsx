// The repair screens' runtime port (04 §7), the same pattern as notes: screens (phone and counter PC) read and write
// through a small typed port the platform binds, never the database or the op log. The commands and
// queries come straight from the module through `ModulePort`, so a new command needs no new wiring.
import type { CustomerReply, StoreHours } from '@bolusi/schemas';

import type { AutomaticStatus, AutomaticStatusOutcome } from './automatic-status.js';
import type { CustomerRepliesReader } from './customer-replies.js';
import type { WhatsAppNumberPort } from './whatsapp-number.js';
import type { HandoverPhotoAnswer } from './handover-photo.js';
import type { PriceListReadOutcome } from './price-read.js';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';

import {
  DRAWER_PULSE,
  type ModulePort,
  type PaperSettings,
  type PrintDocument,
  type ReceiptWidth,
} from '@bolusi/core';

import type { IntakeOptionSettings } from './intake-options.js';
import type { DeviceModelPhoto } from './device-models.js';
import type { CancelFees, PrintSettings, StoreMessages, TicketSummaryRow } from './queries.js';
import { PAST_REPAIRS_LIMIT, otherRepairs } from './customer-repairs.js';
import { dayClock, type ReminderSettings } from './reminders.js';
import type { ApprovalsPort } from '../approvals/runtime.js';
import type { InventoryRuntime } from '../inventory/runtime.js';
import type { PurchasingRuntime } from '../purchasing/runtime.js';
import type { PayPort, PayRuntime } from '../pay/runtime.js';
import { OPENING_BON_DOCUMENT_KIND, SALES_DOCUMENT_KIND } from '../sales/constants.js';
import { tsales } from '../sales/i18n.js';
import type { KtpReader } from '../sales/ktp.js';
import { DEPOSIT_DOCUMENT_KIND } from '../money/constants.js';
import { PAY_PERMISSION } from '../pay/constants.js';
import type { SalesPort, SalesRuntime } from '../sales/runtime.js';
import { useCashDrawerOf, type CashDrawer, type DrawerHere } from '../money/drawers.js';
import type { ConflictsPort } from '../money/count-changes.js';
import type { MoneyPort, MoneyRuntime } from '../money/runtime.js';
import { DEPOSIT_METHOD, NO_METHOD, type PaymentDeposit } from '../money/payment-entry.js';
import { methodsByHand, useXenditMethods, type MethodsByHand } from '../money/qris-hooks.js';
import type { PaymentAccountRow } from '../money/queries.js';
import type { HandoverQris } from './handover-payment.js';
import { REPAIR_DOCUMENT_KIND } from './money-document.js';
import { NO_HOURS_SET, currentHours, type StoreHoursRecord } from './store-hours.js';
import type { repairModule } from './manifest.js';
import { ShopWordsProvider, type SearchWordsPort } from '../screen-kit/shop-words.js';
import { DownloadProvider, downloadsFor, type SaveFile } from '../screen-kit/download.js';
import {
  createRuntimeContext,
  useLiveQuery,
  type CapturedMedia,
  useThumbnailState,
  useTick,
  type EntitySyncStatuses,
  type LiveSource,
  type LocationAccess,
  type PhotoCapture,
  type ScanCode,
  type QueryState,
  type SignatureCapture,
  type ThumbnailLoader,
  type ThumbnailRef,
  type ThumbnailState,
  type VideoCapture,
  type VideoMediaRef,
  type VideoPlayback,
} from '../screen-kit/index.js';

/**
 * A slip ready to leave the app: a self-contained HTML page for paper of this size, and the document
 * it was drawn from, for a printer that takes text (a dot-matrix gets it as ESC/P).
 */
export interface SlipOutput {
  readonly html: string;
  readonly document: PrintDocument;
  /** Names the print job and the PDF file. */
  readonly jobName: string;
  readonly paper: PaperSettings;
}

/**
 * Why a print did not go out: no printer picked yet, the picked one is gone, it refused the job,
 * the job still waits in the PC's print queue and comes out once the printer is ready, or the
 * phone's print dialog or PDF never got ready (the system's print call hung).
 */
export type PrinterProblemReason =
  | 'noPrinter'
  | 'printerMissing'
  | 'failed'
  | 'waiting'
  | 'stuck'
  /** A phone's Bluetooth is off, or Bolusi may not use it. */
  | 'bluetoothOff'
  /** An older Android looks for printers only with Lokasi on and allowed. */
  | 'locationOff';

/** Thrown by `RepairPrinting.output` when the printer did not take the job. */
export class PrinterProblem extends Error {
  override readonly name = 'PrinterProblem';
  constructor(readonly reason: PrinterProblemReason) {
    super(`print: ${reason}`);
  }
}

/** A printer installed on this device, as its system names it. */
export interface DevicePrinter {
  /** The system's own name, which jobs are sent to. */
  readonly name: string;
  readonly label: string;
}

/**
 * The printers of a device that sends slips straight to one (the counter PC). Picked once in
 * Settings, like the paper; a phone has none of this and prints through the system dialog.
 */
export interface DevicePrinters {
  list(): Promise<readonly DevicePrinter[]>;
  /** The chosen printer's name; null before anyone picks one. */
  chosen(): Promise<string | null>;
  choose(name: string): Promise<void>;
}

/** A receipt ready to leave the app: the printer's bytes and the same receipt as a page. */
export interface ReceiptJob {
  /** ESC/POS bytes for a receipt printer. */
  readonly bytes: Uint8Array;
  /** The same rows as a page the width of the roll, for a print dialog. */
  readonly html: string;
  readonly jobName: string;
  readonly widthMm: ReceiptWidth;
  /** About how long the receipt is, for a dialog that wants a page height. */
  readonly heightMm: number;
}

/**
 * Where this device's receipts go: the counter PC's receipt printer, picked in Settings with its
 * roll, or the phone's print dialog.
 */
export interface ReceiptOutput {
  /** The roll this device prints on. */
  width(): Promise<ReceiptWidth>;
  /** Rejects with `PrinterProblem` when the printer is the reason it did not print. */
  print(job: ReceiptJob): Promise<'done' | 'cancelled' | 'unconfirmed'>;
  /**
   * Present where receipts go straight to a printer picked in Settings: the PC's installed
   * printers, or a phone's Bluetooth printer.
   */
  readonly printers?:
    | {
        /**
         * The receipt printers this device can reach, when not its installed ones (a phone's
         * Bluetooth printers nearby).
         */
        list?(): Promise<readonly DevicePrinter[]>;
        chosen(): Promise<string | null>;
        choose(name: string | null): Promise<void>;
        setWidth(width: ReceiptWidth): Promise<void>;
        /** Whether cash paid by or given back to a customer opens the drawer wired to this printer; off until turned on. */
        opensDrawer(): Promise<boolean>;
        setOpensDrawer(on: boolean): Promise<void>;
        /** Sends the drawer's pulse to the picked printer. */
        pulseDrawer(bytes: Uint8Array, jobName: string): Promise<void>;
      }
    | undefined;
}

/** Decoded pixels of a picture, for turning a logo into dot-matrix dots. */
export interface DecodedImage {
  readonly rgba: Uint8Array | Uint8ClampedArray;
  readonly width: number;
  readonly height: number;
}

/**
 * What printing a slip needs from the platform (core `print`). The phone prints through the system
 * dialog or shares a PDF; the counter PC prints on its chosen printer, in text mode on a dot-matrix.
 */
export interface RepairPrinting {
  /** The store's name as enrolled, printed when the owner has not set another. */
  storeName(): Promise<string>;
  /** The paper this device last printed on; null before the first print. */
  readPaper(): Promise<PaperSettings | null>;
  writePaper(paper: PaperSettings): Promise<void>;
  /**
   * Hand the page to the system print dialog or the chosen printer, or share it as a PDF. A failure
   * rejects, with `PrinterProblem` when the printer is the reason. `unconfirmed` is a dialog that
   * cannot say whether it printed (Android): the screen asks.
   */
  output(slip: SlipOutput, how: 'print' | 'share'): Promise<'done' | 'cancelled' | 'unconfirmed'>;
  /** A verified picture (the logo, a signature) as a `data:` URI; null when it is not here yet. */
  imageDataUri(ref: ThumbnailRef): Promise<string | null>;
  /** Present where slips go straight to a printer picked in Settings. */
  readonly printers?: DevicePrinters | undefined;
  /**
   * Pixels of a `data:` URI picture; present where a dot-matrix can print the store's logo. Null
   * when it cannot be decoded, and the slip prints without it.
   */
  readonly decodeImage?: ((dataUri: string) => Promise<DecodedImage | null>) | undefined;
  /** Present where this device prints sale receipts. */
  readonly receipt?: ReceiptOutput | undefined;
}

/** A colleague who can work repairs here, for the "assign to" picker. */
export interface RepairTechnician {
  readonly id: string;
  readonly name: string;
}

export interface RepairRuntime extends ModulePort<typeof repairModule>, LiveSource {
  /** The money ledger: payment methods, a servisan's payments, and taking money at handover. */
  readonly money: MoneyPort;
  /** Approval requests: asking an owner for a discount or a cancel, and answering them. */
  readonly approvals: ApprovalsPort;
  /** What the server flagged for an owner to check (a cash record that changed a count). */
  readonly conflicts?: ConflictsPort | undefined;
  /** The owner's own search words, which every search on this device uses. */
  readonly searchWords: SearchWordsPort;
  /** Op sync statuses per ticket id (design-system §3.5); an absent ticket is all-synced. */
  ticketSyncStatuses(ticketIds: readonly string[]): Promise<EntitySyncStatuses>;
  /** Active colleagues who hold `repair.work` in this store, by name. */
  technicians(): Promise<readonly RepairTechnician[]>;
  readonly capturePhoto: PhotoCapture;
  /**
   * Ask the server to hold a handover photo just taken against the servisan's intake photo
   * (docs/ai.md, "Handover photo check"). `notYet` while the photo has not uploaded; null when
   * there is no answer to give (no connection to AI, no intake photo). Absent ⇒ never asked.
   */
  readonly checkHandoverPhoto?:
    ((ticketId: string, mediaId: string) => Promise<HandoverPhotoAnswer>) | undefined;
  /** Ask the server to read a photo of the shop's own price list (docs/ai.md); absent ⇒ none is read. */
  readonly readPriceList?: ((mediaId: string) => Promise<PriceListReadOutcome>) | undefined;
  /** Ask the server for this store's WhatsApp number and this month's cost; absent ⇒ unknown. */
  readonly automaticStatus?: (() => Promise<AutomaticStatusOutcome>) | undefined;
  /** Ask the server what a servisan's customer wrote back on WhatsApp; absent ⇒ none is shown. */
  readonly customerReplies?: CustomerRepliesReader | undefined;
  /** Linking this store's WhatsApp number, for the main owner; absent ⇒ it cannot be done here. */
  readonly whatsAppNumber?: WhatsAppNumberPort | undefined;
  /**
   * Where the device is, asked for in context ("Absen"). Absent ⇒ this device has no location (a
   * PC), and clocks are recorded without one.
   */
  readonly location?: LocationAccess | undefined;
  readonly captureSignature: SignatureCapture;
  readonly loadThumbnail: ThumbnailLoader;
  /**
   * A catalog photo of a phone model, downloaded the first time it is shown and cached. Resolves
   * null when it cannot be had now (offline, not on the server): the screen shows no picture.
   */
  readonly loadModelPhoto: (photo: DeviceModelPhoto) => Promise<string | null>;
  /**
   * The site that serves customers' status pages: the server this device syncs with, which serves
   * the web app too. Slips print the link under it and the counter sends it on WhatsApp; null where
   * there is no server (a demo), and no link is offered.
   */
  readonly statusSite: string | null;
  /**
   * Hand one photo to the platform to save or send (the share sheet on a phone, a download on the
   * web). Absent ⇒ this build cannot, and the photo viewer shows no share button.
   */
  readonly sharePhoto?: ((ref: ThumbnailRef) => Promise<'done' | 'failed'>) | undefined;
  /**
   * Hand a file to the platform ("Unduh Excel"): a download on the PC, the share sheet on a phone.
   * Absent ⇒ this build cannot, and no list offers a download.
   */
  readonly saveFile?: SaveFile | undefined;
  /**
   * Read a barcode or QR code with the camera (`imei-scan.tsx`): the code read, or null when the
   * person backed out. Absent ⇒ this device has no camera scanner, and the IMEI field offers none.
   */
  readonly scanCode?: ScanCode | undefined;
  /** Record the customer's ownership video. Absent ⇒ this device cannot (a PC with no webcam). */
  readonly recordVideo?: VideoCapture | undefined;
  /** Play a stored clip. Absent ⇒ this build cannot, and the clip shows without a play button. */
  readonly playVideo?: VideoPlayback | undefined;
  /** Whether a clip taken here is still kept: a restored intake draft can outlive its video. */
  readonly videoKept?: ((ref: VideoMediaRef) => Promise<boolean>) | undefined;
  /** Pick a picture from the device's gallery (a photo, the store logo). Absent ⇒ this build cannot. */
  readonly pickPhoto?: PhotoCapture | undefined;
  /** Keeps a picture pasted into the page as one picked from the files is. Absent ⇒ none is. */
  readonly keepPhoto?: ((picture: Blob) => Promise<CapturedMedia>) | undefined;
  /** Reads the NIK and name off a KTP just photographed. Absent ⇒ both are typed. */
  readonly readKtp?: KtpReader | undefined;
  /** Absent ⇒ this build cannot print, and no print action shows. */
  readonly printing?: RepairPrinting | undefined;
  /** The parts a servisan draws on. Absent ⇒ this build has no stock, and no parts section shows. */
  readonly inventory?: InventoryRuntime | undefined;
  /** Orders to suppliers ("Belanja"). Absent ⇒ this build does no purchasing. */
  readonly purchasing?: PurchasingRuntime | undefined;
  /** Salaries, commission and kasbon ("Gaji" under Kas). Absent ⇒ this build has no pay. */
  readonly pay?: PayPort | undefined;
  /** Price categories and what each customer buys at. Absent ⇒ this build does not sell goods. */
  readonly sales?: SalesPort | undefined;
  /** The app's client diagnostics log (`@bolusi/device` `consoleDiagnostics`), for what fails quietly. */
  readonly diagnostics: RepairDiagnostics;
}

/** Where a failure that the screen carries on past is written down. */
export interface RepairDiagnostics {
  warn(message: string, meta?: Record<string, unknown>): void;
}

const RepairRuntimeContext = createRuntimeContext<RepairRuntime>('repair');

export function RepairRuntimeProvider({
  runtime,
  children,
}: {
  readonly runtime: RepairRuntime;
  readonly children: ReactNode;
}): React.JSX.Element {
  return (
    <RepairRuntimeContext.Provider runtime={runtime}>
      <ShopWordsProvider port={runtime.searchWords}>
        <DownloadProvider save={downloadsFor(runtime.saveFile, (id) => runtime.hasPermission(id))}>
          {children}
        </DownloadProvider>
      </ShopWordsProvider>
    </RepairRuntimeContext.Provider>
  );
}

export const useRepairRuntime = RepairRuntimeContext.useRuntime;

/** A repair read kept live across local and pulled changes (04 §7). */
export function useRepairQuery<TData>(
  run: (runtime: RepairRuntime) => Promise<TData>,
  key: string,
): QueryState<TData> {
  return useLiveQuery(useRepairRuntime(), run, key);
}

export function useRepairThumbnail(ref: ThumbnailRef | null): ThumbnailState {
  return useThumbnailState(useRepairRuntime().loadThumbnail, ref);
}

/** This store's cancellation fees; `reloadKey` re-reads them after a failed load. */
export function useCancelFees(reloadKey = 0): QueryState<CancelFees> {
  return useRepairQuery(
    async (rt) => (await rt.query('cancelFees', {})).rows[0]!,
    `cancelFees:${String(reloadKey)}`,
  );
}

/** What this store's slips print besides the servisan; `reloadKey` re-reads after a failed load. */
export function usePrintSettings(reloadKey = 0): QueryState<PrintSettings> {
  return useRepairQuery(
    async (rt) => (await rt.query('printSettings', {})).rows[0]!,
    `printSettings:${String(reloadKey)}`,
  );
}

/** After how many days this store flags a phone nobody collected; `reloadKey` re-reads after a failure. */
export function useUncollectedLimit(reloadKey = 0): QueryState<{ readonly days: number }> {
  return useRepairQuery(
    async (rt) => (await rt.query('uncollectedDays', {})).rows[0]!,
    `uncollectedDays:${String(reloadKey)}`,
  );
}

/** After how many days this store's unfinished servisan is late; `reloadKey` re-reads after a failure. */
export function useLateLimit(reloadKey = 0): QueryState<{ readonly days: number }> {
  return useRepairQuery(
    async (rt) => (await rt.query('lateDays', {})).rows[0]!,
    `lateDays:${String(reloadKey)}`,
  );
}

/** Everything the store recorded of its opening hours; `reloadKey` re-reads after a failure. */
export function useStoreHoursRecord(reloadKey = 0): QueryState<StoreHoursRecord> {
  return useRepairQuery(
    async (rt) => (await rt.query('storeHours', {})).rows[0]!,
    `storeHours:${String(reloadKey)}`,
  );
}

/** When the store is open now and from now on; every day 08.00 to 22.00 until that is read. */
export function useStoreHours(): StoreHours {
  const read = useStoreHoursRecord();
  return useMemo(() => currentHours(read.status === 'ready' ? read.data : NO_HOURS_SET), [read]);
}

/** Whether this store sends automatic WhatsApp messages; `reloadKey` re-reads after a failure. */
export function useStoreMessages(reloadKey = 0): QueryState<StoreMessages> {
  return useRepairQuery(
    async (rt) => (await rt.query('storeMessages', {})).rows[0]!,
    `storeMessages:${String(reloadKey)}`,
  );
}

/** The store's WhatsApp number and this month's cost, asked of the server once per opening. */
export function useAutomaticStatus(): AutomaticStatus {
  const { automaticStatus } = useRepairRuntime();
  const [status, setStatus] = useState<AutomaticStatus>({ kind: 'loading' });
  useEffect(() => {
    let live = true;
    void (automaticStatus?.() ?? Promise.resolve({ kind: 'unavailable' as const }))
      .catch(() => ({ kind: 'unavailable' as const }))
      .then((next) => {
        if (live) setStatus(next);
      });
    return () => {
      live = false;
    };
  }, [automaticStatus]);
  return status;
}

/** How often an open servisan asks for new replies. */
const REPLIES_EVERY_MS = 60_000;

/**
 * What a servisan's customer wrote back, asked of the server on opening and each minute after; empty
 * until known. One failed asking keeps what was read before.
 */
export function useCustomerReplies(ticketId: string, asks: boolean): readonly CustomerReply[] {
  const { customerReplies } = useRepairRuntime();
  const minute = useTick(REPLIES_EVERY_MS);
  const [read, setRead] = useState<{
    readonly ticketId: string;
    readonly replies: readonly CustomerReply[];
  } | null>(null);
  useEffect(() => {
    if (!asks || customerReplies === undefined) return undefined;
    let live = true;
    void customerReplies(ticketId)
      .catch(() => null)
      .then((replies) => {
        if (live && replies !== null) setRead({ ticketId, replies });
      });
    return () => {
      live = false;
    };
  }, [asks, customerReplies, ticketId, minute]);
  return asks && read?.ticketId === ticketId ? read.replies : [];
}

/** Whether intake asks and servisan show automatic messages here; false until known. */
export function useSendsMessages(): boolean {
  const settings = useStoreMessages();
  return settings.status === 'ready' && settings.data.sends;
}

/** When this store reminds customers; `reloadKey` re-reads them after a failure. */
export function useReminderSettings(reloadKey = 0): QueryState<ReminderSettings> {
  return useRepairQuery(
    async (rt) => (await rt.query('reminderSettings', {})).rows[0]!,
    `reminderSettings:${String(reloadKey)}`,
  );
}

/**
 * The store's review link when this servisan's customer is due a review ask today, else null: the
 * same test as the "Minta ulasan" list (the days after pickup, the two-week window, and no ask on
 * any of the customer's servisan), so the page offers the ask exactly when the list holds it.
 */
export function useDueReviewLink(ticketId: string, now: number): string | null {
  const settings = useReminderSettings();
  const ready = settings.status === 'ready' ? settings.data : null;
  const link = ready?.reviewLink ?? null;
  const days = ready?.reviewDays ?? 0;
  const clock = dayClock(now);
  const due = useRepairQuery(
    async (rt) =>
      link !== null &&
      (
        await rt.query('listTickets', {
          filter: { ids: [ticketId], reviewDue: { days, ...clock } },
          limit: 1,
        })
      ).rows.length > 0,
    `reviewDue:${ticketId}:${String(link)}:${String(days)}:${String(clock.today)}`,
  );
  return due.status === 'ready' && due.data ? link : null;
}

/** The customer's other servisan in this store, newest first. */
export function useCustomerRepairs(
  customerId: string,
  ticketId: string,
): QueryState<readonly TicketSummaryRow[]> {
  return useRepairQuery(async (rt) => {
    // Every page, so "Tampilkan semua" lists and counts them all, however regular the customer.
    let rows: readonly TicketSummaryRow[] = [];
    let cursor: string | null = null;
    do {
      const page: {
        readonly rows: readonly TicketSummaryRow[];
        readonly nextCursor: string | null;
      } = await rt.query('listTickets', {
        filter: { customerId },
        limit: PAST_REPAIRS_LIMIT,
        ...(cursor === null ? {} : { cursor }),
      });
      rows = [...rows, ...page.rows];
      cursor = page.nextCursor;
    } while (cursor !== null);
    return otherRepairs(rows, ticketId);
  }, `customerRepairs:${customerId}:${ticketId}`);
}

/**
 * The name customers know this store by, for a message to them: the slips' header name, else the
 * store's enrolled name. Null while it loads, or when this build knows neither.
 */
export function useStoreDisplayName(): string | null {
  const name = useRepairQuery(
    async (rt) =>
      (await rt.query('printSettings', {})).rows[0]!.name ??
      (await rt.printing?.storeName()) ??
      null,
    'storeDisplayName',
  );
  return name.status === 'ready' ? name.data : null;
}

/** The enrolled store's name, which slips print while the owner leaves theirs empty. */
export function usePrintStoreName(): string {
  const printing = useRepairRuntime().printing;
  const [name, setName] = useState('');
  useEffect(() => {
    let live = true;
    void printing?.storeName().then((loaded) => {
      if (live) setName(loaded);
    });
    return () => {
      live = false;
    };
  }, [printing]);
  return name;
}

/** The franchise's intake lists and this store's hidden items, kept live as either syncs in. */
export function useIntakeOptionSettings(reloadKey = 0): QueryState<IntakeOptionSettings> {
  return useRepairQuery(
    async (rt) => (await rt.query('intakeOptionSettings', {})).rows[0]!,
    `intakeOptionSettings:${String(reloadKey)}`,
  );
}

const NO_ACCOUNTS: readonly PaymentAccountRow[] = [];

/** The drawer this device takes cash into, as Kas has it: a servisan's cash goes there. */
export function useRepairCashDrawer(): CashDrawer {
  const runtime = useRepairRuntime();
  const drawers = useRepairQuery(
    async (rt) => (await rt.money.query('drawers', {})).rows,
    'drawers',
  );
  return useCashDrawerOf(runtime.money.drawerChoice, drawers);
}

/**
 * The store's payment methods besides cash, live; null while they load, so a method picked before
 * (a restored draft's) is not taken for cash. If they cannot be read, cash stands alone.
 */
export function usePaymentAccounts(): readonly PaymentAccountRow[] | null {
  const accounts = useRepairQuery(
    async (rt) => (await rt.money.query('paymentAccounts', {})).rows,
    'paymentAccounts',
  );
  if (accounts.status === 'ready') return accounts.data;
  return accounts.status === 'error' ? NO_ACCOUNTS : null;
}

/** The same methods for a DP taken before its servisan is saved, which no QR can be shown for. */
export function useMethodsByHand(accounts: readonly PaymentAccountRow[] | null): MethodsByHand {
  return methodsByHand(accounts ?? NO_ACCOUNTS, useXenditMethods(useRepairRuntime().money.qris));
}

/**
 * QRIS at a servisan's handover: the port, the servisan as the ledger names it (null until its
 * number is known), and the ids of the payments the ledger already holds for it, so a QR payment
 * that synced in is no longer counted as on its way.
 */
export function useTicketQris(ticketId: string, ticketNumber: string | null): HandoverQris {
  const runtime = useRepairRuntime();
  const entries = useRepairQuery(
    async (rt) =>
      (await rt.money.query('documentMoney', { kind: REPAIR_DOCUMENT_KIND, id: ticketId })).rows[0]
        ?.entries ?? [],
    `documentMoney:${ticketId}`,
  );
  const recorded = useMemo(
    () => (entries.status === 'ready' ? new Set(entries.data.map((entry) => entry.id)) : null),
    [entries],
  );
  return {
    port: runtime.money.qris,
    document:
      ticketNumber === null
        ? null
        : { kind: REPAIR_DOCUMENT_KIND, id: ticketId, label: ticketNumber },
    recorded,
    newId: () => runtime.money.newId(),
  };
}

/** What a customer has left with this store ("Titipan"), to pay their servisan from. */
export function useCustomerDeposit(customerId: string | null): PaymentDeposit | null {
  const query = useRepairQuery(
    async (rt) =>
      customerId === null
        ? null
        : ((await rt.money.query('customerDeposit', { customerId })).rows[0] ?? null),
    `customerDeposit:${customerId ?? ''}`,
  );
  return query.status === 'ready' ? query.data : null;
}

/** What the customer's deposit has paid on a servisan so far: a DP fix puts it back first. */
export function usePaidFromDeposit(ticketId: string): number {
  const query = useRepairQuery(
    async (rt) =>
      (
        (await rt.money.query('documentMoney', { kind: REPAIR_DOCUMENT_KIND, id: ticketId }))
          .rows[0]?.entries ?? []
      )
        .filter(
          (entry) =>
            entry.kind === 'payment_received' &&
            entry.voidedAt === null &&
            entry.account === DEPOSIT_METHOD,
        )
        .reduce((sum, entry) => sum + entry.amount, 0),
    `paidFromDeposit:${ticketId}`,
  );
  return query.status === 'ready' ? query.data : 0;
}

export interface PaymentMethodChoice {
  readonly account: string;
  readonly reference: string;
}

/**
 * The method a down payment step records through: none for a new DP until it is picked (cash where
 * that is all the store takes); for a correction, the one the DP came in by, until another is picked.
 */
export function useDownPaymentMethod(
  ticketId: string,
  mode: 'record' | 'correct',
): readonly [
  PaymentMethodChoice,
  (method: PaymentMethodChoice) => void,
  /** The account the DP came in by; null while recording one. */
  string | null,
] {
  const [picked, setPicked] = useState<PaymentMethodChoice | null>(null);
  const original = useRepairQuery(async (rt): Promise<PaymentMethodChoice | null> => {
    if (mode === 'record') return null;
    const money = (
      await rt.money.query('documentMoney', { kind: REPAIR_DOCUMENT_KIND, id: ticketId })
    ).rows[0];
    const first = money?.entries.find(
      (entry) => entry.kind === 'payment_received' && entry.voidedAt === null,
    );
    return first?.account == null
      ? null
      : { account: first.account, reference: first.reference ?? '' };
  }, `downPaymentMethod:${ticketId}:${mode}`);
  const fallback = original.status === 'ready' ? original.data : null;
  return [
    picked ?? fallback ?? { account: NO_METHOD, reference: '' },
    setPicked,
    fallback?.account ?? null,
  ];
}

/** A model photo's uri once loaded; null while loading or when there is none to show. */
/**
 * Who each servisan is for, by id: the Kas lists name the customer, not only the servisan number
 * money records carry (their labels never hold a name). Someone who cannot read repairs gets none.
 */
export async function servisanCustomers(
  port: ModulePort<typeof repairModule>,
  documents: readonly { readonly kind: string; readonly id: string }[],
): Promise<ReadonlyMap<string, string>> {
  const ids = [
    ...new Set(documents.filter((d) => d.kind === REPAIR_DOCUMENT_KIND).map((d) => d.id)),
  ];
  const names = new Map<string, string>();
  for (let start = 0; start < ids.length; start += SERVISAN_PAGE) {
    const page = ids.slice(start, start + SERVISAN_PAGE);
    const result = await port
      .query('listTickets', { filter: { ids: page }, limit: page.length })
      .catch(() => null);
    if (result === null) return names;
    for (const row of result.rows) names.set(row.id, row.customerName);
  }
  return names;
}
const SERVISAN_PAGE = 100;

/**
 * The customers of the sales among `documents`: a sale left on bon is owed in Kas under their name.
 * Few sales are ever open at once, so each is read on its own.
 */
async function saleCustomers(
  port: SalesPort | undefined,
  documents: readonly { readonly kind: string; readonly id: string }[],
): Promise<ReadonlyMap<string, string>> {
  const ids = [
    ...new Set(documents.filter((d) => d.kind === SALES_DOCUMENT_KIND).map((d) => d.id)),
  ];
  const names = new Map<string, string>();
  if (port === undefined) return names;
  for (const saleId of ids) {
    const row = (await port.query('sale', { saleId }).catch(() => null))?.rows[0];
    if (row?.customerName != null) names.set(saleId, row.customerName);
  }
  return names;
}

/** Whose each deposit among `documents` is ("Titipan"): the document is the customer. */
async function depositCustomers(
  port: SalesPort | undefined,
  documents: readonly { readonly kind: string; readonly id: string }[],
): Promise<ReadonlyMap<string, string>> {
  const ids = [
    ...new Set(documents.filter((d) => d.kind === DEPOSIT_DOCUMENT_KIND).map((d) => d.id)),
  ];
  const names = new Map<string, string>();
  if (port === undefined) return names;
  for (const customerId of ids) {
    const row = (await port.query('customer', { customerId }).catch(() => null))?.rows[0];
    if (row !== undefined) names.set(customerId, row.name);
  }
  return names;
}

/** Whose each bon from before Bolusi among `documents` is. */
async function openingBonCustomers(
  port: SalesPort | undefined,
  documents: readonly { readonly kind: string; readonly id: string }[],
): Promise<ReadonlyMap<string, string>> {
  const bonIds = [
    ...new Set(documents.filter((d) => d.kind === OPENING_BON_DOCUMENT_KIND).map((d) => d.id)),
  ];
  if (port === undefined || bonIds.length === 0) return new Map();
  const found = await port.query('openingBonCustomers', { bonIds }).catch(() => null);
  return new Map((found?.rows ?? []).map((row) => [row.bonId, row.name]));
}

/** Opens the drawer wired to this device's receipt printer, where Settings turned that on. */
export async function openCashDrawer(repair: Pick<RepairRuntime, 'printing'>): Promise<void> {
  const direct = repair.printing?.receipt?.printers;
  try {
    if (direct === undefined || !(await direct.opensDrawer())) return;
    if ((await direct.chosen()) === null) return;
    await direct.pulseDrawer(DRAWER_PULSE, tsales('sales.receipt.drawerJob'));
  } catch {
    // The printer is off or away: printing the receipt says so, and the drawer has its key.
  }
}

/** The drawer here, for a servisan's cash once it is recorded (money/drawers.tsx `useDrawerHere`). */
export function useRepairDrawerHere(): DrawerHere {
  const runtime = useRepairRuntime();
  const { ref } = useRepairCashDrawer();
  return { ref, open: () => void openCashDrawer(runtime) };
}

/**
 * The ledger as the Kas screens read it, from a repair runtime: its money port, live on the same
 * change feed, naming each servisan's customer. `nameOf` names a colleague ("counted by").
 */
export function moneyRuntimeOf(
  repair: RepairRuntime,
  nameOf: (userId: string) => string | null,
): MoneyRuntime {
  const pick = repair.inventory?.pickSpreadsheet;
  return {
    ...repair.money,
    pickStatement: pick === undefined ? undefined : () => pick('statement'),
    approvals: repair.approvals,
    openDrawer: () => openCashDrawer(repair),
    subscribe: repair.subscribe,
    capturePhoto: repair.capturePhoto,
    loadThumbnail: repair.loadThumbnail,
    nameOf,
    customersOf: async (documents) =>
      new Map([
        ...(await servisanCustomers(repair, documents)),
        ...(await saleCustomers(repair.sales, documents)),
        ...(await depositCustomers(repair.sales, documents)),
        ...(await openingBonCustomers(repair.sales, documents)),
      ]),
    kasbonFromDeposit: kasbonFromDepositOf(repair.pay),
    takesKasbon: (userId) =>
      repair.pay?.colleagueHasPermission(userId, PAY_PERMISSION.manage) !== true,
  };
}

function kasbonFromDepositOf(pay: PayPort | undefined): MoneyRuntime['kasbonFromDeposit'] {
  return pay === undefined ? undefined : (input) => pay.run('kasbonFromDeposit', { ...input });
}

/**
 * Pay as the Gaji screens read it, from a repair runtime: its pay port, with the money port its
 * kasbon and payouts leave through, live on the same change feed. Null on a build with no pay.
 */
export function payRuntimeOf(
  repair: RepairRuntime,
  nameOf: (userId: string) => string | null,
): PayRuntime | null {
  if (repair.pay === undefined) return null;
  return {
    ...repair.pay,
    money: repair.money,
    approvals: repair.approvals,
    subscribe: repair.subscribe,
    nameOf,
    capturePhoto: repair.capturePhoto,
    loadThumbnail: repair.loadThumbnail,
    location: repair.location,
    conflicts: repair.conflicts,
  };
}

/** The sales screens' runtime, over the same device and live tables; null where sales is off. */
export function salesRuntimeOf(repair: RepairRuntime): SalesRuntime | null {
  if (repair.sales === undefined) return null;
  return {
    ...repair.sales,
    subscribe: repair.subscribe,
    pickPhoto: repair.pickPhoto,
    loadThumbnail: repair.loadThumbnail,
    capturePhoto: repair.capturePhoto,
    readKtp: repair.readKtp,
    site: repair.statusSite,
  };
}

export function useModelPhoto(photo: DeviceModelPhoto | null): string | null {
  const load = useRepairRuntime().loadModelPhoto;
  const loadRef = useRef(load);
  loadRef.current = load;
  const key = photo === null ? null : `${photo.modelId}:${photo.sha256}`;
  const [loaded, setLoaded] = useState<{ key: string; uri: string | null } | null>(null);
  useEffect(() => {
    if (photo === null || key === null) return;
    let active = true;
    loadRef.current(photo).then(
      (uri) => {
        if (active) setLoaded({ key, uri });
      },
      () => {
        if (active) setLoaded({ key, uri: null });
      },
    );
    return () => {
      active = false;
    };
    // The key is the photo's identity; a new object for the same photo must not reload it.
  }, [key]);
  return loaded !== null && loaded.key === key ? loaded.uri : null;
}

export { readApprovals } from './attention.js';

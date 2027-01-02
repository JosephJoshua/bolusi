/**
 * A `RepairRuntime` over in-memory demo tickets for the browser harnesses (the phone screens on
 * react-native-web, the desktop app's demo mode), the repair twin of `demoNotesRuntime`. The real
 * runtime needs SQLite, so the harnesses render the REAL repair screens over this fake. Commands
 * mutate the demo data and notify, so the flows (intake, start, repaired, price change, handover)
 * genuinely move a ticket along. Dev tooling only: no shipping screen imports it.
 *
 * Photos resolve to a labelled grey placeholder image, never anything that looks like a real photo.
 */
import {
  DAY_LIMIT_PASSED,
  limitOfAllowance,
  NO_LIMIT_AMOUNTS,
  roomOfAllowance,
  type LimitAmounts,
  type LimitRoom,
  type PermissionAllowance,
  type PermissionDeclaration,
  type RecordUse,
} from '@bolusi/core';
import {
  DEMO_LOST_SETTLEMENT_ID,
  DEMO_OTHER_STORES,
  DEMO_STORE_ID,
  DEMO_VOIDED_ARRIVAL_ID,
} from '../inventory/transfers/demo.js';
import { awaitedPart } from './awaited-part.js';
import { FOLLOW_UP_OP, followUpDue, type FollowUpRow } from './follow-ups.js';
import { warrantyUntil } from './intake-options.js';
import { phoneOf } from '../shared/same-customer.js';
import { whatsAppNumber } from '../shared/whatsapp.js';
import { standsKey } from '../pay/stands-flags.js';
import {
  cleanShopWords,
  DomainError,
  FuzzyIndex,
  NO_SYNONYMS,
  OWNER_POWER_PERMISSIONS,
  AUTH_PERMISSION,
  PLATFORM_PERMISSION,
  PRACTICE_LATER,
  PRACTICE_LATER_OWN_PHONE,
  platformModule,
  shopWordsSchema,
  type PaperSettings,
  type PracticeMarkRow,
} from '@bolusi/core';
import type { ReadPriceListRes, OwnWhatsApp, WhatsAppNumber } from '@bolusi/schemas';
import type {
  AnyMediaRef,
  MediaRef,
  OrderReading,
  ReceiptCategoryChoice,
  ThumbnailRef,
  VideoRef,
} from '@bolusi/schemas';
import { storeDayBounds, storeDayOf } from '@bolusi/schemas';
import { markFresh } from '@bolusi/ui/fresh';

import { APPROVAL_PERMISSION } from '../approvals/constants.js';
import {
  approvalKinds,
  approvalsModule,
  inventoryModule,
  moneyModule,
  payModule,
  purchasingModule,
  salesModule,
} from '../index.js';
import { permissionsFor, PRESET_ROLE_ABILITIES, ROLE_BASE_PERMISSIONS } from '../role-abilities.js';
import { demoClock } from '../shared/demo-clock.js';
import { releasableFrom } from './machine.js';
import { sameDamage, shopDamage, type ShopDamage } from './shop-damage.js';
import { judgedPort, type DemoCommands } from '../shared/demo-judge.js';
import { demoRefill } from './demo-refused.js';
import { repairModule } from './manifest.js';
export { demoRefused, demoRefusedRows } from './demo-refused.js';
import type { SavedFile } from '../screen-kit/download.js';
import { demoApprovals, type DemoApprovalSeed } from '../approvals/demo.js';
import type { ApprovalRow } from '../approvals/queries.js';
import type { LabelPrinter } from '../inventory/runtime.js';
import { DEMO_BOOKED_PART, DEMO_WAITED_PART, demoInventoryRuntime } from '../inventory/demo.js';
import {
  INVENTORY_CONFLICT_KEY,
  INVENTORY_ITEM_ENTITY,
  INVENTORY_TRANSFER_ARRIVAL_ENTITY,
  INVENTORY_TRANSFER_SETTLEMENT_ENTITY,
  INVENTORY_COST_ENTITY,
  INVENTORY_PERMISSION,
} from '../inventory/constants.js';
import {
  CASH_ACCOUNT,
  DEPOSIT_DOCUMENT_KIND,
  HANDOVER_REFUND_REASON,
  MONEY_APPROVAL_KIND,
  MONEY_PERMISSION,
} from '../money/constants.js';
import {
  DEMO_CLOSED_ACCOUNT_ENTRY_ID,
  DEMO_REFUNDED_FOR_REFUSED_ID,
  DEMO_REFUNDED_UNHEARD_ID,
  DEMO_CLOSED_ACCOUNT_ID,
  DEMO_COST_ENTRY_ID,
  DEMO_CARD_SLIP_ID,
  DEMO_COST_NOTA_ID,
  demoCountConflicts,
  DEMO_PAID_AFTER_CANCEL_ID,
  demoMoneyLedger,
} from '../money/demo.js';
import { demoSpendCheck } from '../money/demo-spend.js';
import { opensAhead } from './ahead-access.js';
import { MONEY_CONFLICT_KEY, SYSTEM_ACCOUNT, depositDocument } from '../money/constants.js';
import { memoryDrawerChoice } from '../money/drawer-choice.js';
import { dayOf } from '../screen-kit/days.js';
import { joinNotes } from './customer-note.js';
import {
  DEFAULT_LATE_DAYS,
  DEFAULT_MESSAGE_LIMIT,
  DEFAULT_UNCOLLECTED_DAYS,
  REVIEW_WINDOW_DAYS,
  RELEASE_PHOTO_SLOT,
  RELEASE_SIGNATURE_SLOT,
  sentOutPhotoSlot,
  IN_PROGRESS_OUTCOMES,
  REPAIR_CONFLICT_KEY,
  REPAIR_OP,
  REPAIR_PERMISSION,
  REPAIR_TICKET_ENTITY,
  ownershipVideoSlot,
  type MessageFailure,
  type RepairOutcome,
  type UnrepairableReason,
} from './constants.js';
import {
  agreedRisks,
  hasRisks,
  NO_RISKS,
  sameRisks,
  sortedRisks,
  type AgreedRisks,
} from './agreed-risks.js';
import type { ClaimReason } from './claim-reason.js';
import { sortedSkills } from './commands.js';
import { downPaymentFix, downPaymentFixRefusal } from './down-payment-fix.js';
import { imeiInvalid, normalizePhone, recordedAs } from './contact.js';
import {
  otherPhone,
  partsInWork,
  reopenTarget,
  ticketMoneyTarget,
  uncollectedBefore,
} from './flows.js';
import { catalogModelSearch } from './model-picker.js';
import { demoApprovalKinds } from './demo-approval-kinds.js';
import { demoStoreHours } from './store-hours-demo.js';
import { demoBookings } from './booking-demo.js';
import { demoPrices } from './price-demo.js';
import { LEARN_PAGES, putAwayMark } from './learn-pages.js';
import { intakeHints, NO_HINTS, type HintTicket } from './intake-hints.js';
import { priceGaps } from './price-gaps.queries.js';
import { withPickedType, type PriceChoice } from './price-choices.js';
import type { PriceRow } from './price-rows.js';
import { phoneKey } from './device-models.js';
import type { DetailChange } from './applier.js';
import {
  DEMO_OVER_RECEIPT_ID,
  DEMO_REPRICED_MOVEMENT_ID,
  demoPurchasingRuntime,
} from '../purchasing/demo.js';
import {
  PURCHASING_CONFLICT_KEY,
  PURCHASING_PERMISSION,
  PURCHASING_RECEIPT_ENTITY,
} from '../purchasing/constants.js';
import {
  PAY_APPROVAL_KIND,
  PAY_ATTENDANCE_ENTITY,
  PAY_CONFLICT_KEY,
  PAY_PAYOUT_ENTITY,
  PAY_PERMISSION,
  PAY_REPAYMENT_ENTITY,
} from '../pay/constants.js';
import {
  DEMO_FAR_CLOCK_ID,
  DEMO_OFFLINE_PAYOUT_ID,
  DEMO_OVERPAID_PAYOUT_ID,
  DEMO_OVERPAID_REPAYMENT_ID,
  DEMO_PAST_SERVISAN,
  DEMO_TIME_OFF_CLOCK_ID,
  demoPayRuntime,
  demoTimeOffReached,
} from '../pay/demo.js';
import { demoForgottenOut } from '../pay/attendance-demo.js';
import {
  SALES_APPROVAL_KIND,
  SALES_CONFLICT_KEY,
  SALES_SALE_ENTITY,
  OPENING_BON_DOCUMENT_KIND,
  SALES_DOCUMENT_KIND,
  SALES_PERMISSION,
  SALES_RETURN_ENTITY,
} from '../sales/constants.js';
import { customerDocument } from './search.js';
import { DEMO_SALESPERSON } from '../sales/counter-order-demo.js';
import {
  DEMO_LATE_RETURN_ID,
  DEMO_QUOTE_TWICE_SALE_ID,
  demoSalesPort,
  type DemoCustomer,
} from '../sales/demo.js';
import { openingBonDocument } from '../sales/commands.js';
import { demoOpeningSheet } from './opening-demo.js';
import { demoStatement, demoStatementElsewhere } from '../money/demo-statement.js';
import type { MoneyPort } from '../money/runtime.js';
import type { PaymentAccountRow } from '../money/queries.js';
import {
  DEFAULT_INTAKE_OPTIONS,
  NOTHING_HIDDEN,
  handoverProblem,
  isInstallJob,
  needsOwnershipVideo,
  recordRepairTypes,
  storeIntakeOptions,
  type HandoverCheck,
  type IntakeOption,
  type IntakeOptionSettings,
} from './intake-options.js';
import type {
  PhoneCheckRow,
  PrintSettings,
  QuoteLineRow,
  StoreMessages,
  TicketDetailRow,
  TicketSummaryRow,
  TicketPhotoRow,
} from './queries.js';
import { outsideJobStage } from './outside-jobs.js';
import { takenBackPrice, type StoreJobRow } from './store-jobs.js';
import { outsideNames, standardCancelFee, unrepairableFee } from './queries.js';
import type { RepairPrinting, RepairRuntime } from './runtime.js';
import type { WhatsAppNumberPort } from './whatsapp-number.js';
import { refundsFor } from './commands.js';
import { amountOwed, pricesOpen } from './flows.js';
import { REPAIR_DOCUMENT_KIND } from './money-document.js';
import {
  demoStep,
  handoverBalance,
  judgeCancelFee,
  judgeHandover,
  judgeHandoverUndo,
  judgeIntakePrice,
  judgeJoin,
  judgeClaimReason,
  judgeChoices,
  judgeNoChoice,
  judgeCorrection,
  judgePrice,
  judgeRename,
  judgeReopen,
  judgeUndo,
  type DemoActor,
} from './demo-rules.js';
import { belowList } from './listed-quote.js';
import {
  claimProblem,
  missingPhotos,
  REPAIR_REFUSALS,
  requireInstallAlone,
  installSwitched,
  installSwitchNotYours,
  requireProposal,
} from './rules.js';
import type { DemoPayment } from '../money/demo-rules.js';
import { MONEY_REFUSALS } from '../money/rules.js';
import type { DocumentSettlement } from '../money/settlements.js';
import { statusCodeFor, statusCodeInLink } from './status-link.js';
import {
  DEFAULT_REMINDER_SETTINGS,
  pickupReminderDue,
  reminderSummary,
  reviewAsked,
  storeDay,
  type ReminderSettings,
} from './reminders.js';
import {
  demoFindDeviceModel,
  demoModelPhoto,
  demoSearchDeviceModels,
} from './phone-catalog-demo.js';
import { demoSearchWords, demoSynonyms, setDemoSearchWords } from '../shared/demo-search-words.js';
import { installPartsProblem } from './install-job.js';

/** The phone harness's fixed clock, so its screenshots never change. */
export const DEMO_NOW = Date.UTC(2026, 6, 21, 3, 0, 0);

/** The start of the store day `at` falls in. */
function localMidnight(at: number): number {
  return storeDayBounds(at).start;
}

/** "Now" for the runtime being built; a live demo passes the real clock. */
let HARNESS_NOW = DEMO_NOW;

/** The browser globals the harness touches, without a DOM lib in this package. */
const browser = globalThis as unknown as {
  window?: Record<string, unknown> & { open(url: string, target: string): unknown };
  Blob?: new (parts: (string | Uint8Array)[], options: { type: string }) => Blob;
  URL?: { createObjectURL(blob: Blob): string };
  document?: { createElement(tag: 'a'): { href: string; download: string; click(): void } };
};

const HOUR = 3_600_000;
const P = REPAIR_PERMISSION;
const I = INVENTORY_PERMISSION;
const M = MONEY_PERMISSION;

/** What a preset role may do in a new business, so the made-up staff can do no more or less. */
const presetPermissions = (role: keyof typeof PRESET_ROLE_ABILITIES): readonly string[] =>
  permissionsFor(new Set(PRESET_ROLE_ABILITIES[role]));

/** Who the harness can act as: the owner (everything), the counter and a technician. */
export const DEMO_REPAIR_ROLES = {
  owner: {
    userId: 'u-andi',
    name: 'Andi Pratama',
    permissions: [
      ...ROLE_BASE_PERMISSIONS,
      ...Object.values(P),
      ...Object.values(I),
      ...Object.values(M),
      ...Object.values(PURCHASING_PERMISSION),
      PLATFORM_PERMISSION.conflictView,
      PLATFORM_PERMISSION.conflictAcknowledge,
      PLATFORM_PERMISSION.aiScan,
      ...Object.values(PAY_PERMISSION),
      PLATFORM_PERMISSION.manageSearchWords,
      PLATFORM_PERMISSION.exportData,
      PLATFORM_PERMISSION.chatAnnounce,
      PLATFORM_PERMISSION.chatReadAll,
      ...Object.values(SALES_PERMISSION),
      // Riwayat perubahan, where the demo has the owner's staff controls to read it with.
      AUTH_PERMISSION.auditView,
      AUTH_PERMISSION.userCreate,
      AUTH_PERMISSION.userEdit,
      AUTH_PERMISSION.tenantConfigure,
      AUTH_PERMISSION.roleManage,
      AUTH_PERMISSION.limitManage,
      PLATFORM_PERMISSION.viewOverview,
      PLATFORM_PERMISSION.readBooks,
    ],
  },
  counter: {
    userId: 'u-siti',
    name: 'Siti Rahayu',
    // No cancel or discount: only owners lower what a customer pays (how counter staff kept cash).
    permissions: presetPermissions('cashier'),
  },
  /** Serves customers on the floor and sends their goods to the cashier. */
  sales: {
    userId: DEMO_SALESPERSON.id,
    name: DEMO_SALESPERSON.name,
    permissions: presetPermissions('sales'),
  },
  technician: {
    userId: 'u-budi',
    name: 'Budi Santoso',
    permissions: presetPermissions('technician'),
  },
  /** A manager: counter and repair work, plus the owners' money decisions up to a limit. */
  manager: {
    userId: 'u-maria',
    name: 'Maria Kogoya',
    permissions: presetPermissions('manager'),
    /** As the store owner set them in "Batas wewenang". */
    limits: { perRecord: 50_000, perDay: 200_000 },
  },
  /** The business's accountant: Laporan's bookkeeping, and nothing else of the store. */
  accountant: {
    userId: 'u-rut',
    name: 'Rut Mandacan',
    permissions: presetPermissions('accountant'),
  },
  /** A store owner: may choose what this store uses, not change the franchise's lists. */
  storeOwner: {
    userId: 'u-yosua',
    name: 'Yosua Wonda',
    permissions: [
      ...ROLE_BASE_PERMISSIONS,
      P.read,
      P.intake,
      P.work,
      P.quoteChange,
      P.hideIntakeOptions,
      P.cancel,
      P.discount,
      P.setCancelFees,
      P.correctDownPayment,
      P.setPrintSettings,
      P.setStorePrices,
      P.setUncollectedDays,
      P.warrantyException,
      P.releaseDevice,
      // Categories are the business owner's alone.
      ...Object.values(I).filter((id) => id !== I.manageCategories),
      ...Object.values(M).filter(
        (id) => id !== M.manageCentralAccounts && id !== M.manageCategories,
      ),
      // BPJS for the business is the business owner's alone.
      ...Object.values(PAY_PERMISSION).filter((id) => id !== PAY_PERMISSION.managePayroll),
      AUTH_PERMISSION.userCreate,
      AUTH_PERMISSION.userEdit,
      AUTH_PERMISSION.limitManage,
      PLATFORM_PERMISSION.conflictView,
      PLATFORM_PERMISSION.conflictAcknowledge,
      PLATFORM_PERMISSION.chatAnnounce,
      PLATFORM_PERMISSION.chatReadAll,
      PLATFORM_PERMISSION.viewOverview,
      PLATFORM_PERMISSION.readBooks,
      // Price categories are the business owner's alone.
      ...Object.values(SALES_PERMISSION).filter((id) => id !== SALES_PERMISSION.manageCategories),
    ],
  },
} as const;

/**
 * A reseller's WhatsApp order ("Isi dari pesan"): one line that says less than the item it may be,
 * and one the shop does not stock.
 */
const DEMO_ORDER: OrderReading = {
  lines: [
    { said: 'tg a14', qty: 2, colour: null },
    { said: 'softcase iphone 13', qty: 3, colour: 'biru' },
    { said: 'cas xiaomi 33w type c', qty: 1, colour: null },
    { said: 'kabel lightning 1m', qty: 2, colour: null },
  ],
};

/** The demo store's payment methods besides cash. */
const DEMO_ACCOUNTS = [
  {
    id: '01920000-0000-7000-8000-00000000a001',
    kind: 'qris',
    name: 'QRIS BCA',
    active: true,
    central: false,
    storeIds: [],
    paidInto: '01920000-0000-7000-8000-00000000a003',
  },
  {
    id: '01920000-0000-7000-8000-00000000a002',
    kind: 'edc',
    name: 'EDC Mandiri',
    active: true,
    central: false,
    storeIds: [],
    paidInto: '01920000-0000-7000-8000-00000000a003',
  },
  {
    id: '01920000-0000-7000-8000-00000000a003',
    kind: 'transfer',
    name: 'Transfer BRI',
    active: true,
    central: true,
    storeIds: [DEMO_STORE_ID],
    bank: { bank: 'BRI', number: '003201009876543', holder: 'Bolusi Cell' },
  },
  {
    id: DEMO_CLOSED_ACCOUNT_ID,
    kind: 'transfer',
    name: 'Transfer BNI',
    active: false,
    central: false,
    storeIds: [],
  },
] as const;

/** A store with a QRIS code of each bank it has an account at, and one machine (`demoManyBanks`). */
const MANY_BANKS_ACCOUNTS = [
  ...DEMO_ACCOUNTS.map((row) =>
    row.kind === 'qris'
      ? { ...row, paidInto: '01920000-0000-7000-8000-00000000a011' }
      : row.kind === 'edc'
        ? { ...row, name: 'EDC BNI', paidInto: undefined }
        : row,
  ).filter(({ id }) => id !== DEMO_CLOSED_ACCOUNT_ID),
  ...(
    [
      ['a011', 'transfer', 'Bank BCA', undefined],
      ['a012', 'transfer', 'Bank BNI', undefined],
      ['a013', 'qris', 'QRIS BNI', 'a012'],
      ['a014', 'qris', 'QRIS BRI', 'a003'],
      ['a015', 'qris', 'QRIS Mandiri', undefined],
    ] as const
  ).map(([id, kind, name, into]) => ({
    id: `01920000-0000-7000-8000-00000000${id}`,
    kind,
    name,
    active: true,
    central: false,
    storeIds: [],
    ...(kind === 'transfer' ? { takesTransfers: false as const } : {}),
    ...(into === undefined ? {} : { paidInto: `01920000-0000-7000-8000-00000000${into}` }),
  })),
];

export type DemoRepairRole = keyof typeof DEMO_REPAIR_ROLES;

/** Someone of the made-up store, with what they may do there and up to how much. */
interface DemoPerson {
  readonly userId: string;
  readonly name: string;
  readonly permissions: readonly string[];
  /** Set for a limited role, with what already counts against today. */
  readonly limits?: (LimitAmounts & { readonly usedToday?: readonly RecordUse[] }) | undefined;
}

/** What each limited permission is used for, as the modules declare it. */
const LIMITED_USES = new Map(
  [repairModule, inventoryModule, purchasingModule, payModule, salesModule, moneyModule]
    .flatMap((module) => Object.entries<PermissionDeclaration>(module.permissions))
    .flatMap(([id, { limit }]) => (limit === undefined ? [] : [[id, limit] as const])),
);

function demoAllowance({ permissions, limits }: DemoPerson, id: string): PermissionAllowance {
  if (!permissions.includes(id)) return { allowed: false };
  const use = LIMITED_USES.get(id);
  if (limits === undefined || use === undefined) return { allowed: true, limit: null };
  const { perRecord, perDay } = use === 'ownersOnly' ? NO_LIMIT_AMOUNTS : limits;
  return { allowed: true, limit: { perRecord, perDay, use } };
}

/** `ModulePort.limitOf` for a demo actor. */
const demoLimitOf = (actor: DemoPerson, id: string): number | null =>
  limitOfAllowance(demoAllowance(actor, id));

/** `ModulePort.roomOf` for a demo actor. */
const demoRoomOf = (actor: DemoPerson, id: string, record: string | null): LimitRoom | null =>
  roomOfAllowance(demoAllowance(actor, id), actor.limits?.usedToday ?? [], record);

const DEMO_TENANT_ID = '01920000-0000-7000-8000-0000000000de';

/** The business's stores, for picking which ones share a central payment method. */
const DEMO_STORES = [
  { id: 'store-jayapura', name: 'Bolusi Jayapura' },
  { id: DEMO_STORE_ID, name: 'Bolusi Sorong' },
  { id: 'store-manokwari', name: 'Bolusi Manokwari' },
];

/** The roles a drawer can be limited to, as the staff list names them. */
const DEMO_ROLES = [
  { id: 'role-kasir', name: 'Kasir', heldBy: 'u-siti' },
  { id: 'role-teknisi', name: 'Teknisi', heldBy: 'u-budi' },
  { id: 'role-manajer', name: 'Manajer', heldBy: 'u-maria' },
];

/** The `window` key of the colleague hook `demoRepairRuntime` installs (browser tests only). */
export const DEMO_COLLEAGUE_HOOK = '__repairDemoColleague';

/** Everyone in the made-up store. */
export const DEMO_NAMES: ReadonlyMap<string, string> = new Map<string, string>([
  ['u-andi', 'Andi Pratama'],
  ['u-siti', 'Siti Rahayu'],
  ['u-budi', 'Budi Santoso'],
  ['u-yosua', 'Yosua Wonda'],
  ['u-maria', 'Maria Kogoya'],
  [DEMO_SALESPERSON.id, DEMO_SALESPERSON.name],
]);
const TECHNICIANS = ['u-budi', 'u-yosua', 'u-andi'];

let mediaCounter = 0;
export function demoMedia(mime: 'image/jpeg' | 'image/png' = 'image/jpeg'): MediaRef {
  mediaCounter += 1;
  const hex = mediaCounter.toString(16).padStart(12, '0');
  return {
    mediaId: `01920000-0000-7000-8000-${hex}`,
    sha256: hex.padStart(64, 'a'),
    mime,
    type: 'image',
    sizeBytes: 120_000,
    capturedAt: HARNESS_NOW,
    location: null,
    userId: 'u-siti',
    deviceId: 'd-demo',
  };
}

/** A photo taken in the demo just now, by the device's own clock. */
const demoTaken = (): MediaRef => ({ ...demoMedia(), capturedAt: Date.now() });

export function demoVideo(): VideoRef {
  const { mediaId, sha256, sizeBytes, capturedAt, location, userId, deviceId } = demoMedia();
  return {
    mediaId,
    sha256,
    mime: 'video/mp4',
    type: 'video',
    sizeBytes: sizeBytes * 60,
    capturedAt,
    location,
    userId,
    deviceId,
  };
}

function photoRow(slot: string, ref: AnyMediaRef = demoMedia()): TicketPhotoRow {
  return {
    slot,
    mediaId: ref.mediaId,
    mediaSha256: ref.sha256,
    mediaMime: ref.mime,
    capturedAt: ref.capturedAt,
  };
}

const INTAKE_SLOTS = ['front', 'back', 'left', 'right', 'top', 'bottom'];

/** History entries that leave the servisan's own record as it was, so it does not count as moved. */
const HISTORY_ONLY: ReadonlySet<string> = new Set([
  REPAIR_OP.customerWaitingSet,
  REPAIR_OP.noteAdded,
  REPAIR_OP.customerCalled,
  REPAIR_OP.otherPhoneSet,
  REPAIR_OP.risksAgreed,
  REPAIR_OP.shopDamageSet,
  REPAIR_OP.messagesAgreedSet,
  REPAIR_OP.quoteChangeProposed,
  REPAIR_OP.priceChoicesOffered,
  REPAIR_OP.quoteProposalDeclined,
  REPAIR_OP.priceChangeAsked,
  REPAIR_OP.partGradesChecked,
  REPAIR_OP.slipPrinted,
  REPAIR_OP.pickupReminded,
  REPAIR_OP.reviewAsked,
  ...Object.values(FOLLOW_UP_OP),
]);

function line(
  kind: QuoteLineRow['kind'],
  description: string,
  amount: number,
  extra: Partial<QuoteLineRow> = {},
): QuoteLineRow {
  return {
    id: `line-${description}-${String(amount)}`,
    kind,
    description,
    amount,
    status: 'intake',
    reason: null,
    customerAgreed: null,
    createdBy: 'u-siti',
    createdAt: HARNESS_NOW - 5 * HOUR,
    decidedBy: null,
    decidedAt: null,
    decisionNote: null,
    approved: false,
    typedAmount: null,
    loweredBy: 0,
    choiceId: null,
    ...extra,
  };
}

/** Each demo phone's own valid IMEI, made from its servisan's number. */
function demoImei(ticketNumber: string): string {
  const body = `35678910${ticketNumber.replace(/\D/g, '').slice(-6).padStart(6, '0')}`;
  const check = [...'0123456789'].find((digit) => !imeiInvalid(body + digit));
  return `${body}${check ?? '0'}`;
}

function ticket(spec: {
  id: string;
  number: string;
  customer: string;
  /** Another servisan's customer, for one who came back; else a customer of its own. */
  customerId?: string;
  phone: string | null;
  brand: string;
  model: string;
  color: string;
  complaint: string;
  outcome: RepairOutcome;
  technicianId: string | null;
  lines: QuoteLineRow[];
  hoursAgo: number;
  extraPhotos?: TicketPhotoRow[];
  location?: TicketDetailRow['location'];
  cancel?: {
    fee: number;
    standardFee: number;
    by: string;
    reason: string;
    hoursAgo: number;
    unrepairable?: UnrepairableReason;
  };
  downPayment?: number;
  returnedBy?: string;
  /** Hours since it was marked repaired; a cancel is ready to collect when it was cancelled. */
  readyHoursAgo?: number;
  /** When it went home, for a returned one; else 40 hours after intake. */
  returnedHoursAgo?: number;
  /** Repair type ids from the default list. */
  repairTypes?: readonly string[];
  /** The grade each part repair was agreed in; Original where left out. */
  grades?: Readonly<Record<string, string>>;
  /** What its handover gives back through each method. */
  refunds?: TicketDetailRow['refunds'];
  /** The customer waits in the store for it. */
  waiting?: boolean;
  /** The number of an earlier servisan of this very phone. */
  samePhoneAs?: string;
}): TicketDetailRow {
  const createdAt = HARNESS_NOW - spec.hoursAgo * HOUR;
  return {
    id: spec.id,
    ticketNumber: spec.number,
    customerId: spec.customerId ?? `c-${spec.id}`,
    customerName: spec.customer,
    customerPhone: spec.phone === null ? null : normalizePhone(spec.phone),
    deviceBrand: spec.brand,
    deviceModel: spec.model,
    deviceColor: spec.color,
    deviceImei: demoImei(spec.samePhoneAs ?? spec.number),
    complaint: spec.complaint,
    outcome: spec.outcome,
    location: spec.location ?? 'in_store',
    technicianId: spec.technicianId,
    technicianName: spec.technicianId === null ? null : (DEMO_NAMES.get(spec.technicianId) ?? null),
    quoteTotal: 0,
    estimatedReadyAt: createdAt + 30 * HOUR,
    pendingProposals: 0,
    createdAt,
    updatedAt: createdAt,
    cancelFee: spec.cancel?.fee ?? null,
    cancelStandardFee: spec.cancel?.standardFee ?? null,
    unrepairableReason: spec.cancel?.unrepairable ?? null,
    outAt: null,
    outTo: null,
    outPhone: null,
    outByName: null,
    cancelledBy: spec.cancel?.by ?? null,
    cancelledByName: spec.cancel === undefined ? null : (DEMO_NAMES.get(spec.cancel.by) ?? null),
    cancelledAt: spec.cancel === undefined ? null : HARNESS_NOW - spec.cancel.hoursAgo * HOUR,
    readyAt:
      spec.cancel !== undefined
        ? HARNESS_NOW - spec.cancel.hoursAgo * HOUR
        : spec.outcome === 'repaired'
          ? HARNESS_NOW - (spec.readyHoursAgo ?? Math.min(spec.hoursAgo, 20)) * HOUR
          : null,
    missingSince: null,
    reminders: 0,
    remindedAt: null,
    waiting: spec.waiting ?? false,
    messagesAgreed: null,
    failedMessage: null,
    bookedAt: null,
    // Every seeded ticket past "received" has had work started on it.
    workStarted: spec.outcome !== 'received' && (spec.extraPhotos ?? []).length > 0,
    devicePasscode: null,
    intakeNotes: 'Ada goresan di sudut kanan bawah.',
    checklist: [
      { item: 'screen', label: null, state: 'issue', note: '' },
      { item: 'touch', label: null, state: 'issue', note: '' },
      { item: 'speaker', label: null, state: 'ok', note: '' },
      { item: 'charging', label: null, state: 'ok', note: '' },
    ],
    peripherals: [
      { item: 'charger', label: null },
      { item: 'case', label: null },
    ],
    repairTypes: demoRepairTypes(spec.repairTypes ?? [], spec.grades ?? {}),
    claimOfTicketId: null,
    claimOf: null,
    claims: [],
    // A fixed code per demo servisan, so a preview's QR and link stay the same between reloads. The
    // demo has no crypto port, and its codes only need to differ, so the "hash" is the input's tail.
    statusCode: statusCodeFor(
      { tenantId: 'demo', storeId: 'demo', ticketId: spec.id },
      '',
      (data) => data.subarray(-8),
    ),
    intakePhotos: INTAKE_SLOTS.map((slot) => ({ slot, label: null })),
    outcomeNote: spec.cancel?.reason ?? null,
    createdBy: 'u-siti',
    createdByName: 'Siti Rahayu',
    returnedBy: spec.returnedBy ?? null,
    returnedByName:
      spec.returnedBy === undefined ? null : (DEMO_NAMES.get(spec.returnedBy) ?? null),
    returnedAt:
      spec.returnedBy === undefined
        ? null
        : spec.returnedHoursAgo === undefined
          ? createdAt + 40 * HOUR
          : HARNESS_NOW - spec.returnedHoursAgo * HOUR,
    keptCustomerId: spec.customerId ?? `c-${spec.id}`,
    handedOverAt: null,
    paymentsReadable: true,
    downPayment: spec.downPayment ?? null,
    reduced: 0,
    slipPrints: { intake: 1, handover: 0 },
    outsideJobs: [],
    storeJob: null,
    strayStoreJob: null,
    forStore: null,
    refunds: spec.refunds ?? [],
    deposit: null,
    bill: null,
    downPaymentSettled: false,
    givenBack: [],
    quoteLines: spec.lines,
    photos: [...INTAKE_SLOTS.map((slot) => photoRow(slot)), ...(spec.extraPhotos ?? [])],
    events: [
      {
        id: `ev-${spec.id}-1`,
        kind: 'repair.ticket_opened',
        actorId: 'u-siti',
        actorName: 'Siti Rahayu',
        technicianName: null,
        at: createdAt,
        detail: {},
      },
    ],
  };
}

function demoRepairTypes(
  ids: readonly string[],
  grades: Readonly<Record<string, string>>,
): TicketDetailRow['repairTypes'] {
  const picks = Object.fromEntries(ids.map((id) => [id, grades[id] ?? 'original']));
  const recorded = recordRepairTypes(
    ids,
    DEFAULT_INTAKE_OPTIONS.repairTypes,
    [],
    picks,
    DEFAULT_INTAKE_OPTIONS.grades,
  );
  return 'types' in recorded ? recorded.types : [];
}

/** The demo's flagged servisan changes, by the history entry the server flagged (Perlu dicek). */
/** The Manajer's price reduction past their day's limit. */
const DEMO_DAY_LIMIT_OP = 'op-t-3-day-limit';
export const DEMO_FINISHED_UNTYPED_EVENT = 'ev-t-9-done';
export const DEMO_ACCESSORY_REMOVED_EVENT = 'ev-t-2-corrected';
export const DEMO_CANCEL_FEE_LOW_EVENT = 'ev-t-6-cancelled';
export const DEMO_STARTED_UNHEARD_EVENT = 'ev-t-6-started';
export const DEMO_UNREPAIRABLE_EVENT = 'ev-t-14-unrepairable';

/**
 * The history entries behind two flags: a priced servisan finished with no repair type, and the
 * phone case taken off a servisan's accessories while it was in the store.
 */
function withFlaggedChanges(tickets: TicketDetailRow[]): TicketDetailRow[] {
  return tickets.map((t) => {
    // Cancelled after work started with the store's fee waived.
    if (t.id === 't-6' && t.cancelledAt !== null) {
      return {
        ...t,
        events: [
          ...t.events,
          {
            id: DEMO_CANCEL_FEE_LOW_EVENT,
            kind: 'repair.ticket_cancelled',
            actorId: t.cancelledBy ?? 'u-yosua',
            actorName: t.cancelledByName,
            technicianName: null,
            at: t.cancelledAt,
            detail: { reason: t.outcomeNote ?? '', fee: t.cancelFee ?? 0 },
          },
          // Its technician's phone, offline, had not heard of the cancel.
          {
            id: DEMO_STARTED_UNHEARD_EVENT,
            kind: 'repair.work_started',
            actorId: 'u-budi',
            actorName: DEMO_NAMES.get('u-budi') ?? null,
            technicianName: null,
            at: t.cancelledAt + HOUR / 4,
            detail: {},
          },
        ],
      };
    }
    if (t.id === 't-14' && t.cancelledAt !== null) {
      return {
        ...t,
        events: [
          ...t.events,
          {
            id: DEMO_UNREPAIRABLE_EVENT,
            kind: 'repair.unrepairable_marked',
            actorId: 'u-yosua',
            actorName: t.cancelledByName,
            technicianName: null,
            at: t.cancelledAt,
            detail: { unrepairable: t.unrepairableReason, note: t.outcomeNote ?? '', fee: 0 },
          },
        ],
      };
    }
    if (t.id === 't-9') {
      const at = t.readyAt ?? t.createdAt;
      return {
        ...t,
        events: [
          ...t.events,
          {
            id: DEMO_FINISHED_UNTYPED_EVENT,
            kind: 'repair.marked_repaired',
            actorId: 'u-budi',
            actorName: DEMO_NAMES.get('u-budi') ?? null,
            technicianName: null,
            at,
            detail: { note: '' },
          },
        ],
      };
    }
    // Waiting for the IC power it was paused for.
    if (t.id === 't-3') {
      return {
        ...t,
        events: [
          ...t.events,
          {
            id: 'ev-t-3-paused',
            kind: 'repair.work_paused',
            actorId: 'u-yosua',
            actorName: DEMO_NAMES.get('u-yosua') ?? null,
            technicianName: null,
            at: t.createdAt + 3 * HOUR,
            detail: {
              note: t.outcomeNote ?? '',
              part: { itemId: DEMO_WAITED_PART, name: 'IC power Redmi Note 12' },
            },
          },
        ],
      };
    }
    if (t.id === 't-2') {
      return {
        ...t,
        peripherals: t.peripherals.filter((option) => option.item !== 'case'),
        events: [
          ...t.events,
          {
            id: DEMO_ACCESSORY_REMOVED_EVENT,
            kind: 'repair.ticket_details_corrected',
            actorId: 'u-siti',
            actorName: DEMO_NAMES.get('u-siti') ?? null,
            technicianName: null,
            at: t.createdAt + 2 * HOUR,
            detail: {
              changes: [{ field: 'peripherals', removed: [{ item: 'case', label: null }] }],
              reason: 'Casing dibawa pulang pelanggan',
            },
          },
        ],
      };
    }
    return t;
  });
}

function seedTickets(settled = false): TicketDetailRow[] {
  return withFlaggedChanges(
    [
      ticket({
        id: 't-1',
        number: 'K7Q-0012',
        customer: 'Yohanis Wenda',
        phone: '0812-4455-6677',
        brand: 'Samsung',
        model: 'Galaxy A14',
        color: 'Hitam',
        complaint: 'Layar retak, sentuhan tidak responsif di bagian atas',
        outcome: 'received',
        technicianId: null,
        lines: [line('part', 'LCD A14 original', 650_000), line('labour', 'Pasang LCD', 100_000)],
        repairTypes: ['screen'],
        hoursAgo: 2,
        // The customer waits in the store: first in the technicians' queue.
        waiting: true,
      }),
      ticket({
        id: 't-2',
        number: 'K7Q-0011',
        // Sold on by Yohanis Wenda since.
        samePhoneAs: 'K7Q-0001',
        // In practice a Manajer is the Maria Kogoya there is.
        customer: settled ? 'Maria Rumbiak' : 'Maria Kogoya',
        phone: '0813-9988-1122',
        brand: 'Oppo',
        model: 'A57',
        color: 'Biru',
        complaint: 'Tidak bisa mengisi daya',
        outcome: 'in_repair',
        technicianId: 'u-budi',
        lines: [
          line('part', 'Konektor charger', 85_000),
          line('labour', 'Servis konektor', 50_000),
          line(
            'part',
            'Baterai',
            180_000,
            settled
              ? {}
              : {
                  status: 'proposed',
                  reason: 'Baterai kembung, harus diganti',
                  createdBy: 'u-budi',
                },
          ),
        ],
        repairTypes: ['chargingPort', 'battery'],
        hoursAgo: 20,
        extraPhotos: [photoRow('before:m1'), photoRow('before:m2')],
        downPayment: 50_000,
      }),
      ticket({
        id: 't-3',
        number: 'K7Q-0010',
        customer: 'Petrus Yikwa',
        phone: null,
        brand: 'Xiaomi',
        model: 'Redmi Note 12',
        color: 'Hijau',
        complaint: 'Mati total setelah jatuh ke air',
        outcome: 'waiting_for_parts',
        technicianId: 'u-yosua',
        lines: [line('labour', 'Cek mesin', 50_000)],
        repairTypes: ['noPower', 'waterDamage'],
        hoursAgo: 48,
        extraPhotos: [photoRow('before:m3')],
      }),
      ticket({
        id: 't-4',
        number: 'K7Q-0009',
        customer: 'Ester Mandowen',
        phone: '0821-3344-5566',
        brand: 'Vivo',
        model: 'Y21',
        color: 'Putih',
        complaint: 'Speaker tidak bunyi',
        outcome: 'repaired',
        technicianId: 'u-budi',
        lines: [line('part', 'Speaker Y21', 75_000), line('labour', 'Pasang speaker', 40_000)],
        repairTypes: ['audio'],
        hoursAgo: 70,
        extraPhotos: [photoRow('before:m4'), photoRow('after:m5')],
        downPayment: 100_000,
      }),
      ticket({
        id: 't-5',
        number: 'K7Q-0008',
        customer: 'Daniel Tabuni',
        phone: '0852-1122-3344',
        brand: 'Realme',
        model: 'C55',
        color: 'Hitam',
        complaint: 'Kamera belakang buram',
        outcome: 'cancelled',
        technicianId: 'u-budi',
        lines: [line('part', 'Kamera C55', 220_000), line('labour', 'Pasang kamera', 50_000)],
        repairTypes: ['camera'],
        hoursAgo: 90,
        extraPhotos: [photoRow('before:m6')],
        downPayment: 100_000,
        // The DP came in partly by QRIS, so part of what goes back goes back through it.
        refunds: [
          { account: 'cash', name: null, amount: 20_000 },
          {
            account: 'account:01920000-0000-7000-8000-00000000a001',
            name: 'QRIS BCA',
            amount: 30_000,
          },
        ],
        cancel: {
          fee: 50_000,
          standardFee: 50_000,
          by: 'u-andi',
          reason: 'Pelanggan tidak jadi, harga kamera terlalu mahal.',
          hoursAgo: 30,
        },
      }),
      ticket({
        id: 't-6',
        number: 'K7Q-0007',
        customer: 'Lince Wakerkwa',
        phone: null,
        brand: 'Samsung',
        model: 'Galaxy A05',
        color: 'Hijau',
        complaint: 'Tombol power macet',
        outcome: 'cancelled',
        technicianId: 'u-budi',
        lines: [line('labour', 'Servis tombol power', 60_000)],
        repairTypes: ['buttons'],
        hoursAgo: 120,
        extraPhotos: [photoRow('before:m7')],
        location: 'returned',
        returnedBy: 'u-siti',
        cancel: {
          fee: 0,
          standardFee: 50_000,
          by: 'u-yosua',
          reason: 'Sparepart tidak tersedia, biaya dibebaskan.',
          hoursAgo: 100,
        },
      }),
      // Repaired more than two months ago and never collected: flagged on the board.
      ticket({
        id: 't-7',
        number: 'K7Q-0006',
        customer: 'Markus Yikwa',
        phone: '0813-4455-6677',
        brand: 'Oppo',
        model: 'A57',
        color: 'Hitam',
        complaint: 'Baterai cepat habis',
        outcome: 'repaired',
        technicianId: 'u-budi',
        lines: [line('part', 'Baterai A57', 180_000), line('labour', 'Ganti baterai', 50_000)],
        repairTypes: ['battery'],
        grades: { battery: 'kw' },
        hoursAgo: 75 * 24,
        readyHoursAgo: 72 * 24,
        extraPhotos: [photoRow('before:m8'), photoRow('after:m9')],
      }),
      // Went home with a new screen three days ago: still under warranty, so it can be claimed.
      ticket({
        id: 't-8',
        number: 'K7Q-0005',
        customer: 'Yakob Tabuni',
        phone: '0812-7788-9900',
        brand: 'Xiaomi',
        model: 'Redmi Note 12',
        color: 'Biru',
        complaint: 'Layar pecah',
        outcome: 'repaired',
        technicianId: 'u-budi',
        lines: [line('part', 'LCD Redmi Note 12', 550_000), line('labour', 'Pasang LCD', 75_000)],
        repairTypes: ['screen'],
        hoursAgo: 300,
        readyHoursAgo: 5 * 24,
        returnedHoursAgo: 3 * 24,
        extraPhotos: [photoRow('before:m10'), photoRow('after:m11'), photoRow('handover')],
        location: 'returned',
        returnedBy: 'u-siti',
      }),
      // Taken home last week before it was paid: on the Kas unpaid list.
      ticket({
        id: 't-9',
        number: 'K7Q-0004',
        customer: 'Yulianus Wenda',
        phone: '0812-9988-7766',
        brand: 'Samsung',
        model: 'Galaxy A34',
        color: 'Hitam',
        complaint: 'Port cas longgar',
        outcome: 'repaired',
        technicianId: 'u-budi',
        lines: [line('part', 'Konektor cas', 350_000), line('labour', 'Ganti konektor', 100_000)],
        hoursAgo: 9 * 24,
        readyHoursAgo: 7 * 24,
        location: 'returned',
        returnedBy: 'u-siti',
        // Picked up this morning: recent enough that an owner can still take the handover back.
        returnedHoursAgo: 2,
        extraPhotos: [photoRow('before:m12'), photoRow('after:m13')],
      }),
      // Its technician gave it back unrepaired: an owner checks each one.
      ticket({
        id: 't-14',
        number: 'M4T-0002',
        customer: 'Ruben Mandowen',
        customerId: 'c-ruben',
        phone: '0813-7012-4456',
        brand: 'Infinix',
        model: 'Hot 30',
        color: 'Biru',
        complaint: 'Mati total setelah jatuh ke laut',
        outcome: 'cancelled',
        technicianId: 'u-yosua',
        lines: [line('labour', 'Servis mesin', 60_000)],
        repairTypes: ['board'],
        hoursAgo: 60,
        location: 'returned',
        returnedBy: 'u-siti',
        returnedHoursAgo: 26,
        extraPhotos: [photoRow('before:m18'), photoRow('after:m19')],
        cancel: {
          fee: 0,
          standardFee: 0,
          by: 'u-yosua',
          reason: 'Jalur mesin sudah berkarat',
          hoursAgo: 30,
          unrepairable: 'water',
        },
      }),
      // Yohanis came in three months ago with another phone: a regular, as his servisan shows.
      ticket({
        id: 't-10',
        number: 'K7Q-0001',
        customer: 'Yohanis Wenda',
        customerId: 'c-t-1',
        phone: '0812-4455-6677',
        brand: 'Oppo',
        model: 'A57',
        color: 'Biru',
        complaint: 'Baterai cepat habis',
        outcome: 'repaired',
        technicianId: 'u-budi',
        lines: [line('part', 'Baterai A57', 250_000), line('labour', 'Ganti baterai', 50_000)],
        repairTypes: ['battery'],
        hoursAgo: 94 * 24,
        readyHoursAgo: 93 * 24,
        location: 'returned',
        returnedBy: 'u-siti',
        // Picked up three months ago: due the store's "how is the phone" follow-up in Pelanggan.
        returnedHoursAgo: 91 * 24,
        extraPhotos: [photoRow('before:m14'), photoRow('after:m15')],
      }),
      // Done five days ago and still waiting: its customer is due the first reminder.
      ticket({
        id: 't-11',
        number: 'K7Q-0003',
        customer: 'Agustina Rumbiak',
        phone: '0821-6655-4433',
        brand: 'Samsung',
        model: 'Galaxy A24',
        color: 'Ungu',
        complaint: 'Layar berkedip',
        outcome: 'repaired',
        technicianId: 'u-yosua',
        lines: [
          line('part', 'Fleksibel LCD A24', 120_000),
          line('labour', 'Pasang fleksibel', 60_000),
        ],
        repairTypes: ['screen'],
        hoursAgo: 6 * 24,
        readyHoursAgo: 5 * 24,
        extraPhotos: [photoRow('before:m16'), photoRow('after:m17')],
      }),
      // In work five days, past the store's three: on the Terlambat list.
      ticket({
        id: 't-12',
        number: 'K7Q-0002',
        customer: 'Markus Wenda',
        phone: '0813-4455-6677',
        brand: 'Oppo',
        model: 'A57',
        color: 'Biru',
        complaint: 'Tidak bisa mengisi daya',
        outcome: 'in_repair',
        technicianId: 'u-yosua',
        lines: [
          line('part', 'Konektor cas A57', 60_000),
          line('labour', 'Ganti konektor', 50_000),
          // Practice asks the customer about it.
          ...(settled
            ? [
                line('part', 'Baterai A57', 180_000, {
                  status: 'proposed',
                  reason: 'Baterai kembung, harus diganti',
                  createdBy: 'u-yosua',
                }),
              ]
            : []),
        ],
        repairTypes: ['chargingPort'],
        hoursAgo: 5 * 24 + 4,
        extraPhotos: [photoRow('before:m18')],
      }),
      // Repaired at Rp 0 for a regular customer: it goes home free only with an owner's yes.
      ticket({
        id: 't-13',
        number: 'K7Q-0013',
        customer: 'Paulus Rumbiak',
        phone: '0812-7788-9900',
        brand: 'Samsung',
        model: 'Galaxy A14',
        color: 'Hitam',
        complaint: 'HP lambat',
        outcome: 'repaired',
        technicianId: 'u-budi',
        lines: [line('labour', 'Update software', 0)],
        repairTypes: ['software'],
        hoursAgo: 26,
        extraPhotos: [photoRow('before:m3'), photoRow('after:m5')],
      }),
    ].map(withTotals),
  );
}

const CUSTOMERS = [
  'Yakobus Mandowen',
  'Benny Kambu',
  'Corneles Waromi',
  'Debora Yoku',
  'Elias Mofu',
  'Fransina Ayomi',
  'Gerson Rumbewas',
  'Hana Sawaki',
  'Isak Kafiar',
  'Juliana Wanma',
  'Kornelius Mansawan',
  'Lea Rumaropen',
  'Markus Wamafma',
  'Novi Rumbrawer',
  'Obeth Inggamer',
  'Priska Mayor',
  'Rudi Hamadi',
  'Sarlota Rumere',
  'Thomas Indey',
  'Yuliana Sroyer',
  'Wempi Fonataba',
  'Siti Nurhaliza',
  'Ahmad Fauzi',
  'Rina Wulandari',
  'Budi Hartono',
];
const DEVICES: readonly (readonly [string, string, string])[] = [
  ['Samsung', 'Galaxy A15', 'Hitam'],
  ['Samsung', 'Galaxy A05s', 'Hijau'],
  ['Oppo', 'A18', 'Biru'],
  ['Oppo', 'Reno 8', 'Hitam'],
  ['Vivo', 'Y17s', 'Ungu'],
  ['Xiaomi', 'Redmi 13C', 'Hitam'],
  ['Xiaomi', 'Redmi Note 13', 'Biru'],
  ['Realme', 'C53', 'Emas'],
  ['Infinix', 'Hot 40i', 'Hijau'],
  ['iPhone', '11', 'Putih'],
  ['Tecno', 'Spark 20', 'Hitam'],
];
const PROBLEMS: readonly (readonly [string, string, number, string, number])[] = [
  ['LCD pecah, ada garis hijau', 'LCD original', 550_000, 'Pasang LCD', 100_000],
  ['Baterai cepat habis', 'Baterai', 180_000, 'Ganti baterai', 50_000],
  ['Tidak bisa cas', 'Konektor cas', 75_000, 'Servis konektor', 50_000],
  ['Speaker sember', 'Speaker', 70_000, 'Pasang speaker', 40_000],
  ['Kamera belakang tidak fokus', 'Kamera belakang', 210_000, 'Pasang kamera', 50_000],
  ['Mati total habis jatuh', 'IC power', 250_000, 'Servis mesin', 150_000],
  ['Lupa pola kunci layar', 'Flash ulang', 0, 'Reset dan flash', 100_000],
  ['Tombol volume macet', 'Fleksibel volume', 60_000, 'Pasang fleksibel', 40_000],
];
const OUTCOMES: readonly RepairOutcome[] = [
  'received',
  'in_repair',
  'in_repair',
  'waiting_for_parts',
  'repaired',
  'received',
  'in_repair',
];

/** A store's worth of extra tickets, dated over the past two weeks, spread over every queue. */
function storeTickets(): TicketDetailRow[] {
  return Array.from({ length: 48 }, (_, i) => {
    const [brand, model, colour] = DEVICES[(i * 7) % DEVICES.length]!;
    const [complaint, part, partPrice, labour, labourPrice] = PROBLEMS[(i * 5) % PROBLEMS.length]!;
    const outcome = OUTCOMES[i % OUTCOMES.length]!;
    const returned = i % 11 === 10;
    const unassigned = outcome === 'received' && i % 3 === 0;
    const lines = [
      ...(partPrice > 0 ? [line('part', part, partPrice)] : []),
      line('labour', labour, labourPrice),
    ];
    return withTotals(
      ticket({
        id: `t-s${String(i)}`,
        number: `K7P-${String(200 - i).padStart(4, '0')}`,
        customer: CUSTOMERS[i % CUSTOMERS.length]!,
        phone:
          i % 4 === 3
            ? null
            : `08${String(11 + (i % 9))}-${String(4000 + i * 37)}-${String(5100 + i * 53)}`,
        brand,
        model,
        color: colour,
        complaint,
        outcome: returned ? 'repaired' : outcome,
        technicianId: unassigned ? null : TECHNICIANS[i % TECHNICIANS.length]!,
        lines,
        hoursAgo: 3 + i * 6,
        ...(outcome === 'received' ? {} : { extraPhotos: [photoRow(`before:s${String(i)}`)] }),
        ...(returned ? { location: 'returned' as const } : {}),
      }),
    );
  });
}

/**
 * `?tickets=N` on a repair entry fills the store to N tickets, so the board can be timed at a busy
 * store's volume: the seeded six, then older history, nearly all of it already handed back.
 */
/** What the demo's scanner reads: a box QR code listing both IMEIs (the first is taken). */
export const DEMO_IMEI_CODE = 'IMEI1:356789104455660;IMEI2:351234567890124';

export function demoTicketCount(search: string): number {
  const count = Number(new URLSearchParams(search).get('tickets'));
  return Number.isInteger(count) && count > 0 ? count : 0;
}

/** Whether a preview URL makes everyone new here (`?newcomer=1`), so Latihan is offered. */
export function demoNewHere(search: string): boolean {
  return new URLSearchParams(search).get('newcomer') === '1';
}

/** Whether a preview URL makes the phone the person's own (`?own=1`), not one of the store's. */
export function demoOwnPhone(search: string): boolean {
  return new URLSearchParams(search).get('own') === '1';
}

/** Whether a preview URL asks for a full Perlu dicek (`?busy=1`): many requests and flagged records. */
export function demoBusy(search: string): boolean {
  return new URLSearchParams(search).get('busy') === '1';
}

/** Whether a preview URL's store sends WhatsApp messages by itself (`?whatsapp=1`). */
export function demoMessaging(search: string): boolean {
  return new URLSearchParams(search).get('whatsapp') === '1';
}

/** The bon limit a preview URL gives the customer of the phone ready at the counter (`?bon=500000`). */
export function demoKonterBon(search: string): number | null {
  return Number(new URLSearchParams(search).get('bon')) || null;
}

/** Whether a preview URL's bank account is shared with another store (`?sharedbank=1`). */
export function demoSharedBank(search: string): boolean {
  return new URLSearchParams(search).get('sharedbank') === '1';
}

/** Whether a preview URL's store has several bank accounts and QRIS codes (`?manybanks=1`). */
export function demoManyBanks(search: string): boolean {
  return new URLSearchParams(search).get('manybanks') === '1';
}

/**
 * A preview URL's salesperson: `?orders=waiting` for orders already at the cashier, `?orders=lost`
 * for a phone without internet, whose orders do not arrive.
 */
export function demoOrders(search: string): DemoRepairOptions['orders'] {
  const orders = new URLSearchParams(search).get('orders');
  return orders === 'waiting' || orders === 'lost' ? orders : undefined;
}

/** Whether a preview URL's store has a phone whose sales have not arrived (`?latedevice=1`). */
export function demoLateDevice(search: string): boolean {
  return new URLSearchParams(search).get('latedevice') === '1';
}

/** Whether a preview URL's other stores send phones here and repair this one's (`?stores=1`). */
export function demoBetweenStores(search: string): boolean {
  return new URLSearchParams(search).get('stores') === '1';
}

/** Whether a preview URL opens a store before its first day (`?new=1`). */
export function demoNewStore(search: string): boolean {
  return new URLSearchParams(search).get('new') === '1';
}

/** The cash entries a preview URL flags as come in after a count (`?flagged=m-1,m-5`), if any. */
export function demoFlaggedCash(search: string): readonly string[] | undefined {
  const flagged = new URLSearchParams(search).get('flagged');
  return flagged === null ? undefined : flagged.split(',').filter((id) => id !== '');
}

const HISTORY_FIRST = [
  'Yohanis',
  'Maria',
  'Markus',
  'Agustina',
  'Petrus',
  'Ruth',
  'Simon',
  'Dorkas',
  'Budi',
  'Dewi',
];
const HISTORY_LAST = [
  'Wenda',
  'Kogoya',
  'Tabuni',
  'Mandacan',
  'Rumbiak',
  'Kambu',
  'Yoku',
  'Mofu',
  'Krey',
  'Sawaki',
];
const HISTORY_DEVICES = [
  ['Samsung', 'Galaxy A14'],
  ['Oppo', 'A17'],
  ['Vivo', 'Y17s'],
  ['Xiaomi', 'Redmi Note 12'],
  ['Realme', 'C55'],
  ['Infinix', 'Hot 40'],
  ['Apple', 'iPhone 11'],
] as const;

/** Older tickets after the seeded ones, deterministic so timings compare run to run. */
function historyTickets(count: number): TicketDetailRow[] {
  let seed = 7;
  const next = (): number => {
    seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648;
    return seed / 2_147_483_648;
  };
  const pick = <T,>(items: readonly T[]): T => items[Math.floor(next() * items.length)]!;
  return Array.from({ length: count }, (_, i) => {
    const [brand, model] = pick(HISTORY_DEVICES);
    // One in twenty is still in the shop; the rest were repaired, or cancelled, and handed back.
    const open = next() < 0.05;
    const cancelled = !open && next() < 0.08;
    return withTotals(
      ticket({
        id: `h-${String(i)}`,
        number: `K7Q-H${String(i).padStart(5, '0')}`,
        customer: `${pick(HISTORY_FIRST)} ${pick(HISTORY_LAST)}`,
        phone: `08${String(Math.floor(next() * 1e10)).padStart(10, '0')}`,
        brand,
        model,
        color: 'Hitam',
        complaint: 'Layar retak',
        outcome: open ? 'in_repair' : cancelled ? 'cancelled' : 'repaired',
        technicianId: pick(TECHNICIANS),
        lines: [line('part', 'LCD', 450_000), line('labour', 'Pasang LCD', 50_000)],
        hoursAgo: 150 + i * 0.6,
        location: open ? 'in_store' : 'returned',
        ...(cancelled
          ? {
              cancel: {
                fee: 0,
                standardFee: 50_000,
                by: 'u-andi',
                reason: 'Batal',
                hoursAgo: 140 + i * 0.6,
              },
            }
          : {}),
      }),
    );
  });
}

/** The servisan Gaji pays past commission for: opened from there, kept out of the store's lists. */
function pastServisan(): TicketDetailRow[] {
  return DEMO_PAST_SERVISAN.map(([id, number, device, customer, days, charge, partCost]) => {
    const [brand = '', ...model] = device.split(' ');
    return withTotals(
      ticket({
        id,
        number,
        customer,
        phone: null,
        brand,
        model: model.join(' '),
        color: 'Hitam',
        complaint: 'Layar retak',
        outcome: 'repaired',
        technicianId: 'u-budi',
        lines:
          partCost === 0
            ? [line('labour', 'Servis layar', charge)]
            : [line('part', 'Layar', charge - 50_000), line('labour', 'Pasang layar', 50_000)],
        repairTypes: ['screen'],
        hoursAgo: (days + 1) * 24,
        readyHoursAgo: days * 24 + 2,
        location: 'returned',
        returnedBy: 'u-siti',
        returnedHoursAgo: days * 24,
      }),
    );
  });
}

function withTotals(row: TicketDetailRow): TicketDetailRow {
  const counted = row.quoteLines.filter((l) => l.status === 'intake' || l.status === 'applied');
  const reminded = reminderSummary(row.events, row.readyAt);
  return {
    ...row,
    quoteTotal: counted.reduce((sum, l) => sum + l.amount, 0),
    pendingProposals: pricesOpen(row)
      ? row.quoteLines.filter((l) => l.status === 'proposed').length
      : 0,
    reminders: reminded?.count ?? 0,
    remindedAt: reminded?.lastAt ?? null,
  };
}

/**
 * A stand-in photo per media id, portrait like a phone shot, tinted so swiping shows a change. It
 * reads "demo photo", so a screenshot never passes for real evidence.
 */
export function placeholderUri(mediaId: string): string {
  if (mediaId === DEMO_COST_NOTA_ID) return demoNotaUri();
  if (mediaId === DEMO_CARD_SLIP_ID) return demoSlipUri();
  const n = parseInt(mediaId.slice(-4), 16) || 0;
  const hue = (n * 47) % 360;
  return `data:image/svg+xml;utf8,${encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" width="300" height="400"><rect width="300" height="400" fill="hsl(${String(hue)},18%,82%)"/><rect x="95" y="70" width="110" height="220" rx="16" fill="hsl(${String(hue)},14%,52%)"/><text x="150" y="350" font-family="sans-serif" font-size="22" text-anchor="middle" fill="#3d4450">demo photo ${String(n)}</text></svg>`,
  )}`;
}

/** The demo's fuel nota: a narrow printed slip whose total is below what was recorded. */
function demoNotaUri(): string {
  const line = (y: number, left: string, right = '') =>
    `<text x="24" y="${String(y)}">${left}</text><text x="276" y="${String(y)}" text-anchor="end">${right}</text>`;
  return `data:image/svg+xml;utf8,${encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" width="300" height="400"><rect width="300" height="400" fill="#f4f1ea"/><g font-family="monospace" font-size="15" fill="#2f3136"><text x="150" y="44" text-anchor="middle" font-size="18" font-weight="bold">SPBU 84.981.01</text><text x="150" y="66" text-anchor="middle">Jl. Yos Sudarso, Manokwari</text>${line(110, 'Pertalite')}${line(132, '1,98 L x 10.000', '19.800')}${line(154, 'Pembulatan', '200')}<line x1="24" y1="176" x2="276" y2="176" stroke="#2f3136" stroke-dasharray="4 4"/><g font-weight="bold" font-size="17">${line(204, 'TOTAL', '20.000')}</g>${line(232, 'TUNAI', '20.000')}<text x="150" y="300" text-anchor="middle">Terima kasih</text></g></svg>`,
  )}`;
}

/** The demo's card machine slip, printed at settlement: its total is what the counter types. */
function demoSlipUri(): string {
  const line = (y: number, left: string, right = '') =>
    `<text x="24" y="${String(y)}">${left}</text><text x="276" y="${String(y)}" text-anchor="end">${right}</text>`;
  return `data:image/svg+xml;utf8,${encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" width="300" height="400"><rect width="300" height="400" fill="#fbfbf8"/><g font-family="monospace" font-size="15" fill="#2f3136"><text x="150" y="44" text-anchor="middle" font-size="18" font-weight="bold">BANK CONTOH</text><text x="150" y="66" text-anchor="middle">SETTLEMENT</text>${line(110, 'TERMINAL', '00000000')}${line(132, 'BATCH', '000214')}<line x1="24" y1="152" x2="276" y2="152" stroke="#2f3136" stroke-dasharray="4 4"/>${line(180, 'DEBIT 5', '4.830.000')}${line(202, 'KREDIT 2', '2.425.000')}<line x1="24" y1="222" x2="276" y2="222" stroke="#2f3136" stroke-dasharray="4 4"/><g font-weight="bold" font-size="17">${line(250, 'TOTAL 7', '7.255.000')}</g><text x="150" y="310" text-anchor="middle">SETTLEMENT BERHASIL</text></g></svg>`,
  )}`;
}

export interface DemoRepairOptions {
  /** The clock the tickets are dated against; the phone harness keeps its fixed one. */
  readonly now?: number | undefined;
  /** `store` adds a few dozen more tickets, so lists are seen at a real store's volume. */
  readonly volume?: 'sample' | 'store' | undefined;
  /** Fills the store with older history up to this many tickets, to time lists at volume. */
  readonly tickets?: number | undefined;
  /** Cash entries that came in after a count they predate; last night's float when left out. */
  readonly flaggedCash?: readonly string[] | undefined;
  /**
   * A dozen more requests waiting on an owner, with long reasons, so Perlu dicek is seen full; and
   * commission on sales is on, so a seller's pay lists what they sold.
   */
  readonly busyAttention?: boolean | undefined;
  /** A store before its first day: no items, no money yet, for "Siapkan toko" (store-setup.tsx). */
  readonly newStore?: boolean | undefined;
  /** Nobody has been offered Latihan yet, so it is offered at once. */
  readonly newHere?: boolean | undefined;
  /**
   * For Latihan: without the previews' loose ends (a price still unanswered, a kasbon paid back
   * twice), which would contradict what a lesson says of the same person.
   */
  readonly settled?: boolean | undefined;
  /**
   * Another store sent a phone here to repair, and one sent to another store is repaired and billed
   * by it at once. Left out, none is on its way and a phone sent there waits to be taken in.
   */
  readonly betweenStores?: boolean | undefined;
  /** The bon limit of the customer whose phone waits at the counter; null for none (`demoKonterBon`). */
  readonly konterBon?: number | null | undefined;
  /** The bank account takes another store's money too (`demoSharedBank`). */
  readonly sharedBank?: boolean | undefined;
  /** Several bank accounts, each with its QRIS code (`demoManyBanks`). */
  readonly manyBanks?: boolean | undefined;
  /** The store has a salesperson, and where the orders they send stand (`demoOrders`). */
  readonly orders?: 'waiting' | 'lost' | undefined;
  /** A phone of the store took cash and has been silent since (`demoLateDevice`). */
  readonly lateDevice?: boolean | undefined;
  /** The store sends WhatsApp messages by itself, and two did not arrive. */
  readonly messaging?: boolean | undefined;
  /**
   * Which permissions' actions the screens are offered, as the core's `offers` on a store visit;
   * every one when left out.
   */
  readonly offers?: ((permission: string) => boolean) | undefined;
  /**
   * For Latihan: what the person practising may do, instead of what the made-up person they stand in
   * for may.
   */
  readonly practising?: Pick<DemoPerson, 'permissions' | 'limits'> | undefined;
  /** Barcode labels print as a phone's: A4 sheets, not the counter PC's label roll. */
  readonly labelSheets?: boolean | undefined;
}

/**
 * Linking a number in the demo: the first look after it starts hears from another number, and once
 * that is corrected the next hears from it. The owner's own WhatsApp, once linked, serves another
 * store too, so leaving it here offers it again.
 */
function demoNumber(linked: boolean): WhatsAppNumberPort {
  const OTHER = '6281148001235';
  const ELSEWHERE = ['Bolusi Waisai'];
  const NOBODY = { whose: 'store' as const, personName: null, otherStores: [] };
  let looks = 0;
  let number: WhatsAppNumber | null = linked
    ? {
        id: '0193b7de-5a0c-7f16-8e2b-c94d17fa60e2',
        phoneNumber: '6281148001234',
        step: 'linked',
        setup: null,
        otherNumber: null,
        healthy: true,
        ...NOBODY,
      }
    : null;
  let own: OwnWhatsApp | null = null;
  const done = (next: WhatsAppNumber | null) => {
    number =
      next?.whose === 'mine' && next.step === 'linked' ? { ...next, otherStores: ELSEWHERE } : next;
    if (number?.otherStores === ELSEWHERE) {
      own = { phoneNumber: number.phoneNumber, stores: ELSEWHERE };
    }
    return Promise.resolve({
      kind: 'done' as const,
      number,
      own: number === null ? own : null,
    });
  };
  return {
    read: () => {
      if (number?.step !== 'address') return done(number);
      looks += 1;
      if (number.phoneNumber === OTHER) return done({ ...number, step: 'key', otherNumber: null });
      return done(looks > 1 ? { ...number, otherNumber: OTHER } : number);
    },
    begin: (phone, personal) => {
      if (personal && own !== null) {
        return done({
          id: '0193b7de-5a0c-7f16-8e2b-c94d17fa60e3',
          phoneNumber: own.phoneNumber,
          step: 'linked',
          setup: null,
          otherNumber: null,
          healthy: true,
          ...NOBODY,
          whose: 'mine',
        });
      }
      return done({
        id: '0193b7de-5a0c-7f16-8e2b-c94d17fa60e3',
        phoneNumber: whatsAppNumber(phone) ?? OTHER,
        ...NOBODY,
        whose: personal ? 'mine' : 'store',
        step: 'address',
        setup: {
          address:
            'https://api.example.com/whatsapp/0192f3a1-7c4e-7b2a-9d51-3e8fa6c2d7b4/0193b7de-5a0c-7f16-8e2b-c94d17fa60e3/contoh-alamat-rahasia-nomor-toko-sorong-0001',
          verifyToken: 'contoh-token-periksa-nomor-toko-sorong-0001',
        },
        otherNumber: null,
        healthy: false,
      });
    },
    saveKey: (_id, apiKey) =>
      apiKey.endsWith('salah')
        ? Promise.resolve({ kind: 'failed' as const, reason: 'keyRefused' as const })
        : done({ ...number!, step: 'linked', setup: null, healthy: true }),
    unlink: () => done(null),
  };
}

/** The messages a store that sends them (`messaging`) could not deliver, by servisan. */
const UNDELIVERED: ReadonlyMap<string, MessageFailure> = new Map([
  ['t-2', 'limit'],
  ['t-4', 'unreachable'],
]);

/** What customers of a store that sends messages (`messaging`) wrote back: hours ago, kind, words. */
const REPLIES: ReadonlyMap<string, readonly (readonly [number, string, string])[]> = new Map([
  [
    't-2',
    [
      [19, 'text', 'Selamat siang kak, HP saya Oppo biru'],
      [18, 'audio', ''],
      [3, 'image', 'Kemarin baterainya sudah kembung begini'],
      [
        2,
        'text',
        'Kalau ganti baterai, berapa lama selesai? Saya perlu HP ini untuk kerja besok pagi',
      ],
      [1, 'text', 'Setuju kak'],
    ],
  ],
  ['t-1', [[1, 'text', 'Saya tunggu di depan toko']]],
]);

/** The demo runtime, plus switching who acts, so "switch user" in the preview keeps the same tickets. */
export type DemoRepairRuntime = RepairRuntime & { actAs(role: DemoRepairRole): void };

/** The demo role a roster user signs in as, if they have one. */
export function demoRoleOf(userId: string): DemoRepairRole | undefined {
  return (Object.keys(DEMO_REPAIR_ROLES) as DemoRepairRole[]).find(
    (role) => DEMO_REPAIR_ROLES[role].userId === userId,
  );
}

/** What a colleague may do: their demo role's, a technician's for the rest of the repair staff. */
function demoMay(userId: string, permission: string): boolean {
  const role = demoRoleOf(userId) ?? (TECHNICIANS.includes(userId) ? 'technician' : undefined);
  if (role === undefined) return false;
  const permissions: readonly string[] = DEMO_REPAIR_ROLES[role].permissions;
  return permissions.includes(permission);
}

/** Everyone has answered the offer of Latihan, and two of Karyawan have done some lessons. */
function demoPractised(now: number): readonly PracticeMarkRow[] {
  const mark = (role: DemoRepairRole, what: string): PracticeMarkRow => ({
    userId: DEMO_REPAIR_ROLES[role].userId,
    mark: what,
    markedAt: now,
  });
  return [
    ...(Object.keys(DEMO_REPAIR_ROLES) as DemoRepairRole[]).flatMap((role) => [
      mark(role, PRACTICE_LATER),
      mark(role, PRACTICE_LATER_OWN_PHONE),
      ...LEARN_PAGES.map((page) => mark(role, putAwayMark(page))),
    ]),
    mark('technician', 'take'),
    mark('manager', 'decide'),
    mark('manager', 'handover'),
    mark('manager', 'receive'),
  ];
}

export function demoRepairRuntime(
  role: DemoRepairRole = 'owner',
  {
    now = DEMO_NOW,
    volume = 'sample',
    tickets: ticketCount = 0,
    flaggedCash = ['m-1'],
    busyAttention = false,
    labelSheets: onSheets = false,
    newStore = false,
    newHere = false,
    settled = false,
    messaging = false,
    betweenStores = false,
    konterBon = null,
    sharedBank = false,
    manyBanks = false,
    orders,
    lateDevice = false,
    offers = () => true,
    practising,
  }: DemoRepairOptions = {},
): DemoRepairRuntime {
  HARNESS_NOW = now;
  const clock = demoClock(now);
  let actor: DemoPerson = { ...DEMO_REPAIR_ROLES[role], ...practising };
  /** What anyone here may do: whoever acts by their own permissions, a colleague by their role's. */
  const may = (userId: string, permission: string): boolean =>
    userId === actor.userId ? actor.permissions.includes(permission) : demoMay(userId, permission);
  /** Whether they hold an owner's power, as the rules ask it (money/rules.ts). */
  const holdsOwnerPower = (userId: string): boolean =>
    OWNER_POWER_PERMISSIONS.some((permission) => may(userId, permission));
  let seeded = [...seedTickets(settled), ...(volume === 'store' ? storeTickets() : [])].map(
    (one): TicketDetailRow =>
      messaging && one.location === 'in_store' && one.customerPhone !== null
        ? { ...one, messagesAgreed: true, failedMessage: UNDELIVERED.get(one.id) ?? null }
        : one,
  );
  /** Customers recorded twice, joined into the record kept ("Gabungkan pelanggan yang sama"). */
  const joinedInto = new Map<string, string>();
  const keptOf = (customerId: string): string => joinedInto.get(customerId) ?? customerId;
  /** Every record of the customer this one belongs to, the kept one first. */
  const recordsOf = (customerId: string): readonly string[] => {
    const kept = keptOf(customerId);
    return [kept, ...[...joinedInto].filter(([, into]) => into === kept).map(([id]) => id)];
  };
  /** Customers added at the till, whether a phone of theirs came in since or not. */
  const tillCustomers: DemoCustomer[] = [];
  if (betweenStores) {
    // A phone another store sent, repaired here and waiting to go back to it.
    seeded = seeded.map((t) =>
      t.id === 't-4'
        ? {
            ...t,
            customerName: DEMO_OTHER_STORES[0].name,
            customerPhone: null,
            forStore: {
              id: 'job-0',
              fromStoreId: DEMO_OTHER_STORES[0].id,
              ticketNumber: 'M2K-0031',
              // Fetched by its store before the handover was recorded.
              closedAt: now - 2 * HOUR,
            },
          }
        : t,
    );
  }
  let tickets = [...seeded, ...historyTickets(Math.max(0, ticketCount - seeded.length))];
  const past = pastServisan();
  let counter = 14;
  let options: IntakeOptionSettings = { lists: DEFAULT_INTAKE_OPTIONS, hidden: NOTHING_HIDDEN };
  let optionIds = 0;
  /** Each list the business saved, for what an earlier version of it had. */
  const savedLists: { readonly list: string; readonly items: readonly IntakeOption[] }[] = [];
  let cancelFees = { beforeWork: 0, afterWork: 50_000, unrepairable: 0 };
  let uncollectedLimit = DEFAULT_UNCOLLECTED_DAYS;
  let lateLimit = DEFAULT_LATE_DAYS;
  let storeMessages: StoreMessages = { sends: messaging, monthlyLimit: DEFAULT_MESSAGE_LIMIT };
  // Yosua does only the board-level work: "Keahlian teknisi" and the picker show it.
  let skills: readonly { userId: string; repairTypes: readonly string[] }[] = [
    { userId: 'u-yosua', repairTypes: ['noPower', 'waterDamage'] },
  ];
  // When each servisan's customer started waiting in the store, for the queue's order.
  const waitingSince = new Map<string, number>();
  let lastCheck: PhoneCheckRow | null = null;
  let checks = 0;
  let paymentsTaken = 0;
  let customersMade = 0;
  // A review link is set, so the demo shows the review ask too.
  let reminderSettings: ReminderSettings = {
    ...DEFAULT_REMINDER_SETTINGS,
    reviewLink: 'https://g.page/r/contoh-ulasan',
  };
  let printSettings: PrintSettings = {
    name: null,
    address: 'Jl. Trikora No. 12, Wamena',
    phone: '0821-9876-5432',
    logo: null,
    logoOnDotMatrix: false,
    uncollectedDays: uncollectedLimit,
    intakeTerms: null,
    handoverTerms: null,
    receiptNote: null,
  };
  let paper: PaperSettings | null = null;
  const listeners = new Set<() => void>();
  const notify = (): void => {
    for (const listener of listeners) listener();
  };
  // The business's price list and this store's own prices.
  const prices = demoPrices({
    now,
    notify,
    typeOrder: () => options.lists.repairTypes.map((type) => type.id),
    gradeOrder: () => options.lists.grades.map((grade) => grade.id),
    everListed: (list, id) =>
      [
        DEFAULT_INTAKE_OPTIONS[list],
        ...savedLists.filter((saved) => saved.list === list).map((saved) => saved.items),
      ].some((items) => items.some((item) => item.id === id)),
    partInBarang: (itemId) => inventory.demoItem(itemId),
    addedParts: () => inventory.demoAddedParts(),
  });
  let incoming: readonly StoreJobRow[] = betweenStores
    ? [
        {
          id: 'job-1',
          fromStoreId: DEMO_OTHER_STORES[1].id,
          ticketNumber: 'M4R-0087',
          deviceBrand: 'Samsung',
          deviceModel: 'Galaxy A54',
          deviceColor: 'Hitam',
          deviceImei: null,
          devicePasscode: null,
          complaint: 'Mati total setelah kena air',
          note: 'Pelanggan minta data tidak dihapus',
          sentAt: now - 5 * HOUR,
          customerId: null,
          claimOf: null,
        },
        // One repaired here before, back while its warranty runs.
        ...tickets
          .flatMap((t) => {
            const until = warrantyUntil(t.repairTypes, t.returnedAt);
            return t.outcome === 'repaired' && until !== null && until > now ? [{ t, until }] : [];
          })
          .slice(0, 1)
          .map(({ t, until }) => ({
            id: 'job-2',
            fromStoreId: DEMO_OTHER_STORES[0].id,
            ticketNumber: 'M2K-0044',
            deviceBrand: t.deviceBrand,
            deviceModel: t.deviceModel,
            deviceColor: t.deviceColor,
            deviceImei: t.deviceImei,
            devicePasscode: null,
            complaint: 'Layar kembali bergaris',
            note: '',
            sentAt: now - 2 * HOUR,
            customerId: t.customerId,
            claimOf: {
              ticketId: t.id,
              customerId: t.customerId,
              ticketNumber: t.ticketNumber,
              warrantyUntil: until,
            },
          })),
      ]
    : [];
  const storeHours = demoStoreHours({ now: () => now, notify });
  const bookings = demoBookings({
    now,
    hours: storeHours.hours,
    notify,
    actorName: () => actor.name,
    neededPart: { itemId: DEMO_BOOKED_PART, name: 'Baterai Xiaomi Redmi Note 12 Original' },
    isPart: (itemId) => inventory.demoItem(itemId)?.archived === false,
  });

  // Recorded as the command does: the store's list now, a kept type keeps its terms.
  const recordedTypes = (
    ids: unknown,
    grades: unknown,
    kept: TicketDetailRow['repairTypes'],
  ): TicketDetailRow['repairTypes'] => {
    const offered = storeIntakeOptions(options);
    const recorded = recordRepairTypes(
      (ids as string[] | undefined) ?? [],
      offered.repairTypes,
      kept,
      (grades as Record<string, string> | undefined) ?? {},
      offered.grades,
    );
    if ('types' in recorded) return recorded.types;
    throw Object.assign(new Error('not on the list'), { code: 'VALIDATION_FAILED' });
  };

  const find = (ticketId: string): TicketDetailRow => {
    const found = [...tickets, ...past].find((t) => t.id === ticketId);
    if (found === undefined) throw new DomainError('ENTITY_NOT_FOUND');
    return found;
  };
  // The links between a claim and its servisan, read as the device's query joins them.
  /** As getTicket reads it: what the customer's deposit paid on it, and what is left there. */
  const ticketDeposit = (t: TicketDetailRow): TicketDetailRow['deposit'] => {
    const paid = (ledger.documentMoney(t.id)?.entries ?? [])
      .filter(
        (e) =>
          e.kind === 'payment_received' &&
          e.voidedAt === null &&
          e.account === SYSTEM_ACCOUNT.customerDeposits,
      )
      .reduce((sum, e) => sum + e.amount, 0);
    return paid === 0 ? null : { paid, left: Math.max(0, ledger.depositLeft(t.customerId)) };
  };
  /** As getTicket reads it: when the phone last went home. */
  const handedOverAt = (t: TicketDetailRow): number | null =>
    t.location === 'returned'
      ? (t.events.filter((e) => e.kind === REPAIR_OP.deviceReturned).at(-1)?.at ?? t.returnedAt)
      : null;
  /** As getTicket reads it: when a phone taken home on bon is to be paid. */
  const ticketBill = (t: TicketDetailRow): TicketDetailRow['bill'] => {
    if (!permitted.has(M.read)) return null;
    const charged = ledger.documentMoney(t.id)?.entries.some((e) => e.kind === 'charge_recorded');
    const since = handedOverAt(t);
    const owing =
      t.location === 'returned' &&
      amountOwed(t) > (t.downPayment ?? 0) &&
      charged &&
      since !== null;
    return { dueAt: owing ? (salesDemo?.repairDueOn(t.customerId, since) ?? null) : null };
  };
  /** Whether a part was taken for the servisan a claim is on, or for any claim on it. */
  const claimPartTaken =
    (t: TicketDetailRow) =>
    (itemId: string): boolean =>
      tickets
        .filter(
          (other) =>
            other.id === t.claimOfTicketId ||
            (t.claimOfTicketId !== null && other.claimOfTicketId === t.claimOfTicketId),
        )
        .some((other) => inventory.demoTakenFor(itemId, other.id));
  const withClaims = (t: TicketDetailRow): TicketDetailRow => {
    const claimed = tickets.find((other) => other.id === t.claimOfTicketId);
    return {
      ...t,
      ...summary(t),
      keptCustomerId: keptOf(t.customerId),
      photos: [...t.photos].sort((a, b) => (a.slot < b.slot ? -1 : 1)),
      deposit: ticketDeposit(t),
      bill: ticketBill(t),
      handedOverAt: handedOverAt(t),
      downPaymentSettled:
        permitted.has(M.read) &&
        (ledger.documentMoney(t.id)?.entries ?? []).some(
          (e) => e.kind === 'charge_recorded' || e.kind === 'refund_paid',
        ),
      claimOf:
        claimed === undefined
          ? null
          : {
              id: claimed.id,
              ticketNumber: claimed.ticketNumber,
              repairTypes: claimed.repairTypes,
              returnedAt: claimed.returnedAt,
            },
      claims: tickets
        .filter((other) => other.claimOfTicketId === t.id)
        .map(({ id, ticketNumber, location }) => ({
          id,
          ticketNumber,
          inStore: location === 'in_store',
        }))
        .reverse(),
    };
  };
  // What each servisan was before its latest change, so the demo can take that change back.
  const beforeChange = new Map<string, TicketDetailRow>();
  // What each cancelled servisan's status said before its cancel, which Buka lagi puts back.
  const noteBeforeCancel = new Map<string, string | null>();
  const historyEntry = (
    kind: string,
    detail: Readonly<Record<string, unknown>>,
    at: number,
  ): TicketDetailRow['events'][number] => ({
    id: `ev-${String(Math.random())}`,
    kind,
    actorId: actor.userId,
    actorName: actor.name,
    technicianName:
      kind === REPAIR_OP.technicianAssigned
        ? (DEMO_NAMES.get(String(detail['technicianId'])) ?? null)
        : null,
    at,
    detail,
  });
  /** Changes a servisan, with its history entry as the device records it. */
  const update = (
    ticketId: string,
    kind: string,
    patch: Partial<TicketDetailRow>,
    detail: Readonly<Record<string, unknown>> = {},
    // What the same tap recorded before it: whoever takes the servisan over, and their photos.
    first: readonly (readonly [kind: string, detail: Readonly<Record<string, unknown>>])[] = [],
  ) => {
    const at = clock.tick();
    beforeChange.set(ticketId, find(ticketId));
    tickets = tickets.map((t) =>
      t.id === ticketId
        ? withTotals({
            ...t,
            ...patch,
            updatedAt: HISTORY_ONLY.has(kind) ? t.updatedAt : at,
            events: [
              ...t.events,
              ...first.map(([before, of]) => historyEntry(before, of, at)),
              historyEntry(kind, detail, at),
            ],
          })
        : t,
    );
    notify();
    return { ticketId };
  };
  /** Whoever starts or finishes a servisan holds it, and takes it over in the same tap. */
  const takenWith = (t: TicketDetailRow, stage: string, photos: readonly MediaRef[]) => [
    ...(t.technicianId === actor.userId ? [] : [claimEntry(t)]),
    ...(photos.length === 0
      ? []
      : [[REPAIR_OP.workPhotosAdded, { stage, count: photos.length }] as const]),
  ];
  const claimEntry = (t: TicketDetailRow) =>
    [REPAIR_OP.ticketClaimed, { technicianId: actor.userId, from: t.technicianId }] as const;
  /** What a customer has paid is Kas's record, not one of the servisan's history. */
  const paid = (ticketId: string, downPayment: number | null) => {
    tickets = tickets.map((t) => (t.id === ticketId ? { ...t, downPayment } : t));
    notify();
    return { ticketId };
  };
  const addPhotos = (t: TicketDetailRow, stage: string, refs: readonly MediaRef[]) => [
    ...t.photos,
    ...refs.map((ref) => photoRow(`${stage}:${ref.mediaId}`, ref)),
  ];
  /** Who acts, as the rules judge them: what they may do, not what a store visit offers. */
  const judged = (): DemoActor => {
    const held = new Set<string>(actor.permissions);
    return {
      userId: actor.userId,
      holds: (id) => held.has(id),
      roomOf: (id, record) => demoRoomOf(actor, id, record),
    };
  };
  const claimed = (ticketId: string): boolean =>
    tickets.some((other) => other.claimOfTicketId === ticketId);
  const page = <T,>(rows: readonly T[]) => Promise.resolve({ rows, nextCursor: null });
  // Pages like the device's `listTickets`: `limit` rows, with the next offset as the cursor.
  const paged = <T,>(rows: readonly T[], input: Input) => {
    const start = Number(input['cursor'] ?? 0);
    const end = start + Number(input['limit'] ?? 50);
    return Promise.resolve({
      rows: rows.slice(start, end),
      nextCursor: end < rows.length ? String(end) : null,
    });
  };
  // Kept between searches and rebuilt only after a change, as the device's search cache does.
  let ticketIndex: { readonly of: readonly TicketDetailRow[]; readonly index: FuzzyIndex } | null =
    null;
  const ticketSearch = (): FuzzyIndex => {
    if (ticketIndex?.of !== tickets) {
      ticketIndex = {
        of: tickets,
        index: new FuzzyIndex(
          tickets.map((t) => ({
            id: t.id,
            text: [t.customerName, t.deviceBrand, t.deviceModel, t.complaint],
            phones: [t.customerPhone],
            numbers: [t.deviceImei],
            codes: [t.ticketNumber, t.forStore?.ticketNumber ?? null],
            rank: t.createdAt,
          })),
        ),
      };
    }
    return ticketIndex.index;
  };
  /** Its customer as the record they are kept under names them, with a number of any of theirs. */
  const contactOf = (
    t: TicketDetailRow,
  ): Pick<TicketDetailRow, 'customerName' | 'customerPhone'> => {
    const { customerName, customerPhone } = t;
    const records = recordsOf(t.customerId);
    if (records.length === 1) return { customerName, customerPhone };
    const known = people();
    const mine = records.flatMap((id) => known.get(id) ?? []);
    return { customerName: mine[0]?.name ?? customerName, customerPhone: phoneOf(mine) };
  };
  /** A servisan as a list shows it, without what only its page reads. */
  const summary = (t: TicketDetailRow): TicketSummaryRow => {
    const seesMoney = permitted.has(M.read);
    return {
      id: t.id,
      ticketNumber: t.ticketNumber,
      customerId: t.customerId,
      ...contactOf(t),
      deviceBrand: t.deviceBrand,
      deviceModel: t.deviceModel,
      deviceColor: t.deviceColor,
      deviceImei: t.deviceImei,
      complaint: t.complaint,
      outcome: t.outcome,
      outcomeNote: t.outcomeNote,
      location: t.location,
      technicianId: t.technicianId,
      technicianName: t.technicianName,
      quoteTotal: t.quoteTotal,
      estimatedReadyAt: t.estimatedReadyAt,
      pendingProposals: t.pendingProposals,
      createdAt: t.createdAt,
      updatedAt: t.updatedAt,
      cancelFee: t.cancelFee,
      cancelStandardFee: t.cancelStandardFee,
      unrepairableReason: t.unrepairableReason,
      outAt: t.outAt,
      outTo: t.outTo,
      outPhone: t.outPhone,
      outByName: t.outByName,
      cancelledBy: t.cancelledBy,
      cancelledByName: t.cancelledByName,
      cancelledAt: t.cancelledAt,
      paymentsReadable: seesMoney,
      downPayment: seesMoney ? t.downPayment : null,
      reduced: seesMoney ? t.reduced : 0,
      readyAt: t.readyAt,
      missingSince: t.missingSince,
      reminders: t.reminders,
      remindedAt: t.remindedAt,
      waiting: t.waiting,
      bookedAt: t.bookedAt,
      messagesAgreed: t.messagesAgreed,
      failedMessage: t.failedMessage,
    };
  };

  // The same filters and sorts `listTickets` applies on a device, over the demo's rows.
  const filterTickets = (raw: unknown, cancelledOnly: boolean): TicketDetailRow[] => {
    const f = (raw ?? {}) as Record<string, unknown>;
    const outcomes = f['outcomes'] as string[] | undefined;
    const technicianIds = f['technicianIds'] as string[] | undefined;
    const brands = (f['brands'] as string[] | undefined)?.map((b) => b.trim().toLowerCase());
    const from = f['receivedFrom'] as number | undefined;
    const before = f['receivedBefore'] as number | undefined;
    const readyBefore = f['readyBefore'] as number | undefined;
    const ids = f['ids'] as string[] | undefined;
    const missing = f['missing'] === true;
    const readyFrom = f['readyFrom'] as number | undefined;
    const pickupDue = f['pickupDue'] as
      | { days: number[]; readyFrom: number; readyBefore: number; today: number; offsetMs: number }
      | undefined;
    const reviewDue = f['reviewDue'] as
      { days: number; today: number; offsetMs: number } | undefined;
    const askedCustomers = new Set(
      tickets.filter((t) => reviewAsked(t.events)).map((t) => keptOf(t.customerId)),
    );
    const dueForReview = (t: TicketDetailRow): boolean => {
      if (reviewDue === undefined) return true;
      if (t.location !== 'returned' || t.outcome !== 'repaired' || t.returnedAt === null) {
        return false;
      }
      const day = storeDay(t.returnedAt, reviewDue.offsetMs) + reviewDue.days;
      return (
        t.claimOfTicketId === null &&
        !claimed(t.id) &&
        t.customerPhone !== null &&
        !askedCustomers.has(keptOf(t.customerId)) &&
        day <= reviewDue.today &&
        day + REVIEW_WINDOW_DAYS > reviewDue.today
      );
    };
    const heldByNobody = (t: TicketDetailRow): boolean =>
      t.technicianId === null || !TECHNICIANS.includes(t.technicianId);
    return tickets.filter(
      (t) =>
        (outcomes === undefined || outcomes.includes(t.outcome)) &&
        (f['location'] === undefined || t.location === f['location']) &&
        (f['outside'] === undefined || (t.outAt !== null) === f['outside']) &&
        (f['outBefore'] === undefined || (t.outAt !== null && t.outAt < Number(f['outBefore']))) &&
        (ids === undefined || ids.includes(t.id)) &&
        (f['customerId'] === undefined ||
          keptOf(t.customerId) === keptOf(String(f['customerId']))) &&
        (f['technicianId'] === undefined || t.technicianId === f['technicianId']) &&
        (technicianIds === undefined
          ? f['unassigned'] !== true || heldByNobody(t)
          : (t.technicianId !== null && technicianIds.includes(t.technicianId)) ||
            (f['unassigned'] === true && heldByNobody(t))) &&
        (f['hasPendingProposals'] !== true || t.pendingProposals > 0) &&
        (from === undefined || t.createdAt >= from) &&
        (before === undefined || t.createdAt < before) &&
        (readyBefore === undefined || (t.readyAt !== null && t.readyAt < readyBefore)) &&
        (readyFrom === undefined || (t.readyAt !== null && t.readyAt >= readyFrom)) &&
        (pickupDue === undefined ||
          (t.customerPhone !== null &&
            ((t.failedMessage !== null && t.readyAt === null) ||
              (t.readyAt !== null &&
                t.missingSince === null &&
                t.readyAt >= pickupDue.readyFrom &&
                t.readyAt < pickupDue.readyBefore &&
                (t.failedMessage !== null ||
                  pickupReminderDue(t.readyAt, t.remindedAt, pickupDue.days, pickupDue)))))) &&
        dueForReview(t) &&
        (brands === undefined || brands.includes(t.deviceBrand.trim().toLowerCase())) &&
        (!missing || t.missingSince !== null) &&
        (!cancelledOnly || t.cancelledAt !== null),
    );
  };
  const compareBy = (sort: string) => {
    // The work queue, as the device orders it (queries.ts `queueOrder`).
    if (sort === 'queue.asc') {
      const waited = (t: TicketDetailRow) =>
        t.waiting ? (waitingSince.get(t.id) ?? t.createdAt) : Number.MAX_SAFE_INTEGER;
      return (a: TicketDetailRow, b: TicketDetailRow): number =>
        waited(a) - waited(b) ||
        (a.bookedAt ?? Number.MAX_SAFE_INTEGER) - (b.bookedAt ?? Number.MAX_SAFE_INTEGER) ||
        (a.estimatedReadyAt ?? Number.MAX_SAFE_INTEGER) -
          (b.estimatedReadyAt ?? Number.MAX_SAFE_INTEGER) ||
        a.createdAt - b.createdAt;
    }
    const [key, direction] = sort.split('.');
    const value = (t: TicketDetailRow): number | string =>
      key === 'number'
        ? t.ticketNumber
        : key === 'total'
          ? t.outcome === 'cancelled'
            ? (t.cancelFee ?? 0)
            : t.quoteTotal
          : key === 'readyBy'
            ? (t.estimatedReadyAt ?? 0)
            : key === 'cancelledAt'
              ? (t.cancelledAt ?? 0)
              : key === 'readyAt'
                ? (t.readyAt ?? 0)
                : key === 'outAt'
                  ? (t.outAt ?? 0)
                  : t.createdAt;
    const sign = direction === 'asc' ? 1 : -1;
    return (a: TicketDetailRow, b: TicketDetailRow): number => {
      const x = value(a);
      const y = value(b);
      const order =
        typeof x === 'string' && typeof y === 'string'
          ? x.localeCompare(y, 'id')
          : Number(x) - Number(y);
      return order === 0 ? b.createdAt - a.createdAt : sign * order;
    };
  };

  type Input = Record<string, unknown>;
  /** Everyone who brought a phone in, by record. */
  const phoneCustomers = (): Map<string, DemoCustomer> => {
    const byCustomer = new Map<string, DemoCustomer>();
    for (const t of tickets) {
      const seen = byCustomer.get(t.customerId);
      byCustomer.set(t.customerId, {
        id: t.customerId,
        name: t.customerName,
        phone: t.customerPhone,
        createdAt: Math.min(seen?.createdAt ?? t.createdAt, t.createdAt),
        repairs: (seen?.repairs ?? 0) + 1,
        lastRepairAt: Math.max(seen?.lastRepairAt ?? 0, t.createdAt),
      });
    }
    return byCustomer;
  };
  /** What staff noted on a customer, by record. */
  const customerNotes = new Map<string, string>([['c-t-2', 'Minta ditelepon setelah jam 5 sore.']]);
  /** Every customer of the store, by record. */
  const people = (): Map<string, DemoCustomer> =>
    new Map([...tillCustomers.map((one) => [one.id, one] as const), ...phoneCustomers()]);
  /** The customers these records belong to, each once, with the records joined into theirs. */
  const keptCustomers = (all: ReadonlyMap<string, DemoCustomer>, ids: Iterable<string>) =>
    [...new Set([...ids].map(keptOf))].flatMap((kept) => {
      const row = all.get(kept);
      if (row === undefined) return [];
      const joined = recordsOf(kept).flatMap((id) => {
        const other = id === kept ? undefined : all.get(id);
        return other === undefined ? [] : [{ id, name: other.name, phone: other.phone }];
      });
      return [{ id: kept, name: row.name, phone: row.phone, createdAt: row.createdAt, joined }];
    });
  const queries: Record<string, (input: Input) => Promise<unknown>> = {
    listTickets: (input) => {
      const sort = String(input['sort'] ?? 'createdAt.desc');
      const rows = filterTickets(input['filter'], sort === 'cancelledAt.desc')
        .sort(compareBy(sort))
        .map(summary);
      // The desktop table asks for a page by offset; the phone board pages by cursor like the device.
      if (input['offset'] === undefined) return paged(rows, input);
      const offset = Number(input['offset']);
      return page(rows.slice(offset, offset + Number(input['limit'] ?? 50)));
    },
    countTickets: (input) =>
      page([{ count: filterTickets(input['filter'], input['cancelledOnly'] === true).length }]),
    ticketBrands: () => {
      const counts = new Map<string, { brand: string; count: number }>();
      for (const t of tickets) {
        const key = t.deviceBrand.trim().toLowerCase();
        const entry = counts.get(key) ?? { brand: t.deviceBrand.trim(), count: 0 };
        entry.count += 1;
        counts.set(key, entry);
      }
      return page([...counts.values()].sort((a, b) => b.count - a.count));
    },
    technicianLoads: () => {
      const loads = new Map<string, number>();
      for (const t of tickets) {
        const working = (IN_PROGRESS_OUTCOMES as readonly RepairOutcome[]).includes(t.outcome);
        if (t.technicianId === null || !working || t.location !== 'in_store') continue;
        loads.set(t.technicianId, (loads.get(t.technicianId) ?? 0) + 1);
      }
      return page([...loads].map(([technicianId, load]) => ({ technicianId, load })));
    },
    // The same shared fuzzy search the device runs, so typos and spelling variants behave alike.
    searchTickets: (input) => {
      const linked = statusCodeInLink(String(input['text']));
      if (linked !== null) {
        return page(tickets.filter((one) => one.statusCode === linked).map(summary));
      }
      return page(
        ticketSearch()
          .search(String(input['text']), Number(input['limit'] ?? 20), demoSynonyms())
          .map((hit) => summary(find(hit.id))),
      );
    },
    searchDeviceModels: (input) =>
      page(demoSearchDeviceModels(String(input['text']), Number(input['limit'] ?? 6))),
    findDeviceModel: (input) =>
      page(demoFindDeviceModel(String(input['brand']), String(input['model']))),
    searchCustomers: (input) => {
      const customers = people();
      const index = new FuzzyIndex([...customers.values()].map(customerDocument));
      const found = index.search(String(input['text']), Number(input['limit'] ?? 10), NO_SYNONYMS);
      return page(
        keptCustomers(
          customers,
          found.map((hit) => hit.id),
        ),
      );
    },
    getCustomer: (input) => {
      const known = people().get(String(input['customerId']));
      if (known === undefined) return Promise.reject(new DomainError('ENTITY_NOT_FOUND'));
      const { id, name, phone, createdAt } = known;
      return page([{ id, name, phone, createdAt, joined: [] }]);
    },
    customerNote: (input) => {
      const customerId = keptOf(String(input['customerId']));
      if (!people().has(customerId)) return page([]);
      const notedOn = recordsOf(customerId).filter((id) => customerNotes.has(id));
      const note = joinNotes(notedOn.map((id) => customerNotes.get(id) ?? null));
      return page([{ customerId, note, notedOn }]);
    },
    peopleNames: (input) =>
      page(
        (input['userIds'] as readonly string[]).flatMap((userId) => {
          const name = DEMO_NAMES.get(userId);
          return name === undefined ? [] : [{ userId, name }];
        }),
      ),
    limitUsesOf: (input) =>
      page(
        (input['opIds'] as readonly string[]).includes(DEMO_DAY_LIMIT_OP)
          ? [
              {
                opId: DEMO_DAY_LIMIT_OP,
                record: 't-3',
                use: 'priceDrop',
                amount: 45_000,
                day: storeDayOf(clock.now() - 26 * 60 * 60 * 1000),
              },
            ]
          : [],
      ),
    getTicket: (input) => {
      const t = withClaims(find(String(input['ticketId'])));
      return page([t.location === 'in_store' ? t : { ...t, devicePasscode: null }]);
    },
    ticketGrades: (input) => {
      const ids = new Set(input['ids'] as string[]);
      return page(
        tickets
          .filter((t) => ids.has(t.id))
          .map((t) => ({
            id: t.id,
            repairTypes: t.repairTypes,
            events: t.events
              .filter((event) => event.kind === REPAIR_OP.partGradesChecked)
              .map(({ kind, at }) => ({ kind, at })),
          }))
          .reverse(),
      );
    },
    nextTicketCounter: () => page([{ counter }]),
    intakeOptionSettings: () => page([options]),
    cancelFees: () => page([cancelFees]),
    storeJobs: () => page(incoming),
    takenStoreJobs: () => page([]),
    outsideTechnicians: () =>
      page(
        outsideNames(
          tickets
            .flatMap((t) => t.events)
            .filter((event) => event.kind === REPAIR_OP.deviceSentOut)
            .sort((a, b) => b.at - a.at)
            .map((event) => event.detail as { sentTo: string; sentPhone: string | null }),
        ),
      ),
    outsideJobs: (input) =>
      page(
        tickets
          .filter((t) => input['ticketId'] == null || t.id === input['ticketId'])
          .flatMap((t) =>
            t.outsideJobs.map(({ id, technician, backAt, price, theirBill, lost }) => {
              const money = { price, paid: ledger.paidOnOutsideJob(id) };
              return {
                id,
                technician,
                backAt,
                ...money,
                ticketId: t.id,
                ticketNumber: t.ticketNumber,
                deviceBrand: t.deviceBrand,
                deviceModel: t.deviceModel,
                stage: outsideJobStage(money),
                theirBill,
                lost,
              };
            }),
          )
          .filter((job) => input['ticketId'] != null || job.stage !== 'settled')
          .sort((a, b) => a.backAt - b.backAt),
      ),
    outsidePayments: (input) =>
      page(
        (input['entryIds'] as readonly string[]).flatMap((entryId) => {
          const jobId = ledger.outsideJobOf(entryId);
          return tickets.flatMap((t) =>
            t.outsideJobs
              .filter((job) => job.id === jobId)
              .map(({ technician }) => ({
                entryId,
                technician,
                ticketId: t.id,
                ticketNumber: t.ticketNumber,
              })),
          );
        }),
      ),
    unrepairableCounts: (input) => {
      const counts = new Map<string, number>();
      for (const t of tickets) {
        if (t.unrepairableReason === null || t.cancelledBy === null) continue;
        if ((t.cancelledAt ?? 0) < Number(input['since'])) continue;
        counts.set(t.cancelledBy, (counts.get(t.cancelledBy) ?? 0) + 1);
      }
      return page([...counts].map(([technicianId, count]) => ({ technicianId, count })));
    },
    printSettings: () => page([{ ...printSettings, uncollectedDays: uncollectedLimit }]),
    uncollectedDays: () => page([{ days: uncollectedLimit }]),
    lateDays: () => page([{ days: lateLimit }]),
    storeMessages: () => page([storeMessages]),
    technicianSkills: () => page(skills),
    ...prices.queries,
    ...bookings.queries,
    ...storeHours.queries,
    // A year of the demo shop's servisan for whichever phone is at the counter.
    intakeHints: (input) =>
      page([
        String(input['model']).trim() === ''
          ? NO_HINTS
          : intakeHints(DEMO_HINT_TICKETS, String(input['complaint'])),
      ]),
    // The demo's own month of servisan, against its list, as the device's query reads them.
    priceGaps: async () => {
      const listed = new Set<string>();
      const all = (await prices.queries['priceList']!({ limit: 10_000 })).rows as PriceRow[];
      for (const row of all)
        for (const model of row.models)
          listed.add(`${phoneKey(model.brand, model.model)}|${row.repairType}|${row.grade ?? ''}`);
      return page(
        priceGaps(
          tickets
            .filter((t) => t.claimOfTicketId === null && t.outcome !== 'cancelled')
            .map((t) => ({
              id: t.id,
              brand: t.deviceBrand,
              model: t.deviceModel,
              types: t.repairTypes,
              createdAt: t.createdAt,
              charged: t.quoteLines
                .filter((l) => (l.status === 'intake' || l.status === 'applied') && l.amount > 0)
                .reduce((sum, l) => sum + l.amount, 0),
            })),
          (phone, type, grade) =>
            listed.has(`${phone}|${type}|`) ||
            (grade !== null && listed.has(`${phone}|${type}|${grade}`)),
        ),
      );
    },
    lastPhoneCheck: () => page(lastCheck === null ? [] : [lastCheck]),
    reminderSettings: () => page([reminderSettings]),
    // The follow-ups due today, judged as a device judges them (follow-ups.ts).
    listFollowUps: (input) => {
      const now = Number(input['now']);
      const rows: FollowUpRow[] = [];
      const home = [...tickets].sort((a, b) => (a.returnedAt ?? 0) - (b.returnedAt ?? 0));
      for (const t of home) {
        const phone = t.customerPhone;
        if (
          t.location !== 'returned' ||
          t.outcome !== 'repaired' ||
          t.claimOfTicketId !== null ||
          claimed(t.id) ||
          t.returnedAt === null ||
          phone === null ||
          whatsAppNumber(phone) === null
        ) {
          continue;
        }
        const returnedAt = t.returnedAt;
        for (const kind of ['warranty', 'checkIn'] as const) {
          if (t.events.some((event) => event.kind === FOLLOW_UP_OP[kind])) continue;
          const warrantyEnds =
            kind === 'warranty' ? warrantyUntil(t.repairTypes, returnedAt) : null;
          if (!followUpDue(kind, { returnedAt, warrantyEnds }, now)) continue;
          rows.push({
            ticketId: t.id,
            kind,
            customerId: t.customerId,
            customerName: t.customerName,
            customerPhone: phone,
            ticketNumber: t.ticketNumber,
            device: [t.deviceBrand, t.deviceModel].filter((part) => part !== '').join(' '),
            returnedAt,
            warrantyEnds,
          });
        }
      }
      return page(rows);
    },
  };

  const commands: Record<string, (input: Input) => unknown> = {
    ...prices.commands,
    ...bookings.commands,
    ...storeHours.commands,
    // Pelanggan's fix: every servisan of theirs reads the new name and number.
    editCustomer: (input) => {
      const customerId = String(input['customerId']);
      const known = people().get(customerId);
      const phone = input['phone'] === null ? null : normalizePhone(String(input['phone']));
      // A number is changed, never taken away.
      if (known !== undefined && known.phone !== null && phone === null) {
        throw REPAIR_REFUSALS.refuse('phoneKept', { code: 'VALIDATION_FAILED' });
      }
      tickets = tickets.map((t) =>
        t.customerId === customerId
          ? {
              ...t,
              customerName: String(input['name']),
              customerPhone: phone,
            }
          : t,
      );
      const till = tillCustomers.findIndex((one) => one.id === customerId);
      if (till !== -1) {
        tillCustomers[till] = { ...tillCustomers[till]!, name: String(input['name']), phone };
      }
      notify();
      return { customerId };
    },
    joinCustomers: (input) => {
      const join = { customerId: String(input['customerId']), into: String(input['into']) };
      judgeJoin(join, (id) => people().has(id), joinedInto);
      joinedInto.set(join.customerId, join.into);
      notify();
      return { customerId: input['into'] };
    },
    noteCustomer: (input) => {
      const customerId = keptOf(String(input['customerId']));
      const note = String(input['note']).trim();
      const was = joinNotes(recordsOf(customerId).map((id) => customerNotes.get(id) ?? null));
      if (!people().has(customerId)) throw new DomainError('ENTITY_NOT_FOUND');
      if ((was ?? '') === note) throw new DomainError('VALIDATION_FAILED');
      for (const id of recordsOf(customerId)) customerNotes.delete(id);
      if (note !== '') customerNotes.set(customerId, note);
      notify();
      return { customerId };
    },
    separateCustomer: (input) => {
      const customerId = String(input['customerId']);
      if (!people().has(customerId)) {
        throw REPAIR_REFUSALS.refuse('customerNotFound', { code: 'ENTITY_NOT_FOUND' });
      }
      if (!joinedInto.has(customerId)) {
        throw REPAIR_REFUSALS.refuse('notJoined', { code: 'INVALID_TRANSITION' });
      }
      const own = ledger.depositOf([customerId]);
      const others = ledger.depositLeft(customerId) - own;
      if ((own < 0 && others > 0) || (own > 0 && others < 0)) {
        throw REPAIR_REFUSALS.refuse('depositSpentTogether', { code: 'INVALID_TRANSITION' });
      }
      joinedInto.delete(customerId);
      notify();
      return { customerId: input['customerId'] };
    },
    openTicket: (input) => {
      // The wizard mints the id when intake starts (so a double submit opens one ticket).
      const id =
        typeof input['ticketId'] === 'string' ? input['ticketId'] : `t-new-${String(counter)}`;
      const opened = tickets.find((t) => t.id === id);
      if (opened !== undefined) {
        return { ticketId: id, ticketNumber: opened.ticketNumber, customerId: opened.customerId };
      }
      const number = `K7Q-${String(counter).padStart(4, '0')}`;
      const customer = input['customer'] as {
        name?: string;
        phone?: string | null;
        customerId?: string;
      };
      // Typed again, a customer the store knows stays one customer.
      const phone = customer.phone == null ? null : normalizePhone(customer.phone);
      const existing =
        customer.name === undefined
          ? people().get(String(customer.customerId))
          : typedBefore({ name: customer.name, phone });
      const device = input['device'] as {
        brand: string;
        model: string;
        color: string;
        passcode?: string | null;
      };
      const photos = input['photos'] as { slot: string; label: string | null; ref: MediaRef }[];
      const claimOf = typeof input['claimOf'] === 'string' ? input['claimOf'] : null;
      const lines = input['quoteLines'] as {
        kind: QuoteLineRow['kind'];
        description: string;
        amount: number;
        itemId?: string | null;
      }[];
      judgeIntakePrice(judged(), lines);
      const repairTypes = recordedTypes(input['repairTypes'], input['grades'], []);
      const video = (input['ownershipVideo'] as VideoRef | null | undefined) ?? null;
      // As the intake rule judges it.
      if (video === null && needsOwnershipVideo(repairTypes)) {
        throw REPAIR_REFUSALS.refuse('ownershipVideoNeeded');
      }
      if (claimOf !== null) {
        // As the claim rule judges it.
        const claimInStore = tickets.some(
          (t) => t.claimOfTicketId === claimOf && t.location === 'in_store',
        );
        const problem = claimProblem(
          { ...find(claimOf), claimInStore },
          {
            customerId: existing?.id ?? '',
            imei: (input['device'] as { imei?: string | null }).imei ?? null,
            brand: device.brand,
            model: device.model,
            repairTypes: (input['repairTypes'] as string[] | undefined) ?? [],
            total: lines.reduce((sum, l) => sum + l.amount, 0),
            at: clock.tick(),
          },
        );
        if (problem !== null && !(problem.owner && permitted.has(P.warrantyException))) {
          throw REPAIR_REFUSALS.refuse(problem.reason);
        }
      }
      const floor = prices.listPrice(device, repairTypes);
      if (
        claimOf === null &&
        belowList(
          lines.map((l) => l.amount),
          floor,
        )
      ) {
        throw REPAIR_REFUSALS.refuse('belowList', { code: 'VALIDATION_FAILED' });
      }
      requireInstallAlone(repairTypes);
      if (isInstallJob(repairTypes)) {
        const sold = lines.map((l) => ({ ...l, itemId: l.itemId ?? null }));
        const problem = installPartsProblem(
          sold,
          new Map(
            sold.flatMap(({ itemId }) =>
              itemId === null || inventory.demoItem(itemId) === null
                ? []
                : [[itemId, salesDemo?.jualFor(itemId, existing?.id ?? null) ?? null]],
            ),
          ),
        );
        if (problem !== null) throw REPAIR_REFUSALS.refuse(problem, { code: 'VALIDATION_FAILED' });
      }
      const technicianId = (input['technicianId'] ?? null) as string | null;
      if (technicianId !== null) requireTechnician(technicianId);
      const account = String(input['downPaymentAccount'] ?? CASH_ACCOUNT);
      const paidDown = Number(input['downPayment'] ?? 0);
      if (paidDown > 0) {
        const reference = (input['downPaymentReference'] ?? null) as string | null;
        ledger.judgePayments([{ account, amount: paidDown, reference }], existing?.id ?? null);
      }
      const storeJob = (input['storeJob'] ?? null) as { id: string; fromStoreId: string } | null;
      const sentHere = incoming.find((job) => job.id === storeJob?.id);
      if (storeJob !== null && sentHere === undefined) {
        throw REPAIR_REFUSALS.refuse('storeJobNotFound', { code: 'ENTITY_NOT_FOUND' });
      }
      incoming = incoming.filter((job) => job !== sentHere);
      const bookingId = (input['bookingId'] ?? null) as string | null;
      if (bookingId !== null) bookings.arrived(bookingId, { id, number });
      counter += 1;
      const openedAt = clock.tick();
      const created = withTotals({
        ...seedTickets()[0]!,
        id,
        deviceImei: (input['device'] as { imei?: string }).imei || null,
        technicianId: null,
        technicianName: null,
        events: [
          {
            id: `ev-${id}-1`,
            kind: 'repair.ticket_opened',
            actorId: actor.userId,
            actorName: actor.name,
            technicianName: null,
            at: openedAt,
            detail: {},
          },
        ],
        ticketNumber: number,
        customerId: existing?.id ?? `c-${id}`,
        customerName: existing?.name ?? customer.name ?? '',
        customerPhone: existing?.phone ?? phone,
        deviceBrand: device.brand,
        deviceModel: device.model,
        deviceColor: device.color,
        devicePasscode: device.passcode ?? null,
        complaint: String(input['complaint']),
        intakeNotes: String(input['intakeNotes'] ?? ''),
        checklist: input['checklist'] as TicketDetailRow['checklist'],
        peripherals: input['peripherals'] as TicketDetailRow['peripherals'],
        repairTypes,
        claimOfTicketId: claimOf,
        forStore:
          sentHere === undefined
            ? null
            : {
                id: sentHere.id,
                fromStoreId: sentHere.fromStoreId,
                ticketNumber: sentHere.ticketNumber,
                closedAt: null,
              },
        intakePhotos: photos.map(({ slot, label }) => ({ slot, label })),
        estimatedReadyAt: input['estimatedReadyAt'] as number | null,
        createdAt: openedAt,
        updatedAt: openedAt,
        waiting: false,
        downPayment: paidDown > 0 ? paidDown : null,
        slipPrints: { intake: 0, handover: 0 },
        refunds: [],
        givenBack: [],
        deposit: null,
        bill: null,
        downPaymentSettled: false,
        quoteLines: lines.map((l) =>
          line(l.kind, l.description, l.amount, { createdAt: clock.tick() }),
        ),
        photos: [
          ...photos.map(({ slot, ref }) => photoRow(slot, ref)),
          ...(video === null ? [] : [photoRow(ownershipVideoSlot(video.mediaId), video)]),
        ],
      });
      tickets = [{ ...created, bookedAt: bookings.bookedAt(id) }, ...tickets];
      const messagesAgreed = (input['messagesAgreed'] ?? null) as boolean | null;
      if (typeof input['otherPhone'] === 'string') setOtherPhone(id, input['otherPhone']);
      const agreed = (input['agreedRisks'] ?? null) as AgreedRisks | null;
      if (agreed !== null && hasRisks(agreed)) {
        update(id, REPAIR_OP.risksAgreed, {}, { agreed: sortedRisks(agreed) });
      }
      if (input['waiting'] === true) {
        waitingSince.set(id, clock.tick());
        update(id, REPAIR_OP.customerWaitingSet, { waiting: true }, { waiting: true });
      }
      if (messagesAgreed !== null) {
        update(id, REPAIR_OP.messagesAgreedSet, { messagesAgreed }, { agreed: messagesAgreed });
      }
      if (technicianId !== null) {
        const technicianName = DEMO_NAMES.get(technicianId) ?? null;
        update(
          id,
          REPAIR_OP.technicianAssigned,
          { technicianId, technicianName },
          { technicianId },
        );
      }
      // As the real intake: a DP comes into Kas through the method the counter picked.
      if (created.downPayment !== null) {
        ledger.recordPayment({
          id: `m-${id}-dp`,
          document: { kind: REPAIR_DOCUMENT_KIND, id, label: number },
          account,
          amount: created.downPayment,
          at: clock.tick(),
        });
      }
      notify();
      return { ticketId: id, ticketNumber: number, customerId: created.customerId };
    },
    claimTicket: (input) => {
      const t = find(String(input['ticketId']));
      demoStep('claim', t);
      if (t.technicianId === actor.userId) throw REPAIR_REFUSALS.refuse('alreadyYours');
      const [kind, detail] = claimEntry(t);
      return update(t.id, kind, { technicianId: actor.userId, technicianName: actor.name }, detail);
    },
    assignTechnician: (input) => {
      const t = find(String(input['ticketId']));
      const technicianId = String(input['technicianId']);
      demoStep('assign', t);
      if (t.technicianId === technicianId) throw REPAIR_REFUSALS.refuse('alreadyAssigned');
      requireTechnician(technicianId);
      return update(
        t.id,
        'repair.technician_assigned',
        { technicianId, technicianName: DEMO_NAMES.get(technicianId) ?? null },
        { technicianId },
      );
    },
    startWork: (input) => {
      const t = find(String(input['ticketId']));
      demoStep('start', t);
      const taken = (input['beforePhotos'] as MediaRef[] | undefined) ?? [];
      const photos = addPhotos(t, 'before', taken);
      if (!photos.some((photo) => photo.slot.startsWith('before:'))) {
        throw missingPhotos('before', 'no before photo yet');
      }
      // Whoever starts it holds it: off the shelf, or over from someone else.
      return update(
        t.id,
        'repair.work_started',
        {
          outcome: 'in_repair',
          outcomeNote: null,
          readyAt: null,
          workStarted: true,
          technicianId: actor.userId,
          technicianName: actor.name,
          photos,
        },
        {},
        takenWith(t, 'before', taken),
      );
    },
    markWaitingForParts: (input) => {
      const t = find(String(input['ticketId']));
      demoStep('pause', t);
      const note = String(input['note'] ?? '');
      const part = (input['part'] ?? null) as { itemId: string; name: string } | null;
      return update(
        t.id,
        'repair.work_paused',
        { outcome: 'waiting_for_parts', outcomeNote: note },
        part === null ? { note } : { note, part },
      );
    },
    undoChange: (input) => {
      const t = find(String(input['ticketId']));
      judgeUndo(judged(), t, input['change']);
      const before = beforeChange.get(t.id);
      if (before === undefined) {
        throw REPAIR_REFUSALS.refuse('undoChangedSince');
      }
      const { outcome, outcomeNote, readyAt, technicianId, technicianName, workStarted } = before;
      const undoes = t.events.slice(before.events.length).map((event) => event.id);
      return update(
        t.id,
        'repair.change_reverted',
        { outcome, outcomeNote, readyAt, technicianId, technicianName, workStarted },
        { undoes, outcome, outcomeNote, readyAt, technicianId },
      );
    },
    markRepaired: (input) => {
      const t = find(String(input['ticketId']));
      demoStep('finish', t);
      const claimReason = (input['claimReason'] as ClaimReason | null | undefined) ?? null;
      judgeClaimReason(t, claimReason, claimPartTaken(t));
      const note = String(input['note'] ?? '');
      const taken = input['afterPhotos'] as MediaRef[];
      const done = update(
        t.id,
        'repair.marked_repaired',
        {
          outcome: 'repaired',
          technicianId: actor.userId,
          technicianName: actor.name,
          readyAt: clock.tick(),
          outcomeNote: note,
          photos: addPhotos(t, 'after', taken),
        },
        claimReason === null ? { note } : { note, claimReason },
        takenWith(t, 'after', taken),
      );
      // The server flags a failed part that is not in Rusak: Perlu dicek.
      if (claimReason?.reason === 'part' && !inventory.demoIntoRusakFor(t.id)) {
        conflicts.raise({
          entryId: t.id,
          opAId: find(t.id).events.at(-1)!.id,
          detectedAt: clock.now(),
          conflictKey: REPAIR_CONFLICT_KEY.claimPartMissing,
          entityType: REPAIR_TICKET_ENTITY,
          authors: [actor.userId],
        });
        notify();
      }
      return done;
    },
    markUnrepairable: (input) => {
      const t = find(String(input['ticketId']));
      demoStep('giveUp', t);
      const reason = input['reason'] as UnrepairableReason;
      const note = String(input['note'] ?? '').trim();
      const taken = input['photos'] as MediaRef[];
      const fee = unrepairableFee(t, cancelFees);
      noteBeforeCancel.set(t.id, t.outcomeNote);
      const done = update(
        t.id,
        'repair.unrepairable_marked',
        {
          outcome: 'cancelled',
          technicianId: actor.userId,
          technicianName: actor.name,
          outcomeNote: note,
          cancelFee: fee,
          cancelStandardFee: fee,
          unrepairableReason: reason,
          cancelledBy: actor.userId,
          cancelledByName: actor.name,
          cancelledAt: clock.tick(),
          readyAt: clock.tick(),
          photos: addPhotos(t, 'after', taken),
        },
        { unrepairable: reason, note, fee },
        takenWith(t, 'after', taken),
      );
      conflicts.raise({
        entryId: t.id,
        opAId: find(t.id).events.at(-1)!.id,
        detectedAt: clock.now(),
        conflictKey: REPAIR_CONFLICT_KEY.unrepairable,
        entityType: REPAIR_TICKET_ENTITY,
        authors: [actor.userId],
      });
      notify();
      return done;
    },
    cancelTicket: (input) => {
      const t = find(String(input['ticketId']));
      demoStep('cancel', t);
      const standard = standardCancelFee(t, cancelFees);
      // Left out, the store's fee for the ticket's stage, as the command does.
      const fee = input['fee'] === undefined ? standard : Number(input['fee']);
      judgeCancelFee(judged(), t, fee, standard);
      const reason = String(input['reason']);
      noteBeforeCancel.set(t.id, t.outcomeNote);
      return update(
        t.id,
        'repair.ticket_cancelled',
        {
          outcome: 'cancelled',
          outcomeNote: reason,
          cancelFee: fee,
          cancelStandardFee: standard,
          unrepairableReason: null,
          cancelledBy: actor.userId,
          cancelledByName: actor.name,
          cancelledAt: clock.tick(),
          readyAt: clock.tick(),
        },
        { reason, fee, standardFee: standard },
      );
    },
    changeCancelFee: (input) => {
      const t = find(String(input['ticketId']));
      demoStep('cancelFee', t);
      const wanted = Number(input['fee']);
      const reason = String(input['reason']);
      const { document } = ticketMoneyTarget(t);
      const money = ledger.documentMoney(t.id);
      const billed = money === null || money.charged === 0 ? null : money.charged - money.reduced;
      // Once charged, a lower bill is a cut off the charge and a higher one charges the rest.
      if (billed !== null && wanted < billed) {
        return ledger
          .run('reduceCharge', { document, amount: billed - wanted, reason })
          .then(() => {
            syncTicketMoney(t.id);
            return { ticketId: t.id };
          });
      }
      const fee = billed === null ? wanted : wanted + (money?.reduced ?? 0);
      if (fee === (t.cancelFee ?? 0)) {
        throw REPAIR_REFUSALS.refuse('nothingChanged', { code: 'VALIDATION_FAILED' });
      }
      if (fee < (t.cancelFee ?? 0)) {
        judgeCancelFee(judged(), t, fee, standardCancelFee(t, cancelFees));
      }
      const more = billed === null && t.location !== 'returned' ? 0 : wanted - (billed ?? 0);
      if (more > 0) {
        ledger.recordCharge({ document, amount: more, account: SYSTEM_ACCOUNT.cancelFeeRevenue });
      }
      return update(
        t.id,
        'repair.cancel_fee_changed',
        { cancelFee: fee },
        { fee, reason: String(input['reason']) },
      );
    },
    // As the device records it: one check, and the latest word on each phone it names.
    checkPhones: (input) => {
      const found = (input['found'] as string[] | undefined) ?? [];
      const missing = (input['missing'] as string[] | undefined) ?? [];
      const shelf = input['shelf'] === true;
      const named = [...found, ...missing];
      const unlisted = (input['unlisted'] as unknown[] | undefined) ?? [];
      checks += 1;
      const checkId = `check-${String(checks)}`;
      if (named.length === 0 && unlisted.length > 0) return { checkId };
      if (named.length === 0) throw REPAIR_REFUSALS.refuse('checkEmpty');
      if (new Set(named).size !== named.length) {
        throw REPAIR_REFUSALS.refuse('checkTwice', { code: 'VALIDATION_FAILED' });
      }
      if (!named.every((id) => tickets.some((t) => t.id === id))) {
        throw REPAIR_REFUSALS.refuse('ticketNotFound', { code: 'ENTITY_NOT_FOUND' });
      }
      if (shelf) {
        lastCheck = {
          id: checkId,
          checkedAt: clock.tick(),
          checkedBy: actor.userId,
          checkedByName: actor.name,
          found: found.length,
          missing: missing.length,
        };
      }
      tickets = tickets.map((t) =>
        found.includes(t.id)
          ? { ...t, missingSince: null }
          : missing.includes(t.id)
            ? { ...t, missingSince: clock.tick() }
            : t,
      );
      notify();
      return { checkId };
    },
    setReminderSettings: (input) => {
      reminderSettings = {
        pickupDays: input['pickupDays'] as number[],
        reviewDays: Number(input['reviewDays']),
        reviewLink: (input['reviewLink'] as string | null) ?? null,
      };
      notify();
      return reminderSettings;
    },
    // A reminder or review ask: only the history records it, as on a device.
    recordReminder: (input) => {
      const t = find(String(input['ticketId']));
      const about = input['about'] as 'pickup' | 'review' | 'warranty' | 'checkIn';
      if (about === 'warranty' || about === 'checkIn') {
        demoStep('followUp', t);
        if (t.events.some((event) => event.kind === FOLLOW_UP_OP[about])) {
          throw REPAIR_REFUSALS.refuse('followUpAlreadySent');
        }
        return Promise.resolve(update(t.id, FOLLOW_UP_OP[about], {}));
      }
      const pickup = about === 'pickup';
      demoStep(pickup ? 'remindPickup' : 'askReview', t);
      const theirs = (o: TicketDetailRow) => keptOf(o.customerId) === keptOf(t.customerId);
      if (!pickup && tickets.some((o) => theirs(o) && reviewAsked(o.events))) {
        throw REPAIR_REFUSALS.refuse('reviewAlreadyAsked');
      }
      return Promise.resolve(
        pickup
          ? update(t.id, REPAIR_OP.pickupReminded, { failedMessage: null })
          : update(t.id, REPAIR_OP.reviewAsked, {}),
      );
    },
    setLateDays: (input) => {
      lateLimit = Number(input['days']);
      notify();
      return { days: lateLimit };
    },
    setStoreMessages: (input) => {
      storeMessages = input as unknown as StoreMessages;
      notify();
      return storeMessages;
    },
    setMessagesAgreed: (input) => {
      const ticketId = String(input['ticketId']);
      const agreed = input['agreed'] === true;
      demoStep('agreeMessages', find(ticketId));
      if (find(ticketId).messagesAgreed === agreed)
        throw REPAIR_REFUSALS.refuseOnDevice('nothingChanged');
      return update(ticketId, 'repair.messages_agreed_set', { messagesAgreed: agreed }, { agreed });
    },
    recordPriceAsked: (input) => {
      const ticketId = String(input['ticketId']);
      demoStep('askPrice', find(ticketId));
      return update(ticketId, 'repair.price_change_asked', { failedMessage: null }, {});
    },
    setTechnicianSkills: (input) => {
      skills = sortedSkills(input['technicians'] as typeof skills);
      notify();
      return { technicians: skills.length };
    },
    setCustomerWaiting: (input) => {
      const ticketId = String(input['ticketId']);
      const waiting = input['waiting'] === true;
      demoStep('waiting', find(ticketId));
      if (find(ticketId).waiting === waiting)
        throw REPAIR_REFUSALS.refuseOnDevice('nothingChanged');
      if (waiting) waitingSince.set(ticketId, clock.tick());
      else waitingSince.delete(ticketId);
      return update(ticketId, 'repair.customer_waiting_set', { waiting }, { waiting });
    },
    changeReadyBy: (input) => {
      const t = find(String(input['ticketId']));
      demoStep('readyBy', t);
      const estimatedReadyAt = input['estimatedReadyAt'] as number | null;
      if (t.estimatedReadyAt === estimatedReadyAt)
        throw REPAIR_REFUSALS.refuseOnDevice('nothingChanged');
      return update(t.id, REPAIR_OP.readyByChanged, { estimatedReadyAt }, { estimatedReadyAt });
    },
    setShopDamage: (input) => {
      const t = find(String(input['ticketId']));
      demoStep('shopDamage', t);
      const damage = (input['damage'] ?? null) as ShopDamage | null;
      const was = shopDamage(t);
      if (sameDamage(damage, was)) throw REPAIR_REFUSALS.refuseOnDevice('nothingChanged');
      const done = update(t.id, REPAIR_OP.shopDamageSet, {}, { shopDamage: damage });
      // The server flags it for the owner, one flag a servisan.
      if (!conflicts.waits(REPAIR_CONFLICT_KEY.shopDamage, t.id)) {
        conflicts.raise({
          entryId: t.id,
          opAId: find(t.id).events.at(-1)!.id,
          detectedAt: clock.now(),
          conflictKey: REPAIR_CONFLICT_KEY.shopDamage,
          entityType: REPAIR_TICKET_ENTITY,
          authors: [actor.userId],
        });
        notify();
      }
      return done;
    },
    agreeRisks: (input) => {
      const t = find(String(input['ticketId']));
      demoStep('risks', t);
      const agreed = input['agreed'] as AgreedRisks;
      if (sameRisks(agreed, agreedRisks(t) ?? NO_RISKS))
        throw REPAIR_REFUSALS.refuseOnDevice('nothingChanged');
      return update(t.id, REPAIR_OP.risksAgreed, {}, { agreed: sortedRisks(agreed) });
    },
    addNote: (input) => {
      const t = find(String(input['ticketId']));
      demoStep('note', t);
      return update(t.id, REPAIR_OP.noteAdded, {}, { note: String(input['note']) });
    },
    logCall: (input) => {
      const t = find(String(input['ticketId']));
      demoStep('note', t);
      const answered = input['answered'] === true;
      return update(
        t.id,
        REPAIR_OP.customerCalled,
        {},
        {
          called: normalizePhone(String(input['phone'])),
          answered,
          note: String(input['note'] ?? ''),
        },
      );
    },
    setUncollectedDays: (input) => {
      uncollectedLimit = Number(input['days']);
      notify();
      return { days: uncollectedLimit };
    },
    setCancelFees: (input) => {
      cancelFees = {
        beforeWork: Number(input['beforeWork']),
        afterWork: Number(input['afterWork']),
        unrepairable: Number(input['unrepairable']),
      };
      notify();
      return cancelFees;
    },
    proposeQuoteChange: (input) => {
      judgeLine(input, false);
      return priceLine(input, 'proposed', 'repair.quote_change_proposed');
    },
    offerPriceChoices: (input) => {
      const t = find(String(input['ticketId']));
      const choices = (
        input['choices'] as {
          description: string;
          amount: number;
          repairType: { item: string; grade: string } | null;
        }[]
      ).map(({ description, amount, repairType }, index) => ({
        lineId: `choice-${t.id}-${String(t.quoteLines.length + index)}`,
        description,
        amount,
        repairType:
          repairType === null
            ? null
            : recordedTypes(
                [repairType.item],
                { [repairType.item]: repairType.grade },
                t.repairTypes,
              )[0]!,
      }));
      judgeChoices(judged(), t);
      for (const { repairType } of choices) {
        if (repairType !== null) requireInstallAlone(withPickedType(t.repairTypes, repairType));
      }
      const choiceId = `choices-${t.id}-${String(t.events.length)}`;
      const at = clock.tick();
      return update(
        t.id,
        REPAIR_OP.priceChoicesOffered,
        {
          quoteLines: [
            ...t.quoteLines,
            ...choices.map((choice) =>
              line('part', choice.description, choice.amount, {
                id: choice.lineId,
                status: 'proposed',
                createdBy: actor.userId,
                createdAt: at,
                choiceId,
              }),
            ),
          ],
        },
        { choices },
      );
    },
    // Not agreed yet: the change waits for the customer, like a proposal.
    changeQuote: (input) => {
      judgeLine(input, true);
      return input['customerAgreed'] === true
        ? priceLine(input, 'applied', 'repair.quote_changed')
        : priceLine({ ...input, customerAgreed: undefined }, 'proposed', 'repair.quote_changed');
    },
    correctPrice: (input) => {
      const t = find(String(input['ticketId']));
      const [was, amount] = [Number(input['was']), Number(input['amount'])];
      const line = judgeCorrection(
        judged(),
        t,
        {
          lineId: String(input['lineId']),
          was,
          amount,
          customerAgreed: input['customerAgreed'] === true,
        },
        ledger.documentMoney(t.id),
      );
      const corrected = {
        ...line,
        amount,
        typedAmount: line.typedAmount ?? was,
        loweredBy: line.loweredBy + Math.max(0, was - amount),
      };
      update(
        t.id,
        REPAIR_OP.quoteCorrected,
        { quoteLines: t.quoteLines.map((l) => (l.id === line.id ? corrected : l)) },
        {
          lineId: line.id,
          description: line.description,
          was,
          amount,
          reason: String(input['reason']),
          customerAgreed: input['customerAgreed'] === true,
        },
      );
      return { ticketId: t.id, lineId: line.id };
    },
    applyProposal: (input) => {
      const t = find(String(input['ticketId']));
      const lineId = String(input['lineId']);
      const proposal = t.quoteLines.find((l) => l.id === lineId);
      requireProposal(t, proposal, lineId, 'repair.quote_changed');
      const amount = Number(input['amount'] ?? proposal!.amount);
      const description = String(input['description'] ?? proposal!.description);
      judgePrice(judged(), t, { kind: proposal!.kind, amount }, ledger.documentMoney(t.id), {
        applies: true,
        lineId,
        approved:
          proposal!.approved &&
          amount === proposal!.amount &&
          description === proposal!.description,
      });
      const given = String(input['note'] ?? '');
      const reason = given === '' ? (proposal!.reason ?? proposal!.description) : given;
      return decide(
        t,
        lineId,
        'repair.quote_changed',
        {
          amount,
          description,
          status: 'applied',
          customerAgreed: true,
          decisionNote: reason,
        },
        {
          lineId,
          description,
          amount,
          reason,
          customerAgreed: true,
          fromProposal: true,
          waitsForCustomer: false,
        },
      );
    },
    declineProposal: (input) => {
      const t = find(String(input['ticketId']));
      const lineId = String(input['lineId']);
      demoStep('price', t);
      requireProposal(
        t,
        t.quoteLines.find((l) => l.id === lineId),
        lineId,
        'repair.quote_proposal_declined',
      );
      const note = String(input['note'] ?? '');
      return decide(
        t,
        lineId,
        'repair.quote_proposal_declined',
        { status: 'declined', decisionNote: note },
        { lineId, note },
      );
    },
    setRepairTypes: (input) => {
      const t = find(String(input['ticketId']));
      demoStep('repairTypes', t);
      judgeNoChoice(t);
      const repairTypes = recordedTypes(input['repairTypes'], input['grades'], t.repairTypes);
      requireInstallAlone(repairTypes);
      if (
        installSwitched(t, t.repairTypes, repairTypes) &&
        !judged().holds(REPAIR_PERMISSION.warrantyException) &&
        (actor.userId === t.technicianId || !judged().holds(REPAIR_PERMISSION.intake))
      ) {
        throw installSwitchNotYours();
      }
      return update(t.id, 'repair.ticket_repair_types_changed', { repairTypes }, { repairTypes });
    },
    changeIntakeOptions: (input) => {
      const list = input['list'] as keyof IntakeOptionSettings['lists'];
      const items = (input['items'] as (IntakeOption & { id: string | null })[]).map((item) => {
        optionIds += 1;
        return { ...item, id: item.id ?? `opt-${String(optionIds)}` };
      });
      savedLists.push({ list, items });
      options = { ...options, lists: { ...options.lists, [list]: items } };
      notify();
      return { list };
    },
    hideIntakeOptions: (input) => {
      const list = input['list'] as keyof IntakeOptionSettings['lists'];
      // Only items on the business's list, in its order.
      const wanted = new Set(input['hidden'] as string[]);
      const hidden = options.lists[list].map(({ id }) => id).filter((id) => wanted.has(id));
      options = { ...options, hidden: { ...options.hidden, [list]: hidden } };
      notify();
      return { list };
    },
    recordDownPayment: (input) => {
      const t = find(String(input['ticketId']));
      const amount = Number(input['amount']);
      const account = String(input['account'] ?? CASH_ACCOUNT);
      demoStep('downPayment', t);
      ledger.judgePayments(
        [{ account, amount, reference: input['reference'] as string | null | undefined }],
        t.customerId,
      );
      takePayment(t, account, amount);
      return paid(t.id, (t.downPayment ?? 0) + amount);
    },
    // More keeps what was taken and takes the rest; less records the right amount in its place.
    correctDownPayment: (input) => {
      const t = find(String(input['ticketId']));
      demoStep('correctDownPayment', t);
      const amount = Number(input['amount']);
      const recorded = t.downPayment ?? 0;
      const entries = ledger.documentMoney(t.id)?.entries ?? [];
      const live = entries.filter((e) => e.kind === 'payment_received' && e.voidedAt === null);
      const said = input['account'] as string | undefined;
      const fix = downPaymentFix(live, { amount, account: said });
      const refused = downPaymentFixRefusal(fix, {
        charged: ledger.documentMoney(t.id)?.charged ?? 0,
        refunded: entries.some((e) => e.kind === 'refund_paid'),
      });
      if (refused !== null) throw REPAIR_REFUSALS.refuse(refused);
      const paying =
        fix.kind === 'add'
          ? { ...fix, replaces: null }
          : fix.kind === 'replace'
            ? fix.paying
            : null;
      const voiding = fix.kind === 'replace' ? fix.voiding : [];
      // Recorded again in place of what was taken, which goes back to the Titipan it came from.
      const freed = voiding
        .filter((e) => e.account === SYSTEM_ACCOUNT.customerDeposits)
        .reduce((sum, e) => sum + e.amount, 0);
      const account = paying?.account ?? CASH_ACCOUNT;
      const reference = (
        live.length > 1 && paying?.replaces != null
          ? paying.replaces.reference
          : (input['reference'] ?? live[0]?.reference ?? null)
      ) as string | null;
      if (paying !== null) {
        ledger.judgePayments([{ account, amount: paying.amount, reference }], t.customerId, freed);
      }
      if (t.quoteTotal > 0 && amount > t.quoteTotal) {
        throw MONEY_REFUSALS.refuse('aboveOwed', { code: 'VALIDATION_FAILED' });
      }
      if (amount < recorded) {
        const replaces = paying?.replaces?.id;
        ledger.voidPayments({
          documentId: t.id,
          ids: voiding.map((entry) => entry.id),
          reason: String(input['reason']),
          ...(replaces === undefined ? {} : { paying: { replaces, amount: paying!.amount } }),
          pay: () => {
            if (paying !== null) takePayment(t, account, paying.amount, replaces);
          },
        });
      } else if (paying !== null) {
        takePayment(t, account, paying.amount);
      }
      return paid(t.id, amount > 0 ? amount : null);
    },
    changeClaimReason: (input) => {
      const t = find(String(input['ticketId']));
      demoStep('claimReason', t);
      const claimReason = input['claimReason'] as ClaimReason;
      judgeClaimReason(t, claimReason, claimPartTaken(t));
      return update(t.id, REPAIR_OP.claimReasonChanged, {}, { claimReason });
    },
    markPartGradesChecked: (input) =>
      update(String(input['ticketId']), 'repair.part_grades_checked', {}),
    recordSlipPrinted: (input) => {
      const t = find(String(input['ticketId']));
      const slip = input['slip'] as keyof TicketDetailRow['slipPrints'];
      if (slip === 'handover') demoStep('handoverSlip', t);
      return update(
        t.id,
        'repair.slip_printed',
        { slipPrints: { ...t.slipPrints, [slip]: t.slipPrints[slip] + 1 } },
        { slip },
      );
    },
    setPrintSettings: (input) => {
      const name = String(input['name'] ?? '').trim();
      const logo = input['logo'] as MediaRef | null | undefined;
      printSettings = {
        name: name === '' ? null : name,
        address: String(input['address'] ?? ''),
        phone: String(input['phone'] ?? ''),
        logo:
          logo === undefined
            ? printSettings.logo
            : logo === null
              ? null
              : { mediaId: logo.mediaId, sha256: logo.sha256, mime: logo.mime },
        logoOnDotMatrix: input['logoOnDotMatrix'] === true,
        uncollectedDays: uncollectedLimit,
        intakeTerms: (input['intakeTerms'] as string | null | undefined) ?? null,
        handoverTerms: (input['handoverTerms'] as string | null | undefined) ?? null,
        receiptNote: String(input['receiptNote'] ?? '').trim() || null,
      };
      notify();
      return { storeId: DEMO_STORE_ID };
    },
    returnDevice: async (input) => {
      const by = actor;
      const who = judged();
      // What an owner approved for the servisan as it stands: free, or a debt up to its amount.
      const asked = (await approvals.query('approvalRequests', {
        targetId: input['ticketId'],
      })) as {
        readonly rows: readonly ApprovalRow[];
      };
      const t = find(String(input['ticketId']));
      demoStep('handover', t);
      const payments = (input['payments'] as DemoPayment[] | undefined) ?? [];
      ledger.judgePayments(payments, t.customerId);
      const money = ledger.documentMoney(t.id);
      const bonLimit = salesDemo?.handoverBon(t.customerId, t.id).bonLimit ?? 0;
      const permit = (kind: string) =>
        asked.rows.find((row) => row.kind === kind && row.openPermit)?.amount;
      judgeHandover(who, t, {
        balance: handoverBalance(t, money, payments),
        unpaidReason: (input['unpaidReason'] ?? null) as string | null,
        permits: {
          free: permit('repair.freeHandover') !== undefined,
          // Another of the business's stores pays later without asking an owner, and a customer
          // with a bon limit up to that limit.
          later:
            t.forStore === null
              ? Math.max(permit('repair.payLater') ?? 0, bonLimit)
              : Number.MAX_SAFE_INTEGER,
        },
      });
      const paidNow = payments.reduce((sum, payment) => sum + payment.amount, 0);
      const paid = Math.min((t.downPayment ?? 0) + paidNow, amountOwed(t));
      const checklist = (input['checklist'] as HandoverCheck[] | undefined) ?? [];
      const note = String(input['note'] ?? '');
      const problem = handoverProblem(checklist, t.peripherals, note);
      if (problem !== null) throw REPAIR_REFUSALS.refuse(problem);
      const refundedFrom = settleInLedger(t, payments);
      const result = await update(
        t.id,
        'repair.device_returned',
        {
          downPayment: paid === 0 ? null : paid,
          location: 'returned',
          refunds: [],
          returnedBy: by.userId,
          returnedByName: by.name,
          returnedAt: t.returnedAt ?? clock.tick(),
          photos: [
            ...t.photos,
            photoRow('handover', input['handoverPhoto'] as MediaRef),
            photoRow('signature', input['signature'] as MediaRef),
          ],
        },
        {
          note,
          checklist,
          ...(typeof input['collectedBy'] === 'string' && input['collectedBy'] !== ''
            ? { collectedBy: input['collectedBy'] }
            : {}),
        },
      );
      return { ...result, refundedFrom };
    },
    undoHandover: (input) => {
      const t = find(String(input['ticketId']));
      judgeHandoverUndo(judged(), t, ledger.documentMoney(t.id), {
        at: clock.now(),
        claimed: claimed(t.id),
      });
      return update(
        t.id,
        'repair.handover_reversed',
        {
          location: 'in_store',
          returnedBy: null,
          returnedByName: null,
          photos: t.photos.filter((p) => p.slot !== 'handover' && p.slot !== 'signature'),
        },
        { reason: String(input['reason']) },
      );
    },
    releaseDevice: (input) => {
      const t = find(String(input['ticketId']));
      const signature = (input['signature'] ?? null) as MediaRef | null;
      demoStep('release', {
        ...t,
        waitedFrom: releasableFrom(
          signature !== null,
          uncollectedBefore(uncollectedLimit, clock.now()),
        ),
      });
      return update(
        t.id,
        'repair.device_released',
        {
          location: 'released',
          photos: [
            ...t.photos,
            photoRow(RELEASE_PHOTO_SLOT, input['photo'] as MediaRef),
            ...(signature === null ? [] : [photoRow(RELEASE_SIGNATURE_SLOT, signature)]),
          ],
        },
        { reason: String(input['reason']), ...(signature === null ? {} : { givenUp: true }) },
      );
    },
    sendDeviceOut: (input) => {
      const t = find(String(input['ticketId']));
      demoStep('sendOut', t);
      const theirs = t.technicianId === null || t.technicianId === actor.userId;
      if (!judged().holds(P.intake) && !(judged().holds(P.work) && theirs)) {
        throw REPAIR_REFUSALS.refuse('outsideNotYours', { code: 'PERMISSION_DENIED' });
      }
      const takes = input['takes'] === true && t.technicianId === null;
      const toStoreId = (input['toStoreId'] ?? null) as string | null;
      if (toStoreId === DEMO_STORE_ID) {
        throw REPAIR_REFUSALS.refuse('storeNotAShop', { code: 'VALIDATION_FAILED' });
      }
      const photo = input['photo'] as MediaRef;
      const sentTo = String(input['to']);
      const phone = (input['phone'] ?? null) as string | null;
      const sentPhone = phone === null ? null : normalizePhone(phone);
      const sent = update(
        t.id,
        REPAIR_OP.deviceSentOut,
        {
          outcome: 'in_repair',
          outcomeNote: null,
          readyAt: null,
          workStarted: true,
          ...(takes ? { technicianId: actor.userId, technicianName: actor.name } : {}),
          outTo: sentTo,
          outPhone: sentPhone,
          outByName: actor.name,
          storeJob:
            toStoreId === null
              ? null
              : {
                  id: `${t.id}-job-${String(t.outsideJobs.length + 1)}`,
                  toStoreId,
                  ...(betweenStores
                    ? {
                        takenAt: clock.tick(),
                        returnedAt: clock.tick(),
                        lostAt: null,
                        price: 350_000,
                        repaired: true,
                      }
                    : {
                        takenAt: null,
                        returnedAt: null,
                        lostAt: null,
                        price: null,
                        repaired: null,
                      }),
                },
          photos: [...t.photos, photoRow(sentOutPhotoSlot(photo.mediaId), photo)],
        },
        { sentTo, sentPhone, note: String(input['note'] ?? '') },
        takes ? [claimEntry(t)] : [],
      );
      // Out since the moment its history says it left.
      tickets = tickets.map((one) => (one.id === t.id ? { ...one, outAt: one.updatedAt } : one));
      notify();
      return sent;
    },
    takeDeviceBack: (input) => {
      const t = find(String(input['ticketId']));
      demoStep('takeBack', t);
      const price =
        t.storeJob?.price ?? takenBackPrice(t.storeJob, (input['price'] ?? null) as number | null);
      const from = t.outTo ?? '';
      return update(
        t.id,
        REPAIR_OP.deviceCameBack,
        {
          outAt: null,
          outTo: null,
          outPhone: null,
          outByName: null,
          storeJob: null,
          outsideJobs: [
            ...t.outsideJobs,
            {
              id: `${t.id}-outside-${String(t.outsideJobs.length + 1)}`,
              technician: from,
              backAt: clock.tick(),
              price,
              theirBill: t.storeJob !== null && t.storeJob.price !== null,
              lost: false,
            },
          ],
        },
        { note: String(input['note'] ?? ''), from, price },
      );
    },
    priceOutsideJob: (input) => {
      const t = find(String(input['ticketId']));
      const theirs = t.technicianId === null || t.technicianId === actor.userId;
      if (!judged().holds(P.intake) && !(judged().holds(P.work) && theirs)) {
        throw REPAIR_REFUSALS.refuse('outsideNotYours', { code: 'PERMISSION_DENIED' });
      }
      const jobId = String(input['jobId']);
      if (!t.outsideJobs.some((job) => job.id === jobId)) {
        throw REPAIR_REFUSALS.refuse('outsideJobNotFound', { code: 'VALIDATION_FAILED' });
      }
      if (t.outsideJobs.some((job) => job.id === jobId && job.theirBill)) {
        throw REPAIR_REFUSALS.refuse('outsidePriceTheirs', { code: 'VALIDATION_FAILED' });
      }
      const price = Number(input['price']);
      return update(
        t.id,
        REPAIR_OP.outsidePriced,
        { outsideJobs: t.outsideJobs.map((job) => (job.id === jobId ? { ...job, price } : job)) },
        { jobId, price },
      );
    },
    markDeviceLost: (input) => {
      const t = find(String(input['ticketId']));
      demoStep('markLost', t);
      const settlement = input['settlement'];
      return update(
        t.id,
        'repair.device_lost',
        {
          location: 'lost',
          storeJob: null,
          // What the other store billed stays owed, though the phone never comes back.
          outsideJobs:
            t.storeJob === null || t.storeJob.price === null
              ? t.outsideJobs
              : [
                  ...t.outsideJobs,
                  {
                    id: t.storeJob.id,
                    technician: t.outTo ?? '',
                    backAt: t.storeJob.returnedAt ?? clock.tick(),
                    price: t.storeJob.price,
                    theirBill: true,
                    lost: true,
                  },
                ],
        },
        typeof settlement === 'string'
          ? { reason: String(input['reason']), settlement }
          : { reason: String(input['reason']) },
      );
    },
    // Back to where the servisan stood before its cancel, as the applier works it out.
    reopenCancelled: (input) => {
      const t = find(String(input['ticketId']));
      judgeReopen(judged(), t, ledger.documentMoney(t.id));
      const outcome = reopenTarget(t);
      const outcomeNote = noteBeforeCancel.get(t.id) ?? null;
      const repairedAt = t.events.filter((event) => event.kind === 'repair.marked_repaired').at(-1);
      const readyAt = outcome === 'repaired' ? (repairedAt?.at ?? clock.tick()) : null;
      return update(
        t.id,
        'repair.ticket_reopened',
        {
          outcome,
          outcomeNote,
          readyAt,
          cancelFee: null,
          cancelStandardFee: null,
          unrepairableReason: null,
          cancelledBy: null,
          cancelledByName: null,
          cancelledAt: null,
        },
        { outcome, outcomeNote, readyAt, reason: String(input['reason']) },
      );
    },
    // The demo keeps one record per servisan: the customer's name and number change on it.
    correctTicketDetails: (input) => {
      const t = find(String(input['ticketId']));
      demoStep('correct', t);
      const handedOver = t.returnedAt !== null;
      if (handedOver && input['customer'] !== undefined) {
        throw REPAIR_REFUSALS.refuse('handedOverBefore');
      }
      const given = input['customer'] as
        { name: string; phone: string | null } | { customerId: string } | undefined;
      const moved = given === undefined ? undefined : correctedCustomer(t, given);
      const customer =
        moved === undefined ? undefined : { name: moved.customerName, phone: moved.customerPhone };
      const device = input['device'] as
        { brand: string; model: string; color?: string; imei?: string | null } | undefined;
      const changes: DetailChange[] = [];
      const note = (field: string, from: string | null, to: string | null): void => {
        if (from !== to) changes.push({ field, from, to });
      };
      if (customer !== undefined) {
        note('customerName', t.customerName, customer.name);
        note('customerPhone', t.customerPhone, customer.phone);
      }
      if (device !== undefined) {
        note('brand', t.deviceBrand, device.brand);
        note('model', t.deviceModel, device.model);
        note('color', t.deviceColor, device.color ?? '');
        note('imei', t.deviceImei, device.imei ?? null);
      }
      const passcode = input['passcode'] as string | null | undefined;
      if (passcode !== undefined && passcode !== t.devicePasscode)
        changes.push({ field: 'passcode' });
      const complaint = input['complaint'] as string | undefined;
      if (complaint !== undefined) note('complaint', t.complaint, complaint);
      const peripherals = input['peripherals'] as TicketDetailRow['peripherals'] | undefined;
      if (
        peripherals !== undefined &&
        JSON.stringify(peripherals) !== JSON.stringify(t.peripherals)
      ) {
        const kept = new Set(peripherals.map((option) => option.item));
        const removed = t.peripherals.filter((option) => !kept.has(option.item));
        changes.push(
          removed.length === 0 ? { field: 'peripherals' } : { field: 'peripherals', removed },
        );
      }
      const other = input['otherPhone'] as string | null | undefined;
      const otherChanged = other !== undefined && other !== otherPhone(t);
      if (changes.length === 0 && !otherChanged) throw REPAIR_REFUSALS.refuse('nothingChanged');
      const phoneChanged = changes.some((c) => ['brand', 'model', 'imei'].includes(c.field));
      if (phoneChanged && (handedOver || t.claimOfTicketId !== null)) {
        throw REPAIR_REFUSALS.refuse(handedOver ? 'handedOverBefore' : 'claimSamePhone');
      }
      if (otherChanged) {
        const saved = setOtherPhone(t.id, other);
        if (changes.length === 0) return saved;
      }
      return update(
        t.id,
        'repair.ticket_details_corrected',
        {
          ...moved,
          ...(device === undefined
            ? {}
            : {
                deviceBrand: device.brand,
                deviceModel: device.model,
                deviceColor: device.color ?? '',
                deviceImei: device.imei ?? null,
              }),
          ...(passcode === undefined ? {} : { devicePasscode: passcode }),
          ...(complaint === undefined ? {} : { complaint }),
          ...(peripherals === undefined ? {} : { peripherals }),
        },
        { changes, reason: String(input['reason'] ?? '') },
      );
    },
  };

  function setOtherPhone(id: string, phone: string | null): { ticketId: string } {
    const kept = phone === null ? null : normalizePhone(phone);
    return update(id, REPAIR_OP.otherPhoneSet, {}, { otherPhone: kept });
  }

  /** The customer the store already knows by this name and number. */
  function typedBefore(typed: {
    readonly name: string;
    readonly phone: string | null;
  }): Pick<DemoCustomer, 'id' | 'name' | 'phone'> | undefined {
    if (typed.phone === null) return undefined;
    const all = people();
    return keptCustomers(all, all.keys()).find((row) => recordedAs(row, typed));
  }

  /**
   * Whose servisan it is once corrected: a customer picked, or typed as one the store knows, takes
   * it; one who has only this servisan is renamed; else it moves to a new customer.
   */
  function correctedCustomer(
    t: TicketDetailRow,
    given:
      { readonly name: string; readonly phone: string | null } | { readonly customerId: string },
  ): Pick<TicketDetailRow, 'customerId' | 'customerName' | 'customerPhone'> {
    const of = ({ id, name, phone }: Pick<DemoCustomer, 'id' | 'name' | 'phone'>) => ({
      customerId: id,
      customerName: name,
      customerPhone: phone,
    });
    const now = { id: t.customerId, name: t.customerName, phone: t.customerPhone };
    if ('customerId' in given) return of(people().get(given.customerId) ?? now);
    const phone = given.phone === null ? null : normalizePhone(given.phone);
    const typed = { customerName: given.name, customerPhone: phone };
    if (typed.customerName === t.customerName && phone === t.customerPhone) return of(now);
    const known = typedBefore({ name: given.name, phone });
    if (known !== undefined && known.id !== t.customerId) return of(known);
    const theirs = tickets.filter((other) => other.customerId === t.customerId);
    if (known === undefined && theirs.length > 1) {
      customersMade += 1;
      return { customerId: `c-moved-${String(customersMade)}`, ...typed };
    }
    judgeRename(theirs);
    return { customerId: t.customerId, ...typed };
  }

  function judgeLine(input: Input, applies: boolean): void {
    const t = find(String(input['ticketId']));
    const line = { kind: input['kind'] as QuoteLineRow['kind'], amount: Number(input['amount']) };
    judgePrice(judged(), t, line, ledger.documentMoney(t.id), { applies });
  }

  function requireTechnician(userId: string): void {
    if (may(userId, P.work)) return;
    throw REPAIR_REFUSALS.refuse('notTechnician', { code: 'VALIDATION_FAILED' });
  }

  function takePayment(
    t: TicketDetailRow,
    account: string,
    amount: number,
    replaces?: string,
  ): void {
    paymentsTaken += 1;
    ledger.recordPayment({
      id: `m-${t.id}-dp-${String(paymentsTaken)}`,
      document: ticketMoneyTarget(t).document,
      account,
      amount,
      at: clock.tick(),
      replaces,
    });
  }

  function priceLine(input: Input, status: QuoteLineRow['status'], kind: string) {
    const t = find(String(input['ticketId']));
    const at = clock.tick();
    const applied = status === 'applied';
    const added = line(
      input['kind'] as QuoteLineRow['kind'],
      String(input['description']),
      Number(input['amount']),
      {
        status,
        reason: String(input['reason']),
        customerAgreed: applied ? true : null,
        createdBy: actor.userId,
        createdAt: at,
        decidedBy: applied ? actor.userId : null,
        decidedAt: applied ? at : null,
      },
    );
    // A discount an owner allowed goes by its request; two alike on one servisan stay two lines.
    const twins = t.quoteLines.filter((l) => l.id.startsWith(added.id)).length;
    const lineId = String(
      input['lineId'] ?? (twins === 0 ? added.id : `${added.id}-${String(twins + 1)}`),
    );
    const { description, amount, reason } = added;
    update(
      t.id,
      kind,
      {
        quoteLines: [
          ...t.quoteLines,
          { ...added, id: lineId, approved: input['lineId'] !== undefined },
        ],
      },
      {
        lineId,
        description,
        amount,
        reason,
        ...(kind === REPAIR_OP.quoteChanged
          ? { customerAgreed: applied, fromProposal: false, waitsForCustomer: !applied }
          : {}),
      },
    );
    return { ticketId: t.id, lineId };
  }

  function decide(
    t: TicketDetailRow,
    lineId: string,
    kind: string,
    decision: Partial<QuoteLineRow>,
    detail: Readonly<Record<string, unknown>>,
  ) {
    const decided = { ...decision, decidedBy: actor.userId, decidedAt: clock.tick() };
    const choiceId = t.quoteLines.find((l) => l.id === lineId)?.choiceId ?? null;
    const quoteLines = t.quoteLines.map((l) =>
      l.id === lineId
        ? { ...l, ...decided }
        : choiceId !== null && l.choiceId === choiceId && l.status === 'proposed'
          ? // The other prices to pick from: a pick is a no to them, a no is one to them all.
            {
              ...l,
              ...decided,
              status: 'declined' as const,
              customerAgreed: null,
              amount: l.amount,
              description: l.description,
              decisionNote: decided.status === 'declined' ? (decided.decisionNote ?? '') : '',
            }
          : l,
    );
    const picked =
      decided.status !== 'applied'
        ? null
        : (t.events
            .filter((event) => event.kind === REPAIR_OP.priceChoicesOffered)
            .flatMap((event) => event.detail['choices'] as readonly PriceChoice[])
            .find((choice) => choice.lineId === lineId)?.repairType ?? null);
    const repairTypes = picked === null ? t.repairTypes : withPickedType(t.repairTypes, picked);
    update(t.id, kind, { quoteLines, repairTypes }, detail);
    return { ticketId: t.id, lineId };
  }

  // A colleague on another device: the harness's stand-in for a change that arrives by sync, so a
  // browser test can watch an open screen react to it. Runs the same demo commands as the owner.
  const colleague = (name: string, input: Input): unknown => {
    const self = actor;
    actor = DEMO_REPAIR_ROLES.owner;
    let result: unknown;
    try {
      result = commands[name]!(input);
    } finally {
      actor = self;
    }
    // Arrived "by sync", so it glows where it shows, as a pulled change does.
    if (typeof input['ticketId'] === 'string') markFresh(input['ticketId']);
    return result;
  };
  if (browser.window !== undefined) {
    browser.window[DEMO_COLLEAGUE_HOOK] = {
      run: colleague,
      /** The owner answers the latest waiting request from their own phone. */
      answer: async (approve: boolean, note?: string): Promise<void> => {
        const self = actor;
        actor = DEMO_REPAIR_ROLES.owner;
        try {
          const { rows } = await approvals.query('approvalRequests', {});
          const requestId = (rows as readonly ApprovalRow[]).find((row) => row.canDecide)!.id;
          await approvals.run(approve ? 'approveRequest' : 'rejectRequest', { requestId, note });
        } finally {
          actor = self;
          notify();
        }
      },
    };
  }

  // The browser stand-in for the print dialog: the slip opens in a new tab, ready for Ctrl+P, so a
  // reviewer sees the very page a phone would print. "Share" downloads the same page.
  let receiptPrinterId: string | null = null;
  let opensDrawer = false;
  let printsAlone = false;
  let receiptWidth: 58 | 80 = 58;
  const labelSheets: LabelPrinter = {
    kind: 'sheet',
    print: (html) => {
      const { window, Blob: PageBlob } = browser;
      if (window !== undefined && PageBlob !== undefined) {
        window.open(URL.createObjectURL(new PageBlob([html], { type: 'text/html' })), '_blank');
      }
      return Promise.resolve('opened');
    },
  };
  const printing: RepairPrinting = {
    storeName: () => Promise.resolve('Bolusi Wamena'),
    readPaper: () => Promise.resolve(paper),
    writePaper: (next) => {
      paper = next;
      return Promise.resolve();
    },
    output: (slip, how) => {
      const { window, document, Blob: PageBlob } = browser;
      if (window === undefined || document === undefined || PageBlob === undefined) {
        return Promise.resolve('done');
      }
      const url = URL.createObjectURL(new PageBlob([slip.html], { type: 'text/html' }));
      if (how === 'print') {
        window.open(url, '_blank');
        // A browser tab cannot say whether it was printed either, so the screen asks.
        return Promise.resolve('unconfirmed');
      }
      const link = document.createElement('a');
      link.href = url;
      link.download = `${slip.jobName}.html`;
      link.click();
      return Promise.resolve('unconfirmed');
    },
    imageDataUri: (ref) => Promise.resolve(placeholderUri(ref.mediaId)),
    // A receipt opens as the page a 58 mm roll would print, like a slip; once a Bluetooth printer
    // is picked in Settings (two stand in nearby), it is "sent" there.
    receipt: {
      width: () => Promise.resolve(receiptWidth),
      print: (job) => {
        if (receiptPrinterId !== null) return Promise.resolve('done');
        const { window, Blob: PageBlob } = browser;
        if (window === undefined || PageBlob === undefined) return Promise.resolve('done');
        window.open(URL.createObjectURL(new PageBlob([job.html], { type: 'text/html' })), '_blank');
        return Promise.resolve('unconfirmed');
      },
      printers: {
        list: () =>
          Promise.resolve([
            { name: '66:22:A1:0F:3C:91', label: 'RPP02N' },
            { name: 'DC:0D:30:12:7B:44', label: 'Xprinter XP-P300' },
          ]),
        chosen: () => Promise.resolve(receiptPrinterId),
        choose: (id) => {
          receiptPrinterId = id;
          return Promise.resolve();
        },
        setWidth: (width) => {
          receiptWidth = width;
          return Promise.resolve();
        },
        opensDrawer: () => Promise.resolve(opensDrawer),
        setOpensDrawer: (on) => {
          opensDrawer = on;
          return Promise.resolve();
        },
        printsAlone: () => Promise.resolve(printsAlone),
        setPrintsAlone: (on) => {
          printsAlone = on;
          return Promise.resolve();
        },
        pulseDrawer: () => Promise.resolve(),
      },
    },
  };

  // The parts shelf, with repair's say over which servisan may draw on it (repair/part-use.ts).
  // The person as the other modules' previews see them: holding only what is offered here.
  const offeredActor = (): {
    readonly userId: string;
    readonly name: string;
    readonly permissions: readonly string[];
  } => ({
    userId: actor.userId,
    name: actor.name,
    permissions: actor.permissions.filter((permission) => offers(permission)),
  });
  const inventory = demoInventoryRuntime({
    now: HARNESS_NOW,
    clock,
    labelPrinter: onSheets ? labelSheets : undefined,
    limitOf: (id) => demoLimitOf(actor, id),
    roomOf: (id, record) => demoRoomOf(actor, id, record),
    openingSheet: demoOpeningSheet,
    statementFile: () =>
      demoStatement(ledger as unknown as Pick<MoneyPort, 'query'>, ledger.bankLedger, HARNESS_NOW),
    actor: offeredActor,
    capturePhoto: () => Promise.resolve({ mediaRef: demoTaken() }),
    photoUri: placeholderUri,
    takePrices: (prices) => salesDemo?.takePrices(prices),
    productPrices: (productId, own) => salesDemo?.productPrices(productId, own) ?? [],
    priced: (itemId) => salesDemo?.priced(itemId) ?? true,
    waited: () => ({
      tickets: [...tickets]
        .filter((t) => t.location === 'in_store')
        .sort((a, b) => a.createdAt - b.createdAt)
        .flatMap((t) => {
          const part = awaitedPart(t);
          return part === null
            ? []
            : [{ ticketId: t.id, ticketNumber: t.ticketNumber, itemId: part.itemId }];
        }),
      bookings: bookings.needingParts(),
    }),
    checkUse: (ticketId, who, action) => {
      const t = find(ticketId);
      const received = t.outcome === 'received';
      const corrects = who.permissions.includes(I.correctUse);
      if (action === 'take' && (received || t.outcome === 'cancelled')) {
        throw REPAIR_REFUSALS.refuse('partsNotInWork');
      }
      if (!partsInWork(t) && !received) {
        if (corrects) return t.ticketNumber;
        throw REPAIR_REFUSALS.refuse('partsNotInWork');
      }
      if (t.technicianId !== who.userId && !who.permissions.includes(P.assign) && !corrects) {
        throw REPAIR_REFUSALS.refuse('partsNotYours', { code: 'PERMISSION_DENIED' });
      }
      return t.ticketNumber;
    },
    donorPhone: (ticketId) => {
      const t = find(ticketId);
      demoStep('salvage', t);
      return { label: t.ticketNumber, brand: t.deviceBrand, model: t.deviceModel };
    },
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    notify,
    searchModels: catalogModelSearch({
      query: (name: string, input: Input) => queries[name]!(input),
    } as unknown as Pick<RepairRuntime, 'query'>),
  });

  // A repaired phone that went home unpaid: the Kas unpaid list names its customer.
  const unpaid = tickets.find((t) => t.id === 't-9');
  const drawerChoice = memoryDrawerChoice();
  /** Since when a servisan is owed on, as its money document says; null while it is in the store. */
  const owedSince = (documentId: string, chargedAt: number): number | null => {
    const t = tickets.find((one) => one.id === documentId);
    if (t === undefined) return chargedAt;
    if (t.location === 'in_store') return null;
    const handed = t.events.filter((event) => event.kind === REPAIR_OP.deviceReturned);
    return handed.length === 0 ? chargedAt : Math.max(...handed.map((event) => event.at));
  };
  const ledger = demoMoneyLedger(
    {
      now,
      clock,
      accounts: manyBanks ? MANY_BANKS_ACCOUNTS : DEMO_ACCOUNTS,
      actor: () => actor.userId,
      nameOf: (userId) => DEMO_NAMES.get(userId) ?? null,
      holds: (permission) => actor.permissions.includes(permission),
      limitOf: (permission) => demoLimitOf(actor, permission),
      roomOf: (permission, record) => demoRoomOf(actor, permission, record),
      rolesHeld: () => DEMO_ROLES.filter((row) => row.heldBy === actor.userId).map((row) => row.id),
      priceOf: ({ kind, id }) => {
        const ticket = tickets.find((t) => t.id === id);
        if (ticket !== undefined) return amountOwed(ticket);
        if (kind === DEPOSIT_DOCUMENT_KIND) {
          return (salesDemo?.depositorsWith(id).length ?? 0) > 0 ? 0 : null;
        }
        return ledger.documentMoney(id) !== null ? 0 : null;
      },
      reducible: ({ kind, id }) =>
        kind !== OPENING_BON_DOCUMENT_KIND || salesDemo?.openingBonStands(id) !== true,
      depositorsWith: (customerId) => salesDemo?.depositorsWith(customerId) ?? [],
      recordsOf,
      owedSince,
      storeId: DEMO_STORE_ID,
      isOwner: holdsOwnerPower,
      approvedCashOut: ({ entryId, kind, drawer }) =>
        Math.max(
          0,
          ...approvals
            .approvedInputs(MONEY_APPROVAL_KIND.cashOut, entryId)
            .filter(
              (asked) => asked['kind'] === kind && (asked['drawer'] ?? CASH_ACCOUNT) === drawer,
            )
            .map((asked) => Number(asked['amount'])),
        ),
      seesPay: () => permitted.has(PAY_PERMISSION.read),
      customerOf: (documentId) =>
        tickets.find((t) => t.id === documentId)?.customerId ??
        salesDemo?.customerOf(documentId) ??
        null,
      debt:
        unpaid === undefined
          ? undefined
          : { id: unpaid.id, label: unpaid.ticketNumber, amount: unpaid.quoteTotal },
    },
    notify,
  );
  /**
   * The handover as the ledger records it: the charge, a DP taken by hand before it (in cash) and
   * what was paid now, so money can go back or the bill come down afterwards.
   */
  const chargedTo = (t: TicketDetailRow) =>
    t.outcome === 'cancelled'
      ? SYSTEM_ACCOUNT.cancelFeeRevenue
      : t.location === 'released'
        ? SYSTEM_ACCOUNT.keptDepositRevenue
        : SYSTEM_ACCOUNT.serviceRevenue;
  function settleInLedger(
    t: TicketDetailRow,
    payments: readonly { readonly account: string; readonly amount: number }[],
    at?: number,
  ): readonly string[] {
    const document = { kind: REPAIR_DOCUMENT_KIND, id: t.id, label: t.ticketNumber };
    const before = ledger.documentMoney(t.id);
    // One handed over again after it was taken back is charged only what its price went up by.
    const charged = before?.charged ?? 0;
    const owed = amountOwed({ ...t, reduced: 0 }) - charged;
    if (owed > 0) ledger.recordCharge({ document, amount: owed, at, account: chargedTo(t) });
    const byHand = charged > 0 ? 0 : (t.downPayment ?? 0) - (before?.paid ?? 0);
    const earlier = charged > 0 ? `${String(before?.entries.length)}-` : '';
    const all = byHand > 0 ? [{ account: CASH_ACCOUNT, amount: byHand }, ...payments] : payments;
    all.forEach((payment, n) => {
      ledger.recordPayment({ id: `m-${t.id}-${earlier}${String(n)}`, document, ...payment, at });
    });
    // As the real handover: what was paid beyond the bill goes back through how it came in.
    const money = ledger.documentMoney(t.id);
    if (money === null || money.balance >= 0) return [];
    const refunds = refundsFor(money, -money.balance, money.charged - money.reduced);
    for (const refund of refunds) {
      void ledger.run('refund', {
        document,
        ...refund,
        reason: HANDOVER_REFUND_REASON,
        reference: null,
      });
    }
    return refunds.map((refund) => refund.account);
  }
  // What went home before today was paid in full at the counter, except the one debt.
  tickets = tickets.map((t) => {
    if (t.location !== 'returned' || t.id === unpaid?.id || amountOwed(t) <= 0) return t;
    const paidUp = { ...t, downPayment: amountOwed(t) };
    settleInLedger(paidUp, [], t.returnedAt ?? t.createdAt);
    return paidUp;
  });
  // A DP still waiting at the counter is in the ledger as the cash it came in as, so a handover
  // shows what goes back through what, as on a real device.
  for (const t of tickets) {
    if (t.location === 'returned' || (t.downPayment ?? 0) <= 0) continue;
    if ((ledger.documentMoney(t.id)?.paid ?? 0) > 0) continue;
    ledger.recordPayment({
      id: `m-${t.id}-dp`,
      document: { kind: REPAIR_DOCUMENT_KIND, id: t.id, label: t.ticketNumber },
      account: CASH_ACCOUNT,
      amount: t.downPayment!,
      at: t.createdAt,
    });
  }
  /** A servisan's money as the ledger has it now: Kas and refunds change it after pickup. */
  function syncTicketMoney(documentId: string): void {
    const recorded = ledger.documentMoney(documentId);
    if (recorded === null) return;
    tickets = tickets.map((t) =>
      t.id === documentId
        ? {
            ...t,
            downPayment: recorded.paid === 0 ? null : recorded.paid,
            reduced: recorded.reduced,
          }
        : t,
    );
  }
  /** A Kas command, with the servisan it is about brought up to what the ledger now says. */
  async function runMoney(name: string, input: Input): Promise<unknown> {
    const result = await ledger.run(name, input);
    const document = input['document'] as { readonly id: string } | undefined;
    if (document !== undefined) syncTicketMoney(document.id);
    // Voiding names the payment, and paying several debts names each inside its receipts.
    else if (name === 'voidPayment' || name === 'receiveDebts')
      tickets.forEach((t) => syncTicketMoney(t.id));
    notify();
    return result;
  }
  // Everyone asks for and answers approvals; the decision's own permission says what.
  const offered = (permissions: readonly string[]): Set<string> =>
    new Set([...permissions, APPROVAL_PERMISSION.use].filter((permission) => offers(permission)));
  let permitted = offered(actor.permissions);
  // Pay, beside the ledger: built below, asked for by a kasbon approved here.
  let pay: ReturnType<typeof demoPayRuntime> | null = null;
  // Sales, beside the ledger: built below, asked for by a sale's cancel approved here.
  let salesDemo: ReturnType<typeof demoSalesPort> | null = null;
  // Last night's float came in after the count it is dated before, and yesterday's count found a
  // screen fewer: Perlu dicek asks an owner to look at both.
  const conflicts = demoCountConflicts({
    practised: newHere ? [] : demoPractised(now),
    flagged: [
      ...flaggedCash.map((entryId) => ({
        entryId,
        detectedAt: now - 13 * 60 * 60 * 1000,
        authors: [DEMO_REPAIR_ROLES.counter.userId],
      })),
      ...inventory.demoLoweredCounts.map((entryId) => ({
        entryId,
        detectedAt: now - 20 * 60 * 60 * 1000,
        conflictKey: INVENTORY_CONFLICT_KEY.stockLowered,
        entityType: 'inventory_movement',
        authors: [DEMO_REPAIR_ROLES.counter.userId],
      })),
      // A screen set aside as damaged this morning: Masuk Rusak.
      ...inventory.demoIntoRusak.map((entryId) => ({
        entryId,
        detectedAt: now - 60 * 60 * 1000,
        conflictKey: INVENTORY_CONFLICT_KEY.intoRusak,
        entityType: 'inventory_movement',
        authors: [DEMO_REPAIR_ROLES.counter.userId],
      })),
      // A screen that keeps coming back faulty, noticed by yesterday's claim.
      ...inventory.demoOftenFaulty.map((entryId) => ({
        entryId,
        detectedAt: now - 22 * 60 * 60 * 1000,
        conflictKey: INVENTORY_CONFLICT_KEY.oftenFaulty,
        entityType: INVENTORY_ITEM_ENTITY,
        authors: [DEMO_REPAIR_ROLES.technician.userId],
      })),
      // A glass written off as lost on the boat, and an arrival counted in on the wrong Kiriman.
      {
        entryId: DEMO_LOST_SETTLEMENT_ID,
        detectedAt: now - 8 * 60 * 60 * 1000,
        conflictKey: INVENTORY_CONFLICT_KEY.transferLost,
        entityType: INVENTORY_TRANSFER_SETTLEMENT_ENTITY,
        authors: [DEMO_REPAIR_ROLES.manager.userId],
      },
      {
        entryId: DEMO_VOIDED_ARRIVAL_ID,
        detectedAt: now - 29 * 60 * 60 * 1000,
        conflictKey: INVENTORY_CONFLICT_KEY.transferArrivalVoided,
        entityType: INVENTORY_TRANSFER_ARRIVAL_ENTITY,
        authors: [DEMO_REPAIR_ROLES.manager.userId],
      },
      // A return made at the counter while the internet was down, before its days ran out, that
      // reached the server after.
      {
        entryId: DEMO_LATE_RETURN_ID,
        detectedAt: now - 2 * 60 * 60 * 1000,
        conflictKey: SALES_CONFLICT_KEY.returnArrivedLate,
        entityType: SALES_RETURN_ENTITY,
        authors: [DEMO_REPAIR_ROLES.counter.userId],
        deviceSyncedAt: now - 52 * 60 * 60 * 1000,
      },
      // A penawaran sold on two phones while the internet was down.
      {
        entryId: DEMO_QUOTE_TWICE_SALE_ID,
        detectedAt: now - 11 * 24 * 60 * 60 * 1000,
        conflictKey: SALES_CONFLICT_KEY.quoteSoldTwice,
        entityType: SALES_SALE_ENTITY,
        authors: [DEMO_REPAIR_ROLES.counter.userId],
      },
      // A discount past the Manajer's day, given on a phone without internet.
      {
        entryId: 't-3',
        opAId: DEMO_DAY_LIMIT_OP,
        detectedAt: now - 26 * 60 * 60 * 1000,
        conflictKey: DAY_LIMIT_PASSED,
        entityType: REPAIR_TICKET_ENTITY,
        authors: [DEMO_REPAIR_ROLES.manager.userId],
      },
      // Yesterday's bill of a cancelled servisan, taken while its phone was offline.
      {
        entryId: DEMO_PAID_AFTER_CANCEL_ID,
        detectedAt: now - 16 * 60 * 60 * 1000,
        conflictKey: MONEY_CONFLICT_KEY.paidAfterCancel,
        authors: [DEMO_REPAIR_ROLES.counter.userId],
      },
      // A transfer taken on a phone that had not heard the account was turned off.
      {
        entryId: DEMO_CLOSED_ACCOUNT_ENTRY_ID,
        detectedAt: now - 40 * 60 * 60 * 1000,
        conflictKey: MONEY_CONFLICT_KEY.accountClosed,
        authors: [DEMO_REPAIR_ROLES.counter.userId],
      },
      // A DP handed back whole while an owner had just set a fee.
      {
        entryId: DEMO_REFUNDED_UNHEARD_ID,
        detectedAt: now - 15 * 60 * 60 * 1000,
        conflictKey: MONEY_CONFLICT_KEY.refundedUnheard,
        authors: [DEMO_REPAIR_ROLES.counter.userId],
      },
      // A DP handed back for a cancel the server refused.
      {
        entryId: DEMO_REFUNDED_FOR_REFUSED_ID,
        detectedAt: now - 14 * 60 * 60 * 1000,
        conflictKey: MONEY_CONFLICT_KEY.refundedForRefused,
        authors: [DEMO_REPAIR_ROLES.counter.userId],
      },
      // Today's fuel was recorded above what its nota says.
      {
        entryId: DEMO_COST_ENTRY_ID,
        detectedAt: now - 30 * 60 * 1000,
        conflictKey: MONEY_CONFLICT_KEY.notaMismatch,
        authors: [DEMO_REPAIR_ROLES.counter.userId],
        nota: {
          totalRp: 20_000,
          date: storeDayOf(now),
        },
      },
      // Yosua clocked out yesterday 2,3 km from the store.
      {
        entryId: DEMO_FAR_CLOCK_ID,
        detectedAt: now - 15 * 60 * 60 * 1000,
        conflictKey: PAY_CONFLICT_KEY.clockFar,
        entityType: PAY_ATTENDANCE_ENTITY,
        authors: ['u-yosua'],
      },
      // Siti's phone, set back an hour, stamped 07.58 on her clock in yesterday; it reached the
      // server at 09.06.
      {
        entryId: DEMO_TIME_OFF_CLOCK_ID,
        detectedAt: demoTimeOffReached(now),
        conflictKey: PAY_CONFLICT_KEY.clockTimeOff,
        entityType: PAY_ATTENDANCE_ENTITY,
        authors: ['u-siti'],
      },
      // Budi paid back part of a kasbon already written off.
      {
        entryId: DEMO_OVERPAID_REPAYMENT_ID,
        detectedAt: now - 2 * 24 * 60 * 60 * 1000 + 5 * 60 * 1000,
        conflictKey: PAY_CONFLICT_KEY.kasbonOverpaid,
        entityType: PAY_REPAYMENT_ENTITY,
        authors: ['u-siti'],
      },
      // Budi's last month's pay went out before the office heard of a return on his sale.
      {
        entryId: DEMO_OVERPAID_PAYOUT_ID,
        detectedAt: now - 27 * 24 * 60 * 60 * 1000,
        conflictKey: PAY_CONFLICT_KEY.commissionOverpaid,
        entityType: PAY_PAYOUT_ENTITY,
        authors: ['u-yosua'],
      },
      // Siti's pay went out on her old salary, and Yohan's kasbon beside one from another phone.
      {
        entryId: DEMO_OFFLINE_PAYOUT_ID,
        detectedAt: now - 27 * 24 * 60 * 60 * 1000,
        conflictKey: standsKey('salaryAboveTerms'),
        entityType: PAY_PAYOUT_ENTITY,
        authors: ['u-yosua'],
      },
      // A delivery that brought a part in over its order.
      {
        entryId: DEMO_OVER_RECEIPT_ID,
        detectedAt: now - 2 * 60 * 60 * 1000,
        conflictKey: PURCHASING_CONFLICT_KEY.orderOver,
        entityType: PURCHASING_RECEIPT_ENTITY,
        authors: [DEMO_REPAIR_ROLES.counter.userId],
      },
      // A delivery the server repriced to its bill over the price typed at receiving.
      {
        entryId: DEMO_REPRICED_MOVEMENT_ID,
        detectedAt: now - 4 * 60 * 60 * 1000,
        conflictKey: PURCHASING_CONFLICT_KEY.billRepriced,
        entityType: INVENTORY_COST_ENTITY,
        authors: ['system'],
      },
      // A servisan taken in to check first, priced afterwards below the list.
      {
        entryId: 't-3',
        detectedAt: now - 5 * 60 * 60 * 1000,
        conflictKey: REPAIR_CONFLICT_KEY.belowList,
        entityType: REPAIR_TICKET_ENTITY,
        authors: [DEMO_REPAIR_ROLES.counter.userId],
      },
      // A handover whose photo the server's look found damage on that intake's did not show.
      {
        entryId: 't-8',
        detectedAt: now - 2 * 60 * 60 * 1000,
        conflictKey: REPAIR_CONFLICT_KEY.handoverNewDamage,
        entityType: REPAIR_TICKET_ENTITY,
        authors: ['u-siti'],
      },
      // A priced servisan finished with no repair type, which the list never judged.
      {
        entryId: 't-9',
        opAId: DEMO_FINISHED_UNTYPED_EVENT,
        detectedAt: now - 3 * 60 * 60 * 1000,
        conflictKey: REPAIR_CONFLICT_KEY.noRepairType,
        entityType: REPAIR_TICKET_ENTITY,
        authors: ['u-budi'],
      },
      // A servisan cancelled after work started with the store's fee waived.
      {
        entryId: 't-6',
        opAId: DEMO_CANCEL_FEE_LOW_EVENT,
        detectedAt: now - 100 * 60 * 60 * 1000,
        conflictKey: REPAIR_CONFLICT_KEY.cancelFeeLow,
        entityType: REPAIR_TICKET_ENTITY,
        authors: ['u-yosua'],
      },
      // The same servisan started on its technician's phone, offline, after that cancel.
      {
        entryId: 't-6',
        opAId: DEMO_CANCEL_FEE_LOW_EVENT,
        opBId: DEMO_STARTED_UNHEARD_EVENT,
        detectedAt: now - 99 * 60 * 60 * 1000,
        conflictKey: REPAIR_CONFLICT_KEY.outcome,
        entityType: REPAIR_TICKET_ENTITY,
        authors: ['u-yosua', 'u-budi'],
      },
      // A phone its technician gave back unrepaired.
      {
        entryId: 't-14',
        opAId: DEMO_UNREPAIRABLE_EVENT,
        detectedAt: now - 30 * 60 * 60 * 1000,
        conflictKey: REPAIR_CONFLICT_KEY.unrepairable,
        entityType: REPAIR_TICKET_ENTITY,
        authors: ['u-yosua'],
      },
      // The phone case taken off a servisan's accessories while it was in the store.
      {
        entryId: 't-2',
        opAId: DEMO_ACCESSORY_REMOVED_EVENT,
        detectedAt: now - 4 * 60 * 60 * 1000,
        conflictKey: REPAIR_CONFLICT_KEY.accessoryRemoved,
        entityType: REPAIR_TICKET_ENTITY,
        authors: [DEMO_REPAIR_ROLES.counter.userId],
      },
    ],
    now: clock.now,
    actor: () => actor.userId,
    hasPermission: (id) => permitted.has(id),
    notify,
  });
  const approvals = demoApprovals({
    kinds: approvalKinds,
    decisions: demoApprovalKinds({
      now: clock.now,
      ticket: (ticketId) => tickets.find((t) => t.id === ticketId),
      claimed,
      cancelFees: () => cancelFees,
      listPrice: (t) =>
        prices.listPrice({ brand: t.deviceBrand, model: t.deviceModel }, t.repairTypes),
      ledger: () => ledger,
      methodName: (account) => ledger.methodName(account),
      sales: () => salesDemo!,
      kasbon: (userId) => pay!.owed(userId),
      // The requests the store starts with are asked before its pay is made: none is added yet.
      clocksAdded: (userId, kind) => pay?.clocksAdded(userId, kind) ?? [],
      clocksOf: (userId) => pay?.clocksOf(userId) ?? [],
      leavesOf: (userId) => pay?.leavesOf(userId) ?? [],
      run: {
        repair: (name, input) => commands[name]!(input),
        money: runMoney,
        sales: (name, input) => salesDemo!.run(name, input),
        pay: (name, input) => pay!.run(name as 'giveAdvance', input as never),
      },
    }),
    nameOf: (userId) => DEMO_NAMES.get(userId) ?? null,
    commands: () => asCommands,
    actor: () => {
      const { holds: can, roomOf } = judged();
      return { userId: actor.userId, name: actor.name, can, roomOf };
    },
    now: clock.now,
    notify,
    // The counter asked for a discount on the first servisan, waiting for an owner.
    seed: [
      {
        kind: 'repair.discount',
        input: {
          ticketId: 't-1',
          kind: 'discount',
          description: 'Diskon pelanggan tetap',
          amount: -25_000,
          reason: 'Pelanggan tetap, sudah 3 kali servis di sini',
          customerAgreed: false,
        },
        reason: 'Pelanggan tetap, sudah 3 kali servis di sini',
        by: DEMO_REPAIR_ROLES.counter,
        at: HARNESS_NOW - 20 * 60_000,
      },
      // A store upkeep cost above the store's limit, approved by the owner, for the counter to record.
      {
        kind: MONEY_APPROVAL_KIND.cashOut,
        input: {
          entryId: '01920000-0000-7000-8000-00000000ca01',
          kind: 'expense',
          amount: 750_000,
          reason: 'Servis AC toko',
          drawer: CASH_ACCOUNT,
          category: 'upkeep',
        },
        reason: 'Servis AC toko',
        by: DEMO_REPAIR_ROLES.counter,
        at: HARNESS_NOW - 50 * 60_000,
        approvedBy: { ...DEMO_REPAIR_ROLES.owner, at: HARNESS_NOW - 40 * 60_000 },
      },
      ...(busyAttention ? busyRequests(tickets) : []),
    ],
  });
  // Orders to suppliers: a delivery received lands on the shelf above.
  const purchasing = demoPurchasingRuntime({
    money: ledger,
    now: HARNESS_NOW,
    clock,
    actor: offeredActor,
    inventory,
    storeName: 'Toko Sorong Kota',
    capturePhoto: () => Promise.resolve({ mediaRef: demoTaken() }),
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    notify,
  });
  // What a bill came to and when it was paid off, as commission reads it.
  const settlementOf = (documentId: string): DocumentSettlement | undefined => {
    const recorded = ledger.documentMoney(documentId);
    if (recorded === null) return undefined;
    let owed = 0;
    let settledAt: number | null = null;
    // The entries that stand, in the order made: the last one that brought the debt to nothing.
    for (const entry of recorded.entries
      .filter((one) => one.voidedAt === null)
      .sort((a, b) => a.createdAt - b.createdAt)) {
      const before = owed;
      owed +=
        entry.kind === 'charge_recorded' || entry.kind === 'refund_paid'
          ? entry.amount
          : -entry.amount;
      if (before > 0 && owed <= 0) settledAt = entry.createdAt;
    }
    return {
      balance: recorded.balance,
      revenue: recorded.charged - recorded.reduced,
      settledAt,
    };
  };
  /** What a repair cost: its parts and its outside technicians; null while one of them is unknown. */
  const withOutsideCost = (
    parts: number | null,
    jobs: TicketDetailRow['outsideJobs'],
  ): number | null =>
    jobs.reduce<number | null>(
      (sum, job) => (sum === null || job.price === null ? null : sum + job.price),
      parts,
    );
  // Older history stays out: Gaji's own seeds stand for what was earned before the store opened.
  const opened = HARNESS_NOW;
  pay = demoPayRuntime({
    storeHours: storeHours.record,
    practising: practising !== undefined,
    now: HARNESS_NOW,
    clock,
    paysOnSales: busyAttention,
    servisanDone: () =>
      tickets.flatMap((t) =>
        t.outcome !== 'repaired' ||
        t.location !== 'returned' ||
        t.claimOfTicketId !== null ||
        t.technicianId === null ||
        (t.returnedAt ?? 0) <= opened
          ? []
          : [
              {
                ticketId: t.id,
                ticketNumber: t.ticketNumber,
                device: `${t.deviceBrand} ${t.deviceModel}`.trim(),
                customer: t.customerName,
                technicianId: t.technicianId,
                installFee: isInstallJob(t.repairTypes)
                  ? t.quoteLines
                      .filter(
                        (l) =>
                          l.kind === 'labour' && (l.status === 'intake' || l.status === 'applied'),
                      )
                      .reduce((sum, l) => sum + l.amount, 0)
                  : null,
                doneAt: t.returnedAt!,
                settled: settlementOf(t.id),
                cost: withOutsideCost(inventory.demoCostOfUse(t.id), t.outsideJobs),
              },
            ],
      ),
    salesMade: () =>
      (salesDemo?.sales() ?? [])
        .filter((sale) => sale.soldAt > opened)
        .map((sale) => ({
          saleId: sale.id,
          saleNumber: sale.saleNumber,
          sellerId: sale.soldBy,
          doneAt: sale.soldAt,
          settled: settlementOf(sale.id),
          cost: inventory.demoCostOfUse(sale.id),
        })),
    settled,
    actor: () => ({
      userId: actor.userId,
      permissions: [...permitted],
      limits: actor.limits,
    }),
    staff: [...DEMO_NAMES].map(([id, name]) => ({ id, name })),
    // Left last week, this month's pay not handed over yet.
    former: [
      { id: 'u-yohan', name: 'Yohan Tabuni', away: [{ from: now - 7 * 86_400_000, to: null }] },
    ],
    owners: [DEMO_REPAIR_ROLES.owner.userId, DEMO_REPAIR_ROLES.storeOwner.userId],
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    notify,
    money: ledger,
  });
  const runtime = {
    inventory: newStore
      ? {
          ...inventory,
          query: ((name, input) =>
            name === 'countItems'
              ? Promise.resolve({ rows: [{ count: 0 }], nextCursor: null })
              : name === 'listItems'
                ? Promise.resolve({ rows: [], nextCursor: null })
                : inventory.query(name, input as never)) as typeof inventory.query,
        }
      : inventory,
    purchasing,
    pay,
    // The demo keeps no log; the apps wire their diagnostics channel.
    diagnostics: { warn: () => {} },
    get userId() {
      return actor.userId;
    },
    actAs: (next: DemoRepairRole) => {
      actor = DEMO_REPAIR_ROLES[next];
      permitted = offered(actor.permissions);
      notify();
    },
    query: (name: string, input: Input) => queries[name]!(input),
    run: (name: string, input: Input) => {
      try {
        return Promise.resolve(commands[name]!(input));
      } catch (error) {
        return Promise.reject(error);
      }
    },
    hasPermission: (id: string) => permitted.has(id),
    limitOf: (id: string) => demoLimitOf(actor, id),
    roomOf: (id: string, record: string | null) => demoRoomOf(actor, id, record),
    newId: () => `t-new-${String(counter)}-${String(Math.random()).slice(2, 8)}`,
    colleagueHasPermission: may,
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    ticketSyncStatuses: () => Promise.resolve({ 't-1': ['local'] }),
    refused: (opId: string) =>
      Promise.resolve(demoRefill(opId, inventory.demoItemNamed('Tempered glass 9D'))),
    // The ledger as the screens read it: the store's methods, a servisan's payments and the Kas.
    money: {
      query: async (name: string, input: Input) => {
        if (sharedBank && name === 'paymentAccounts') {
          const page = (await ledger.query(name, input)) as {
            readonly rows: readonly PaymentAccountRow[];
          };
          const storeIds = DEMO_STORES.slice(0, 2).map(({ id }) => id);
          return {
            ...page,
            rows: page.rows.map((row) =>
              row.kind === 'transfer' ? { ...row, central: true, storeIds } : row,
            ),
          };
        }
        if (newStore && name === 'storeStart') {
          return Promise.resolve({
            rows: [{ firstPaidAt: null, cashCounted: false }],
            nextCursor: null,
          });
        }
        if (name === 'documentMoney') {
          const id = String(input['id']);
          const recorded = ledger.documentMoney(id);
          // A debt is the ledger's; a servisan still in the store keeps its DP on the ticket.
          // Not a servisan (a sale's cart paid by QR): the ledger's own.
          if ((recorded !== null && recorded.charged > 0) || !tickets.some((t) => t.id === id)) {
            return ledger.query(name, input);
          }
          const paid = find(id).downPayment ?? 0;
          return Promise.resolve({
            rows: [
              {
                balance: 0 - paid,
                charged: 0,
                reduced: 0,
                paid,
                entries: recorded?.entries ?? [],
              },
            ],
            nextCursor: null,
          });
        }
        return ledger.query(name, input);
      },
      statementElsewhere: demoStatementElsewhere(sharedBank, ledger.bankLedger),
      lateDevices: () =>
        Promise.resolve({ kind: 'listed' as const, names: lateDevice ? ['HP Kasir Depan'] : [] }),
      run: runMoney,
      hasPermission: (id: string) => permitted.has(id),
      colleagueHasPermission: may,
      limitOf: (id: string) => demoLimitOf(actor, id),
      roomOf: (id: string, record: string | null) => demoRoomOf(actor, id, record),
      newId: () => `m-new-${String(Math.random()).slice(2, 10)}`,
      stores: () => Promise.resolve(DEMO_STORES),
      roles: () => Promise.resolve(DEMO_ROLES),
      drawerChoice,
      get checkSpend() {
        return opensAhead({ hasPermission: (id) => permitted.has(id) })
          ? demoSpendCheck
          : undefined;
      },
      // A fuel receipt, as the server would read it, a moment after the photo.
      readReceipt: async (_mediaId: string, categories: readonly ReceiptCategoryChoice[]) => {
        await new Promise<void>((resolve) => setTimeout(resolve, 600));
        const fits = categories.find((one) => /transport/i.test(one.name)) ?? categories[0];
        return {
          kind: 'read' as const,
          result: {
            reading: {
              shop: 'SPBU 84.981.01',
              date: dayOf(Date.now()),
              what: 'Bensin motor',
              totalRp: 50_000,
              sure: true,
              categoryId: fits?.id ?? null,
            },
          },
        };
      },
      get userId() {
        return actor.userId;
      },
    },
    conflicts,
    approvals: {
      query: approvals.query,
      run: approvals.run,
      hasPermission: (id: string) => permitted.has(id),
      colleagueHasPermission: () => false,
      limitOf: (id: string) => demoLimitOf(actor, id),
      roomOf: (id: string, record: string | null) => demoRoomOf(actor, id, record),
      newId: () => `a-new-${String(Math.random()).slice(2, 10)}`,
      get userId() {
        return actor.userId;
      },
    },
    sales: {
      // A buyer's WhatsApp order, as the server would read it, a moment after it is sent.
      readOrder: async () => {
        await new Promise<void>((resolve) => setTimeout(resolve, 600));
        return { kind: 'read' as const, result: { reading: DEMO_ORDER } };
      },
      orderStatuses: (ids: readonly string[]) =>
        Promise.resolve(
          Object.fromEntries(
            ids.map((id) => [id, [orders === 'lost' ? ('pending' as const) : ('synced' as const)]]),
          ),
        ),
      salespeople: () => Promise.resolve(orders === undefined ? [] : [DEMO_SALESPERSON]),
      ...(salesDemo = demoSalesPort({
        tenantId: DEMO_TENANT_ID,
        hasPermission: (id) => permitted.has(id),
        limitOf: (id) => demoLimitOf(actor, id),
        roomOf: (id, record) => demoRoomOf(actor, id, record),
        item: inventory.demoItem,
        listed: inventory.demoListed,
        itemDocuments: inventory.demoItemDocuments,
        userId: () => actor.userId,
        priced: inventory.demoPriced,
        isItemCategory: inventory.demoIsCategory,
        takeBack: inventory.takeBackDemoStock,
        judgePayments: ledger.judgePayments,
        countedSince: (saleId, at) => ledger.countedSince(saleId, at),
        approvedDiscounts: (saleId) =>
          approvals.approvedInputs(SALES_APPROVAL_KIND.discount, saleId, true).map((asked) => ({
            discount: Number(asked['discount']),
            total: Number(asked['total']),
          })),
        productOf: inventory.demoProductOf,
        notify,
        joinedInto: (id) => joinedInto.get(id) ?? null,
        added: tillCustomers,
        customers: () => [...phoneCustomers().values()],
        itemName: inventory.demoItemName,
        itemNamed: inventory.demoItemNamed,
        categoryOf: inventory.demoCategoryOf,
        isService: inventory.demoIsService,
        isNew: inventory.demoIsNew,
        categories: inventory.demoCategories,
        swap: inventory.swapDemoStock,
        sellerName: () => actor.name,
        waitingOrders: orders === 'waiting',
        clock,
        judgeReduction: ({ id, saleNumber, total }) =>
          ledger.judgeReduction({ kind: SALES_DOCUMENT_KIND, id, label: saleNumber }, total),
        cancel: (sale) => {
          void ledger.run('reduceCharge', {
            document: { kind: SALES_DOCUMENT_KIND, id: sale.id, label: sale.saleNumber },
            amount: sale.total,
            reason: 'Penjualan dibatalkan',
          });
        },
        exchange: ({ from, to, taken, moved, at }) => {
          const document = (sale: { saleId: string; saleNumber: string }) => ({
            kind: SALES_DOCUMENT_KIND,
            id: sale.saleId,
            label: sale.saleNumber,
          });
          ledger.recordExchange({
            from: document(from),
            to: document(to),
            taken,
            moved,
            at,
          });
        },
        owedOn: (saleId) => ledger.documentMoney(saleId)?.balance ?? 0,
        billedOn: (saleId) => {
          const money = ledger.documentMoney(saleId);
          return money === null ? 0 : money.charged - money.reduced;
        },
        depositOf: ledger.depositOf,
        takeDeposit: async (customerId, payments) => {
          const { entryIds } = (await ledger.run('receivePayments', {
            document: depositDocument(customerId),
            payments,
          })) as { readonly entryIds: readonly string[] };
          return entryIds;
        },
        downPaid: (customerId, entryIds) =>
          (ledger.documentMoney(customerId)?.entries ?? [])
            .filter((entry) => entryIds.includes(entry.id) && entry.voidedBy === null)
            .reduce((sum, entry) => sum + entry.amount, 0),
        bonLimits: konterBon === null ? [] : [[find('t-4').customerId, konterBon]],
        openedDeposits: () => ledger.openedDeposits(),
        openingBonCharge: ({ id, amount, cancelled }) => {
          const document = openingBonDocument(id);
          if (cancelled) {
            void ledger.run('reduceCharge', { document, amount, reason: 'Catatan dibatalkan' });
          } else {
            ledger.recordCharge({ document, amount, account: SYSTEM_ACCOUNT.openingBalance });
          }
        },
        openDeposit: ({ customerId, amount }) => {
          ledger.recordPayment({
            id: `m-deposit-${customerId}`,
            document: depositDocument(customerId),
            account: CASH_ACCOUNT,
            amount,
            at: HARNESS_NOW - 3 * 24 * 60 * 60 * 1000,
          });
        },
        repairOwed: (customerId) =>
          tickets.flatMap((t) => {
            const money = t.customerId === customerId ? ledger.documentMoney(t.id) : null;
            if (money === null || money.balance <= 0) return [];
            const charge = money.entries.filter((entry) => entry.kind === 'charge_recorded');
            const since = owedSince(
              t.id,
              Math.min(
                ...(charge.length > 0 ? charge : money.entries).map((entry) => entry.createdAt),
              ),
            );
            if (since === null) return [];
            return [{ id: t.id, number: t.ticketNumber, owed: money.balance, since }];
          }),
        openBon: (bon) => {
          ledger.recordCharge({
            document: { kind: SALES_DOCUMENT_KIND, id: bon.id, label: bon.saleNumber },
            amount: bon.total,
            account: SYSTEM_ACCOUNT.salesRevenue,
            at: bon.soldAt,
          });
        },
        sell: (sale) => {
          for (const line of sale.lines) {
            inventory.sellDemoStock(line.itemId, line.qty, { id: sale.id, label: sale.saleNumber });
          }
          const document = { kind: SALES_DOCUMENT_KIND, id: sale.id, label: sale.saleNumber };
          ledger.recordCharge({
            document,
            amount: sale.total,
            account: SYSTEM_ACCOUNT.salesRevenue,
            at: sale.soldAt,
          });
          sale.payments.forEach((payment, i) => {
            ledger.recordPayment({
              id: `m-${sale.id}-${String(i)}`,
              document,
              account: payment.account,
              amount: payment.amount,
              tendered: payment.tendered ?? null,
              ...(payment.depositOf === undefined ? {} : { depositOf: payment.depositOf }),
              // Paid at the sale: stamped with it, as the core stamps a sale's unit.
              at: sale.soldAt,
            });
          });
        },
      })),
      hasPermission: (id: string) => permitted.has(id),
      colleagueHasPermission: () => false,
      limitOf: (id: string) => demoLimitOf(actor, id),
      roomOf: (id: string, record: string | null) => demoRoomOf(actor, id, record),
      newId: () => `s-new-${String(Math.random()).slice(2, 10)}`,
      get userId() {
        return actor.userId;
      },
    },
    // The owner's search words, kept for every demo module (shared/demo-search-words.ts).
    searchWords: {
      query: () => Promise.resolve({ rows: [{ groups: demoSearchWords() }], nextCursor: null }),
      run: (_name: string, input: Input) => {
        if (!permitted.has(PLATFORM_PERMISSION.manageSearchWords)) {
          return Promise.reject(new DomainError('PERMISSION_DENIED'));
        }
        const parsed = shopWordsSchema.safeParse(
          cleanShopWords(input['groups'] as readonly (readonly string[])[]),
        );
        if (!parsed.success) return Promise.reject(new DomainError('VALIDATION_FAILED'));
        setDemoSearchWords(parsed.data);
        notify();
        return Promise.resolve({ groups: parsed.data.length });
      },
      hasPermission: (id: string) => permitted.has(id),
      colleagueHasPermission: () => false,
      limitOf: (id: string) => demoLimitOf(actor, id),
      roomOf: (id: string, record: string | null) => demoRoomOf(actor, id, record),
      newId: () => `w-new-${String(Math.random()).slice(2, 10)}`,
      subscribe: (listener: () => void) => {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
      get userId() {
        return actor.userId;
      },
    },
    technicians: () =>
      Promise.resolve(TECHNICIANS.map((id) => ({ id, name: DEMO_NAMES.get(id) ?? id }))),
    capturePhoto: () => Promise.resolve({ mediaRef: demoTaken() }),
    readPriceList: (mediaId: string) => {
      const page = priceListPages.get(mediaId) ?? demoPriceListPage(priceListPages.size);
      priceListPages.set(mediaId, page);
      return Promise.resolve({ kind: 'read' as const, result: page });
    },
    readKtp: () =>
      Promise.resolve({
        kind: 'read' as const,
        result: { nik: '9271011203900001', name: 'YOHANIS CONTOH' },
      }),
    automaticStatus: () =>
      Promise.resolve({
        kind: 'read' as const,
        res: messaging
          ? {
              phoneNumber: '6281148001234',
              connected: true,
              messages: 1174,
              spent: 419_118,
              nextCost: 357,
            }
          : { phoneNumber: null, connected: false, messages: 0, spent: 0, nextCost: 357 },
      }),
    customerReplies: (ticketId: string) =>
      Promise.resolve(
        (messaging ? (REPLIES.get(ticketId) ?? []) : []).map(([hoursAgo, kind, words], at) => ({
          id: `${ticketId}-reply-${String(at)}`,
          kind,
          words,
          sentAt: HARNESS_NOW - hoursAgo * HOUR,
        })),
      ),
    whatsAppNumber: demoNumber(messaging),
    // One phone waiting for pickup looks damaged in its handover photo, so the warning shows.
    checkHandoverPhoto: (ticketId: string) =>
      Promise.resolve(ticketId === 't-11' ? ('newDamage' as const) : ('fine' as const)),
    captureSignature: () => Promise.resolve({ mediaRef: demoMedia('image/png') }),
    pickPhoto: () => Promise.resolve({ mediaRef: demoMedia('image/png') }),
    recordVideo: () => Promise.resolve({ videoRef: demoVideo(), durationMs: 12_000 }),
    // The demo's camera reads a dual-SIM box's QR code.
    scanCode: () => Promise.resolve(DEMO_IMEI_CODE),
    // The demo has no clip to show; the player closes at once.
    playVideo: () => Promise.resolve(),
    printing,
    loadModelPhoto: demoModelPhoto,
    // An example site, so the demo's slips and servisan show a link as a store's would.
    statusSite: 'https://bolusi.example',
    loadThumbnail: (ref: ThumbnailRef) =>
      Promise.resolve({ kind: 'ready', uri: placeholderUri(ref.mediaId) }),
    // "Unduh Excel" in a browser: a download, as on the PC.
    saveFile: (file: SavedFile) => {
      if (browser.document === undefined || browser.Blob === undefined || browser.URL === undefined)
        return Promise.resolve('failed' as const);
      const link = browser.document.createElement('a');
      link.href = browser.URL.createObjectURL(new browser.Blob([file.bytes], { type: file.mime }));
      link.download = file.name;
      link.click();
      return Promise.resolve('saved' as const);
    },
    // The browser stand-in for the share sheet: a download of the same file.
    sharePhoto: (ref: ThumbnailRef) => {
      if (browser.document === undefined) return Promise.resolve('failed');
      const link = browser.document.createElement('a');
      link.href = placeholderUri(ref.mediaId);
      link.download = `${ref.mediaId}.svg`;
      link.click();
      return Promise.resolve('done');
    },
  };
  const holds = (id: string): boolean => actor.permissions.includes(id);
  const modules = [
    [repairModule, runtime],
    [inventoryModule, runtime.inventory],
    [purchasingModule, runtime.purchasing],
    [payModule, runtime.pay],
    [salesModule, runtime.sales],
    [moneyModule, runtime.money],
    [approvalsModule, runtime.approvals],
  ] as const;
  type Declarations = Readonly<Record<string, { readonly permission: string | null }>>;
  type Ask = (name: string, input: unknown) => Promise<unknown>;
  // Kept before the ports are judged: a command's reads are judged by the permission they need.
  const asks = modules.map(([module, port]) => ({
    id: module.id as string,
    queries: module.queries as Readonly<Record<string, { readonly permission: string }>>,
    ask: (port as unknown as { readonly query: Ask }).query,
  }));
  const asCommands: DemoCommands = {
    context: () => ({
      tenantId: DEMO_TENANT_ID,
      storeId: DEMO_STORE_ID,
      deviceId: 'd-demo',
      userId: actor.userId,
      limitOf: (permission) => demoLimitOf(actor, permission),
    }),
    holds: may,
    permissionOf: (opType) =>
      modules
        .map(([{ operations }]) => (operations as Declarations)[opType])
        .find((declared) => declared !== undefined)?.permission,
    read: (query, input) => {
      if (!holds(query.permission)) {
        return Promise.reject(new DomainError('PERMISSION_DENIED', { target: query.name }));
      }
      // The module that declares it; one only commands ask goes by whose permission it needs.
      const owner =
        asks.find(({ queries }) => queries[query.name]?.permission === query.permission) ??
        asks.find(({ id }) => id === query.permission.split('.')[0]);
      if (owner === undefined) throw new Error(`the made-up store has no ${query.name}`);
      return owner.ask(query.name, input);
    },
  };
  return judgedPort(
    repairModule,
    Object.assign(runtime, {
      inventory: judgedPort(inventoryModule, runtime.inventory, holds, asCommands),
      purchasing: judgedPort(purchasingModule, runtime.purchasing, holds, asCommands),
      pay: judgedPort(payModule, runtime.pay, holds, asCommands),
      sales: judgedPort(salesModule, runtime.sales, holds, asCommands),
      money: judgedPort(moneyModule, runtime.money, holds, asCommands),
      approvals: judgedPort(approvalsModule, runtime.approvals, holds),
      conflicts: judgedPort(platformModule, runtime.conflicts, holds),
      searchWords: judgedPort(platformModule, runtime.searchWords, holds),
    }),
    holds,
    asCommands,
  ) as unknown as DemoRepairRuntime;
}

const BUSY_REASONS = [
  'Pelanggan tetap, sudah servis lima kali tahun ini dan membawa dua pelanggan baru',
  'LCD bawaan pelanggan retak di sudut, minta potongan harga jasa',
  'Teknisi terlambat dua hari dari janji',
  'Pelanggan keberatan dengan harga sparepart',
];

/** A request on each of a dozen open servisans, spread over the last two days. */
/** A busy store's requests: discounts on its open servisan, and a store cost above the limit. */
function busyRequests(tickets: readonly TicketDetailRow[]): DemoApprovalSeed[] {
  const discounts = tickets
    // With a bill each of these discounts fits in.
    .filter(
      (ticket) =>
        ticket.returnedAt === null && ticket.cancelledAt === null && ticket.quoteTotal >= 65_000,
    )
    .slice(1, 13)
    .map((ticket, i) => ({
      kind: 'repair.discount',
      input: {
        ticketId: ticket.id,
        kind: 'discount',
        description: 'Diskon',
        amount: -(10_000 + i * 5_000),
        reason: BUSY_REASONS[i % BUSY_REASONS.length]!,
        customerAgreed: false,
      },
      reason: BUSY_REASONS[i % BUSY_REASONS.length]!,
      by: i % 2 === 0 ? DEMO_REPAIR_ROLES.counter : DEMO_REPAIR_ROLES.technician,
      at: HARNESS_NOW - (i + 1) * 3 * 60 * 60_000,
    }));
  const cashOut = {
    kind: MONEY_APPROVAL_KIND.cashOut,
    input: {
      entryId: '01920000-0000-7000-8000-00000000ca02',
      kind: 'expense',
      amount: 800_000,
      reason: 'Ganti kaca etalase',
      drawer: CASH_ACCOUNT,
      category: 'upkeep',
    },
    reason: 'Ganti kaca etalase',
    by: DEMO_REPAIR_ROLES.counter,
    // Asked earlier today: 90 minutes back, or halfway back to midnight just after it.
    at: Math.floor(
      Math.max(HARNESS_NOW - 90 * 60_000, (HARNESS_NOW + localMidnight(HARNESS_NOW)) / 2),
    ),
  };
  // Siti went home on the last open day without clocking out, and asks to have it added.
  const forgotten = {
    kind: PAY_APPROVAL_KIND.clockCorrection,
    input: {
      userId: DEMO_REPAIR_ROLES.counter.userId,
      kind: 'out',
      at: demoForgottenOut(HARNESS_NOW),
      note: 'Lupa, langsung pulang',
    },
    reason: 'Lupa, langsung pulang',
    by: DEMO_REPAIR_ROLES.counter,
    at: HARNESS_NOW - 30 * 60_000,
  };
  return [...discounts, cashOut, forgotten];
}

const hintTickets = (
  complaint: string,
  types: readonly string[],
  charges: readonly number[],
): HintTicket[] =>
  charges.map((charged) => ({
    complaint,
    types: types.map((item) => ({ item, label: null })),
    charged,
  }));

/** What the demo shop repaired over the past year, for the intake's diagnosis hints. */
const DEMO_HINT_TICKETS: readonly HintTicket[] = [
  ...hintTickets('Layar retak', ['screen'], [450_000, 450_000, 475_000, 450_000, 500_000]),
  ...hintTickets('Layar retak, sentuhan tidak jalan', ['screen'], [450_000, 480_000]),
  ...hintTickets('Layar retak dan baterai boros', ['screen', 'battery'], [600_000, 620_000]),
  ...hintTickets('Mati total', ['noPower'], [150_000, 200_000, 150_000, 175_000]),
  ...hintTickets('Mati total setelah kena air', ['noPower', 'waterDamage'], [350_000, 300_000]),
  ...hintTickets('Mati total, tidak dapat dicas', ['battery'], [180_000, 180_000, 200_000]),
  ...hintTickets('Tidak bisa dicas', ['chargingPort'], [120_000, 120_000, 150_000, 120_000]),
  ...hintTickets('Dicas lama penuh', ['battery'], [180_000, 200_000]),
];

/** The demo's handwritten price list, page by page as photographed; a third photo is no list. */
const priceListPages = new Map<string, ReadPriceListRes>();
function demoPriceListPage(at: number): ReadPriceListRes {
  const line = (
    repair: string,
    phones: string,
    grade: string | null,
    priceText: string,
    priceRp: number | null,
    sure = true,
  ) => ({ repair, phones, grade, priceRp, priceText, sure, top: null });
  const pages = [
    [
      line('LCD', 'A55', 'ori', '950', 950_000),
      line('LCD', 'A55', 'kw', '550', 550_000),
      line('batre', 'redmi 13c', null, '175', 175_000),
      line('konektor cas', 'A58, Y17s', null, '120', 120_000),
      line('LCD', 'ip 13', 'ori', '1,2jt', 1_200_000, false),
      line('ganti mesin', 'A14', null, '45', 45),
    ],
    [line('LCD', 'Hot 40 pro', 'kw', '425', 425_000)],
  ];
  const lines = pages[at] ?? [];
  return {
    reading: { lines },
    priceChecks: lines.map((one) => one.priceRp !== null && one.priceRp >= 1_000),
  };
}

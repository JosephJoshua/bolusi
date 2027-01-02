// The `repair` projection appliers and table manifests.
//
// Appliers are deterministic fold steps; the engine supplies canonical order and re-folds an
// entity's history when an op arrives out of order. Every ticket table is keyed to the ticket
// entity (`ticket_id`), so a re-fold clears and replays all of them together.
//
// Store safety: every UPDATE is constrained to the op's own store, as in notes, so a device in one
// store cannot sign an op that rewrites another store's ticket.
//
// Appliers never throw on business-rule surprises that concurrency can produce (two devices both
// returning a device, a proposal approved and declined at once). Commands refuse those locally;
// the fold must still accept whatever the server accepted, and the declared conflict keys surface
// the collision for review.
//
// Fold order is not the order the server judged: canonical order sorts by each phone's clock, and the
// server judges ops as they arrive. So appliers must land on what the server judged in either order:
// a cancel is final (no work step folded after it reopens the servisan), a phone handed back stays
// repaired or cancelled, a change folded before its ticket was opened is replayed from its history
// entry when the ticket arrives, and a decision folded before its price change settles it on arrival.
import { sql, type RawBuilder } from 'kysely';

import {
  type ProjectionApplier,
  type ProjectionOperation,
  type ProjectionTableManifest,
} from '@bolusi/core';
import type { AgreedRisks } from './agreed-risks.js';
import type { ShopDamage } from './shop-damage.js';
import type { AnyMediaRef, ClosedDays, MediaRef, VideoRef } from '@bolusi/schemas';

import {
  INTAKE_PHOTO_SLOTS,
  REPAIR_CUSTOMER_ENTITY,
  REPAIR_OP,
  REPAIR_INTAKE_OPTIONS_ENTITY,
  REPAIR_PRICE_ENTITY,
  REPAIR_STORE_CANCEL_FEES_ENTITY,
  REPAIR_STORE_INTAKE_OPTIONS_ENTITY,
  REPAIR_STORE_PRICES_ENTITY,
  REPAIR_PRICE_MARGIN_ENTITY,
  REPAIR_PRICE_COST_ENTITY,
  REPAIR_STORE_PRINT_SETTINGS_ENTITY,
  REPAIR_STORE_LATE_ENTITY,
  REPAIR_STORE_CLOSURE_ENTITY,
  REPAIR_STORE_HOURS_ENTITY,
  REPAIR_STORE_MESSAGES_ENTITY,
  REPAIR_STORE_SKILLS_ENTITY,
  REPAIR_BOOKING_ENTITY,
  REPAIR_BOOKING_LINK_ENTITY,
  REPAIR_STORE_REMINDERS_ENTITY,
  REPAIR_STORE_UNCOLLECTED_ENTITY,
  REPAIR_PHONE_CHECK_ENTITY,
  REPAIR_UNLISTED_PHONE_ENTITY,
  RELEASE_PHOTO_SLOT,
  HANDOVER_PHOTO_SLOTS,
  RELEASE_SIGNATURE_PAPER_SLOT,
  RELEASE_SIGNATURE_SLOT,
  sentOutPhotoSlot,
  REPAIR_TICKET_ENTITY,
  ownershipVideoSlot,
  workPhotoSlot,
  type DeviceLocation,
  type RepairOutcome,
  type WorkPhotoStage,
  CANCEL_KINDS,
  type UnrepairableReason,
} from './constants.js';
import type { ClaimReason } from './claim-reason.js';
import { storedCatalogKeys } from './device-models.js';
import {
  hiddenAfterSave,
  type IntakeOption,
  type IntakeOptionList,
  listAfterSave,
  recordedOption,
  type RecordedRepairType,
  type SavedList,
} from './intake-options.js';
import type { MessageFailedPayload } from './operations.js';
import type { RepairDatabase, RepairTicketMessagesTable } from './schema.js';
import { withPickedType, type PriceChoice } from './price-choices.js';
import { openTrip } from './outside-jobs.js';
import { returnsLike, settleLostBills, settleOutsidePrice } from './store-jobs.js';
import { canonicalJson } from '../shared/canonical-json.js';

type Db = Parameters<ProjectionApplier<RepairDatabase>>[0];

// ── table manifests (column order = DDL order) ─────────────────────────────────────────────────

export const repairCustomersTable: ProjectionTableManifest = {
  columns: {
    id: 'text',
    tenant_id: 'text',
    store_id: 'text',
    name: 'text',
    phone: 'text',
    created_by: 'text',
    created_at: 'integer',
    updated_by: 'text',
    updated_at: 'integer',
  },
  primaryKey: ['id'],
  entityType: REPAIR_CUSTOMER_ENTITY,
  entityIdColumn: 'id',
  projectionVersion: 1,
};

export const repairTicketsTable: ProjectionTableManifest = {
  columns: {
    id: 'text',
    tenant_id: 'text',
    store_id: 'text',
    ticket_number: 'text',
    customer_id: 'text',
    device_brand: 'text',
    device_model: 'text',
    device_color: 'text',
    device_imei: 'text',
    device_passcode: 'text',
    complaint: 'text',
    intake_notes: 'text',
    checklist_json: 'text',
    peripherals_json: 'text',
    estimated_ready_at: 'integer',
    outcome: 'text',
    outcome_note: 'text',
    location: 'text',
    technician_id: 'text',
    quote_total: 'integer',
    created_by: 'text',
    created_at: 'integer',
    updated_at: 'integer',
    returned_by: 'text',
    returned_at: 'integer',
    intake_photos_json: 'text',
    cancel_fee: 'integer',
    cancel_standard_fee: 'integer',
    unrepairable_reason: 'text',
    cancelled_by: 'text',
    cancelled_at: 'integer',
    down_payment: 'integer',
    down_payment_by: 'text',
    down_payment_at: 'integer',
    ready_at: 'integer',
    repair_types_json: 'text',
    claim_of_ticket_id: 'text',
    status_code: 'text',
    out_to: 'text',
    out_phone: 'text',
    out_at: 'integer',
    out_by: 'text',
  },
  primaryKey: ['id'],
  entityType: REPAIR_TICKET_ENTITY,
  entityIdColumn: 'id',
  // 2: a re-fold fills who cancelled and when for tickets cancelled before the columns existed.
  // 3: it fills when each finished phone was ready to collect.
  // 4: it settles tickets whose ops folded in another order than the server judged them.
  // 5: a lost phone keeps the work judged before it was closed, and an undo what was changed since.
  projectionVersion: 5,
};

/**
 * What outside technicians ask for their repairs, one row each time a phone comes back from one, and
 * one for a phone lost at another store that billed its work (store-jobs.ts `settleLostBills`).
 */
export const repairOutsideJobsTable: ProjectionTableManifest = {
  columns: {
    id: 'text',
    tenant_id: 'text',
    store_id: 'text',
    ticket_id: 'text',
    technician: 'text',
    back_by: 'text',
    back_at: 'integer',
    price: 'integer',
    store_job_id: 'text',
  },
  primaryKey: ['id'],
  entityType: REPAIR_TICKET_ENTITY,
  entityIdColumn: 'ticket_id',
  // 2: a re-fold adds what another store billed for a phone recorded lost.
  projectionVersion: 2,
};

export const repairQuoteLinesTable: ProjectionTableManifest = {
  columns: {
    id: 'text',
    tenant_id: 'text',
    store_id: 'text',
    ticket_id: 'text',
    kind: 'text',
    description: 'text',
    amount: 'integer',
    status: 'text',
    reason: 'text',
    customer_agreed: 'integer',
    created_by: 'text',
    created_at: 'integer',
    decided_by: 'text',
    decided_at: 'integer',
    decision_note: 'text',
    asked_at: 'integer',
    ask_failed: 'text',
    typed_amount: 'integer',
    lowered_by: 'integer',
    choice_id: 'text',
  },
  primaryKey: ['id'],
  entityType: REPAIR_TICKET_ENTITY,
  entityIdColumn: 'ticket_id',
  // 2: a re-fold settles price changes whose decision folded before them.
  projectionVersion: 2,
};

export const repairTicketPhotosTable: ProjectionTableManifest = {
  columns: {
    ticket_id: 'text',
    slot: 'text',
    tenant_id: 'text',
    store_id: 'text',
    media_id: 'text',
    media_sha256: 'text',
    media_mime: 'text',
    captured_at: 'integer',
    added_by: 'text',
    added_at: 'integer',
  },
  primaryKey: ['ticket_id', 'slot'],
  entityType: REPAIR_TICKET_ENTITY,
  entityIdColumn: 'ticket_id',
  projectionVersion: 1,
};

export const repairTicketEventsTable: ProjectionTableManifest = {
  columns: {
    id: 'text',
    tenant_id: 'text',
    store_id: 'text',
    ticket_id: 'text',
    kind: 'text',
    actor_id: 'text',
    at: 'integer',
    detail_json: 'text',
  },
  primaryKey: ['id'],
  entityType: REPAIR_TICKET_ENTITY,
  entityIdColumn: 'ticket_id',
  projectionVersion: 1,
};

export const repairIntakeOptionsTable: ProjectionTableManifest = {
  columns: {
    tenant_id: 'text',
    list: 'text',
    items_json: 'text',
    updated_by: 'text',
    updated_at: 'integer',
  },
  primaryKey: ['tenant_id', 'list'],
  entityType: REPAIR_INTAKE_OPTIONS_ENTITY,
  entityIdColumn: 'tenant_id',
  projectionVersion: 1,
};

export const repairStoreIntakeOptionsTable: ProjectionTableManifest = {
  columns: {
    store_id: 'text',
    list: 'text',
    tenant_id: 'text',
    hidden_json: 'text',
    updated_by: 'text',
    updated_at: 'integer',
  },
  primaryKey: ['store_id', 'list'],
  entityType: REPAIR_STORE_INTAKE_OPTIONS_ENTITY,
  entityIdColumn: 'store_id',
  projectionVersion: 1,
};

export const repairStoreCancelFeesTable: ProjectionTableManifest = {
  columns: {
    store_id: 'text',
    tenant_id: 'text',
    before_work: 'integer',
    after_work: 'integer',
    unrepairable: 'integer',
    updated_by: 'text',
    updated_at: 'integer',
  },
  primaryKey: ['store_id'],
  entityType: REPAIR_STORE_CANCEL_FEES_ENTITY,
  entityIdColumn: 'store_id',
  projectionVersion: 1,
};

export const repairStorePrintSettingsTable: ProjectionTableManifest = {
  columns: {
    store_id: 'text',
    tenant_id: 'text',
    name: 'text',
    address: 'text',
    phone: 'text',
    logo_media_id: 'text',
    logo_sha256: 'text',
    logo_mime: 'text',
    logo_on_dot_matrix: 'integer',
    intake_terms: 'text',
    handover_terms: 'text',
    receipt_note: 'text',
    updated_by: 'text',
    updated_at: 'integer',
  },
  primaryKey: ['store_id'],
  entityType: REPAIR_STORE_PRINT_SETTINGS_ENTITY,
  entityIdColumn: 'store_id',
  projectionVersion: 1,
};

export const repairStoreUncollectedTable: ProjectionTableManifest = {
  columns: {
    store_id: 'text',
    tenant_id: 'text',
    days: 'integer',
    updated_by: 'text',
    updated_at: 'integer',
  },
  primaryKey: ['store_id'],
  entityType: REPAIR_STORE_UNCOLLECTED_ENTITY,
  entityIdColumn: 'store_id',
  projectionVersion: 1,
};

export const repairStoreLateTable: ProjectionTableManifest = {
  columns: {
    store_id: 'text',
    tenant_id: 'text',
    days: 'integer',
    updated_by: 'text',
    updated_at: 'integer',
  },
  primaryKey: ['store_id'],
  entityType: REPAIR_STORE_LATE_ENTITY,
  entityIdColumn: 'store_id',
  projectionVersion: 1,
};

export const repairStoreHoursTable: ProjectionTableManifest = {
  columns: {
    id: 'text',
    tenant_id: 'text',
    store_id: 'text',
    week_json: 'text',
    set_by: 'text',
    set_at: 'integer',
  },
  primaryKey: ['id'],
  entityType: REPAIR_STORE_HOURS_ENTITY,
  entityIdColumn: 'store_id',
  projectionVersion: 1,
};

export const repairStoreClosuresTable: ProjectionTableManifest = {
  columns: {
    id: 'text',
    tenant_id: 'text',
    store_id: 'text',
    from_day: 'text',
    to_day: 'text',
    note: 'text',
    created_by: 'text',
    created_at: 'integer',
    voided_by: 'text',
    voided_at: 'integer',
  },
  primaryKey: ['id'],
  entityType: REPAIR_STORE_CLOSURE_ENTITY,
  entityIdColumn: 'id',
  projectionVersion: 1,
};

export const repairStoreSkillsTable: ProjectionTableManifest = {
  columns: {
    store_id: 'text',
    tenant_id: 'text',
    skills_json: 'text',
    updated_by: 'text',
    updated_at: 'integer',
  },
  primaryKey: ['store_id'],
  entityType: REPAIR_STORE_SKILLS_ENTITY,
  entityIdColumn: 'store_id',
  projectionVersion: 1,
};

export const repairTicketWaitingTable: ProjectionTableManifest = {
  columns: {
    ticket_id: 'text',
    tenant_id: 'text',
    store_id: 'text',
    since: 'integer',
    set_by: 'text',
  },
  primaryKey: ['ticket_id'],
  entityType: REPAIR_TICKET_ENTITY,
  entityIdColumn: 'ticket_id',
  projectionVersion: 1,
};

export const repairStoreMessagesTable: ProjectionTableManifest = {
  columns: {
    store_id: 'text',
    tenant_id: 'text',
    sends: 'integer',
    monthly_limit: 'integer',
    updated_by: 'text',
    updated_at: 'integer',
  },
  primaryKey: ['store_id'],
  entityType: REPAIR_STORE_MESSAGES_ENTITY,
  entityIdColumn: 'store_id',
  projectionVersion: 1,
};

export const repairTicketMessagesTable: ProjectionTableManifest = {
  columns: {
    ticket_id: 'text',
    tenant_id: 'text',
    store_id: 'text',
    agreed: 'integer',
    failed_reason: 'text',
    failed_at: 'integer',
  },
  primaryKey: ['ticket_id'],
  entityType: REPAIR_TICKET_ENTITY,
  entityIdColumn: 'ticket_id',
  projectionVersion: 1,
};

export const repairBookingsTable: ProjectionTableManifest = {
  columns: {
    id: 'text',
    tenant_id: 'text',
    store_id: 'text',
    customer_name: 'text',
    customer_phone: 'text',
    device_brand: 'text',
    device_model: 'text',
    repair_types_json: 'text',
    problem: 'text',
    slot_at: 'integer',
    made_by: 'text',
    made_at: 'integer',
    reminded_by: 'text',
    reminded_at: 'integer',
    cancelled_by: 'text',
    cancelled_at: 'integer',
    ticket_id: 'text',
    arrived_at: 'integer',
    requested_at: 'integer',
    requested_slot_at: 'integer',
    proposed_by: 'text',
    proposed_at: 'integer',
    confirmed_by: 'text',
    confirmed_at: 'integer',
    part_item_id: 'text',
    part_name: 'text',
  },
  primaryKey: ['id'],
  entityType: REPAIR_BOOKING_ENTITY,
  entityIdColumn: 'id',
  projectionVersion: 3,
};

export const repairBookingLinksTable: ProjectionTableManifest = {
  columns: {
    store_id: 'text',
    tenant_id: 'text',
    code: 'text',
    nonce: 'text',
    set_by: 'text',
    set_at: 'integer',
  },
  primaryKey: ['store_id'],
  entityType: REPAIR_BOOKING_LINK_ENTITY,
  entityIdColumn: 'store_id',
  projectionVersion: 1,
};

export const repairPhoneChecksTable: ProjectionTableManifest = {
  columns: {
    id: 'text',
    tenant_id: 'text',
    store_id: 'text',
    checked_by: 'text',
    checked_at: 'integer',
    found: 'integer',
    missing: 'integer',
  },
  primaryKey: ['id'],
  entityType: REPAIR_PHONE_CHECK_ENTITY,
  entityIdColumn: 'id',
  projectionVersion: 1,
};

export const repairPhoneCheckItemsTable: ProjectionTableManifest = {
  columns: {
    check_id: 'text',
    ticket_id: 'text',
    tenant_id: 'text',
    store_id: 'text',
    found: 'integer',
    checked_at: 'integer',
  },
  primaryKey: ['check_id', 'ticket_id'],
  entityType: REPAIR_PHONE_CHECK_ENTITY,
  entityIdColumn: 'check_id',
  projectionVersion: 1,
};

export const repairUnlistedPhonesTable: ProjectionTableManifest = {
  columns: {
    id: 'text',
    tenant_id: 'text',
    store_id: 'text',
    what: 'text',
    media_id: 'text',
    media_sha256: 'text',
    media_mime: 'text',
    found_by: 'text',
    found_at: 'integer',
  },
  primaryKey: ['id'],
  entityType: REPAIR_UNLISTED_PHONE_ENTITY,
  entityIdColumn: 'id',
  projectionVersion: 1,
};

export const repairPricesTable: ProjectionTableManifest = {
  columns: {
    id: 'text',
    tenant_id: 'text',
    repair_type: 'text',
    grade: 'text',
    amount: 'integer',
    models_json: 'text',
    removed: 'integer',
    created_at: 'integer',
    updated_by: 'text',
    updated_at: 'integer',
  },
  primaryKey: ['id'],
  entityType: REPAIR_PRICE_ENTITY,
  entityIdColumn: 'id',
  projectionVersion: 1,
};

export const repairPriceModelsTable: ProjectionTableManifest = {
  columns: {
    price_id: 'text',
    model_key: 'text',
    tenant_id: 'text',
  },
  primaryKey: ['price_id', 'model_key'],
  entityType: REPAIR_PRICE_ENTITY,
  entityIdColumn: 'price_id',
  projectionVersion: 1,
};

export const repairStorePricesTable: ProjectionTableManifest = {
  columns: {
    store_id: 'text',
    price_id: 'text',
    tenant_id: 'text',
    amount: 'integer',
    updated_by: 'text',
    updated_at: 'integer',
  },
  primaryKey: ['store_id', 'price_id'],
  entityType: REPAIR_STORE_PRICES_ENTITY,
  entityIdColumn: 'store_id',
  projectionVersion: 1,
};

export const repairPriceMarginTable: ProjectionTableManifest = {
  columns: {
    tenant_id: 'text',
    percent: 'integer',
    updated_by: 'text',
    updated_at: 'integer',
  },
  primaryKey: ['tenant_id'],
  entityType: REPAIR_PRICE_MARGIN_ENTITY,
  entityIdColumn: 'tenant_id',
  projectionVersion: 1,
};

export const repairPricePartsTable: ProjectionTableManifest = {
  columns: {
    price_id: 'text',
    tenant_id: 'text',
    item_id: 'text',
    kept_cost: 'integer',
    updated_by: 'text',
    updated_at: 'integer',
  },
  primaryKey: ['price_id'],
  entityType: REPAIR_PRICE_COST_ENTITY,
  entityIdColumn: 'price_id',
  projectionVersion: 1,
};

export const repairStoreRemindersTable: ProjectionTableManifest = {
  columns: {
    store_id: 'text',
    tenant_id: 'text',
    pickup_days_json: 'text',
    review_days: 'integer',
    review_link: 'text',
    updated_by: 'text',
    updated_at: 'integer',
  },
  primaryKey: ['store_id'],
  entityType: REPAIR_STORE_REMINDERS_ENTITY,
  entityIdColumn: 'store_id',
  projectionVersion: 1,
};

// ── payload shapes the appliers read (validated by operations.ts before any fold) ───────────────

interface QuoteLineDraft {
  readonly lineId: string;
  readonly kind: string;
  readonly description: string;
  readonly amount: number;
}

interface RecordedOption {
  readonly item: string;
  readonly label: string | null;
}

/**
 * `repair.ticket_opened` as v3 carries it; v2 has no repair types, and v1 differs besides only in the
 * three fields named below.
 */
export interface TicketOpenedPayload {
  readonly ticketNumber: string;
  readonly customerId: string;
  readonly device: {
    readonly brand: string;
    readonly model: string;
    readonly color: string;
    readonly imei: string | null;
    readonly passcode: string | null;
  };
  readonly complaint: string;
  readonly intakeNotes: string;
  readonly checklist: readonly (RecordedOption & { state: string; note: string })[];
  readonly peripherals: readonly RecordedOption[];
  readonly estimatedReadyAt: number | null;
  readonly quoteLines: readonly QuoteLineDraft[];
  readonly photos: readonly { slot: string; label: string | null; ref: MediaRef }[];
  readonly repairTypes: readonly RecordedRepairType[];
  readonly claimOf: string | null;
  readonly ownershipVideo: VideoRef | null;
}

/** v1: checks without labels, accessories as plain keys, exactly the six default photo angles. */
interface TicketOpenedV1Payload extends Omit<
  TicketOpenedPayload,
  'checklist' | 'peripherals' | 'photos' | 'repairTypes' | 'claimOf' | 'ownershipVideo'
> {
  readonly checklist: readonly { item: string; state: string; note: string }[];
  readonly peripherals: readonly string[];
  readonly photos: Readonly<Record<(typeof INTAKE_PHOTO_SLOTS)[number], MediaRef>>;
}

interface QuoteChangedPayload extends QuoteLineDraft {
  readonly reason: string;
  readonly customerAgreed: boolean;
  readonly fromProposal: boolean;
  /** v2 only; a v1 change counted at once. */
  readonly waitsForCustomer?: boolean;
}

// ── helpers ──────────────────────────────────────────────────────────────────────────────────

function storeIdOf(op: ProjectionOperation): string {
  if (op.storeId === null) {
    throw new Error(`repair applier: ${op.type} on ${op.entityId} has a null storeId`);
  }
  return op.storeId;
}

function payloadOf<T>(op: ProjectionOperation): T {
  return op.payload as unknown as T;
}

async function recordEvent(db: Db, op: ProjectionOperation, detail: object): Promise<void> {
  await db
    .insertInto('repairTicketEvents')
    .values({
      id: op.id,
      tenantId: op.tenantId,
      storeId: storeIdOf(op),
      ticketId: op.entityId,
      kind: op.type,
      actorId: op.userId,
      at: op.timestamp,
      detailJson: canonicalJson(detail),
    })
    .execute();
}

/** What one op writes on its ticket row. */
type TicketChange = Partial<{
  /** Written only while nobody holds the servisan (a plain claim), else nothing changes. */
  unclaimedOnly: true;
  /** Written only on a cancelled servisan (a fee change waits for its cancel in the fold). */
  cancelledOnly: true;
  /** Takes a cancel back (Buka lagi): written over the cancel. */
  uncancels: true;
  outcome: RepairOutcome | RawBuilder<string>;
  outcomeNote: string | null;
  location: DeviceLocation;
  technicianId: string | null;
  returnedAt: number | RawBuilder<number>;
  cancelFee: number | null;
  cancelStandardFee: number | null;
  unrepairableReason: UnrepairableReason | null;
  cancelledBy: string | null;
  cancelledAt: number | null;
  downPayment: number | null;
  downPaymentBy: string;
  downPaymentAt: number;
  readyAt: number | null;
  estimatedReadyAt: number | null;
  repairTypesJson: string;
}>;

/** An op's history entry: all a ticket change needs, so it can be replayed later. */
interface TicketEvent {
  readonly actorId: string;
  readonly at: number;
  readonly detail: Readonly<Record<string, unknown>>;
}

/**
 * A phone handed back was repaired or cancelled when the server let it go, and nothing changes that
 * afterwards (every work step and cancel needs it in the store), whatever order the ops fold in.
 */
const HANDED_BACK_OUTCOME = sql<string>`CASE WHEN outcome = 'cancelled' THEN 'cancelled' ELSE 'repaired' END`;

/** A cancel taken back leaves no cancel, and no fee, behind. */
const UNCANCEL = {
  uncancels: true,
  cancelFee: null,
  cancelStandardFee: null,
  unrepairableReason: null,
  cancelledBy: null,
  cancelledAt: null,
} as const satisfies TicketChange;

/**
 * A down payment received or corrected: either way the ticket now records this amount (0 removes
 * it). Two devices writing one concurrently both stand in the history; the later canonical op wins
 * here, and the shared conflict key puts the clash in front of an owner.
 */
function downPaymentChange({ detail, actorId, at }: TicketEvent): TicketChange {
  const amount = detail['amount'] as number;
  return { downPayment: amount === 0 ? null : amount, downPaymentBy: actorId, downPaymentAt: at };
}

/**
 * What each op that changes the ticket row writes there, from its history entry alone, so a ticket
 * can replay an op that folded before it was opened (signed on a phone whose clock ran behind).
 */
const TICKET_CHANGES: Readonly<Record<string, (event: TicketEvent) => TicketChange>> = {
  // A plain claim (v2, from nobody) never takes a servisan someone holds. Whatever took it first in
  // this fold was judged before the claim (which the server then refuses) or took it from the
  // claimer afterwards, so either way the claim leaves it be. A take-over, an assignment and a v1
  // claim take it from whoever holds it.
  [REPAIR_OP.ticketClaimed]: ({ actorId, detail }) =>
    detail['from'] === null
      ? { technicianId: actorId, unclaimedOnly: true }
      : { technicianId: actorId },
  [REPAIR_OP.technicianAssigned]: ({ detail }) => ({
    technicianId: detail['technicianId'] as string,
  }),
  [REPAIR_OP.ticketRepairTypesChanged]: ({ detail }) => ({
    repairTypesJson: canonicalJson(detail['repairTypes']),
  }),
  [REPAIR_OP.readyByChanged]: ({ detail }) => ({
    estimatedReadyAt: detail['estimatedReadyAt'] as number | null,
  }),
  // Starting again on a repaired phone (a reopen) means it is no longer waiting to be collected.
  [REPAIR_OP.workStarted]: () => ({ outcome: 'in_repair', outcomeNote: null, readyAt: null }),
  // Repaired elsewhere is work too, and it stays so once the phone is back. Where the phone is
  // follows from every trip out and back together (`settleOutside`).
  [REPAIR_OP.deviceSentOut]: () => ({ outcome: 'in_repair', outcomeNote: null, readyAt: null }),
  [REPAIR_OP.workPaused]: ({ detail }) => ({
    outcome: 'waiting_for_parts',
    outcomeNote: detail['note'] as string,
  }),
  [REPAIR_OP.markedRepaired]: ({ detail, at }) => ({
    outcome: 'repaired',
    outcomeNote: detail['note'] as string,
    readyAt: at,
  }),
  // v1 cancels predate fees (nothing was charged), so they record no fee.
  [REPAIR_OP.ticketCancelled]: ({ detail, actorId, at }) => ({
    outcome: 'cancelled',
    outcomeNote: detail['reason'] as string,
    cancelFee: (detail['fee'] as number | undefined) ?? null,
    cancelStandardFee: (detail['standardFee'] as number | undefined) ?? null,
    unrepairableReason: null,
    cancelledBy: actorId,
    cancelledAt: at,
    readyAt: at,
  }),
  // It charges exactly the store's own fee for it, so both fees are the same.
  [REPAIR_OP.unrepairableMarked]: ({ detail, actorId, at }) => ({
    outcome: 'cancelled',
    outcomeNote: detail['note'] as string,
    cancelFee: detail['fee'] as number,
    cancelStandardFee: detail['fee'] as number,
    unrepairableReason: detail['unrepairable'] as UnrepairableReason,
    cancelledBy: actorId,
    cancelledAt: at,
    readyAt: at,
  }),
  [REPAIR_OP.cancelFeeChanged]: ({ detail }) => ({
    cancelFee: detail['fee'] as number,
    cancelledOnly: true,
  }),
  // Where the phone is, and who handed it over, follow from every handover and undo together
  // (`settleHandover`). The warranty and the undo window count from the earliest handover.
  [REPAIR_OP.deviceReturned]: ({ at }) => ({
    outcome: HANDED_BACK_OUTCOME,
    returnedAt: sql<number>`CASE WHEN returned_at IS NULL OR returned_at > ${at} THEN ${at} ELSE returned_at END`,
  }),
  [REPAIR_OP.downPaymentReceived]: downPaymentChange,
  [REPAIR_OP.downPaymentCorrected]: downPaymentChange,
  // An undo writes back what the servisan was before the slip, as its applier worked it out.
  [REPAIR_OP.changeReverted]: ({ detail }) => ({
    outcome: detail['outcome'] as RepairOutcome,
    outcomeNote: detail['outcomeNote'] as string | null,
    readyAt: detail['readyAt'] as number | null,
    technicianId: detail['technicianId'] as string | null,
  }),
  // Buka lagi writes back where the servisan stood before its cancel, as its applier worked it out.
  [REPAIR_OP.ticketReopened]: ({ detail }) => ({
    ...UNCANCEL,
    outcome: detail['outcome'] as RepairOutcome,
    outcomeNote: detail['outcomeNote'] as string | null,
    readyAt: detail['readyAt'] as number | null,
  }),
};

/** Where a phone's work steps and reopens still count, whatever order they fold in. */
const WORKED_AT = ['in_store', 'lost'] as const;

/**
 * Write `change` on the ticket. A cancel is final: the server refuses every work step on a cancelled
 * servisan, so one that folds after the cancel (an undo of a start too) was judged before it and must
 * not reopen it. A phone handed back is not put back to work either. One closed as lost (HP hilang)
 * keeps every step judged before that: the server takes none after it, so a step that folds after it
 * was only signed later.
 */
async function writeTicketChange(
  db: Db,
  ticketId: string,
  storeId: string,
  change: TicketChange,
  updatedAt: number,
): Promise<void> {
  const { unclaimedOnly, cancelledOnly, uncancels, ...set } = change;
  let update = db
    .updateTable('repairTickets')
    .set({ ...set, updatedAt })
    .where('id', '=', ticketId)
    .where('storeId', '=', storeId);
  if (unclaimedOnly === true) update = update.where('technicianId', 'is', null);
  if (cancelledOnly === true) update = update.where('outcome', '=', 'cancelled');
  // The server takes a cancel back only on a phone in the store, so one that left since stays as it
  // left (the handover's own fold decides that).
  if (uncancels === true) {
    update = update.where('location', 'in', WORKED_AT);
  } else if (
    change.outcome === 'received' ||
    change.outcome === 'in_repair' ||
    change.outcome === 'waiting_for_parts'
  ) {
    update = update.where('outcome', '!=', 'cancelled').where('location', 'in', WORKED_AT);
  } else if (change.outcome === 'repaired') {
    update = update.where('outcome', '!=', 'cancelled');
  }
  await update.execute();
}

const HANDOVER_KINDS = [REPAIR_OP.deviceReturned, REPAIR_OP.handoverReversed];
/** Every history entry that says where the phone is. */
const LOCATION_KINDS = [...HANDOVER_KINDS, REPAIR_OP.deviceReleased, REPAIR_OP.deviceLost];

/**
 * Where the phone is after its handovers and undos, whatever order they fold in: each undo takes
 * back exactly one handover (the server allows it only on a phone handed over), so the phone is out
 * while there are more handovers than undos. A phone an owner let go of (Lepas HP) is gone for good,
 * whatever folds after: the server allows it only on a phone in the store, and nothing after it.
 * Who handed it over is the latest handover's. Returns whether the phone is out, and the latest
 * handover's id.
 */
async function settleHandover(
  db: Db,
  ticketId: string,
  storeId: string,
  updatedAt: number,
): Promise<{ readonly returned: boolean; readonly latest: string | null }> {
  const events = await db
    .selectFrom('repairTicketEvents')
    .select(['id', 'kind', 'actorId'])
    .where('ticketId', '=', ticketId)
    .where('storeId', '=', storeId)
    .where('kind', 'in', LOCATION_KINDS)
    .orderBy('at')
    .orderBy('id')
    .execute();
  // Let go of (Lepas HP) or lost (HP hilang): the first of them stands, both needing it in store.
  const closed = events.find(
    (event) => event.kind === REPAIR_OP.deviceReleased || event.kind === REPAIR_OP.deviceLost,
  );
  const handovers = events.filter((event) => event.kind === REPAIR_OP.deviceReturned);
  const reversals = events.filter((event) => event.kind === REPAIR_OP.handoverReversed);
  const latest = handovers.at(-1) ?? null;
  const returned = closed === undefined && handovers.length > reversals.length;
  // A phone never handed over keeps where intake and work put it.
  if (events.length === 0) return { returned, latest: null };
  await db
    .updateTable('repairTickets')
    .set({
      location:
        closed?.kind === REPAIR_OP.deviceReleased
          ? 'released'
          : closed !== undefined
            ? 'lost'
            : returned
              ? 'returned'
              : 'in_store',
      returnedBy: returned ? (latest?.actorId ?? null) : null,
      updatedAt,
    })
    .where('id', '=', ticketId)
    .where('storeId', '=', storeId)
    .execute();
  // A phone let go of keeps the status it left with.
  if (!returned && closed?.kind !== REPAIR_OP.deviceReleased) {
    await replayOutcome(db, ticketId, storeId, updatedAt);
  }
  await settleLostBills(db, ticketId, storeId);
  return { returned, latest: latest?.id ?? null };
}

/**
 * The ops that move a servisan's outcome, replayed by `replayOutcome`. A handover is not one: it
 * needs the phone repaired or cancelled already, which the steps before it say.
 */
const OUTCOME_KINDS = [
  REPAIR_OP.workStarted,
  REPAIR_OP.deviceSentOut,
  REPAIR_OP.workPaused,
  REPAIR_OP.markedRepaired,
  REPAIR_OP.ticketCancelled,
  REPAIR_OP.unrepairableMarked,
  REPAIR_OP.cancelFeeChanged,
  REPAIR_OP.changeReverted,
  REPAIR_OP.ticketReopened,
];

/** What `replayOutcome` writes of a change: the outcome and its facts, never who holds it. */
const OUTCOME_FIELDS = [
  'unclaimedOnly',
  'cancelledOnly',
  'uncancels',
  'outcome',
  'outcomeNote',
  'readyAt',
  'cancelFee',
  'cancelStandardFee',
  'unrepairableReason',
  'cancelledBy',
  'cancelledAt',
] as const;

/**
 * A phone taken back into the store works out its outcome again from every step, in fold order.
 * The server judged each step it holds with the phone in the store, so a reopen signed while a
 * mistaken handover stood, but judged after its undo, counts: while the phone was out the fold had
 * skipped it.
 */
async function replayOutcome(
  db: Db,
  ticketId: string,
  storeId: string,
  updatedAt: number,
): Promise<void> {
  const events = await db
    .selectFrom('repairTicketEvents')
    .select(['kind', 'actorId', 'at', 'detailJson'])
    .where('ticketId', '=', ticketId)
    .where('storeId', '=', storeId)
    .where('kind', 'in', OUTCOME_KINDS)
    .orderBy('at')
    .orderBy('id')
    .execute();
  await db
    .updateTable('repairTickets')
    .set({ outcome: 'received', outcomeNote: null, readyAt: null })
    .where('id', '=', ticketId)
    .where('storeId', '=', storeId)
    .execute();
  for (const event of events) {
    const change = TICKET_CHANGES[event.kind]!({
      actorId: event.actorId,
      at: Number(event.at),
      detail: JSON.parse(event.detailJson) as Record<string, unknown>,
    });
    const outcomeOnly: TicketChange = Object.fromEntries(
      OUTCOME_FIELDS.filter((field) => field in change).map((field) => [field, change[field]]),
    );
    await writeTicketChange(db, ticketId, storeId, outcomeOnly, updatedAt);
  }
}

/**
 * Whether the phone is out for repair elsewhere, whatever order its trips fold in: the server takes a
 * trip out only on a phone that is here, and one back only of a trip that happened, so it is out while
 * a trip has not ended (`openTrip`). Who has it is the latest trip's.
 */
async function settleOutside(
  db: Db,
  ticketId: string,
  storeId: string,
  updatedAt: number,
): Promise<void> {
  const events = await db
    .selectFrom('repairTicketEvents')
    .select(['id', 'kind', 'actorId', 'at', 'detailJson'])
    .where('ticketId', '=', ticketId)
    .where('storeId', '=', storeId)
    .where('kind', 'in', [REPAIR_OP.deviceSentOut, REPAIR_OP.deviceCameBack])
    .orderBy('at')
    .orderBy('id')
    .execute();
  const latest = openTrip(
    events.map((event) => ({
      ...event,
      detail: JSON.parse(event.detailJson) as Record<string, unknown>,
    })),
  );
  const detail = latest?.detail as { sentTo: string; sentPhone: string | null } | undefined;
  await db
    .updateTable('repairTickets')
    .set({
      outTo: detail?.sentTo ?? null,
      outPhone: detail?.sentPhone ?? null,
      outAt: latest === undefined ? null : Number(latest.at),
      outBy: latest?.actorId ?? null,
      updatedAt,
    })
    .where('id', '=', ticketId)
    .where('storeId', '=', storeId)
    .execute();
  await settleLostBills(db, ticketId, storeId);
}

/** The handover photo and signature belong to a phone that is out, from its latest handover. */
async function clearHandoverPhotos(db: Db, ticketId: string, storeId: string): Promise<void> {
  await db
    .deleteFrom('repairTicketPhotos')
    .where('ticketId', '=', ticketId)
    .where('storeId', '=', storeId)
    .where('slot', 'in', [...HANDOVER_PHOTO_SLOTS])
    .execute();
}

/** Write the change `op` makes on its ticket, and record its history entry. */
async function changeTicket(db: Db, op: ProjectionOperation, detail: object): Promise<void> {
  const change = TICKET_CHANGES[op.type]!({
    actorId: op.userId,
    at: op.timestamp,
    detail: detail as Record<string, unknown>,
  });
  await writeTicketChange(db, op.entityId, storeIdOf(op), change, op.timestamp);
  await recordEvent(db, op, detail);
}

/**
 * Replay, on a ticket just opened, the changes of ops that folded before it: judged after the intake
 * but signed on a phone whose clock ran behind. Their history entries hold all they changed. Returns
 * whether there were any, since their price changes then count in the total too.
 */
async function replayEarlierChanges(db: Db, op: ProjectionOperation): Promise<boolean> {
  const storeId = storeIdOf(op);
  const earlier = await db
    .selectFrom('repairTicketEvents')
    .select(['id', 'kind', 'actorId', 'at', 'detailJson'])
    .where('ticketId', '=', op.entityId)
    .where('storeId', '=', storeId)
    .where('id', '!=', op.id)
    .orderBy('at')
    .orderBy('id')
    .execute();
  for (const event of earlier) {
    const detail = JSON.parse(event.detailJson) as Record<string, unknown>;
    if (event.kind === REPAIR_OP.ticketDetailsCorrected && detail['pending'] !== undefined) {
      await correctPending(db, op, event.id, detail);
      continue;
    }
    if (event.kind === REPAIR_OP.quoteChanged && detail['fromProposal'] === true) {
      const lineId = detail['lineId'] as string;
      const choiceId = await choiceOf(db, op, lineId);
      if (choiceId !== null) await recordPickedType(db, op, lineId, choiceId);
      continue;
    }
    const change = TICKET_CHANGES[event.kind];
    if (change === undefined) continue;
    await writeTicketChange(
      db,
      op.entityId,
      storeId,
      change({ actorId: event.actorId, at: Number(event.at), detail }),
      op.timestamp,
    );
  }
  await settleHandover(db, op.entityId, storeId, op.timestamp);
  return earlier.length > 0;
}

/** Recompute the total from the lines, so a repeated or concurrent approval never double-counts. */
async function refreshQuoteTotal(db: Db, op: ProjectionOperation): Promise<void> {
  await db
    .updateTable('repairTickets')
    .set({
      quoteTotal: sql<number>`(
        SELECT COALESCE(SUM(amount), 0) FROM repair_quote_lines
        WHERE ticket_id = ${op.entityId} AND status IN ('intake', 'applied')
      )`,
      updatedAt: op.timestamp,
    })
    .where('id', '=', op.entityId)
    .where('storeId', '=', storeIdOf(op))
    .execute();
}

/** One statement for all of an op's photos: every statement costs a few hundred µs on a phone. */
async function insertPhotos(
  db: Db,
  op: ProjectionOperation,
  photos: readonly (readonly [slot: string, ref: AnyMediaRef])[],
  /** Take the place of a photo already in the slot, instead of keeping it. */
  replace = false,
): Promise<void> {
  const storeId = storeIdOf(op);
  await db
    .insertInto('repairTicketPhotos')
    .values(
      photos.map(([slot, ref]) => ({
        ticketId: op.entityId,
        slot,
        tenantId: op.tenantId,
        storeId,
        mediaId: ref.mediaId,
        mediaSha256: ref.sha256,
        mediaMime: ref.mime,
        capturedAt: ref.capturedAt,
        addedBy: op.userId,
        addedAt: op.timestamp,
      })),
    )
    // Work photos are only ever added; a slot already filled keeps its first (canonical) photo.
    .onConflict((oc) =>
      replace
        ? oc.columns(['ticketId', 'slot']).doUpdateSet((eb) => ({
            mediaId: eb.ref('excluded.mediaId'),
            mediaSha256: eb.ref('excluded.mediaSha256'),
            mediaMime: eb.ref('excluded.mediaMime'),
            capturedAt: eb.ref('excluded.capturedAt'),
            addedBy: eb.ref('excluded.addedBy'),
            addedAt: eb.ref('excluded.addedAt'),
          }))
        : oc.columns(['ticketId', 'slot']).doNothing(),
    )
    .execute();
}

// ── customers ─────────────────────────────────────────────────────────────────────────────────

export const customerRegisteredApplier: ProjectionApplier<RepairDatabase> = async (db, op) => {
  const payload = payloadOf<{ name: string; phone: string | null }>(op);
  await db
    .insertInto('repairCustomers')
    .values({
      id: op.entityId,
      tenantId: op.tenantId,
      storeId: storeIdOf(op),
      name: payload.name,
      phone: payload.phone,
      createdBy: op.userId,
      createdAt: op.timestamp,
      updatedBy: op.userId,
      updatedAt: op.timestamp,
      joinedInto: null,
      separatedFrom: null,
      note: null,
    })
    .execute();
};

export const customerJoinedApplier: ProjectionApplier<RepairDatabase> = async (db, op) => {
  await db
    .updateTable('repairCustomers')
    .set({ joinedInto: payloadOf<{ into: string }>(op).into })
    .where('id', '=', op.entityId)
    .where('storeId', '=', storeIdOf(op))
    .execute();
};

export const customerNotedApplier: ProjectionApplier<RepairDatabase> = async (db, op) => {
  const { note } = payloadOf<{ note: string }>(op);
  await db
    .updateTable('repairCustomers')
    // Not `updatedBy`: that says who last changed their name or number.
    .set({ note: note === '' ? null : note })
    .where('id', '=', op.entityId)
    .where('storeId', '=', storeIdOf(op))
    .execute();
};

export const customerSeparatedApplier: ProjectionApplier<RepairDatabase> = async (db, op) => {
  await db
    .updateTable('repairCustomers')
    .set((eb) => ({ separatedFrom: eb.ref('joinedInto'), joinedInto: null }))
    .where('id', '=', op.entityId)
    .where('storeId', '=', storeIdOf(op))
    .execute();
};

export const customerDetailsCorrectedApplier: ProjectionApplier<RepairDatabase> = async (
  db,
  op,
) => {
  const { name, phone } = payloadOf<{ name?: string; phone?: string | null }>(op);
  await db
    .updateTable('repairCustomers')
    .set({
      ...(name === undefined ? {} : { name }),
      ...(phone === undefined ? {} : { phone }),
      updatedBy: op.userId,
      updatedAt: op.timestamp,
    })
    .where('id', '=', op.entityId)
    .where('storeId', '=', storeIdOf(op))
    .execute();
};

// ── tickets ───────────────────────────────────────────────────────────────────────────────────

/**
 * The rows a v1 ticket has always projected to, unchanged, so tickets opened before the lists were
 * editable need no rebuild and every device keeps converging on the same bytes.
 */
function ticketOpenedRows(op: ProjectionOperation): {
  payload: Omit<
    TicketOpenedPayload,
    'checklist' | 'peripherals' | 'photos' | 'repairTypes' | 'claimOf' | 'ownershipVideo'
  >;
  checklist: readonly object[];
  peripherals: readonly unknown[];
  photos: readonly { slot: string; ref: MediaRef }[];
  intakePhotos: readonly { slot: string; label: string | null }[] | null;
  repairTypes: readonly object[];
  claimOf: string | null;
  ownershipVideo: VideoRef | null;
} {
  switch (op.schemaVersion) {
    case 1: {
      const payload = payloadOf<TicketOpenedV1Payload>(op);
      return {
        payload,
        checklist: payload.checklist,
        peripherals: payload.peripherals,
        photos: INTAKE_PHOTO_SLOTS.map((slot) => ({ slot, ref: payload.photos[slot] })),
        intakePhotos: null,
        repairTypes: [],
        claimOf: null,
        ownershipVideo: null,
      };
    }
    case 2:
    case 3:
    case 4:
    // v5 repair types name their part grade; they are kept as recorded either way.
    case 5:
    // v6 lines may name the item they sell, which the rule judged and the ticket does not keep.
    case 6: {
      const payload = payloadOf<TicketOpenedPayload>(op);
      return {
        payload,
        checklist: payload.checklist,
        peripherals: payload.peripherals,
        photos: payload.photos,
        intakePhotos: payload.photos.map(({ slot, label }) => ({ slot, label })),
        // v2 tickets were opened before repair types.
        repairTypes: op.schemaVersion >= 3 ? payload.repairTypes : [],
        claimOf: op.schemaVersion >= 3 ? payload.claimOf : null,
        // Before v4 no repair type asked for a video.
        ownershipVideo: op.schemaVersion >= 4 ? payload.ownershipVideo : null,
      };
    }
    default:
      // Fold every historical version forever; refuse loudly what this build cannot (as notes).
      throw new Error(
        `repair.ticket_opened is at schemaVersion ${op.schemaVersion}, which this applier does not fold`,
      );
  }
}

export const ticketOpenedApplier: ProjectionApplier<RepairDatabase> = async (db, op) => {
  const {
    payload,
    checklist,
    peripherals,
    photos,
    intakePhotos,
    repairTypes,
    claimOf,
    ownershipVideo,
  } = ticketOpenedRows(op);
  const storeId = storeIdOf(op);
  await db
    .insertInto('repairTickets')
    .values({
      id: op.entityId,
      tenantId: op.tenantId,
      storeId,
      ticketNumber: payload.ticketNumber,
      customerId: payload.customerId,
      deviceBrand: payload.device.brand,
      deviceModel: payload.device.model,
      deviceColor: payload.device.color,
      deviceImei: payload.device.imei,
      devicePasscode: payload.device.passcode,
      complaint: payload.complaint,
      intakeNotes: payload.intakeNotes,
      checklistJson: canonicalJson(checklist),
      peripheralsJson: canonicalJson(peripherals),
      estimatedReadyAt: payload.estimatedReadyAt,
      outcome: 'received',
      outcomeNote: null,
      location: 'in_store',
      technicianId: null,
      quoteTotal: payload.quoteLines.reduce((sum, line) => sum + line.amount, 0),
      createdBy: op.userId,
      createdAt: op.timestamp,
      updatedAt: op.timestamp,
      returnedBy: null,
      returnedAt: null,
      intakePhotosJson: intakePhotos === null ? null : canonicalJson(intakePhotos),
      cancelFee: null,
      cancelStandardFee: null,
      unrepairableReason: null,
      cancelledBy: null,
      cancelledAt: null,
      downPayment: null,
      downPaymentBy: null,
      downPaymentAt: null,
      readyAt: null,
      repairTypesJson: canonicalJson(repairTypes),
      claimOfTicketId: claimOf,
    })
    .execute();

  if (payload.quoteLines.length > 0) {
    await db
      .insertInto('repairQuoteLines')
      .values(
        payload.quoteLines.map((line) => ({
          id: line.lineId,
          tenantId: op.tenantId,
          storeId,
          ticketId: op.entityId,
          kind: line.kind,
          description: line.description,
          amount: line.amount,
          status: 'intake',
          reason: null,
          customerAgreed: null,
          createdBy: op.userId,
          createdAt: op.timestamp,
          decidedBy: null,
          decidedAt: null,
          decisionNote: null,
        })),
      )
      .execute();
  }

  await insertPhotos(db, op, [
    ...photos.map(({ slot, ref }) => [slot, ref] as const),
    ...(ownershipVideo === null
      ? []
      : [[ownershipVideoSlot(ownershipVideo.mediaId), ownershipVideo] as const]),
  ]);
  // Ops judged after the intake but signed earlier have folded already; their changes and their
  // price lines (inserted then, with no ticket to total) count now.
  if (await replayEarlierChanges(db, op)) {
    for (const line of payload.quoteLines) await settleCorrections(db, op, line.lineId);
    await refreshQuoteTotal(db, op);
    await settleOutside(db, op.entityId, storeId, op.timestamp);
  }
  await recordEvent(db, op, {});
};

export const ticketClaimedApplier: ProjectionApplier<RepairDatabase> = (db, op) =>
  changeTicket(
    db,
    op,
    op.schemaVersion >= 2
      ? { technicianId: op.userId, from: payloadOf<{ from: string | null }>(op).from }
      : { technicianId: op.userId },
  );

export const ticketRepairTypesChangedApplier: ProjectionApplier<RepairDatabase> = (db, op) => {
  const { repairTypes } = payloadOf<{ repairTypes: readonly object[] }>(op);
  return changeTicket(db, op, { repairTypes });
};

export const technicianAssignedApplier: ProjectionApplier<RepairDatabase> = (db, op) => {
  const { technicianId } = payloadOf<{ technicianId: string }>(op);
  return changeTicket(db, op, { technicianId });
};

/** What a servisan's status and technician were after `events`, folded from its intake. */
export function workStateAfter(
  events: readonly {
    readonly kind: string;
    readonly actorId: string;
    readonly at: number;
    readonly detailJson: string;
  }[],
): {
  outcome: RepairOutcome;
  outcomeNote: string | null;
  readyAt: number | null;
  technicianId: string | null;
} {
  const state = {
    outcome: 'received' as RepairOutcome,
    outcomeNote: null as string | null,
    readyAt: null as number | null,
    technicianId: null as string | null,
  };
  for (const event of events) {
    const change = TICKET_CHANGES[event.kind]?.({
      actorId: event.actorId,
      at: Number(event.at),
      detail: JSON.parse(event.detailJson) as Record<string, unknown>,
    });
    if (change === undefined) continue;
    if (
      change.technicianId !== undefined &&
      !(change.unclaimedOnly === true && state.technicianId !== null)
    ) {
      state.technicianId = change.technicianId;
    }
    if (
      change.outcome !== undefined &&
      (state.outcome !== 'cancelled' || change.uncancels === true)
    ) {
      // A handover leaves a phone repaired (cancels are excluded above).
      state.outcome = typeof change.outcome === 'string' ? change.outcome : 'repaired';
    }
    if (change.outcomeNote !== undefined) state.outcomeNote = change.outcomeNote;
    if (change.readyAt !== undefined) state.readyAt = change.readyAt;
  }
  return state;
}

/**
 * Take back the person's own slip: the servisan's status and technician become what they are without
 * its ops. The server allowed it only while nothing else had changed since, so another change that
 * folds between them was judged after the undo, and stands. The values are kept in the history entry,
 * so a ticket opened later replays them like any other change.
 */
export const changeRevertedApplier: ProjectionApplier<RepairDatabase> = async (db, op) => {
  const { undoes } = payloadOf<{ undoes: string[] }>(op);
  const events = await db
    .selectFrom('repairTicketEvents')
    .select(['id', 'kind', 'actorId', 'at', 'detailJson'])
    .where('ticketId', '=', op.entityId)
    .where('storeId', '=', storeIdOf(op))
    .orderBy('at')
    .orderBy('id')
    .execute();
  const taken = new Set(undoes);
  const kept = events.filter((event) => !taken.has(event.id));
  await changeTicket(db, op, { undoes, ...workStateAfter(kept) });
};

export const workPhotosAddedApplier: ProjectionApplier<RepairDatabase> = async (db, op) => {
  const { stage, photos } = payloadOf<{ stage: WorkPhotoStage; photos: MediaRef[] }>(op);
  if (photos.length > 0) {
    await insertPhotos(
      db,
      op,
      photos.map((photo) => [workPhotoSlot(stage, photo.mediaId), photo] as const),
    );
  }
  await recordEvent(db, op, { stage, count: photos.length });
};

export const workStartedApplier: ProjectionApplier<RepairDatabase> = (db, op) =>
  changeTicket(db, op, {});

/** Waiting for parts; the part it names (v2) stays in its history entry, where the servisan reads it. */
export const workPausedApplier: ProjectionApplier<RepairDatabase> = (db, op) => {
  const { note, part } = payloadOf<{ note: string; part?: { itemId: string; name: string } }>(op);
  return changeTicket(db, op, part === undefined ? { note } : { note, part });
};

export const markedRepairedApplier: ProjectionApplier<RepairDatabase> = (db, op) => {
  const { note, claimReason } = payloadOf<{ note: string; claimReason?: ClaimReason | null }>(op);
  return changeTicket(db, op, claimReason == null ? { note } : { note, claimReason });
};

/** v1 cancels predate fees (nothing was charged), so they record no fee. */
export const ticketCancelledApplier: ProjectionApplier<RepairDatabase> = async (db, op) => {
  const { reason, fee, standardFee } = payloadOf<{
    reason: string;
    fee?: number;
    standardFee?: number;
  }>(op);
  await changeTicket(
    db,
    op,
    fee === undefined ? { reason } : { reason, fee, standardFee: standardFee ?? null },
  );
  // An owner's later fee change signed on a phone whose clock ran behind folded first, and waited.
  await settleCancelFee(db, op.entityId, storeIdOf(op), op.timestamp);
};

/** Tidak bisa diperbaiki: the technician's reason, note and the fee it costs. */
export const unrepairableMarkedApplier: ProjectionApplier<RepairDatabase> = async (db, op) => {
  const { reason, note, fee } = payloadOf<{
    reason: UnrepairableReason;
    note: string;
    fee: number;
  }>(op);
  await changeTicket(db, op, { unrepairable: reason, note, fee });
  await settleCancelFee(db, op.entityId, storeIdOf(op), op.timestamp);
};

/**
 * An owner changed what a cancelled servisan costs (a customer who paid on a phone that had not
 * heard of the cancel, or one let off). The latest change stands, in whatever order they fold.
 */
export const cancelFeeChangedApplier: ProjectionApplier<RepairDatabase> = async (db, op) => {
  const { fee, reason } = payloadOf<{ fee: number; reason: string }>(op);
  await recordEvent(db, op, { fee, reason });
  await settleCancelFee(db, op.entityId, storeIdOf(op), op.timestamp);
};

/** The fee of the latest fee change on a cancelled servisan, when there is one. */
async function settleCancelFee(
  db: Db,
  ticketId: string,
  storeId: string,
  updatedAt: number,
): Promise<void> {
  // A fee change belongs to the cancel it was made on: once Buka lagi takes that one back, a later
  // cancel charges its own fee.
  const latest = await db
    .selectFrom('repairTicketEvents')
    .select(['kind', 'detailJson'])
    .where('ticketId', '=', ticketId)
    .where('storeId', '=', storeId)
    .where('kind', 'in', [REPAIR_OP.cancelFeeChanged, REPAIR_OP.ticketReopened])
    .orderBy('at', 'desc')
    .orderBy('id', 'desc')
    .executeTakeFirst();
  if (latest === undefined || latest.kind === REPAIR_OP.ticketReopened) return;
  const { fee } = JSON.parse(latest.detailJson) as { fee: number };
  await writeTicketChange(
    db,
    ticketId,
    storeId,
    { cancelFee: fee, cancelledOnly: true },
    updatedAt,
  );
}

/** How a waiting price change was decided, and by whom. */
interface LineDecision {
  readonly by: string;
  readonly at: number;
  readonly note: string;
}

/**
 * The customer agreed to a waiting price change. Approval wins over a concurrent decline: money the
 * cashier agreed with the customer is not silently dropped because another device declined the same
 * proposal offline. `kind` is left as proposed when not given (the rule holds it equal).
 */
async function approveLine(
  db: Db,
  op: ProjectionOperation,
  lineId: string,
  terms: {
    readonly kind?: string;
    readonly description: string;
    readonly amount: number;
    readonly customerAgreed: boolean;
  },
  decision: LineDecision,
): Promise<void> {
  const choiceId = await choiceOf(db, op, lineId);
  // Only one of the prices offered to pick from is ever agreed to.
  if (choiceId !== null && (await choiceMade(db, op, choiceId, lineId))) return;
  await db
    .updateTable('repairQuoteLines')
    .set({
      ...(terms.kind === undefined ? {} : { kind: terms.kind }),
      description: terms.description,
      amount: terms.amount,
      typedAmount: null,
      loweredBy: null,
      status: 'applied',
      customerAgreed: terms.customerAgreed ? 1 : 0,
      decidedBy: decision.by,
      decidedAt: decision.at,
      decisionNote: decision.note,
    })
    .where('id', '=', lineId)
    .where('ticketId', '=', op.entityId)
    .where('storeId', '=', storeIdOf(op))
    .where('status', 'in', ['proposed', 'declined'])
    .execute();
  await settleCorrections(db, op, lineId);
  if (choiceId === null) return;
  await declineLine(db, op, lineId, { ...decision, note: '' });
  await recordPickedType(db, op, lineId, choiceId);
}

/** The offer a price line is one of, or null for a line that is no choice (or not here yet). */
async function choiceOf(db: Db, op: ProjectionOperation, lineId: string): Promise<string | null> {
  const line = await db
    .selectFrom('repairQuoteLines')
    .select('choiceId')
    .where('id', '=', lineId)
    .where('ticketId', '=', op.entityId)
    .where('storeId', '=', storeIdOf(op))
    .executeTakeFirst();
  return line?.choiceId ?? null;
}

/** Whether another price of the same offer was already agreed to. */
async function choiceMade(
  db: Db,
  op: ProjectionOperation,
  choiceId: string,
  lineId: string,
): Promise<boolean> {
  const other = await db
    .selectFrom('repairQuoteLines')
    .select('id')
    .where('choiceId', '=', choiceId)
    .where('ticketId', '=', op.entityId)
    .where('storeId', '=', storeIdOf(op))
    .where('status', '=', 'applied')
    .where('id', '!=', lineId)
    .executeTakeFirst();
  return other !== undefined;
}

/**
 * The servisan is repaired at the grade whose price the customer picked: that repair type takes the
 * place of the same one on it, so its warranty, its slip and the list's floor follow the pick.
 */
async function recordPickedType(
  db: Db,
  op: ProjectionOperation,
  lineId: string,
  choiceId: string,
): Promise<void> {
  const offer = await db
    .selectFrom('repairTicketEvents')
    .select('detailJson')
    .where('id', '=', choiceId)
    .where('ticketId', '=', op.entityId)
    .where('storeId', '=', storeIdOf(op))
    .executeTakeFirst();
  const ticket = await db
    .selectFrom('repairTickets')
    .select('repairTypesJson')
    .where('id', '=', op.entityId)
    .where('storeId', '=', storeIdOf(op))
    .executeTakeFirst();
  if (offer === undefined || ticket === undefined) return;
  const { choices } = JSON.parse(offer.detailJson) as { choices: readonly PriceChoice[] };
  const picked = choices.find((choice) => choice.lineId === lineId)?.repairType ?? null;
  if (picked === null) return;
  const types = JSON.parse(ticket.repairTypesJson) as RecordedRepairType[];
  await writeTicketChange(
    db,
    op.entityId,
    storeIdOf(op),
    { repairTypesJson: canonicalJson(withPickedType(types, picked)) },
    op.timestamp,
  );
}

/**
 * What a price line counts at once every correction to it is counted, from the amount it was agreed
 * at. Each correction names the amount it replaced, and corrections are followed from one to the
 * next that way, so one signed on a phone whose clock ran behind ends where the server judged it.
 * Nothing for a line not here yet, or not agreed: whatever adds or agrees to it settles it again.
 */
async function settleCorrections(db: Db, op: ProjectionOperation, lineId: string): Promise<void> {
  const events = await db
    .selectFrom('repairTicketEvents')
    .select('detailJson')
    .where('ticketId', '=', op.entityId)
    .where('storeId', '=', storeIdOf(op))
    .where('kind', '=', REPAIR_OP.quoteCorrected)
    .orderBy('at')
    .orderBy('id')
    .execute();
  const left = events
    .map((event) => JSON.parse(event.detailJson) as { lineId: string; was: number; amount: number })
    .filter((correction) => correction.lineId === lineId);
  if (left.length === 0) return;
  const line = await db
    .selectFrom('repairQuoteLines')
    .select(['amount', 'typedAmount'])
    .where('id', '=', lineId)
    .where('ticketId', '=', op.entityId)
    .where('storeId', '=', storeIdOf(op))
    .where('status', 'in', ['intake', 'applied'])
    .executeTakeFirst();
  if (line === undefined) return;
  const typedAmount = Number(line.typedAmount ?? line.amount);
  const loweredBy = left.reduce((sum, one) => sum + Math.max(0, one.was - one.amount), 0);
  let amount = typedAmount;
  for (;;) {
    const next = left.findIndex((one) => one.was === amount);
    if (next === -1) break;
    amount = left[next]!.amount;
    left.splice(next, 1);
  }
  await db
    .updateTable('repairQuoteLines')
    .set({ amount, typedAmount, loweredBy })
    .where('id', '=', lineId)
    .where('ticketId', '=', op.entityId)
    .where('storeId', '=', storeIdOf(op))
    .execute();
}

async function declineLine(
  db: Db,
  op: ProjectionOperation,
  lineId: string,
  decision: LineDecision,
): Promise<void> {
  const choiceId = await choiceOf(db, op, lineId);
  await db
    .updateTable('repairQuoteLines')
    .set({
      status: 'declined',
      decidedBy: decision.by,
      decidedAt: decision.at,
      decisionNote: decision.note,
    })
    // A no to one of the prices offered to pick from is a no to them all.
    .where((eb) => (choiceId === null ? eb('id', '=', lineId) : eb('choiceId', '=', choiceId)))
    .where('ticketId', '=', op.entityId)
    .where('storeId', '=', storeIdOf(op))
    .where('status', '=', 'proposed')
    .execute();
}

/**
 * Settle a price change just recorded as waiting with any decision on it that folded first: judged
 * after the change but signed on a phone whose clock ran behind. Returns whether one did.
 */
async function settleEarlierDecisions(
  db: Db,
  op: ProjectionOperation,
  lineId: string,
): Promise<boolean> {
  const decisions = await db
    .selectFrom('repairTicketEvents')
    .select(['kind', 'actorId', 'at', 'detailJson'])
    .where('ticketId', '=', op.entityId)
    .where('storeId', '=', storeIdOf(op))
    .where('kind', 'in', [REPAIR_OP.quoteChanged, REPAIR_OP.quoteProposalDeclined])
    .where('id', '!=', op.id)
    .orderBy('at')
    .orderBy('id')
    .execute();
  let settled = false;
  for (const event of decisions) {
    const detail = JSON.parse(event.detailJson) as Record<string, unknown>;
    if (detail['lineId'] !== lineId) continue;
    const decision = { by: event.actorId, at: Number(event.at) };
    if (event.kind === REPAIR_OP.quoteProposalDeclined) {
      await declineLine(db, op, lineId, { ...decision, note: detail['note'] as string });
    } else if (detail['fromProposal'] === true) {
      const terms = {
        description: detail['description'] as string,
        amount: detail['amount'] as number,
        customerAgreed: detail['customerAgreed'] as boolean,
      };
      await approveLine(db, op, lineId, terms, { ...decision, note: detail['reason'] as string });
    } else {
      continue;
    }
    settled = true;
  }
  return settled;
}

export const quoteChangeProposedApplier: ProjectionApplier<RepairDatabase> = async (db, op) => {
  const payload = payloadOf<QuoteLineDraft & { reason: string }>(op);
  await db
    .insertInto('repairQuoteLines')
    .values({
      id: payload.lineId,
      tenantId: op.tenantId,
      storeId: storeIdOf(op),
      ticketId: op.entityId,
      kind: payload.kind,
      description: payload.description,
      amount: payload.amount,
      status: 'proposed',
      reason: payload.reason,
      customerAgreed: null,
      createdBy: op.userId,
      createdAt: op.timestamp,
      decidedBy: null,
      decidedAt: null,
      decisionNote: null,
    })
    .execute();
  if (await settleEarlierDecisions(db, op, payload.lineId)) await refreshQuoteTotal(db, op);
  await recordEvent(db, op, {
    lineId: payload.lineId,
    description: payload.description,
    amount: payload.amount,
    reason: payload.reason,
  });
};

/** Each price waits on its own line, marked with the offer it is one of (this op's id). */
export const priceChoicesOfferedApplier: ProjectionApplier<RepairDatabase> = async (db, op) => {
  const { choices } = payloadOf<{ choices: readonly PriceChoice[] }>(op);
  await db
    .insertInto('repairQuoteLines')
    .values(
      choices.map((choice) => ({
        id: choice.lineId,
        tenantId: op.tenantId,
        storeId: storeIdOf(op),
        ticketId: op.entityId,
        kind: 'part',
        description: choice.description,
        amount: choice.amount,
        status: 'proposed',
        reason: null,
        customerAgreed: null,
        createdBy: op.userId,
        createdAt: op.timestamp,
        decidedBy: null,
        decidedAt: null,
        decisionNote: null,
        choiceId: op.id,
      })),
    )
    .execute();
  // The pick reads what was offered from this entry, so it is there before one is settled.
  await recordEvent(db, op, { choices });
  let settled = false;
  for (const { lineId } of choices) {
    if (await settleEarlierDecisions(db, op, lineId)) settled = true;
  }
  if (settled) await refreshQuoteTotal(db, op);
};

export const quoteChangedApplier: ProjectionApplier<RepairDatabase> = async (db, op) => {
  const payload = payloadOf<QuoteChangedPayload>(op);
  if (payload.fromProposal) {
    await approveLine(db, op, payload.lineId, payload, {
      by: op.userId,
      at: op.timestamp,
      note: payload.reason,
    });
  } else {
    // A change still waiting on the customer is decided later, exactly like a proposal.
    const waits = payload.waitsForCustomer === true;
    await db
      .insertInto('repairQuoteLines')
      .values({
        id: payload.lineId,
        tenantId: op.tenantId,
        storeId: storeIdOf(op),
        ticketId: op.entityId,
        kind: payload.kind,
        description: payload.description,
        amount: payload.amount,
        status: waits ? 'proposed' : 'applied',
        reason: payload.reason,
        customerAgreed: waits ? null : payload.customerAgreed ? 1 : 0,
        createdBy: op.userId,
        createdAt: op.timestamp,
        decidedBy: waits ? null : op.userId,
        decidedAt: waits ? null : op.timestamp,
        decisionNote: null,
      })
      .execute();
    if (waits) await settleEarlierDecisions(db, op, payload.lineId);
    else await settleCorrections(db, op, payload.lineId);
  }
  await refreshQuoteTotal(db, op);
  await recordEvent(db, op, {
    lineId: payload.lineId,
    description: payload.description,
    amount: payload.amount,
    reason: payload.reason,
    customerAgreed: payload.customerAgreed,
    fromProposal: payload.fromProposal,
    ...(payload.waitsForCustomer === undefined
      ? {}
      : { waitsForCustomer: payload.waitsForCustomer }),
    ...answeredOnPage(op),
  });
};

export const quoteCorrectedApplier: ProjectionApplier<RepairDatabase> = async (db, op) => {
  const payload = payloadOf<{ lineId: string }>(op);
  await recordEvent(db, op, payload);
  await settleCorrections(db, op, payload.lineId);
  await refreshQuoteTotal(db, op);
};

export const quoteProposalDeclinedApplier: ProjectionApplier<RepairDatabase> = async (db, op) => {
  const { lineId, note } = payloadOf<{ lineId: string; note: string }>(op);
  await declineLine(db, op, lineId, { by: op.userId, at: op.timestamp, note });
  await recordEvent(db, op, { lineId, note, ...answeredOnPage(op) });
};

/**
 * A price decision the server signed is the customer's own answer on their status page: the server
 * writes no other (customer-status.ts `customerPriceAnswer`). The history names the customer for it.
 */
function answeredOnPage(op: ProjectionOperation): { byCustomer?: true } {
  return op.source === 'system' ? { byCustomer: true } : {};
}

/**
 * The handover, with the checklist the counter went through (v3) kept in its history entry, where
 * the servisan shows it; the note says why anything was not ticked.
 */
export const deviceReturnedApplier: ProjectionApplier<RepairDatabase> = async (db, op) => {
  const payload = payloadOf<{
    handoverPhoto: MediaRef;
    signature: MediaRef;
    signaturePaper?: MediaRef | null;
    note: string;
    checklist?: readonly object[];
    collectedBy?: string | null;
  }>(op);
  const { collectedBy = null, signaturePaper = null } = payload;
  await changeTicket(db, op, {
    note: payload.note,
    ...(payload.checklist === undefined ? {} : { checklist: payload.checklist }),
    ...(collectedBy === null ? {} : { collectedBy }),
  });
  const storeId = storeIdOf(op);
  const { returned, latest } = await settleHandover(db, op.entityId, storeId, op.timestamp);
  // The photo and signature are the latest handover's; one taken back has none.
  if (!returned || latest === op.id) await clearHandoverPhotos(db, op.entityId, storeId);
  if (returned && latest === op.id) {
    await insertPhotos(
      db,
      op,
      [
        ['handover', payload.handoverPhoto],
        ['signature', payload.signature],
        ...(signaturePaper === null ? [] : ([['signaturePaper', signaturePaper]] as const)),
      ],
      true,
    );
  }
};

/**
 * A handover taken back by an owner: the phone never left. It is in the store again, the handover
 * photo and signature are no longer this servisan's (the next handover takes its own), and the
 * warranty has not started. What was paid stays paid; the history keeps both entries. An undo
 * signed on a phone whose clock ran behind folds before its handover and still takes it back
 * (`settleHandover`).
 */
export const handoverReversedApplier: ProjectionApplier<RepairDatabase> = async (db, op) => {
  const { reason } = payloadOf<{ reason: string }>(op);
  // `returnedAt` stays: the warranty counts from the first handover, and so does the undo window.
  await recordEvent(db, op, { reason });
  const storeId = storeIdOf(op);
  const { returned } = await settleHandover(db, op.entityId, storeId, op.timestamp);
  if (!returned) await clearHandoverPhotos(db, op.entityId, storeId);
};

/**
 * Lepas HP: an owner let go of a phone nobody collected. It leaves the store's servisan for good
 * (`settleHandover`); its history keeps why, and the photo stays on the servisan.
 */
export const deviceReleasedApplier: ProjectionApplier<RepairDatabase> = async (db, op) => {
  const {
    reason,
    photo,
    signature = null,
    signaturePaper = null,
  } = payloadOf<{
    reason: string;
    photo: MediaRef;
    signature?: MediaRef | null;
    signaturePaper?: MediaRef | null;
  }>(op);
  await recordEvent(db, op, { reason, ...(signature === null ? {} : { givenUp: true }) });
  await settleHandover(db, op.entityId, storeIdOf(op), op.timestamp);
  await insertPhotos(
    db,
    op,
    [
      [RELEASE_PHOTO_SLOT, photo],
      ...(signature === null ? [] : ([[RELEASE_SIGNATURE_SLOT, signature]] as const)),
      ...(signaturePaper === null
        ? []
        : ([[RELEASE_SIGNATURE_PAPER_SLOT, signaturePaper]] as const)),
    ],
    true,
  );
};

/** Servis di luar: who has the phone, with a photo of it as it left. The work has started. */
export const deviceSentOutApplier: ProjectionApplier<RepairDatabase> = async (db, op) => {
  const { to, phone, note, photo } = payloadOf<{
    to: string;
    phone: string | null;
    note: string;
    photo: MediaRef;
  }>(op);
  await changeTicket(db, op, { sentTo: to, sentPhone: phone, note });
  await settleOutside(db, op.entityId, storeIdOf(op), op.timestamp);
  await insertPhotos(db, op, [[sentOutPhotoSlot(photo.mediaId), photo]]);
};

export const deviceCameBackApplier: ProjectionApplier<RepairDatabase> = async (db, op) => {
  const { note, from, price, storeJobId, trip } = payloadOf<{
    note: string;
    from?: string;
    price?: number | null;
    storeJobId?: string | null;
    trip?: string;
  }>(op);
  await recordEvent(db, op, {
    note,
    ...(from === undefined ? {} : { from }),
    ...(typeof price === 'number' ? { amount: price } : {}),
    ...(trip === undefined ? {} : { trip }),
  });
  await settleOutside(db, op.entityId, storeIdOf(op), op.timestamp);
  // v1 named nobody and no price: there is nothing to pay on it.
  if (from === undefined) return;
  // Two devices recorded this return: the first of them keeps the repair's row, whatever order they
  // fold in, and a price or a cost that names the other is about the same repair.
  const said = await returnsLike(db, op.entityId, storeIdOf(op), op.id);
  const first = said[0]!;
  await db
    .deleteFrom('repairOutsideJobs')
    .where(
      'id',
      'in',
      said.map((back) => back.id),
    )
    .execute();
  await db
    .insertInto('repairOutsideJobs')
    .values({
      id: first.id,
      tenantId: op.tenantId,
      storeId: storeIdOf(op),
      ticketId: op.entityId,
      technician: first.from,
      backBy: first.actorId,
      backAt: first.at,
      price: null,
      storeJobId: storeJobId ?? null,
    })
    .execute();
  await settleOutsidePrice(db, op.id);
};

/** What an outside technician asks for one repair, said later or put right. */
export const outsidePricedApplier: ProjectionApplier<RepairDatabase> = async (db, op) => {
  const { jobId, price } = payloadOf<{ jobId: string; price: number }>(op);
  await recordEvent(db, op, { jobId, amount: price });
  await settleOutsidePrice(db, jobId);
};

/**
 * HP hilang: an owner closed a servisan whose phone is gone. It leaves the store's servisan for good
 * (`settleHandover`); its history keeps why, and how the customer was settled.
 */
export const deviceLostApplier: ProjectionApplier<RepairDatabase> = async (db, op) => {
  const { reason, settlement } = payloadOf<{ reason: string; settlement?: string }>(op);
  await recordEvent(db, op, settlement === undefined ? { reason } : { reason, settlement });
  await settleHandover(db, op.entityId, storeIdOf(op), op.timestamp);
};

/**
 * Buka lagi: the servisan returns to where it stood before its latest cancel (received, in repair,
 * waiting for parts or repaired), without the cancel or its fee. The values are kept in the history
 * entry, so a ticket opened later replays them like any other change.
 */
export const ticketReopenedApplier: ProjectionApplier<RepairDatabase> = async (db, op) => {
  const events = await db
    .selectFrom('repairTicketEvents')
    .select(['id', 'kind', 'actorId', 'at', 'detailJson'])
    .where('ticketId', '=', op.entityId)
    .where('storeId', '=', storeIdOf(op))
    .orderBy('at')
    .orderBy('id')
    .execute();
  const upTo = events.filter((event) => Number(event.at) <= op.timestamp);
  const { outcome, outcomeNote, readyAt } = stateBeforeLatestCancel(upTo);
  // Why, shown in the history as a cancel's reason is (v1 said none).
  const { reason } = payloadOf<{ reason?: string }>(op);
  await changeTicket(db, op, {
    outcome,
    outcomeNote,
    readyAt,
    ...(reason === undefined ? {} : { reason }),
  });
};

/**
 * Where a servisan stood just before its latest cancel, folded from its history in order (all of
 * it when it was never cancelled): where Buka lagi returns it, and what its cancel dropped from.
 */
export function stateBeforeLatestCancel(
  events: Parameters<typeof workStateAfter>[0],
): ReturnType<typeof workStateAfter> {
  const cancels = events.filter((event) => CANCEL_KINDS.includes(event.kind));
  const cancel = cancels.length === 0 ? -1 : events.indexOf(cancels.at(-1)!);
  return workStateAfter(cancel === -1 ? events : events.slice(0, cancel));
}

/** One corrected fact, as the history shows it: what intake wrote and what it is now. */
export interface DetailChange {
  readonly field: string;
  /** Absent for the screen lock, whose code the history never shows. */
  readonly from?: string | null;
  readonly to?: string | null;
  /** The accessories a change of the list took off it, as intake recorded them. */
  readonly removed?: readonly { readonly item: string; readonly label: string | null }[];
}

/** The accessories a correction's history entry says it took off the servisan; none for others. */
export function removedAccessories(
  detail: unknown,
): readonly { readonly item: string; readonly label: string | null }[] {
  const changes = (detail as { changes?: unknown } | null)?.changes;
  if (!Array.isArray(changes)) return [];
  return (changes as readonly DetailChange[]).flatMap((change) =>
    change.field === 'peripherals' ? (change.removed ?? []) : [],
  );
}

/** What a correction of intake's record sets, as its op carries it. */
interface DetailsCorrection {
  readonly customer?: { name?: string; phone?: string | null };
  /** What each part read before: of a rename in place since v2, of a move since v3. */
  readonly customerWas?: { name?: string; phone?: string | null };
  /** Since v3, whose name and number they were. */
  readonly customerOf?: string;
  readonly customerId?: string;
  readonly device?: { brand: string; model: string; color: string; imei: string | null };
  readonly passcode?: string | null;
  readonly complaint?: string;
  readonly peripherals?: readonly { item: string; label: string | null }[];
}

/**
 * Apply a correction to the ticket and say what changed, read from the ticket as it stood, so the
 * history cannot claim a "before" that was never there. Null when the ticket is not here yet.
 */
async function correctDetails(
  db: Db,
  ticketId: string,
  storeId: string,
  at: number,
  correction: DetailsCorrection,
): Promise<DetailChange[] | null> {
  const ticket = await db
    .selectFrom('repairTickets')
    .selectAll()
    .where('id', '=', ticketId)
    .where('storeId', '=', storeId)
    .executeTakeFirst();
  if (ticket === undefined) return null;
  const changes: DetailChange[] = [];
  const note = (field: string, from: string | null, to: string | null): void => {
    if (from !== to) changes.push({ field, from, to });
  };
  // Another device moved the servisan meanwhile: to the same customer, or away from the one whose
  // details this puts right. That says nothing of this servisan's customer then.
  const { customerOf, customerId } = correction;
  const elsewhere =
    customerOf !== undefined &&
    (customerId === undefined
      ? customerOf !== ticket.customerId
      : customerId === ticket.customerId);
  if (correction.customer !== undefined && !elsewhere) {
    const { name, phone } = correction.customer;
    const row = await db
      .selectFrom('repairCustomers')
      .select(['name', 'phone'])
      .where('id', '=', ticket.customerId)
      .where('storeId', '=', storeId)
      .executeTakeFirst();
    // The customer's row may hold a later correction already, or have none yet, so a newer change
    // says what it was itself.
    const was = { name: row?.name ?? null, phone: row?.phone ?? null, ...correction.customerWas };
    if (name !== undefined) note('customerName', was.name, name);
    if (phone !== undefined) note('customerPhone', was.phone, phone);
    // Moved between two records that read the same: still said, for it is another customer.
    if (customerId !== undefined && customerId !== ticket.customerId && changes.length === 0) {
      changes.push({ field: 'customerName', from: was.name, to: name ?? null });
    }
  }
  if (correction.device !== undefined) {
    note('brand', ticket.deviceBrand, correction.device.brand);
    note('model', ticket.deviceModel, correction.device.model);
    note('color', ticket.deviceColor, correction.device.color);
    note('imei', ticket.deviceImei, correction.device.imei);
  }
  if (correction.passcode !== undefined && correction.passcode !== ticket.devicePasscode) {
    changes.push({ field: 'passcode' });
  }
  if (correction.complaint !== undefined) note('complaint', ticket.complaint, correction.complaint);
  const peripherals =
    correction.peripherals === undefined ? undefined : canonicalJson(correction.peripherals);
  if (peripherals !== undefined && peripherals !== ticket.peripheralsJson) {
    const kept = new Set((correction.peripherals ?? []).map((option) => option.item));
    const removed = (JSON.parse(ticket.peripheralsJson) as unknown[])
      .map(recordedOption)
      .filter((option) => !kept.has(option.item));
    changes.push(
      removed.length === 0 ? { field: 'peripherals' } : { field: 'peripherals', removed },
    );
  }
  // Without a move, the customer's own entry of the same step renames them
  // (`customerDetailsCorrected`), at every version.
  await db
    .updateTable('repairTickets')
    .set({
      ...(correction.customerId === undefined ? {} : { customerId: correction.customerId }),
      ...(correction.device === undefined
        ? {}
        : {
            deviceBrand: correction.device.brand,
            deviceModel: correction.device.model,
            deviceColor: correction.device.color,
            deviceImei: correction.device.imei,
          }),
      ...(correction.passcode === undefined ? {} : { devicePasscode: correction.passcode }),
      ...(correction.complaint === undefined ? {} : { complaint: correction.complaint }),
      ...(peripherals === undefined ? {} : { peripheralsJson: peripherals }),
      updatedAt: at,
    })
    .where('id', '=', ticketId)
    .where('storeId', '=', storeId)
    .execute();
  return changes;
}

/**
 * Intake's record corrected. Signed on a phone whose clock ran behind, it can fold before its
 * ticket was opened: it then waits in its history entry (`pending`) until the ticket arrives, which
 * applies it and writes what changed in its place, so the screen lock never stays there.
 */
export const ticketDetailsCorrectedApplier: ProjectionApplier<RepairDatabase> = async (db, op) => {
  const { reason, ...correction } = payloadOf<DetailsCorrection & { reason: string }>(op);
  const changes = await correctDetails(db, op.entityId, storeIdOf(op), op.timestamp, correction);
  await recordEvent(
    db,
    op,
    changes === null ? { changes: [], reason, pending: correction } : { changes, reason },
  );
};

/** A correction that folded before its ticket, applied as the ticket is opened. */
async function correctPending(
  db: Db,
  op: ProjectionOperation,
  eventId: string,
  detail: Readonly<Record<string, unknown>>,
): Promise<void> {
  const event = await db
    .selectFrom('repairTicketEvents')
    .select('at')
    .where('id', '=', eventId)
    .executeTakeFirstOrThrow();
  const changes = await correctDetails(
    db,
    op.entityId,
    storeIdOf(op),
    Number(event.at),
    detail['pending'] as DetailsCorrection,
  );
  await db
    .updateTable('repairTicketEvents')
    .set({ detailJson: canonicalJson({ changes: changes ?? [], reason: detail['reason'] }) })
    .where('id', '=', eventId)
    .execute();
}

// ── down payment and printing ─────────────────────────────────────────────────────────────────

/** A down payment received or corrected (see `downPaymentChange`). */
export const downPaymentChangedApplier: ProjectionApplier<RepairDatabase> = (db, op) => {
  const { amount, reason } = payloadOf<{ amount: number; reason?: string }>(op);
  return changeTicket(db, op, reason === undefined ? { amount } : { amount, reason });
};

/** A slip printed or shared: only the ticket's history records it, which is what counts reprints. */
export const slipPrintedApplier: ProjectionApplier<RepairDatabase> = async (db, op) => {
  const { slip } = payloadOf<{ slip: string }>(op);
  await recordEvent(db, op, { slip });
};

/** Parts in another Kualitas were looked at: only the ticket's history records it. */
export const partGradesCheckedApplier: ProjectionApplier<RepairDatabase> = async (db, op) => {
  await recordEvent(db, op, {});
};

/** Why a claim's phone came back, put right: only the ticket's history holds it (claim-reason.ts). */
export const claimReasonChangedApplier: ProjectionApplier<RepairDatabase> = async (db, op) => {
  const { claimReason } = payloadOf<{ claimReason: ClaimReason }>(op);
  await recordEvent(db, op, { claimReason });
};

/**
 * The customer's status link. The rule allows one per servisan; should two ever fold, the first
 * stays, as it is the one printed first.
 */
export const statusLinkMadeApplier: ProjectionApplier<RepairDatabase> = async (db, op) => {
  const { code } = payloadOf<{ code: string }>(op);
  await db
    .updateTable('repairTickets')
    .set({ statusCode: code })
    .where('id', '=', op.entityId)
    .where('storeId', '=', storeIdOf(op))
    .where('statusCode', 'is', null)
    .execute();
};

// ── intake options ─────────────────────────────────────────────────────────────────────────────

/**
 * A franchise list saved (`listAfterSave`). The entity is the tenant itself, so an op naming any other entity is
 * not one a real device writes and is ignored: folding it would leave rows a re-fold of the tenant
 * entity could never clear.
 */
export const intakeOptionsChangedApplier: ProjectionApplier<RepairDatabase> = async (db, op) => {
  if (op.entityId !== op.tenantId) return;
  const { list, ...saved } = payloadOf<{ list: IntakeOptionList } & SavedList>(op);
  const row = await db
    .selectFrom('repairIntakeOptions')
    .select('itemsJson')
    .where('tenantId', '=', op.tenantId)
    .where('list', '=', list)
    .executeTakeFirst();
  const current = row === undefined ? null : (JSON.parse(row.itemsJson) as IntakeOption[]);
  const values = {
    itemsJson: canonicalJson(listAfterSave(list, saved, current)),
    updatedBy: op.userId,
    updatedAt: op.timestamp,
  };
  await db
    .insertInto('repairIntakeOptions')
    .values({ tenantId: op.tenantId, list, ...values })
    .onConflict((oc) => oc.columns(['tenantId', 'list']).doUpdateSet(values))
    .execute();
};

/** A store's hidden items for one list saved (`hiddenAfterSave`). The entity is the op's own store. */
export const storeIntakeOptionsChangedApplier: ProjectionApplier<RepairDatabase> = async (
  db,
  op,
) => {
  const storeId = storeIdOf(op);
  if (op.entityId !== storeId) return;
  const { list, ...saved } = payloadOf<{
    list: string;
    hidden: readonly string[];
    before?: readonly string[];
  }>(op);
  const row = await db
    .selectFrom('repairStoreIntakeOptions')
    .select('hiddenJson')
    .where('storeId', '=', storeId)
    .where('list', '=', list)
    .executeTakeFirst();
  const current = row === undefined ? [] : (JSON.parse(row.hiddenJson) as string[]);
  const values = {
    hiddenJson: canonicalJson(hiddenAfterSave(saved, current)),
    updatedBy: op.userId,
    updatedAt: op.timestamp,
  };
  await db
    .insertInto('repairStoreIntakeOptions')
    .values({ storeId, list, tenantId: op.tenantId, ...values })
    .onConflict((oc) => oc.columns(['storeId', 'list']).doUpdateSet(values))
    .execute();
};

export const storeCancelFeesChangedApplier: ProjectionApplier<RepairDatabase> = async (db, op) => {
  const storeId = storeIdOf(op);
  if (op.entityId !== storeId) return;
  const {
    beforeWork,
    afterWork,
    unrepairable = 0,
  } = payloadOf<{
    beforeWork: number;
    afterWork: number;
    unrepairable?: number;
  }>(op);
  const values = {
    beforeWork,
    afterWork,
    unrepairable,
    updatedBy: op.userId,
    updatedAt: op.timestamp,
  };
  await db
    .insertInto('repairStoreCancelFees')
    .values({ storeId, tenantId: op.tenantId, ...values })
    .onConflict((oc) => oc.column('storeId').doUpdateSet(values))
    .execute();
};

/** A row of the price list saved: its terms replaced, and the phones it covers indexed anew. */
export const priceSavedApplier: ProjectionApplier<RepairDatabase> = async (db, op) => {
  const payload = payloadOf<{
    repairType: string;
    models: readonly { brand: string; model: string }[];
    grade: string | null;
    amount: number;
  }>(op);
  const values = {
    repairType: payload.repairType,
    grade: payload.grade,
    amount: payload.amount,
    modelsJson: canonicalJson(payload.models),
    removed: 0,
    updatedBy: op.userId,
    updatedAt: op.timestamp,
  };
  await db
    .insertInto('repairPrices')
    .values({ id: op.entityId, tenantId: op.tenantId, createdAt: op.timestamp, ...values })
    .onConflict((oc) => oc.column('id').doUpdateSet(values))
    .execute();
  await db.deleteFrom('repairPriceModels').where('priceId', '=', op.entityId).execute();
  const keys = new Set(payload.models.flatMap((m) => storedCatalogKeys(m.brand, m.model)));
  if (keys.size === 0) return;
  await db
    .insertInto('repairPriceModels')
    .values(
      [...keys].map((modelKey) => ({ priceId: op.entityId, modelKey, tenantId: op.tenantId })),
    )
    .execute();
};

/** A row taken off the list. Kept, so saving it again brings the same row back. */
export const priceRemovedApplier: ProjectionApplier<RepairDatabase> = async (db, op) => {
  await db
    .updateTable('repairPrices')
    .set({ removed: 1, updatedBy: op.userId, updatedAt: op.timestamp })
    .where('id', '=', op.entityId)
    .where('tenantId', '=', op.tenantId)
    .execute();
};

/** A store's own prices for some rows set, or cleared to charge the list's price. */
export const storePricesSetApplier: ProjectionApplier<RepairDatabase> = async (db, op) => {
  const storeId = storeIdOf(op);
  if (op.entityId !== storeId) return;
  const { prices } = payloadOf<{ prices: readonly { priceId: string; amount: number | null }[] }>(
    op,
  );
  for (const { priceId, amount } of prices) {
    if (amount === null) {
      await db
        .deleteFrom('repairStorePrices')
        .where('storeId', '=', storeId)
        .where('priceId', '=', priceId)
        .execute();
      continue;
    }
    const values = { amount, updatedBy: op.userId, updatedAt: op.timestamp };
    await db
      .insertInto('repairStorePrices')
      .values({ storeId, priceId, tenantId: op.tenantId, ...values })
      .onConflict((oc) => oc.columns(['storeId', 'priceId']).doUpdateSet(values))
      .execute();
  }
};

/** The owner's minimum margin set, or cleared to check none. */
export const priceMarginSetApplier: ProjectionApplier<RepairDatabase> = async (db, op) => {
  if (op.entityId !== op.tenantId) return;
  const { percent } = payloadOf<{ percent: number | null }>(op);
  const values = { percent, updatedBy: op.userId, updatedAt: op.timestamp };
  await db
    .insertInto('repairPriceMargin')
    .values({ tenantId: op.tenantId, ...values })
    .onConflict((oc) => oc.column('tenantId').doUpdateSet(values))
    .execute();
};

/** A row's price kept at this part cost: the margin check asks again only above it. */
export const priceCostKeptApplier: ProjectionApplier<RepairDatabase> = async (db, op) => {
  const { cost } = payloadOf<{ cost: number }>(op);
  const values = { keptCost: cost, updatedBy: op.userId, updatedAt: op.timestamp };
  await db
    .insertInto('repairPriceParts')
    .values({ priceId: op.entityId, tenantId: op.tenantId, itemId: null, ...values })
    .onConflict((oc) => oc.column('priceId').doUpdateSet(values))
    .execute();
};

/** The owner's part for a row, or null to learn it again; a cost kept for the old part lapses. */
export const pricePartSetApplier: ProjectionApplier<RepairDatabase> = async (db, op) => {
  const { itemId } = payloadOf<{ itemId: string | null }>(op);
  const values = { itemId, keptCost: null, updatedBy: op.userId, updatedAt: op.timestamp };
  await db
    .insertInto('repairPriceParts')
    .values({ priceId: op.entityId, tenantId: op.tenantId, ...values })
    .onConflict((oc) => oc.column('priceId').doUpdateSet(values))
    .execute();
};

export const storePrintSettingsChangedApplier: ProjectionApplier<RepairDatabase> = async (
  db,
  op,
) => {
  const storeId = storeIdOf(op);
  if (op.entityId !== storeId) return;
  const payload = payloadOf<{
    name: string | null;
    address: string;
    phone: string;
    logo?: MediaRef | null;
    logoOnDotMatrix: boolean;
    intakeTerms: string | null;
    handoverTerms: string | null;
    receiptNote?: string | null;
  }>(op);
  const logo =
    payload.logo === undefined
      ? {}
      : {
          logoMediaId: payload.logo?.mediaId ?? null,
          logoSha256: payload.logo?.sha256 ?? null,
          logoMime: payload.logo?.mime ?? null,
        };
  const values = {
    name: payload.name,
    address: payload.address,
    phone: payload.phone,
    ...logo,
    logoOnDotMatrix: payload.logoOnDotMatrix ? 1 : 0,
    intakeTerms: payload.intakeTerms,
    handoverTerms: payload.handoverTerms,
    // An app older than the receipt text leaves it as it is.
    ...(payload.receiptNote === undefined ? {} : { receiptNote: payload.receiptNote }),
    updatedBy: op.userId,
    updatedAt: op.timestamp,
  };
  // A logo left out keeps the one already set (none on a store's first settings).
  await db
    .insertInto('repairStorePrintSettings')
    .values({ storeId, tenantId: op.tenantId, ...values })
    .onConflict((oc) => oc.column('storeId').doUpdateSet(values))
    .execute();
};

export const storeUncollectedDaysChangedApplier: ProjectionApplier<RepairDatabase> = async (
  db,
  op,
) => {
  const storeId = storeIdOf(op);
  if (op.entityId !== storeId) return;
  const { days } = payloadOf<{ days: number }>(op);
  const values = { days, updatedBy: op.userId, updatedAt: op.timestamp };
  await db
    .insertInto('repairStoreUncollected')
    .values({ storeId, tenantId: op.tenantId, ...values })
    .onConflict((oc) => oc.column('storeId').doUpdateSet(values))
    .execute();
};

export const storeLateDaysChangedApplier: ProjectionApplier<RepairDatabase> = async (db, op) => {
  const storeId = storeIdOf(op);
  if (op.entityId !== storeId) return;
  const { days } = payloadOf<{ days: number }>(op);
  const values = { days, updatedBy: op.userId, updatedAt: op.timestamp };
  await db
    .insertInto('repairStoreLate')
    .values({ storeId, tenantId: op.tenantId, ...values })
    .onConflict((oc) => oc.column('storeId').doUpdateSet(values))
    .execute();
};

export const storeSkillsChangedApplier: ProjectionApplier<RepairDatabase> = async (db, op) => {
  const storeId = storeIdOf(op);
  if (op.entityId !== storeId) return;
  const { technicians } = payloadOf<{ technicians: readonly object[] }>(op);
  const values = {
    skillsJson: canonicalJson(technicians),
    updatedBy: op.userId,
    updatedAt: op.timestamp,
  };
  await db
    .insertInto('repairStoreSkills')
    .values({ storeId, tenantId: op.tenantId, ...values })
    .onConflict((oc) => oc.column('storeId').doUpdateSet(values))
    .execute();
};

/**
 * The customer waits in the store, or no longer does. Waiting keeps the time it was first said, so
 * saying it again does not send the servisan back in the queue.
 */
export const customerWaitingSetApplier: ProjectionApplier<RepairDatabase> = async (db, op) => {
  const { waiting } = payloadOf<{ waiting: boolean }>(op);
  await recordEvent(db, op, { waiting });
  if (!waiting) {
    await db
      .deleteFrom('repairTicketWaiting')
      .where('ticketId', '=', op.entityId)
      .where('tenantId', '=', op.tenantId)
      .execute();
    return;
  }
  await db
    .insertInto('repairTicketWaiting')
    .values({
      ticketId: op.entityId,
      tenantId: op.tenantId,
      storeId: storeIdOf(op),
      since: op.timestamp,
      setBy: op.userId,
    })
    .onConflict((oc) => oc.column('ticketId').doNothing())
    .execute();
};

/** The day the phone is promised for, moved. */
export const readyByChangedApplier: ProjectionApplier<RepairDatabase> = async (db, op) => {
  const { estimatedReadyAt } = payloadOf<{ estimatedReadyAt: number | null }>(op);
  await changeTicket(db, op, { estimatedReadyAt });
};

/** A note: the servisan's history keeps it, and its page shows it (`ticketNotes`). */
export const noteAddedApplier: ProjectionApplier<RepairDatabase> = async (db, op) => {
  const { note } = payloadOf<{ note: string }>(op);
  await recordEvent(db, op, { note });
};

/** A call to the customer: history alone, which the page reads the last one from (`lastCall`). */
export const customerCalledApplier: ProjectionApplier<RepairDatabase> = async (db, op) => {
  const { phone, answered, note } = payloadOf<{
    phone: string;
    answered: boolean;
    note: string;
  }>(op);
  await recordEvent(db, op, { called: phone, answered, note });
};

/** The customer's other number: history alone, the latest being theirs now (`otherPhone`). */
export const otherPhoneSetApplier: ProjectionApplier<RepairDatabase> = async (db, op) => {
  const { phone } = payloadOf<{ phone: string | null }>(op);
  await recordEvent(db, op, { otherPhone: phone });
};

/** What the shop broke: history alone, the latest standing (`shopDamage`). */
export const shopDamageSetApplier: ProjectionApplier<RepairDatabase> = async (db, op) => {
  const { damage } = payloadOf<{ damage: ShopDamage | null }>(op);
  await recordEvent(db, op, { shopDamage: damage === null ? null : { ...damage } });
};

/** What the customer agreed to: history alone, the latest standing (`agreedRisks`). */
export const risksAgreedApplier: ProjectionApplier<RepairDatabase> = async (db, op) => {
  const { agreed } = payloadOf<{ agreed: AgreedRisks }>(op);
  await recordEvent(db, op, { agreed: { ...agreed } });
};

// ── bookings (Janji servis) ─────────────────────────────────────────────────────────────────────

interface BookingDetails {
  readonly customerName: string;
  readonly customerPhone: string | null;
  readonly device: { readonly brand: string; readonly model: string };
  readonly repairTypes: readonly object[];
  readonly problem: string;
  readonly at: number;
}

function bookingColumns(details: BookingDetails) {
  return {
    customerName: details.customerName,
    customerPhone: details.customerPhone,
    deviceBrand: details.device.brand,
    deviceModel: details.device.model,
    repairTypesJson: canonicalJson(details.repairTypes),
    problem: details.problem,
    slotAt: details.at,
  };
}

/** The booking as folded so far; undefined before anything about it was. */
async function foldedBooking(db: Db, op: ProjectionOperation) {
  return db
    .selectFrom('repairBookings')
    .select(['slotAt', 'customerName', 'confirmedAt'])
    .where('id', '=', op.entityId)
    .where('tenantId', '=', op.tenantId)
    .where('storeId', '=', storeIdOf(op))
    .executeTakeFirst();
}

/** The hour of a booking nobody has told the time of yet: a later step came first (`onBooking`). */
const NO_SLOT = 0;

async function insertBooking(
  db: Db,
  op: ProjectionOperation,
  details: ReturnType<typeof bookingColumns>,
  more: Partial<RepairDatabase['repairBookings']> = {},
): Promise<void> {
  await db
    .insertInto('repairBookings')
    .values({
      id: op.entityId,
      tenantId: op.tenantId,
      storeId: storeIdOf(op),
      ...details,
      madeBy: op.userId,
      madeAt: op.timestamp,
      remindedBy: null,
      remindedAt: null,
      cancelledBy: null,
      cancelledAt: null,
      ticketId: null,
      arrivedAt: null,
      requestedAt: null,
      requestedSlotAt: null,
      proposedBy: null,
      proposedAt: null,
      confirmedBy: null,
      confirmedAt: null,
      partItemId: null,
      partName: null,
      ...more,
    })
    .execute();
}

/**
 * Writes a later step on a booking. A colleague's phone with a slow clock folds its step before the
 * booking it is about, so the row starts without details and `booking_made` fills them in.
 */
async function onBooking(
  db: Db,
  op: ProjectionOperation,
  set: Partial<RepairDatabase['repairBookings']>,
): Promise<void> {
  if ((await foldedBooking(db, op)) === undefined) {
    const none = { customerName: '', customerPhone: null, repairTypes: [], problem: '' };
    await insertBooking(
      db,
      op,
      bookingColumns({ ...none, device: { brand: '', model: '' }, at: NO_SLOT }),
    );
  }
  await db
    .updateTable('repairBookings')
    .set(set)
    .where('id', '=', op.entityId)
    .where('tenantId', '=', op.tenantId)
    .where('storeId', '=', storeIdOf(op))
    .execute();
}

/** The first telling of a booking, under any later step already folded: that one's say stands. */
async function tellBooking(
  db: Db,
  op: ProjectionOperation,
  more: Partial<RepairDatabase['repairBookings']> = {},
): Promise<void> {
  const { slotAt, ...who } = bookingColumns(payloadOf<BookingDetails>(op));
  const folded = await foldedBooking(db, op);
  if (folded === undefined) return insertBooking(db, op, { slotAt, ...who }, more);
  await onBooking(db, op, {
    ...(folded.customerName === '' ? who : {}),
    ...(Number(folded.slotAt) === NO_SLOT ? { slotAt } : {}),
    madeBy: op.userId,
    madeAt: op.timestamp,
    ...more,
  });
}

export const bookingMadeApplier: ProjectionApplier<RepairDatabase> = (db, op) =>
  tellBooking(db, op);

export const bookingRequestedApplier: ProjectionApplier<RepairDatabase> = (db, op) =>
  tellBooking(db, op, {
    requestedAt: op.timestamp,
    requestedSlotAt: payloadOf<BookingDetails>(op).at,
  });

/** Once a colleague agreed to a time with the customer, asking about another does not move it. */
export const bookingProposedApplier: ProjectionApplier<RepairDatabase> = async (db, op) => {
  const agreed = ((await foldedBooking(db, op))?.confirmedAt ?? null) !== null;
  await onBooking(db, op, {
    ...(agreed ? {} : { slotAt: payloadOf<{ at: number }>(op).at }),
    proposedBy: op.userId,
    proposedAt: op.timestamp,
  });
};

export const bookingConfirmedApplier: ProjectionApplier<RepairDatabase> = (db, op) =>
  onBooking(db, op, {
    slotAt: payloadOf<{ at: number }>(op).at,
    confirmedBy: op.userId,
    confirmedAt: op.timestamp,
  });

export const bookingPartSetApplier: ProjectionApplier<RepairDatabase> = (db, op) => {
  const { part } = payloadOf<{ part: { itemId: string; name: string } | null }>(op);
  return onBooking(db, op, { partItemId: part?.itemId ?? null, partName: part?.name ?? null });
};

/** The store's booking page made, given a new address, or turned off. */
export const bookingLinkSetApplier: ProjectionApplier<RepairDatabase> = async (db, op) => {
  const storeId = storeIdOf(op);
  if (op.entityId !== storeId) return;
  const values = {
    ...payloadOf<{ nonce: string | null; code: string | null }>(op),
    setBy: op.userId,
    setAt: op.timestamp,
  };
  await db
    .insertInto('repairBookingLinks')
    .values({ storeId, tenantId: op.tenantId, ...values })
    .onConflict((oc) => oc.column('storeId').doUpdateSet(values))
    .execute();
};

export const storeHoursChangedApplier: ProjectionApplier<RepairDatabase> = async (db, op) => {
  const storeId = storeIdOf(op);
  if (op.entityId !== storeId) return;
  await db
    .insertInto('repairStoreHours')
    .values({
      id: op.id,
      tenantId: op.tenantId,
      storeId,
      weekJson: canonicalJson(payloadOf<{ week: unknown }>(op).week),
      setBy: op.userId,
      setAt: op.timestamp,
    })
    .onConflict((oc) => oc.column('id').doNothing())
    .execute();
};

export const storeClosureAddedApplier: ProjectionApplier<RepairDatabase> = async (db, op) => {
  const { fromDay, toDay, note } = payloadOf<ClosedDays & { readonly note: string | null }>(op);
  await db
    .insertInto('repairStoreClosures')
    .values({
      id: op.entityId,
      tenantId: op.tenantId,
      storeId: storeIdOf(op),
      fromDay,
      toDay,
      note,
      createdBy: op.userId,
      createdAt: op.timestamp,
      voidedBy: null,
      voidedAt: null,
    })
    .onConflict((oc) => oc.column('id').doNothing())
    .execute();
};

export const storeClosureCancelledApplier: ProjectionApplier<RepairDatabase> = async (db, op) => {
  await db
    .updateTable('repairStoreClosures')
    .set({ voidedBy: op.userId, voidedAt: op.timestamp })
    .where('id', '=', op.entityId)
    .where('tenantId', '=', op.tenantId)
    .where('voidedAt', 'is', null)
    .execute();
};

/** New details; a new time has not been reminded of yet. */
export const bookingChangedApplier: ProjectionApplier<RepairDatabase> = async (db, op) => {
  const details = bookingColumns(payloadOf<BookingDetails>(op));
  const folded = await foldedBooking(db, op);
  const moved = folded !== undefined && Number(folded.slotAt) !== details.slotAt;
  await onBooking(db, op, {
    ...details,
    ...(moved ? { remindedBy: null, remindedAt: null } : {}),
  });
};

export const bookingCancelledApplier: ProjectionApplier<RepairDatabase> = (db, op) =>
  onBooking(db, op, { cancelledBy: op.userId, cancelledAt: op.timestamp });

export const bookingRemindedApplier: ProjectionApplier<RepairDatabase> = (db, op) =>
  onBooking(db, op, { remindedBy: op.userId, remindedAt: op.timestamp });

export const bookingArrivedApplier: ProjectionApplier<RepairDatabase> = (db, op) =>
  onBooking(db, op, {
    ticketId: payloadOf<{ ticketId: string }>(op).ticketId,
    arrivedAt: op.timestamp,
  });

/** Rows written per statement, well under SQLite's bound-variable limit. */
const CHECK_ITEMS_PER_INSERT = 100;

/**
 * A check of the phones in the store: one row, and one per phone it named. A check is its own
 * entity, never a ticket's, so a ticket's re-fold leaves what checks said about it alone.
 */
export const phonesCheckedApplier: ProjectionApplier<RepairDatabase> = async (db, op) => {
  const storeId = storeIdOf(op);
  const { found, missing, shelf } = payloadOf<{
    found: readonly string[];
    missing: readonly string[];
    shelf: boolean;
  }>(op);
  const base = { tenantId: op.tenantId, storeId, checkedAt: op.timestamp };
  await db
    .insertInto('repairPhoneChecks')
    .values({
      id: op.entityId,
      ...base,
      checkedBy: op.userId,
      found: found.length,
      missing: missing.length,
      shelf: shelf ? 1 : 0,
    })
    .onConflict((oc) => oc.column('id').doNothing())
    .execute();
  const items = [
    ...found.map((ticketId) => ({ checkId: op.entityId, ticketId, ...base, found: 1 })),
    ...missing.map((ticketId) => ({ checkId: op.entityId, ticketId, ...base, found: 0 })),
  ];
  for (let at = 0; at < items.length; at += CHECK_ITEMS_PER_INSERT) {
    await db
      .insertInto('repairPhoneCheckItems')
      .values(items.slice(at, at + CHECK_ITEMS_PER_INSERT))
      .onConflict((oc) => oc.columns(['checkId', 'ticketId']).doNothing())
      .execute();
  }
};

export const unlistedPhoneFoundApplier: ProjectionApplier<RepairDatabase> = async (db, op) => {
  const { what, photo } = payloadOf<{ what: string | null; photo: MediaRef | null }>(op);
  await db
    .insertInto('repairUnlistedPhones')
    .values({
      id: op.entityId,
      tenantId: op.tenantId,
      storeId: storeIdOf(op),
      what,
      mediaId: photo?.mediaId ?? null,
      mediaSha256: photo?.sha256 ?? null,
      mediaMime: photo?.mime ?? null,
      foundBy: op.userId,
      foundAt: op.timestamp,
    })
    .onConflict((oc) => oc.column('id').doNothing())
    .execute();
};

export const storeRemindersChangedApplier: ProjectionApplier<RepairDatabase> = async (db, op) => {
  const storeId = storeIdOf(op);
  if (op.entityId !== storeId) return;
  const { pickupDays, reviewDays, reviewLink } = payloadOf<{
    pickupDays: number[];
    reviewDays: number;
    reviewLink: string | null;
  }>(op);
  const values = {
    pickupDaysJson: canonicalJson(pickupDays),
    reviewDays,
    reviewLink,
    updatedBy: op.userId,
    updatedAt: op.timestamp,
  };
  await db
    .insertInto('repairStoreReminders')
    .values({ storeId, tenantId: op.tenantId, ...values })
    .onConflict((oc) => oc.column('storeId').doUpdateSet(values))
    .execute();
};

/** Marks a message the server sent by itself, so the history does not name a person for it. */
function sentByServer(op: ProjectionOperation): { automatic?: true } {
  return op.source === 'system' ? { automatic: true } : {};
}

/** The servisan's row of automatic messages, with `values` written on it. */
async function writeMessages(
  db: Db,
  op: ProjectionOperation,
  values: Partial<Pick<RepairTicketMessagesTable, 'agreed' | 'failedReason' | 'failedAt'>>,
): Promise<void> {
  await db
    .insertInto('repairTicketMessages')
    .values({
      ticketId: op.entityId,
      tenantId: op.tenantId,
      storeId: storeIdOf(op),
      agreed: null,
      failedReason: null,
      failedAt: null,
      ...values,
    })
    .onConflict((oc) => oc.column('ticketId').doUpdateSet(values))
    .execute();
}

/** The price changes among `lineIds` that are this servisan's own. */
function askedLines(db: Db, op: ProjectionOperation, lineIds: readonly string[]) {
  return db
    .updateTable('repairQuoteLines')
    .where('id', 'in', lineIds)
    .where('ticketId', '=', op.entityId)
    .where('storeId', '=', storeIdOf(op));
}

/** WhatsApp took back its word that an automatic message went out: the customer was not told. */
async function forgetAutomatic(db: Db, op: ProjectionOperation, kind: string): Promise<void> {
  const last = await db
    .selectFrom('repairTicketEvents')
    .select('id')
    .where('ticketId', '=', op.entityId)
    .where('storeId', '=', storeIdOf(op))
    .where('kind', '=', kind)
    .where('detailJson', 'like', '%"automatic":true%')
    .orderBy('at', 'desc')
    .orderBy('id', 'desc')
    .executeTakeFirst();
  if (last === undefined) return;
  await db.deleteFrom('repairTicketEvents').where('id', '=', last.id).execute();
}

/**
 * A pickup reminder, a review ask or a follow-up: only the ticket's history records it, which is
 * what the board reads to know who is due and the servisan shows as "Dikabari".
 */
export const customerRemindedApplier: ProjectionApplier<RepairDatabase> = async (db, op) => {
  await recordEvent(db, op, sentByServer(op));
  if (op.type !== REPAIR_OP.pickupReminded) return;
  await db
    .updateTable('repairTicketMessages')
    .set({ failedReason: null, failedAt: null })
    .where('ticketId', '=', op.entityId)
    .where('tenantId', '=', op.tenantId)
    .execute();
};

export const priceChangeAskedApplier: ProjectionApplier<RepairDatabase> = async (db, op) => {
  await recordEvent(db, op, sentByServer(op));
  const { lineIds } = payloadOf<{ lineIds: string[] }>(op);
  await askedLines(db, op, lineIds).set({ askedAt: op.timestamp, askFailed: null }).execute();
};

export const messageFailedApplier: ProjectionApplier<RepairDatabase> = async (db, op) => {
  const { about, reason, lineIds, takesBack } = payloadOf<MessageFailedPayload>(op);
  await recordEvent(db, op, { about, failure: reason, automatic: true });
  if (takesBack) {
    await forgetAutomatic(
      db,
      op,
      about === 'price' ? REPAIR_OP.priceChangeAsked : REPAIR_OP.pickupReminded,
    );
  }
  if (about === 'price') {
    // A change staff asked about themselves stays asked, whatever became of the message.
    await askedLines(db, op, lineIds)
      .$if(!takesBack, (qb) => qb.where('askedAt', 'is', null))
      .set({ askedAt: null, askFailed: reason })
      .execute();
    return;
  }
  await writeMessages(db, op, { failedReason: reason, failedAt: op.timestamp });
};

export const messagesAgreedSetApplier: ProjectionApplier<RepairDatabase> = async (db, op) => {
  const { agreed } = payloadOf<{ agreed: boolean }>(op);
  await recordEvent(db, op, { agreed, ...answeredOnPage(op) });
  await writeMessages(db, op, { agreed: agreed ? 1 : 0 });
};

export const storeMessagesChangedApplier: ProjectionApplier<RepairDatabase> = async (db, op) => {
  const storeId = storeIdOf(op);
  if (op.entityId !== storeId) return;
  const { sends, monthlyLimit } = payloadOf<{ sends: boolean; monthlyLimit: number }>(op);
  const values = {
    sends: sends ? 1 : 0,
    monthlyLimit,
    updatedBy: op.userId,
    updatedAt: op.timestamp,
  };
  await db
    .insertInto('repairStoreMessages')
    .values({ storeId, tenantId: op.tenantId, ...values })
    .onConflict((oc) => oc.column('storeId').doUpdateSet(values))
    .execute();
};

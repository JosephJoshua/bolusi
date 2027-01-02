// Identifiers for the `repair` module: the digital repair ticket (product-scope.md, slice 1).
//
// Op types are past tense and permission ids present tense, as in every other module.

import { zUnrepairableReason } from '@bolusi/schemas';

export const REPAIR_MODULE_ID = 'repair' as const;

export const REPAIR_CUSTOMER_ENTITY = 'repair_customer' as const;
export const REPAIR_TICKET_ENTITY = 'repair_ticket' as const;
/** The franchise's intake option lists: one entity per tenant, keyed by the tenant id. */
export const REPAIR_INTAKE_OPTIONS_ENTITY = 'repair_intake_options' as const;
/** One store's hidden intake options: one entity per store, keyed by the store id. */
export const REPAIR_STORE_INTAKE_OPTIONS_ENTITY = 'repair_store_intake_options' as const;
/** One store's cancellation fees: one entity per store, keyed by the store id. */
export const REPAIR_STORE_CANCEL_FEES_ENTITY = 'repair_store_cancel_fees' as const;
/** One store's slip header and terms: one entity per store, keyed by the store id. */
export const REPAIR_STORE_PRINT_SETTINGS_ENTITY = 'repair_store_print_settings' as const;
/** When one store flags a phone nobody collected: one entity per store, keyed by the store id. */
export const REPAIR_STORE_UNCOLLECTED_ENTITY = 'repair_store_uncollected' as const;
/** One row of the business's price list: a repair type, the phones it covers, a part grade, a price. */
export const REPAIR_PRICE_ENTITY = 'repair_price' as const;
/** The prices one store charges apart from the business's list: one entity per store. */
export const REPAIR_STORE_PRICES_ENTITY = 'repair_store_prices' as const;
/** The owner's minimum margin on the list's prices: one entity per business. */
export const REPAIR_PRICE_MARGIN_ENTITY = 'repair_price_margin' as const;
/** The part cost a row's price was kept at, by the row's id: read by cost readers only. */
export const REPAIR_PRICE_COST_ENTITY = 'repair_price_cost' as const;
/** One walk along the shelves ticking off the phones found there: one entity per check. */
export const REPAIR_PHONE_CHECK_ENTITY = 'repair_phone_check' as const;
/** A phone a check found on the shelf that has no servisan. */
export const REPAIR_UNLISTED_PHONE_ENTITY = 'repair_unlisted_phone' as const;
/** When one store reminds customers: one entity per store, keyed by the store id. */
export const REPAIR_STORE_REMINDERS_ENTITY = 'repair_store_reminders' as const;
/** One store's late-servisan limit; the entity id is the store id. */
export const REPAIR_STORE_LATE_ENTITY = 'repair_store_late' as const;
/** Whether one store's WhatsApp sends by itself, and its monthly limit; the entity id is the store id. */
export const REPAIR_STORE_MESSAGES_ENTITY = 'repair_store_messages' as const;
/** Which repairs each of one store's technicians takes: one entity per store, keyed by the store id. */
export const REPAIR_STORE_SKILLS_ENTITY = 'repair_store_skills' as const;
/** A customer coming with a phone at an agreed date and hour (`Janji servis`). */
export const REPAIR_BOOKING_ENTITY = 'repair_booking' as const;
/** The web page where one store's customers ask for a booking: one entity per store, keyed by the store id. */
export const REPAIR_BOOKING_LINK_ENTITY = 'repair_booking_link' as const;
/** When one store is open each weekday; the entity id is the store id. */
export const REPAIR_STORE_HOURS_ENTITY = 'repair_store_hours' as const;
/** Dates one store is closed. */
export const REPAIR_STORE_CLOSURE_ENTITY = 'repair_store_closure' as const;
/** A phone sent to another of the business's stores to be repaired there. */
export const REPAIR_STORE_JOB_ENTITY = 'repair_store_job' as const;

export const REPAIR_TABLE = {
  customers: 'repair_customers',
  tickets: 'repair_tickets',
  quoteLines: 'repair_quote_lines',
  photos: 'repair_ticket_photos',
  events: 'repair_ticket_events',
  intakeOptions: 'repair_intake_options',
  storeIntakeOptions: 'repair_store_intake_options',
  storeCancelFees: 'repair_store_cancel_fees',
  storePrintSettings: 'repair_store_print_settings',
  storeUncollected: 'repair_store_uncollected',
  prices: 'repair_prices',
  priceModels: 'repair_price_models',
  storePrices: 'repair_store_prices',
  priceMargin: 'repair_price_margin',
  priceParts: 'repair_price_parts',
  phoneChecks: 'repair_phone_checks',
  phoneCheckItems: 'repair_phone_check_items',
  unlistedPhones: 'repair_unlisted_phones',
  storeReminders: 'repair_store_reminders',
  storeLate: 'repair_store_late',
  storeSkills: 'repair_store_skills',
  waiting: 'repair_ticket_waiting',
  storeMessages: 'repair_store_messages',
  ticketMessages: 'repair_ticket_messages',
  bookings: 'repair_bookings',
  bookingLinks: 'repair_booking_links',
  storeHours: 'repair_store_hours',
  storeClosures: 'repair_store_closures',
  outsideJobs: 'repair_outside_jobs',
  storeJobs: 'repair_store_jobs',
} as const;

export const REPAIR_OP = {
  customerRegistered: 'repair.customer_registered',
  customerDetailsCorrected: 'repair.customer_details_corrected',
  /** An owner or Manajer fixes a customer's name or number on Pelanggan, whatever their servisan. */
  customerEdited: 'repair.customer_edited',
  /** An owner or Manajer joins a customer recorded twice into the record they keep. */
  customerJoined: 'repair.customer_joined',
  customerSeparated: 'repair.customer_separated',
  customerNoted: 'repair.customer_noted',
  ticketOpened: 'repair.ticket_opened',
  ticketRepairTypesChanged: 'repair.ticket_repair_types_changed',
  ticketClaimed: 'repair.ticket_claimed',
  technicianAssigned: 'repair.technician_assigned',
  workPhotosAdded: 'repair.work_photos_added',
  workStarted: 'repair.work_started',
  workPaused: 'repair.work_paused',
  markedRepaired: 'repair.marked_repaired',
  ticketCancelled: 'repair.ticket_cancelled',
  /**
   * Tidak bisa diperbaiki: its technician gives a phone back unrepaired, with why and a photo. It
   * ends the servisan as a cancel does, at the store's own fee for it, and an owner checks each one.
   */
  unrepairableMarked: 'repair.unrepairable_marked',
  quoteChangeProposed: 'repair.quote_change_proposed',
  priceChoicesOffered: 'repair.price_choices_offered',
  quoteChanged: 'repair.quote_changed',
  quoteProposalDeclined: 'repair.quote_proposal_declined',
  /** A mistyped price put right on its own line (Koreksi harga). */
  quoteCorrected: 'repair.quote_corrected',
  deviceReturned: 'repair.device_returned',
  /** An owner takes back a handover recorded by mistake: the phone is still in the store. */
  handoverReversed: 'repair.handover_reversed',
  /**
   * An owner changes what a cancelled servisan costs, before or after pickup: to charge a customer
   * who paid on a phone that had not heard of the cancel, or to let them off.
   */
  cancelFeeChanged: 'repair.cancel_fee_changed',
  /**
   * Lepas HP: an owner gives up on a finished phone nobody collected. It leaves the store's
   * servisan for good; nothing more is charged, and a down payment stays with the store.
   */
  deviceReleased: 'repair.device_released',
  /**
   * HP hilang: an owner closes a servisan whose phone is truly gone (stolen, handed to the wrong
   * person). Final like Lepas HP: nothing is charged, and the servisan says how it was settled.
   */
  deviceLost: 'repair.device_lost',
  /**
   * Buka lagi: an owner takes a cancel back while the phone is in the store and nothing was charged.
   * The servisan returns to where it stood before the cancel, without the cancel or its fee.
   */
  ticketReopened: 'repair.ticket_reopened',
  /**
   * Servis di luar: the phone leaves the store to be repaired by someone else, with who has it and a
   * photo. The store still answers for it, and it starts the work as Mulai does.
   */
  deviceSentOut: 'repair.device_sent_out',
  /** The phone sent out for repair is back in the store. */
  deviceCameBack: 'repair.device_came_back',
  /** What the outside technician asks for a repair of theirs, filled in later or put right. */
  outsidePriced: 'repair.outside_priced',
  /** The phone went to another of the business's stores, which sees it coming. */
  storeJobSent: 'repair.store_job_sent',
  /** The other store took it in, as a servisan of its own. */
  storeJobTaken: 'repair.store_job_taken',
  /** The other store gave it back, with what its servisan came to. */
  storeJobReturned: 'repair.store_job_returned',
  /** Its handover was taken back, or it lost the phone: written by the server, never by a device. */
  storeJobWithdrawn: 'repair.store_job_withdrawn',
  /** The first store has it again, or closed its servisan: nothing is expected of the other. */
  storeJobClosed: 'repair.store_job_closed',
  /** The counter corrects what intake wrote down about the phone or the customer. */
  ticketDetailsCorrected: 'repair.ticket_details_corrected',
  intakeOptionsChanged: 'repair.intake_options_changed',
  storeIntakeOptionsChanged: 'repair.store_intake_options_changed',
  storeCancelFeesChanged: 'repair.store_cancel_fees_changed',
  downPaymentReceived: 'repair.down_payment_received',
  downPaymentCorrected: 'repair.down_payment_corrected',
  slipPrinted: 'repair.slip_printed',
  /**
   * An owner or Manajer looked at parts taken in another Kualitas than the servisan's agreed grade:
   * it leaves Perlu dicek until a part is taken again.
   */
  partGradesChecked: 'repair.part_grades_checked',
  /** An owner or Manajer put right why a phone came back under warranty (claim-reason.ts). */
  claimReasonChanged: 'repair.claim_reason_changed',
  statusLinkMade: 'repair.status_link_made',
  storePrintSettingsChanged: 'repair.store_print_settings_changed',
  storeUncollectedDaysChanged: 'repair.store_uncollected_days_changed',
  storeLateDaysChanged: 'repair.store_late_days_changed',
  /**
   * Batalkan, right after a slip: the person takes back their own last status or technician change
   * on a servisan, while nothing else has happened to it since.
   */
  changeReverted: 'repair.change_reverted',
  priceSaved: 'repair.price_saved',
  priceRemoved: 'repair.price_removed',
  storePricesSet: 'repair.store_prices_set',
  /** The owner set (or cleared) the lowest margin the list's prices should keep. */
  priceMarginSet: 'repair.price_margin_set',
  /** The owner kept a row's price though its part now costs more: asked again only above this. */
  priceCostKept: 'repair.price_cost_kept',
  pricePartSet: 'repair.price_part_set',
  /** Staff walked the shelves and ticked off which phones in the store they found. */
  phonesChecked: 'repair.phones_checked',
  /** Someone checking the phones found one without a slip. */
  unlistedPhoneFound: 'repair.unlisted_phone_found',
  /** Someone opened WhatsApp to remind the customer that their phone waits for them. */
  pickupReminded: 'repair.pickup_reminded',
  /** Someone opened WhatsApp to ask the customer, after pickup, for a review. */
  reviewAsked: 'repair.review_asked',
  /** Someone opened WhatsApp to tell the customer that the repair's warranty ends soon. */
  warrantyReminded: 'repair.warranty_reminded',
  /** Someone opened WhatsApp to ask, months after the repair, how the phone is doing. */
  checkInAsked: 'repair.check_in_asked',
  storeRemindersChanged: 'repair.store_reminders_changed',
  /** An owner or Manajer sets which repair types each technician of the store takes. */
  storeSkillsChanged: 'repair.store_skills_changed',
  /** The customer waits in the store for the phone, or no longer does: such work goes first. */
  customerWaitingSet: 'repair.customer_waiting_set',
  /** The day the customer was promised the phone was moved. */
  readyByChanged: 'repair.ready_by_changed',
  /** A note for whoever works on the phone or meets its customer next. */
  noteAdded: 'repair.note_added',
  /** The customer was rung, and whether they answered. */
  customerCalled: 'repair.customer_called',
  /** Another number to reach the customer on while their phone is in the store. */
  otherPhoneSet: 'repair.other_phone_set',
  /** The risks the customer agreed to, and whether the phone's data may be erased. */
  risksAgreed: 'repair.risks_agreed',
  /** What the shop broke while repairing it, and what that costs the shop. */
  shopDamageSet: 'repair.shop_damage_set',
  /** The store's automatic WhatsApp turned on or off, and what it may cost a month. */
  storeMessagesChanged: 'repair.store_messages_changed',
  /** The customer agreed to automatic WhatsApp messages about this servisan, or no longer does. */
  messagesAgreedSet: 'repair.messages_agreed_set',
  /** The customer was asked about a waiting price: someone opened WhatsApp, or the server sent it. */
  priceChangeAsked: 'repair.price_change_asked',
  /** An automatic message did not reach the customer: the counter tells them. Server only. */
  messageFailed: 'repair.message_failed',
  /** The counter books a customer in for a date and hour. */
  bookingMade: 'repair.booking_made',
  /** Its details or its time changed; a missed one is booked again this way. */
  bookingChanged: 'repair.booking_changed',
  bookingCancelled: 'repair.booking_cancelled',
  /** Someone opened WhatsApp to remind the customer of it. */
  bookingReminded: 'repair.booking_reminded',
  /** The customer came, and the phone was taken in as the servisan it names. */
  bookingArrived: 'repair.booking_arrived',
  /** A customer asked for a booking on the store's page: the server records it for them. */
  bookingRequested: 'repair.booking_requested',
  /** The store asked that customer to come at another time, and waits for their answer. */
  bookingProposed: 'repair.booking_proposed',
  /** The time is agreed with that customer: the request is a booking from here on. */
  bookingConfirmed: 'repair.booking_confirmed',
  /** The sparepart from the store's Barang its repair needs, or none. */
  bookingPartSet: 'repair.booking_part_set',
  /** The store's booking page made, given a new address, or turned off. */
  bookingLinkSet: 'repair.booking_link_set',
  storeHoursChanged: 'repair.store_hours_changed',
  storeClosureAdded: 'repair.store_closure_added',
  storeClosureCancelled: 'repair.store_closure_cancelled',
} as const;

/** How long after a slip it may still be taken back; the toast offers it for less. */
export const REPAIR_UNDO_GRACE_MS = 2 * 60_000;

/** The most phones one check names, found and not found together; far above any store's shelves. */
export const MAX_CHECKED_PHONES = 1000;
/** The most phones without a slip one check notes. */
export const MAX_UNLISTED_PHONES = 50;
/** Longest description of one. */
export const MAX_UNLISTED_WHAT = 80;

/**
 * Store-scoped permissions. The split follows the agreed roles: the cashier does intake, quotes,
 * assignment and handover; the technician claims and works tickets and may only PROPOSE quote
 * changes; only owners cancel or lower a price (both were how counter staff kept a customer's cash).
 */
export const REPAIR_PERMISSION = {
  read: 'repair.read',
  intake: 'repair.intake',
  work: 'repair.work',
  assign: 'repair.assign',
  quoteChange: 'repair.quote_change',
  cancel: 'repair.cancel',
  /** Lower a price: a discount or a negative adjustment, at intake or later. */
  discount: 'repair.discount',
  handover: 'repair.handover',
  /** Tenant-scoped: edit the intake option lists every store uses. */
  manageIntakeOptions: 'repair.manage_intake_options',
  /** Store-scoped: hide intake options this store does not use. */
  hideIntakeOptions: 'repair.hide_intake_options',
  /** Store-scoped: set what a cancelled servisan costs the customer. */
  setCancelFees: 'repair.set_cancel_fees',
  /** Store-scoped: change or remove a down payment already recorded (owners). */
  correctDownPayment: 'repair.correct_down_payment',
  /** Store-scoped: edit what the store's slips print at the top and in their terms. */
  setPrintSettings: 'repair.set_print_settings',
  /**
   * Store-scoped: set when customers are reminded about a phone, when one nobody collected is
   * flagged, when unfinished work is late, and the review ask after pickup.
   */
  setUncollectedDays: 'repair.set_uncollected_days',
  /** Store-scoped: open a warranty claim after the warranty ended, or charge for one (owners). */
  warrantyException: 'repair.warranty_exception',
  /**
   * Store-scoped: give up on a phone nobody collected (Lepas HP), or close a servisan whose phone
   * was lost (HP hilang). Owners only.
   */
  releaseDevice: 'repair.release_device',
  /** Tenant-scoped: edit the price list every store quotes from. */
  managePrices: 'repair.manage_prices',
  /** Store-scoped: charge a different price than the business's list at this store. */
  setStorePrices: 'repair.set_store_prices',
  /** Store-scoped: fix a customer's name or number on Pelanggan (owners and Manajer). */
  editCustomer: 'repair.edit_customer',
  /** Store-scoped: choose which repair types each technician takes (owners and Manajer). */
  setSkills: 'repair.set_skills',
} as const;

/** The slips a servisan prints: the intake receipt, and the handover slip (pickup or cancel). */
export const SLIP_KINDS = ['intake', 'handover'] as const;
export type SlipKind = (typeof SLIP_KINDS)[number];

/**
 * What "Cetak nota" offers: the customer's slips, and the paper that goes along with a phone sent out
 * for repair. That one is nobody's receipt, so its prints are not counted.
 */
export type SlipPage = SlipKind | 'travel';

/** The steps that begin the work on a phone: Mulai, or sending it out to be repaired. */
export const WORK_START_KINDS: readonly string[] = [REPAIR_OP.workStarted, REPAIR_OP.deviceSentOut];

/** What happened to the repair. Tracked separately from where the device is. */
export const REPAIR_OUTCOMES = [
  'received',
  'in_repair',
  'waiting_for_parts',
  'repaired',
  'cancelled',
] as const;
export type RepairOutcome = (typeof REPAIR_OUTCOMES)[number];

/** The outcomes of a repair still being worked on. */
export const IN_PROGRESS_OUTCOMES = [
  'received',
  'in_repair',
  'waiting_for_parts',
] as const satisfies readonly RepairOutcome[];

/**
 * The work a late servisan can be at: not finished, and not waiting for a part (counted on its
 * own, since nobody at the bench can move it).
 */
export const LATE_OUTCOMES = ['received', 'in_repair'] as const satisfies readonly RepairOutcome[];

/**
 * Where the device is. A phone out for repair elsewhere is still `in_store`, the store's to answer
 * for: its `outAt` says it is out. "Cancelled, still in store" is outcome=cancelled + location=in_store;
 * `released` is a finished phone nobody collected that an owner let go of (Lepas HP); `lost` is a phone
 * an owner closed as gone (HP hilang).
 */
export const DEVICE_LOCATIONS = ['in_store', 'returned', 'released', 'lost'] as const;
export type DeviceLocation = (typeof DEVICE_LOCATIONS)[number];

/**
 * The six intake photos tickets took before the owner could edit the photo list (2026-10-26), and
 * still the default list. A ticket opened before then has exactly these.
 */
export const INTAKE_PHOTO_SLOTS = ['front', 'back', 'left', 'right', 'top', 'bottom'] as const;
export type IntakePhotoSlot = (typeof INTAKE_PHOTO_SLOTS)[number];

/**
 * The technician's own evidence (owner decision, 2026-10-25): at least one `before` photo to start
 * work and at least one `after` photo each time the repair is marked done. Separate from the six
 * intake photos the counter takes.
 */
export const WORK_PHOTO_STAGES = ['before', 'after'] as const;
export type WorkPhotoStage = (typeof WORK_PHOTO_STAGES)[number];
export const WORK_PHOTOS_MAX = 6;

/** Work photos accumulate across restarts, so each one gets its own slot keyed by its media id. */
export function workPhotoSlot(stage: WorkPhotoStage, mediaId: string): string {
  return `${stage}:${mediaId}`;
}

/** The stage a photo slot belongs to, or null for intake and handover slots. */
export function workPhotoStage(slot: string): WorkPhotoStage | null {
  const stage = slot.slice(0, slot.indexOf(':'));
  return (WORK_PHOTO_STAGES as readonly string[]).includes(stage)
    ? (stage as WorkPhotoStage)
    : null;
}

/**
 * The customer saying on camera that the phone is theirs, asked for by repair types such as an
 * unlock (product-scope.md). Kept with the photos, one slot per clip; the latest one counts.
 */
export const OWNERSHIP_VIDEO_PREFIX = 'ownershipVideo';
/** Up to a minute, at 720p (owner decision, 2026-10-28). */
export const OWNERSHIP_VIDEO_MAX_MS = 60_000;

export function ownershipVideoSlot(mediaId: string): string {
  return `${OWNERSHIP_VIDEO_PREFIX}:${mediaId}`;
}

export function isOwnershipVideoSlot(slot: string): boolean {
  return slot.startsWith(`${OWNERSHIP_VIDEO_PREFIX}:`);
}

/**
 * A repaired or cancelled phone still in the store this many days after it was ready is flagged as
 * not collected (owner decision, 2026-12-27: 30 days), unless the store set its own number.
 * Flagging only: nothing happens to the phone.
 */
export const DEFAULT_UNCOLLECTED_DAYS = 30;
export const MIN_UNCOLLECTED_DAYS = 1;
export const MAX_UNCOLLECTED_DAYS = 365;

/** Typed digits as a day count within the allowed range; null when empty or out of range. */
export function parseUncollectedDays(text: string): number | null {
  if (text === '') return null;
  const days = Number(text);
  return days >= MIN_UNCOLLECTED_DAYS && days <= MAX_UNCOLLECTED_DAYS ? days : null;
}

/**
 * A servisan received this many days ago and still not finished is late (owner decision,
 * 2026-12-01: three), unless the store set its own number. One waiting for a part is not late: it
 * is counted on its own, since nobody at the bench can move it.
 */
export const DEFAULT_LATE_DAYS = 3;
export const MAX_LATE_DAYS = 60;

/** What a store's automatic WhatsApp may cost a month until it sets one (owner, 2026-12-22). */
export const DEFAULT_MESSAGE_LIMIT = 500_000;
export const MIN_MESSAGE_LIMIT = 10_000;
export const MAX_MESSAGE_LIMIT = 10_000_000;

/** How long after a phone is ready its customer is told automatically, unless staff did. */
export const AUTO_READY_AFTER_MS = 2 * 3_600_000;
/** The store hours automatic messages go out in (WIT): from the first until before the second. */
export const AUTO_MESSAGE_HOURS = { from: 8, until: 20 } as const;

/** Whoever sets the monthly limit is warned once this much of it is used. */
export const LIMIT_WARNING_PERCENT = 80;

/** The most price changes one record of asking the customer names. */
export const MAX_ASKED_LINES = 50;

/** What an automatic message was about. */
export const MESSAGE_ABOUT = ['price', 'pickup'] as const;
export type MessageAbout = (typeof MESSAGE_ABOUT)[number];

/** Why an automatic message did not reach the customer. */
export const MESSAGE_FAILURES = [
  /** The number has no WhatsApp, or cannot take messages. */
  'unreachable',
  /** The store's WhatsApp is not linked, or its link was cut. */
  'notConnected',
  /** The month's limit is used up. */
  'limit',
  /** The WhatsApp account's bill was not paid. */
  'payment',
  /** WhatsApp never said whether it arrived. */
  'noAnswer',
  /** WhatsApp refused it for another reason. */
  'refused',
] as const;
export type MessageFailure = (typeof MESSAGE_FAILURES)[number];

/** Typed digits as a late limit within the allowed range; null when empty or out of range. */
export function parseLateDays(text: string): number | null {
  if (text === '') return null;
  const days = Number(text);
  return days >= 1 && days <= MAX_LATE_DAYS ? days : null;
}

/**
 * Days after a phone was ready when its customer is due a reminder to collect it (owner decision,
 * 2026-11-28), until the store sets its own. Up to three, each counted in whole store days.
 */
export const DEFAULT_PICKUP_REMINDER_DAYS: readonly number[] = [3, 14, 30];
export const MAX_PICKUP_REMINDERS = 3;
/** Days after pickup when a review is asked for, once the store has a review link. */
export const DEFAULT_REVIEW_DAYS = 3;
export const MAX_REVIEW_DAYS = 30;
/** A review not asked within this many days of falling due is let go: late asks annoy. */
export const REVIEW_WINDOW_DAYS = 14;
export const MAX_REVIEW_LINK = 500;
/**
 * Follow-ups after pickup (owner decision 2026-12-16): the customer is told this many store days
 * before the warranty ends, and asked how the phone is doing this many days after pickup. Either
 * one not sent within `REVIEW_WINDOW_DAYS` of falling due is let go, like a late review ask.
 */
export const WARRANTY_NOTICE_DAYS = 3;
export const CHECK_IN_DAYS = 90;

/** Handover evidence slots. */
/**
 * How long after the first handover an owner may still take it back: the same working day's
 * mistake, not a way to bring back a phone that went home weeks ago.
 */
export const HANDOVER_UNDO_WINDOW_MS = 24 * 60 * 60 * 1000;

/** `signaturePaper` is the photo of the paper a signature was taken from. */
export const HANDOVER_PHOTO_SLOTS = ['handover', 'signature', 'signaturePaper'] as const;

/** The photo of a phone as it left for repair elsewhere: one per trip, keyed by its media id. */
export const SENT_OUT_PHOTO_PREFIX = 'sentOut';
export function sentOutPhotoSlot(mediaId: string): string {
  return `${SENT_OUT_PHOTO_PREFIX}:${mediaId}`;
}

/** The photo of a released phone, as the owner let it go. */
export const RELEASE_PHOTO_SLOT = 'released';
/** The customer's signature giving a phone up to the shop, on the same release. */
export const RELEASE_SIGNATURE_SLOT = 'released_signature';
/** The photo of the paper they signed, when it was on paper. */
export const RELEASE_SIGNATURE_PAPER_SLOT = 'released_signature_paper';

/** The largest rupiah amount one price line may carry, either way. */
export const MAX_LINE_AMOUNT = 1_000_000_000_000;

export const QUOTE_LINE_KINDS = ['part', 'labour', 'adjustment', 'discount'] as const;
export type QuoteLineKind = (typeof QUOTE_LINE_KINDS)[number];

/**
 * `intake` lines are the price the customer left with; `applied` lines are later changes that count
 * toward the total; `proposed` lines are a technician's suggestion awaiting the cashier; `declined`
 * proposals stay visible but never count.
 */
/** How many prices a customer may be offered to pick one from. */
export const PRICE_CHOICES_MIN = 2;
export const PRICE_CHOICES_MAX = 3;

export const QUOTE_LINE_STATUSES = ['intake', 'applied', 'proposed', 'declined'] as const;
export type QuoteLineStatus = (typeof QUOTE_LINE_STATUSES)[number];

export const CHECKLIST_STATES = ['ok', 'issue', 'not_checked'] as const;

/** A handover line is a check from the owner's list, or an accessory left at intake. */
export const HANDOVER_CHECK_KINDS = ['check', 'accessory'] as const;
export type ChecklistState = (typeof CHECKLIST_STATES)[number];

/** The ops that end a servisan as cancelled: an owner's cancel, and its technician giving up on it. */
export const CANCEL_KINDS: readonly string[] = [
  REPAIR_OP.ticketCancelled,
  REPAIR_OP.unrepairableMarked,
];

/** Why a phone cannot be repaired. A customer who only changes their mind is a cancel instead. */
export const UNREPAIRABLE_REASONS = zUnrepairableReason.options;
export type UnrepairableReason = (typeof UNREPAIRABLE_REASONS)[number];

/** Conflict keys: two devices changing a ticket's outcome or location without seeing each other. */
/** How long a note on a customer may be typed. */
export const CUSTOMER_NOTE_TYPED_MAX = 500;
/** What one may hold: joining records puts their notes together, and nothing said is cut off. */
export const CUSTOMER_NOTE_MAX = 4000;

export const REPAIR_CONFLICT_KEY = {
  outcome: 'repair_ticket.outcome',
  location: 'repair_ticket.location',
  technician: 'repair_ticket.technician',
  customer: 'repair_customer.details',
  downPayment: 'repair_ticket.down_payment',
  repairTypes: 'repair_ticket.repair_types',
  details: 'repair_ticket.details',
  /** Not two devices: the server flags a servisan's first price set below the list's. */
  belowList: 'repair_ticket.below_list',
  /** Not two devices: the server flags a priced servisan finished with no repair type. */
  noRepairType: 'repair_ticket.no_repair_type',
  /** Not two devices: the server flags a cancel charging less than its record shows. */
  cancelFeeLow: 'repair_ticket.cancel_fee_low',
  /** Not two devices: every servisan a technician gave up on as beyond repair waits for an owner. */
  unrepairable: 'repair_ticket.unrepairable',
  /** Not two devices: the server flags an accessory taken off intake's list. */
  accessoryRemoved: 'repair_ticket.accessory_removed',
  /** Not two devices: a warranty claim made in time that reached the server after it ended. */
  claimArrivedLate: 'repair_ticket.claim_arrived_late',
  /** Not two devices: a claim blamed on a failed part that nobody put into Rusak. */
  claimPartMissing: 'repair_ticket.claim_part_missing',
  /** Not two devices: every phone the shop damaged waits for an owner. */
  shopDamage: 'repair_ticket.shop_damage',
  /** Not two devices: a part taken offline for a servisan another device had cancelled meanwhile. */
  partAfterCancel: 'repair_ticket.part_after_cancel',
  /** Another store's phone taken in offline after that store recorded it back or lost: its refusal's key. */
  storeJobTakenBack: 'repair.refusal.storeJobTakenBack',
  /** Not two devices: the server's look at the handover photo saw another phone than intake's. */
  handoverOtherPhone: 'repair_ticket.handover_other_phone',
  /** Not two devices: the handover photo shows damage the intake photo does not. */
  handoverNewDamage: 'repair_ticket.handover_new_damage',
} as const;

/** The servisan decisions an owner may hand out through an approval request (approval-kinds.ts). */
export const REPAIR_APPROVAL_KIND = {
  discount: 'repair.discount',
  /** A mistyped price put right to a lower one, counted as a discount is (Koreksi harga). */
  correctPrice: 'repair.correctPrice',
  cancel: 'repair.cancel',
  /** A permit: the phone may leave unpaid, up to the amount approved (Bayar nanti). */
  payLater: 'repair.payLater',
  downPayment: 'repair.downPayment',
  /** A cancelled servisan's fee lowered before anything is charged (Ubah biaya). */
  cancelFee: 'repair.cancelFee',
  /** The same once it is charged: the bill comes down to the fee, counted as a refund is. */
  cancelFeeCharged: 'repair.cancelFeeCharged',
  /** A permit: a repaired phone at Rp 0 may go home free (Serah terima gratis). */
  freeHandover: 'repair.freeHandover',
  /** A handover taken back by a manager, when the bill is beyond their cancel limit. */
  undoHandover: 'repair.undoHandover',
} as const;

/** Longest closing text a sale receipt prints: about 16 lines on a 58 mm roll. */
export const MAX_RECEIPT_NOTE = 500;

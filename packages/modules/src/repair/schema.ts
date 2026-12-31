// The dialect-neutral shape the `repair` appliers and queries are typed against, as `notes` does
// (see notes/schema.ts): JS types both SQLite and Postgres agree on, cast to each engine's
// generated DB once at registration. No boolean columns — 0/1 integers or text enums instead,
// because op-sqlite refuses boolean binds. Times are ms epoch integers; money is integer IDR.
//
// Column order is the DDL order in both migrations and the manifest (the convergence oracle
// digests in that order).

export interface RepairCustomersTable {
  id: string;
  tenantId: string;
  storeId: string;
  /** Encrypted at rest on the device. */
  name: string;
  /** Encrypted at rest on the device. Optional: customers are never forced to give a number. */
  phone: string | null;
  createdBy: string;
  createdAt: number;
  updatedBy: string;
  updatedAt: number;
  /** The record this one was joined into: the same customer, recorded twice. Null when it stands. */
  joinedInto: string | null;
  /** The record it was joined into before the two were separated again. */
  separatedFrom: string | null;
  /** What the staff keep in mind about them. Encrypted at rest on the device. */
  note: string | null;
}

export interface RepairTicketsTable {
  id: string;
  tenantId: string;
  storeId: string;
  /** Human number printed on paper, e.g. `K7Q-0042` (ticket-number.ts). */
  ticketNumber: string;
  customerId: string;
  deviceBrand: string;
  deviceModel: string;
  deviceColor: string;
  deviceImei: string | null;
  /** Unlock code/pattern note. Encrypted at rest on the device. */
  devicePasscode: string | null;
  complaint: string;
  intakeNotes: string;
  /** JSON array of `{ item, label?, state, note }` (no `label` before intake lists were editable). */
  checklistJson: string;
  /** JSON array of `{ item, label }`, or of plain item ids before intake lists were editable. */
  peripheralsJson: string;
  estimatedReadyAt: number | null;
  outcome: string;
  /** Why the outcome is what it is: waiting-for-parts note, cancel reason, repair note. */
  outcomeNote: string | null;
  location: string;
  technicianId: string | null;
  /** Integer IDR: intake lines + applied changes. Proposed/declined lines never count. */
  quoteTotal: number;
  createdBy: string;
  createdAt: number;
  updatedAt: number;
  returnedBy: string | null;
  returnedAt: number | null;
  /**
   * JSON array of `{ slot, label }`: the intake photo angles asked for, in order, as named then.
   * Null for a ticket opened before the list was editable, which has the six default angles.
   */
  intakePhotosJson: string | null;
  /**
   * Integer IDR the customer pays for a cancelled servisan, and the store's fee in force when it was
   * cancelled. Null when not cancelled, or cancelled before fees existed (nothing was charged then).
   */
  cancelFee: number | null;
  cancelStandardFee: number | null;
  /** Why its technician could not repair it (an `UnrepairableReason`); null on any other. */
  unrepairableReason: string | null;
  cancelledBy: string | null;
  cancelledAt: number | null;
  /** Integer IDR the customer paid up front; null when nothing was. Not a cash ledger. */
  downPayment: number | null;
  downPaymentBy: string | null;
  downPaymentAt: number | null;
  /**
   * When the phone was last ready to collect: marked repaired, or cancelled. Null while it is being
   * worked on (a reopen clears it). A phone still in the store long after this is flagged.
   */
  /** JSON array of the repair types, as recorded: `{ item, label, warrantyDays, needsVideo }`. */
  repairTypesJson: string;
  /** The servisan this one is a warranty claim on; null for an ordinary servisan. */
  claimOfTicketId: string | null;
  readyAt: number | null;
  /** The customer's status link code (status-link.ts); null before the servisan has one. */
  statusCode: string | null;
  /**
   * Who has the phone while it is out of the store for repair, their number, since when and who sent
   * it; all null while it is in the store.
   */
  outTo: string | null;
  outPhone: string | null;
  outAt: number | null;
  outBy: string | null;
}

export interface RepairQuoteLinesTable {
  id: string;
  tenantId: string;
  storeId: string;
  ticketId: string;
  kind: string;
  description: string;
  /** Signed integer IDR (discounts negative). */
  amount: number;
  status: string;
  reason: string | null;
  /** 1 = the customer agreed to this change, 0 = applied without agreement, null = intake/proposal. */
  customerAgreed: number | null;
  createdBy: string;
  createdAt: number;
  decidedBy: string | null;
  decidedAt: number | null;
  decisionNote: string | null;
  /** When the customer was asked about this change by a message; null while nobody asked. */
  askedAt: number | null;
  /** Why the automatic message about it did not reach them, until they are asked another way. */
  askFailed: string | null;
  /** What it was agreed at before it was corrected; null while it never was. */
  typedAmount: number | null;
  /** All that corrections took off it, which a discount limit counts; null while none did. */
  loweredBy: number | null;
  /** The offer it is one of, when the customer picks one of a few prices; null for any other line. */
  choiceId: string | null;
}

export interface RepairTicketPhotosTable {
  ticketId: string;
  slot: string;
  tenantId: string;
  storeId: string;
  mediaId: string;
  /** The signed hash from the op payload, so a pulled ticket can verify downloaded bytes. */
  mediaSha256: string;
  mediaMime: string;
  capturedAt: number;
  addedBy: string;
  addedAt: number;
}

export interface RepairTicketEventsTable {
  /** = the op id. */
  id: string;
  tenantId: string;
  storeId: string;
  ticketId: string;
  /** The op type. */
  kind: string;
  actorId: string;
  at: number;
  /** JSON object with the event's details (note, reason, technician, amount…). */
  detailJson: string;
}

/** The franchise's intake option lists (intake-options.ts), one row per list. */
export interface RepairIntakeOptionsTable {
  tenantId: string;
  list: string;
  /** JSON array of `{ id, label }`, in the order the counter sees them. */
  itemsJson: string;
  updatedBy: string;
  updatedAt: number;
}

/** The intake options one store hides, one row per list. */
export interface RepairStoreIntakeOptionsTable {
  storeId: string;
  list: string;
  tenantId: string;
  /** JSON array of option ids. */
  hiddenJson: string;
  updatedBy: string;
  updatedAt: number;
}

/** One store's cancellation fees, integer IDR. A store that never set them charges nothing. */
export interface RepairStoreCancelFeesTable {
  storeId: string;
  tenantId: string;
  /** Before any work started on the phone. */
  beforeWork: number;
  /** Once a technician has started work on it. */
  afterWork: number;
  unrepairable: number;
  updatedBy: string;
  updatedAt: number;
}

/** What one store's slips print at the top and in their terms. A store that never set it prints its own name only. */
export interface RepairStorePrintSettingsTable {
  storeId: string;
  tenantId: string;
  /** The business name printed in large type; null prints the store's name. */
  name: string | null;
  address: string;
  phone: string;
  logoMediaId: string | null;
  logoSha256: string | null;
  logoMime: string | null;
  /** 1 = the dot-matrix prints the logo too (slow, so off unless the owner turns it on). */
  logoOnDotMatrix: number;
  /** One term per line; null prints the app's default terms. */
  intakeTerms: string | null;
  handoverTerms: string | null;
  /** The closing text of the store's sale receipts; null prints the app's thanks. */
  receiptNote: string | null;
  updatedBy: string;
  updatedAt: number;
}

/** After how many days one store flags a phone nobody collected. A store that never set it uses 30. */
export interface RepairStoreUncollectedTable {
  storeId: string;
  tenantId: string;
  days: number;
  updatedBy: string;
  updatedAt: number;
}

/** After how many days one store's unfinished servisan is late. A store that never set it uses 3. */
export interface RepairStoreLateTable {
  storeId: string;
  tenantId: string;
  days: number;
  updatedBy: string;
  updatedAt: number;
}

/** One check of the phones in the store: who walked the shelves, when, and what they found. */
export interface RepairPhoneChecksTable {
  id: string;
  tenantId: string;
  storeId: string;
  checkedBy: string;
  checkedAt: number;
  found: number;
  missing: number;
  /** 1 for a walk along the shelves, 0 for a lone "found it". */
  shelf: number;
}

/**
 * One phone a check named: found on the shelf (1) or not (0). `checkedAt` is the check's, so the
 * latest word on a phone is read without a join.
 */
export interface RepairPhoneCheckItemsTable {
  checkId: string;
  ticketId: string;
  tenantId: string;
  storeId: string;
  found: number;
  checkedAt: number;
}

/** A phone a check found that has no servisan: a photo of it, or what it is, or both. */
export interface RepairUnlistedPhonesTable {
  id: string;
  tenantId: string;
  storeId: string;
  what: string | null;
  mediaId: string | null;
  mediaSha256: string | null;
  mediaMime: string | null;
  foundBy: string;
  foundAt: number;
}

/**
 * One row of the business's price list: what a repair type costs on the phones it names, in one
 * part grade. A removed row stays (removed = 1) so a row saved again keeps its id.
 */
export interface RepairPricesTable {
  id: string;
  tenantId: string;
  /** The repair type's id in the owner's list. */
  repairType: string;
  /** The part grade's id on the owner's `grades` list; null when the row names none. */
  grade: string | null;
  /** Integer IDR. */
  amount: number;
  /** JSON array of `{ brand, model }`, as picked. */
  modelsJson: string;
  removed: number;
  createdAt: number;
  updatedBy: string;
  updatedAt: number;
}

/**
 * The ways a price row's phones may be written (`storedCatalogKeys`), one row each, so a servisan's
 * phone finds its prices by an index instead of reading the whole list.
 */
export interface RepairPriceModelsTable {
  priceId: string;
  modelKey: string;
  tenantId: string;
}

/** What one store charges for a row of the list instead of the list's price. */
export interface RepairStorePricesTable {
  storeId: string;
  priceId: string;
  tenantId: string;
  amount: number;
  updatedBy: string;
  updatedAt: number;
}

/** The lowest margin the owner wants the list's prices to keep, whole percent; null checks none. */
export interface RepairPriceMarginTable {
  tenantId: string;
  percent: number | null;
  updatedBy: string;
  updatedAt: number;
}

/**
 * A price row's margin check as the owner set it: the part to watch when it is not the one learned
 * from past servisan (`itemId`), and the part cost the row's price was last kept at (`keptCost`),
 * so only a further rise asks again.
 */
export interface RepairPricePartsTable {
  priceId: string;
  tenantId: string;
  itemId: string | null;
  keptCost: number | null;
  updatedBy: string;
  updatedAt: number;
}

/** When one store reminds customers. A store that never set it reminds at 3, 14 and 30 days. */
export interface RepairStoreRemindersTable {
  storeId: string;
  tenantId: string;
  /** The days after a phone was ready when a pickup reminder is due, as a JSON array. */
  pickupDaysJson: string;
  /** Days after pickup when a review is asked for. */
  reviewDays: number;
  /** Where customers leave a review; null keeps the review ask off. */
  reviewLink: string | null;
  updatedBy: string;
  updatedAt: number;
}

/**
 * The phone catalog (client migration 8, server migration 0016). Not a repair projection: no op
 * writes it, the device downloads it (apps/mobile bootstrap/phone-catalog.ts). Repair reads it to
 * suggest models at intake (device-models.ts). The server's table has the same columns and more.
 */
export interface PhoneModelsTable {
  /** GSMArena's device number. */
  id: number;
  brand: string;
  /** Without the brand: `Galaxy A55`. */
  name: string;
  /** `phone`, `tablet` or `watch`. */
  kind: string;
  announcedYear: number | null;
  /** Comma-separated maker codes, '' when unknown. */
  modelCodes: string;
  /** Null when there is no photo to show. */
  photoSha256: string | null;
  /** The spec sheet as JSON text (`PhoneSpecs`, @bolusi/schemas). */
  specs: string;
  revision: number;
}

/** Which repair types each technician of one store takes; a technician not named takes every one. */
export interface RepairStoreSkillsTable {
  storeId: string;
  tenantId: string;
  /** JSON array of `{ userId, repairTypes }`, repair types by their ids on the owner's list. */
  skillsJson: string;
  updatedBy: string;
  updatedAt: number;
}

/** A servisan whose customer waits in the store for it: such work goes first in the queue. */
export interface RepairTicketWaitingTable {
  ticketId: string;
  tenantId: string;
  storeId: string;
  /** When the counter said the customer waits. */
  since: number;
  setBy: string;
}

/** A store's automatic WhatsApp: whether it sends, and its limit in rupiah a month. */
export interface RepairStoreMessagesTable {
  storeId: string;
  tenantId: string;
  /** 1 on, 0 off. */
  sends: number;
  monthlyLimit: number;
  updatedBy: string;
  updatedAt: number;
}

/** What a servisan's customer said about automatic WhatsApp messages, and how those went. */
export interface RepairTicketMessagesTable {
  ticketId: string;
  tenantId: string;
  storeId: string;
  /** 1 yes, 0 no; null while nobody asked. */
  agreed: number | null;
  /**
   * The last message to collect the phone that did not reach them, until they are told another
   * way. One about a price is kept on its lines (`RepairQuoteLinesTable.askFailed`).
   */
  failedReason: string | null;
  failedAt: number | null;
}

/** A customer coming with a phone at an agreed date and hour (`Janji servis`). */
export interface RepairBookingsTable {
  id: string;
  tenantId: string;
  storeId: string;
  /** Who comes, as told on the phone; they become a customer when the phone is taken in. */
  customerName: string;
  customerPhone: string | null;
  deviceBrand: string;
  deviceModel: string;
  /** JSON array of `{ item, label }`: the repairs asked for, as the list named them. */
  repairTypesJson: string;
  problem: string;
  /** The start of the booked hour. */
  slotAt: number;
  madeBy: string;
  madeAt: number;
  /** The latest reminder since the time was agreed. */
  remindedBy: string | null;
  remindedAt: number | null;
  cancelledBy: string | null;
  cancelledAt: number | null;
  /** The servisan it became when the customer came. */
  ticketId: string | null;
  arrivedAt: number | null;
  /** When the customer asked for it on the store's page; null for one the counter made. */
  requestedAt: number | null;
  /** The hour they asked for, whatever was proposed since. */
  requestedSlotAt: number | null;
  /** The store's latest ask to come at another time, which `slotAt` then holds. */
  proposedBy: string | null;
  proposedAt: number | null;
  confirmedBy: string | null;
  confirmedAt: number | null;
  /** The part from the store's Barang its repair needs, and the name it showed when picked. */
  partItemId: string | null;
  partName: string | null;
}

/** The web page where a store's customers ask for a booking; no code while it is off. */
export interface RepairBookingLinksTable {
  storeId: string;
  tenantId: string;
  code: string | null;
  nonce: string | null;
  setBy: string;
  setAt: number;
}

/** Each week of opening hours a store set, the latest in force. */
export interface RepairStoreHoursTable {
  id: string;
  tenantId: string;
  storeId: string;
  /** Seven days from Monday, each its opening and closing or null (@bolusi/schemas `zStoreWeek`). */
  weekJson: string;
  setBy: string;
  setAt: number;
}

/** Dates a store is closed, kept once cancelled. */
export interface RepairStoreClosuresTable {
  id: string;
  tenantId: string;
  storeId: string;
  fromDay: string;
  toDay: string;
  note: string | null;
  createdBy: string;
  createdAt: number;
  voidedBy: string | null;
  voidedAt: number | null;
}

/** One repair done by an outside technician: written when the phone comes back from them. */
export interface RepairOutsideJobsTable {
  /** The id of the op that took the phone back. */
  id: string;
  tenantId: string;
  storeId: string;
  ticketId: string;
  /** Who did it, as the phone was sent to them. */
  technician: string;
  backBy: string;
  backAt: number;
  /** Integer IDR they ask for it, 0 when nothing; null until someone knows. */
  price: number | null;
  /** The repair by another of the business's stores it is, whose own bill is the price. */
  storeJobId: string | null;
}

/** A phone one store sent to another of the business's to repair (store-jobs.ts). */
export interface RepairStoreJobsTable {
  id: string;
  tenantId: string;
  /** The store that sent it, whose customer it is. */
  storeId: string;
  /** The store that repairs it. */
  toStoreId: string;
  /** The first store's servisan, and what it told the other store of the phone. */
  ticketId: string | null;
  ticketNumber: string | null;
  deviceBrand: string | null;
  deviceModel: string | null;
  deviceColor: string | null;
  deviceImei: string | null;
  devicePasscode: string | null;
  complaint: string | null;
  note: string | null;
  sentBy: string | null;
  sentAt: number | null;
  /** The first store's earlier servisan this one claims the warranty of; null for a new repair. */
  claimOf: string | null;
  /** The servisan the other store opened for it. */
  takenTicketId: string | null;
  takenBy: string | null;
  takenAt: number | null;
  /** Integer IDR the other store's servisan came to; null until it gives the phone back. */
  price: number | null;
  /** Boolean 0/1: whether the other store repaired it. */
  repaired: number | null;
  returnedBy: string | null;
  returnedAt: number | null;
  /** When the other store recorded the phone lost (HP hilang); null while it did not. */
  lostAt: number | null;
  /** When the first store had it again. */
  closedBy: string | null;
  closedAt: number | null;
}

export interface RepairDatabase {
  phoneModels: PhoneModelsTable;
  repairCustomers: RepairCustomersTable;
  repairTickets: RepairTicketsTable;
  repairQuoteLines: RepairQuoteLinesTable;
  repairTicketPhotos: RepairTicketPhotosTable;
  repairTicketEvents: RepairTicketEventsTable;
  repairIntakeOptions: RepairIntakeOptionsTable;
  repairStoreIntakeOptions: RepairStoreIntakeOptionsTable;
  repairStoreCancelFees: RepairStoreCancelFeesTable;
  repairStorePrintSettings: RepairStorePrintSettingsTable;
  repairStoreUncollected: RepairStoreUncollectedTable;
  repairPrices: RepairPricesTable;
  repairPriceModels: RepairPriceModelsTable;
  repairStorePrices: RepairStorePricesTable;
  repairPriceMargin: RepairPriceMarginTable;
  repairPriceParts: RepairPricePartsTable;
  repairPhoneChecks: RepairPhoneChecksTable;
  repairPhoneCheckItems: RepairPhoneCheckItemsTable;
  repairUnlistedPhones: RepairUnlistedPhonesTable;
  repairStoreReminders: RepairStoreRemindersTable;
  repairStoreLate: RepairStoreLateTable;
  repairStoreSkills: RepairStoreSkillsTable;
  repairTicketWaiting: RepairTicketWaitingTable;
  repairStoreMessages: RepairStoreMessagesTable;
  repairTicketMessages: RepairTicketMessagesTable;
  repairBookings: RepairBookingsTable;
  repairBookingLinks: RepairBookingLinksTable;
  repairStoreHours: RepairStoreHoursTable;
  repairStoreClosures: RepairStoreClosuresTable;
  repairOutsideJobs: RepairOutsideJobsTable;
  repairStoreJobs: RepairStoreJobsTable;
}

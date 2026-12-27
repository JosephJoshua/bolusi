// The servisan's state machine: which step its state allows, and why not. One table, read by the
// server's rules (rules.ts `requireStep`) and by every screen that offers a step (flows.ts
// `ticketActions`, `staleStep`), so a button is offered exactly when the rule would take it.
//
// Only the record's own facts live here. Who may take a step (permissions, limits, the holder) and
// what lives in other records (photos, the ledger, approvals) stay with the rule and the abilities.
import {
  HANDOVER_UNDO_WINDOW_MS,
  IN_PROGRESS_OUTCOMES,
  type DeviceLocation,
  type RepairOutcome,
} from './constants.js';
import type { RepairRefusal } from './rules.js';

/** Where a servisan stands: what happened to the repair and where the phone is. */
export interface TicketStanding {
  readonly outcome: RepairOutcome;
  readonly location: DeviceLocation;
  /** Since when the phone is out of the store for repair elsewhere; null while it is here. */
  readonly outAt: number | null;
}

/** A servisan's standing as a row stores it: the columns hold only the machine's values. */
export function standingOf(row: {
  readonly outcome: string;
  readonly location: string;
  readonly outAt: number | string | null;
}): TicketStanding {
  return {
    outcome: row.outcome as RepairOutcome,
    location: row.location as DeviceLocation,
    outAt: row.outAt === null ? null : Number(row.outAt),
  };
}

/** When it was first handed over; kept when a handover is taken back. */
interface HandedOver {
  readonly returnedAt: number | null;
}

/** A step and the facts beyond its standing that decide it. */
export interface TicketStepFacts {
  /** Ditunggu di toko: the customer waits for the phone while it is worked on. */
  readonly waiting: TicketStanding;
  /** Ubah estimasi: the day it was promised for, until it is finished. */
  readonly readyBy: TicketStanding;
  /** Catat risiko: agreed before the work is done, not explained away after it. */
  readonly risks: TicketStanding;
  /** Tulis catatan, for whoever has the phone next. */
  readonly note: TicketStanding;
  /** Rusak oleh toko: until the phone is out of the store's hands. */
  readonly shopDamage: TicketStanding;
  /** Ambil: take it to work on. */
  readonly claim: TicketStanding;
  /** Ganti teknisi. */
  readonly assign: TicketStanding;
  /** Mulai, Lanjut, or Buka after a repair: work (re)starts. */
  readonly start: TicketStanding;
  /** Tunggu sparepart. */
  readonly pause: TicketStanding;
  /** Selesai. */
  readonly finish: TicketStanding;
  /** Tidak bisa diperbaiki: only once work has started, so someone has looked inside. */
  readonly giveUp: TicketStanding & HandedOver;
  /** Why a claim's phone came back, put right once it is finished. */
  readonly claimReason: TicketStanding & { readonly claimOfTicketId: string | null };
  /** Work photos: before ones come with a (re)start, after ones with Selesai or giving up. */
  readonly photos: TicketStanding & { readonly stage: 'before' | 'after' };
  /** Ubah harga, usul harga, and deciding a proposal. */
  readonly price: TicketStanding;
  /** Jenis perbaikan: never on a warranty claim, whose types and warranty are its servisan's. */
  readonly repairTypes: TicketStanding & { readonly claimOfTicketId: string | null };
  /** DP taken at the counter. */
  readonly downPayment: TicketStanding;
  /** An owner's correction of a recorded DP. */
  readonly correctDownPayment: TicketStanding;
  /** Batalkan (the undo toast): a status or technician change taken back. */
  readonly undo: TicketStanding;
  /** Ubah data: intake's record put right. */
  readonly correct: TicketStanding;
  /** Batalkan servisan. */
  readonly cancel: TicketStanding & HandedOver;
  /** Serah terima. */
  readonly handover: TicketStanding & { readonly pendingProposals: number };
  /** The handover slip (the customer's bill and receipt). */
  readonly handoverSlip: TicketStanding;
  /** Ya/Tidak to automatic WhatsApp messages about it. */
  readonly agreeMessages: TicketStanding;
  /** Asking the customer about a waiting price. */
  readonly askPrice: TicketStanding & { readonly pendingProposals: number };
  /** A reminder to collect. */
  readonly remindPickup: TicketStanding;
  /** Asking for a review. */
  readonly askReview: TicketStanding;
  /** A warranty or after-repair follow-up: a repaired phone that went home, never a claim. */
  readonly followUp: TicketStanding & { readonly claimOfTicketId: string | null };
  /** Batalkan serah terima, at `at`. */
  readonly undoHandover: TicketStanding &
    HandedOver & { readonly at: number; readonly claimed: boolean };
  /** Ubah biaya batal. */
  readonly cancelFee: TicketStanding;
  /** Buka lagi. */
  readonly reopenCancelled: TicketStanding & HandedOver;
  /**
   * Lepas HP: finished before `waitedFrom` (the store's not-collected line), and a customer's own
   * phone: one another store sent (`forStore`) goes back to that store, or is recorded lost.
   * One its customer gave to the shop waits for nothing (`releasableFrom`).
   */
  readonly release: TicketStanding & {
    readonly forStore: object | null;
    readonly readyAt: number | null;
    readonly waitedFrom: number;
  };
  /** Servis di luar: the phone leaves for someone else to repair. */
  readonly sendOut: TicketStanding;
  /** The phone sent out is back. */
  readonly takeBack: TicketStanding;
  /** Taking parts out of the phone into stock: only once the shop may keep it. */
  readonly salvage: Pick<TicketStanding, 'location'>;
  /** HP hilang. */
  readonly markLost: TicketStanding;
}

export type TicketStepName = keyof TicketStepFacts;

/** Why a step is refused: the reason the person reads, and a line for the log. */
export interface StepRefusal {
  readonly reason: RepairRefusal;
  readonly why: string;
}

/** Why a servisan in `outcome` cannot take a step that needs another: its state, in their words. */
const OUTCOME_REFUSAL: Readonly<Record<RepairOutcome, RepairRefusal>> = {
  received: 'notStarted',
  in_repair: 'inRepair',
  waiting_for_parts: 'waitingForParts',
  repaired: 'repaired',
  cancelled: 'cancelled',
};

/** Lepas HP and HP hilang are final: nothing about the servisan, its fee or its money changes. */
function closed(ticket: TicketStanding): StepRefusal | null {
  if (ticket.location === 'released') return { reason: 'released', why: 'the phone was released' };
  if (ticket.location === 'lost') return { reason: 'lost', why: 'the phone was lost' };
  return null;
}

/** A phone still in the store: not handed back, let go of or lost. */
function inStore(ticket: TicketStanding): StepRefusal | null {
  if (ticket.location === 'returned') {
    return { reason: 'returned', why: 'the device has already been returned' };
  }
  return closed(ticket);
}

/** In someone's hands here: not out for repair elsewhere, so it can be worked on or closed. */
function atHand(ticket: TicketStanding): StepRefusal | null {
  return ticket.outAt === null ? null : { reason: 'outside', why: 'the phone is out for repair' };
}

/** Still being worked on: in the store and not cancelled. */
export function servisanOpen(ticket: TicketStanding): boolean {
  return open(ticket) === null;
}

function open(ticket: TicketStanding): StepRefusal | null {
  const away = inStore(ticket);
  if (away !== null) return away;
  if (ticket.outcome === 'cancelled')
    return { reason: 'cancelled', why: 'the ticket is cancelled' };
  return null;
}

/** Open, and in one of `allowed`. */
function openIn(ticket: TicketStanding, allowed: readonly RepairOutcome[]): StepRefusal | null {
  const shut = open(ticket);
  if (shut !== null) return shut;
  if (allowed.includes(ticket.outcome)) return null;
  return { reason: OUTCOME_REFUSAL[ticket.outcome], why: `not allowed while ${ticket.outcome}` };
}

/** Ready to collect: repaired or cancelled, still in the store. */
export function readyToCollect(ticket: TicketStanding): boolean {
  return waitingPickup(ticket) === null;
}

function waitingPickup(ticket: TicketStanding): StepRefusal | null {
  const away = inStore(ticket) ?? atHand(ticket);
  if (away !== null) return away;
  if (finished(ticket)) return null;
  return { reason: 'notFinished', why: 'repair is not finished' };
}

function finished(ticket: Pick<TicketStanding, 'outcome'>): boolean {
  return ticket.outcome === 'repaired' || ticket.outcome === 'cancelled';
}

function cancelled(ticket: TicketStanding): StepRefusal | null {
  return ticket.outcome === 'cancelled'
    ? null
    : { reason: 'notCancelled', why: 'the servisan is not cancelled' };
}

/** The outcomes work can be (re)started from: new, paused, or reopened after a repair. */
const STARTABLE: readonly RepairOutcome[] = ['received', 'waiting_for_parts', 'repaired'];

const GUARDS: {
  readonly [S in TicketStepName]: (facts: TicketStepFacts[S]) => StepRefusal | null;
} = {
  // A finished phone waits for its customer by the not-collected clock, not the queue.
  waiting: (t) => openIn(t, IN_PROGRESS_OUTCOMES),
  readyBy: (t) => openIn(t, IN_PROGRESS_OUTCOMES),
  risks: (t) => openIn(t, IN_PROGRESS_OUTCOMES),
  note: inStore,
  shopDamage: inStore,
  claim: (t) => open(t) ?? atHand(t),
  assign: open,
  start: (t) => openIn(t, STARTABLE) ?? atHand(t),
  pause: (t) => openIn(t, ['received', 'in_repair']) ?? atHand(t),
  finish: (t) => openIn(t, ['in_repair']) ?? atHand(t),
  // Waiting for a part counts: the part may turn out not to exist.
  giveUp: (t) =>
    openIn(t, ['in_repair', 'waiting_for_parts']) ??
    atHand(t) ??
    (t.returnedAt === null
      ? null
      : { reason: 'handedOverBefore', why: 'it was handed over before' }),
  // Whether the phone is still here or gone home: a wrong reason is often found later.
  claimReason: (t) =>
    closed(t) ??
    (t.claimOfTicketId === null
      ? { reason: 'claimReasonOnlyClaim', why: 'not a warranty claim' }
      : t.outcome === 'repaired'
        ? null
        : { reason: 'notFinished', why: `not allowed while ${t.outcome}` }),
  photos: (t) =>
    openIn(t, t.stage === 'before' ? STARTABLE : ['in_repair', 'waiting_for_parts']) ?? atHand(t),
  price: open,
  repairTypes: (t) =>
    open(t) ??
    (t.claimOfTicketId === null
      ? null
      : { reason: 'claimWithTypes', why: 'a claim with repair types' }),
  downPayment: open,
  correctDownPayment: closed,
  undo: open,
  correct: inStore,
  // A handover taken back was charged and paid for: it goes home again, it is not cancelled.
  // One out for repair comes back first, so a cancelled phone is always here to hand back.
  cancel: (t) =>
    open(t) ??
    atHand(t) ??
    (t.returnedAt === null
      ? null
      : { reason: 'handedOverBefore', why: 'it was handed over before' }),
  // Undecided proposals could change what a repaired phone costs; on a cancelled one they can no
  // longer be decided, so they do not keep the phone in the store.
  handover: (t) =>
    waitingPickup(t) ??
    (t.outcome === 'repaired' && t.pendingProposals > 0
      ? { reason: 'priceChangesPending', why: 'price proposals are undecided' }
      : null),
  // A phone let go of or lost never goes back to its customer, and the repair is not charged.
  handoverSlip: (t) =>
    closed(t) ??
    (t.location === 'returned' || finished(t)
      ? null
      : { reason: 'notFinished', why: 'not ready to hand over' }),
  agreeMessages: inStore,
  askPrice: (t) =>
    open(t) ??
    (t.pendingProposals > 0
      ? null
      : { reason: 'priceChangeNotFound', why: 'no price waits for the customer' }),
  remindPickup: waitingPickup,
  askReview: (t) => {
    if (t.location !== 'returned') {
      return { reason: 'notReturned', why: 'the phone has not been handed over' };
    }
    if (t.outcome !== 'repaired')
      return { reason: OUTCOME_REFUSAL[t.outcome], why: 'not repaired' };
    return null;
  },
  followUp: (t) =>
    GUARDS.askReview(t) ??
    (t.claimOfTicketId === null
      ? null
      : { reason: 'claimNoFollowUp', why: 'a warranty claim is not followed up' }),
  // Counted from the first handover, so taking it back again and again never stretches it; a
  // warranty claim already counts from this pickup.
  undoHandover: (t) => {
    if (t.location !== 'returned') {
      return { reason: 'notReturned', why: 'the phone has not been handed over' };
    }
    if (t.returnedAt === null || t.at - t.returnedAt > HANDOVER_UNDO_WINDOW_MS) {
      return { reason: 'undoTooLate', why: 'the handover was too long ago' };
    }
    if (t.claimed) return { reason: 'handoverHasClaim', why: 'a warranty claim names it' };
    return null;
  },
  // What a cancel costs stays the canceller's to put right, before pickup or after.
  cancelFee: (t) => closed(t) ?? cancelled(t),
  // Taking a cancel back while the phone is here and was never handed over.
  reopenCancelled: (t) =>
    inStore(t) ??
    cancelled(t) ??
    (t.returnedAt === null
      ? null
      : { reason: 'handedOverBefore', why: 'it was handed over before' }),
  release: (t) =>
    waitingPickup(t) ??
    (t.forStore === null
      ? null
      : { reason: 'otherStorePhone', why: 'another store sent it here' }) ??
    (t.readyAt !== null && t.readyAt < t.waitedFrom
      ? null
      : { reason: 'notUncollected', why: 'not waited long enough' }),
  salvage: (t) =>
    t.location === 'released'
      ? null
      : { reason: 'phoneNotOurs', why: 'the phone was not let go of' },
  // A finished phone is reopened first: there is nothing left for anyone else to repair.
  sendOut: (t) => openIn(t, IN_PROGRESS_OUTCOMES) ?? atHand(t),
  takeBack: (t) =>
    open(t) ?? (t.outAt === null ? { reason: 'notOutside', why: 'the phone is here' } : null),
  // Whoever repairs it elsewhere may lose it too.
  markLost: inStore,
};

/** The time a phone must have been ready before to be let go: any, once its customer gave it up. */
export function releasableFrom(givenUp: boolean, uncollectedFrom: number): number {
  return givenUp ? Number.POSITIVE_INFINITY : uncollectedFrom;
}

/** Why the servisan's state refuses `step`, or null when its state allows it. */
export function stepRefusal<S extends TicketStepName>(
  step: S,
  facts: TicketStepFacts[S],
): StepRefusal | null {
  return GUARDS[step](facts);
}

/** Whether the servisan's state allows `step`. */
export function stepAllowed<S extends TicketStepName>(step: S, facts: TicketStepFacts[S]): boolean {
  return stepRefusal(step, facts) === null;
}

// A servisan's page as both the phone and the PC show it: which step an action opens, whether an
// open step still leads somewhere, what a price line and each photo are called. The apps only draw
// these, so the two never disagree on what a servisan offers.
import {
  formatDayTime,
  formatMoney,
  formatPhone,
  joinFactsWhole,
  keepNumbersWhole,
} from '@bolusi/i18n';
import type { ThumbnailRef } from '@bolusi/schemas';

import {
  HANDOVER_PHOTO_SLOTS,
  RELEASE_PHOTO_SLOT,
  RELEASE_SIGNATURE_PAPER_SLOT,
  RELEASE_SIGNATURE_SLOT,
  SENT_OUT_PHOTO_PREFIX,
  REPAIR_OP,
} from './constants.js';
import { customerMessageKind, type CustomerMessageKind } from './customer-message.js';
import {
  canSetRepairTypes,
  correctableLine,
  arrangeTicketActions,
  downPaymentStale,
  type DownPaymentMode,
  photoInSlot,
  photoThumbnailRef,
  pricesOpen,
  claimReasonStale,
  repairTypesStale,
  staleStep,
  ticketActions,
  warrantyClaimAction,
  workPhotos,
  type RepairAbilities,
  type StaleStep,
  type TicketAction,
  type TicketActionLayout,
  type TicketStep,
  otherPhone,
} from './flows.js';
import { tn, type RepairKey } from './i18n.js';
import { actionKey, optionLabel } from './labels.js';
import { choiceWaits } from './price-choices.js';
import type { QuoteLineRow, TicketDetailRow } from './queries.js';

/** What an action that runs in place, or a step that lands, says afterwards. */
export const TICKET_DONE_KEY: Partial<Record<TicketAction | 'before' | 'after', RepairKey>> = {
  claim: 'repair.done.claim',
  start: 'repair.done.start',
  resume: 'repair.done.start',
  reopen: 'repair.done.start',
  before: 'repair.done.start',
  handover: 'repair.desk.done.handover',
  markUnrepairable: 'repair.done.unrepairable',
};

/** What an action does on the servisan's page: open a step, or run in place. */
export type TicketMove =
  | { readonly kind: 'step'; readonly step: Exclude<TicketStep, { readonly lineId: string }> }
  | {
      readonly kind: 'step';
      readonly step: {
        readonly kind: 'proposal';
        readonly lineId: string;
        readonly line: QuoteLineRow;
      };
    }
  | { readonly kind: 'run'; readonly command: 'startWork' | 'claimTicket' }
  /** Nothing to decide: no proposed line is left. */
  | null;

export function ticketMove(action: TicketAction, row: TicketDetailRow): TicketMove {
  switch (action) {
    case 'decidePrice': {
      const line = row.quoteLines.find((candidate) => candidate.status === 'proposed');
      return line === undefined
        ? null
        : { kind: 'step', step: { kind: 'proposal', lineId: line.id, line } };
    }
    case 'start':
    case 'resume':
    case 'reopen':
      // The first start needs a before photo; a resume keeps the ones already taken.
      return workPhotos(row, 'before').length === 0
        ? { kind: 'step', step: { kind: 'before' } }
        : { kind: 'run', command: 'startWork' };
    case 'claim':
      return { kind: 'run', command: 'claimTicket' };
    case 'markRepaired':
      return { kind: 'step', step: { kind: 'after' } };
    case 'giveToShop':
      return { kind: 'step', step: { kind: 'release' } };
    case 'handover':
    case 'waitForParts':
    case 'markUnrepairable':
    case 'sendOut':
    case 'takeBack':
    case 'cancel':
    case 'undoHandover':
    case 'changeCancelFee':
    case 'release':
    case 'markLost':
    case 'reopenCancelled':
    case 'changeReadyBy':
    case 'agreeRisks':
    case 'shopDamage':
    case 'addNote':
    case 'logCall':
    case 'correctDetails':
    case 'assign':
    case 'changePrice':
    case 'proposePrice':
      return { kind: 'step', step: { kind: action } };
  }
}

/** What staff wrote for each other about the servisan, newest first, and who wrote it when. */
export function ticketNotes(
  ticket: Pick<TicketDetailRow, 'events'>,
): readonly { readonly id: string; readonly text: string; readonly meta: string }[] {
  return ticket.events
    .filter((event) => event.kind === REPAIR_OP.noteAdded)
    .map((event) => ({
      id: event.id,
      text: String(event.detail['note']),
      meta: [event.actorName, formatDayTime(event.at)].filter((part) => part !== null).join(' · '),
    }))
    .reverse();
}

/**
 * The last call to the customer, so nobody rings them twice: "Hari ini 14.00 · Tidak diangkat",
 * with the number rung when they have two.
 */
export function lastCall(ticket: Pick<TicketDetailRow, 'events' | 'location'>): string | null {
  if (ticket.location !== 'in_store') return null;
  const call = ticket.events.filter((event) => event.kind === REPAIR_OP.customerCalled).at(-1);
  return call === undefined
    ? null
    : joinFactsWhole([
        ...(otherPhone(ticket) === null
          ? []
          : [keepNumbersWhole(formatPhone(String(call.detail['called'])))]),
        formatDayTime(call.at),
        tn(call.detail['answered'] === true ? 'repair.call.answered' : 'repair.call.unanswered'),
      ]);
}

/** The steps a repair's "Jenis servisan" is asked before, while it has none. */
export type AfterRepairTypes = 'after' | 'handover';

/**
 * The step `next` when "Jenis servisan" is asked before it: Selesai, or the handover of a repair
 * finished without one, since the warranty comes from it and it cannot be set once the phone is
 * home. Null when it goes straight on: a claim follows its servisan, a cancelled one has no warranty.
 */
export function asksRepairTypes(
  next: TicketStep['kind'],
  ticket: Pick<
    TicketDetailRow,
    'location' | 'outAt' | 'outcome' | 'claimOfTicketId' | 'repairTypes' | 'quoteLines'
  >,
  can: Pick<RepairAbilities, 'intake' | 'work'>,
): AfterRepairTypes | null {
  if (next !== 'after' && next !== 'handover') return null;
  if (next === 'handover' && ticket.outcome !== 'repaired') return null;
  return ticket.claimOfTicketId === null &&
    ticket.repairTypes.length === 0 &&
    canSetRepairTypes(ticket, can)
    ? next
    : null;
}

/** A step open on the page, as far as staleness goes: the ticket's steps and the two money ones. */
export type OpenTicketStep =
  | TicketStep
  | { readonly kind: 'downPayment'; readonly mode: DownPaymentMode }
  | { readonly kind: 'repairTypes' }
  | { readonly kind: 'claimReason' }
  | { readonly kind: 'outsidePrice' }
  /** Steps that do not follow the servisan's state (printing, parts, approvals, money). */
  | {
      readonly kind:
        | 'print'
        | 'takePart'
        | 'takeFromPhone'
        | 'putBackPart'
        | 'approval'
        | 'refund'
        | 'reduce'
        | 'receive';
    };

/**
 * The ticket keeps reading live under an open step, so a change synced from another device while
 * the user fills the step in is caught here rather than as a refusal once they submit.
 */
export function openStepStale(
  step: OpenTicketStep | { readonly kind: 'none' },
  ticket: TicketDetailRow | undefined,
  can: RepairAbilities,
  userId: string,
  now: number,
  /** The store's not-collected days, as `ticketActions` takes them; null while not read. */
  uncollectedLimit: number | null,
): StaleStep | null {
  if (ticket === undefined) return null;
  switch (step.kind) {
    case 'none':
    case 'print':
    case 'takePart':
    case 'takeFromPhone':
    case 'putBackPart':
    case 'approval':
    case 'refund':
    case 'reduce':
    case 'receive':
    case 'outsidePrice':
      return null;
    case 'downPayment':
      return downPaymentStale(ticket, can, step.mode);
    case 'repairTypes':
      return repairTypesStale(ticket, can);
    case 'claimReason':
      return claimReasonStale(ticket, can);
    default:
      return staleStep(step, ticket, can, userId, now, uncollectedLimit);
  }
}

/** An action's button. The counter's "cancel" asks an owner to cancel. */
export function ticketActionLabel(
  action: TicketAction,
  can: RepairAbilities,
  technicianId: string | null,
  quoteLines: readonly QuoteLineRow[] = [],
): string {
  if (action === 'decidePrice' && choiceWaits(quoteLines)) return tn('repair.action.decideChoice');
  return action === 'cancel' && !can.cancel
    ? tn('repair.approval.askCancel')
    : tn(actionKey(action, technicianId));
}

/** Whether a price line still waits for the customer; on a closed servisan none does. */
export function lineWaits(
  line: Pick<QuoteLineRow, 'status'>,
  ticket: Pick<TicketDetailRow, 'outcome' | 'location'>,
): boolean {
  return line.status === 'proposed' && pricesOpen(ticket);
}

/** What a price line's status is, and why, under its amount. */
export function lineCaption(
  line: QuoteLineRow,
  ticket: Pick<TicketDetailRow, 'outcome' | 'location' | 'quoteLines'>,
): string {
  // One of a few prices offered: another of them was picked, or none yet.
  const otherPicked =
    line.choiceId !== null &&
    ticket.quoteLines.some((one) => one.choiceId === line.choiceId && one.status === 'applied');
  const status = tn(
    lineWaits(line, ticket)
      ? line.choiceId === null
        ? 'repair.price.status.proposed'
        : 'repair.price.status.choice'
      : line.status === 'declined'
        ? otherPicked
          ? 'repair.price.status.notPicked'
          : 'repair.price.status.declined'
        : line.customerAgreed === true
          ? 'repair.price.status.agreed'
          : 'repair.price.status.notAgreed',
  );
  return line.reason === null || line.reason === '' ? status : `${status} · ${line.reason}`;
}

/** Opens the correction of a servisan's price: the only one there is, or the choice of which. */
export function priceToCorrect(lines: readonly QuoteLineRow[]):
  | { readonly kind: 'pickPrice' }
  | {
      readonly kind: 'correctPrice';
      readonly lineId: string;
      readonly was: number;
      readonly line: QuoteLineRow;
    }
  | null {
  const [line, ...others] = lines.filter(correctableLine);
  if (line === undefined) return null;
  return others.length > 0
    ? { kind: 'pickPrice' }
    : { kind: 'correctPrice', lineId: line.id, was: line.amount, line };
}

/** What a corrected price was agreed at first: "Sebelumnya Rp 3.500.000"; null while it still is. */
export function correctedFrom(line: Pick<QuoteLineRow, 'amount' | 'typedAmount'>): string | null {
  return line.typedAmount === null || line.typedAmount === line.amount
    ? null
    : tn('repair.price.correctedFrom', { amount: formatMoney(line.typedAmount) });
}

export interface TicketPhoto {
  readonly key: string;
  /** Which shot it is, e.g. "Depan", "Sebelum 1". */
  readonly label: string;
  /** The group it belongs to, e.g. "Foto saat diterima". */
  readonly group: string;
  readonly ref: ThumbnailRef;
}

const HANDOVER_PHOTO_LABEL: Record<(typeof HANDOVER_PHOTO_SLOTS)[number], RepairKey> = {
  handover: 'repair.photo.handover',
  signature: 'repair.handover.signature',
  signaturePaper: 'repair.photo.signaturePaper',
};

const RELEASE_PHOTOS = [
  [RELEASE_PHOTO_SLOT, 'repair.photo.released'],
  [RELEASE_SIGNATURE_SLOT, 'repair.handover.signature'],
  [RELEASE_SIGNATURE_PAPER_SLOT, 'repair.photo.signaturePaper'],
] as const;

/**
 * Every photo on the ticket in the order it was taken: at intake (the angles the ticket asked for,
 * named as they were then), before, after, as it left for repair elsewhere, at handover, and as an owner let it go (Lepas HP).
 */
export function ticketPhotos(row: TicketDetailRow): TicketPhoto[] {
  const intake = row.intakePhotos.flatMap(({ slot, label }) => {
    const photo = photoInSlot(row, slot);
    return photo === null
      ? []
      : [
          {
            key: slot,
            label: optionLabel('photoAngles', { id: slot, label }),
            group: tn('repair.photo.intake'),
            photo,
          },
        ];
  });
  // Nothing was repaired: the photos after the work show what is broken.
  const broken = row.unrepairableReason !== null;
  const work = (['before', 'after'] as const).flatMap((stage) => {
    const [group, numbered] =
      stage === 'before'
        ? (['repair.photo.before', 'repair.photo.beforeN'] as const)
        : broken
          ? (['repair.photo.damage', 'repair.photo.damageN'] as const)
          : (['repair.photo.after', 'repair.photo.afterN'] as const);
    return workPhotos(row, stage).map((photo, index) => ({
      key: photo.slot,
      label: tn(numbered, { n: index + 1 }),
      group: tn(group),
      photo,
    }));
  });
  const sentOut = row.photos
    .filter((photo) => photo.slot.startsWith(`${SENT_OUT_PHOTO_PREFIX}:`))
    .map((photo) => ({
      key: photo.slot,
      label: tn('repair.photo.sentOut'),
      group: tn('repair.photo.sentOut'),
      photo,
    }));
  const handover = HANDOVER_PHOTO_SLOTS.flatMap((slot) => {
    const photo = photoInSlot(row, slot);
    return photo === null
      ? []
      : [
          {
            key: slot,
            label: tn(HANDOVER_PHOTO_LABEL[slot]),
            group: tn('repair.photo.handover'),
            photo,
          },
        ];
  });
  const released = RELEASE_PHOTOS.flatMap(([slot, label]) => {
    const photo = photoInSlot(row, slot);
    return photo === null
      ? []
      : [
          {
            key: slot,
            label: tn(label),
            group: tn('repair.photo.released'),
            photo,
          },
        ];
  });
  return [...intake, ...work, ...sentOut, ...handover, ...released].map(({ photo, ...rest }) => ({
    ...rest,
    ref: photoThumbnailRef(photo),
  }));
}

/** What the page offers on a servisan: its actions, laid out, the WhatsApp message and a claim. */
export interface TicketPageActions {
  readonly actions: readonly TicketAction[];
  /** The next step leads; a correction stays beside what it corrects (the price, the technician). */
  readonly layout: TicketActionLayout;
  readonly messageKind: CustomerMessageKind | null;
  /**
   * What the customer still has to hear because the automatic message about it failed
   * (`failedMessage`): offered beside that news, so `messageKind` is null then.
   */
  readonly untold: 'ready' | 'priceChange' | null;
  readonly claimAction: ReturnType<typeof warrantyClaimAction> | null;
}

export function ticketPageActions(
  ticket: TicketDetailRow | undefined,
  can: RepairAbilities,
  scope: {
    readonly userId: string;
    readonly now: number;
    readonly statusSite: string | null;
    /** Whether this page can start a claim's intake at all. */
    readonly offersClaim: boolean;
    /** The store's review link; null while it asks for no reviews. */
    readonly reviewLink?: string | null | undefined;
    /** The store's not-collected days, which Lepas HP waits for; null while not read. */
    readonly uncollectedLimit: number | null;
    /** The approval kinds asked about this servisan that wait for someone else's answer. */
    readonly waitingAsks?: readonly string[];
    /** Whoever holds it no longer repairs here, so it waits to be given out as if nobody did. */
    readonly holderLeft?: boolean;
  },
): TicketPageActions {
  if (ticket === undefined) {
    return {
      actions: [],
      layout: { next: null, alternative: null, more: [] },
      messageKind: null,
      untold: null,
      claimAction: null,
    };
  }
  const actions = ticketActions(
    ticket,
    can,
    scope.userId,
    scope.now,
    scope.uncollectedLimit,
    scope.waitingAsks,
  );
  const kind = customerMessageKind(ticket, can, scope.statusSite, scope.reviewLink ?? null);
  const untold =
    ticket.failedMessage !== null && (kind === 'ready' || kind === 'priceChange') ? kind : null;
  return {
    actions,
    layout: arrangeTicketActions(
      actions,
      scope.holderLeft === true ? { ...ticket, technicianId: null } : ticket,
      scope.userId,
    ),
    messageKind: untold === null ? kind : null,
    untold,
    claimAction: scope.offersClaim ? warrantyClaimAction(ticket, can, scope.now) : null,
  };
}

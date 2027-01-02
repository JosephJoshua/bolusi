// What the customer's status page says about a servisan (product-scope.md, "Customers follow their
// repair online"), worked out from what the server sends (`PublicRepairStatus`). Platform-free and
// in the current language, so the page only lays it out and a later app can show the same words.
//
// Written for the customer, not the counter: their phone is "HP-mu", the steps are what they wait
// for ("Sedang diperbaiki", "Siap diambil"), and nothing names staff or internal states.
import {
  formatDayInText,
  formatDayTime,
  formatDayTimeInText,
  formatMoney,
  formatShortDate,
  formatSignedMoney,
} from '@bolusi/i18n';
import { storeDayOf, type PublicRepairStatus, type RepairStatusStep } from '@bolusi/schemas';

import { storeWhatsAppNumber, whatsAppUrl } from '../shared/whatsapp.js';
import { tn, type RepairKey } from './i18n.js';
import { UNREPAIRABLE_REASONS } from './constants.js';
import { warrantyEnds } from './intake-options.js';
import { optionLabel, repairTypeLabel, unrepairableReasonLabel } from './labels.js';

// What the web page needs besides the view, so it loads this entry and not the whole module.
export { registerRepairCatalog, tn } from './i18n.js';
import { STATUS_PATH_PREFIX } from './status-link.js';
export { STATUS_PATH_PREFIX, displayStatusCode, normalizeStatusCode } from './status-link.js';

export type CustomerStatusTone = 'neutral' | 'warning' | 'success' | 'danger';

const STEP_KEY: Readonly<Record<RepairStatusStep, RepairKey>> = {
  received: 'repair.customerPage.step.received',
  in_repair: 'repair.customerPage.step.inRepair',
  waiting_for_parts: 'repair.customerPage.step.waitingForParts',
  repaired: 'repair.customerPage.step.repaired',
  cancelled: 'repair.customerPage.step.cancelled',
  unrepairable: 'repair.customerPage.step.unrepairable',
  returned: 'repair.customerPage.step.returned',
  released: 'repair.customerPage.step.released',
  lost: 'repair.customerPage.step.lost',
};

const STEP_TONE: Readonly<Record<RepairStatusStep, CustomerStatusTone>> = {
  received: 'neutral',
  in_repair: 'neutral',
  waiting_for_parts: 'warning',
  repaired: 'success',
  cancelled: 'danger',
  unrepairable: 'danger',
  returned: 'success',
  released: 'danger',
  lost: 'danger',
};

/** A waiting price change; `answer` is set when the customer may agree or decline it here. */
export interface CustomerPagePrice extends CustomerPageRow {
  readonly lineId: string;
  readonly answer: {
    /** "Setujui biaya tambahan Rp 250.000?" */
    readonly confirmAgree: string;
    readonly confirmDecline: string;
    /** The bill once agreed: "Rp 900.000"; null beside other rises, which each change it too. */
    readonly newTotal: string | null;
  } | null;
}

export interface CustomerPageRow {
  readonly label: string;
  readonly amount: string;
}

/** One of a few prices the customer picks from. */
export interface CustomerPagePick {
  readonly lineId: string;
  readonly label: string;
  readonly amount: string;
  /** "Pilih Ganti layar (KW), Rp 450.000?" */
  readonly confirm: string;
}

export interface CustomerPageView {
  readonly storeName: string;
  /** Address and phone, the lines a slip prints under the name. */
  readonly storeLines: readonly string[];
  /** "Servisan K7Q-0042". */
  readonly reference: string;
  readonly device: string;
  /** "Klaim garansi", for a phone back under the warranty of an earlier servisan. */
  readonly claim: string | null;
  readonly status: string;
  readonly tone: CustomerStatusTone;
  /** One line under the status: when it should be done, or what to do now. */
  readonly statusHint: string | null;
  /** "Alasan: Mesin rusak", for a phone that could not be repaired. */
  readonly reason: string | null;
  /** The technician's note in plain words, as the server wrote it for the customer; null for none. */
  readonly explanation: string | null;
  /** Where the warranty claim that has the phone in the store now is followed; null for none. */
  readonly claimPath: string | null;
  /** Changes of step, newest first. */
  readonly steps: readonly {
    readonly key: string;
    readonly title: string;
    readonly meta: string;
  }[];
  /** Price changes waiting for the customer's yes, signed: "+Rp 250.000". */
  readonly pendingPrices: readonly CustomerPagePrice[];
  /** Prices of which the customer picks one here; empty for none. */
  readonly pickOne: readonly CustomerPagePick[];
  /** The bill once every rise the customer may answer is agreed to; null for one or none. */
  readonly allAgreedTotal: string | null;
  /**
   * Null once the phone was let go of (Tidak diambil) or lost: the customer pays nothing more, and
   * what happens to money paid is settled with the store (the hint says to contact it).
   */
  readonly money: {
    readonly rows: readonly CustomerPageRow[];
    /** The amount left to pay (or to get back), set apart under the rows; null while there is no price, or nothing was ever owed. */
    readonly due: CustomerPageRow | null;
  } | null;
  /** Each repair type with its warranty; the end date once the phone went home. */
  readonly warranty: readonly string[];
  /** While the phone is in the store: the warranty counts from pickup. */
  readonly warrantyNote: string | null;
  /** Chat with the store on WhatsApp, with a first line written; null without a usable number. */
  readonly whatsAppUrl: string | null;
  /** Call the store; null without a number. */
  readonly phoneUrl: string | null;
  /** "Diperbarui kemarin 14.05". */
  readonly updated: string;
}

/** Repaired, but a price is still to be settled, before which the phone does not go home. */
function awaitsPrice(status: PublicRepairStatus): boolean {
  return status.status === 'repaired' && status.pendingPrices.length > 0;
}

/** Repaired, but not to be fetched without a word with the store first. */
function heldBack(status: PublicRepairStatus): boolean {
  return awaitsPrice(status) || (status.status === 'repaired' && status.contactFirst === true);
}

function reasonLine(status: PublicRepairStatus): string | null {
  // A page still open from before a server update may be sent a reason it does not know.
  const reason = UNREPAIRABLE_REASONS.find((one) => one === status.unrepairableReason);
  return reason === undefined || endStep(status) !== 'unrepairable'
    ? null
    : tn('repair.message.unrepairableReason', { reason: unrepairableReasonLabel(reason) });
}

function statusHint(status: PublicRepairStatus, now: number): string | null {
  switch (status.status) {
    case 'received':
    case 'in_repair':
    case 'waiting_for_parts':
      return status.estimatedReadyAt === null
        ? null
        : tn(
            storeDayOf(status.estimatedReadyAt) < storeDayOf(now)
              ? 'repair.customerPage.hint.estimatePast'
              : 'repair.customerPage.hint.estimate',
            { date: formatDayInText(status.estimatedReadyAt, now) },
          );
    case 'repaired': {
      if (awaitsPrice(status)) return tn('repair.customerPage.hint.priceFirst');
      if (status.contactFirst === true) return tn('repair.customerPage.hint.contactFirst');
      const due = status.money.total - status.money.paid;
      return due > 0
        ? tn('repair.customerPage.hint.readyDue', { amount: formatMoney(due) })
        : tn('repair.customerPage.hint.ready');
    }
    case 'cancelled':
    case 'unrepairable': {
      if (status.contactFirst === true) return tn('repair.customerPage.hint.contactFirst');
      const due = status.money.total - status.money.paid;
      return due > 0
        ? tn('repair.customerPage.hint.cancelledDue', { amount: formatMoney(due) })
        : tn('repair.customerPage.hint.cancelled');
    }
    case 'returned': {
      // The day it last went home; the warranty counts from the first (`returnedAt`).
      const at = status.steps.filter(({ step }) => step === 'returned').at(-1)?.at;
      const last = at ?? status.returnedAt;
      return last === null
        ? null
        : tn('repair.customerPage.hint.returned', { date: formatDayInText(last, now) });
    }
    case 'released':
      return tn('repair.customerPage.hint.released');
    case 'lost':
      return tn('repair.customerPage.hint.lost');
  }
}

/**
 * Whether the servisan ended cancelled: cancelled (or beyond repair) now, or handed back after a
 * cancel that was not taken back (Buka lagi) and followed by a repair.
 */
function endedCancelled(status: PublicRepairStatus): boolean {
  return endStep(status) === 'cancelled' || endStep(status) === 'unrepairable';
}

/** How the work ended, wherever the phone is now; null while it goes on. */
function endStep(status: PublicRepairStatus): RepairStatusStep | null {
  const ends: readonly RepairStatusStep[] = ['cancelled', 'unrepairable', 'repaired'];
  if (ends.includes(status.status)) return status.status;
  if (status.status !== 'returned') return null;
  return status.steps.filter((s) => ends.includes(s.step)).at(-1)?.step ?? null;
}

/** A warranty covers only a phone that was repaired and went home or will: not one cancelled, let go of or lost. */
function hasWarranty(status: PublicRepairStatus): boolean {
  return status.status !== 'released' && status.status !== 'lost' && !endedCancelled(status);
}

/** "Ganti layar · garansi 30 hari", and its last day once the phone went home, dated as this page is. */
function warrantyOf(
  type: PublicRepairStatus['repairTypes'][number],
  returnedAt: number | null,
  now: number,
): string {
  // A page still open from before an update may be sent a built-in item it has no name for.
  const named = (list: 'repairTypes' | 'grades', one: { item: string; label: string | null }) =>
    optionLabel(list, { id: one.item, label: one.label }) !== one.item;
  const grade = type.grade ?? null;
  const name = named('repairTypes', type)
    ? repairTypeLabel({ ...type, grade: grade !== null && named('grades', grade) ? grade : null })
    : tn('repair.customerPage.unknownRepair');
  if (type.warrantyDays === 0) return tn('repair.warranty.lineNone', { name });
  const ends = warrantyEnds(type, returnedAt);
  return tn('repair.warranty.line', {
    name,
    terms:
      ends === null
        ? tn('repair.warranty.days', { count: type.warrantyDays })
        : tn('repair.warranty.until', { date: formatShortDate(ends, now) }),
  });
}

function moneyOf(status: PublicRepairStatus): CustomerPageView['money'] {
  if (status.status === 'released' || status.status === 'lost') return null;
  const { total, paid } = status.money;
  // Before the store named a price, what was paid ahead is only held.
  const unpriced = total <= 0 && status.status !== 'returned' && endStep(status) === null;
  const rows: CustomerPageRow[] = [
    {
      label: tn(
        endStep(status) === 'unrepairable'
          ? 'repair.customerPage.money.checkFee'
          : endedCancelled(status)
            ? 'repair.customerPage.money.cancelFee'
            : 'repair.customerPage.money.total',
      ),
      // "Rp 0" would read as a free repair, which only a warranty claim is, once it is repaired with
      // no charge waiting.
      amount:
        unpriced && status.warrantyClaim !== true
          ? tn('repair.customerPage.money.unpriced')
          : total === 0 &&
              status.warrantyClaim === true &&
              endStep(status) === 'repaired' &&
              status.pendingPrices.length === 0
            ? tn('repair.customerPage.money.free')
            : formatMoney(total),
    },
  ];
  if (paid !== 0)
    rows.push({ label: tn('repair.customerPage.money.paid'), amount: formatMoney(paid) });
  const due =
    unpriced || (total === 0 && paid === 0)
      ? null
      : paid > total
        ? { label: tn('repair.customerPage.money.overpaid'), amount: formatMoney(paid - total) }
        : {
            label: tn('repair.customerPage.money.due'),
            amount:
              paid === total ? tn('repair.customerPage.money.settled') : formatMoney(total - paid),
          };
  return { rows, due };
}

export function customerPageView(
  status: PublicRepairStatus,
  now: number = Date.now(),
): CustomerPageView {
  const picks = status.pendingPrices.filter((line) => line.customerAnswers && line.choice != null);
  const changes = status.pendingPrices.filter((line) => !picks.includes(line));
  const rises = changes.filter((line) => line.customerAnswers);
  const number = storeWhatsAppNumber(status.store.phone);
  const greeting = tn('repair.customerPage.whatsApp', {
    number: status.ticketNumber,
    device: status.device,
  });
  return {
    storeName: status.store.name,
    storeLines: [status.store.address, status.store.phone].filter((line) => line.trim() !== ''),
    reference: tn('repair.customerPage.reference', { number: status.ticketNumber }),
    device: status.device,
    claim: status.warrantyClaim === true ? tn('repair.customerPage.claim') : null,
    status: heldBack(status)
      ? tn('repair.customerPage.step.finished')
      : tn(STEP_KEY[status.status]),
    tone: heldBack(status) ? 'warning' : STEP_TONE[status.status],
    statusHint: statusHint(status, now),
    reason: reasonLine(status),
    explanation: status.explanation?.trim() || null,
    claimPath: status.claimCode == null ? null : `${STATUS_PATH_PREFIX}${status.claimCode}`,
    steps: status.steps
      .map((step, index) => ({
        key: `${step.step}-${String(index)}`,
        title: tn(
          heldBack(status) && step.step === 'repaired'
            ? 'repair.customerPage.step.finished'
            : STEP_KEY[step.step],
        ),
        meta: formatDayTime(step.at, now),
      }))
      .reverse(),
    pickOne: picks.map((line) => ({
      lineId: line.lineId,
      label: line.description,
      amount: formatMoney(line.amount),
      confirm: tn('repair.customerPage.pending.confirmPick', {
        name: line.description,
        amount: formatMoney(line.amount),
      }),
    })),
    pendingPrices: changes.map((line) => {
      const values = { amount: formatMoney(line.amount) };
      return {
        lineId: line.lineId,
        label: line.description,
        amount: formatSignedMoney(line.amount),
        answer: line.customerAnswers
          ? {
              confirmAgree: tn('repair.customerPage.pending.confirmAgree', values),
              confirmDecline: tn('repair.customerPage.pending.confirmDecline', values),
              newTotal: rises.length > 1 ? null : formatMoney(status.money.total + line.amount),
            }
          : null,
      };
    }),
    allAgreedTotal:
      rises.length > 1
        ? formatMoney(rises.reduce((sum, line) => sum + line.amount, status.money.total))
        : null,
    // Nothing to pay yet beside prices still to pick from: "Rp 0" would read as a free repair.
    money:
      picks.length > 0 && status.money.total === 0 && status.money.paid === 0
        ? null
        : moneyOf(status),
    warranty: hasWarranty(status)
      ? status.repairTypes.map((type) => warrantyOf(type, status.returnedAt, now))
      : [],
    warrantyNote:
      hasWarranty(status) &&
      status.returnedAt === null &&
      status.repairTypes.some((type) => type.warrantyDays > 0)
        ? tn('repair.warranty.fromPickup')
        : null,
    whatsAppUrl: number === null ? null : whatsAppUrl(number, greeting),
    phoneUrl: number === null ? null : `tel:+${number}`,
    updated: tn('repair.customerPage.updated', {
      date: formatDayTimeInText(status.updatedAt, now),
    }),
  };
}

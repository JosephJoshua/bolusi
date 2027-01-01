// The catalog key for each stored repair value. Values are stored as stable keys (a check, a
// peripheral, a photo slot) so either language reads them; a key this build does not know shows as
// it was stored. An intake list item the owner named shows that name instead.
import type { LimitRoom } from '@bolusi/core';
import { limitLine, overLimitLine } from '../approvals/copy.js';
import { risksText, zAgreedRisks } from './agreed-risks.js';
import { damageText, zShopDamage } from './shop-damage.js';
import { tm } from '../money/i18n.js';
import { type PaymentDeposit } from '../money/payment-entry.js';
import { SYSTEM_ACCOUNT } from '../money/constants.js';
import {
  formatDayTimeInText,
  formatMoney,
  formatPhone,
  formatSignedMoney,
  joinFactsWhole,
  keepCodeWhole,
  keepNumbersWhole,
  translateOpType,
} from '@bolusi/i18n';

import type { DetailChange } from './applier.js';
import { zClaimReason, type ClaimReason } from './claim-reason.js';
import type { TicketDetailRow, TicketEventRow, TicketSummaryRow } from './queries.js';
import { takenBackPrice, type StoreJobOut } from './store-jobs.js';
import {
  MAX_PICKUP_REMINDERS,
  REPAIR_OP,
  type ChecklistState,
  type IntakePhotoSlot,
  type MessageFailure,
  type QuoteLineKind,
  type UnrepairableReason,
} from './constants.js';

import { tn, type RepairKey } from './i18n.js';
import {
  DAY_MS,
  type DownPaymentGap,
  type DownPaymentMode,
  type IntakeStep,
  type StaleStep,
  type TicketAction,
  type TicketStatus,
  INTAKE_PROBLEM_KEY,
  type IntakeProblem,
  outsideDays,
  repairNotCharged,
} from './flows.js';
import type { SpecFactKey } from './device-specs.js';
import type { ScreenLockKind } from './screen-lock.js';
import type { TicketRefund } from './queries.js';
import type { ReminderDraftProblem, ReminderStep, ReminderSummary } from './reminders.js';
import type { TechnicianChoice, TechnicianWork } from './queue.js';
import {
  READY_UNKNOWN,
  gradeChoices,
  readyDays,
  type GradePicks,
  type HandoverCheck,
  type HandoverCheckId,
  type IntakeCheck,
  type IntakeOption,
  type IntakeOptionList,
  type PartGradeId,
  type Peripheral,
  type RecordedRepairType,
  type RepairTypeId,
  type INSTALL_REPAIR_TYPE,
  warrantyEnds,
} from './intake-options.js';
import { paperDate, paperDateTime } from '../screen-kit/paper-dates.js';

const STATUS_KEY: Readonly<Record<TicketStatus, RepairKey>> = {
  received: 'repair.status.received',
  in_repair: 'repair.status.inRepair',
  waiting_for_parts: 'repair.status.waitingForParts',
  repaired: 'repair.status.repaired',
  cancelled: 'repair.status.cancelled',
  unrepairable: 'repair.status.unrepairable',
  outside: 'repair.status.outside',
  returned: 'repair.status.returned',
  released: 'repair.status.released',
  lost: 'repair.status.lost',
};

export const INTAKE_SLOT_KEY: Readonly<Record<IntakePhotoSlot, RepairKey>> = {
  front: 'repair.photo.slot.front',
  back: 'repair.photo.slot.back',
  left: 'repair.photo.slot.left',
  right: 'repair.photo.slot.right',
  top: 'repair.photo.slot.top',
  bottom: 'repair.photo.slot.bottom',
};

export const PRICE_KIND_KEY: Readonly<Record<QuoteLineKind, RepairKey>> = {
  part: 'repair.price.kind.part',
  labour: 'repair.price.kind.labour',
  discount: 'repair.price.kind.discount',
  adjustment: 'repair.price.kind.adjustment',
};

/** A screen lock's kind, as the intake step offers it and the ticket names it. */
export const LOCK_KIND_KEY: Readonly<Record<'none' | ScreenLockKind, RepairKey>> = {
  none: 'repair.lock.none',
  pin: 'repair.lock.pin',
  password: 'repair.lock.password',
  pattern: 'repair.lock.pattern',
};

const CHECK_KEY: Readonly<Record<IntakeCheck, RepairKey>> = {
  screen: 'repair.check.screen',
  touch: 'repair.check.touch',
  camera: 'repair.check.camera',
  speaker: 'repair.check.speaker',
  microphone: 'repair.check.microphone',
  charging: 'repair.check.charging',
  buttons: 'repair.check.buttons',
  signal: 'repair.check.signal',
  biometrics: 'repair.check.biometrics',
};

const PERIPHERAL_KEY: Readonly<Record<Peripheral, RepairKey>> = {
  charger: 'repair.peripheral.charger',
  cable: 'repair.peripheral.cable',
  case: 'repair.peripheral.case',
  simCard: 'repair.peripheral.simCard',
  memoryCard: 'repair.peripheral.memoryCard',
  box: 'repair.peripheral.box',
};

const GRADE_KEY: Readonly<Record<PartGradeId, RepairKey>> = {
  original: 'repair.grade.original',
  oem: 'repair.grade.oem',
  kw: 'repair.grade.kw',
};

const REPAIR_TYPE_KEY: Readonly<Record<RepairTypeId | typeof INSTALL_REPAIR_TYPE, RepairKey>> = {
  screen: 'repair.repairType.screen',
  battery: 'repair.repairType.battery',
  chargingPort: 'repair.repairType.chargingPort',
  camera: 'repair.repairType.camera',
  audio: 'repair.repairType.audio',
  buttons: 'repair.repairType.buttons',
  noPower: 'repair.repairType.noPower',
  software: 'repair.repairType.software',
  waterDamage: 'repair.repairType.waterDamage',
  unlock: 'repair.repairType.unlock',
  partInstall: 'repair.repairType.partInstall',
};

export const statusLabel = (status: TicketStatus): string => tn(STATUS_KEY[status]);

/** "Hari ini", "Besok", "3 hari", "Belum tahu": a ready-by choice reads as its number of days. */
/**
 * What a cancelled servisan costs, as a record shows it: most stores charge nothing to cancel, so a
 * zero fee reads "Tanpa biaya" rather than "Rp 0".
 */
export function cancelFeeText(amount: number): string {
  return amount === 0 ? tn('repair.cancel.noFee') : formatMoney(amount);
}

/** Why a phone cannot be repaired: "Mesin rusak". */
export function unrepairableReasonLabel(reason: UnrepairableReason): string {
  return tn(`repair.unrepairable.reason.${reason}`);
}

/** What a servisan that ended without a repair charges: "Biaya pembatalan", or "Biaya cek". */
export function endFeeLabel(ticket: Pick<TicketSummaryRow, 'unrepairableReason'>): string {
  return tn(ticket.unrepairableReason === null ? 'repair.cancel.fee' : 'repair.unrepairable.fee');
}

/** The latest word on a servisan: its note, led by the reason when it could not be repaired. */
export function outcomeText(
  ticket: Pick<TicketSummaryRow, 'outcomeNote' | 'unrepairableReason'>,
): string | null {
  const note = ticket.outcomeNote?.trim() ?? '';
  const parts = [
    ...(ticket.unrepairableReason === null
      ? []
      : [unrepairableReasonLabel(ticket.unrepairableReason)]),
    ...(note === '' ? [] : [note]),
  ];
  return parts.length === 0 ? null : parts.join(' · ');
}

/** What `outcomeText` is, above it. */
export function outcomeTextLabel(
  ticket: Pick<TicketSummaryRow, 'outcome' | 'unrepairableReason'>,
): string {
  if (ticket.unrepairableReason !== null) return tn('repair.unrepairable.reasonLabel');
  return tn(ticket.outcome === 'cancelled' ? 'repair.cancel.reason' : 'repair.ticket.lastNote');
}

/** What cancelling tells the owner happens at pickup, for the fee it will charge. */
export function cancelConsequenceKey(fee: number | null): RepairKey {
  return fee === 0 ? 'repair.cancel.consequenceFree' : 'repair.cancel.consequence';
}

export function readyLabel(id: string): string {
  if (id === READY_UNKNOWN) return tn('repair.ready.unknown');
  const days = readyDays(id);
  if (days === 0) return tn('repair.ready.today');
  if (days === 1) return tn('repair.ready.tomorrow');
  return days === null ? id : tn('repair.ready.inDays', { count: days });
}

/** Each list's name in the owner's editor, on the phone and the PC. */
export const INTAKE_LIST_KEY: Readonly<Record<IntakeOptionList, RepairKey>> = {
  checks: 'repair.options.list.checks',
  accessories: 'repair.options.list.accessories',
  photoAngles: 'repair.options.list.photoAngles',
  brands: 'repair.options.list.brands',
  readyBy: 'repair.options.list.readyBy',
  repairTypes: 'repair.options.list.repairTypes',
  handoverChecks: 'repair.options.list.handoverChecks',
  grades: 'repair.options.list.grades',
};

/** What each list is for, under its name in the owner's editor. */
export const INTAKE_HINT_KEY: Readonly<Record<IntakeOptionList, RepairKey>> = {
  checks: 'repair.options.hint.checks',
  accessories: 'repair.options.hint.accessories',
  photoAngles: 'repair.options.hint.photoAngles',
  brands: 'repair.options.hint.brands',
  readyBy: 'repair.options.hint.readyBy',
  repairTypes: 'repair.options.hint.repairTypes',
  handoverChecks: 'repair.options.hint.handoverChecks',
  grades: 'repair.options.hint.grades',
};

const HANDOVER_CHECK_KEY: Readonly<Record<HandoverCheckId, RepairKey>> = {
  customerTried: 'repair.handoverCheck.customerTried',
  repairWorks: 'repair.handoverCheck.repairWorks',
};

const BUILT_IN_KEYS: Readonly<Record<IntakeOptionList, Readonly<Record<string, RepairKey>>>> = {
  checks: CHECK_KEY,
  accessories: PERIPHERAL_KEY,
  photoAngles: INTAKE_SLOT_KEY,
  brands: {},
  readyBy: {},
  repairTypes: REPAIR_TYPE_KEY,
  handoverChecks: HANDOVER_CHECK_KEY,
  grades: GRADE_KEY,
};

/** The app's own name for a built-in intake list item, in the current language, or null. */
export function builtInLabel(list: IntakeOptionList, id: string): string | null {
  if (list === 'readyBy') return readyLabel(id);
  const key = Object.hasOwn(BUILT_IN_KEYS[list], id) ? BUILT_IN_KEYS[list][id] : undefined;
  return key === undefined ? null : tn(key);
}

/**
 * An intake list item's name: what the owner typed, else the app's name for a built-in item. A
 * ticket passes the label it recorded, so it reads as it did at intake.
 */
export function optionLabel(list: IntakeOptionList, option: IntakeOption): string {
  if (list === 'readyBy') return readyLabel(option.id);
  return option.label ?? builtInLabel(list, option.id) ?? option.id;
}

/**
 * A recorded repair type's name, as the servisan showed it, with the part grade the customer agreed
 * to: "Ganti layar (Original)".
 */
export function repairTypeLabel(
  type: Pick<RecordedRepairType, 'item' | 'label' | 'grade'>,
): string {
  const name = optionLabel('repairTypes', { id: type.item, label: type.label });
  const grade = type.grade ?? null;
  return grade === null
    ? name
    : tn('repair.repairType.withGrade', {
        name,
        grade: optionLabel('grades', { id: grade.item, label: grade.label }),
      });
}

/** A repair type picked on a form, named with the grade picked for it, if any. */
export function pickedRepairTypeLabel(
  type: IntakeOption,
  picks: GradePicks,
  grades: readonly IntakeOption[],
): string {
  const grade = gradeChoices(type, grades).find((choice) => choice.id === picks[type.id]);
  return repairTypeLabel({
    item: type.id,
    label: type.label,
    grade: grade === undefined ? null : { item: grade.id, label: grade.label },
  });
}

/**
 * One repair type's warranty as the counter tells the customer: its length while the phone is in
 * the store, its last day once the phone went home. "30 hari", "s/d 27/11/2026", "tanpa garansi".
 */
export function warrantyTerms(type: RecordedRepairType, returnedAt: number | null): string {
  const ends = warrantyEnds(type, returnedAt);
  return type.warrantyDays === 0
    ? tn('repair.warranty.none')
    : ends === null
      ? tn('repair.warranty.days', { count: type.warrantyDays })
      : tn('repair.warranty.until', { date: paperDate(ends) });
}

/**
 * A type and its warranty on one line, as the ticket lists them: "Ganti layar · garansi 30 hari",
 * "Ganti layar · garansi s/d 27/11/2026", "Kena air · tanpa garansi".
 */
export function warrantyLine(
  type: RecordedRepairType,
  returnedAt: number | null,
  /** On a screen the terms ("garansi 30 hari") wrap whole, never leaving "30 hari" alone. */
  screen = false,
): string {
  const name = repairTypeLabel(type);
  const terms = warrantyTerms(type, returnedAt);
  const line =
    type.warrantyDays === 0
      ? tn('repair.warranty.lineNone', { name })
      : tn('repair.warranty.line', { name, terms: screen ? keepNumbersWhole(terms) : terms });
  if (!screen) return line;
  // The part after the type's name ("garansi 30 hari") moves to the next line whole.
  const at = line.lastIndexOf(' · ');
  return at < 0 ? line : `${line.slice(0, at + 3)}${line.slice(at + 3).replace(/ /g, '\u00A0')}`;
}

/**
 * A servisan's repair types as its page lists them, each with its warranty; the name alone when the
 * repair was not done (cancelled, let go of or lost), since nothing is under warranty then.
 */
export function repairTypeLines(
  ticket: Pick<TicketDetailRow, 'repairTypes' | 'returnedAt' | 'outcome' | 'location'>,
): string[] {
  return ticket.repairTypes.map((type) =>
    repairNotCharged(ticket) ? repairTypeLabel(type) : warrantyLine(type, ticket.returnedAt, true),
  );
}

/** What an open step says once the ticket changed under it and the step can no longer finish. */
export function staleStepMessage(stale: StaleStep): string {
  switch (stale.kind) {
    case 'cancelled':
      return tn('repair.stale.cancelled');
    case 'returned':
      return tn('repair.stale.returned');
    case 'released':
      return tn('repair.stale.released');
    case 'lost':
      return tn('repair.stale.lost');
    case 'proposalDecided':
      return tn(
        stale.decision === 'applied'
          ? 'repair.stale.proposalApplied'
          : 'repair.stale.proposalDeclined',
      );
    case 'proposalPending':
      return tn('repair.stale.proposalPending');
    case 'changed':
      return tn('repair.stale.changed');
  }
}

export const INTAKE_STEP_KEY: Readonly<Record<IntakeStep, RepairKey>> = {
  customer: 'repair.intake.step.customer',
  device: 'repair.intake.step.device',
  condition: 'repair.intake.step.condition',
  photos: 'repair.intake.step.photos',
  price: 'repair.intake.step.price',
  review: 'repair.intake.step.review',
};

export const CHECK_STATE_KEY: Readonly<Record<ChecklistState, RepairKey>> = {
  ok: 'repair.condition.ok',
  issue: 'repair.condition.issue',
  not_checked: 'repair.condition.notChecked',
};

/** What a down payment entry still needs, said under the field or beside the save button. */
export const DOWN_PAYMENT_GAP_KEY: Readonly<Record<DownPaymentGap, RepairKey>> = {
  aboveTotal: 'repair.problem.downPaymentAboveTotal',
  amount: 'repair.hint.downPayment',
  method: 'repair.problem.downPaymentMethod',
  deposit: 'repair.problem.downPaymentDeposit',
  reference: 'repair.problem.downPaymentReference',
  correctAmount: 'repair.hint.downPaymentCorrect',
  same: 'repair.hint.downPaymentSame',
  wrongPayment: 'repair.hint.downPaymentWrong',
  wrongPaymentShort: 'repair.problem.downPaymentWrongShort',
  reason: 'repair.hint.reason',
};

/** The label of each fact the phone catalog gives about a model (`specFacts`). */
export const SPEC_FACT_KEY: Readonly<Record<SpecFactKey, RepairKey>> = {
  memory: 'repair.spec.memory',
  screen: 'repair.spec.screen',
  chipset: 'repair.spec.chipset',
  battery: 'repair.spec.battery',
  port: 'repair.spec.port',
  sim: 'repair.spec.sim',
  cardSlot: 'repair.spec.cardSlot',
  os: 'repair.spec.os',
};

const ACTION_KEY: Readonly<Record<TicketAction, RepairKey>> = {
  decidePrice: 'repair.action.decidePrice',
  claim: 'repair.action.claim',
  start: 'repair.action.start',
  resume: 'repair.action.resume',
  reopen: 'repair.action.reopen',
  waitForParts: 'repair.action.waitForParts',
  markRepaired: 'repair.action.markRepaired',
  markUnrepairable: 'repair.action.markUnrepairable',
  sendOut: 'repair.action.sendOut',
  takeBack: 'repair.action.takeBack',
  assign: 'repair.action.assign',
  changePrice: 'repair.action.changePrice',
  proposePrice: 'repair.action.proposePrice',
  handover: 'repair.action.handover',
  correctDetails: 'repair.action.correctDetails',
  undoHandover: 'repair.action.undoHandover',
  changeCancelFee: 'repair.action.changeCancelFee',
  release: 'repair.action.release',
  giveToShop: 'repair.action.giveToShop',
  markLost: 'repair.action.markLost',
  reopenCancelled: 'repair.action.reopenCancelled',
  changeReadyBy: 'repair.action.changeReadyBy',
  agreeRisks: 'repair.action.agreeRisks',
  shopDamage: 'repair.action.shopDamage',
  addNote: 'repair.action.addNote',
  logCall: 'repair.action.logCall',
  cancel: 'repair.action.cancel',
};

/**
 * An action's button label. Picking a technician and taking a repair read differently once someone
 * already has it: "Ganti teknisi", and "Ambil alih" instead of "Masukkan ke Tugasku".
 */
export function actionKey(action: TicketAction, technicianId: string | null): RepairKey {
  if (technicianId !== null && action === 'assign') return 'repair.action.reassign';
  if (technicianId !== null && action === 'claim') return 'repair.action.takeOver';
  return ACTION_KEY[action];
}

/**
 * What a history entry says under its title: a correction's before and after; at a handover, what
 * was and was not checked with the customer; then its note or reason.
 */
const CHANGED_FIELD_KEY: Readonly<Record<string, RepairKey>> = {
  customerName: 'repair.customer.name',
  customerPhone: 'repair.customer.phone',
  brand: 'repair.device.brand',
  model: 'repair.device.model',
  color: 'repair.device.color',
  imei: 'repair.device.imei',
  passcode: 'repair.device.passcodeLabel',
  complaint: 'repair.condition.complaint',
  peripherals: 'repair.condition.peripherals',
};

/** A corrected fact as the history says it: "Tipe: Galaxy A14 → Galaxy A15", or only that it changed. */
function changeLine(change: DetailChange): string {
  const key = CHANGED_FIELD_KEY[change.field];
  const field = key === undefined ? change.field : tn(key);
  const removed = change.removed ?? [];
  if (removed.length > 0) {
    const items = removed
      .map((option) => optionLabel('accessories', { id: option.item, label: option.label }))
      .join(', ');
    return tn('repair.changed.removed', { items });
  }
  if (!('to' in change)) return tn('repair.changed.only', { field });
  const value = (text: string | null | undefined): string =>
    text === null || text === undefined || text === ''
      ? tn('repair.changed.empty')
      : change.field === 'customerPhone'
        ? formatPhone(text)
        : text;
  return tn('repair.changed.line', { field, from: value(change.from), to: value(change.to) });
}

/** Why a warranty claim's phone came back, with the part that failed: "Sparepart rusak · LCD A18". */
export function claimReasonLabel({ reason, part }: ClaimReason): string {
  const label = tn(`repair.claimReason.${reason}`);
  return part === null ? label : `${label} · ${part.name}`;
}

/** Whoever has a phone out for repair elsewhere, with their number: "Pak Budi · 0812 3456 7890". */
function outsideName(name: string, phone: unknown): string {
  return typeof phone === 'string' ? `${name} · ${keepNumbersWhole(formatPhone(phone))}` : name;
}

/** A list row's line on a phone out for repair elsewhere: who has it and for how long. */
export function outsideLine(
  ticket: Pick<TicketSummaryRow, 'location' | 'outAt' | 'outTo'>,
  now: number,
): string | null {
  const days = outsideDays(ticket, now);
  if (days === null || ticket.outTo === null) return null;
  return days === 0
    ? tn('repair.outside.rowToday', { name: ticket.outTo })
    : tn('repair.outside.row', { name: ticket.outTo, days });
}

/**
 * What the servisan's page says of a phone out for repair elsewhere: who has it, then their number,
 * when it left and what was said of it, a line each. Null while it is here.
 */
export function outsideFact(
  ticket: Pick<
    TicketDetailRow,
    'location' | 'outAt' | 'outTo' | 'outPhone' | 'outByName' | 'events' | 'storeJob'
  >,
  now: number,
): { readonly label: string; readonly who: string; readonly lines: readonly string[] } | null {
  const days = outsideDays(ticket, now);
  if (days === null || ticket.outAt === null || ticket.outTo === null) return null;
  const time = formatDayTimeInText(ticket.outAt);
  const sent =
    ticket.outByName === null
      ? tn('repair.outside.since', { time })
      : tn('repair.outside.sinceBy', { time, name: ticket.outByName });
  const trips = ticket.events.filter((event) => event.kind === REPAIR_OP.deviceSentOut);
  const note = trips.at(-1)?.detail['note'];
  // Once the other store handed it back it is on its way here, not there.
  const returning = (ticket.storeJob?.returnedAt ?? null) !== null;
  return {
    label: tn(returning ? 'repair.storeJob.returning' : 'repair.outside.at'),
    who: ticket.outTo,
    lines: [
      ...(ticket.storeJob === null ? [] : [storeJobLine(ticket.storeJob)]),
      ...(ticket.outPhone === null ? [] : [keepNumbersWhole(formatPhone(ticket.outPhone))]),
      days === 0 ? sent : `${sent} · ${tn('repair.outside.days', { days })}`,
      ...(typeof note === 'string' && note !== '' ? [note] : []),
    ],
  };
}

/** Which phone is taken back and from whom, on the step that does it. */
export function outsideFrom(
  ticket: Pick<TicketSummaryRow, 'deviceBrand' | 'deviceModel' | 'outTo'> | undefined,
): string | null {
  if (ticket === undefined || ticket.outTo === null) return null;
  return tn('repair.outside.from', {
    device: `${ticket.deviceBrand} ${ticket.deviceModel}`.trim(),
    name: ticket.outTo,
  });
}

/** What an event says a servisan ended without a repair costs, by the name its own bill has. */
function feeLine(fee: number, kind: string | undefined): string {
  const amount = formatMoney(fee);
  if (kind === REPAIR_OP.unrepairableMarked) return tn('repair.message.checkFee', { amount });
  if (kind === REPAIR_OP.cancelFeeChanged) return tn('repair.history.newFee', { amount });
  return fee === 0 ? tn('repair.history.noFee') : tn('repair.history.fee', { amount });
}

export function eventNote(
  detail: Readonly<Record<string, unknown>>,
  /** The event's op type; without it a fee reads as a cancel's. */
  kind?: string,
): string | null {
  const lines: string[] = [];
  const changes = detail['changes'];
  if (Array.isArray(changes)) lines.push(...(changes as readonly DetailChange[]).map(changeLine));
  const checklist = detail['checklist'];
  if (Array.isArray(checklist)) {
    const lineName = (line: HandoverCheck): string =>
      optionLabel(line.kind === 'accessory' ? 'accessories' : 'handoverChecks', {
        id: line.item,
        label: line.label,
      });
    const recorded = checklist as readonly HandoverCheck[];
    const done = recorded.filter((line) => line.done).map(lineName);
    const notDone = recorded.filter((line) => !line.done).map(lineName);
    if (done.length > 0) lines.push(tn('repair.handover.checked', { items: done.join(', ') }));
    if (notDone.length > 0)
      lines.push(tn('repair.handover.unchecked', { items: notDone.join(', ') }));
  }
  // What a cancel costs the customer, as set at the cancel or changed afterwards.
  const fee = detail['fee'];
  if (typeof fee === 'number') lines.push(feeLine(fee, kind));
  // What a price change or a DP was for, and how much: "Ganti baterai · Rp 200.000".
  const amount = detail['amount'];
  if (typeof amount === 'number') {
    const description = detail['description'];
    // A price put right says what it was: "Ganti LCD · Rp 3.500.000 → Rp 350.000".
    const was = kind === REPAIR_OP.quoteCorrected ? detail['was'] : null;
    lines.push(
      [
        typeof description === 'string' && description !== '' ? description : null,
        typeof was === 'number'
          ? tn('repair.approval.fromTo', { from: formatMoney(was), to: formatMoney(amount) })
          : formatMoney(amount),
      ]
        .filter((part) => part !== null)
        .join(' · '),
    );
  }
  // The day the phone is promised.
  const readyBy = detail['estimatedReadyAt'];
  if (readyBy !== undefined)
    lines.push(typeof readyBy === 'number' ? paperDateTime(readyBy) : tn('repair.ready.unknown'));
  const answered = detail['answered'];
  if (typeof answered === 'boolean')
    lines.push(
      [
        formatPhone(String(detail['called'])),
        tn(answered ? 'repair.call.answered' : 'repair.call.unanswered'),
      ].join(' · '),
    );
  const other = detail['otherPhone'];
  if (other !== undefined)
    lines.push(typeof other === 'string' ? formatPhone(other) : tn('repair.history.removed'));
  const agreed = zAgreedRisks.safeParse(detail['agreed']);
  if (agreed.success) lines.push(risksText(agreed.data) || tn('repair.history.removed'));
  const broke = detail['shopDamage'];
  if (broke !== undefined) {
    const damage = zShopDamage.safeParse(broke);
    lines.push(damage.success ? damageText(damage.data) : tn('repair.history.removed'));
  }
  const taker = detail['collectedBy'];
  if (typeof taker === 'string') lines.push(tn('repair.history.collectedBy', { name: taker }));
  // Who took the phone for repair elsewhere, and the number to reach them on.
  const sentTo = detail['sentTo'];
  if (typeof sentTo === 'string') lines.push(outsideName(sentTo, detail['sentPhone']));
  const unrepairable = detail['unrepairable'];
  if (typeof unrepairable === 'string')
    lines.push(unrepairableReasonLabel(unrepairable as UnrepairableReason));
  for (const field of ['note', 'reason'] as const) {
    const value = detail[field];
    if (typeof value === 'string' && value.trim() !== '') {
      lines.push(value);
      break;
    }
  }
  const claimReason = zClaimReason.safeParse(detail['claimReason']);
  if (claimReason.success) lines.push(claimReasonLabel(claimReason.data));
  // Why an automatic message did not reach the customer.
  const failure = detail['failure'];
  if (typeof failure === 'string') lines.push(tn(MESSAGE_FAILURE_KEY[failure as MessageFailure]));
  // How the customer was settled for a phone the store lost (HP hilang).
  const settlement = detail['settlement'];
  if (typeof settlement === 'string')
    lines.push(tn('repair.history.settlement', { text: settlement }));
  return lines.length === 0 ? null : lines.join('\n');
}

/** Who repairs it. Someone neither this store nor the device can name still has the work. */
export function technicianLabel(
  row: Pick<TicketSummaryRow, 'technicianId' | 'technicianName'>,
): string {
  if (row.technicianId === null) return tn('repair.ticket.unassigned');
  return row.technicianName ?? tn('repair.ticket.technicianUnknown');
}

/** One line of a servisan's history, the same on the phone and the PC. */
export function historyEntry(event: TicketEventRow): {
  readonly key: string;
  readonly title: string;
  readonly meta: string;
  readonly detail?: string;
} {
  const note = eventNote(event.detail, event.kind);
  // Who was given the work, beside who gave it.
  const technician =
    event.kind === REPAIR_OP.technicianAssigned && event.technicianName !== null
      ? tn('repair.history.technician', { name: event.technicianName })
      : null;
  // Where a cancel taken back (Buka lagi) returned the servisan to.
  const reopened =
    event.kind === REPAIR_OP.ticketReopened
      ? tn('repair.history.reopenedTo', {
          status: statusLabel(event.detail['outcome'] as TicketStatus),
        })
      : null;
  const detail = [technician, reopened, note].filter((part) => part !== null).join('\n');
  return {
    key: event.id,
    // A change saved before the customer agreed reads as waiting, not as changed.
    title:
      event.kind === REPAIR_OP.quoteChanged && event.detail['waitsForCustomer'] === true
        ? tn('repair.price.waitingEvent')
        : event.kind === REPAIR_OP.customerWaitingSet
          ? tn(event.detail['waiting'] === true ? 'repair.history.waiting' : 'repair.history.left')
          : event.kind === REPAIR_OP.messagesAgreedSet
            ? tn(
                event.detail['agreed'] === true
                  ? 'repair.history.agreedYes'
                  : 'repair.history.agreedNo',
              )
            : translateOpType(event.kind),
    // A price the customer agreed to or declined on their status page is theirs, not the server's;
    // a message the server sent names no person.
    meta: [
      paperDateTime(event.at),
      event.detail['byCustomer'] === true
        ? tn(
            event.kind === REPAIR_OP.messagesAgreedSet
              ? 'repair.history.byReply'
              : 'repair.history.byCustomer',
          )
        : event.detail['automatic'] === true
          ? tn('repair.history.automatic')
          : event.actorName,
    ]
      .filter((part) => part !== null)
      .join(' · '),
    ...(detail === '' ? {} : { detail }),
  };
}

/**
 * One method's part of what goes back at handover: "Kembalikan lewat Transfer BCA" to the counter,
 * "Dikembalikan lewat Transfer BCA" on the slip; cash reads "Kembalikan tunai".
 */
export function refundLabel(
  refund: Pick<TicketRefund, 'name' | 'account'>,
  on: 'screen' | 'slip',
): string {
  if (refund.account === SYSTEM_ACCOUNT.customerDeposits) {
    return tn(on === 'slip' ? 'repair.slip.refundDeposit' : 'repair.price.refundDeposit');
  }
  if (refund.name === null) {
    return tn(on === 'slip' ? 'repair.slip.refundCash' : 'repair.price.refundCash');
  }
  return tn(on === 'slip' ? 'repair.slip.refundVia' : 'repair.price.refundVia', {
    method: refund.name,
  });
}

/**
 * What fixing a DP does to the payments taken, as the form says it under the method and an approval
 * to whoever answers it (`downPaymentFix`): a higher DP adds only the difference, a lower one takes
 * the difference off the method that was wrong, and one that came another way is recorded again.
 * Nothing to say until a new amount is typed, nor about one taken away whole.
 */
export function downPaymentChangeLine(change: {
  readonly paid: number;
  readonly amount: number | null;
  /** The method's name. */
  readonly method: string;
  /** From or to the customer's deposit ("Titipan"). */
  readonly deposit: boolean;
  /** All of it is recorded again through this method. */
  readonly moved: boolean;
}): string | null {
  const { paid, amount, method, deposit, moved } = change;
  if (amount === null || amount === 0 || amount === paid) return null;
  const current = formatMoney(paid);
  if (amount > paid) {
    const added = formatMoney(amount - paid);
    return deposit
      ? tn('repair.downPayment.raisedDeposit', { added, current })
      : tn('repair.downPayment.raised', { added, method, current });
  }
  if (moved) {
    return deposit
      ? tn('repair.downPayment.replacedDeposit', { current, amount: formatMoney(amount) })
      : tn('repair.downPayment.replaced', { current, amount: formatMoney(amount), method });
  }
  const less = formatMoney(paid - amount);
  return deposit
    ? tn('repair.downPayment.loweredDeposit', { less })
    : tn('repair.downPayment.lowered', { less, method });
}

/**
 * The row for what was paid on a servisan, which comes off the total. When more went back than
 * came in (a payment voided after its money was handed back), the net is negative: it is named
 * as given back and adds to what is left to pay, so the rows still add up.
 */
export function paidRow(
  paid: number,
  paidLabel: RepairKey,
): { readonly label: string; readonly amount: string } {
  return paid < 0
    ? { label: tn('repair.price.givenBack'), amount: formatSignedMoney(-paid) }
    : { label: tn(paidLabel), amount: formatMoney(-paid) };
}

/** A limited role's discount limit, or what is left of it once the servisan has discounts. */
export function discountLimitHint(limit: LimitRoom, discounted: number): string {
  return limitLine(roomAfter(limit, discounted), (amount) =>
    tn(discounted === 0 ? 'repair.hint.discountLimit' : 'repair.hint.discountLeft', { amount }),
  );
}

/** Why a discount goes to an owner: past what is left of the day, or the limit per servisan. */
export function overDiscountLimitLine(limit: LimitRoom, discounted: number): string {
  return overLimitLine(limit.byDay ? roomAfter(limit, discounted) : limit, (amount) =>
    tn('repair.approval.overDiscountLimit', { amount }),
  );
}

/** `limit` with what the price drops on the servisan already take of it. */
const roomAfter = (limit: LimitRoom, discounted: number): LimitRoom => ({
  ...limit,
  amount: Math.max(0, limit.amount - discounted),
});

/** What the amount on a down payment step is. */
export const DOWN_PAYMENT_AMOUNT_KEY: Readonly<Record<DownPaymentMode, RepairKey>> = {
  record: 'repair.downPayment.amount',
  add: 'repair.downPayment.addAmount',
  correct: 'repair.downPayment.newAmount',
};

/** A down payment step's title: recording one, fixing one, or asking an owner to fix it. */
export function downPaymentTitleKey(mode: DownPaymentMode, holds: boolean): RepairKey {
  if (mode === 'record') return 'repair.downPayment.recordTitle';
  if (mode === 'add') return 'repair.downPayment.addTitle';
  return holds ? 'repair.downPayment.correctTitle' : 'repair.downPayment.askTitle';
}

/** "Dikabari 2 kali, terakhir 28/11/2026 10.15 oleh Rina": how often the customer was reminded. */
export function remindedLine(reminded: ReminderSummary): string {
  const date = paperDateTime(reminded.lastAt);
  const name = reminded.automatic ? tn('repair.history.automatic') : reminded.lastBy;
  return name === null
    ? tn('repair.ticket.remindedNoName', { count: reminded.count, date })
    : tn('repair.ticket.reminded', { count: reminded.count, date, name });
}

/** What a problem with a typed reminder setting says, under its box. */
export function reminderProblemKey(problem: ReminderDraftProblem): RepairKey {
  switch (problem.field) {
    case 'pickupDays':
      return problem.issue === 'order' ? 'repair.reminders.badOrder' : 'repair.reminders.badDay';
    case 'reviewDays':
      return 'repair.reminders.badReviewDays';
    case 'reviewLink':
      return 'repair.reminders.badLink';
  }
}

const REMINDER_NTH_KEY = [
  'repair.board.remindNth1',
  'repair.board.remindNth2',
  'repair.board.remindNth3',
] as const satisfies readonly RepairKey[] & { length: typeof MAX_PICKUP_REMINDERS };

/** "Pengingat kedua": which reminder is due, as a word (a store sets at most three). */
export function reminderNthLine(step: ReminderStep): string {
  const index = Math.min(Math.max(step.nth, 1), MAX_PICKUP_REMINDERS) - 1;
  return tn(REMINDER_NTH_KEY[index]!);
}

/** The customer's answer to automatic messages; null while nobody asked. */
export function messagesAnswerKey(agreed: boolean | null): RepairKey {
  if (agreed === null) return 'repair.messages.notAsked';
  return agreed ? 'repair.messages.yes' : 'repair.messages.no';
}

/** Why an automatic message did not reach the customer, in a few words. */
export const MESSAGE_FAILURE_KEY = {
  unreachable: 'repair.messages.failed.unreachable',
  notConnected: 'repair.messages.failed.notConnected',
  limit: 'repair.messages.failed.limit',
  payment: 'repair.messages.failed.payment',
  noAnswer: 'repair.messages.failed.noAnswer',
  refused: 'repair.messages.failed.refused',
} as const satisfies Record<MessageFailure, RepairKey>;

/** What to do about a message that did not reach the customer, as the servisan says it. */
export function failedMessageNote(reason: MessageFailure): string {
  return tn(
    reason === 'unreachable'
      ? 'repair.messages.failedNote.unreachable'
      : reason === 'limit'
        ? 'repair.messages.failedNote.limit'
        : 'repair.messages.failedNote.other',
  );
}

/** "Sudah siap 15 hari · Pengingat kedua", wrapping only between the two. */
export function reminderStepLine(step: ReminderStep): string {
  return joinFactsWhole([
    tn('repair.board.remindWaited', { days: step.waited }),
    reminderNthLine(step),
  ]);
}

/**
 * What the assign picker says under a technician: what they hold, and why they are not first
 * (another repair is theirs, or they have not clocked in today).
 */
/**
 * One technician's line in "Per teknisi": "3 servisan aktif · 1 terlambat · 1 ditunggu · paling lama
 * 4 hari", or "Tidak ada servisan".
 */
export function technicianWorkFacts(
  work: Pick<TechnicianWork, 'open' | 'late' | 'waiting' | 'oldestSince'>,
  now: number,
): string {
  if (work.open === 0) return tn('repair.team.free');
  const days = work.oldestSince === null ? 0 : Math.floor((now - work.oldestSince) / DAY_MS);
  return [
    tn('repair.assign.load', { count: work.open }),
    work.late === 0 ? null : tn('repair.team.late', { count: work.late }),
    work.waiting === 0 ? null : tn('repair.team.waiting', { count: work.waiting }),
    days === 0 ? null : tn('repair.team.oldest', { days }),
  ]
    .filter((part) => part !== null)
    .join(' · ');
}

export function technicianFacts(
  choice: Pick<TechnicianChoice, 'load' | 'skilled' | 'present'>,
): string {
  return [
    tn('repair.assign.load', { count: choice.load }),
    choice.skilled ? null : tn('repair.assign.notSkilled'),
    choice.present === false ? tn('repair.assign.away') : null,
  ]
    .filter((part) => part !== null)
    .join(' · ');
}

/** What is wrong with the DP typed at intake: above the total, or above what Titipan has left. */
export function intakeDownPaymentError(
  problems: readonly IntakeProblem[],
  deposit: PaymentDeposit | null,
): string | undefined {
  if (problems.includes('downPaymentAboveTotal')) {
    return tn(INTAKE_PROBLEM_KEY.downPaymentAboveTotal);
  }
  return problems.includes('downPaymentDeposit') && deposit !== null
    ? tm('money.pay.problem.deposit', { amount: formatMoney(deposit.left) })
    : undefined;
}

/** Where a phone at another store stands, as this store's servisan says it. */
export function storeJobLine(job: StoreJobOut): string {
  if (job.lostAt !== null) return tn('repair.storeJob.lost');
  if (job.returnedAt !== null) {
    return tn(job.repaired === true ? 'repair.storeJob.repaired' : 'repair.storeJob.unrepaired');
  }
  return tn(job.takenAt === null ? 'repair.storeJob.notTaken' : 'repair.storeJob.taken');
}

/** What store `name` charges for the phone being taken back: theirs, never typed here. */
export function storeJobBill(
  job: StoreJobOut,
  name: string,
): { readonly amount: string | null; readonly note: string } {
  if (job.price === null) {
    return takenBackPrice(job, null) === null
      ? { amount: null, note: tn('repair.storeJob.billLater') }
      : {
          amount: tn('repair.storeJob.noBill'),
          note: tn('repair.storeJob.neverTaken', { name }),
        };
  }
  return {
    amount: job.price === 0 ? tn('repair.outside.cost.free') : formatMoney(job.price),
    note: tn('repair.storeJob.bill', { name }),
  };
}

/**
 * A servisan opened for another store, its customer here: that store's own number for the phone, and
 * `closed` when that store has the phone back or recorded it as lost while it is still here.
 */
export function forStoreFact(
  ticket: Pick<TicketDetailRow, 'forStore' | 'customerName' | 'location'>,
): { readonly label: string; readonly value: string; readonly closed: string | null } | null {
  if (ticket.forStore === null) return null;
  const { ticketNumber, closedAt } = ticket.forStore;
  const closed =
    closedAt === null || ticket.location !== 'in_store'
      ? null
      : tn('repair.storeJob.closedThere', { name: ticket.customerName });
  if (ticketNumber === null && closed === null) return null;
  return {
    label: tn('repair.storeJob.number', { name: ticket.customerName }),
    value: ticketNumber === null ? '-' : keepCodeWhole(ticketNumber),
    closed,
  };
}

/** What HP hilang says of a phone someone else has: who, and at another store, how far it is. */
export function lostOutsideNote(
  ticket: Pick<TicketDetailRow, 'outAt' | 'outTo' | 'storeJob'>,
): string | null {
  if (ticket.outAt === null || ticket.outTo === null) return null;
  const { storeJob, outTo: name } = ticket;
  return tn(
    storeJob === null
      ? 'repair.lost.outside'
      : storeJob.returnedAt !== null
        ? 'repair.lost.returning'
        : storeJob.takenAt === null
          ? 'repair.lost.notTaken'
          : 'repair.lost.otherStore',
    { name },
  );
}

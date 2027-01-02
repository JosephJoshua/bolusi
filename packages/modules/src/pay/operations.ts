// The `pay` op types. Store-scoped. Kasbon is read with "Kasbon" (`pay.advances`); salaries,
// commission and payouts with `pay.read`, the owners' by default, so a store device holds none of
// it while staff work there. Every change is an owner's or a manager's decision.
import { z } from 'zod';

import { entityUnit, type OperationDeclaration } from '@bolusi/core';
import { zMediaRef, zStoreDay, zUuid } from '@bolusi/schemas';

import { zOptionalPayloadText } from '../shared/optional-text.js';
import { SYSTEM_ACCOUNT } from '../money/constants.js';
import {
  advanceGrantedApplier,
  advanceSettledApplier,
  advanceVoidedApplier,
  bpjsSetApplier,
  taxSetApplier,
  adjustmentVoidedApplier,
  kasbonCutSetApplier,
  taxOpeningSetApplier,
  taxTermsSetApplier,
  bpjsTermsSetApplier,
  commissionAdjustedApplier,
  extraRecordedApplier,
  extraVoidedApplier,
  thrTermsSetApplier,
  paidApplier,
  payoutVoidedApplier,
  repaymentVoidedApplier,
  storeCommissionSetApplier,
  storeInstallCommissionSetApplier,
  storeSalesCommissionSetApplier,
  termsSetApplier,
  clockedApplier,
  attendanceSetApplier,
  leaveRecordedApplier,
  leaveVoidedApplier,
  scheduleSetApplier,
  workDaySetApplier,
  clockCorrectedApplier,
  clockCorrectionVoidedApplier,
} from './applier.js';
import {
  MAX_COMMISSION_PERCENT,
  MAX_PAY_AMOUNT,
  MAX_PAY_NOTE,
  MONTH_PATTERN,
  PAY_ADJUSTMENT_ENTITY,
  PAY_ADVANCE_ENTITY,
  PAY_BUSINESS_ENTITY,
  PAY_EMPLOYEE_ENTITY,
  PAY_KASBON_ENTITY,
  PAY_EXTRA_ENTITY,
  PAY_OP,
  PAY_PAYOUT_ENTITY,
  PAY_PERMISSION,
  PAY_REPAYMENT_ENTITY,
  PAY_STORE_ENTITY,
  PAY_ATTENDANCE_ENTITY,
  PAY_STORE_ATTENDANCE_ENTITY,
  PAY_LEAVE_ENTITY,
  PAY_SCHEDULE_ENTITY,
  PAY_CLOCK_CORRECTION_ENTITY,
  SALARY_REPAYMENT,
  WRITTEN_OFF,
} from './constants.js';
import {
  advanceGrantedRule,
  advanceSettledRule,
  advanceVoidedRule,
  bpjsSetRule,
  taxSetRule,
  adjustmentVoidedRule,
  kasbonCutSetRule,
  taxOpeningSetRule,
  taxTermsSetRule,
  bpjsTermsSetRule,
  commissionAdjustedRule,
  extraRecordedRule,
  extraVoidedRule,
  thrTermsSetRule,
  paidRule,
  payoutVoidedRule,
  repaymentVoidedRule,
  storeCommissionSetRule,
  termsSetRule,
  clockedRule,
  leaveRecordedRule,
  leaveVoidedRule,
  scheduleSetRule,
  workDaySetRule,
  clockCorrectedRule,
  clockCorrectionVoidedRule,
} from './rules.js';
import {
  leaveHoursFit,
  zAttendanceKind,
  zGraceMinutes,
  zLeaveDays,
  zLeaveKind,
  zSpot,
  zStartMinutes,
} from './attendance.js';
import { zDayWork, zWorkWeek, zWorkWeekV1 } from './schedule.js';
import type { PayDatabase } from './schema.js';
import { zBpjsProgrammes, zBpjsRates, zBpjsWage } from './bpjs.js';
import { zPtkpStatus } from './pph21.js';
import { zExtraKind, zThrHoliday } from './thr.js';

/** The drawer, or a store account. */
export const zPayAccount = z.union([
  z.literal('cash'),
  z.string().regex(/^account:[0-9a-f-]{36}$/),
]);
/** Money paid out: also the owner's own money, when an owner pays from their pocket. */
export const zPayOutAccount = z.union([zPayAccount, z.literal(SYSTEM_ACCOUNT.ownerCapital)]);
/** Where a kasbon came from: also owed already before the store started on Bolusi (owners). */
export const zGivenAccount = z.union([zPayOutAccount, z.literal(SYSTEM_ACCOUNT.openingBalance)]);
/** Or cash handed to the owner that never reached them (owners). */
const zAdvanceAccount = z.union([zGivenAccount, z.literal(SYSTEM_ACCOUNT.ownerDraw)]);
const zAmount = z.number().int().min(1).max(MAX_PAY_AMOUNT);
/** PPh 21 held back; negative when the year was held back too much and is paid back. */
export const zHeldTax = z.number().int().min(-MAX_PAY_AMOUNT).max(MAX_PAY_AMOUNT);
/** Before rates with a decimal: whole percents of the profit. */
const zPercentV1 = z.number().int().min(1).max(MAX_COMMISSION_PERCENT);
/** Percent of the profit: whole, or with one decimal as text ("7.5"), since payloads hold no fractions. */
export const zCommissionPercent = z.union([zPercentV1, z.string().regex(/^(0|[1-9]\d?)\.[1-9]$/)]);
const zReason = z.string().trim().min(1).max(MAX_PAY_NOTE);

export const termsSetPayload = z
  .object({
    salary: z.number().int().min(0).max(MAX_PAY_AMOUNT),
    /** Their own rate, or null for the store's. */
    commissionPercent: zCommissionPercent.nullable(),
  })
  .strict();

/** v1: whole percents only. */
const termsSetPayloadV1 = termsSetPayload.extend({ commissionPercent: zPercentV1.nullable() });

export const storeCommissionSetPayload = z
  .object({ commissionPercent: zCommissionPercent.nullable() })
  .strict();

const storeCommissionSetPayloadV1 = z.object({ commissionPercent: zPercentV1.nullable() }).strict();

/** BPJS on with its rates, or off (the rates kept for when it is turned on again). */
export const bpjsSetPayload = z.object({ on: z.boolean(), rates: zBpjsRates }).strict();

export const bpjsTermsSetPayload = z
  .object({ programmes: zBpjsProgrammes, wage: zBpjsWage })
  .strict();

/** PPh 21 on for the business, or off. */
export const taxSetPayload = z.object({ on: z.boolean() }).strict();

/** What someone earned and had held back in the first `months` months of `year`; none takes it away. */
export const taxOpeningSetPayload = z
  .object({
    year: z.string().regex(/^\d{4}$/),
    months: z.number().int().min(0).max(11),
    gross: z.number().int().min(0).max(MAX_PAY_AMOUNT),
    pension: z.number().int().min(0).max(MAX_PAY_AMOUNT),
    held: z.number().int().min(0).max(MAX_PAY_AMOUNT),
  })
  .strict()
  .refine(
    (p) => p.months > 0 || (p.gross === 0 && p.pension === 0 && p.held === 0),
    'no months, no income',
  )
  .refine((p) => p.pension + p.held <= p.gross, 'more held back than earned');

export const kasbonCutSetPayload = z.object({ installment: zAmount }).strict();

export const taxTermsSetPayload = z.object({ ptkp: zPtkpStatus }).strict();

/** Version 2: through a drawer or a bank account only. */
export const advanceGrantedPayloadV2 = z
  .object({
    userId: zUuid,
    amount: zAmount,
    account: zPayAccount,
    reason: zReason,
    installment: zAmount,
  })
  .strict();

/** Version 3: also from the owner's own money. */
export const advanceGrantedPayloadV3 = advanceGrantedPayloadV2
  .extend({ account: zPayOutAccount })
  .strict();

/** Version 4: also owed already before the store started on Bolusi. */
export const advanceGrantedPayloadV4 = advanceGrantedPayloadV2
  .extend({ account: zGivenAccount })
  .strict();

/** Version 5: also cash handed to the owner that never reached them ("Jadikan kasbon"). */
export const advanceGrantedPayload = advanceGrantedPayloadV2
  .extend({ account: zAdvanceAccount })
  .strict();

export const advanceSettledPayload = z
  .object({
    userId: zUuid,
    amount: zAmount,
    via: z.union([zPayAccount, z.literal(SALARY_REPAYMENT), z.literal(WRITTEN_OFF)]),
    payoutId: zUuid.nullable(),
    note: zOptionalPayloadText(MAX_PAY_NOTE),
  })
  .strict();

/** Before BPJS: nothing held back. */
export const paidPayloadV1 = z
  .object({
    userId: zUuid,
    month: z.string().regex(MONTH_PATTERN),
    salary: z.number().int().min(0).max(MAX_PAY_AMOUNT),
    commission: z.number().int().min(-MAX_PAY_AMOUNT).max(MAX_PAY_AMOUNT),
    deduction: z.number().int().min(0).max(MAX_PAY_AMOUNT),
    repaymentId: zUuid.nullable(),
    paid: z.number().int().min(0).max(MAX_PAY_AMOUNT),
    account: zPayAccount,
    note: zOptionalPayloadText(MAX_PAY_NOTE),
  })
  .strict();

/** Version 2: the worker's BPJS share held back, and the store's share for the month. */
export const paidPayloadV2 = paidPayloadV1
  .extend({
    bpjs: z.number().int().min(0).max(MAX_PAY_AMOUNT),
    bpjsStore: z.number().int().min(0).max(MAX_PAY_AMOUNT),
  })
  .strict();

/**
 * Version 3: PPh 21 held back (negative: paid back), the gross and the worker's JHT and JP it was
 * counted on, and how: the TER rate, or the year settled.
 */
export const paidPayloadV3 = paidPayloadV2
  .extend({
    pph21: zHeldTax,
    taxGross: z.number().int().min(0).max(MAX_PAY_AMOUNT),
    taxPension: z.number().int().min(0).max(MAX_PAY_AMOUNT),
    taxMethod: z.enum(['ter', 'year']),
  })
  .strict();

/** Version 4: also paid from the owner's own money. */
export const paidPayloadV4 = paidPayloadV3.extend({ account: zPayOutAccount }).strict();

/** The most THR and bonus one payout may settle. */
const MAX_PAYOUT_EXTRAS = 200;

/** Version 5: the bonus paid with it, and the THR and bonus records it settles (thr.ts). */
export const paidPayload = paidPayloadV4
  .extend({
    bonus: z.number().int().min(0).max(MAX_PAY_AMOUNT),
    extraIds: z.array(zUuid).max(MAX_PAYOUT_EXTRAS),
  })
  .strict();

/** Whose holiday someone's THR goes with, and their first day of work. */
export const thrTermsSetPayload = z.object({ holiday: zThrHoliday, startDay: zStoreDay }).strict();

const extraFields = {
  kind: zExtraKind,
  userId: zUuid,
  amount: zAmount,
  account: zPayOutAccount.nullable(),
  holiday: zThrHoliday.nullable(),
  holidayDay: zStoreDay.nullable(),
  note: zOptionalPayloadText(MAX_PAY_NOTE),
};
const extraNamed = (payload: z.output<z.ZodObject<typeof extraFields>>): boolean =>
  payload.kind === 'thr'
    ? payload.account !== null && payload.holiday !== null && payload.holidayDay !== null
    : payload.holiday === null && payload.holidayDay === null && payload.note !== null;
const EXTRA_NAMED = 'a THR names its holiday and is paid now; a bonus names only its reason';

/** Version 1: its PPh 21 always waited for a month's pay. */
export const extraRecordedPayloadV1 = z
  .object(extraFields)
  .strict()
  .refine(extraNamed, { message: EXTRA_NAMED });

/**
 * A THR for one holiday, or a bonus with its reason. Paid from an account now; a bonus may wait for
 * the next month's pay instead (null). `pph21` is what was held back from one handed over when the
 * year was settled already; null when a month's pay counts it.
 */
export const extraRecordedPayload = z
  .object({ ...extraFields, pph21: zHeldTax.nullable() })
  .strict()
  .refine(extraNamed, { message: EXTRA_NAMED })
  .refine((payload) => payload.account !== null || payload.pph21 === null, {
    message: 'a bonus waiting for a month is taxed with it',
  });

export const commissionAdjustedPayload = z
  .object({
    userId: zUuid,
    amount: z.number().int().min(-MAX_PAY_AMOUNT).max(MAX_PAY_AMOUNT),
    reason: zReason,
  })
  .strict();

export const voidedPayload = z.object({ reason: zReason }).strict();

/** In or out, with the photo taken then. Where the device was is the envelope's, not the payload's. */
export const clockedPayload = z.object({ kind: zAttendanceKind, photo: zMediaRef }).strict();

/** The store's start time and spot; null leaves each unset. Version 1 had no grace: it kept 10. */
export const attendanceSetPayloadV1 = z
  .object({ startMinutes: zStartMinutes.nullable(), spot: zSpot.nullable() })
  .strict();

/** The store's start time with the minutes of grace before late, and its spot. */
export const attendanceSetPayload = z
  .object({
    startMinutes: zStartMinutes.nullable(),
    graceMinutes: zGraceMinutes,
    spot: zSpot.nullable(),
  })
  .strict();

const leaveFields = {
  userId: zUuid,
  kind: zLeaveKind,
  fromDay: zStoreDay,
  days: zLeaveDays,
  note: zOptionalPayloadText(MAX_PAY_NOTE),
};
/** Version 1: leave of whole days only. */
export const leaveRecordedPayloadV1 = z.object(leaveFields).strict();

const leaveFieldsV2 = {
  ...leaveFields,
  fromMinutes: zStartMinutes.nullable(),
  toMinutes: zStartMinutes.nullable(),
};
/** Version 2: a changed leave did not name the record it was changed from. */
export const leaveRecordedPayloadV2 = z
  .object(leaveFieldsV2)
  .strict()
  .refine(leaveHoursFit, 'hours only for an izin of one day');

/**
 * Someone's leave: its kind, its first store day and how many days, and why, if said. An izin of
 * part of a day also says from which time until which. Changed leave names the record it replaces.
 */
export const leaveRecordedPayload = z
  .object({ ...leaveFieldsV2, replaces: zUuid.nullable() })
  .strict()
  .refine(leaveHoursFit, 'hours only for an izin of one day');

/** Version 1: the record it gave way to was not named. */
export const leaveVoidedPayloadV1 = z.object({}).strict();

/** Leave taken away, for the changed record that stands in its place or for none. */
export const leaveVoidedPayload = z.object({ replacedBy: zUuid.nullable() }).strict();

/** Someone's week, Monday first (schedule.ts). */
export const scheduleSetPayload = z.object({ week: zWorkWeek }).strict();
const scheduleSetPayloadV1 = z.object({ week: zWorkWeekV1 }).strict();

/** One store day of someone's, apart from their week. */
export const workDaySetPayload = z.object({ day: zStoreDay, work: zDayWork }).strict();

/** Whose clock, in or out, when they came or went, and why it is added. */
export const clockCorrectedPayload = z
  .object({
    userId: zUuid,
    kind: zAttendanceKind,
    at: z.number().int().positive(),
    note: zReason,
  })
  .strict();

export const clockCorrectionVoidedPayload = z.object({}).strict();

const P = PAY_PERMISSION;

export const PAY_OPERATIONS: Readonly<Record<string, OperationDeclaration<PayDatabase>>> = {
  [PAY_OP.termsSet]: {
    // v2: a rate may have a decimal.
    schemaVersion: 2,
    payload: termsSetPayload,
    payloadByVersion: { 1: termsSetPayloadV1 },
    reversal: 'Superseded by the next pay.terms_set.',
    apply: termsSetApplier,
    rule: termsSetRule,
    permission: P.manage,
    read: P.read,
    entityType: PAY_EMPLOYEE_ENTITY,
    audit: {
      fields: [
        { field: 'salary', after: 'salary', before: { previous: [PAY_OP.termsSet] } },
        {
          field: 'commissionPercent',
          after: 'commissionPercent',
          before: { previous: [PAY_OP.termsSet] },
        },
      ],
    },
  },
  [PAY_OP.storeCommissionSet]: {
    // v2: a rate may have a decimal.
    schemaVersion: 2,
    payload: storeCommissionSetPayload,
    payloadByVersion: { 1: storeCommissionSetPayloadV1 },
    reversal: 'Superseded by the next pay.store_commission_set.',
    apply: storeCommissionSetApplier,
    rule: storeCommissionSetRule,
    permission: P.manage,
    read: P.read,
    entityType: PAY_STORE_ENTITY,
  },
  [PAY_OP.storeSalesCommissionSet]: {
    // v2: a rate may have a decimal.
    schemaVersion: 2,
    payload: storeCommissionSetPayload,
    payloadByVersion: { 1: storeCommissionSetPayloadV1 },
    reversal: 'Superseded by the next pay.store_sales_commission_set.',
    apply: storeSalesCommissionSetApplier,
    // A store's rate is set at that store only, as for servisan.
    rule: storeCommissionSetRule,
    permission: P.manage,
    read: P.read,
    entityType: PAY_STORE_ENTITY,
  },
  [PAY_OP.storeInstallCommissionSet]: {
    schemaVersion: 1,
    payload: storeCommissionSetPayload,
    reversal: 'Superseded by the next pay.store_install_commission_set.',
    apply: storeInstallCommissionSetApplier,
    // A store's rate is set at that store only, as for servisan.
    rule: storeCommissionSetRule,
    permission: P.manage,
    read: P.read,
    entityType: PAY_STORE_ENTITY,
  },
  [PAY_OP.advanceGranted]: {
    // v2: follows its money, recorded first (rules.ts `requireMoney`), and stands only with it.
    // v3: may come from the owner's own money. v4: may be owed already before Bolusi. v5: may be
    // cash an owner never got.
    schemaVersion: 5,
    unit: entityUnit('close'),
    payload: advanceGrantedPayload,
    payloadByVersion: {
      1: advanceGrantedPayloadV2,
      2: advanceGrantedPayloadV2,
      3: advanceGrantedPayloadV3,
      4: advanceGrantedPayloadV4,
    },
    minPushVersion: 2,
    reversal: 'Cancelled by pay.advance_voided.',
    apply: advanceGrantedApplier,
    rule: advanceGrantedRule,
    permission: P.advances,
    read: P.advances,
    entityType: PAY_ADVANCE_ENTITY,
  },
  [PAY_OP.advanceVoided]: {
    // v2: follows its money, recorded first (rules.ts `requireMoney`), and stands only with it.
    schemaVersion: 2,
    unit: entityUnit('close'),
    payload: voidedPayload,
    payloadByVersion: { 1: voidedPayload },
    minPushVersion: 2,
    reversal: 'Final: a kasbon cancelled by mistake is given again.',
    apply: advanceVoidedApplier,
    rule: advanceVoidedRule,
    permission: P.manage,
    read: P.advances,
    entityType: PAY_ADVANCE_ENTITY,
  },
  [PAY_OP.advanceSettled]: {
    // v2: follows its money, recorded first (rules.ts `requireMoney`), and stands only with it.
    schemaVersion: 2,
    unit: entityUnit('close'),
    payload: advanceSettledPayload,
    payloadByVersion: { 1: advanceSettledPayload },
    minPushVersion: 2,
    reversal: 'Cancelled by pay.repayment_voided.',
    apply: advanceSettledApplier,
    rule: advanceSettledRule,
    permission: P.advances,
    read: P.advances,
    entityType: PAY_REPAYMENT_ENTITY,
  },
  [PAY_OP.repaymentVoided]: {
    // v2: follows its money, recorded first (rules.ts `requireMoney`), and stands only with it.
    schemaVersion: 2,
    unit: entityUnit('close'),
    payload: voidedPayload,
    payloadByVersion: { 1: voidedPayload },
    minPushVersion: 2,
    reversal: 'Final: a repayment cancelled by mistake is recorded again.',
    apply: repaymentVoidedApplier,
    rule: repaymentVoidedRule,
    permission: P.manage,
    read: P.advances,
    entityType: PAY_REPAYMENT_ENTITY,
  },
  [PAY_OP.bpjsSet]: {
    schemaVersion: 1,
    payload: bpjsSetPayload,
    // The whole business has one setting; every store's devices read it to work out pay.
    scope: 'tenant',
    reversal: 'Superseded by the next pay.bpjs_set.',
    apply: bpjsSetApplier,
    rule: bpjsSetRule,
    permission: P.managePayroll,
    read: P.read,
    entityType: PAY_BUSINESS_ENTITY,
  },
  [PAY_OP.bpjsTermsSet]: {
    schemaVersion: 1,
    payload: bpjsTermsSetPayload,
    reversal: 'Superseded by the next pay.bpjs_terms_set for the same person.',
    apply: bpjsTermsSetApplier,
    rule: bpjsTermsSetRule,
    permission: P.manage,
    read: P.read,
    entityType: PAY_EMPLOYEE_ENTITY,
  },
  [PAY_OP.taxSet]: {
    schemaVersion: 1,
    payload: taxSetPayload,
    // The whole business has one setting; every store's devices read it to work out pay.
    scope: 'tenant',
    reversal: 'Superseded by the next pay.tax_set.',
    apply: taxSetApplier,
    rule: taxSetRule,
    permission: P.managePayroll,
    read: P.read,
    entityType: PAY_BUSINESS_ENTITY,
  },
  [PAY_OP.taxTermsSet]: {
    schemaVersion: 1,
    payload: taxTermsSetPayload,
    reversal: 'Superseded by the next pay.tax_terms_set for the same person.',
    apply: taxTermsSetApplier,
    rule: taxTermsSetRule,
    permission: P.manage,
    read: P.read,
    entityType: PAY_EMPLOYEE_ENTITY,
  },
  [PAY_OP.taxOpeningSet]: {
    schemaVersion: 1,
    payload: taxOpeningSetPayload,
    reversal: 'Superseded by the next pay.tax_opening_set for the same person and year.',
    apply: taxOpeningSetApplier,
    rule: taxOpeningSetRule,
    permission: P.manage,
    read: P.read,
    entityType: PAY_EMPLOYEE_ENTITY,
    audit: {
      fields: [
        { field: 'taxOpeningGross', after: 'gross' },
        { field: 'taxOpeningHeld', after: 'held' },
      ].map((one) => ({
        ...one,
        before: { previous: [PAY_OP.taxOpeningSet] },
        match: { key: 'year' },
      })),
    },
  },
  [PAY_OP.kasbonCutSet]: {
    schemaVersion: 1,
    payload: kasbonCutSetPayload,
    reversal: 'Superseded by the next pay.kasbon_cut_set for the same person.',
    apply: kasbonCutSetApplier,
    rule: kasbonCutSetRule,
    permission: P.manage,
    read: P.advances,
    entityType: PAY_KASBON_ENTITY,
    audit: {
      fields: [
        {
          field: 'kasbonCut',
          after: 'installment',
          before: { previous: [PAY_OP.kasbonCutSet] },
        },
      ],
    },
  },
  [PAY_OP.salaryPaid]: {
    // v4: may be paid from the owner's own money. v5: a bonus may go with it.
    schemaVersion: 5,
    payload: paidPayload,
    payloadByVersion: { 1: paidPayloadV1, 2: paidPayloadV2, 3: paidPayloadV3, 4: paidPayloadV4 },
    // The rule holds BPJS and PPh 21 to the business's settings, which earlier versions cannot carry.
    minPushVersion: 3,
    reversal: 'Cancelled by pay.payout_voided.',
    apply: paidApplier,
    rule: paidRule,
    permission: P.pay,
    read: P.read,
    entityType: PAY_PAYOUT_ENTITY,
  },
  [PAY_OP.payoutVoided]: {
    schemaVersion: 1,
    payload: voidedPayload,
    reversal: 'Final: a payout cancelled by mistake is paid again.',
    apply: payoutVoidedApplier,
    rule: payoutVoidedRule,
    permission: P.manage,
    read: P.read,
    entityType: PAY_PAYOUT_ENTITY,
  },
  [PAY_OP.commissionAdjusted]: {
    schemaVersion: 1,
    payload: commissionAdjustedPayload,
    reversal: 'Cancelled by pay.adjustment_voided, or put right by another change by hand.',
    apply: commissionAdjustedApplier,
    rule: commissionAdjustedRule,
    permission: P.manage,
    read: P.read,
    entityType: PAY_ADJUSTMENT_ENTITY,
  },
  [PAY_OP.adjustmentVoided]: {
    schemaVersion: 1,
    payload: voidedPayload,
    reversal: 'Final: a correction taken away by mistake is made again.',
    apply: adjustmentVoidedApplier,
    rule: adjustmentVoidedRule,
    permission: P.manage,
    read: P.read,
    entityType: PAY_ADJUSTMENT_ENTITY,
  },
  [PAY_OP.thrTermsSet]: {
    schemaVersion: 1,
    payload: thrTermsSetPayload,
    reversal: 'Superseded by the next pay.thr_terms_set for the same person.',
    apply: thrTermsSetApplier,
    rule: thrTermsSetRule,
    permission: P.manage,
    read: P.read,
    entityType: PAY_EMPLOYEE_ENTITY,
  },
  [PAY_OP.extraRecorded]: {
    // v2: says the PPh 21 held back from it.
    schemaVersion: 2,
    payload: extraRecordedPayload,
    payloadByVersion: { 1: extraRecordedPayloadV1 },
    reversal: 'Cancelled by pay.extra_voided.',
    apply: extraRecordedApplier,
    rule: extraRecordedRule,
    permission: P.manage,
    read: P.read,
    entityType: PAY_EXTRA_ENTITY,
  },
  [PAY_OP.extraVoided]: {
    schemaVersion: 1,
    payload: voidedPayload,
    reversal: 'Final: a THR or bonus cancelled by mistake is given again.',
    apply: extraVoidedApplier,
    rule: extraVoidedRule,
    permission: P.manage,
    read: P.read,
    entityType: PAY_EXTRA_ENTITY,
  },
  [PAY_OP.clocked]: {
    schemaVersion: 1,
    payload: clockedPayload,
    reversal: 'Not reversible: a clock is what happened; the next clock follows it.',
    apply: clockedApplier,
    rule: clockedRule,
    ownClock: true,
    // Everyone at the store reads who is in: the device shows it to whoever clocks next.
    permission: P.clock,
    read: P.clock,
    entityType: PAY_ATTENDANCE_ENTITY,
  },
  [PAY_OP.attendanceSet]: {
    schemaVersion: 2,
    payload: attendanceSetPayload,
    payloadByVersion: { 1: attendanceSetPayloadV1 },
    reversal: 'Superseded by the next pay.attendance_set.',
    apply: attendanceSetApplier,
    // A store's start time is set at that store only, as its commission is.
    rule: storeCommissionSetRule,
    permission: P.manage,
    read: P.clock,
    entityType: PAY_STORE_ATTENDANCE_ENTITY,
  },
  [PAY_OP.leaveRecorded]: {
    // v2: an izin may be for part of a day. v3: changed leave names the record it replaces.
    schemaVersion: 3,
    payload: leaveRecordedPayload,
    payloadByVersion: { 1: leaveRecordedPayloadV1, 2: leaveRecordedPayloadV2 },
    reversal: 'Taken away by pay.leave_voided.',
    apply: leaveRecordedApplier,
    rule: leaveRecordedRule,
    // Changed on two devices, the later change is refused whole: one leave never becomes two.
    unit: {
      key: (op) =>
        typeof (op.payload as { readonly replaces?: unknown }).replaces === 'string'
          ? op.entityId
          : null,
      role: 'close',
    },
    // Whoever keeps Absensi records leave, as they are the ones who see a day missing.
    permission: P.attendance,
    read: P.attendance,
    entityType: PAY_LEAVE_ENTITY,
  },
  [PAY_OP.leaveVoided]: {
    // v2: names the changed record that stands in its place.
    schemaVersion: 2,
    payload: leaveVoidedPayload,
    payloadByVersion: { 1: leaveVoidedPayloadV1 },
    reversal: 'Final: leave taken away by mistake is recorded again.',
    apply: leaveVoidedApplier,
    rule: leaveVoidedRule,
    unit: {
      key: (op) => {
        const id = (op.payload as { readonly replacedBy?: unknown }).replacedBy;
        return typeof id === 'string' ? id : null;
      },
      role: 'part',
    },
    permission: P.attendance,
    read: P.attendance,
    entityType: PAY_LEAVE_ENTITY,
  },
  [PAY_OP.scheduleSet]: {
    // v2: a day may say when they go home.
    schemaVersion: 2,
    payload: scheduleSetPayload,
    payloadByVersion: { 1: scheduleSetPayloadV1 },
    reversal: 'Superseded by the next pay.schedule_set for the same person.',
    apply: scheduleSetApplier,
    rule: scheduleSetRule,
    permission: P.attendance,
    // Late is judged on Absen too, which every colleague reads.
    read: P.clock,
    entityType: PAY_SCHEDULE_ENTITY,
  },
  [PAY_OP.workDaySet]: {
    schemaVersion: 1,
    payload: workDaySetPayload,
    reversal: 'Superseded by the next pay.work_day_set for the same person and day ("usual").',
    apply: workDaySetApplier,
    rule: workDaySetRule,
    permission: P.attendance,
    // Read where the week is.
    read: P.clock,
    entityType: PAY_SCHEDULE_ENTITY,
  },
  [PAY_OP.clockCorrected]: {
    // Approved from any store: the correction asked for is a decision on a record.
    anyStore: true,
    // The rest of `pay.attendance` is everyday work, but this makes someone present who was not seen.
    decision: true,
    schemaVersion: 1,
    payload: clockCorrectedPayload,
    reversal: 'Taken away by pay.clock_correction_voided.',
    apply: clockCorrectedApplier,
    rule: clockCorrectedRule,
    permission: P.attendance,
    // It counts on Absen beside the clocks themselves.
    read: P.clock,
    entityType: PAY_CLOCK_CORRECTION_ENTITY,
  },
  [PAY_OP.clockCorrectionVoided]: {
    schemaVersion: 1,
    payload: clockCorrectionVoidedPayload,
    reversal: 'Final: a clock taken away by mistake is added again.',
    apply: clockCorrectionVoidedApplier,
    rule: clockCorrectionVoidedRule,
    permission: P.attendance,
    read: P.clock,
    entityType: PAY_CLOCK_CORRECTION_ENTITY,
  },
};

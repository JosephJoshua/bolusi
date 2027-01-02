// The `pay` projection appliers and table manifests. Terms and store rates are history, one row per
// change keyed by the op; kasbon, repayments, payouts and adjustments are each their own entity,
// recorded once and cancelled by a second op on the same entity, so the history keeps both.
// Appliers stay total: the rules refuse what must not be recorded, and whatever the server
// accepted still folds.
import type { TaxOpening } from './pph21.js';
import type { ProjectionApplier, ProjectionOperation, ProjectionTableManifest } from '@bolusi/core';

import {
  PAY_ADJUSTMENT_ENTITY,
  PAY_ADVANCE_ENTITY,
  PAY_BUSINESS_ENTITY,
  PAY_EMPLOYEE_ENTITY,
  PAY_KASBON_ENTITY,
  PAY_EXTRA_ENTITY,
  PAY_PAYOUT_ENTITY,
  PAY_REPAYMENT_ENTITY,
  PAY_STORE_ATTENDANCE_ENTITY,
  PAY_ATTENDANCE_ENTITY,
  PAY_LEAVE_ENTITY,
  PAY_SCHEDULE_ENTITY,
  PAY_CLOCK_CORRECTION_ENTITY,
  PAY_STORE_ENTITY,
  tenthsOf,
  type WrittenPercent,
} from './constants.js';
import { LATE_GRACE_MINUTES, clockPlaceOf, leaveLastDay, type Spot } from './attendance.js';
import { canonicalJson } from '../shared/canonical-json.js';

import { BPJS_PROGRAMMES, type BpjsProgramme, type BpjsRates } from './bpjs.js';
import type { PayDatabase } from './schema.js';

type Applier = ProjectionApplier<PayDatabase>;

const VOID_COLUMNS = { voided_by: 'text', voided_at: 'integer', void_reason: 'text' } as const;

export const payTermsTable: ProjectionTableManifest = {
  columns: {
    id: 'text',
    tenant_id: 'text',
    store_id: 'text',
    user_id: 'text',
    salary: 'integer',
    commission_tenths: 'integer',
    set_by: 'text',
    set_at: 'integer',
  },
  primaryKey: ['id'],
  entityType: PAY_EMPLOYEE_ENTITY,
  entityIdColumn: 'user_id',
  projectionVersion: 1,
};

export const payStoreRatesTable: ProjectionTableManifest = {
  columns: {
    id: 'text',
    tenant_id: 'text',
    store_id: 'text',
    commission_tenths: 'integer',
    set_by: 'text',
    set_at: 'integer',
  },
  primaryKey: ['id'],
  entityType: PAY_STORE_ENTITY,
  entityIdColumn: 'store_id',
  projectionVersion: 1,
};

export const payStoreSalesRatesTable: ProjectionTableManifest = {
  columns: {
    id: 'text',
    tenant_id: 'text',
    store_id: 'text',
    commission_tenths: 'integer',
    set_by: 'text',
    set_at: 'integer',
  },
  primaryKey: ['id'],
  entityType: PAY_STORE_ENTITY,
  entityIdColumn: 'store_id',
  projectionVersion: 1,
};

export const payStoreInstallRatesTable: ProjectionTableManifest = {
  columns: {
    id: 'text',
    tenant_id: 'text',
    store_id: 'text',
    commission_tenths: 'integer',
    set_by: 'text',
    set_at: 'integer',
  },
  primaryKey: ['id'],
  entityType: PAY_STORE_ENTITY,
  entityIdColumn: 'store_id',
  projectionVersion: 1,
};

export const payBpjsSettingsTable: ProjectionTableManifest = {
  columns: {
    id: 'text',
    tenant_id: 'text',
    enabled: 'integer',
    rates_json: 'text',
    set_by: 'text',
    set_at: 'integer',
  },
  primaryKey: ['id'],
  entityType: PAY_BUSINESS_ENTITY,
  entityIdColumn: 'tenant_id',
  projectionVersion: 1,
};

export const payBpjsTermsTable: ProjectionTableManifest = {
  columns: {
    id: 'text',
    tenant_id: 'text',
    store_id: 'text',
    user_id: 'text',
    programmes_json: 'text',
    wage: 'integer',
    set_by: 'text',
    set_at: 'integer',
  },
  primaryKey: ['id'],
  entityType: PAY_EMPLOYEE_ENTITY,
  entityIdColumn: 'user_id',
  projectionVersion: 1,
};

export const payTaxSettingsTable: ProjectionTableManifest = {
  columns: {
    id: 'text',
    tenant_id: 'text',
    enabled: 'integer',
    set_by: 'text',
    set_at: 'integer',
  },
  primaryKey: ['id'],
  entityType: PAY_BUSINESS_ENTITY,
  entityIdColumn: 'tenant_id',
  projectionVersion: 1,
};

export const payTaxTermsTable: ProjectionTableManifest = {
  columns: {
    id: 'text',
    tenant_id: 'text',
    store_id: 'text',
    user_id: 'text',
    ptkp: 'text',
    set_by: 'text',
    set_at: 'integer',
  },
  primaryKey: ['id'],
  entityType: PAY_EMPLOYEE_ENTITY,
  entityIdColumn: 'user_id',
  projectionVersion: 1,
};

export const payTaxOpeningsTable: ProjectionTableManifest = {
  columns: {
    id: 'text',
    tenant_id: 'text',
    store_id: 'text',
    user_id: 'text',
    year: 'text',
    months: 'integer',
    gross: 'integer',
    pension: 'integer',
    held: 'integer',
    set_by: 'text',
    set_at: 'integer',
  },
  primaryKey: ['id'],
  entityType: PAY_EMPLOYEE_ENTITY,
  entityIdColumn: 'user_id',
  projectionVersion: 1,
};

export const payKasbonCutsTable: ProjectionTableManifest = {
  columns: {
    id: 'text',
    tenant_id: 'text',
    store_id: 'text',
    user_id: 'text',
    installment: 'integer',
    set_by: 'text',
    set_at: 'integer',
  },
  primaryKey: ['id'],
  entityType: PAY_KASBON_ENTITY,
  entityIdColumn: 'user_id',
  projectionVersion: 1,
};

export const payAdvancesTable: ProjectionTableManifest = {
  columns: {
    id: 'text',
    tenant_id: 'text',
    store_id: 'text',
    user_id: 'text',
    amount: 'integer',
    account: 'text',
    reason: 'text',
    installment: 'integer',
    created_by: 'text',
    created_at: 'integer',
    ...VOID_COLUMNS,
  },
  primaryKey: ['id'],
  entityType: PAY_ADVANCE_ENTITY,
  entityIdColumn: 'id',
  projectionVersion: 1,
};

export const payRepaymentsTable: ProjectionTableManifest = {
  columns: {
    id: 'text',
    tenant_id: 'text',
    store_id: 'text',
    user_id: 'text',
    amount: 'integer',
    via: 'text',
    payout_id: 'text',
    note: 'text',
    created_by: 'text',
    created_at: 'integer',
    ...VOID_COLUMNS,
  },
  primaryKey: ['id'],
  entityType: PAY_REPAYMENT_ENTITY,
  entityIdColumn: 'id',
  projectionVersion: 1,
};

export const payPayoutsTable: ProjectionTableManifest = {
  columns: {
    id: 'text',
    tenant_id: 'text',
    store_id: 'text',
    user_id: 'text',
    month: 'text',
    salary: 'integer',
    commission: 'integer',
    deduction: 'integer',
    repayment_id: 'text',
    paid: 'integer',
    account: 'text',
    note: 'text',
    created_by: 'text',
    created_at: 'integer',
    ...VOID_COLUMNS,
    bpjs: 'integer',
    bpjs_store: 'integer',
    pph21: 'integer',
    tax_gross: 'integer',
    tax_pension: 'integer',
    bonus: 'integer',
    extras_json: 'text',
  },
  primaryKey: ['id'],
  entityType: PAY_PAYOUT_ENTITY,
  entityIdColumn: 'id',
  projectionVersion: 4,
};

export const payThrTermsTable: ProjectionTableManifest = {
  columns: {
    id: 'text',
    tenant_id: 'text',
    store_id: 'text',
    user_id: 'text',
    holiday: 'text',
    start_day: 'text',
    set_by: 'text',
    set_at: 'integer',
  },
  primaryKey: ['id'],
  entityType: PAY_EMPLOYEE_ENTITY,
  entityIdColumn: 'user_id',
  projectionVersion: 1,
};

export const payExtrasTable: ProjectionTableManifest = {
  columns: {
    id: 'text',
    tenant_id: 'text',
    store_id: 'text',
    user_id: 'text',
    kind: 'text',
    amount: 'integer',
    account: 'text',
    note: 'text',
    holiday: 'text',
    holiday_day: 'text',
    pph21: 'integer',
    created_by: 'text',
    created_at: 'integer',
    ...VOID_COLUMNS,
  },
  primaryKey: ['id'],
  entityType: PAY_EXTRA_ENTITY,
  entityIdColumn: 'id',
  projectionVersion: 1,
};

export const payAdjustmentsTable: ProjectionTableManifest = {
  columns: {
    id: 'text',
    tenant_id: 'text',
    store_id: 'text',
    user_id: 'text',
    amount: 'integer',
    reason: 'text',
    created_by: 'text',
    created_at: 'integer',
    ...VOID_COLUMNS,
  },
  primaryKey: ['id'],
  entityType: PAY_ADJUSTMENT_ENTITY,
  entityIdColumn: 'id',
  projectionVersion: 1,
};

function payloadOf<T>(op: ProjectionOperation): T {
  return op.payload as unknown as T;
}

/** Pay ops are store-scoped, so the store is always stamped. */
function storeOf(op: ProjectionOperation): string {
  return op.storeId ?? '';
}

const notVoided = { voidedBy: null, voidedAt: null, voidReason: null } as const;

export const termsSetApplier: Applier = async (db, op) => {
  const payload = payloadOf<{ salary: number; commissionPercent: WrittenPercent | null }>(op);
  await db
    .insertInto('payTerms')
    .values({
      id: op.id,
      tenantId: op.tenantId,
      storeId: storeOf(op),
      userId: op.entityId,
      salary: payload.salary,
      commissionTenths: tenthsOf(payload.commissionPercent),
      setBy: op.userId,
      setAt: op.timestamp,
    })
    .execute();
};

export const storeCommissionSetApplier: Applier = async (db, op) => {
  const payload = payloadOf<{ commissionPercent: WrittenPercent | null }>(op);
  await db
    .insertInto('payStoreRates')
    .values({
      id: op.id,
      tenantId: op.tenantId,
      storeId: op.entityId,
      commissionTenths: tenthsOf(payload.commissionPercent),
      setBy: op.userId,
      setAt: op.timestamp,
    })
    .execute();
};

export const storeSalesCommissionSetApplier: Applier = async (db, op) => {
  const payload = payloadOf<{ commissionPercent: WrittenPercent | null }>(op);
  await db
    .insertInto('payStoreSalesRates')
    .values({
      id: op.id,
      tenantId: op.tenantId,
      storeId: op.entityId,
      commissionTenths: tenthsOf(payload.commissionPercent),
      setBy: op.userId,
      setAt: op.timestamp,
    })
    .execute();
};

export const storeInstallCommissionSetApplier: Applier = async (db, op) => {
  const payload = payloadOf<{ commissionPercent: WrittenPercent | null }>(op);
  await db
    .insertInto('payStoreInstallRates')
    .values({
      id: op.id,
      tenantId: op.tenantId,
      storeId: op.entityId,
      commissionTenths: tenthsOf(payload.commissionPercent),
      setBy: op.userId,
      setAt: op.timestamp,
    })
    .execute();
};

export const bpjsSetApplier: Applier = async (db, op) => {
  const payload = payloadOf<{ on: boolean; rates: BpjsRates }>(op);
  await db
    .insertInto('payBpjsSettings')
    .values({
      id: op.id,
      tenantId: op.tenantId,
      enabled: payload.on ? 1 : 0,
      ratesJson: canonicalJson(payload.rates),
      setBy: op.userId,
      setAt: op.timestamp,
    })
    .execute();
};

export const bpjsTermsSetApplier: Applier = async (db, op) => {
  const payload = payloadOf<{ programmes: BpjsProgramme[]; wage: number | null }>(op);
  await db
    .insertInto('payBpjsTerms')
    .values({
      id: op.id,
      tenantId: op.tenantId,
      storeId: storeOf(op),
      userId: op.entityId,
      programmesJson: canonicalJson(
        BPJS_PROGRAMMES.filter((programme) => payload.programmes.includes(programme)),
      ),
      wage: payload.wage,
      setBy: op.userId,
      setAt: op.timestamp,
    })
    .execute();
};

export const taxSetApplier: Applier = async (db, op) => {
  const payload = payloadOf<{ on: boolean }>(op);
  await db
    .insertInto('payTaxSettings')
    .values({
      id: op.id,
      tenantId: op.tenantId,
      enabled: payload.on ? 1 : 0,
      setBy: op.userId,
      setAt: op.timestamp,
    })
    .execute();
};

export const taxTermsSetApplier: Applier = async (db, op) => {
  const payload = payloadOf<{ ptkp: string }>(op);
  await db
    .insertInto('payTaxTerms')
    .values({
      id: op.id,
      tenantId: op.tenantId,
      storeId: storeOf(op),
      userId: op.entityId,
      ptkp: payload.ptkp,
      setBy: op.userId,
      setAt: op.timestamp,
    })
    .execute();
};

export const taxOpeningSetApplier: Applier = async (db, op) => {
  const payload = payloadOf<TaxOpening & { year: string }>(op);
  await db
    .insertInto('payTaxOpenings')
    .values({
      id: op.id,
      tenantId: op.tenantId,
      storeId: storeOf(op),
      userId: op.entityId,
      year: payload.year,
      months: payload.months,
      gross: payload.gross,
      pension: payload.pension,
      held: payload.held,
      setBy: op.userId,
      setAt: op.timestamp,
    })
    .execute();
};

export const kasbonCutSetApplier: Applier = async (db, op) => {
  const payload = payloadOf<{ installment: number }>(op);
  await db
    .insertInto('payKasbonCuts')
    .values({
      id: op.id,
      tenantId: op.tenantId,
      storeId: storeOf(op),
      userId: op.entityId,
      installment: payload.installment,
      setBy: op.userId,
      setAt: op.timestamp,
    })
    .execute();
};

export const advanceGrantedApplier: Applier = async (db, op) => {
  const payload = payloadOf<{
    userId: string;
    amount: number;
    account: string;
    reason: string;
    installment: number;
  }>(op);
  await db
    .insertInto('payAdvances')
    .values({
      id: op.entityId,
      tenantId: op.tenantId,
      storeId: storeOf(op),
      userId: payload.userId,
      amount: payload.amount,
      account: payload.account,
      reason: payload.reason,
      installment: payload.installment,
      createdBy: op.userId,
      createdAt: op.timestamp,
      ...notVoided,
    })
    .execute();
};

export const advanceSettledApplier: Applier = async (db, op) => {
  const payload = payloadOf<{
    userId: string;
    amount: number;
    via: string;
    payoutId: string | null;
    note: string | null;
  }>(op);
  await db
    .insertInto('payRepayments')
    .values({
      id: op.entityId,
      tenantId: op.tenantId,
      storeId: storeOf(op),
      userId: payload.userId,
      amount: payload.amount,
      via: payload.via,
      payoutId: payload.payoutId,
      note: payload.note,
      createdBy: op.userId,
      createdAt: op.timestamp,
      ...notVoided,
    })
    .execute();
};

export const paidApplier: Applier = async (db, op) => {
  const payload = payloadOf<{
    userId: string;
    month: string;
    salary: number;
    commission: number;
    deduction: number;
    repaymentId: string | null;
    paid: number;
    account: string;
    note: string | null;
    bpjs?: number;
    bpjsStore?: number;
    pph21?: number;
    taxGross?: number;
    taxPension?: number;
    bonus?: number;
    extraIds?: readonly string[];
  }>(op);
  await db
    .insertInto('payPayouts')
    .values({
      id: op.entityId,
      tenantId: op.tenantId,
      storeId: storeOf(op),
      userId: payload.userId,
      month: payload.month,
      salary: payload.salary,
      commission: payload.commission,
      deduction: payload.deduction,
      repaymentId: payload.repaymentId,
      paid: payload.paid,
      account: payload.account,
      note: payload.note,
      createdBy: op.userId,
      createdAt: op.timestamp,
      ...notVoided,
      // Version 1 came before BPJS: nothing was held back.
      bpjs: payload.bpjs ?? 0,
      bpjsStore: payload.bpjsStore ?? 0,
      // Versions 1 and 2 came before PPh 21.
      pph21: payload.pph21 ?? 0,
      taxGross: payload.taxGross ?? 0,
      taxPension: payload.taxPension ?? 0,
      // Versions 1 to 4 came before THR and bonus.
      bonus: payload.bonus ?? 0,
      extrasJson: canonicalJson(payload.extraIds ?? []),
    })
    .execute();
};

export const thrTermsSetApplier: Applier = async (db, op) => {
  const payload = payloadOf<{ holiday: string; startDay: string }>(op);
  await db
    .insertInto('payThrTerms')
    .values({
      id: op.id,
      tenantId: op.tenantId,
      storeId: storeOf(op),
      userId: op.entityId,
      holiday: payload.holiday,
      startDay: payload.startDay,
      setBy: op.userId,
      setAt: op.timestamp,
    })
    .execute();
};

export const extraRecordedApplier: Applier = async (db, op) => {
  const payload = payloadOf<{
    userId: string;
    kind: string;
    amount: number;
    account: string | null;
    note: string | null;
    holiday: string | null;
    holidayDay: string | null;
    pph21?: number | null;
  }>(op);
  await db
    .insertInto('payExtras')
    .values({
      id: op.entityId,
      tenantId: op.tenantId,
      storeId: storeOf(op),
      userId: payload.userId,
      kind: payload.kind,
      amount: payload.amount,
      account: payload.account,
      note: payload.note,
      holiday: payload.holiday,
      holidayDay: payload.holidayDay,
      // Version 1 left it all to a month's pay.
      pph21: payload.pph21 ?? null,
      createdBy: op.userId,
      createdAt: op.timestamp,
      ...notVoided,
    })
    .execute();
};

export const commissionAdjustedApplier: Applier = async (db, op) => {
  const payload = payloadOf<{ userId: string; amount: number; reason: string }>(op);
  await db
    .insertInto('payAdjustments')
    .values({
      id: op.entityId,
      tenantId: op.tenantId,
      storeId: storeOf(op),
      userId: payload.userId,
      amount: payload.amount,
      reason: payload.reason,
      createdBy: op.userId,
      createdAt: op.timestamp,
      ...notVoided,
    })
    .execute();
};

/** A cancel marks its record; a second cancel (two owners, offline) changes nothing. */
function voidApplier(
  table: 'payAdvances' | 'payRepayments' | 'payPayouts' | 'payExtras' | 'payAdjustments',
): Applier {
  return async (db, op) => {
    const { reason } = payloadOf<{ reason: string }>(op);
    await db
      .updateTable(table)
      .set({ voidedBy: op.userId, voidedAt: op.timestamp, voidReason: reason })
      .where('id', '=', op.entityId)
      .where('tenantId', '=', op.tenantId)
      .where('voidedAt', 'is', null)
      .execute();
  };
}

export const advanceVoidedApplier = voidApplier('payAdvances');
export const repaymentVoidedApplier = voidApplier('payRepayments');
export const payoutVoidedApplier = voidApplier('payPayouts');
export const extraVoidedApplier = voidApplier('payExtras');
export const adjustmentVoidedApplier: Applier = voidApplier('payAdjustments');

export const payAttendanceTable: ProjectionTableManifest = {
  columns: {
    id: 'text',
    tenant_id: 'text',
    store_id: 'text',
    user_id: 'text',
    kind: 'text',
    at: 'integer',
    photo_json: 'text',
    lat_e6: 'integer',
    lng_e6: 'integer',
    accuracy_m: 'integer',
  },
  primaryKey: ['id'],
  entityType: PAY_ATTENDANCE_ENTITY,
  entityIdColumn: 'id',
  projectionVersion: 1,
};

export const payStoreAttendanceTable: ProjectionTableManifest = {
  columns: {
    id: 'text',
    tenant_id: 'text',
    store_id: 'text',
    start_minutes: 'integer',
    lat_e6: 'integer',
    lng_e6: 'integer',
    set_by: 'text',
    set_at: 'integer',
  },
  primaryKey: ['id'],
  entityType: PAY_STORE_ATTENDANCE_ENTITY,
  entityIdColumn: 'store_id',
  projectionVersion: 1,
};

export const payLeavesTable: ProjectionTableManifest = {
  columns: {
    id: 'text',
    tenant_id: 'text',
    store_id: 'text',
    user_id: 'text',
    kind: 'text',
    from_day: 'text',
    to_day: 'text',
    from_minutes: 'integer',
    to_minutes: 'integer',
    note: 'text',
    created_by: 'text',
    created_at: 'integer',
    voided_by: 'text',
    voided_at: 'integer',
  },
  primaryKey: ['id'],
  entityType: PAY_LEAVE_ENTITY,
  entityIdColumn: 'id',
  projectionVersion: 1,
};

export const paySchedulesTable: ProjectionTableManifest = {
  columns: {
    id: 'text',
    tenant_id: 'text',
    store_id: 'text',
    user_id: 'text',
    week_json: 'text',
    set_by: 'text',
    set_at: 'integer',
  },
  primaryKey: ['id'],
  entityType: PAY_SCHEDULE_ENTITY,
  entityIdColumn: 'user_id',
  projectionVersion: 1,
};

export const payWorkDaysTable: ProjectionTableManifest = {
  columns: {
    id: 'text',
    tenant_id: 'text',
    store_id: 'text',
    user_id: 'text',
    day: 'text',
    work_json: 'text',
    set_by: 'text',
    set_at: 'integer',
  },
  primaryKey: ['id'],
  entityType: PAY_SCHEDULE_ENTITY,
  entityIdColumn: 'user_id',
  projectionVersion: 1,
};

export const payClockCorrectionsTable: ProjectionTableManifest = {
  columns: {
    id: 'text',
    tenant_id: 'text',
    store_id: 'text',
    user_id: 'text',
    kind: 'text',
    at: 'integer',
    note: 'text',
    created_by: 'text',
    created_at: 'integer',
    voided_by: 'text',
    voided_at: 'integer',
  },
  primaryKey: ['id'],
  entityType: PAY_CLOCK_CORRECTION_ENTITY,
  entityIdColumn: 'id',
  projectionVersion: 1,
};

/** A clock and where its device was: the place comes from the signed envelope, never the payload. */
export const clockedApplier: Applier = async (db, op) => {
  const payload = payloadOf<{ kind: string; photo: unknown }>(op);
  const place = clockPlaceOf(op.location);
  await db
    .insertInto('payAttendance')
    .values({
      id: op.entityId,
      tenantId: op.tenantId,
      storeId: storeOf(op),
      userId: op.userId,
      kind: payload.kind,
      at: op.timestamp,
      photoJson: canonicalJson(payload.photo),
      latE6: place?.spot.latE6 ?? null,
      lngE6: place?.spot.lngE6 ?? null,
      accuracyM: place?.accuracyMeters ?? null,
    })
    .execute();
};

export const attendanceSetApplier: Applier = async (db, op) => {
  // Version 1 had no grace: its start time kept the default.
  const payload = payloadOf<{
    startMinutes: number | null;
    graceMinutes?: number;
    spot: Spot | null;
  }>(op);
  await db
    .insertInto('payStoreAttendance')
    .values({
      id: op.id,
      tenantId: op.tenantId,
      storeId: op.entityId,
      startMinutes: payload.startMinutes,
      graceMinutes: payload.graceMinutes ?? LATE_GRACE_MINUTES,
      latE6: payload.spot?.latE6 ?? null,
      lngE6: payload.spot?.lngE6 ?? null,
      setBy: op.userId,
      setAt: op.timestamp,
    })
    .execute();
};

export const leaveRecordedApplier: Applier = async (db, op) => {
  const payload = payloadOf<{
    userId: string;
    kind: string;
    fromDay: string;
    days: number;
    note: string | null;
    fromMinutes?: number | null;
    toMinutes?: number | null;
  }>(op);
  await db
    .insertInto('payLeaves')
    .values({
      id: op.entityId,
      tenantId: op.tenantId,
      storeId: storeOf(op),
      userId: payload.userId,
      kind: payload.kind,
      fromDay: payload.fromDay,
      toDay: leaveLastDay(payload),
      fromMinutes: payload.fromMinutes ?? null,
      toMinutes: payload.toMinutes ?? null,
      note: payload.note,
      createdBy: op.userId,
      createdAt: op.timestamp,
      voidedBy: null,
      voidedAt: null,
    })
    .execute();
};

/** Leave taken away; a second (two devices, offline) changes nothing. */
export const leaveVoidedApplier: Applier = async (db, op) => {
  await db
    .updateTable('payLeaves')
    .set({ voidedBy: op.userId, voidedAt: op.timestamp })
    .where('id', '=', op.entityId)
    .where('tenantId', '=', op.tenantId)
    .where('voidedAt', 'is', null)
    .execute();
};

export const scheduleSetApplier: Applier = async (db, op) => {
  const { week } = payloadOf<{ week: unknown }>(op);
  await db
    .insertInto('paySchedules')
    .values({
      id: op.id,
      tenantId: op.tenantId,
      storeId: storeOf(op),
      userId: op.entityId,
      weekJson: canonicalJson(week),
      setBy: op.userId,
      setAt: op.timestamp,
    })
    .execute();
};

export const workDaySetApplier: Applier = async (db, op) => {
  const { day, work } = payloadOf<{ day: string; work: unknown }>(op);
  await db
    .insertInto('payWorkDays')
    .values({
      id: op.id,
      tenantId: op.tenantId,
      storeId: storeOf(op),
      userId: op.entityId,
      day,
      workJson: canonicalJson(work),
      setBy: op.userId,
      setAt: op.timestamp,
    })
    .execute();
};

export const clockCorrectedApplier: Applier = async (db, op) => {
  const payload = payloadOf<{ userId: string; kind: string; at: number; note: string }>(op);
  await db
    .insertInto('payClockCorrections')
    .values({
      id: op.entityId,
      tenantId: op.tenantId,
      storeId: storeOf(op),
      userId: payload.userId,
      kind: payload.kind,
      at: payload.at,
      note: payload.note,
      createdBy: op.userId,
      createdAt: op.timestamp,
      voidedBy: null,
      voidedAt: null,
    })
    .execute();
};

/** An added clock taken away; a second (two devices, offline) changes nothing. */
export const clockCorrectionVoidedApplier: Applier = async (db, op) => {
  await db
    .updateTable('payClockCorrections')
    .set({ voidedBy: op.userId, voidedAt: op.timestamp })
    .where('id', '=', op.entityId)
    .where('tenantId', '=', op.tenantId)
    .where('voidedAt', 'is', null)
    .execute();
};

// The `pay` commands. Whether each may be recorded is its op's rule, run here before saving and on
// the server on push; the commands only work out what the screens leave to the app (the commission
// a payout pays, the installment it can take) and record the ops that go together. Money a record
// moves goes into the money ledger with it, under the record's own id (money payouts.ts), so Kas
// shows it and the drawer's book stays right: first, so the record's rule can require it, except
// for a month's pay and its installment, whose ledger side follows them.
import { z } from 'zod';

import { zMediaRef, zStoreDay } from '@bolusi/schemas';

import { DomainError, type CommandContext, type CommandHandlerResult } from '@bolusi/core';

import { seesExpected } from '../money/kas.js';
import { STAFF_DUES_CATEGORY } from '../money/categories.js';
import {
  MONEY_CATEGORIES_ENTITY,
  MONEY_ENTRY_ENTITY,
  MONEY_OP,
  movesNoStoreMoney,
} from '../money/constants.js';
import { zSettledFrom } from '../money/operations.js';
import { drawerForMoveQuery, moneyCategoriesQuery } from '../money/queries.js';
import { MONEY_REFUSALS } from '../money/rules.js';
import { zOptionalText } from '../shared/optional-text.js';
import {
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
  BPJS_PROGRAMMES,
  heldBpjs,
  NO_BPJS,
  zBpjsProgrammes,
  zBpjsRates,
  zBpjsWage,
  type BpjsFigures,
} from './bpjs.js';
import {
  heldTax,
  monthTax,
  taxMethodOf,
  zPtkpStatus,
  type TaxContext,
  type TaxMethod,
} from './pph21.js';
import { NO_MONTH_PAY } from './bpjs-records.js';
import {
  zCommissionPercent,
  zGivenAccount,
  zHeldTax,
  zPayAccount,
  zPayOutAccount,
} from './operations.js';
import {
  zAttendanceKind,
  zGraceMinutes,
  leaveHoursFit,
  zLeaveDays,
  zLeaveKind,
  zSpot,
  zStartMinutes,
} from './attendance.js';
import { zDayWork, zWorkWeek } from './schedule.js';
import { zThrHoliday, type PayoutExtras } from './thr.js';
import { repaymentAccountOf } from './payout.js';
import { PAY_REFUSALS } from './rules.js';
import { kasbonQuery, payPersonQuery } from './queries.js';

const zUserId = z.string().min(1);
const zAmount = z.number().int().min(1).max(MAX_PAY_AMOUNT);
const zReason = z.string().trim().min(1).max(MAX_PAY_NOTE);

/**
 * From the drawer, nobody who sees the drawer pays out more than its book says is in it (as a cash
 * move, money commands.ts); the server records cash as it really moved.
 */
async function requireCashInDrawer(
  ctx: CommandContext,
  account: string,
  amount: number,
): Promise<void> {
  if (movesNoStoreMoney(account)) return;
  if (
    !seesExpected(
      (permission) => ctx.colleagueHasPermission(ctx.userId, permission),
      (permission) => ctx.limitOf(permission),
    )
  )
    return;
  // A bank account is not a drawer: the query reads only a drawer this person uses.
  const drawer = (await ctx.query(drawerForMoveQuery, { counts: 0, drawer: account })).rows[0]
    ?.expected;
  if (drawer !== undefined && amount > drawer) {
    throw MONEY_REFUSALS.refuseOnDevice('moveAboveDrawer', {
      code: 'VALIDATION_FAILED',
      details: { field: 'amount', issue: `at most ${Math.max(0, drawer)}` },
    });
  }
}

/** The ledger's side of a pay record, under the record's own id. */
function moneyOp(
  ctx: CommandContext,
  type: string,
  id: string,
  payload: Readonly<Record<string, unknown>>,
) {
  return ctx.op({ type, entityType: MONEY_ENTRY_ENTITY, entityId: id, payload });
}

// ── terms ────────────────────────────────────────────────────────────────────────────────────

export const setTermsInput = z
  .object({
    userId: zUserId,
    salary: z.number().int().min(0).max(MAX_PAY_AMOUNT),
    commissionPercent: zCommissionPercent.nullable().default(null),
  })
  .strict();

export function setTermsHandler(
  input: z.output<typeof setTermsInput>,
  ctx: CommandContext,
): CommandHandlerResult<null> {
  const op = ctx.op({
    type: PAY_OP.termsSet,
    entityType: PAY_EMPLOYEE_ENTITY,
    entityId: input.userId,
    payload: { salary: input.salary, commissionPercent: input.commissionPercent },
  });
  return { ops: [op], result: null };
}

export const setStoreCommissionInput = z
  .object({ commissionPercent: zCommissionPercent.nullable() })
  .strict();

export function setStoreCommissionHandler(
  input: z.output<typeof setStoreCommissionInput>,
  ctx: CommandContext,
): CommandHandlerResult<null> {
  if (ctx.storeId === null) {
    throw new DomainError('VALIDATION_FAILED', { field: 'storeId', issue: 'no store' });
  }
  const op = ctx.op({
    type: PAY_OP.storeCommissionSet,
    entityType: PAY_STORE_ENTITY,
    entityId: ctx.storeId,
    payload: { commissionPercent: input.commissionPercent },
  });
  return { ops: [op], result: null };
}

/** Commission on sales: off by default, the same percentage of a sale's profit to its seller. */
export function setStoreSalesCommissionHandler(
  input: z.output<typeof setStoreCommissionInput>,
  ctx: CommandContext,
): CommandHandlerResult<null> {
  if (ctx.storeId === null) {
    throw new DomainError('VALIDATION_FAILED', { field: 'storeId', issue: 'no store' });
  }
  const op = ctx.op({
    type: PAY_OP.storeSalesCommissionSet,
    entityType: PAY_STORE_ENTITY,
    entityId: ctx.storeId,
    payload: { commissionPercent: input.commissionPercent },
  });
  return { ops: [op], result: null };
}

/** The technician's own percentage of the fee on "Beli + pasang sparepart"; null clears it. */
export function setStoreInstallCommissionHandler(
  input: z.output<typeof setStoreCommissionInput>,
  ctx: CommandContext,
): CommandHandlerResult<null> {
  if (ctx.storeId === null) {
    throw new DomainError('VALIDATION_FAILED', { field: 'storeId', issue: 'no store' });
  }
  const op = ctx.op({
    type: PAY_OP.storeInstallCommissionSet,
    entityType: PAY_STORE_ENTITY,
    entityId: ctx.storeId,
    payload: { commissionPercent: input.commissionPercent },
  });
  return { ops: [op], result: null };
}

// ── attendance ─────────────────────────────────────────────────────────────────────────────────

export const clockInput = z.object({ kind: zAttendanceKind, photo: zMediaRef }).strict();

/** The signed-in person clocks in or out; the runtime stamps where the device is on the op. */
export function clockHandler(
  input: z.output<typeof clockInput>,
  ctx: CommandContext,
): CommandHandlerResult<{ clockId: string }> {
  if (ctx.storeId === null) {
    throw new DomainError('VALIDATION_FAILED', { field: 'storeId', issue: 'no store' });
  }
  const clockId = ctx.newId();
  const op = ctx.op({
    type: PAY_OP.clocked,
    entityType: PAY_ATTENDANCE_ENTITY,
    entityId: clockId,
    payload: { kind: input.kind, photo: input.photo },
  });
  return { ops: [op], result: { clockId } };
}

export const setAttendanceInput = z
  .object({
    startMinutes: zStartMinutes.nullable(),
    graceMinutes: zGraceMinutes,
    spot: zSpot.nullable(),
  })
  .strict();

/** The store's start time, its grace and spot, which the late list and the far check read. */
export function setAttendanceHandler(
  input: z.output<typeof setAttendanceInput>,
  ctx: CommandContext,
): CommandHandlerResult<null> {
  if (ctx.storeId === null) {
    throw new DomainError('VALIDATION_FAILED', { field: 'storeId', issue: 'no store' });
  }
  const op = ctx.op({
    type: PAY_OP.attendanceSet,
    entityType: PAY_STORE_ATTENDANCE_ENTITY,
    entityId: ctx.storeId,
    payload: {
      startMinutes: input.startMinutes,
      graceMinutes: input.graceMinutes,
      spot: input.spot,
    },
  });
  return { ops: [op], result: null };
}

// ── leave ──────────────────────────────────────────────────────────────────────────────────────

export const recordLeaveInput = z
  .object({
    userId: zUserId,
    kind: zLeaveKind,
    fromDay: zStoreDay,
    days: zLeaveDays,
    note: zOptionalText(MAX_PAY_NOTE),
    /** An izin of part of a day: from which time until which. */
    fromMinutes: zStartMinutes.nullable().default(null),
    toMinutes: zStartMinutes.nullable().default(null),
  })
  .strict()
  .refine(leaveHoursFit, 'hours only for an izin of one day');

/** The record of leave, as recording, changing and approving it make it. */
export function leaveRecord(input: z.output<typeof recordLeaveInput>) {
  return {
    userId: input.userId,
    kind: input.kind,
    fromDay: input.fromDay,
    days: input.days,
    note: input.note,
    fromMinutes: input.fromMinutes,
    toMinutes: input.toMinutes,
    /** The record it was changed from: none for leave recorded anew. */
    replaces: null as string | null,
  };
}

/** Someone's cuti, izin, sakit or libur from a day, for a number of days. */
export function recordLeaveHandler(
  input: z.output<typeof recordLeaveInput>,
  ctx: CommandContext,
): CommandHandlerResult<{ leaveId: string }> {
  if (ctx.storeId === null) {
    throw new DomainError('VALIDATION_FAILED', { field: 'storeId', issue: 'no store' });
  }
  const leaveId = ctx.newId();
  const op = ctx.op({
    type: PAY_OP.leaveRecorded,
    entityType: PAY_LEAVE_ENTITY,
    entityId: leaveId,
    payload: leaveRecord(input),
  });
  return { ops: [op], result: { leaveId } };
}

export const changeLeaveInput = z
  .object({ id: z.string().min(1), leave: recordLeaveInput })
  .strict();

/** Recorded leave changed: the old record gives way to the new one, both or neither. */
export function changeLeaveHandler(
  input: z.output<typeof changeLeaveInput>,
  ctx: CommandContext,
): CommandHandlerResult<{ leaveId: string }> {
  const leaveId = ctx.newId();
  const ops = [
    ctx.op({
      type: PAY_OP.leaveVoided,
      entityType: PAY_LEAVE_ENTITY,
      entityId: input.id,
      payload: { replacedBy: leaveId },
    }),
    ctx.op({
      type: PAY_OP.leaveRecorded,
      entityType: PAY_LEAVE_ENTITY,
      entityId: leaveId,
      payload: { ...leaveRecord(input.leave), replaces: input.id },
    }),
  ];
  return { ops, result: { leaveId } };
}

export const voidLeaveInput = z.object({ id: z.string().min(1) }).strict();

/** Leave recorded by mistake, taken away. */
export function voidLeaveHandler(
  input: z.output<typeof voidLeaveInput>,
  ctx: CommandContext,
): CommandHandlerResult<null> {
  const op = ctx.op({
    type: PAY_OP.leaveVoided,
    entityType: PAY_LEAVE_ENTITY,
    entityId: input.id,
    payload: { replacedBy: null },
  });
  return { ops: [op], result: null };
}

// ── days off and forgotten clocks ──────────────────────────────────────────────────────────────

export const setScheduleInput = z
  .object({
    userId: zUserId,
    week: zWorkWeek,
    /** A day set apart before, which goes by the new week again. */
    usualOn: zStoreDay.nullable().default(null),
  })
  .strict();

const workDayOp = (
  ctx: CommandContext,
  { userId, day, work }: z.output<typeof setWorkDayInput>,
): ReturnType<CommandContext['op']> =>
  ctx.op({
    type: PAY_OP.workDaySet,
    entityType: PAY_SCHEDULE_ENTITY,
    entityId: userId,
    payload: { day, work },
  });

/** Someone's days off and start times, from now on. */
export function setScheduleHandler(
  { userId, week, usualOn }: z.output<typeof setScheduleInput>,
  ctx: CommandContext,
): CommandHandlerResult<null> {
  const op = ctx.op({
    type: PAY_OP.scheduleSet,
    entityType: PAY_SCHEDULE_ENTITY,
    entityId: userId,
    payload: { week },
  });
  return {
    ops: usualOn === null ? [op] : [op, workDayOp(ctx, { userId, day: usualOn, work: 'usual' })],
    result: null,
  };
}

export const setWorkDayInput = z
  .object({ userId: zUserId, day: zStoreDay, work: zDayWork })
  .strict();

/** One day of someone's, apart from their week. */
export function setWorkDayHandler(
  input: z.output<typeof setWorkDayInput>,
  ctx: CommandContext,
): CommandHandlerResult<null> {
  return { ops: [workDayOp(ctx, input)], result: null };
}

export const correctClockInput = z
  .object({
    userId: zUserId,
    kind: zAttendanceKind,
    /** When they came or went. */
    at: z.number().int().positive(),
    note: zReason,
  })
  .strict();

/** A clock someone forgot, added at the time they came or went; run by approving their ask too. */
export function correctClockHandler(
  input: z.output<typeof correctClockInput>,
  ctx: CommandContext,
): CommandHandlerResult<{ correctionId: string }> {
  const correctionId = ctx.newId();
  const op = ctx.op({
    type: PAY_OP.clockCorrected,
    entityType: PAY_CLOCK_CORRECTION_ENTITY,
    entityId: correctionId,
    payload: { userId: input.userId, kind: input.kind, at: input.at, note: input.note },
  });
  return { ops: [op], result: { correctionId } };
}

export const voidClockCorrectionInput = z.object({ id: z.string().min(1) }).strict();

/** An added clock taken away again. */
export function voidClockCorrectionHandler(
  input: z.output<typeof voidClockCorrectionInput>,
  ctx: CommandContext,
): CommandHandlerResult<null> {
  const op = ctx.op({
    type: PAY_OP.clockCorrectionVoided,
    entityType: PAY_CLOCK_CORRECTION_ENTITY,
    entityId: input.id,
    payload: {},
  });
  return { ops: [op], result: null };
}

// ── BPJS ─────────────────────────────────────────────────────────────────────────────────────

export const setBpjsInput = z.object({ on: z.boolean(), rates: zBpjsRates }).strict();

type OpDraft = ReturnType<CommandContext['op']>;

/**
 * Turning BPJS or PPh 21 on adds the store cost its payments are recorded under, unless the list
 * has it: a business without either never sees it.
 */
async function staffDuesCategory(ctx: CommandContext, on: boolean): Promise<OpDraft[]> {
  if (!on) return [];
  const before = (await ctx.query(moneyCategoriesQuery, {})).rows[0]!.expense;
  if (before.some((item) => item.id === STAFF_DUES_CATEGORY)) return [];
  return [
    ctx.op({
      type: MONEY_OP.categoriesChanged,
      entityType: MONEY_CATEGORIES_ENTITY,
      entityId: ctx.tenantId,
      payload: {
        kind: 'expense',
        items: [...before, { id: STAFF_DUES_CATEGORY, name: null, active: true }],
      },
    }),
  ];
}

/** BPJS on for the whole business with its rates, or off. */
export async function setBpjsHandler(
  input: z.output<typeof setBpjsInput>,
  ctx: CommandContext,
): Promise<CommandHandlerResult<null>> {
  const op = ctx.op({
    type: PAY_OP.bpjsSet,
    entityType: PAY_BUSINESS_ENTITY,
    entityId: ctx.tenantId,
    payload: { on: input.on, rates: input.rates },
  });
  return { ops: [op, ...(await staffDuesCategory(ctx, input.on))], result: null };
}

export const setBpjsTermsInput = z
  .object({ userId: zUserId, programmes: zBpjsProgrammes, wage: zBpjsWage })
  .strict();

/** The BPJS programmes someone is in here, and the wage reported for them (null: their salary). */
export function setBpjsTermsHandler(
  input: z.output<typeof setBpjsTermsInput>,
  ctx: CommandContext,
): CommandHandlerResult<null> {
  const op = ctx.op({
    type: PAY_OP.bpjsTermsSet,
    entityType: PAY_EMPLOYEE_ENTITY,
    entityId: input.userId,
    payload: {
      programmes: BPJS_PROGRAMMES.filter((programme) => input.programmes.includes(programme)),
      wage: input.wage,
    },
  });
  return { ops: [op], result: null };
}

// ── PPh 21 ───────────────────────────────────────────────────────────────────────────────────

export const setTaxInput = z.object({ on: z.boolean() }).strict();

/** PPh 21 on for the whole business, or off. */
export async function setTaxHandler(
  input: z.output<typeof setTaxInput>,
  ctx: CommandContext,
): Promise<CommandHandlerResult<null>> {
  const op = ctx.op({
    type: PAY_OP.taxSet,
    entityType: PAY_BUSINESS_ENTITY,
    entityId: ctx.tenantId,
    payload: { on: input.on },
  });
  return { ops: [op, ...(await staffDuesCategory(ctx, input.on))], result: null };
}

export const setTaxTermsInput = z.object({ userId: zUserId, ptkp: zPtkpStatus }).strict();

/** Someone's PTKP status here. */
export function setTaxTermsHandler(
  input: z.output<typeof setTaxTermsInput>,
  ctx: CommandContext,
): CommandHandlerResult<null> {
  const op = ctx.op({
    type: PAY_OP.taxTermsSet,
    entityType: PAY_EMPLOYEE_ENTITY,
    entityId: input.userId,
    payload: { ptkp: input.ptkp },
  });
  return { ops: [op], result: null };
}

export const setTaxOpeningInput = z
  .object({
    userId: zUserId,
    year: z.string().regex(/^\d{4}$/),
    months: z.number().int().min(0).max(11),
    gross: z.number().int().min(0).max(MAX_PAY_AMOUNT),
    pension: z.number().int().min(0).max(MAX_PAY_AMOUNT),
    held: z.number().int().min(0).max(MAX_PAY_AMOUNT),
  })
  .strict();

/** What someone earned, and had held back, in the year's months before their PPh 21 was counted. */
export function setTaxOpeningHandler(
  { userId, ...payload }: z.output<typeof setTaxOpeningInput>,
  ctx: CommandContext,
): CommandHandlerResult<null> {
  const op = ctx.op({
    type: PAY_OP.taxOpeningSet,
    entityType: PAY_EMPLOYEE_ENTITY,
    entityId: userId,
    payload,
  });
  return { ops: [op], result: null };
}

// ── kasbon ───────────────────────────────────────────────────────────────────────────────────

export const giveAdvanceInput = z
  .object({
    userId: zUserId,
    amount: zAmount,
    account: zGivenAccount,
    reason: zReason,
    installment: zAmount,
  })
  .strict();

export async function giveAdvanceHandler(
  input: z.output<typeof giveAdvanceInput>,
  ctx: CommandContext,
): Promise<CommandHandlerResult<{ advanceId: string }>> {
  await requireCashInDrawer(ctx, input.account, input.amount);
  const advanceId = ctx.newId();
  const op = ctx.op({
    type: PAY_OP.advanceGranted,
    entityType: PAY_ADVANCE_ENTITY,
    entityId: advanceId,
    payload: {
      userId: input.userId,
      amount: input.amount,
      account: input.account,
      reason: input.reason,
      installment: input.installment,
    },
  });
  const money = moneyOp(ctx, MONEY_OP.kasbonGranted, advanceId, {
    amount: input.amount,
    account: input.account,
  });
  return { ops: [money, op], result: { advanceId } };
}

export const kasbonFromDepositInput = z
  .object({
    depositId: z.string().uuid(),
    /** Whoever deposited it, who owes it now. */
    userId: zUserId,
    amount: zAmount,
    /** Where the deposit was said to be (money's `settledFrom`), which the kasbon takes it off. */
    account: zSettledFrom,
    reason: zReason,
  })
  .strict();

/**
 * "Jadikan kasbon": a deposit an owner found missing from the statement, or cash handed to them that
 * never came, becomes a kasbon for whoever deposited it, owed back whole. One unit (core
 * op-units.ts): the kasbon's money off where the deposit was said to be, its record in Gaji, and the note on its money naming the deposit it settles.
 */
export function kasbonFromDepositHandler(
  input: z.output<typeof kasbonFromDepositInput>,
  ctx: CommandContext,
): CommandHandlerResult<{ advanceId: string }> {
  const advanceId = ctx.newId();
  return {
    ops: [
      moneyOp(ctx, MONEY_OP.kasbonGranted, advanceId, {
        amount: input.amount,
        account: input.account,
      }),
      ctx.op({
        type: PAY_OP.advanceGranted,
        entityType: PAY_ADVANCE_ENTITY,
        entityId: advanceId,
        payload: {
          userId: input.userId,
          amount: input.amount,
          account: input.account,
          reason: input.reason,
          installment: input.amount,
        },
      }),
      moneyOp(ctx, MONEY_OP.depositKasbonRecorded, advanceId, { deposit: input.depositId }),
    ],
    result: { advanceId },
  };
}

export const repayAdvanceInput = z
  .object({
    userId: zUserId,
    amount: zAmount,
    account: zPayAccount,
    note: zOptionalText(MAX_PAY_NOTE),
  })
  .strict();

/**
 * Kasbon paid back into Kas: into the drawer or a bank account, no more than this device reads as
 * owed. One recorded on a device that had not heard of an installment or a write-off since stands
 * at the server, the person owed the difference back (advances.ts).
 */
export async function repayAdvanceHandler(
  input: z.output<typeof repayAdvanceInput>,
  ctx: CommandContext,
): Promise<CommandHandlerResult<{ repaymentId: string }>> {
  const { balance } = (await ctx.query(kasbonQuery, { userId: input.userId })).rows[0]!;
  if (input.amount > balance) {
    throw PAY_REFUSALS.refuseOnDevice('aboveBalance', {
      code: 'VALIDATION_FAILED',
      details: { field: 'amount', issue: `at most ${Math.max(0, balance)}` },
    });
  }
  const repaymentId = ctx.newId();
  const op = ctx.op({
    type: PAY_OP.advanceSettled,
    entityType: PAY_REPAYMENT_ENTITY,
    entityId: repaymentId,
    payload: {
      userId: input.userId,
      amount: input.amount,
      via: input.account,
      payoutId: null,
      note: input.note,
    },
  });
  const money = moneyOp(ctx, MONEY_OP.kasbonSettled, repaymentId, {
    amount: input.amount,
    account: input.account,
  });
  return { ops: [money, op], result: { repaymentId } };
}

export const writeOffAdvanceInput = z.object({ userId: zUserId, reason: zReason }).strict();

/** An owner writes off what is left of someone's kasbon (they left and cannot pay it back). */
export async function writeOffAdvanceHandler(
  input: z.output<typeof writeOffAdvanceInput>,
  ctx: CommandContext,
): Promise<CommandHandlerResult<{ repaymentId: string }>> {
  const { balance } = (await ctx.query(kasbonQuery, { userId: input.userId })).rows[0]!;
  if (balance <= 0) {
    throw new DomainError('VALIDATION_FAILED', { field: 'userId', issue: 'no kasbon open' });
  }
  const repaymentId = ctx.newId();
  const op = ctx.op({
    type: PAY_OP.advanceSettled,
    entityType: PAY_REPAYMENT_ENTITY,
    entityId: repaymentId,
    payload: {
      userId: input.userId,
      amount: balance,
      via: WRITTEN_OFF,
      payoutId: null,
      note: input.reason,
    },
  });
  const money = moneyOp(ctx, MONEY_OP.kasbonSettled, repaymentId, {
    amount: balance,
    account: repaymentAccountOf(WRITTEN_OFF),
  });
  return { ops: [money, op], result: { repaymentId } };
}

export const setKasbonCutInput = z.object({ userId: zUserId, installment: zAmount }).strict();

/** What comes off someone's pay each month from now on, for the kasbon they owe. */
export function setKasbonCutHandler(
  input: z.output<typeof setKasbonCutInput>,
  ctx: CommandContext,
): CommandHandlerResult<null> {
  const op = ctx.op({
    type: PAY_OP.kasbonCutSet,
    entityType: PAY_KASBON_ENTITY,
    entityId: input.userId,
    payload: { installment: input.installment },
  });
  return { ops: [op], result: null };
}

export const voidInput = z.object({ id: z.string().min(1), reason: zReason }).strict();

export function voidAdvanceHandler(
  input: z.output<typeof voidInput>,
  ctx: CommandContext,
): CommandHandlerResult<null> {
  const op = ctx.op({
    type: PAY_OP.advanceVoided,
    entityType: PAY_ADVANCE_ENTITY,
    entityId: input.id,
    payload: { reason: input.reason },
  });
  const money = moneyOp(ctx, MONEY_OP.kasbonGrantedVoided, input.id, { reason: input.reason });
  return { ops: [money, op], result: null };
}

export function voidRepaymentHandler(
  input: z.output<typeof voidInput>,
  ctx: CommandContext,
): CommandHandlerResult<null> {
  const op = ctx.op({
    type: PAY_OP.repaymentVoided,
    entityType: PAY_REPAYMENT_ENTITY,
    entityId: input.id,
    payload: { reason: input.reason },
  });
  const money = moneyOp(ctx, MONEY_OP.kasbonSettledVoided, input.id, { reason: input.reason });
  return { ops: [money, op], result: null };
}

// ── payouts ──────────────────────────────────────────────────────────────────────────────────

export const payMonthInput = z
  .object({
    userId: zUserId,
    month: z.string().regex(MONTH_PATTERN),
    salary: z.number().int().min(0).max(MAX_PAY_AMOUNT),
    /** The kasbon installment to take this month; capped at the balance and at what is paid. */
    deduction: z.number().int().min(0).max(MAX_PAY_AMOUNT),
    account: zPayOutAccount,
    note: zOptionalText(MAX_PAY_NOTE),
    /** When the screen showed the figures: commission is read up to then. */
    at: z.number().int(),
    /** Someone who left, paid their last month: PPh 21 settles their year. */
    leaving: z.boolean().default(false),
    /** They left in this month or before it: paid no day of it, they get no BPJS either. */
    leftBefore: z.boolean().default(false),
    /** How the form worked out PPh 21; left out, by the month and whether they left. */
    taxMethod: z.enum(['ter', 'year']).optional(),
  })
  .strict();

export interface PayoutFigures {
  readonly salary: number;
  readonly commission: number;
  /** The worker's BPJS share held back. */
  readonly bpjs: number;
  /** The store's BPJS share for the month. */
  readonly bpjsStore: number;
  /** PPh 21 held back (negative: paid back when December settles the year). */
  readonly pph21: number;
  /** The gross and the worker's JHT and JP PPh 21 was counted on (0 while it is off). */
  readonly taxGross: number;
  readonly taxPension: number;
  readonly taxMethod: TaxMethod;
  /** Bonus paid with it. */
  readonly bonus: number;
  readonly deduction: number;
  readonly paid: number;
}

/**
 * What a payout pays: all the commission owed (a take-back at most down to no pay at all; the rest
 * waits for next month) and any bonus waiting for it, the worker's BPJS share held back, then the installment as far as the
 * balance and the pay go.
 */
export function payoutFigures(input: {
  readonly salary: number;
  readonly owed: number;
  readonly deduction: number;
  readonly kasbon: number;
  /** The month's BPJS for this person (`NO_BPJS` while the business has it off). */
  readonly bpjs: BpjsFigures;
  /** The month's PPh 21 context (`NO_TAX_CONTEXT` while the business has it off). */
  readonly tax: TaxContext;
  /** The THR and bonus it takes with it (`NO_EXTRAS` for none). */
  readonly extras: PayoutExtras;
}): PayoutFigures {
  const commission = Math.max(input.owed, -input.salary);
  const { bonus, handed } = input.extras;
  const gross = input.salary + commission + bonus;
  const bpjs = heldBpjs(input.bpjs.worker, gross);
  // THR and bonus handed over before this pay are the month's income too, so their tax is held here.
  const tax = monthTax(input.tax, gross + handed, input.bpjs, bpjs);
  const pph21 = heldTax(tax.due, gross - bpjs);
  const deduction = Math.max(0, Math.min(input.deduction, input.kasbon, gross - bpjs - pph21));
  return {
    salary: input.salary,
    commission,
    bpjs,
    bpjsStore: input.bpjs.store,
    pph21,
    taxGross: tax.gross,
    taxPension: tax.pension,
    taxMethod: tax.method,
    bonus,
    deduction,
    paid: gross - bpjs - pph21 - deduction,
  };
}

export async function payMonthHandler(
  input: z.output<typeof payMonthInput>,
  ctx: CommandContext,
): Promise<CommandHandlerResult<{ payoutId: string } & PayoutFigures>> {
  // BPJS and PPh 21 are the paid month's, which may be one before this one.
  const { userId, at, month } = input;
  const statement = (await ctx.query(payPersonQuery, { userId, at, month })).rows[0]!;
  const kasbon = (await ctx.query(kasbonQuery, { userId: input.userId })).rows[0]!.balance;
  // Paid at a salary the month was not set at, part of it say, BPJS is still the usual one.
  const pay =
    input.leftBefore && input.salary === 0
      ? NO_MONTH_PAY
      : (statement.pays.find((one) => one.salary === input.salary) ?? statement.pays[0]);
  const figures = payoutFigures({
    salary: input.salary,
    owed: statement.commission.owed,
    deduction: input.deduction,
    kasbon,
    bpjs: pay?.bpjs ?? NO_BPJS,
    tax: { ...statement.tax, method: input.taxMethod ?? taxMethodOf(input.month, input.leaving) },
    extras: statement.extras,
  });
  if (figures.paid > 0) await requireCashInDrawer(ctx, input.account, figures.paid);
  const payoutId = ctx.newId();
  const repaymentId = figures.deduction > 0 ? ctx.newId() : null;
  const ops = [
    ctx.op({
      type: PAY_OP.salaryPaid,
      entityType: PAY_PAYOUT_ENTITY,
      entityId: payoutId,
      payload: {
        userId: input.userId,
        month: input.month,
        ...figures,
        extraIds: statement.extras.ids,
        repaymentId,
        account: input.account,
        note: input.note,
      },
    }),
  ];
  // Nothing leaves the drawer for a month that pays nothing (all of it went to kasbon).
  if (figures.paid > 0) {
    ops.push(
      moneyOp(ctx, MONEY_OP.salaryPaid, payoutId, {
        amount: figures.paid,
        account: input.account,
      }),
    );
  }
  if (repaymentId !== null) {
    ops.push(
      ctx.op({
        type: PAY_OP.advanceSettled,
        entityType: PAY_REPAYMENT_ENTITY,
        entityId: repaymentId,
        payload: {
          userId: input.userId,
          amount: figures.deduction,
          via: SALARY_REPAYMENT,
          payoutId,
          note: null,
        },
      }),
      moneyOp(ctx, MONEY_OP.kasbonSettled, repaymentId, {
        amount: figures.deduction,
        account: repaymentAccountOf(SALARY_REPAYMENT),
      }),
    );
  }
  return { ops, result: { payoutId, ...figures } };
}

export const voidPayoutInput = z
  .object({
    payoutId: z.string().min(1),
    repaymentId: z.string().min(1).nullable(),
    /** What the payout paid out: nothing left the drawer for a month that paid nothing. */
    paid: z.number().int().min(0).max(MAX_PAY_AMOUNT),
    reason: zReason,
  })
  .strict();

/** A payout cancelled, and its installment with it, so the kasbon is owed again. */
export function voidPayoutHandler(
  input: z.output<typeof voidPayoutInput>,
  ctx: CommandContext,
): CommandHandlerResult<null> {
  const payload = { reason: input.reason };
  const ops = [
    ctx.op({
      type: PAY_OP.payoutVoided,
      entityType: PAY_PAYOUT_ENTITY,
      entityId: input.payoutId,
      payload,
    }),
  ];
  if (input.paid > 0) ops.push(moneyOp(ctx, MONEY_OP.salaryPaidVoided, input.payoutId, payload));
  if (input.repaymentId !== null) {
    ops.push(
      ctx.op({
        type: PAY_OP.repaymentVoided,
        entityType: PAY_REPAYMENT_ENTITY,
        entityId: input.repaymentId,
        payload,
      }),
      moneyOp(ctx, MONEY_OP.kasbonSettledVoided, input.repaymentId, payload),
    );
  }
  return { ops, result: null };
}

// ── THR and bonus ────────────────────────────────────────────────────────────────────────────

export const setThrTermsInput = z
  .object({ userId: zUserId, holiday: zThrHoliday, startDay: zStoreDay })
  .strict();

/** Whose holiday someone's THR goes with, and their first day of work. */
export function setThrTermsHandler(
  input: z.output<typeof setThrTermsInput>,
  ctx: CommandContext,
): CommandHandlerResult<null> {
  const op = ctx.op({
    type: PAY_OP.thrTermsSet,
    entityType: PAY_EMPLOYEE_ENTITY,
    entityId: input.userId,
    payload: { holiday: input.holiday, startDay: input.startDay },
  });
  return { ops: [op], result: null };
}

/** A THR or bonus and, paid now, its money, which follows it as a month's pay does. */
async function giveExtra(
  ctx: CommandContext,
  payload: {
    readonly kind: 'thr' | 'bonus';
    readonly userId: string;
    readonly amount: number;
    readonly account: string | null;
    readonly holiday: string | null;
    readonly holidayDay: string | null;
    readonly note: string | null;
    readonly pph21: number | null;
  },
): Promise<CommandHandlerResult<{ extraId: string }>> {
  const { account } = payload;
  const amount = payload.amount - (payload.pph21 ?? 0);
  if (account !== null && amount > 0) await requireCashInDrawer(ctx, account, amount);
  const extraId = ctx.newId();
  const ops = [
    ctx.op({
      type: PAY_OP.extraRecorded,
      entityType: PAY_EXTRA_ENTITY,
      entityId: extraId,
      payload: { ...payload },
    }),
  ];
  if (account !== null && amount > 0) {
    ops.push(moneyOp(ctx, MONEY_OP.salaryPaid, extraId, { amount, account }));
  }
  return { ops, result: { extraId } };
}

export const payThrInput = z
  .object({
    userId: zUserId,
    amount: zAmount,
    account: zPayOutAccount,
    holiday: zThrHoliday,
    /** The day of the holiday it is for. */
    holidayDay: zStoreDay,
    note: zOptionalText(MAX_PAY_NOTE),
    /** What was held back (pph21.ts `handedOverTax`); null leaves it to a month's pay. */
    pph21: zHeldTax.nullable().default(null),
  })
  .strict();

export function payThrHandler(input: z.output<typeof payThrInput>, ctx: CommandContext) {
  return giveExtra(ctx, { kind: 'thr', ...input });
}

export const giveBonusInput = z
  .object({
    userId: zUserId,
    amount: zAmount,
    /** Null: with the next month's pay. */
    account: zPayOutAccount.nullable(),
    reason: zReason,
    /** What was held back (pph21.ts `handedOverTax`); null leaves it to a month's pay. */
    pph21: zHeldTax.nullable().default(null),
  })
  .strict();

export function giveBonusHandler(
  { userId, amount, account, reason, pph21 }: z.output<typeof giveBonusInput>,
  ctx: CommandContext,
) {
  return giveExtra(ctx, {
    kind: 'bonus',
    userId,
    amount,
    account,
    holiday: null,
    holidayDay: null,
    note: reason,
    pph21,
  });
}

export const voidExtraInput = z
  .object({
    extraId: z.string().min(1),
    /** Whether money was handed over: a bonus waiting for a month's pay moved none. */
    handed: z.boolean(),
    reason: zReason,
  })
  .strict();

/** A THR or bonus cancelled, and the money it moved with it. */
export function voidExtraHandler(
  input: z.output<typeof voidExtraInput>,
  ctx: CommandContext,
): CommandHandlerResult<null> {
  const payload = { reason: input.reason };
  const ops = [
    ctx.op({
      type: PAY_OP.extraVoided,
      entityType: PAY_EXTRA_ENTITY,
      entityId: input.extraId,
      payload,
    }),
  ];
  if (input.handed) ops.push(moneyOp(ctx, MONEY_OP.salaryPaidVoided, input.extraId, payload));
  return { ops, result: null };
}

// ── commission by hand ───────────────────────────────────────────────────────────────────────

export const adjustCommissionInput = z
  .object({
    userId: zUserId,
    amount: z.number().int().min(-MAX_PAY_AMOUNT).max(MAX_PAY_AMOUNT),
    reason: zReason,
  })
  .strict();

export function adjustCommissionHandler(
  input: z.output<typeof adjustCommissionInput>,
  ctx: CommandContext,
): CommandHandlerResult<null> {
  const op = ctx.op({
    type: PAY_OP.commissionAdjusted,
    entityType: PAY_ADJUSTMENT_ENTITY,
    entityId: ctx.newId(),
    payload: { userId: input.userId, amount: input.amount, reason: input.reason },
  });
  return { ops: [op], result: null };
}

/** A commission correction made by mistake, taken away before a payout counted it. */
export function voidAdjustmentHandler(
  input: z.output<typeof voidInput>,
  ctx: CommandContext,
): CommandHandlerResult<null> {
  const op = ctx.op({
    type: PAY_OP.adjustmentVoided,
    entityType: PAY_ADJUSTMENT_ENTITY,
    entityId: input.id,
    payload: { reason: input.reason },
  });
  return { ops: [op], result: null };
}

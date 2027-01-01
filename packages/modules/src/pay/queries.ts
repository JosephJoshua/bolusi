// The `pay` queries. Everything is this store's, scoped to the runtime-minted tenant and store.
//
// - `payPeople`: one row per person asked for (the screen passes the store's staff): their salary,
//   rate, commission owed now and kasbon. For the owners' "Gaji" list.
// - `payPerson`: one person's statement: what earned commission since their last payout, their
//   kasbon, payouts and changes by hand. The same figures a payout takes.
// - `kasbon`: balances and history only, for whoever keeps kasbon without seeing salaries.
import { z } from 'zod';

import type { QueryContext, QueryPage } from '@bolusi/core';
import { StaffAwaySchema, storeDayOf, storeMonth, zUuid, type StaffAway } from '@bolusi/schemas';

import { advanceBalance, kasbonCutOf, type KasbonCut } from './advances.js';
import { countSettledSince, settledCountsThrough } from '../money/rules.js';
import { userNames } from '../shared/user-names.js';
import type { PayoutFigures } from './commands.js';
import {
  commissionBalance,
  earnedSales,
  earnedServisan,
  type CommissionDb,
  type EarnedSale,
  type EarnedServisan,
} from './commission.js';
import {
  BPJS_DEFAULT_RATES,
  NO_BPJS,
  type BpjsFigures,
  type BpjsRates,
  type BpjsTerms,
} from './bpjs.js';
import {
  bpjsSettingAt,
  bpjsTermsAt,
  monthPays,
  monthSalaries,
  salaryAt,
  type MonthPay,
} from './bpjs-records.js';
import {
  DEFAULT_PTKP,
  NO_TAX_CONTEXT,
  openingAsk,
  openingMonthsAsked,
  taxMethodOf,
  taxYear,
  type PtkpStatus,
  type TaxContext,
  type TaxOpeningAsk,
  type TaxYear,
} from './pph21.js';
import {
  handedTaxAt,
  ptkpAt,
  ptkpOfYear,
  settledElsewhere,
  taxContextAt,
  taxOnAt,
  taxOpeningOf,
  taxYearSoFar,
} from './pph21-records.js';
import { MONTH_PATTERN, PAY_PERMISSION, percentStored } from './constants.js';
import { holidayOf, openExtras, settledExtras, thrDueAt, thrTermsAt } from './extras-records.js';
import { monthElsewhere, type PersonScope } from './elsewhere.js';
import { lastPayRecord } from './leavers.js';
import {
  dueMonth,
  zDeparted,
  NO_PAY_HISTORY,
  payMonthDue,
  monthsLeftUnpaid,
  unpaidMonths,
  type PayHistory,
  type PayMonthDue,
} from './payday.js';
import type { PayDatabase } from './schema.js';
import {
  NO_EXTRAS,
  type ExtraKind,
  type PayoutExtras,
  type ThrDue,
  type ThrHoliday,
  type ThrTerms,
} from './thr.js';
import { usualSalary, workDaysOf, type WorkDays } from './work-days.js';
import { workRulesOf } from './work-days-records.js';

type Qctx = QueryContext<PayDatabase>;

function scopeOf(qctx: Qctx): PersonScope {
  return {
    tenantId: qctx.tenantId,
    storeId: qctx.storeId ?? '',
    paidElsewhere: (userId) => qctx.paidElsewhere(userId),
  };
}

/** The projection, as the shared readers take it (they only select). */
function dbOf(qctx: Qctx): CommissionDb {
  return qctx.db as unknown as CommissionDb;
}

export interface PayTerms {
  readonly salary: number;
  /** Their own rate, or null for the store's. */
  readonly commissionPercent: number | null;
}

async function termsOf(qctx: Qctx, userIds: readonly string[]): Promise<Map<string, PayTerms>> {
  if (userIds.length === 0) return new Map();
  const rows = await qctx.db
    .selectFrom('payTerms')
    .select(['userId', 'salary', 'commissionTenths', 'setAt', 'id'])
    .where('tenantId', '=', qctx.tenantId)
    .where('storeId', '=', qctx.storeId ?? '')
    .where('userId', 'in', userIds)
    .orderBy('setAt')
    .orderBy('id')
    .execute();
  const out = new Map<string, PayTerms>();
  for (const row of rows) {
    out.set(row.userId, {
      salary: Number(row.salary),
      commissionPercent: percentStored(row.commissionTenths),
    });
  }
  return out;
}

/** The store's rate on sales now, or null while it is off. */
export async function storeSalesCommission(qctx: Qctx): Promise<number | null> {
  const row = await qctx.db
    .selectFrom('payStoreSalesRates')
    .select(['commissionTenths'])
    .where('tenantId', '=', qctx.tenantId)
    .where('storeId', '=', qctx.storeId ?? '')
    .orderBy('setAt', 'desc')
    .orderBy('id', 'desc')
    .executeTakeFirst();
  return percentStored(row?.commissionTenths ?? null);
}

/** The store's percentage of the fee on "Beli + pasang sparepart" now, or null while none is set. */
export async function storeInstallCommission(qctx: Qctx): Promise<number | null> {
  const row = await qctx.db
    .selectFrom('payStoreInstallRates')
    .select(['commissionTenths'])
    .where('tenantId', '=', qctx.tenantId)
    .where('storeId', '=', qctx.storeId ?? '')
    .orderBy('setAt', 'desc')
    .orderBy('id', 'desc')
    .executeTakeFirst();
  return percentStored(row?.commissionTenths ?? null);
}

/** The store's commission rate now, or null while it is off. */
export async function storeCommission(qctx: Qctx): Promise<number | null> {
  const row = await qctx.db
    .selectFrom('payStoreRates')
    .select(['commissionTenths'])
    .where('tenantId', '=', qctx.tenantId)
    .where('storeId', '=', qctx.storeId ?? '')
    .orderBy('setAt', 'desc')
    .orderBy('id', 'desc')
    .executeTakeFirst();
  return percentStored(row?.commissionTenths ?? null);
}

/** A paid month's BPJS as its payout recorded it: the totals, without each programme's line. */
function paidBpjs(paid: Pick<PayoutFigures, 'bpjs' | 'bpjsStore'> | undefined): BpjsFigures | null {
  return paid === undefined ? null : { lines: [], worker: paid.bpjs, store: paid.bpjsStore };
}

// ── the month to pay ───────────────────────────────────────────────────────────────────────────

/** When each person did not work at the store, by id: the device's staff list says it. */
const awayById = z.record(z.string(), z.array(StaffAwaySchema));

async function historiesOf(
  qctx: Qctx,
  userIds: readonly string[],
  at: number,
  away: Readonly<Record<string, readonly StaffAway[]>> = {},
): Promise<Map<string, PayHistory>> {
  if (userIds.length === 0) return new Map();
  const first = await qctx.db
    .selectFrom('payTerms')
    .select((eb) => ['userId', eb.fn.min('setAt').as('at')])
    .where('tenantId', '=', qctx.tenantId)
    .where('storeId', '=', qctx.storeId ?? '')
    .where('userId', 'in', userIds)
    .groupBy('userId')
    .execute();
  const paid = await qctx.db
    .selectFrom('payPayouts')
    .select(['userId', 'month', 'createdAt'])
    .where('tenantId', '=', qctx.tenantId)
    .where('storeId', '=', qctx.storeId ?? '')
    .where('userId', 'in', userIds)
    .where('voidedAt', 'is', null)
    .execute();
  const since = new Map(first.map((row) => [row.userId, storeDayOf(Number(row.at))]));
  // Asked only of who left: what falls to them after their last pay opens a month for it.
  const owed = new Set<string>();
  for (const userId of userIds) {
    if (!(away[userId] ?? []).some(({ to }) => to === null)) continue;
    const { owed: commission } = await commissionBalance(dbOf(qctx), scopeOf(qctx), userId, at);
    const { bonus } = await openExtras(qctx.db, scopeOf(qctx), userId, at, monthOf(at));
    if (commission > 0 || bonus > 0) owed.add(userId);
  }
  return new Map(
    userIds.map((userId) => [
      userId,
      {
        since: since.get(userId) ?? null,
        away: away[userId],
        owed: owed.has(userId),
        paid: paid
          .filter((row) => row.userId === userId)
          .map((row) => ({ month: row.month, paidOn: storeDayOf(Number(row.createdAt)) })),
      },
    ]),
  );
}

/** Whoever no longer works at the store, by id (`departedBy`). */
const departedById = z.record(z.string(), zDeparted);

export const payMonthDueInput = z
  .object({
    userIds: z.array(zUuid).max(500),
    /** People who left: each has a month of their own, but none opens Gaji on last month. */
    former: z.array(zUuid).max(500),
    away: awayById.optional(),
    at: z.number().int(),
  })
  .strict();

/** The month Gaji opens on, and each person's own (payday.ts `payMonthDue`). */
export const payMonthDueQuery = {
  name: 'payMonthDue',
  permission: PAY_PERMISSION.read,
  input: payMonthDueInput,
  handler: async (
    input: z.output<typeof payMonthDueInput>,
    qctx: Qctx,
  ): Promise<QueryPage<PayMonthDue>> => {
    const histories = await historiesOf(
      qctx,
      [...input.userIds, ...input.former],
      input.at,
      input.away,
    );
    return {
      rows: [payMonthDue(storeDayOf(input.at), input.userIds, histories)],
      nextCursor: null,
    };
  },
} as const;

// ── payPeople ──────────────────────────────────────────────────────────────────────────────────

/** `at`: the moment the figures are for (the screen's clock): handlers have none of their own. */
export const payPeopleInput = z
  .object({
    userIds: z.array(zUuid).max(500),
    at: z.number().int(),
    /** The month each person's figures are for (`payMonthDue`); the one `at` falls in if left out. */
    months: z.record(z.string(), z.string().regex(MONTH_PATTERN)).optional(),
    away: awayById.optional(),
    departed: departedById.optional(),
  })
  .strict();

/** Whether someone who left the store worked a month of it whose salary was never handed over. */
async function salaryOwed(
  qctx: Qctx,
  userId: string,
  history: PayHistory | undefined,
  at: number,
  taxOn: boolean,
): Promise<boolean> {
  if (history === undefined) return false;
  for (const month of monthsLeftUnpaid(storeDayOf(at), history, taxOn)) {
    const salaries = await monthSalaries(qctx.db, scopeOf(qctx), userId, month);
    if (salaries.some((salary) => salary > 0)) return true;
  }
  return false;
}

/** Each person's payouts of a month added up. */
function byPersonTotal(
  rows: readonly (readonly [string, PayoutFigures])[],
): Map<string, PayoutFigures> {
  const totals = new Map<string, PayoutFigures>();
  for (const [userId, one] of rows) {
    const sum = totals.get(userId);
    totals.set(
      userId,
      sum === undefined
        ? one
        : {
            salary: sum.salary + one.salary,
            commission: sum.commission + one.commission,
            bpjs: sum.bpjs + one.bpjs,
            bpjsStore: sum.bpjsStore + one.bpjsStore,
            pph21: sum.pph21 + one.pph21,
            taxGross: sum.taxGross + one.taxGross,
            taxPension: sum.taxPension + one.taxPension,
            taxMethod: one.taxMethod,
            bonus: sum.bonus + one.bonus,
            deduction: sum.deduction + one.deduction,
            paid: sum.paid + one.paid,
          },
    );
  }
  return totals;
}

export interface PayPersonRow {
  readonly userId: string;
  /** Null before an owner set their terms. */
  readonly terms: PayTerms | null;
  /** What the month pays by itself (`monthPays`, `usualSalary`); null before an owner set it. */
  readonly salary: number | null;
  /** The rate their commission is counted at now; null while the store's commission is off. */
  readonly percent: number | null;
  readonly commissionOwed: number;
  /** Servisan waiting for a part price before they count. */
  readonly commissionPending: number;
  /** Absent for a reader who does not keep kasbon. */
  readonly kasbon?: { readonly balance: number; readonly installment: number };
  /** The month these figures are for. */
  readonly month: string;
  /** Whether a payout for `month` stands. */
  readonly paidThisMonth: boolean;
  /** What that payout paid, when there is one. */
  readonly paid: PayoutFigures | null;
  /** The month's BPJS: as paid once paid, else as set now (nothing while BPJS is off). */
  readonly bpjs: BpjsFigures;
  /** The month's PPh 21 context; `NO_TAX_CONTEXT` while it is off. */
  readonly tax: TaxContext;
  /** The THR and bonus the month's payout takes with it; nothing once it is paid. */
  readonly extras: PayoutExtras;
  /** Whether an owner set whose holiday their THR goes with. */
  readonly thrSet: boolean;
  /** The next THR to pay them; null while none can be worked out. */
  readonly thrDue: ThrDue | null;
  /** They left with a month worked here whose salary was never handed over. */
  readonly salaryOwed: boolean;
  /** Their latest pay record at this store (`lastPayRecord`); null when they have none. */
  readonly lastPayRecord: number | null;
}

export interface PayPeople {
  readonly storeCommission: number | null;
  /** The store's rate on sales now; null while commission on sales is off (the default). */
  readonly salesCommission: number | null;
  /** The store's percentage of the fee on "Beli + pasang sparepart" now; null while none is set. */
  readonly installCommission: number | null;
  /** Whether the business holds BPJS back from pay now. */
  readonly bpjsOn: boolean;
  /** Whether the business holds PPh 21 back from pay now. */
  readonly taxOn: boolean;
  readonly month: string;
  readonly people: readonly PayPersonRow[];
}

/** `2026-11`: the store month (WIT) `at` falls in, on any device or server clock zone. */
export function monthOf(at: number): string {
  return storeMonth(at);
}

async function payPeopleHandler(
  input: z.output<typeof payPeopleInput>,
  qctx: Qctx,
): Promise<QueryPage<PayPeople>> {
  const { at } = input;
  const running = monthOf(at);
  const monthFor = (userId: string): string => input.months?.[userId] ?? running;
  const percent = await storeCommission(qctx);
  const terms = await termsOf(qctx, input.userIds);
  const earned = await earnedServisan(dbOf(qctx), scopeOf(qctx), { until: at, technicianId: null });
  const sold = await earnedSales(dbOf(qctx), scopeOf(qctx), { until: at, sellerId: null });
  const salesPercent = await storeSalesCommission(qctx);
  const seesKasbon = qctx.hasPermission(PAY_PERMISSION.advances);
  // Two payouts of one month stand when each device had not heard of the other's (Perlu dicek asks
  // the owner to cancel one): what went out is both.
  const paid = byPersonTotal(
    input.userIds.length === 0
      ? []
      : (
          await qctx.db
            .selectFrom('payPayouts')
            .select([
              'userId',
              'month',
              'salary',
              'commission',
              'deduction',
              'paid',
              'bpjs',
              'bpjsStore',
              'pph21',
              'taxGross',
              'taxPension',
              'bonus',
            ])
            .where('tenantId', '=', qctx.tenantId)
            .where('storeId', '=', qctx.storeId ?? '')
            .where('month', 'in', [...new Set(input.userIds.map(monthFor))])
            .where('voidedAt', 'is', null)
            .where('userId', 'in', input.userIds)
            .execute()
        )
          .filter((row) => row.month === monthFor(row.userId))
          .map((row): readonly [string, PayoutFigures] => [
            row.userId,
            {
              salary: Number(row.salary),
              commission: Number(row.commission),
              bpjs: Number(row.bpjs),
              bpjsStore: Number(row.bpjsStore),
              pph21: Number(row.pph21),
              taxGross: Number(row.taxGross),
              taxPension: Number(row.taxPension),
              taxMethod: taxMethodOf(row.month, false),
              bonus: Number(row.bonus),
              deduction: Number(row.deduction),
              paid: Number(row.paid),
            } satisfies PayoutFigures,
          ]),
  );
  const bpjsOn = (await bpjsSettingAt(qctx.db, qctx.tenantId, at)).on;
  const taxOn = await taxOnAt(qctx.db, qctx.tenantId, at);
  const left = input.userIds.filter((id) => (input.away?.[id] ?? []).some(({ to }) => to === null));
  const leftWith = await historiesOf(qctx, left, at, input.away);
  const rules = await workRulesOf(qctx);
  const people: PayPersonRow[] = [];
  for (const userId of input.userIds) {
    const own = terms.get(userId) ?? null;
    const month = monthFor(userId);
    const balance = await commissionBalance(dbOf(qctx), scopeOf(qctx), userId, at, earned, sold);
    const [pay] = await monthPays(qctx.db, scopeOf(qctx), userId, {
      month,
      at,
      away: input.away?.[userId],
    });
    people.push({
      userId,
      terms: own,
      salary:
        pay === undefined
          ? null
          : usualSalary(pay.salary, workDaysOf(rules, userId, month, input.away?.[userId])),
      percent: percent === null ? null : (own?.commissionPercent ?? percent),
      commissionOwed: balance.owed,
      commissionPending: balance.pending,
      ...(seesKasbon ? { kasbon: await advanceBalance(qctx.db, scopeOf(qctx), userId) } : {}),
      month,
      salaryOwed: await salaryOwed(qctx, userId, leftWith.get(userId), at, taxOn),
      paidThisMonth: paid.has(userId),
      paid: paid.get(userId) ?? null,
      bpjs: paidBpjs(paid.get(userId)) ?? pay?.bpjs ?? NO_BPJS,
      tax: taxOn
        ? await taxContextAt(qctx.db, scopeOf(qctx), userId, at, month, taxMethodOf(month, false))
        : NO_TAX_CONTEXT,
      extras: paid.has(userId)
        ? NO_EXTRAS
        : await openExtras(qctx.db, scopeOf(qctx), userId, at, month),
      thrSet: (await thrTermsAt(qctx.db, scopeOf(qctx), userId, at)) !== null,
      thrDue: await thrDueAt(qctx.db, scopeOf(qctx), userId, at, input.departed?.[userId]),
      lastPayRecord: await lastPayRecord(dbOf(qctx), scopeOf(qctx), userId, at, {
        earned,
        sold,
        kasbon: seesKasbon,
      }),
    });
  }
  return {
    rows: [
      {
        storeCommission: percent,
        salesCommission: salesPercent,
        installCommission: await storeInstallCommission(qctx),
        bpjsOn,
        taxOn,
        month: running,
        people,
      },
    ],
    nextCursor: null,
  };
}

export const payPeopleQuery = {
  name: 'payPeople',
  permission: PAY_PERMISSION.read,
  input: payPeopleInput,
  handler: payPeopleHandler,
} as const;

/** Marks each standing record whose drawer an owner counted and settled after it. */
async function withDrawerSettled<
  T extends { readonly createdAt: number; readonly voidedAt: number | null },
>(qctx: Qctx, rows: readonly T[], drawerOf: (row: T) => string): Promise<T[]> {
  const standing = rows.filter((row) => row.voidedAt === null);
  const through = await settledCountsThrough(
    qctx.db as unknown as Parameters<typeof settledCountsThrough>[0],
    qctx.storeId ?? '',
    standing.map(drawerOf),
  );
  return rows.map((row) => ({
    ...row,
    drawerSettled:
      row.voidedAt === null && countSettledSince(through, drawerOf(row), row.createdAt),
  }));
}

// ── payPerson ──────────────────────────────────────────────────────────────────────────────────

export const payPersonInput = z
  .object({
    userId: zUuid,
    at: z.number().int(),
    /** The month the figures are for; the one `at` falls in if left out. */
    month: z.string().regex(MONTH_PATTERN).optional(),
    /** When they did not work at this store: a month spent away is not left to pay. */
    away: z.array(StaffAwaySchema).optional(),
    departed: zDeparted.optional(),
  })
  .strict();

/** A month still open for a payout, with what is held back from it. */
export interface UnpaidMonth {
  readonly month: string;
  /** The salaries it may be paid at, each with its BPJS, the usual first (`monthPays`). */
  readonly pays: readonly MonthPay[];
  /** Their working days in it, for paying part of it. */
  readonly days: WorkDays;
  readonly bpjs: BpjsFigures;
  readonly tax: TaxContext;
  readonly extras: PayoutExtras;
}

/** One THR or bonus, standing or cancelled. */
export interface ExtraRow {
  readonly id: string;
  readonly kind: ExtraKind;
  readonly amount: number;
  /** The PPh 21 held back as it was handed over; null when a month's pay counts it. */
  readonly pph21: number | null;
  /** Null for a bonus that goes with a month's pay. */
  readonly account: string | null;
  readonly note: string | null;
  /** The day of the holiday a THR was for. */
  readonly holidayDay: string | null;
  readonly holiday: ThrHoliday | null;
  readonly createdBy: string;
  readonly createdAt: number;
  readonly voidedAt: number | null;
  readonly voidReason: string | null;
  /** The month whose pay settled it (paid it out, or counted its PPh 21); null while none has. */
  readonly settledIn: string | null;
  readonly drawerSettled: boolean;
}

export interface PayoutRow {
  readonly id: string;
  readonly month: string;
  readonly salary: number;
  readonly commission: number;
  readonly bpjs: number;
  readonly bpjsStore: number;
  readonly pph21: number;
  /** Whether PPh 21 was counted for it. */
  readonly taxed: boolean;
  readonly bonus: number;
  readonly deduction: number;
  readonly paid: number;
  readonly account: string;
  readonly note: string | null;
  readonly createdBy: string;
  readonly createdAt: number;
  readonly voidedAt: number | null;
  readonly voidReason: string | null;
  /**
   * Its drawer was counted after it and an owner settled that count, so it can no longer be cancelled
   * (the rule's `countSettledSince`).
   */
  readonly drawerSettled: boolean;
}

export interface AdjustmentRow {
  readonly id: string;
  readonly amount: number;
  readonly reason: string;
  readonly createdBy: string;
  readonly createdAt: number;
  readonly voidedAt: number | null;
  readonly voidReason: string | null;
}

export interface PayStatement {
  readonly userId: string;
  readonly terms: PayTerms | null;
  readonly percent: number | null;
  /** The store's rate now; null while commission is off. */
  readonly storePercent: number | null;
  readonly commission: {
    readonly earned: number;
    readonly adjusted: number;
    readonly paid: number;
    readonly owed: number;
    readonly pending: number;
    /**
     * What work counted in an earlier payout added or took off since (a return, a refund, a price
     * put right), with anything that payout could not take back.
     */
    readonly before: number;
  };
  /** Servisan earned since their last payout, and every one still waiting for a part price. */
  readonly servisan: readonly EarnedServisan[];
  /** The store's rate on sales now; null while it is off. */
  readonly salesPercent: number | null;
  /** The store's percentage of the fee on "Beli + pasang sparepart" now; null while none is set. */
  readonly installPercent: number | null;
  /** Sales earned since their last payout, and every one still waiting for a price. */
  readonly sales: readonly EarnedSale[];
  readonly adjustments: readonly AdjustmentRow[];
  readonly payouts: readonly PayoutRow[];
  /** Absent for a reader who does not keep kasbon. */
  readonly kasbon?: KasbonStatement;
  /** Whether the business holds BPJS back from pay now. */
  readonly bpjsOn: boolean;
  /** Their BPJS programmes here; null while an owner has set none. */
  readonly bpjsTerms: BpjsTerms | null;
  /** The salaries the month may be paid at, the usual first; empty before an owner set one. */
  readonly pays: readonly MonthPay[];
  /** Their working days in the month, for paying part of it. */
  readonly days: WorkDays;
  /** The month's BPJS: as paid once paid, else as set now. */
  readonly bpjs: BpjsFigures;
  /** Whether another store already paid BPJS for them this month: only the rest is due here. */
  readonly bpjsElsewhere: boolean;
  /** Whether the business holds PPh 21 back now, and their PTKP status here (null: none set). */
  readonly taxOn: boolean;
  readonly ptkp: PtkpStatus | null;
  /** The month's PPh 21 context; `NO_TAX_CONTEXT` while it is off. */
  readonly tax: TaxContext;
  /** How a THR or bonus handed over now is taxed there and then; null: a month's pay counts it. */
  readonly taxNow: TaxContext | null;
  /** The year of `month` so far as the A1 slip reports it; null when nothing was taxed in it. */
  readonly taxYear: TaxYear | null;
  /** The year's months before PPh 21 was counted, for an owner to enter; null when there are none. */
  readonly taxOpening: TaxOpeningAsk | null;
  /** The month these figures are for, and whether it is paid. */
  readonly month: string;
  readonly paidThisMonth: boolean;
  /** The other months still open for a payout, oldest first (payday.ts `unpaidMonths`). */
  readonly unpaid: readonly UnpaidMonth[];
  /** The THR and bonus the month's payout takes with it. */
  readonly extras: PayoutExtras;
  /** Every THR and bonus given them, newest first. */
  readonly given: readonly ExtraRow[];
  /** Whose holiday their THR goes with and their first day of work; null while an owner set none. */
  readonly thrTerms: ThrTerms | null;
  readonly thrDue: ThrDue | null;
}

/** The THR and bonus given someone, newest first, each with the month whose pay settled it. */
async function givenTo(
  qctx: Qctx,
  userId: string,
  payouts: readonly PayoutRow[],
): Promise<readonly ExtraRow[]> {
  const scope = scopeOf(qctx);
  const settled = await settledExtras(qctx.db, scope, userId);
  const months = new Map(payouts.map((row) => [row.id, row.month]));
  const rows = (
    await qctx.db
      .selectFrom('payExtras')
      .selectAll()
      .where('tenantId', '=', scope.tenantId)
      .where('storeId', '=', scope.storeId)
      .where('userId', '=', userId)
      .orderBy('createdAt', 'desc')
      .orderBy('id', 'desc')
      .execute()
  ).map((row): ExtraRow => ({
    id: row.id,
    kind: row.kind === 'thr' ? 'thr' : 'bonus',
    amount: Number(row.amount),
    pph21: row.pph21 === null ? null : Number(row.pph21),
    account: row.account,
    note: row.note,
    holiday: row.holiday === null ? null : holidayOf(row.holiday),
    holidayDay: row.holidayDay,
    createdBy: row.createdBy,
    createdAt: Number(row.createdAt),
    voidedAt: row.voidedAt === null ? null : Number(row.voidedAt),
    voidReason: row.voidReason,
    settledIn: months.get(settled.get(row.id) ?? '') ?? null,
    drawerSettled: false,
  }));
  return withDrawerSettled(qctx, rows, (row) => row.account ?? '');
}

/** Each month's pay that stands with all of its income, the THR and bonus handed over before it too. */
export function paidMonths(
  payouts: readonly PayoutRow[],
  given: readonly ExtraRow[],
): { readonly month: string; readonly taxed: boolean; readonly gross: number }[] {
  return payouts
    .filter((row) => row.voidedAt === null)
    .map((row) => ({
      month: row.month,
      taxed: row.taxed,
      gross: given
        .filter((one) => one.settledIn === row.month && one.account !== null)
        .reduce((sum, one) => sum + one.amount, row.salary + row.commission + row.bonus),
    }));
}

async function payPersonHandler(
  input: z.output<typeof payPersonInput>,
  qctx: Qctx,
): Promise<QueryPage<PayStatement>> {
  const { at } = input;
  const month = input.month ?? monthOf(at);
  const scope = scopeOf(qctx);
  const percent = await storeCommission(qctx);
  const terms = (await termsOf(qctx, [input.userId])).get(input.userId) ?? null;
  const earned = await earnedServisan(dbOf(qctx), scope, { until: at, technicianId: input.userId });
  const sold = await earnedSales(dbOf(qctx), scope, { until: at, sellerId: input.userId });
  const commission = await commissionBalance(dbOf(qctx), scope, input.userId, at, earned, sold);
  const read = (
    await qctx.db
      .selectFrom('payPayouts')
      .selectAll()
      .where('tenantId', '=', qctx.tenantId)
      .where('storeId', '=', qctx.storeId ?? '')
      .where('userId', '=', input.userId)
      .orderBy('createdAt', 'desc')
      .orderBy('id', 'desc')
      .execute()
  ).map((row): PayoutRow => ({
    id: row.id,
    month: row.month,
    salary: Number(row.salary),
    commission: Number(row.commission),
    bpjs: Number(row.bpjs),
    bpjsStore: Number(row.bpjsStore),
    pph21: Number(row.pph21),
    taxed: Number(row.taxGross) > 0,
    bonus: Number(row.bonus),
    deduction: Number(row.deduction),
    paid: Number(row.paid),
    account: row.account,
    note: row.note,
    createdBy: row.createdBy,
    createdAt: Number(row.createdAt),
    voidedAt: row.voidedAt === null ? null : Number(row.voidedAt),
    voidReason: row.voidReason,
    drawerSettled: false,
  }));
  const payouts = await withDrawerSettled(qctx, read, (row) => row.account);
  const lastPaidAt = payouts.find((row) => row.voidedAt === null)?.createdAt ?? 0;
  const thisMonth = payouts.find((row) => row.month === month && row.voidedAt === null);
  const adjustments = (
    await qctx.db
      .selectFrom('payAdjustments')
      .selectAll()
      .where('tenantId', '=', qctx.tenantId)
      .where('storeId', '=', qctx.storeId ?? '')
      .where('userId', '=', input.userId)
      .orderBy('createdAt', 'desc')
      .orderBy('id', 'desc')
      .execute()
  ).map((row): AdjustmentRow => ({
    id: row.id,
    amount: Number(row.amount),
    reason: row.reason,
    createdBy: row.createdBy,
    createdAt: Number(row.createdAt),
    voidedAt: row.voidedAt === null ? null : Number(row.voidedAt),
    voidReason: row.voidReason,
  }));
  const taxOn = await taxOnAt(qctx.db, qctx.tenantId, at);
  const ptkp = await ptkpAt(qctx.db, scope, input.userId, at);
  const yearPtkp = await ptkpOfYear(qctx.db, scope, input.userId, at, month.slice(0, 4));
  const yearSoFar = await taxYearSoFar(qctx.db, scope, input.userId, month.slice(0, 4), null);
  const paysFor = (of: string): Promise<readonly MonthPay[]> =>
    monthPays(qctx.db, scope, input.userId, { month: of, at, away: input.away });
  const rules = await workRulesOf(qctx);
  const daysIn = (of: string): WorkDays => workDaysOf(rules, input.userId, of, input.away);
  const pays = await paysFor(month);
  const taxFor = async (of: string): Promise<TaxContext> =>
    taxOn
      ? taxContextAt(
          qctx.db,
          scope,
          input.userId,
          at,
          of,
          taxMethodOf(
            of,
            // The store that pays them now settled the year already: what is left here settles it again.
            input.departed?.elsewhere === true &&
              (await settledElsewhere(scope, input.userId, of.slice(0, 4))),
          ),
        )
      : NO_TAX_CONTEXT;
  const history =
    (await historiesOf(qctx, [input.userId], at, { [input.userId]: input.away ?? [] })).get(
      input.userId,
    ) ?? NO_PAY_HISTORY;
  const unpaid: UnpaidMonth[] = [];
  const open = unpaidMonths(storeDayOf(at), history, taxOn);
  // Someone who left with nothing more to be paid here has no later pay to count it.
  const gone =
    input.departed === undefined || open.length > 0
      ? null
      : input.departed.elsewhere
        ? 'moved'
        : 'left';
  for (const of of open) {
    if (of === month) continue;
    const monthly = await paysFor(of);
    unpaid.push({
      month: of,
      pays: monthly,
      days: daysIn(of),
      bpjs: monthly[0]?.bpjs ?? NO_BPJS,
      tax: await taxFor(of),
      extras: await openExtras(qctx.db, scope, input.userId, at, of),
    });
  }
  /** Asked for this year, else for last year until its December is paid. */
  const taxOpening = async (): Promise<TaxOpeningAsk | null> => {
    if (!taxOn) return null;
    const paid = [
      ...paidMonths(payouts, given),
      ...(elsewhere?.paid ?? [])
        .filter((row) => row.pay && row.gross > 0)
        .map((row) => ({ month: row.month, taxed: true, gross: 0 })),
    ];
    for (const of of openingMonthsAsked(month, open)) {
      const ask = openingAsk({
        month: of,
        startDay: thrTerms?.startDay ?? null,
        unpaid: open[0] ?? null,
        paid,
        set: await taxOpeningOf(qctx.db, scope, input.userId, of.slice(0, 4)),
      });
      if (ask !== null) return ask;
    }
    return null;
  };
  const since = [
    ...earned.filter((row) => row.earnedAt > lastPaidAt).map((row) => row.commission ?? 0),
    ...sold.filter((row) => row.earnedAt > lastPaidAt).map((row) => row.commission ?? 0),
    ...adjustments
      .filter((row) => row.voidedAt === null && row.createdAt > lastPaidAt)
      .map((row) => row.amount),
  ].reduce((sum, amount) => sum + amount, 0);
  const elsewhere = await scope.paidElsewhere(input.userId);
  const thrTerms = (await thrTermsAt(qctx.db, scope, input.userId, at))?.terms ?? null;
  const given = await givenTo(qctx, input.userId, payouts);
  const statement: PayStatement = {
    userId: input.userId,
    terms,
    percent: percent === null ? null : (terms?.commissionPercent ?? percent),
    storePercent: percent,
    commission: { ...commission, before: commission.owed - since },
    servisan: earned
      .filter((row) => row.earnedAt > lastPaidAt || row.commission === null)
      .reverse(),
    salesPercent: await storeSalesCommission(qctx),
    installPercent: await storeInstallCommission(qctx),
    sales: sold.filter((row) => row.earnedAt > lastPaidAt || row.commission === null).reverse(),
    adjustments,
    payouts,
    ...(qctx.hasPermission(PAY_PERMISSION.advances)
      ? { kasbon: await kasbonOf(qctx, input.userId) }
      : {}),
    bpjsOn: (await bpjsSettingAt(qctx.db, qctx.tenantId, at)).on,
    bpjsTerms: await bpjsTermsAt(qctx.db, scope, input.userId, at),
    pays,
    days: daysIn(month),
    bpjs: paidBpjs(thisMonth) ?? pays[0]?.bpjs ?? NO_BPJS,
    bpjsElsewhere: elsewhere !== null && monthElsewhere(elsewhere, month).wage > 0,
    taxOn,
    ptkp,
    tax: await taxFor(month),
    taxNow: await handedTaxAt(qctx.db, scope, input.userId, at, gone),
    taxYear: yearSoFar.gross === 0 ? null : taxYear(yearPtkp ?? DEFAULT_PTKP, yearSoFar),
    taxOpening: await taxOpening(),
    month,
    paidThisMonth: thisMonth !== undefined,
    unpaid,
    extras:
      thisMonth === undefined
        ? await openExtras(qctx.db, scope, input.userId, at, month)
        : NO_EXTRAS,
    given,
    thrTerms,
    thrDue: await thrDueAt(qctx.db, scope, input.userId, at, input.departed),
  };
  return { rows: [statement], nextCursor: null };
}

/**
 * Someone's own statement, read on the server for "Gaji saya" (server routes/pay.ts): a device
 * holds nobody's pay unless its people may read everyone's, so each person asks for theirs live.
 * The same figures as `payPerson` for the month Gaji pays them for, their kasbon always on it.
 */
export async function ownStatement(
  db: unknown,
  scope: { readonly tenantId: string; readonly storeId: string; readonly userId: string },
  at: number,
  paidElsewhere: Qctx['paidElsewhere'],
  away: readonly StaffAway[] = [],
): Promise<PayStatement> {
  const qctx: Qctx = {
    db: db as Qctx['db'],
    tenantId: scope.tenantId,
    storeId: scope.storeId,
    userId: scope.userId,
    hasPermission: (permission) => permission === PAY_PERMISSION.advances,
    limitOf: () => 0,
    rolesHeld: () => [],
    paidElsewhere,
  };
  const history =
    (await historiesOf(qctx, [scope.userId], at, { [scope.userId]: away })).get(scope.userId) ??
    NO_PAY_HISTORY;
  const month = dueMonth(storeDayOf(at), history);
  return (await payPersonHandler({ userId: scope.userId, at, month, away: [...away] }, qctx))
    .rows[0]!;
}

/** The own statement, or why it could not be read: no connection, or anything else. */
export type OwnPayResult =
  | { readonly ok: true; readonly statement: PayStatement }
  | { readonly ok: false; readonly reason: 'offline' | 'failed' };

export const payPersonQuery = {
  name: 'payPerson',
  permission: PAY_PERMISSION.read,
  input: payPersonInput,
  handler: payPersonHandler,
} as const;

// ── bpjsSetting ────────────────────────────────────────────────────────────────────────────────

export const bpjsSettingInput = z.object({ at: z.number().int() }).strict();

/** The business's BPJS now; the official rates while the owner has never set any. */
export interface BpjsSettingRow {
  readonly on: boolean;
  readonly rates: BpjsRates;
  /** Whether PPh 21 is on too: both are set on the same screen. */
  readonly taxOn: boolean;
}

async function bpjsSettingHandler(
  input: z.output<typeof bpjsSettingInput>,
  qctx: Qctx,
): Promise<QueryPage<BpjsSettingRow>> {
  const setting = await bpjsSettingAt(qctx.db, qctx.tenantId, input.at);
  return {
    rows: [
      {
        on: setting.on,
        rates: setting.rates ?? BPJS_DEFAULT_RATES,
        taxOn: await taxOnAt(qctx.db, qctx.tenantId, input.at),
      },
    ],
    nextCursor: null,
  };
}

export const bpjsSettingQuery = {
  name: 'bpjsSetting',
  permission: PAY_PERMISSION.read,
  input: bpjsSettingInput,
  handler: bpjsSettingHandler,
} as const;

// ── kasbon ─────────────────────────────────────────────────────────────────────────────────────

export interface AdvanceRow {
  readonly id: string;
  readonly amount: number;
  readonly account: string;
  readonly reason: string;
  readonly installment: number;
  readonly createdBy: string;
  readonly createdAt: number;
  readonly voidedAt: number | null;
  readonly voidReason: string | null;
  /**
   * Its drawer was counted after it and an owner settled that count, so it can no longer be cancelled
   * (the rule's `countSettledSince`).
   */
  readonly drawerSettled: boolean;
}

export interface RepaymentRow {
  readonly id: string;
  readonly amount: number;
  /** A payment account, `salary` or `written_off`. */
  readonly via: string;
  readonly payoutId: string | null;
  readonly note: string | null;
  readonly createdBy: string;
  readonly createdAt: number;
  readonly voidedAt: number | null;
  readonly voidReason: string | null;
  /**
   * Its drawer was counted after it and an owner settled that count, so it can no longer be cancelled
   * (the rule's `countSettledSince`).
   */
  readonly drawerSettled: boolean;
}

export interface KasbonStatement {
  readonly balance: number;
  readonly installment: number;
  /** The monthly cut an owner set since; null while each kasbon's own stands. */
  readonly cut: KasbonCut | null;
  readonly advances: readonly AdvanceRow[];
  readonly repayments: readonly RepaymentRow[];
}

async function kasbonOf(qctx: Qctx, userId: string): Promise<KasbonStatement> {
  const scope = scopeOf(qctx);
  const { balance, installment } = await advanceBalance(qctx.db, scope, userId);
  const advances = (
    await qctx.db
      .selectFrom('payAdvances')
      .selectAll()
      .where('tenantId', '=', scope.tenantId)
      .where('storeId', '=', scope.storeId)
      .where('userId', '=', userId)
      .orderBy('createdAt', 'desc')
      .orderBy('id', 'desc')
      .execute()
  ).map((row): AdvanceRow => ({
    id: row.id,
    amount: Number(row.amount),
    account: row.account,
    reason: row.reason,
    installment: Number(row.installment),
    createdBy: row.createdBy,
    createdAt: Number(row.createdAt),
    voidedAt: row.voidedAt === null ? null : Number(row.voidedAt),
    voidReason: row.voidReason,
    drawerSettled: false,
  }));
  const repayments = (
    await qctx.db
      .selectFrom('payRepayments')
      .selectAll()
      .where('tenantId', '=', scope.tenantId)
      .where('storeId', '=', scope.storeId)
      .where('userId', '=', userId)
      .orderBy('createdAt', 'desc')
      .orderBy('id', 'desc')
      .execute()
  ).map((row): RepaymentRow => ({
    id: row.id,
    amount: Number(row.amount),
    via: row.via,
    payoutId: row.payoutId,
    note: row.note,
    createdBy: row.createdBy,
    createdAt: Number(row.createdAt),
    voidedAt: row.voidedAt === null ? null : Number(row.voidedAt),
    voidReason: row.voidReason,
    drawerSettled: false,
  }));
  return {
    balance,
    installment,
    cut: await kasbonCutOf(qctx.db, scope, userId),
    advances: await withDrawerSettled(qctx, advances, (row) => row.account),
    repayments: await withDrawerSettled(qctx, repayments, (row) => row.via),
  };
}

export const kasbonInput = z.object({ userId: zUuid }).strict();

async function kasbonHandler(
  input: z.output<typeof kasbonInput>,
  qctx: Qctx,
): Promise<QueryPage<KasbonStatement>> {
  return { rows: [await kasbonOf(qctx, input.userId)], nextCursor: null };
}

export const kasbonQuery = {
  name: 'kasbon',
  permission: PAY_PERMISSION.advances,
  input: kasbonInput,
  handler: kasbonHandler,
} as const;

export const kasbonBalancesInput = z.object({ userIds: z.array(zUuid).max(500) }).strict();

export interface KasbonBalanceRow {
  readonly userId: string;
  readonly balance: number;
  readonly installment: number;
}

async function kasbonBalancesHandler(
  input: z.output<typeof kasbonBalancesInput>,
  qctx: Qctx,
): Promise<QueryPage<KasbonBalanceRow>> {
  const rows: KasbonBalanceRow[] = [];
  for (const userId of input.userIds) {
    rows.push({ userId, ...(await advanceBalance(qctx.db, scopeOf(qctx), userId)) });
  }
  return { rows, nextCursor: null };
}

export const kasbonBalancesQuery = {
  name: 'kasbonBalances',
  permission: PAY_PERMISSION.advances,
  input: kasbonBalancesInput,
  handler: kasbonBalancesHandler,
} as const;

export const repaymentsByIdInput = z.object({ ids: z.array(zUuid).max(200) }).strict();

/** A kasbon repayment the server flagged, with what the person's kasbon reads now. */
export interface FlaggedRepaymentRow {
  readonly id: string;
  readonly userId: string;
  /** Their name on this device; null for someone it does not know. */
  readonly name: string | null;
  readonly amount: number;
  /** The account it came into, or `salary` for a payout's installment. */
  readonly via: string;
  readonly createdBy: string;
  readonly createdByName: string | null;
  readonly createdAt: number;
  readonly voidedAt: number | null;
  /** The person's kasbon now: below zero while more came back than was handed out. */
  readonly balance: number;
}

/** Flagged kasbon records with their names and what each person owes now. */
async function flaggedKasbonRows<
  T extends {
    readonly id: string;
    readonly userId: string;
    readonly amount: string | number | bigint;
    readonly createdBy: string;
    readonly createdAt: string | number | bigint;
    readonly voidedAt: string | number | bigint | null;
  },
>(qctx: Qctx, found: readonly T[]) {
  const names = await userNames(
    qctx.db,
    found.flatMap((row) => [row.userId, row.createdBy]),
  );
  const balances = new Map<string, number>();
  for (const userId of new Set(found.map((row) => row.userId))) {
    balances.set(userId, (await advanceBalance(qctx.db, scopeOf(qctx), userId)).balance);
  }
  return found.map((row) => ({
    ...row,
    name: names.get(row.userId) ?? null,
    amount: Number(row.amount),
    createdByName: names.get(row.createdBy) ?? null,
    createdAt: Number(row.createdAt),
    voidedAt: row.voidedAt === null ? null : Number(row.voidedAt),
    balance: balances.get(row.userId) ?? 0,
  }));
}

/** Whose one pay or kasbon record is. */
export interface RecordPersonRow {
  readonly id: string;
  readonly userId: string;
  /** Their name on this device; null for someone it does not know. */
  readonly name: string | null;
}

/** Whose each record among `ids` is, from `tables`. */
async function recordPeople(
  qctx: Qctx,
  tables: readonly ('payAdvances' | 'payRepayments' | 'payPayouts' | 'payExtras')[],
  ids: readonly string[],
): Promise<QueryPage<RecordPersonRow>> {
  if (ids.length === 0) return { rows: [], nextCursor: null };
  const scope = scopeOf(qctx);
  const found = (
    await Promise.all(
      tables.map((table) =>
        qctx.db
          .selectFrom(table)
          .select(['id', 'userId'])
          .where('tenantId', '=', scope.tenantId)
          .where('storeId', '=', scope.storeId)
          .where('id', 'in', ids)
          .execute(),
      ),
    )
  ).flat();
  const names = await userNames(
    qctx.db,
    found.map((row) => row.userId),
  );
  return {
    rows: found.map((row) => ({ ...row, name: names.get(row.userId) ?? null })),
    nextCursor: null,
  };
}

/** Whose each kasbon and repayment is, for Kas, whose records name nobody. */
export const kasbonPeopleQuery = {
  name: 'kasbonPeople',
  permission: PAY_PERMISSION.advances,
  input: repaymentsByIdInput,
  handler: (input: z.output<typeof repaymentsByIdInput>, qctx: Qctx) =>
    recordPeople(qctx, ['payAdvances', 'payRepayments'], input.ids),
} as const;

/** Whose each month's pay, THR and bonus is, for Kas. */
export const paidPeopleQuery = {
  name: 'paidPeople',
  permission: PAY_PERMISSION.read,
  input: repaymentsByIdInput,
  handler: (input: z.output<typeof repaymentsByIdInput>, qctx: Qctx) =>
    recordPeople(qctx, ['payPayouts', 'payExtras'], input.ids),
} as const;

/** Repayments by id, for the ones the server flagged in Perlu dicek (`kasbonOverpaid`). */
export const repaymentsByIdQuery = {
  name: 'repaymentsById',
  permission: PAY_PERMISSION.advances,
  input: repaymentsByIdInput,
  handler: async (
    input: z.output<typeof repaymentsByIdInput>,
    qctx: Qctx,
  ): Promise<QueryPage<FlaggedRepaymentRow>> => {
    if (input.ids.length === 0) return { rows: [], nextCursor: null };
    const scope = scopeOf(qctx);
    const found = await qctx.db
      .selectFrom('payRepayments')
      .select(['id', 'userId', 'amount', 'via', 'createdBy', 'createdAt', 'voidedAt'])
      .where('tenantId', '=', scope.tenantId)
      .where('storeId', '=', scope.storeId)
      .where('id', 'in', input.ids)
      .execute();
    return { rows: await flaggedKasbonRows(qctx, found), nextCursor: null };
  },
} as const;

/** A kasbon the server flagged for passing the limit, with what the person owes now. */
export type FlaggedAdvanceRow = Omit<FlaggedRepaymentRow, 'via'>;

/** Kasbon by id, for the ones the server flagged in Perlu dicek (stands-flags.ts). */
export const advancesByIdQuery = {
  name: 'advancesById',
  permission: PAY_PERMISSION.advances,
  input: repaymentsByIdInput,
  handler: async (
    input: z.output<typeof repaymentsByIdInput>,
    qctx: Qctx,
  ): Promise<QueryPage<FlaggedAdvanceRow>> => {
    if (input.ids.length === 0) return { rows: [], nextCursor: null };
    const scope = scopeOf(qctx);
    const found = await qctx.db
      .selectFrom('payAdvances')
      .select(['id', 'userId', 'amount', 'createdBy', 'createdAt', 'voidedAt'])
      .where('tenantId', '=', scope.tenantId)
      .where('storeId', '=', scope.storeId)
      .where('id', 'in', input.ids)
      .execute();
    return { rows: await flaggedKasbonRows(qctx, found), nextCursor: null };
  },
} as const;

/** A THR or bonus the server flagged. */
export interface FlaggedExtraRow {
  readonly id: string;
  readonly userId: string;
  /** Their name on this device; null for someone it does not know. */
  readonly name: string | null;
  readonly kind: ExtraKind;
  readonly amount: number;
  readonly createdBy: string;
  readonly createdByName: string | null;
  readonly createdAt: number;
  readonly voidedAt: number | null;
}

/** THR and bonus by id, for the ones the server flagged in Perlu dicek (stands-flags.ts). */
export const extrasByIdQuery = {
  name: 'extrasById',
  permission: PAY_PERMISSION.read,
  input: repaymentsByIdInput,
  handler: async (
    input: z.output<typeof repaymentsByIdInput>,
    qctx: Qctx,
  ): Promise<QueryPage<FlaggedExtraRow>> => {
    if (input.ids.length === 0) return { rows: [], nextCursor: null };
    const scope = scopeOf(qctx);
    const found = await qctx.db
      .selectFrom('payExtras')
      .select(['id', 'userId', 'kind', 'amount', 'createdBy', 'createdAt', 'voidedAt'])
      .where('tenantId', '=', scope.tenantId)
      .where('storeId', '=', scope.storeId)
      .where('id', 'in', input.ids)
      .execute();
    const names = await userNames(
      qctx.db,
      found.flatMap((row) => [row.userId, row.createdBy]),
    );
    return {
      rows: found.map((row) => ({
        id: row.id,
        userId: row.userId,
        name: names.get(row.userId) ?? null,
        kind: row.kind === 'thr' ? 'thr' : 'bonus',
        amount: Number(row.amount),
        createdBy: row.createdBy,
        createdByName: names.get(row.createdBy) ?? null,
        createdAt: Number(row.createdAt),
        voidedAt: row.voidedAt === null ? null : Number(row.voidedAt),
      })),
      nextCursor: null,
    };
  },
} as const;

export const payoutsByIdInput = z
  .object({ ids: z.array(zUuid).max(200), at: z.number().int().nonnegative() })
  .strict();

/** A month's pay the server flagged: more commission than was owed, or paid on what had changed. */
export interface FlaggedPayoutRow {
  readonly id: string;
  readonly userId: string;
  /** Their name on this device; null for someone it does not know. */
  readonly name: string | null;
  /** `2026-11`. */
  readonly month: string;
  /** The commission paid with it. */
  readonly commission: number;
  /** What was handed over. */
  readonly paid: number;
  readonly salary: number;
  /** The salary set for them when it was paid, by what is known now. */
  readonly salarySet: number;
  readonly createdBy: string;
  readonly createdByName: string | null;
  readonly createdAt: number;
  readonly voidedAt: number | null;
  /** The person's commission at `at`: below zero while more went out than they earned. */
  readonly owed: number;
}

/** Payouts by id, for the ones the server flagged in Perlu dicek (commission-flags, stands-flags). */
export const payoutsByIdQuery = {
  name: 'payoutsById',
  permission: PAY_PERMISSION.read,
  input: payoutsByIdInput,
  handler: async (
    input: z.output<typeof payoutsByIdInput>,
    qctx: Qctx,
  ): Promise<QueryPage<FlaggedPayoutRow>> => {
    if (input.ids.length === 0) return { rows: [], nextCursor: null };
    const scope = scopeOf(qctx);
    const found = await qctx.db
      .selectFrom('payPayouts')
      .select([
        'id',
        'userId',
        'month',
        'salary',
        'commission',
        'paid',
        'createdBy',
        'createdAt',
        'voidedAt',
      ])
      .where('tenantId', '=', scope.tenantId)
      .where('storeId', '=', scope.storeId)
      .where('id', 'in', input.ids)
      .execute();
    const names = await userNames(
      qctx.db,
      found.flatMap((row) => [row.userId, row.createdBy]),
    );
    const owed = new Map<string, number>();
    for (const userId of new Set(found.map((row) => row.userId))) {
      owed.set(userId, (await commissionBalance(dbOf(qctx), scope, userId, input.at)).owed);
    }
    const salarySet = new Map<string, number>();
    for (const row of found) {
      salarySet.set(row.id, await salaryAt(qctx.db, scope, row.userId, Number(row.createdAt)));
    }
    return {
      rows: found.map((row) => ({
        id: row.id,
        userId: row.userId,
        name: names.get(row.userId) ?? null,
        month: row.month,
        salary: Number(row.salary),
        salarySet: salarySet.get(row.id) ?? 0,
        commission: Number(row.commission),
        paid: Number(row.paid),
        createdBy: row.createdBy,
        createdByName: names.get(row.createdBy) ?? null,
        createdAt: Number(row.createdAt),
        voidedAt: row.voidedAt === null ? null : Number(row.voidedAt),
        owed: owed.get(row.userId) ?? 0,
      })),
      nextCursor: null,
    };
  },
} as const;

// ── openingKasbons ("Mulai menggunakan Bolusi": kasbon owed from before Bolusi) ────────────────────────

export interface OpeningKasbonRow {
  readonly id: string;
  readonly userId: string;
  readonly name: string | null;
  readonly amount: number;
  readonly installment: number;
  /** What the person's kasbon reads now, all of theirs (0 once this one is cancelled). */
  readonly balance: number;
  readonly createdAt: number;
  readonly voidedAt: number | null;
}

export const openingKasbonsInput = z.object({}).strict();

/** Every kasbon an owner entered from before Bolusi here, cancelled ones too, newest first. */
export const openingKasbonsQuery = {
  name: 'openingKasbons',
  permission: PAY_PERMISSION.advances,
  input: openingKasbonsInput,
  handler: async (
    _input: z.output<typeof openingKasbonsInput>,
    qctx: Qctx,
  ): Promise<QueryPage<OpeningKasbonRow>> => {
    const scope = scopeOf(qctx);
    const found = await qctx.db
      .selectFrom('payAdvances')
      .select(['id', 'userId', 'amount', 'installment', 'createdAt', 'voidedAt'])
      .where('tenantId', '=', scope.tenantId)
      .where('storeId', '=', scope.storeId)
      .where('account', '=', 'opening_balance')
      .orderBy('createdAt', 'desc')
      .orderBy('id', 'desc')
      .execute();
    const names = await userNames(
      qctx.db,
      found.map((row) => row.userId),
    );
    const balances = new Map<string, number>();
    for (const userId of new Set(found.map((row) => row.userId))) {
      balances.set(userId, (await advanceBalance(qctx.db, scope, userId)).balance);
    }
    return {
      rows: found.map((row) => ({
        id: row.id,
        userId: row.userId,
        name: names.get(row.userId) ?? null,
        amount: Number(row.amount),
        installment: Number(row.installment),
        balance: row.voidedAt === null ? (balances.get(row.userId) ?? 0) : 0,
        createdAt: Number(row.createdAt),
        voidedAt: row.voidedAt === null ? null : Number(row.voidedAt),
      })),
      nextCursor: null,
    };
  },
} as const;

// ── thrToPay ───────────────────────────────────────────────────────────────────────────────────

export const thrToPayInput = z
  .object({ at: z.number().int().nonnegative(), departed: departedById.optional() })
  .strict();

/** One person's THR an owner is reminded of. */
export interface ThrToPayRow extends ThrDue {
  readonly userId: string;
  /** Their name on this device; null for someone it does not know. */
  readonly name: string | null;
}

/** Every THR at this store that is near its last day or past it, the soonest first. */
export const thrToPayQuery = {
  name: 'thrToPay',
  permission: PAY_PERMISSION.read,
  input: thrToPayInput,
  handler: async (
    input: z.output<typeof thrToPayInput>,
    qctx: Qctx,
  ): Promise<QueryPage<ThrToPayRow>> => {
    const scope = scopeOf(qctx);
    const people = await qctx.db
      .selectFrom('payThrTerms')
      .select('userId')
      .distinct()
      .where('tenantId', '=', scope.tenantId)
      .where('storeId', '=', scope.storeId)
      .orderBy('userId')
      .execute();
    const names = await userNames(
      qctx.db,
      people.map((row) => row.userId),
    );
    const rows: ThrToPayRow[] = [];
    for (const { userId } of people) {
      const due = await thrDueAt(qctx.db, scope, userId, input.at, input.departed?.[userId]);
      if (due?.remind === true) rows.push({ userId, name: names.get(userId) ?? null, ...due });
    }
    return {
      rows: rows.sort((a, b) => a.deadline.localeCompare(b.deadline)),
      nextCursor: null,
    };
  },
} as const;

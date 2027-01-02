/**
 * A `PayPort` over in-memory demo pay for the browser preview and the PC demo, built by the repair
 * demo beside its ledger. Uses the module's own pure pieces (the payout figures, the commission on
 * a profit) and mirrors the rules closely enough that a reviewer sees the same flow and refusals.
 */
import type { LimitAmounts } from '@bolusi/core';
import type { StaffAway } from '@bolusi/schemas';
import { storeClock, storeDayOf, storeTime } from '@bolusi/schemas';
import { DomainError } from '@bolusi/core';

import { demoClock, type DemoClock } from '../shared/demo-clock.js';
import { STAFF_DUES_CATEGORY } from '../money/categories.js';
import { MONEY_PERMISSION, movesNoStoreMoney, SYSTEM_ACCOUNT } from '../money/constants.js';
import type { DemoMoneyLedger } from '../money/demo.js';
import type { MoneyCategoryLists } from '../money/queries.js';
import { MONEY_REFUSALS } from '../money/rules.js';
import type { DocumentSettlement } from '../money/settlements.js';
import {
  BPJS_DEFAULT_RATES,
  BPJS_PROGRAMMES,
  bpjsFigures,
  NO_BPJS,
  type BpjsFigures,
  type BpjsProgramme,
  type BpjsRates,
  type BpjsTerms,
} from './bpjs.js';
import type { AttendanceKind } from './attendance.js';
import type { ShiftClock } from './shifts.js';
import type { StoreHoursRecord } from '../repair/store-hours.js';
import { demoAttendance } from './attendance-demo.js';
import { payoutFigures, type PayoutFigures } from './commands.js';
import {
  DEFAULT_PTKP,
  NO_TAX_CONTEXT,
  NO_TAX_YEAR,
  handedOverTax,
  openingAsk,
  openingMonthsAsked,
  openingMonths,
  taxMethodOf,
  taxYear,
  type PtkpStatus,
  type TaxContext,
  type TaxMethod,
  type TaxOpening,
  type TaxYearSoFar,
} from './pph21.js';
import { kasbonLeft, withCut, type KasbonCut } from './advances.js';
import {
  balanceOf,
  commissionOf,
  earningOf,
  installPercent,
  salesPercent,
  servisanPercent,
  type EarnedSale,
  type EarnedServisan,
  type Rate,
} from './commission.js';
import { PAY_PERMISSION, SALARY_REPAYMENT, WRITTEN_OFF } from './constants.js';
import type {
  AdjustmentRow,
  AdvanceRow,
  ExtraRow,
  KasbonStatement,
  PayoutRow,
  PayPeople,
  PayStatement,
  PayTerms,
  RepaymentRow,
} from './queries.js';
import { payCancelRefusal, type PayCancel, type PayCancelFacts } from './machine.js';
import { monthOf, paidMonths } from './queries.js';
import { NO_MONTH_PAY, type MonthPay } from './bpjs-records.js';
import {
  awayAllMonth,
  departedBy,
  monthEnd,
  monthsLeftUnpaid,
  payMonthDue,
  unpaidMonths,
  type PayHistory,
} from './payday.js';
import { PAY_REFUSALS, payableMonth } from './rules.js';
import {
  extrasFor,
  monthsWorked,
  NO_EXTRAS,
  sameHoliday,
  thrAmount,
  thrDayInRange,
  thrDue,
  type PayoutExtras,
  type ThrDue,
  type ThrHoliday,
  type ThrTerms,
} from './thr.js';
import type { PayPerson, PayPort } from './runtime.js';
import { usualSalary, workDaysOf, type WorkDays } from './work-days.js';

type Input = Record<string, unknown>;
/** A demo record that a cancel marks in place. */
type Mutable<T> = { -readonly [K in keyof T]: T[K] };

/** A handed-over servisan or a sale of the made-up store, as commission is worked out from it. */
interface DemoPaidWork {
  /** When the phone went home, or the sale was rung up. */
  readonly doneAt: number;
  readonly settled: DocumentSettlement | undefined;
  /** What its parts or goods cost; null while a price is not typed yet. */
  readonly cost: number | null;
}
export type DemoServisanWork = DemoPaidWork &
  Pick<
    EarnedServisan,
    'ticketId' | 'ticketNumber' | 'device' | 'customer' | 'technicianId' | 'installFee'
  >;
export type DemoSaleWork = DemoPaidWork & Pick<EarnedSale, 'saleId' | 'saleNumber' | 'sellerId'>;

export interface DemoPayOptions {
  readonly now: number;
  /** When the made-up store is open. */
  readonly storeHours?: (() => StoreHoursRecord) | undefined;
  /** Latihan's store, where nobody left a clock out for the person practising to add. */
  readonly practising?: boolean | undefined;
  /** The made-up store's clock, when other modules' demos share it. */
  readonly clock?: DemoClock | undefined;
  /** Budi, whom the lessons are about, has no kasbon and is not in the store today. */
  readonly settled?: boolean | undefined;
  readonly actor: () => {
    readonly userId: string;
    readonly permissions: readonly string[];
    /** Set for a limited role, whose kasbon always need an owner. */
    readonly limits?: LimitAmounts | undefined;
  };
  /** The store's people, by id and name; owners among them are not paid through Gaji. */
  readonly staff: readonly PayPerson[];
  /** People who left: listed in Gaji while something is still owed (pay leavers.ts). */
  readonly former?: readonly PayPerson[];
  readonly owners: readonly string[];
  /** What a colleague may do outside Gaji: their demo role's. */
  readonly may?: ((userId: string, permission: string) => boolean) | undefined;
  readonly subscribe: (listener: () => void) => () => void;
  readonly notify: () => void;
  /** Commission on sales is on already, so what sellers earned shows. */
  readonly paysOnSales?: boolean | undefined;
  /** What was handed over and sold in the made-up store since it opened. */
  readonly servisanDone?: () => readonly DemoServisanWork[];
  readonly salesMade?: () => readonly DemoSaleWork[];
  /** The made-up Kas, whose drawers kasbon, its repayments and salaries move. */
  readonly money: Pick<
    DemoMoneyLedger,
    | 'run'
    | 'query'
    | 'payoutAccounts'
    | 'recordPayout'
    | 'voidPayout'
    | 'settledAfter'
    | 'recordDepositKasbon'
  >;
}

const DAY = 86_400_000;

/**
 * Servisan handed over and paid before the preview opens: id, number, phone, customer, days ago,
 * charge and part cost.
 */
export const DEMO_PAST_SERVISAN = [
  // Paid with last month's pay.
  ['t-198', 'WMN-0198', 'iPhone 13', 'Yulius Asmuruf', 33, 1_500_000, 750_000],
  ['t-199', 'WMN-0199', 'Samsung Galaxy A54', 'Dorkas Wanma', 30, 800_000, 350_000],
  ['t-201', 'WMN-0201', 'Samsung Galaxy A55', 'Yohanes Wenda', 9, 450_000, 180_000],
  ['t-202', 'WMN-0202', 'Oppo A78', 'Maria Rumbiak', 8, 250_000, 90_000],
  ['t-203', 'WMN-0203', 'Xiaomi Redmi Note 13', 'Petrus Kambu', 8, 350_000, 150_000],
  ['t-204', 'WMN-0204', 'Vivo Y36', 'Agustina Mandacan', 7, 200_000, 0],
  ['t-205', 'WMN-0205', 'iPhone 11', 'Fransiskus Yoku', 6, 850_000, 420_000],
  ['t-206', 'WMN-0206', 'Samsung Galaxy A15', 'Ester Ayomi', 5, 300_000, 110_000],
  ['t-207', 'WMN-0207', 'Realme C55', 'Daniel Sawaki', 4, 180_000, 60_000],
  ['t-209', 'WMN-0209', 'Infinix Hot 40', 'Lukas Tabuni', 2, 300_000, null],
] as const;

/** What the made-up records keep that the module's lists do not show. */
const HIDDEN = ['userId', 'taxGross', 'taxPension', 'taxMethod', 'extraIds'] as const;
type HiddenField = (typeof HIDDEN)[number];

/** The demo refuses a cancel as the server would (machine.ts). */
function demoCancel<K extends PayCancel>(kind: K, facts: PayCancelFacts[K]): void {
  const reason = payCancelRefusal(kind, facts);
  if (reason !== null) throw PAY_REFUSALS.refuse(reason, { code: 'INVALID_TRANSITION' });
}

/** Budi's cash repayment that came after his kasbon was written off, which Perlu dicek flags. */
export const DEMO_OVERPAID_REPAYMENT_ID = 'kr-over';

/** Budi's last month's pay, made before a return reached the office PC, which Perlu dicek flags. */
export const DEMO_OVERPAID_PAYOUT_ID = 'po-2';

/** Siti's last month's pay, made before a new salary reached the office PC: flagged likewise. */
export const DEMO_OFFLINE_PAYOUT_ID = 'po-1';

/** Yohan's kasbon, past the limit with one another phone had just given: flagged likewise. */
export const DEMO_OFFLINE_ADVANCE_ID = 'kb-2';

export {
  DEMO_FAR_CLOCK_ID,
  DEMO_TIME_OFF_CLOCK_ID,
  demoTimeOffReached,
} from './attendance-demo.js';

export function demoPayRuntime(options: DemoPayOptions): PayPort & {
  subscribe: (listener: () => void) => () => void;
  /** What this person owes on kasbon. */
  owed: (userId: string) => number;
  /** Clocks added for them on the store day of `at`, coming in or going home. */
  clocksAdded: (userId: string, kind: AttendanceKind) => readonly number[];
  clocksOf: (userId: string) => readonly ShiftClock[];
  /** Someone's leave, standing. */
  leavesOf: (userId: string) => readonly { readonly fromDay: string; readonly toDay: string }[];
} {
  const { now, actor, staff, owners, notify, money, settled = false } = options;
  let ids = 0;
  const { tick: clock } = options.clock ?? demoClock(now);
  // Never one of the seeded ids below.
  const newId = (prefix: string): string => `${prefix}-new-${String((ids += 1))}`;
  const can = (id: string): boolean => actor().permissions.includes(id);
  const limitOf = (permission: string): number | null => {
    if (!can(permission)) return 0;
    return actor().limits !== undefined && permission === PAY_PERMISSION.advances ? 0 : null;
  };
  const userId = (input: Input): string => String(input['userId']);

  const storeRates: Rate[] = [{ at: 0, percent: 10 }];
  /** Commission on sales: off, as every store starts, unless the preview wants it on. */
  const salesRates: Rate[] = options.paysOnSales === true ? [{ at: 0, percent: 5 }] : [];
  /** The installation fee's own percentage: none set, as every store starts. */
  const installRates: Rate[] = [];
  const storeRate = (): number | null => storeRates.at(-1)!.percent;
  const salesRate = (): number | null => salesRates.at(-1)?.percent ?? null;
  /** BPJS: off, as every business starts, with two people already in programmes for when it is on. */
  let bpjs: { on: boolean; rates: BpjsRates } = { on: false, rates: BPJS_DEFAULT_RATES };
  const bpjsTerms = new Map<string, BpjsTerms>([
    ['u-siti', { programmes: [...BPJS_PROGRAMMES], wage: null }],
    ['u-budi', { programmes: ['kesehatan', 'jkk', 'jkm'], wage: null }],
  ]);
  const bpjsOf = (id: string, salary: number): BpjsFigures =>
    bpjsFigures(
      bpjs.on ? { on: true, rates: bpjs.rates } : { on: false },
      bpjsTerms.get(id) ?? null,
      salary,
    );
  /** The salaries a month may be paid at, as `monthPays` reads them. */
  const awayOf = (id: string): readonly StaffAway[] | undefined =>
    (options.former ?? []).find((person) => person.id === id)?.away;
  const paysOf = (id: string, month: string): readonly MonthPay[] => {
    if (awayAllMonth(awayOf(id), month)) return [NO_MONTH_PAY];
    const set = terms.get(id) ?? [];
    const now = set.at(-1);
    if (now === undefined) return awayOf(id) === undefined ? [] : [NO_MONTH_PAY];
    const then = set.filter((one) => one.at < monthEnd(month)).at(-1) ?? now;
    return [...new Set([then.salary, now.salary])].map((salary) => ({
      salary,
      bpjs: bpjsOf(id, salary),
    }));
  };
  const daysOf = (id: string, month: string): WorkDays =>
    workDaysOf(attendance.workRules(), id, month, awayOf(id));
  /** PPh 21: off, as every business starts; Siti is married with one child. */
  let taxOn = false;
  /** The store cost paying them over is recorded under joins the list, as the commands add it. */
  const staffDuesCategory = async (on: boolean): Promise<null> => {
    const [lists] = (await money.query('moneyCategories', {})).rows as [MoneyCategoryLists];
    if (on && !lists.expense.some((item) => item.id === STAFF_DUES_CATEGORY)) {
      await money.run('saveCategory', {
        kind: 'expense',
        category: STAFF_DUES_CATEGORY,
        name: null,
      });
    }
    notify();
    return null;
  };
  const ptkps = new Map<string, PtkpStatus>([['u-siti', 'K/1']]);
  const taxOpenings = new Map<string, TaxOpening>();
  const taxSoFar = (id: string, month: string, through: boolean): TaxYearSoFar => {
    const year = month.slice(0, 4);
    const months = payouts
      .filter(
        (row) =>
          row.userId === id &&
          row.voidedAt === null &&
          row.taxGross > 0 &&
          row.month.slice(0, 4) === year &&
          (through || row.month !== month),
      )
      .reduce<TaxYearSoFar>(
        (sum, row) => ({
          months: sum.months + 1,
          gross: sum.gross + row.taxGross,
          pension: sum.pension + row.taxPension,
          withheld: sum.withheld + row.pph21,
        }),
        NO_TAX_YEAR,
      );
    const paid = payouts.filter(
      (row) => row.userId === id && row.voidedAt === null && row.taxGross > 0,
    );
    const opening = taxOpenings.get(`${id} ${year}`);
    const before =
      opening === undefined || opening.months === 0
        ? []
        : openingMonths(year, opening).filter(
            (row) => row.month !== month && paid.every((one) => one.month !== row.month),
          );
    return extras
      .filter(
        (row) =>
          row.userId === id &&
          row.voidedAt === null &&
          row.pph21 !== null &&
          monthOf(row.createdAt).slice(0, 4) === year,
      )
      .reduce(
        (sum, row) => ({
          ...sum,
          gross: sum.gross + row.amount,
          withheld: sum.withheld + (row.pph21 ?? 0),
        }),
        before.reduce(
          (sum, row) => ({
            months: sum.months + 1,
            gross: sum.gross + row.gross,
            pension: sum.pension + row.pension,
            withheld: sum.withheld + row.held,
          }),
          months,
        ),
      );
  };
  /** As the server's `handedTaxAt`: how a THR or bonus handed over at `at` is taxed there and then. */
  const taxNowOf = (id: string, at: number): TaxContext | null => {
    const year = monthOf(at).slice(0, 4);
    const settled = payouts.some(
      (row) => row.userId === id && row.voidedAt === null && row.month === `${year}-12`,
    );
    const former = (options.former ?? []).find((person) => person.id === id);
    const left = former === undefined ? null : departedBy(former, at);
    const lastPaid =
      left !== null && unpaidMonths(storeDayOf(at), historyOf(id), taxOn).length === 0;
    if (!taxOn || !(settled || lastPaid)) return null;
    return {
      on: true,
      ptkp: ptkps.get(id) ?? null,
      // Another store pays them now: their year is not over.
      method: !settled && left?.elsewhere === true ? 'ter' : 'year',
      sofar: taxSoFar(id, `${year}-12`, true),
    };
  };
  const taxOf = (id: string, month: string): TaxContext =>
    taxOn
      ? {
          on: true,
          ptkp: ptkps.get(id) ?? null,
          method: taxMethodOf(month, false),
          sofar: taxSoFar(id, month, false),
        }
      : NO_TAX_CONTEXT;
  const START = now - 90 * DAY;
  /** Everyone's terms as they were set, oldest first. */
  const terms = new Map<string, (PayTerms & { readonly at: number })[]>([
    [
      'u-siti',
      [
        { at: START, salary: 2_500_000, commissionPercent: null },
        // Lowered the day before last month's pay, which had not reached the PC that paid it.
        { at: now - 29 * DAY, salary: 2_300_000, commissionPercent: null },
        { at: now - 25 * DAY, salary: 2_500_000, commissionPercent: null },
      ],
    ],
    ['u-budi', [{ at: START, salary: 2_000_000, commissionPercent: 15 }]],
    ['u-maria', [{ at: START, salary: 6_500_000, commissionPercent: null }]],
    ['u-yohan', [{ at: START, salary: 2_000_000, commissionPercent: null }]],
  ]);
  const termsOf = (id: string): PayTerms | null => {
    const last = terms.get(id)?.at(-1);
    return last === undefined
      ? null
      : { salary: last.salary, commissionPercent: last.commissionPercent };
  };
  const salaryAt = (id: string, at: number): number =>
    terms
      .get(id)
      ?.filter((set) => set.at <= at)
      .at(-1)?.salary ?? 0;
  const known = <T extends { readonly userId: string }>(rows: T[]): T[] =>
    settled ? rows.filter((row) => row.userId !== 'u-budi') : rows;
  const advances: Mutable<AdvanceRow & { userId: string }>[] = known([
    {
      id: 'kb-1',
      userId: 'u-siti',
      amount: 1_500_000,
      account: 'cash',
      reason: 'Biaya sekolah anak',
      installment: 500_000,
      createdBy: 'u-andi',
      createdAt: now - 40 * DAY,
      voidedAt: null,
      voidReason: null,
      drawerSettled: false,
    },
    // A technician who left last week, still owing part of a kasbon.
    {
      id: DEMO_OFFLINE_ADVANCE_ID,
      userId: 'u-yohan',
      amount: 600_000,
      account: 'cash',
      reason: 'Sewa kos',
      installment: 300_000,
      createdBy: 'u-yosua',
      createdAt: now - 20 * DAY,
      voidedAt: null,
      voidReason: null,
      drawerSettled: false,
    },
    // Budi's kasbon: written off as he was about to leave, then he paid part of it back at the
    // counter, offline, before it heard of the write-off. The store owes him that back.
    {
      id: 'kb-3',
      userId: 'u-budi',
      amount: 400_000,
      account: 'cash',
      reason: 'Servis motor',
      installment: 200_000,
      createdBy: 'u-andi',
      createdAt: now - 30 * DAY,
      voidedAt: null,
      voidReason: null,
      drawerSettled: false,
    },
  ]);
  const repayments: Mutable<RepaymentRow & { userId: string }>[] = known([
    {
      id: 'kr-2',
      userId: 'u-budi',
      amount: 400_000,
      via: WRITTEN_OFF,
      payoutId: null,
      note: 'Akan keluar',
      createdBy: 'u-andi',
      createdAt: now - 3 * DAY,
      voidedAt: null,
      voidReason: null,
      drawerSettled: false,
    },
    {
      id: DEMO_OVERPAID_REPAYMENT_ID,
      userId: 'u-budi',
      amount: 200_000,
      via: 'cash',
      payoutId: null,
      note: null,
      createdBy: 'u-siti',
      createdAt: now - 2 * DAY,
      voidedAt: null,
      voidReason: null,
      drawerSettled: false,
    },
    {
      id: 'kr-1',
      userId: 'u-siti',
      amount: 500_000,
      via: SALARY_REPAYMENT,
      payoutId: 'po-1',
      note: null,
      createdBy: 'u-andi',
      createdAt: now - 28 * DAY,
      voidedAt: null,
      voidReason: null,
      drawerSettled: false,
    },
  ]);
  // The calendar month before now's: 28 days back is still this month on its last days.
  const today = storeClock(now);
  const lastMonth = monthOf(storeTime(today.year, today.month, 0));
  const payouts: Mutable<
    Omit<PayoutRow, 'taxed'> & {
      userId: string;
      taxGross: number;
      taxPension: number;
      extraIds?: readonly string[];
    }
  >[] = [
    {
      id: DEMO_OFFLINE_PAYOUT_ID,
      userId: 'u-siti',
      month: lastMonth,
      salary: 2_500_000,
      commission: 0,
      bpjs: 0,
      bpjsStore: 0,
      pph21: 0,
      taxGross: 0,
      taxPension: 0,
      bonus: 0,
      deduction: 500_000,
      paid: 2_000_000,
      account: 'cash',
      note: null,
      createdBy: 'u-yosua',
      createdAt: now - 28 * DAY,
      voidedAt: null,
      voidReason: null,
      drawerSettled: false,
    },
    {
      id: 'po-2',
      userId: 'u-budi',
      month: lastMonth,
      salary: 2_000_000,
      commission: 180_000,
      bpjs: 0,
      bpjsStore: 0,
      pph21: 0,
      taxGross: 0,
      taxPension: 0,
      bonus: 0,
      deduction: 0,
      paid: 2_180_000,
      account: 'cash',
      note: null,
      createdBy: 'u-yosua',
      createdAt: now - 28 * DAY,
      voidedAt: null,
      voidReason: null,
      drawerSettled: false,
    },
    {
      id: 'po-3',
      userId: 'u-maria',
      month: lastMonth,
      salary: 6_500_000,
      commission: 0,
      bpjs: 0,
      bpjsStore: 0,
      pph21: 0,
      taxGross: 0,
      taxPension: 0,
      bonus: 0,
      deduction: 0,
      paid: 6_500_000,
      account: 'cash',
      note: null,
      createdBy: 'u-yosua',
      createdAt: now - 28 * DAY,
      voidedAt: null,
      voidReason: null,
      drawerSettled: false,
    },
  ];
  const adjustments: Mutable<AdjustmentRow & { userId: string }>[] = [];
  const kasbonCuts = new Map<string, KasbonCut>();
  /** THR and bonus: none yet, and nobody's holiday picked, as every store starts. */
  const extras: Mutable<Omit<ExtraRow, 'settledIn'> & { userId: string }>[] = [];
  const thrTerms = new Map<string, { readonly terms: ThrTerms; readonly since: string }>();
  const settledIn = (extraId: string): string | null =>
    payouts.find((row) => row.voidedAt === null && row.extraIds?.includes(extraId))?.month ?? null;
  const extrasOf = (id: string, month: string): PayoutExtras =>
    extrasFor(
      month,
      extras.filter(
        (row) =>
          row.userId === id &&
          row.voidedAt === null &&
          row.pph21 === null &&
          settledIn(row.id) === null,
      ),
    );
  const paidThr = (id: string) =>
    extras.filter((row) => row.userId === id && row.kind === 'thr' && row.voidedAt === null);
  const thrDueOf = (id: string, at: number): ThrDue | null => {
    const set = thrTerms.get(id);
    const left = (options.former ?? []).find((person) => person.id === id);
    const departed = left === undefined ? null : departedBy(left, at);
    if (set === undefined || departed?.later === true) return null;
    return thrDue({
      ...set,
      salary: termsOf(id)?.salary ?? 0,
      today: storeDayOf(at),
      paidFor: paidThr(id).map((row) => row.holidayDay ?? ''),
      lastDay: departed?.lastDay ?? null,
    });
  };
  const paidInFull = (days: number, revenue: number, cost: number | null): DemoPaidWork => {
    const doneAt = now - days * DAY;
    return { doneAt, settled: { balance: 0, revenue, settledAt: doneAt }, cost };
  };
  const handedOver = DEMO_PAST_SERVISAN.map(
    ([ticketId, ticketNumber, device, customer, days, revenue, cost]): DemoServisanWork => ({
      ticketId,
      ticketNumber,
      device,
      customer,
      technicianId: 'u-budi',
      installFee: null,
      ...paidInFull(days, revenue, cost),
    }),
  );
  /** Sales rung up and paid for before it opens, by whoever sold them. */
  const soldPaid = (
    [
      ['s-31', 'J-WMN-0031', 'u-siti', 3, 185_000, 120_000],
      ['s-32', 'J-WMN-0032', 'u-siti', 2, 450_000, 310_000],
      ['s-33', 'J-WMN-0033', 'u-siti', 1, 95_000, null],
    ] as const
  ).map(([saleId, saleNumber, sellerId, days, revenue, cost]): DemoSaleWork => ({
    saleId,
    saleNumber,
    sellerId,
    ...paidInFull(days, revenue, cost),
  }));

  const percentOf = (id: string): number | null => {
    const percent = storeRate();
    return percent === null ? null : (termsOf(id)?.commissionPercent ?? percent);
  };
  const lastPaidAt = (id: string): number =>
    payouts
      .filter((row) => row.userId === id && row.voidedAt === null)
      .reduce((latest, row) => Math.max(latest, row.createdAt), 0);
  const byEarned = (a: { readonly earnedAt: number }, b: { readonly earnedAt: number }): number =>
    a.earnedAt - b.earnedAt;
  const earned = (id: string): EarnedServisan[] => {
    const own = (terms.get(id) ?? []).map((set) => ({
      at: set.at,
      percent: set.commissionPercent,
    }));
    return [...handedOver, ...(options.servisanDone?.() ?? [])]
      .filter((row) => row.technicianId === id)
      .flatMap(({ doneAt, settled, cost, ...row }) => {
        const earning = earningOf(
          { doneAt, settled },
          (at) =>
            row.installFee === null
              ? servisanPercent(storeRates, own, at)
              : installPercent(installRates, storeRates, own, at),
          Infinity,
        );
        if (earning === null) return [];
        return [
          {
            ...row,
            ...earning,
            partCost: cost,
            commission: commissionOf(earning, cost, row.installFee),
          },
        ];
      })
      .sort(byEarned);
  };
  const sold = (id: string): EarnedSale[] =>
    [...soldPaid, ...(options.salesMade?.() ?? [])]
      .filter((row) => row.sellerId === id)
      .flatMap(({ doneAt, settled, cost, ...row }) => {
        const earning = earningOf(
          { doneAt, settled },
          (at) => salesPercent(salesRates, at),
          Infinity,
        );
        if (earning === null) return [];
        return [{ ...row, ...earning, goodsCost: cost, commission: commissionOf(earning, cost) }];
      })
      .sort(byEarned);
  const commission = (id: string) =>
    balanceOf(
      [...earned(id), ...sold(id)],
      adjustments
        .filter((row) => row.userId === id && row.voidedAt === null)
        .map((row) => row.amount),
      payouts
        .filter((row) => row.userId === id && row.voidedAt === null)
        .map((row) => row.commission),
    );
  /** A record as the module's lists show it: whose it is and its tax base stay out. */
  const shown = <T extends object>(row: T): Omit<T, HiddenField> =>
    Object.fromEntries(
      Object.entries(row).filter(([field]) => !(HIDDEN as readonly string[]).includes(field)),
    ) as Omit<T, HiddenField>;
  /** The same, and whether an owner has since settled a count its cash is in. */
  const withDrawer = <T extends { readonly id: string; readonly voidedAt: number | null }>(
    row: T,
  ) => ({
    ...shown(row),
    drawerSettled: row.voidedAt === null && money.settledAfter(row.id),
  });
  const kasbon = (id: string): KasbonStatement => {
    const mine = advances.filter((row) => row.userId === id);
    const back = repayments.filter((row) => row.userId === id);
    const cut = kasbonCuts.get(id) ?? null;
    return {
      ...kasbonLeft(
        withCut(
          mine.filter((row) => row.voidedAt === null).sort((a, b) => a.createdAt - b.createdAt),
          cut,
        ),
        back.filter((row) => row.voidedAt === null).reduce((sum, row) => sum + row.amount, 0),
      ),
      cut,
      advances: mine.map(withDrawer).sort((a, b) => b.createdAt - a.createdAt),
      repayments: back.map(withDrawer).sort((a, b) => b.createdAt - a.createdAt),
    };
  };
  const historyOf = (id: string): PayHistory => {
    const first = (terms.get(id) ?? [])[0];
    return {
      since: first === undefined ? null : storeDayOf(first.at),
      away: awayOf(id),
      owed: awayOf(id) !== undefined && commission(id).owed > 0,
      paid: payouts
        .filter((row) => row.userId === id && row.voidedAt === null)
        .map((row) => ({ month: row.month, paidOn: storeDayOf(row.createdAt) })),
    };
  };
  const statement = (id: string, at: number, month = monthOf(at)): PayStatement => {
    const own = termsOf(id);
    const since = lastPaidAt(id);
    const mine = payouts
      .filter((row) => row.userId === id)
      .map((row) => ({ ...withDrawer(row), taxed: row.taxGross > 0 }))
      .sort((a, b) => b.createdAt - a.createdAt);
    const given = extras
      .filter((row) => row.userId === id)
      .map((row) => ({ ...withDrawer(row), settledIn: settledIn(row.id) }))
      .sort((a, b) => b.createdAt - a.createdAt);
    const open = unpaidMonths(storeDayOf(at), historyOf(id), taxOn);
    return {
      userId: id,
      terms: own,
      percent: percentOf(id),
      storePercent: storeRate(),
      commission: {
        ...commission(id),
        before:
          commission(id).owed -
          [
            ...[...earned(id), ...sold(id)]
              .filter((row) => row.earnedAt > since)
              .map((row) => row.commission ?? 0),
            ...adjustments
              .filter((row) => row.userId === id && row.voidedAt === null && row.createdAt > since)
              .map((row) => row.amount),
          ].reduce((sum, amount) => sum + amount, 0),
      },
      servisan: earned(id)
        .filter((row) => row.earnedAt > since || row.commission === null)
        .reverse(),
      salesPercent: salesRate(),
      installPercent: installRates.at(-1)?.percent ?? null,
      sales: sold(id)
        .filter((row) => row.earnedAt > since || row.commission === null)
        .reverse(),
      adjustments: adjustments
        .filter((row) => row.userId === id)
        .map(shown)
        .sort((a, b) => b.createdAt - a.createdAt),
      payouts: mine,
      ...(can(PAY_PERMISSION.advances) ? { kasbon: kasbon(id) } : {}),
      bpjsElsewhere: false,
      bpjsOn: bpjs.on,
      bpjsTerms: bpjsTerms.get(id) ?? null,
      pays: paysOf(id, month),
      days: daysOf(id, month),
      bpjs: paidBpjs(id, month) ?? paysOf(id, month)[0]?.bpjs ?? NO_BPJS,
      taxOn,
      ptkp: ptkps.get(id) ?? null,
      tax: taxOf(id, month),
      taxNow: taxNowOf(id, at),
      taxYear: (() => {
        const sofar = taxSoFar(id, month, true);
        return sofar.gross === 0 ? null : taxYear(ptkps.get(id) ?? DEFAULT_PTKP, sofar);
      })(),
      taxOpening: !taxOn
        ? null
        : (openingMonthsAsked(month, open)
            .map((of) =>
              openingAsk({
                month: of,
                startDay: thrTerms.get(id)?.terms.startDay ?? null,
                unpaid: open[0] ?? null,
                paid: paidMonths(mine, given),
                set: taxOpenings.get(`${id} ${of.slice(0, 4)}`) ?? null,
              }),
            )
            .find((ask) => ask !== null) ?? null),
      month,
      paidThisMonth: mine.some((row) => row.month === month && row.voidedAt === null),
      unpaid: open
        .filter((of) => of !== month)
        .map((of) => ({
          month: of,
          pays: paysOf(id, of),
          days: daysOf(id, of),
          bpjs: paysOf(id, of)[0]?.bpjs ?? NO_BPJS,
          tax: taxOf(id, of),
          extras: extrasOf(id, of),
        })),
      extras: paidFigures(id, month) === null ? extrasOf(id, month) : NO_EXTRAS,
      given,
      thrTerms: thrTerms.get(id)?.terms ?? null,
      thrDue: thrDueOf(id, at),
    };
  };
  const paidBpjs = (id: string, month: string): BpjsFigures | null => {
    const paid = paidFigures(id, month);
    return paid === null ? null : { lines: [], worker: paid.bpjs, store: paid.bpjsStore };
  };
  const paidFigures = (id: string, month: string): PayoutFigures | null => {
    const row = payouts.find(
      (payout) => payout.userId === id && payout.month === month && payout.voidedAt === null,
    );
    return row === undefined
      ? null
      : {
          salary: row.salary,
          commission: row.commission,
          bpjs: row.bpjs,
          bpjsStore: row.bpjsStore,
          pph21: row.pph21,
          taxGross: row.taxGross,
          taxPension: row.taxPension,
          taxMethod: taxMethodOf(row.month, false),
          bonus: row.bonus,
          deduction: row.deduction,
          paid: row.paid,
        };
  };
  const done = <T,>(result: T): T => {
    notify();
    return result;
  };
  const requireOther = (id: string): void => {
    if (id !== actor().userId) return;
    throw PAY_REFUSALS.refuse('self', { code: 'PERMISSION_DENIED' });
  };
  const worksHere = (id: string): boolean => staff.some((person) => person.id === id);
  /** Someone else who works at the store. */
  const requireStaff = (id: string): void => {
    requireOther(id);
    if (!worksHere(id)) throw PAY_REFUSALS.refuse('notStaff', { code: 'VALIDATION_FAILED' });
  };
  const requireNotOwner = (id: string): void => {
    if (owners.includes(id)) throw PAY_REFUSALS.refuse('owners', { code: 'VALIDATION_FAILED' });
  };
  /** Someone paid here, or gone from it with pay records here. */
  const requirePayee = (id: string): void => {
    requireOther(id);
    if (!worksHere(id) && lastRecord(id) === null) {
      throw PAY_REFUSALS.refuse('notStaff', { code: 'VALIDATION_FAILED' });
    }
  };
  const giveExtra = (
    given: Pick<
      ExtraRow,
      'kind' | 'amount' | 'account' | 'note' | 'holiday' | 'holidayDay' | 'pph21'
    > & {
      userId: string;
    },
  ) => {
    const id = newId('px');
    const { account } = given;
    const amount = given.amount - (given.pph21 ?? 0);
    if (
      account !== null &&
      given.pph21 !== handedOverTax(taxNowOf(given.userId, clock()), given.amount)
    ) {
      throw PAY_REFUSALS.refuse('taxNotAsSet', { code: 'VALIDATION_FAILED' });
    }
    if (account !== null && amount > 0) {
      requireOwn(account);
      if (!isOwn(account) && !money.payoutAccounts().some((one) => one.ref === account)) {
        throw PAY_REFUSALS.refuse('accountNotUsable', { code: 'VALIDATION_FAILED' });
      }
      money.recordPayout({ id, kind: 'salary_paid', amount, account, own: isOwn(account) });
    }
    extras.push({
      id,
      ...given,
      createdBy: actor().userId,
      createdAt: clock(),
      voidedAt: null,
      voidReason: null,
      drawerSettled: false,
    });
    return done({ extraId: id });
  };
  /** Kasbon and salaries from the owner's own money, or owed from before Bolusi, are the owners'. */
  const isOwn = (account: string): boolean => movesNoStoreMoney(account);
  const requireOwn = (account: string): void => {
    if (!isOwn(account) || can(MONEY_PERMISSION.recordAccountMoney)) return;
    throw MONEY_REFUSALS.refuse('payoutNotAllowed', { code: 'PERMISSION_DENIED' });
  };
  /** Kasbon's cancels start with its money in Kas: one cancelled, or never there, stops there. */
  const requireStandingMoney = <T extends { readonly voidedAt: number | null }>(
    row: T | undefined,
  ): T => {
    if (row === undefined) {
      throw MONEY_REFUSALS.refuse('payoutNotFound', { code: 'ENTITY_NOT_FOUND' });
    }
    if (row.voidedAt !== null) throw MONEY_REFUSALS.refuse('alreadyVoided');
    return row;
  };
  const require = (permission: string): void => {
    if (!can(permission)) throw new DomainError('PERMISSION_DENIED', { permissionId: permission });
  };

  /** As `lastPayRecord`: the latest of this person's pay records, terms and commission too. */
  const lastRecord = (id: string, seesKasbon = true): number | null => {
    const times = [
      ...[
        ...(seesKasbon ? [...advances, ...repayments] : []),
        ...payouts,
        ...adjustments,
        ...extras,
      ]
        .filter((row) => row.userId === id)
        .map((row) => row.createdAt),
      ...(terms.get(id) ?? []).map((set) => set.at),
      ...[...earned(id), ...sold(id)].map((row) => row.earnedAt),
    ];
    return times.length === 0 ? null : Math.max(...times);
  };
  const peopleOf = (
    rows: readonly { readonly id: string; readonly userId: string }[],
    ids: unknown,
  ) =>
    rows
      .filter((row) => (ids as readonly string[]).includes(row.id))
      .map((row) => ({ id: row.id, userId: row.userId, name: nameOf(row.userId) }));
  const nameOf = (id: string): string | null =>
    [...staff, ...(options.former ?? [])].find((person) => person.id === id)?.name ?? null;

  const attendance = demoAttendance({
    now,
    actor,
    notify,
    storeHours: options.storeHours,
    worksHere,
    nameOf,
    practising: options.practising,
    notInYet: settled ? ['u-siti', 'u-yosua', 'u-budi'] : undefined,
  });

  const queries: Record<string, (input: Input) => unknown> = {
    ...attendance.queries,
    payPeople: (input) => {
      require(PAY_PERMISSION.read);
      const at = Number(input['at']);
      const people = (input['userIds'] as string[]).map((id) => {
        const c = commission(id);
        const month = (input['months'] as Record<string, string> | undefined)?.[id] ?? monthOf(at);
        const monthly = paysOf(id, month)[0]?.salary;
        return {
          userId: id,
          terms: termsOf(id),
          percent: percentOf(id),
          commissionOwed: c.owed,
          commissionPending: c.pending,
          ...(can(PAY_PERMISSION.advances)
            ? { kasbon: { balance: kasbon(id).balance, installment: kasbon(id).installment } }
            : {}),
          month,
          paidThisMonth: paidFigures(id, month) !== null,
          paid: paidFigures(id, month),
          salary: monthly === undefined ? null : usualSalary(monthly, daysOf(id, month)),
          bpjs: paidBpjs(id, month) ?? paysOf(id, month)[0]?.bpjs ?? NO_BPJS,
          tax: taxOf(id, month),
          extras: paidFigures(id, month) === null ? extrasOf(id, month) : NO_EXTRAS,
          thrSet: thrTerms.has(id),
          thrDue: thrDueOf(id, at),
          salaryOwed: monthsLeftUnpaid(storeDayOf(at), historyOf(id), taxOn).some((one) =>
            paysOf(id, one).some((pay) => pay.salary > 0),
          ),
          lastPayRecord: lastRecord(id, can(PAY_PERMISSION.advances)),
        };
      });
      const board: PayPeople = {
        storeCommission: storeRate(),
        salesCommission: salesRate(),
        installCommission: installRates.at(-1)?.percent ?? null,
        bpjsOn: bpjs.on,
        taxOn,
        month: monthOf(at),
        people,
      };
      return [board];
    },
    payPerson: (input) => {
      require(PAY_PERMISSION.read);
      return [statement(userId(input), Number(input['at']), input['month'] as string | undefined)];
    },
    payMonthDue: (input) => {
      require(PAY_PERMISSION.read);
      const active = input['userIds'] as string[];
      const ids = [...active, ...(input['former'] as string[])];
      const histories = new Map(ids.map((id) => [id, historyOf(id)]));
      return [payMonthDue(storeDayOf(Number(input['at'])), active, histories)];
    },
    kasbon: (input) => {
      require(PAY_PERMISSION.advances);
      return [kasbon(userId(input))];
    },
    bpjsSetting: () => {
      require(PAY_PERMISSION.read);
      return [{ on: bpjs.on, rates: bpjs.rates, taxOn }];
    },
    thrToPay: (input) => {
      require(PAY_PERMISSION.read);
      return [...thrTerms.keys()]
        .flatMap((id) => {
          const due = thrDueOf(id, Number(input['at']));
          return due?.remind === true ? [{ userId: id, name: nameOf(id), ...due }] : [];
        })
        .sort((a, b) => a.deadline.localeCompare(b.deadline));
    },
    kasbonPeople: (input) => {
      require(PAY_PERMISSION.advances);
      return peopleOf([...advances, ...repayments], input['ids']);
    },
    paidPeople: (input) => {
      require(PAY_PERMISSION.read);
      return peopleOf([...payouts, ...extras], input['ids']);
    },
    extrasById: (input) => {
      require(PAY_PERMISSION.read);
      return extras
        .filter((row) => (input['ids'] as string[]).includes(row.id))
        .map((row) => ({
          id: row.id,
          userId: row.userId,
          name: nameOf(row.userId),
          kind: row.kind,
          amount: row.amount,
          createdBy: row.createdBy,
          createdByName: nameOf(row.createdBy),
          createdAt: row.createdAt,
          voidedAt: row.voidedAt,
        }));
    },
    repaymentsById: (input) => {
      require(PAY_PERMISSION.advances);
      const ids = new Set(input['ids'] as string[]);
      return repayments
        .filter((row) => ids.has(row.id))
        .map((row) => ({
          id: row.id,
          userId: row.userId,
          name: nameOf(row.userId),
          amount: row.amount,
          via: row.via,
          createdBy: row.createdBy,
          createdByName: nameOf(row.createdBy),
          createdAt: row.createdAt,
          voidedAt: row.voidedAt,
          balance: kasbon(row.userId).balance,
        }));
    },
    advancesById: (input) => {
      require(PAY_PERMISSION.advances);
      const ids = new Set(input['ids'] as string[]);
      return advances
        .filter((row) => ids.has(row.id))
        .map((row) => ({
          id: row.id,
          userId: row.userId,
          name: nameOf(row.userId),
          amount: row.amount,
          createdBy: row.createdBy,
          createdByName: nameOf(row.createdBy),
          createdAt: row.createdAt,
          voidedAt: row.voidedAt,
          // The demo's flagged kasbon reads as it does beside the one from another phone.
          balance: row.id === DEMO_OFFLINE_ADVANCE_ID ? 1_100_000 : kasbon(row.userId).balance,
        }));
    },
    payoutsById: (input) => {
      require(PAY_PERMISSION.read);
      const ids = new Set(input['ids'] as string[]);
      return payouts
        .filter((row) => ids.has(row.id))
        .map((row) => ({
          id: row.id,
          userId: row.userId,
          name: nameOf(row.userId),
          month: row.month,
          commission: row.commission,
          paid: row.paid,
          salary: row.salary,
          salarySet: salaryAt(row.userId, row.createdAt),
          createdBy: row.createdBy,
          createdByName: nameOf(row.createdBy),
          createdAt: row.createdAt,
          voidedAt: row.voidedAt,
          // The demo's flagged month shows how an overpaid payout reads; the rest count as today.
          owed: row.id === DEMO_OVERPAID_PAYOUT_ID ? -25_000 : commission(row.userId).owed,
        }));
    },
    openingKasbons: () => {
      require(PAY_PERMISSION.advances);
      return advances
        .filter((row) => row.account === 'opening_balance')
        .map((row) => ({
          id: row.id,
          userId: row.userId,
          name: nameOf(row.userId),
          amount: row.amount,
          installment: row.installment,
          balance: row.voidedAt === null ? kasbon(row.userId).balance : 0,
          createdAt: row.createdAt,
          voidedAt: row.voidedAt,
        }));
    },
    kasbonBalances: (input) => {
      require(PAY_PERMISSION.advances);
      return (input['userIds'] as string[]).map((id) => ({
        userId: id,
        balance: kasbon(id).balance,
        installment: kasbon(id).installment,
      }));
    },
  };

  const percentIn = (input: Input): number | null => {
    const percent = input['commissionPercent'] ?? null;
    return percent === null ? null : Number(percent);
  };
  const commands: Record<string, (input: Input) => unknown> = {
    ...attendance.commands,
    setTerms: (input) => {
      require(PAY_PERMISSION.manage);
      requireStaff(userId(input));
      terms.set(userId(input), [
        ...(terms.get(userId(input)) ?? []),
        { at: clock(), salary: Number(input['salary']), commissionPercent: percentIn(input) },
      ]);
      return done(null);
    },
    setStoreCommission: (input) => {
      require(PAY_PERMISSION.manage);
      storeRates.push({ at: clock(), percent: percentIn(input) });
      return done(null);
    },
    setStoreSalesCommission: (input) => {
      require(PAY_PERMISSION.manage);
      salesRates.push({ at: clock(), percent: percentIn(input) });
      return done(null);
    },
    setStoreInstallCommission: (input) => {
      require(PAY_PERMISSION.manage);
      installRates.push({ at: clock(), percent: percentIn(input) });
      return done(null);
    },
    setBpjs: (input) => {
      require(PAY_PERMISSION.managePayroll);
      bpjs = { on: Boolean(input['on']), rates: input['rates'] as BpjsRates };
      return staffDuesCategory(bpjs.on);
    },
    setTax: (input) => {
      require(PAY_PERMISSION.managePayroll);
      taxOn = Boolean(input['on']);
      return staffDuesCategory(taxOn);
    },
    setTaxTerms: (input) => {
      require(PAY_PERMISSION.manage);
      requireStaff(userId(input));
      ptkps.set(userId(input), input['ptkp'] as PtkpStatus);
      return done(null);
    },
    setTaxOpening: (input) => {
      require(PAY_PERMISSION.manage);
      requireOther(userId(input));
      requireStaff(userId(input));
      taxOpenings.set(`${userId(input)} ${String(input['year'])}`, {
        months: Number(input['months']),
        gross: Number(input['gross']),
        pension: Number(input['pension']),
        held: Number(input['held']),
      });
      return done(null);
    },
    setBpjsTerms: (input) => {
      require(PAY_PERMISSION.manage);
      requireStaff(userId(input));
      bpjsTerms.set(userId(input), {
        programmes: input['programmes'] as BpjsProgramme[],
        wage: input['wage'] === null ? null : Number(input['wage']),
      });
      return done(null);
    },
    giveAdvance: (input) => {
      require(PAY_PERMISSION.advances);
      const amount = Number(input['amount']);
      const account = String(input['account']);
      const installment = Number(input['installment']);
      requireOwn(account);
      // The money's rule comes first, and holds a limited role's kasbon back too.
      if (actor().limits !== undefined) {
        throw MONEY_REFUSALS.refuse('overLimit', { code: 'PERMISSION_DENIED' });
      }
      requireStaff(userId(input));
      requireNotOwner(userId(input));
      if (
        account === SYSTEM_ACCOUNT.openingBalance &&
        advances.some(
          (row) => row.userId === userId(input) && row.account === account && row.voidedAt === null,
        )
      ) {
        throw PAY_REFUSALS.refuse('openingKasbonExists', { code: 'VALIDATION_FAILED' });
      }
      if (installment > amount) {
        throw PAY_REFUSALS.refuse('installmentAboveAmount', { code: 'VALIDATION_FAILED' });
      }
      const id = newId('kb');
      money.recordPayout({ id, kind: 'kasbon_granted', amount, account, own: isOwn(account) });
      advances.push({
        id,
        userId: userId(input),
        amount,
        account,
        reason: String(input['reason']),
        installment,
        createdBy: actor().userId,
        createdAt: clock(),
        voidedAt: null,
        voidReason: null,
        drawerSettled: false,
      });
      return done({ advanceId: id });
    },
    kasbonFromDeposit: (input) => {
      require(PAY_PERMISSION.advances);
      // Its money is an owner's to settle, as checking the statement is.
      require(MONEY_PERMISSION.checkPayments);
      // Whoever took it owes it, also once gone: the money's own record below checks it is theirs.
      requireOther(userId(input));
      requireNotOwner(userId(input));
      const id = newId('kb');
      const amount = Number(input['amount']);
      const account = String(input['account']);
      // The money first, as the command records it: it refuses a deposit not missing or settled.
      money.recordDepositKasbon({
        id,
        depositId: String(input['depositId']),
        owedBy: userId(input),
        amount,
        account,
      });
      advances.push({
        id,
        userId: userId(input),
        amount,
        account,
        reason: String(input['reason']),
        installment: amount,
        createdBy: actor().userId,
        createdAt: clock(),
        voidedAt: null,
        voidReason: null,
        drawerSettled: false,
      });
      return done({ advanceId: id });
    },
    repayAdvance: (input) => {
      require(PAY_PERMISSION.advances);
      const amount = Number(input['amount']);
      const account = String(input['account']);
      if (amount > kasbon(userId(input)).balance) {
        throw PAY_REFUSALS.refuse('aboveBalance', { code: 'VALIDATION_FAILED' });
      }
      requireOther(userId(input));
      const id = newId('kr');
      money.recordPayout({ id, kind: 'kasbon_settled', amount, account, own: false });
      repayments.push({
        id,
        userId: userId(input),
        amount,
        via: account,
        payoutId: null,
        note: (input['note'] as string | null) ?? null,
        createdBy: actor().userId,
        createdAt: clock(),
        voidedAt: null,
        voidReason: null,
        drawerSettled: false,
      });
      return done({ repaymentId: id });
    },
    writeOffAdvance: (input) => {
      require(PAY_PERMISSION.manage);
      const balance = kasbon(userId(input)).balance;
      requireOther(userId(input));
      const id = newId('kr');
      repayments.push({
        id,
        userId: userId(input),
        amount: balance,
        via: WRITTEN_OFF,
        payoutId: null,
        note: String(input['reason']),
        createdBy: actor().userId,
        createdAt: clock(),
        voidedAt: null,
        voidReason: null,
        drawerSettled: false,
      });
      return done({ repaymentId: id });
    },
    voidAdvance: (input) => {
      require(PAY_PERMISSION.manage);
      const row = requireStandingMoney(advances.find((r) => r.id === input['id']));
      requireOther(row.userId);
      // Its cash settled in a count is Kas's to refuse, before the kasbon is judged.
      if (!money.settledAfter(row.id)) {
        demoCancel('advance', { ...row, balance: kasbon(row.userId).balance });
      }
      money.voidPayout(row.id, String(input['reason']));
      row.voidedAt = clock();
      row.voidReason = String(input['reason']);
      return done(null);
    },
    voidRepayment: (input) => {
      require(PAY_PERMISSION.advances);
      const row = requireStandingMoney(repayments.find((r) => r.id === input['id']));
      // An installment's money goes with its payout's, which still stands.
      if (row.via === SALARY_REPAYMENT) {
        throw MONEY_REFUSALS.refuse('payoutNotFound', { code: 'INVALID_TRANSITION' });
      }
      requireOther(row.userId);
      if (!money.settledAfter(row.id)) demoCancel('repayment', row);
      if (row.via !== WRITTEN_OFF) money.voidPayout(row.id, String(input['reason']));
      row.voidedAt = clock();
      row.voidReason = String(input['reason']);
      return done(null);
    },
    payMonth: (input) => {
      require(PAY_PERMISSION.pay);
      const id = userId(input);
      // Someone gone is paid what was still owed: their records here say they worked here.
      requirePayee(id);
      const account = String(input['account']);
      const month = String(input['month']);
      requireOwn(account);
      const known = money.payoutAccounts().some((one) => one.ref === account);
      if (!isOwn(account) && !known) {
        throw PAY_REFUSALS.refuse('accountNotUsable', { code: 'VALIDATION_FAILED' });
      }
      const at = Number(input['at']);
      if (
        !payableMonth(month, now) &&
        !unpaidMonths(storeDayOf(now), historyOf(id), taxOn).includes(month)
      ) {
        throw PAY_REFUSALS.refuse('monthOutOfRange', { code: 'VALIDATION_FAILED' });
      }
      if (
        payouts.some((row) => row.userId === id && row.month === month && row.voidedAt === null)
      ) {
        throw PAY_REFUSALS.refuse('monthPaid', { code: 'VALIDATION_FAILED' });
      }
      const pays = paysOf(id, month);
      const salaries = pays.map((one) => one.salary);
      const salary = Number(input['salary']);
      if (salary > Math.max(0, ...salaries)) {
        throw PAY_REFUSALS.refuse('salaryAboveTerms', { code: 'VALIDATION_FAILED' });
      }
      if (salary < Math.min(...salaries) && String(input['note'] ?? '').trim() === '') {
        throw PAY_REFUSALS.refuse('salaryBelowTermsNote', { code: 'VALIDATION_FAILED' });
      }
      const taken = extrasOf(id, month);
      const figures = payoutFigures({
        salary,
        owed: statement(id, at).commission.owed,
        deduction: Number(input['deduction']),
        kasbon: kasbon(id).balance,
        bpjs:
          (Boolean(input['leftBefore']) && salary === 0
            ? NO_MONTH_PAY
            : (pays.find((one) => one.salary === salary) ?? pays[0])
          )?.bpjs ?? NO_BPJS,
        tax: {
          ...taxOf(id, month),
          method:
            (input['taxMethod'] as TaxMethod | undefined) ??
            taxMethodOf(month, Boolean(input['leaving'])),
        },
        extras: taken,
      });
      const payoutId = newId('po');
      const createdAt = clock();
      if (figures.paid > 0) {
        money.recordPayout({
          id: payoutId,
          kind: 'salary_paid',
          amount: figures.paid,
          account,
          own: isOwn(account),
        });
      }
      payouts.push({
        id: payoutId,
        userId: id,
        month,
        ...figures,
        extraIds: taken.ids,
        account,
        note: (input['note'] as string | null) ?? null,
        createdBy: actor().userId,
        createdAt,
        voidedAt: null,
        voidReason: null,
        drawerSettled: false,
      });
      if (figures.deduction > 0) {
        repayments.push({
          id: newId('kr'),
          userId: id,
          amount: figures.deduction,
          via: SALARY_REPAYMENT,
          payoutId,
          note: null,
          createdBy: actor().userId,
          createdAt,
          voidedAt: null,
          voidReason: null,
          drawerSettled: false,
        });
      }
      return done({ payoutId, ...figures });
    },
    voidPayout: (input) => {
      require(PAY_PERMISSION.manage);
      const row = payouts.find((r) => r.id === input['payoutId']);
      if (row === undefined) throw PAY_REFUSALS.refuse('payoutNotFound');
      requireOther(row.userId);
      demoCancel('payout', {
        ...row,
        drawerSettled: money.settledAfter(row.id),
        newerStanding: payouts.some(
          (other) =>
            other.userId === row.userId &&
            other.voidedAt === null &&
            other.createdAt > row.createdAt,
        ),
      });
      money.voidPayout(row.id, String(input['reason']));
      const at = clock();
      row.voidedAt = at;
      row.voidReason = String(input['reason']);
      const repayment = repayments.find((r) => r.id === input['repaymentId']);
      if (repayment !== undefined) {
        repayment.voidedAt = at;
        repayment.voidReason = String(input['reason']);
      }
      return done(null);
    },
    setThrTerms: (input) => {
      require(PAY_PERMISSION.manage);
      const id = userId(input);
      requireStaff(id);
      const startDay = String(input['startDay']);
      if (startDay > storeDayOf(clock())) {
        throw PAY_REFUSALS.refuse('startDayAhead', { code: 'VALIDATION_FAILED' });
      }
      thrTerms.set(id, {
        terms: { holiday: input['holiday'] as ThrHoliday, startDay },
        since: thrTerms.get(id)?.since ?? storeDayOf(clock()),
      });
      return done(null);
    },
    payThr: (input) => {
      require(PAY_PERMISSION.manage);
      const id = userId(input);
      const day = String(input['holidayDay']);
      requirePayee(id);
      if (!thrDayInRange(day, storeDayOf(clock()))) {
        throw PAY_REFUSALS.refuse('thrDayOutOfRange', { code: 'VALIDATION_FAILED' });
      }
      if (paidThr(id).some((row) => sameHoliday(row.holidayDay ?? '', day))) {
        throw PAY_REFUSALS.refuse('thrPaid');
      }
      const set = thrTerms.get(id);
      if (set === undefined) {
        throw PAY_REFUSALS.refuse('thrNotSet', { code: 'VALIDATION_FAILED' });
      }
      const due = thrAmount(termsOf(id)?.salary ?? 0, monthsWorked(set.terms.startDay, day));
      if (Number(input['amount']) !== due && String(input['note'] ?? '').trim() === '') {
        throw PAY_REFUSALS.refuse('thrChangedNote', { code: 'VALIDATION_FAILED' });
      }
      return giveExtra({
        kind: 'thr',
        userId: id,
        amount: Number(input['amount']),
        account: String(input['account']),
        holiday: input['holiday'] as ThrHoliday,
        holidayDay: day,
        note: (input['note'] as string | null) ?? null,
        pph21: input['pph21'] as number | null,
      });
    },
    giveBonus: (input) => {
      require(PAY_PERMISSION.manage);
      requirePayee(userId(input));
      return giveExtra({
        kind: 'bonus',
        userId: userId(input),
        amount: Number(input['amount']),
        account: (input['account'] as string | null) ?? null,
        holiday: null,
        holidayDay: null,
        note: String(input['reason']),
        pph21: input['pph21'] as number | null,
      });
    },
    voidExtra: (input) => {
      require(PAY_PERMISSION.manage);
      const row = extras.find((r) => r.id === input['extraId']);
      if (row === undefined) {
        throw PAY_REFUSALS.refuse('extraNotFound', { code: 'ENTITY_NOT_FOUND' });
      }
      requireOther(row.userId);
      demoCancel('extra', {
        ...row,
        drawerSettled: money.settledAfter(row.id),
        settled: settledIn(row.id) !== null,
      });
      if (input['handed'] === true) money.voidPayout(row.id, String(input['reason']));
      row.voidedAt = clock();
      row.voidReason = String(input['reason']);
      return done(null);
    },
    adjustCommission: (input) => {
      require(PAY_PERMISSION.manage);
      requireStaff(userId(input));
      if (Number(input['amount']) === 0) {
        throw PAY_REFUSALS.refuse('zeroAdjustment', { code: 'VALIDATION_FAILED' });
      }
      adjustments.push({
        id: newId('ka'),
        userId: userId(input),
        amount: Number(input['amount']),
        reason: String(input['reason']),
        createdBy: actor().userId,
        createdAt: clock(),
        voidedAt: null,
        voidReason: null,
      });
      return done(null);
    },
    voidAdjustment: (input) => {
      require(PAY_PERMISSION.manage);
      const row = adjustments.find((r) => r.id === input['id']);
      if (row === undefined) {
        throw PAY_REFUSALS.refuse('adjustmentNotFound', { code: 'ENTITY_NOT_FOUND' });
      }
      requireOther(row.userId);
      demoCancel('adjustment', {
        voidedAt: row.voidedAt,
        paid: lastPaidAt(row.userId) >= row.createdAt,
      });
      row.voidedAt = clock();
      row.voidReason = String(input['reason']);
      return done(null);
    },
    setKasbonCut: (input) => {
      require(PAY_PERMISSION.manage);
      requireOther(userId(input));
      if (kasbon(userId(input)).balance <= 0) {
        throw PAY_REFUSALS.refuse('noKasbon', { code: 'VALIDATION_FAILED' });
      }
      kasbonCuts.set(userId(input), { installment: Number(input['installment']), at: clock() });
      return done(null);
    },
  };

  const port = {
    get userId() {
      return actor().userId;
    },
    query: (name: string, input: Input) => {
      try {
        return Promise.resolve({ rows: queries[name]!(input), nextCursor: null });
      } catch (error) {
        return Promise.reject(error);
      }
    },
    run: (name: string, input: Input) => {
      try {
        return Promise.resolve(commands[name]!(input));
      } catch (error) {
        return Promise.reject(error);
      }
    },
    hasPermission: can,
    colleagueHasPermission: (id: string, permission: string) =>
      permission === PAY_PERMISSION.manage
        ? owners.includes(id)
        : permission === PAY_PERMISSION.own
          ? !(options.former ?? []).some((person) => person.id === id)
          : options.may?.(id, permission) === true,
    limitOf,
    roomOf: (permission: string) => {
      const amount = limitOf(permission);
      return amount === null ? null : { amount, byDay: false };
    },
    newId: () => newId('pay'),
    staff: () =>
      Promise.resolve(
        staff.map((person) =>
          attendance.worksElsewhere(person.id)
            ? { ...person, excused: [{ from: 0, to: null }] }
            : person,
        ),
      ),
    elsewhereDays: (month: string) => Promise.resolve(attendance.elsewhereDays(month)),
    formerStaff: () => Promise.resolve(options.former ?? []),
    // "Gaji saya", as the server answers it: the signed-in person's own, kasbon and all.
    own: (at: number) => {
      const id = actor().userId;
      return Promise.resolve({
        ok: true as const,
        statement: { ...statement(id, at), kasbon: kasbon(id) },
      });
    },
    subscribe: options.subscribe,
    owed: (id: string) => kasbon(id).balance,
    clocksAdded: attendance.addedOn,
    clocksOf: attendance.clocksOf,
    leavesOf: attendance.leavesOf,
  };
  return port as unknown as ReturnType<typeof demoPayRuntime>;
}

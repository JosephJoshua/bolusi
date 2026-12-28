// Perkiraan uang as both apps show it (docs/ai.md, "Perkiraan uang"): the server's figures said in
// plain words, one headline first, then what the owner can do, what must be paid, and where the
// figures come from. NODE-SAFE.
import { PAYDAY_MONTH_END } from '@bolusi/modules/pay';
import { FORECAST_WEEKS_MIN, saidAtLeast, saidAtMost } from '@bolusi/modules/money';
import { formatDayInText, formatMoney, formatShortDate, t } from '@bolusi/i18n';
import type { AheadRes, AheadSettings, AheadStep } from '@bolusi/schemas';

import type { AssistantDays } from './figure.js';

/** The list a step is worked off in: phones to collect, customers who owe, bills, parts lying still. */
export type AheadPlace = 'pickup' | 'owing' | 'bills' | 'idle';

/** `short`: act; `enough`: nothing missing; `early`: too few records to estimate. */
export type AheadTone = 'short' | 'enough' | 'early';

export interface AheadHeadline {
  readonly tone: AheadTone;
  readonly title: string;
  /** Sentences under it, over the chart, which says the lowest day itself. */
  readonly details: readonly string[];
  /** Under it where there is no chart (Ringkasan's card). */
  readonly brief: string;
}

export interface AheadStepModel {
  readonly kind: AheadStep;
  readonly title: string;
  readonly detail: string;
  readonly amount: number;
  /** "Cukup untuk menutup kekurangan", when this step alone is. */
  readonly closes: string | null;
  /** Its list, when it is about this device's store; null when it is nowhere to open. */
  readonly open: { readonly place: AheadPlace; readonly label: string } | null;
}

export interface AheadLine {
  readonly key: string;
  readonly label: string;
  readonly detail: string | null;
  readonly amount: number;
  /** Its day has passed. */
  readonly late: boolean;
}

export interface AheadModel {
  readonly stores: AheadRes['stores'];
  readonly headline: AheadHeadline;
  /** The money at the end of each day; null before there is an estimate. */
  readonly chart:
    | (Pick<AssistantDays, 'points' | 'kind' | 'whole' | 'resting'> & {
        readonly legend: { readonly value: string; readonly compare: string } | null;
        readonly label: string;
        /** "Ini perkiraan …": said wherever the estimate is. */
        readonly note: string;
      })
    | null;
  readonly steps: readonly AheadStepModel[];
  readonly coming: { readonly lines: readonly AheadLine[]; readonly total: number };
  readonly now: {
    readonly drawers: number;
    readonly accounts: number;
    readonly total: number;
    /** Accounts with no true balance yet, and what to do about it. */
    readonly unset: string | null;
  };
  readonly week: {
    readonly rows: readonly {
      readonly key: string;
      readonly label: string;
      readonly amount: number;
    }[];
    readonly hint: string;
  } | null;
  readonly owing: string | null;
  readonly settings: {
    readonly current: AheadSettings;
    readonly payday: string;
    readonly safe: string;
    readonly canChange: boolean;
    /** Why one store's page holds to no "Batas aman". */
    readonly note: string | null;
    readonly suggested: number | null;
  };
}

/** How many lines of what must be paid show before "Tampilkan semua". */
export const AHEAD_COMING_SHOWN = 5;
/** A step names this many stores, then counts the rest. */
const STORES_NAMED = 2;

const DAY_MS = 86_400_000;

/** Noon on the store's clock, so a day reads as itself whatever the device's own zone. */
const at = (day: string): number => Date.parse(`${day}T03:00:00Z`);

const atLeast = (amount: number): string => formatMoney(saidAtLeast(amount));
const atMost = (amount: number): string => formatMoney(saidAtMost(amount));

export function aheadModel(res: AheadRes): AheadModel {
  const now = at(res.today);
  const day = (of: string): string => formatShortDate(at(of), now);
  /** "besok", "pada 2 Jan": a day at the end of a sentence. */
  const when = (of: string): string =>
    Math.abs(at(of) - now) <= DAY_MS
      ? formatDayInText(at(of), now)
      : t('auth.ahead.on', { day: day(of) });
  /** "besok", "2 Jan": the day something starts. */
  const start = (of: string): string =>
    Math.abs(at(of) - now) <= DAY_MS ? formatDayInText(at(of), now) : day(of);
  const storeNames = new Map(res.stores.map((store) => [store.id, store.name]));
  const total = res.money.drawers + res.money.accounts;
  const comingTotal = res.coming.reduce((sum, one) => sum + one.amount, 0);
  const several = res.stores.length > 1;
  return {
    stores: res.stores,
    headline: headlineOf(res, { day, when, start, total, comingTotal }),
    chart: res.ready ? chartOf(res, day) : null,
    steps: res.steps.map((step) => {
      const place = STEP_PLACE[step.kind];
      const opens =
        place !== null && res.deviceStoreId !== null && step.storeIds.includes(res.deviceStoreId);
      // About every store, as money held back is, it names none.
      const stores =
        place === null || step.storeIds.length >= res.stores.length
          ? null
          : storesText(step.storeIds, storeNames);
      const { title, detail } = stepText(step, day);
      return {
        kind: step.kind,
        title,
        detail: [detail, stores].filter((part) => part !== null).join(' · '),
        // What is held back is estimated; the others are as recorded.
        amount:
          step.kind === 'owner' || step.kind === 'stock' ? saidAtLeast(step.amount) : step.amount,
        closes: !step.closes
          ? null
          : t(res.lowest.left < 0 ? 'auth.ahead.closes' : 'auth.ahead.closesSafe'),
        // The list is this device's store's alone, so a step about several says which it opens.
        open: !opens
          ? null
          : {
              place,
              label:
                step.storeIds.length > 1
                  ? t('auth.ahead.openAt', {
                      store: storeNames.get(res.deviceStoreId ?? '') ?? '',
                    })
                  : t(`auth.ahead.open.${place}`),
            },
      };
    }),
    coming: {
      total: comingTotal,
      lines: res.coming.map((one, index): AheadLine => {
        const late = one.dueOn < res.today;
        const due = late
          ? t(one.kind === 'salary' ? 'auth.ahead.overdueSalary' : 'auth.ahead.overdue', {
              day: day(one.dueOn),
            })
          : capital(start(one.dueOn));
        return {
          key: `${String(index)}:${one.dueOn}`,
          label:
            one.kind === 'salary'
              ? t('auth.ahead.salary', { count: one.count })
              : one.kind === 'thr'
                ? t('auth.ahead.thr', { count: one.count })
                : (one.name ??
                  t(
                    one.kind === 'bill'
                      ? 'auth.ahead.supplier'
                      : one.kind === 'outside'
                        ? 'auth.ahead.outside'
                        : one.kind === 'loan'
                          ? 'auth.ahead.loan'
                          : one.kind === 'tax'
                            ? 'auth.ahead.tax'
                            : 'auth.ahead.recurring',
                  )),
          detail: [
            due,
            one.kind === 'bill' && one.count > 1
              ? t('auth.ahead.bills', { count: one.count })
              : null,
            // Kept whole: a store's name never breaks over two lines.
            several ? (storeNames.get(one.storeId ?? '')?.replaceAll(' ', '\u00a0') ?? null) : null,
          ]
            .filter((part) => part !== null)
            .join(' · '),
          amount: one.amount,
          late,
        };
      }),
    },
    now: {
      ...res.money,
      total,
      unset:
        res.unset.length === 0
          ? null
          : t('auth.ahead.unset', { names: res.unset.map((one) => one.name).join(', ') }),
    },
    week:
      res.week === null
        ? null
        : {
            rows: [
              {
                key: 'income',
                label: t('auth.ahead.weekIncome'),
                amount: saidAtLeast(res.week.income),
              },
              {
                key: 'costs',
                label: t('auth.ahead.weekCosts'),
                amount: -saidAtMost(res.week.costs),
              },
              {
                key: 'stock',
                label: t('auth.ahead.weekStock'),
                amount: -saidAtMost(res.week.stock),
              },
              {
                key: 'owner',
                label: t('auth.ahead.weekOwner'),
                amount: -saidAtMost(res.week.owner),
              },
            ].filter((row) => row.key === 'income' || row.amount !== 0),
            hint: t('auth.ahead.weekHint'),
          },
    owing:
      res.owing.amount === 0
        ? null
        : t('auth.ahead.owingNote', { amount: formatMoney(res.owing.amount) }),
    settings: {
      current: res.settings,
      payday: paydayText(res.settings.payday),
      safe:
        res.settings.safe === null
          ? t('auth.ahead.settings.unset')
          : formatMoney(res.settings.safe),
      canChange: res.canChange,
      note: res.whole || res.settings.safe === null ? null : t('auth.ahead.settings.wholeOnly'),
      suggested: res.suggestedSafe,
    },
  };
}

const STEP_PLACE = {
  pickup: 'pickup',
  owing: 'owing',
  bill: 'bills',
  owner: null,
  stock: null,
  idle: 'idle',
} as const satisfies Record<AheadStep, AheadPlace | null>;

function paydayText(payday: number | null): string {
  return payday === null || payday === PAYDAY_MONTH_END
    ? t('auth.ahead.settings.monthEnd')
    : t('auth.ahead.settings.day', { day: payday });
}

function headlineOf(
  res: AheadRes,
  {
    day,
    when,
    start,
    total,
    comingTotal,
  }: {
    readonly day: (of: string) => string;
    readonly when: (day: string) => string;
    readonly start: (day: string) => string;
    readonly total: number;
    readonly comingTotal: number;
  },
): AheadHeadline {
  const { short, lowest } = res;
  if (!res.ready) {
    const hint =
      res.weeks === 0
        ? t('auth.ahead.earlyHintNone', { min: FORECAST_WEEKS_MIN })
        : t('auth.ahead.earlyHint', { min: FORECAST_WEEKS_MIN, weeks: res.weeks });
    // What is known already asks for more than there is: worth saying before any estimate.
    if (lowest.left < 0) {
      return {
        tone: 'short',
        title: t('auth.ahead.earlyShort'),
        details: [t('auth.ahead.earlyGap', { amount: formatMoney(-lowest.left) }), hint],
        brief: t('auth.ahead.earlyGap', { amount: formatMoney(-lowest.left) }),
      };
    }
    return {
      tone: 'early',
      title: t('auth.ahead.early'),
      details: [
        hint,
        t('auth.ahead.earlyKnown', {
          total: formatMoney(comingTotal),
          money: formatMoney(total),
        }),
      ],
      brief: hint,
    };
  }
  const least =
    lowest.left < 0
      ? t('auth.ahead.lowestLacking', { when: when(lowest.day) })
      : t('auth.ahead.lowest', { amount: atLeast(lowest.left), when: when(lowest.day) });
  const causes = causesText(res, day(lowest.day));
  if (short !== null) {
    // The day the money is gone comes first; "Batas aman" is passed before that.
    const gone = res.days.find((one) => one.left < 0)?.day;
    const starts = [
      ...(gone === undefined ? [] : [t('auth.ahead.starts', { when: start(gone) })]),
      ...(gone === short.day ? [] : [t('auth.ahead.startsUnder', { when: start(short.day) })]),
    ].join(' ');
    return {
      tone: 'short',
      title: t(lowest.left < 0 ? 'auth.ahead.short' : 'auth.ahead.belowSafe', {
        // Below nothing, what is missing is what cannot be paid; "Batas aman" comes after.
        amount: atMost(lowest.left < 0 ? -lowest.left : short.gap),
      }),
      details: [starts, ...causes],
      brief: (gone ?? short.day) === lowest.day ? starts : `${starts} ${least}`,
    };
  }
  return {
    tone: 'enough',
    title: t('auth.ahead.enough'),
    brief: least,
    details: [
      ...(res.whole && res.settings.safe !== null && res.spare > 0
        ? [t('auth.ahead.spare', { amount: atLeast(res.spare) })]
        : []),
      ...causes,
    ],
  };
}

/** "Pengeluaran terbesar sampai 4 Des: gaji Rp 12.000.000 dan tagihan supplier Rp 8.000.000." */
function causesText(res: AheadRes, lowestDay: string): string[] {
  const named = res.causes.slice(0, 2).map((cause) =>
    t('auth.ahead.cause', {
      name: t(`auth.ahead.out.${cause.kind}`),
      amount: atMost(cause.amount),
    }),
  );
  const [first, last] = named;
  if (first === undefined) return [];
  return [
    t(res.lowest.day === res.today ? 'auth.ahead.causesToday' : 'auth.ahead.causes', {
      day: lowestDay,
      list: last === undefined ? first : t('auth.ahead.and', { first, last }),
    }),
  ];
}

function chartOf(res: AheadRes, day: (of: string) => string): NonNullable<AheadModel['chart']> {
  // One store alone is held to no "Batas aman": it is the whole business's.
  const safe = res.whole ? res.settings.safe : null;
  const money = (left: number): string =>
    left < 0 ? t('auth.ahead.lacking', { amount: atMost(-left) }) : atLeast(left);
  return {
    kind: 'area',
    whole: false,
    points: res.days.map((one) => ({
      key: one.day,
      value: one.left,
      compare: safe,
      axisLabel: day(one.day),
      tip: {
        title: day(one.day),
        value: money(one.left),
        compare: null,
        change: t('auth.ahead.chart.flows', {
          income: atLeast(one.income),
          out: atMost(one.out),
        }),
      },
    })),
    legend:
      safe === null
        ? null
        : { value: t('auth.ahead.chart.left'), compare: t('auth.ahead.chart.safe') },
    resting: {
      key: res.lowest.day,
      title: t(res.lowest.left < 0 ? 'auth.ahead.chart.mostLacking' : 'auth.ahead.chart.lowest', {
        day: day(res.lowest.day),
      }),
      value: money(res.lowest.left),
    },
    label: t('auth.ahead.chart.label'),
    // The server counts whole weeks back from yesterday (money/forecast.ts, `usualDay`).
    note: t('auth.ahead.estimate', {
      weeks: res.weeks,
      from: formatShortDate(at(res.today) - res.weeks * 7 * DAY_MS, at(res.today)),
      to: formatShortDate(at(res.today) - DAY_MS, at(res.today)),
    }),
  };
}

function stepText(
  step: AheadRes['steps'][number],
  day: (of: string) => string,
): { readonly title: string; readonly detail: string } {
  const count = step.count ?? 0;
  const until = step.until === undefined ? '' : day(step.until);
  switch (step.kind) {
    case 'bill':
      return {
        title:
          step.name === undefined
            ? t('auth.ahead.step.billNoName', { day: until })
            : t('auth.ahead.step.bill', { name: step.name, day: until }),
        detail: t('auth.ahead.step.billDetail'),
      };
    case 'owner':
    case 'stock':
      return {
        title: t(`auth.ahead.step.${step.kind}`),
        detail: t(`auth.ahead.step.${step.kind}Detail`, { day: until }),
      };
    default:
      return {
        title: t(`auth.ahead.step.${step.kind}`),
        detail: t(`auth.ahead.step.${step.kind}Detail`, { count }),
      };
  }
}

function storesText(ids: readonly string[], names: ReadonlyMap<string, string>): string | null {
  const known = ids.flatMap((id) => names.get(id) ?? []);
  const [first, second] = known;
  if (first === undefined) return null;
  if (second === undefined) return first;
  return known.length <= STORES_NAMED
    ? t('auth.ahead.stores.two', { first, second })
    : t('auth.ahead.stores.more', { first, count: known.length - 1 });
}

const capital = (text: string): string => text.charAt(0).toLocaleUpperCase() + text.slice(1);

// Perkiraan uang in the visual harnesses: two made-up stores whose bills, pay and usual weeks go
// through the real forecast and advice, so what the page says always adds up. NODE-SAFE.
import {
  addDays,
  cashAdvice,
  cashForecast,
  FORECAST_DAYS,
  suggestedSafe,
  type ForecastInput,
  type KnownOut,
} from '@bolusi/modules/money';
import { monthPaidOn, PAYDAY_MONTH_END, paydaysToCome } from '@bolusi/modules/pay';
import type { AheadRes, AheadSettings } from '@bolusi/schemas';

const SORONG = { id: '01920000-0000-7000-8000-00000000d001', name: 'Toko Sorong Kota' };
const ABEPURA = { id: '01920000-0000-7000-8000-00000000d002', name: 'Toko Abepura' };

/** `short`: pay and bills come before the money; `enough`: they do not; `early`: two weeks in. */
export type DemoAhead = 'short' | 'enough' | 'early';

/** What each made-up business has now, and when its records start. */
const MONEY: Readonly<
  Record<DemoAhead, { readonly drawers: number; readonly accounts: number; readonly weeks: number }>
> = {
  short: { drawers: 6_450_000, accounts: 11_800_000, weeks: 8 },
  enough: { drawers: 9_850_000, accounts: 48_600_000, weeks: 8 },
  early: { drawers: 6_450_000, accounts: 41_800_000, weeks: 2 },
};

type Coming = KnownOut & {
  readonly name: string | null;
  readonly storeId: string | null;
  readonly count: number;
};

/** A usual day by weekday, Sunday first: Saturday is the busiest. */
const INCOME = [480, 1_050, 940, 1_120, 1_010, 1_260, 1_580].map((thousands) => thousands * 1_000);

export function demoAhead(
  kind: DemoAhead,
  storeId: string | null,
  settings: AheadSettings,
  today: string,
): AheadRes {
  const { drawers, accounts, weeks } = MONEY[kind];
  const whole = storeId === null;
  // One store alone is about half of the business.
  const share = whole ? 1 : storeId === SORONG.id ? 0.6 : 0.4;
  const part = (amount: number): number => Math.round((amount * share) / 1_000) * 1_000;
  const bill = (id: string, name: string, days: number, amount: number, store: string): Coming => ({
    id,
    kind: 'bill',
    name,
    count: 1,
    dueOn: addDays(today, days),
    amount,
    storeId: store,
  });
  const recurring = (name: string, days: number, amount: number, store: string): Coming => ({
    ...bill(name, name, days, amount, store),
    kind: 'recurring',
  });
  const known: readonly Coming[] = [
    bill('b1', 'Mitra Sparepart Makassar', -3, 1_850_000, SORONG.id),
    bill('b2', 'Sinar LCD Surabaya', 4, 7_400_000, SORONG.id),
    bill('b3', 'Jaya Aksesoris', 9, 2_150_000, ABEPURA.id),
    bill('b4', 'Mitra Sparepart Makassar', 17, 3_600_000, ABEPURA.id),
    recurring('Listrik', 6, 850_000, SORONG.id),
    recurring('Internet', 11, 450_000, ABEPURA.id),
    recurring('Sewa ruko', 14, 2_500_000, SORONG.id),
    { ...bill('l1', 'KUR BRI', 10, 1_250_000, SORONG.id), kind: 'loan' as const },
    ...[SORONG, ABEPURA].flatMap((store) =>
      paydaysToCome({
        payday: settings.payday ?? PAYDAY_MONTH_END,
        today,
        until: addDays(today, FORECAST_DAYS),
        paidMonths: [monthPaidOn(addDays(today, -29))],
        since: addDays(today, -300),
      }).map((day): Coming => ({
        id: `${store.id}:${day}`,
        kind: 'salary',
        name: null,
        count: store === SORONG ? 4 : 3,
        dueOn: day,
        amount: store === SORONG ? 8_900_000 : 6_300_000,
        storeId: store.id,
      })),
    ),
    {
      ...bill('t1', 'PPh final', 20, 540_000, SORONG.id),
      kind: 'tax' as const,
      name: null,
      storeId: null,
    },
  ].filter((one) => whole || one.storeId === storeId);
  const input: ForecastInput = {
    today,
    money: part(drawers) + part(accounts),
    safe: whole ? (settings.safe ?? 0) : 0,
    known,
    past: Array.from({ length: weeks * 7 }, (_, back) => {
      const day = addDays(today, -back - 1);
      const uneven = 1 + ((Math.floor(back / 7) % 4) - 1.5) * 0.08;
      return {
        day,
        income: part(INCOME[new Date(`${day}T00:00:00Z`).getUTCDay()]! * uneven),
        costs: part(95_000),
        stock: part(390_000),
        owner: back % 7 === 1 ? part(750_000) : 0,
      };
    }),
    recordsFrom: addDays(today, -weeks * 7),
  };
  const forecast = cashForecast(input);
  const lying = {
    pickup: { amount: part(2_650_000), count: whole ? 7 : 4 },
    owing: { amount: part(3_400_000), count: whole ? 9 : 5 },
    idle: { amount: part(5_250_000), count: whole ? 14 : 8 },
  };
  const shown = whole ? [SORONG.id, ABEPURA.id] : [storeId];
  return {
    today,
    stores: [ABEPURA, SORONG],
    deviceStoreId: SORONG.id,
    ready: forecast.ready,
    weeks: forecast.weeks,
    money: { drawers: part(drawers), accounts: part(accounts) },
    unset: kind === 'early' ? [{ id: 'edc', name: 'EDC BRI' }] : [],
    days: forecast.days.map((one) => ({
      day: one.day,
      income: one.income,
      out: Object.values(one.outs).reduce((sum, value) => sum + value, 0),
      left: one.left,
    })),
    lowest: forecast.lowest,
    short: forecast.short,
    spare: forecast.spare,
    causes: [...forecast.causes],
    week: forecast.week,
    coming: [...known]
      .sort((a, b) => a.dueOn.localeCompare(b.dueOn) || b.amount - a.amount)
      .map(({ kind: out, dueOn, amount, name, count, storeId: store }) => ({
        kind: out,
        dueOn,
        amount,
        name,
        count,
        storeId: store,
      })),
    owing: lying.owing,
    steps: cashAdvice(input, forecast, lying).map(({ billId, ...step }) => {
      const asked = known.find((one) => one.id === billId);
      return {
        ...step,
        ...(asked?.name == null ? {} : { name: asked.name }),
        storeIds: asked === undefined || asked.storeId === null ? shown : [asked.storeId],
      };
    }),
    settings,
    canChange: true,
    whole,
    suggestedSafe: whole ? suggestedSafe(forecast) : null,
  };
}

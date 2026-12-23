// The cash forecast and the steps offered from it (money/forecast.ts, money/advice.ts), and the
// payday someone is still to be paid on (pay/payday.ts).
import { describe, expect, test } from 'vitest';

import {
  addDays,
  cashAdvice,
  cashForecast,
  suggestedSafe,
  type AdviceFacts,
  type ForecastInput,
  type PastDay,
} from '../src/money/index.js';
import { paydaysToCome } from '../src/pay/index.js';

const TODAY = '2026-12-23';
const NOTHING_LYING: AdviceFacts = {
  pickup: { amount: 0, count: 0 },
  owing: { amount: 0, count: 0 },
  idle: { amount: 0, count: 0 },
};

/** The last `weeks` weeks, each day the same but for what `on` says. */
function past(weeks: number, on: (back: number) => Partial<PastDay>): PastDay[] {
  return Array.from({ length: weeks * 7 }, (_, index) => ({
    day: addDays(TODAY, -(index + 1)),
    income: 0,
    costs: 0,
    stock: 0,
    owner: 0,
    ...on(index + 1),
  }));
}

const input = (over: Partial<ForecastInput> = {}): ForecastInput => ({
  today: TODAY,
  money: 10_000_000,
  safe: 0,
  known: [],
  past: past(8, () => ({ income: 1_000_000, costs: 200_000 })),
  recordsFrom: '2026-01-01',
  ...over,
});

const leftOn = (forecast: ReturnType<typeof cashForecast>, day: string) =>
  forecast.days.find((one) => one.day === day)?.left;

describe('the forecast', () => {
  test('counts today with nothing estimated, then each day as usual', () => {
    const forecast = cashForecast(input());
    expect(forecast.days).toHaveLength(31);
    expect(leftOn(forecast, TODAY)).toBe(10_000_000);
    expect(leftOn(forecast, '2026-12-24')).toBe(10_800_000);
    expect(leftOn(forecast, '2027-01-22')).toBe(34_000_000);
    expect(forecast.lowest).toEqual({ day: TODAY, left: 10_000_000 });
    expect(forecast.short).toBeNull();
    expect(forecast.week).toEqual({ income: 7_000_000, costs: 1_400_000, stock: 0, owner: 0 });
  });

  test('money about to be spent stands in for the usual spending on the same thing', () => {
    const usual = { past: past(8, () => ({ income: 500_000, stock: 300_000 })) };
    const before = cashForecast(input(usual));
    const order = (amount: number, dueOn = TODAY) =>
      cashForecast(input({ ...usual, spend: { kind: 'stock', amount, dueOn } }));
    // Ten days of buying in one order: out today, and nothing bought for ten days.
    const ten = order(3_000_000);
    expect(leftOn(ten, TODAY)).toBe(7_000_000);
    expect(leftOn(ten, '2027-01-02')).toBe(leftOn(before, '2027-01-02'));
    expect(leftOn(ten, '2027-01-22')).toBe(leftOn(before, '2027-01-22'));
    // More than a month of it: only the rest is new. Paid later, it is missing from then.
    const large = order(11_000_000, '2027-01-10');
    expect(leftOn(large, '2027-01-09')).toBe(10_000_000 + 17 * 500_000);
    expect(leftOn(large, '2027-01-22')).toBe(leftOn(before, '2027-01-22')! - 2_000_000);
    // The owner taking money has nothing usual to stand in for here.
    const taken = cashForecast(
      input({ ...usual, spend: { kind: 'owner', amount: 1_000_000, dueOn: TODAY } }),
    );
    expect(leftOn(taken, '2027-01-22')).toBe(leftOn(before, '2027-01-22')! - 1_000_000);
  });

  test('money in follows the weekday', () => {
    // Only Saturdays bring money; 26 December 2026 is one.
    const saturday = (back: number) =>
      new Date(`${addDays(TODAY, -back)}T00:00:00Z`).getUTCDay() === 6;
    const forecast = cashForecast(
      input({ past: past(8, (back) => ({ income: saturday(back) ? 3_000_000 : 0 })) }),
    );
    expect(leftOn(forecast, '2026-12-25')).toBe(10_000_000);
    expect(leftOn(forecast, '2026-12-26')).toBe(13_000_000);
  });

  test('uneven weeks lean to a weak one, never under half of a usual week', () => {
    const uneven = cashForecast(
      input({
        past: past(8, (back) => ({ income: Math.ceil(back / 7) % 2 === 0 ? 500_000 : 1_500_000 })),
      }),
    );
    // A usual week is 7.000.000; the weak ones 3.500.000.
    expect(uneven.week?.income).toBe(3_500_000);
    const burst = cashForecast(
      input({ past: past(8, (back) => ({ income: back <= 7 ? 8_000_000 : 0 })) }),
    );
    expect(burst.week?.income).toBe(3_500_000);
  });

  test('a day with more refunds than payments never makes money in negative', () => {
    const forecast = cashForecast(input({ past: past(8, () => ({ income: -100_000 })) }));
    expect(forecast.week?.income).toBe(0);
  });

  test('what is overdue is paid today; what is due later on its day', () => {
    const forecast = cashForecast(
      input({
        past: past(8, () => ({})),
        known: [
          { id: 'a', kind: 'bill', dueOn: '2026-12-01', amount: 2_000_000 },
          { id: 'b', kind: 'salary', dueOn: '2026-12-31', amount: 3_000_000 },
          { id: 'c', kind: 'recurring', dueOn: '2027-01-05', amount: 1_000_000 },
          { id: 'd', kind: 'bill', dueOn: '2027-03-01', amount: 9_000_000 },
        ],
      }),
    );
    expect(leftOn(forecast, TODAY)).toBe(8_000_000);
    expect(leftOn(forecast, '2026-12-30')).toBe(8_000_000);
    expect(leftOn(forecast, '2026-12-31')).toBe(5_000_000);
    expect(leftOn(forecast, '2027-01-22')).toBe(4_000_000);
    expect(forecast.causes.map((one) => [one.kind, one.amount])).toEqual([
      ['salary', 3_000_000],
      ['bill', 2_000_000],
      ['recurring', 1_000_000],
    ]);
  });

  test('a bill due is stock buying already done: the two are never added up', () => {
    // 100.000 a day of stock buying is usual: 3.000.000 over the 30 days.
    const buying = past(8, () => ({ stock: 100_000 }));
    const end = '2027-01-22';
    const bill = (amount: number, dueOn = '2027-01-02') =>
      leftOn(
        cashForecast(input({ past: buying, known: [{ id: 'a', kind: 'bill', dueOn, amount }] })),
        end,
      );
    expect(leftOn(cashForecast(input({ past: buying })), end)).toBe(7_000_000);
    // Within the usual, the bill changes nothing by the end; over it, only by the difference.
    expect(bill(1_500_000)).toBe(7_000_000);
    expect(bill(5_000_000)).toBe(5_000_000);
    // Paid late, it is last month's buying: on top of the usual.
    expect(bill(1_500_000, '2026-12-20')).toBe(5_500_000);
  });

  test('short is the first day under Batas aman, and the gap is on the lowest day', () => {
    const forecast = cashForecast(
      input({
        safe: 2_000_000,
        past: past(8, () => ({ costs: 300_000 })),
      }),
    );
    // 10.000.000 less 300.000 a day: under 2.000.000 on the 27th day, 1.000.000 on the last.
    expect(forecast.short).toEqual({ day: '2027-01-19', gap: 1_000_000 });
    expect(forecast.lowest).toEqual({ day: '2027-01-22', left: 1_000_000 });
    expect(forecast.spare).toBe(0);
    const exactly = cashForecast(input({ safe: 10_000_000 }));
    expect(exactly.short).toBeNull();
    expect(cashForecast(input({ safe: 4_000_000 })).spare).toBe(6_000_000);
  });

  test('before four whole weeks of records only what is known is counted', () => {
    const early = cashForecast(input({ recordsFrom: addDays(TODAY, -27) }));
    expect(early).toMatchObject({ ready: false, weeks: 3, week: null });
    expect(leftOn(early, '2027-01-22')).toBe(10_000_000);
    expect(suggestedSafe(early)).toBeNull();
    const enough = cashForecast(input({ recordsFrom: addDays(TODAY, -28) }));
    expect(enough).toMatchObject({ ready: true, weeks: 4 });
    expect(cashForecast(input({ recordsFrom: null, past: [] })).ready).toBe(false);
  });

  test('only as many weeks as there are records are averaged', () => {
    const forecast = cashForecast(
      input({ past: past(4, () => ({ costs: 100_000 })), recordsFrom: addDays(TODAY, -30) }),
    );
    expect(forecast.week?.costs).toBe(700_000);
  });

  test('Batas aman is offered as a usual week of costs, rounded up', () => {
    // 1.400.000 of costs a week, and 3.000.000 of pay a month is 700.000 a week.
    const known = [{ id: 'a', kind: 'salary' as const, dueOn: '2026-12-31', amount: 3_000_000 }];
    expect(suggestedSafe(cashForecast(input({ known })))).toBe(2_500_000);
  });
});

describe('the steps offered', () => {
  const steps = (over: Partial<ForecastInput>, facts: Partial<AdviceFacts> = {}) => {
    const asked = input(over);
    return cashAdvice(asked, cashForecast(asked), { ...NOTHING_LYING, ...facts });
  };

  test('with enough money only what lies still is pointed out, the most first', () => {
    expect(
      steps(
        { past: past(8, () => ({ income: 1_000_000, owner: 100_000 })) },
        { idle: { amount: 4_000_000, count: 9 }, pickup: { amount: 600_000, count: 2 } },
      ),
    ).toEqual([
      { kind: 'idle', amount: 4_000_000, count: 9, closes: false },
      { kind: 'pickup', amount: 600_000, count: 2, closes: false },
    ]);
  });

  test('of the steps that close the gap the easiest comes first; parts lying still come last', () => {
    // Nothing comes in and a bill of 12.000.000 leaves 2.000.000 missing.
    const found = steps(
      {
        past: past(8, () => ({})),
        known: [{ id: 'jaya', kind: 'bill', dueOn: '2026-12-28', amount: 12_000_000 }],
      },
      { idle: { amount: 9_000_000, count: 4 }, owing: { amount: 2_500_000, count: 3 } },
    );
    expect(found.map((one) => [one.kind, one.closes])).toEqual([
      ['owing', true],
      // Nobody bought them for 90 days, so selling them all in time is not to be counted on.
      ['idle', false],
    ]);
  });

  test('asking for more time is offered only when the money is back by then', () => {
    const known = [{ id: 'jaya', kind: 'bill' as const, dueOn: '2026-12-24', amount: 12_000_000 }];
    // 700.000 a day comes in, so two weeks later the bill can be paid.
    const found = steps({ past: past(8, () => ({ income: 700_000 })), known });
    expect(found).toEqual([
      { kind: 'bill', amount: 12_000_000, billId: 'jaya', until: '2027-01-07', closes: true },
    ]);
  });

  test('money the owners take out is a step until the lowest day', () => {
    const found = steps({
      money: 1_000_000,
      past: past(8, () => ({ owner: 100_000 })),
    });
    expect(found).toEqual([
      { kind: 'owner', amount: 3_000_000, until: '2027-01-22', closes: true },
    ]);
  });

  test('without enough records nothing is said to be short', () => {
    expect(
      steps({
        recordsFrom: addDays(TODAY, -3),
        known: [{ id: 'a', kind: 'bill', dueOn: TODAY, amount: 20_000_000 }],
      }),
    ).toEqual([]);
  });
});

describe('the payday someone is still to be paid on', () => {
  const days = (over: Partial<Parameters<typeof paydaysToCome>[0]>) =>
    paydaysToCome({
      payday: 31,
      today: TODAY,
      until: '2027-01-22',
      paidMonths: ['2026-11'],
      since: '2026-01-01',
      ...over,
    });

  test('the last day of the month, however long the month is', () => {
    expect(days({})).toEqual(['2026-12-31']);
    expect(days({ today: '2027-02-10', until: '2027-03-12', paidMonths: ['2027-01'] })).toEqual([
      '2027-02-28',
    ]);
    expect(days({ payday: 1 })).toEqual(['2027-01-01']);
  });

  test('pay that slips past its day is still to pay, and once paid is not asked again', () => {
    const slipped = { today: '2027-01-03', until: '2027-02-02' };
    expect(days(slipped)).toEqual(['2026-12-31', '2027-01-31']);
    expect(days({ ...slipped, paidMonths: ['2026-12'] })).toEqual(['2027-01-31']);
    // Paid a few days early, or weeks early.
    expect(days({ paidMonths: ['2026-12'] })).toEqual([]);
    // November's, handed over late in December, leaves December's to pay.
    expect(days({ paidMonths: ['2026-11', '2026-10'] })).toEqual(['2026-12-31']);
  });

  test('a payday early or halfway in a month is for the month before', () => {
    const early = { payday: 1, today: '2027-01-02', until: '2027-02-01' };
    expect(days(early)).toEqual(['2027-01-01', '2027-02-01']);
    expect(days({ ...early, paidMonths: ['2026-12'] })).toEqual(['2027-02-01']);
    expect(days({ ...early, since: '2027-01-01', paidMonths: [] })).toEqual(['2027-02-01']);
    expect(days({ payday: 15, paidMonths: ['2026-11'] })).toEqual(['2027-01-15']);
    // The 20th is for the month before in February too, though that month ends sooner.
    const short = { payday: 20, today: '2027-02-12', until: '2027-03-14' };
    expect(days({ ...short, paidMonths: ['2026-12'] })).toEqual(['2027-02-20']);
    expect(days({ ...short, paidMonths: ['2027-01'] })).toEqual([]);
    expect(days({ payday: 25, paidMonths: ['2026-11'] })).toEqual(['2026-12-25']);
  });

  test('a payday long gone, or before their pay was set, owes nothing', () => {
    expect(days({ today: '2027-01-11', until: '2027-02-10' })).toEqual(['2027-01-31']);
    expect(
      days({ today: '2027-01-03', until: '2027-02-02', paidMonths: [], since: '2027-01-02' }),
    ).toEqual(['2027-01-31']);
  });
});

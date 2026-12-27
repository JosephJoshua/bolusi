// Which month Bayar gaji pays (product-scope.md "Staff pay"): stores pay on the last day of a month
// or a few days into the next, so last month's pay handed over on the 2nd is last month's, with its
// own BPJS and PPh 21, and the running month stays to be paid.
import { afterEach, describe, expect, test } from 'vitest';

import { BPJS_DEFAULT_RATES } from '../src/pay/index.js';
import {
  addMonths,
  dueMonth,
  monthsLeftUnpaid,
  monthsById,
  payMonthDue,
  paydaysToCome,
  type PayHistory,
  type PayMonthDue,
  unpaidMonths,
} from '../src/pay/payday.js';
import type { PayPeople, PayStatement } from '../src/pay/queries.js';
import { openRepairHarness, type RepairHarness } from './support/repair-harness.js';

const open: RepairHarness[] = [];
afterEach(async () => {
  for (const h of open.splice(0)) await h.close();
});

const SALARY = 10_000_000;
const paid = (month: string, paidOn: string) => ({ month, paidOn });
const since = '2025-06-01';

describe('the month to pay', () => {
  test('months step over the year', () => {
    expect([addMonths('2026-01', -1), addMonths('2025-12', 1), addMonths('2026-03', -2)]).toEqual([
      '2025-12',
      '2026-01',
      '2026-01',
    ]);
  });

  test.each([
    ['the last day pays that month', '2026-01-31', [paid('2025-12', '2025-12-31')], '2026-01'],
    ['the 1st pays the month before', '2026-02-01', [paid('2025-12', '2025-12-31')], '2026-01'],
    ['so does a payday slipped by days', '2026-02-09', [paid('2025-12', '2026-01-02')], '2026-01'],
    ['once paid it stays the one shown', '2026-02-02', [paid('2026-01', '2026-02-02')], '2026-01'],
    ['paid before it ended, the next', '2026-02-02', [paid('2026-01', '2026-01-31')], '2026-02'],
    ['near the end, the running month', '2026-02-21', [], '2026-02'],
    ['the day before that, last month', '2026-02-17', [], '2026-01'],
    ['December in January', '2026-01-02', [paid('2025-11', '2025-12-01')], '2025-12'],
  ])('%s', (_, today, months, due) => {
    expect(dueMonth(today, { since, paid: months })).toBe(due);
  });

  test('nobody is owed a month before their pay was set', () => {
    expect(dueMonth('2026-02-02', { since: '2026-02-01', paid: [] })).toBe('2026-02');
    expect(dueMonth('2026-02-02', { since: null, paid: [] })).toBe('2026-02');
  });

  test('months spent at another store owe nothing here', () => {
    const at = (day: string) => Date.parse(`${day}T10:00:00+09:00`);
    // Moved away in mid November, back in mid January.
    const back = {
      since,
      paid: [paid('2025-10', '2025-10-31')],
      away: [{ from: at('2025-11-15'), to: at('2026-01-15') }],
    };
    expect(dueMonth('2026-01-16', back)).toBe('2026-01');
    expect(unpaidMonths('2026-01-16', back, false)).toEqual(['2025-11', '2026-01']);
    const days = { payday: 1, today: '2026-01-02', until: '2026-02-05', since };
    expect(paydaysToCome({ ...days, paidMonths: ['2025-10'], away: back.away })).toEqual([
      '2026-02-01',
    ]);
    // Not back: what they are still paid for is the month they left in.
    const gone = { since, paid: [], away: [{ from: at('2025-11-15'), to: null }] };
    expect(dueMonth('2026-01-16', gone)).toBe('2025-11');
    // Left and back within one month: all of it is still a month here.
    const short = { since, paid: [], away: [{ from: at('2025-12-01'), to: at('2025-12-20') }] };
    expect(dueMonth('2026-01-05', short)).toBe('2025-12');
  });

  test('someone who moved or left is paid the last months they worked, for a year after', () => {
    const at = (day: string) => Date.parse(`${day}T10:00:00+09:00`);
    const away = [{ from: at('2025-09-10'), to: null }];
    const gone = { since, paid: [paid('2025-07', '2025-07-31')], away };
    expect(unpaidMonths('2026-01-16', gone, false)).toEqual(['2025-08', '2025-09']);
    expect(monthsLeftUnpaid('2026-01-16', gone, false)).toEqual(['2025-08', '2025-09']);
    // The first unpaid one opens, then the one after it.
    expect(dueMonth('2026-01-16', gone)).toBe('2025-08');
    const once = { ...gone, paid: [...gone.paid, paid('2025-08', '2026-01-16')] };
    expect(dueMonth('2026-01-16', once)).toBe('2025-09');
    expect(monthsLeftUnpaid('2026-01-16', once, false)).toEqual(['2025-09']);
    // Pay for their last month settles the ones before it, whoever paid those.
    const last = { ...gone, paid: [paid('2025-09', '2025-09-30')] };
    expect(monthsLeftUnpaid('2026-01-16', last, false)).toEqual([]);
    // Over a year later it was settled outside Bolusi.
    expect(monthsLeftUnpaid('2026-10-01', gone, false)).toEqual([]);
    // Someone still here is paid three months back at most, and never counted as gone.
    expect(unpaidMonths('2026-01-16', { since, paid: [] }, false)).toEqual([
      '2025-11',
      '2025-12',
      '2026-01',
    ]);
    expect(monthsLeftUnpaid('2026-01-16', { since, paid: [] }, false)).toEqual([]);
    // Nor is the month before their pay was first set, which may have been paid elsewhere.
    const late = { since: '2025-09-01', paid: [], away };
    expect(monthsLeftUnpaid('2025-09-20', late, false)).toEqual(['2025-09']);
  });

  test('what falls to someone gone after their last pay opens the month since', () => {
    const at = (day: string) => Date.parse(`${day}T10:00:00+09:00`);
    // Gone in April and paid for it, while a colleague's April still waits: May is settled.
    const gone = {
      since,
      paid: [paid('2026-04', '2026-04-20')],
      away: [{ from: at('2026-04-20'), to: null }],
      owed: true,
    };
    const histories = new Map<string, PayHistory>([
      ['waiting', { since, paid: [paid('2026-03', '2026-03-31')] }],
      ['gone', gone],
      ['settled', { ...gone, owed: false }],
    ]);
    expect(monthsById(payMonthDue('2026-05-03', ['waiting'], histories))).toEqual({
      waiting: '2026-04',
      gone: '2026-05',
      settled: '2026-04',
    });
    // Their last month paid after it ended.
    const late = {
      since,
      paid: [paid('2026-05', '2026-06-01')],
      away: [{ from: at('2026-05-20'), to: null }],
      owed: true,
    };
    expect(dueMonth('2026-06-03', late)).toBe('2026-06');
    // Their last month still waits: it takes what they are owed with it.
    expect(dueMonth('2026-06-03', { ...late, paid: [] })).toBe('2026-05');
  });

  test('whoever was paid before the month ended stands beside those who were not', () => {
    const histories = new Map([
      ['early', { since, paid: [paid('2026-01', '2026-01-31')] }],
      ['waiting', { since, paid: [paid('2025-12', '2025-12-31')] }],
      ['new', { since: '2026-02-01', paid: [] }],
      ['left', { since, paid: [] }],
    ]);
    const all = payMonthDue('2026-02-02', ['early', 'waiting', 'new'], histories);
    expect({ month: all.month, of: monthsById(all) }).toEqual({
      month: '2026-01',
      of: { early: '2026-01', waiting: '2026-01', new: '2026-02', left: '2026-01' },
    });
    // Someone who left does not hold everyone on last month.
    const paidAll = payMonthDue('2026-02-02', ['early', 'new'], histories);
    expect({ month: paidAll.month, of: monthsById(paidAll) }).toMatchObject({
      month: '2026-02',
      of: { early: '2026-02', left: '2026-01' },
    });
  });

  test('the months still open, and none in a year December settled', () => {
    const history = { since, paid: [paid('2025-12', '2026-01-02')] };
    expect(unpaidMonths('2026-01-05', history, false)).toEqual(['2025-11', '2026-01']);
    expect(unpaidMonths('2026-01-05', history, true)).toEqual(['2026-01']);
    // A store that started on Bolusi in January may owe December, not November.
    expect(unpaidMonths('2026-01-05', { since: '2026-01-04', paid: [] }, true)).toEqual([
      '2025-12',
      '2026-01',
    ]);
  });
});

describe('December paid in January', () => {
  /** A technician with BPJS and PPh 21 on, October and November 2025 paid, on 2 January 2026. */
  async function january(seed: number) {
    const h = await openRepairHarness(seed);
    open.push(h);
    h.advance(Date.UTC(2025, 9, 20) - h.now());
    await h.money('moveCash', { kind: 'float', amount: 90_000_000, reason: 'Modal' }, h.cashierId);
    const userId = h.technicianId;
    await h.pay('setTerms', { userId, salary: SALARY, commissionPercent: null }, h.storeOwnerId);
    await h.pay(
      'setBpjsTerms',
      { userId, programmes: ['kesehatan', 'jht', 'jp', 'jkk', 'jkm'], wage: null },
      h.storeOwnerId,
    );
    await h.pay('setTaxTerms', { userId, ptkp: 'TK/0' }, h.storeOwnerId);
    await h.pay('setBpjs', { on: true, rates: BPJS_DEFAULT_RATES }, h.ownerId);
    await h.pay('setTax', { on: true }, h.ownerId);
    const read = async (month?: string) =>
      (await h.payQuery('payPerson', { userId, at: h.now(), month }, h.storeOwnerId))
        .rows[0] as unknown as PayStatement;
    const pay = async (month: string) =>
      (await h.pay(
        'payMonth',
        { userId, month, salary: SALARY, deduction: 0, account: 'cash', note: null, at: h.now() },
        h.storeOwnerId,
      )) as Record<string, number | string>;
    const due = async () =>
      (
        await h.payQuery(
          'payMonthDue',
          { userIds: [userId], former: [], at: h.now() },
          h.storeOwnerId,
        )
      ).rows[0] as unknown as PayMonthDue;
    await pay('2025-10');
    h.advance(Date.UTC(2025, 11, 1, 3) - h.now());
    expect((await due()).month).toBe('2025-11');
    await pay('2025-11');
    h.advance(Date.UTC(2026, 0, 2, 3) - h.now());
    return { h, userId, read, pay, due };
  }

  test('Gaji opens on December, which settles 2025 and leaves January to be paid', async () => {
    const { h, userId, read, pay, due } = await january(9601);
    const opened = await due();
    const { month } = opened;
    expect(month).toBe('2025-12');
    const december = await read(month);
    expect(december).toMatchObject({ month, paidThisMonth: false, tax: { method: 'year' } });
    expect(december.tax.sofar).toMatchObject({ months: 2, gross: december.tax.sofar.gross });
    expect(december.unpaid.map((one) => one.month)).toEqual(['2026-01']);

    expect(await pay('2025-12')).toMatchObject({ salary: SALARY, taxMethod: 'year' });
    const after = await read((await due()).month);
    expect(after).toMatchObject({ month: '2025-12', paidThisMonth: true });
    expect(after.taxYear).toMatchObject({ gross: 3 * (december.taxYear!.gross / 2) });

    const people = (
      await h.payQuery(
        'payPeople',
        { userIds: [userId], at: h.now(), months: monthsById(opened) },
        h.storeOwnerId,
      )
    ).rows[0] as unknown as PayPeople;
    expect(people.people[0]).toMatchObject({ month: '2025-12', paidThisMonth: true });

    // January is still paid at the end of January, on its own.
    h.advance(Date.UTC(2026, 0, 31, 3) - h.now());
    expect((await due()).month).toBe('2026-01');
    expect(await pay('2026-01')).toMatchObject({ salary: SALARY, taxMethod: 'ter' });
  });

  test('December paid after January holds back the same as before it', async () => {
    const first = await january(9602);
    const plain = await first.pay('2025-12');
    const second = await january(9602);
    await second.pay('2026-01');
    const later = await second.pay('2025-12');
    expect({ ...later, payoutId: null }).toEqual({ ...plain, payoutId: null });
  });
});

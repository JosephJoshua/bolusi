// "Bayar sebagian bulan" (product-scope.md "Staff pay"): the salary times the days paid over the
// person's own working days that month, by their week and the days the store was open.
import { afterEach, describe, expect, test } from 'vitest';

import { BPJS_DEFAULT_RATES } from '../src/pay/bpjs.js';
import type { PayPeople, PayStatement } from '../src/pay/queries.js';
import { monthFigures } from '../src/pay/statement-view.js';
import { dayShare, usualSalary, workDaysOf, type WorkRules } from '../src/pay/work-days.js';
import { NO_HOURS_SET } from '../src/repair/store-hours.js';
import { openRepairHarness, type RepairHarness } from './support/repair-harness.js';

const open: RepairHarness[] = [];
afterEach(async () => {
  for (const h of open.splice(0)) await h.close();
});

const day = (text: string): number => Date.parse(`${text}T10:00:00+09:00`);
const SUNDAYS_OFF = [null, null, null, null, null, null, 'off'] as const;
const rules = (over: Partial<WorkRules> = {}): WorkRules => ({
  schedules: [],
  hours: NO_HOURS_SET,
  ...over,
});
const sundaysOff = { userId: 'a', from: day('2026-01-01'), week: SUNDAYS_OFF };

describe('working days in a month', () => {
  test('every day without a week of their own, less their days off and the store’s closed days', () => {
    expect(workDaysOf(rules(), 'a', '2026-02')).toEqual({ working: 28, worked: 28, left: false });
    // March 2026 has five Sundays.
    const own = rules({ schedules: [sundaysOff] });
    expect(workDaysOf(own, 'a', '2026-03').working).toBe(26);
    expect(workDaysOf(own, 'b', '2026-03').working).toBe(31);
    const closed = {
      id: 'c',
      note: null,
      addedAt: 0,
      // Friday to Sunday: the Sunday is theirs already.
      fromDay: '2026-03-20',
      toDay: '2026-03-22',
    };
    expect(
      workDaysOf(
        rules({ schedules: [sundaysOff], hours: { ...NO_HOURS_SET, closures: [closed] } }),
        'a',
        '2026-03',
      ).working,
    ).toBe(24);
  });

  test('someone who left is counted to their last day, and only in the month they left', () => {
    const own = rules({ schedules: [sundaysOff] });
    const away = [{ from: day('2026-03-10'), to: null }];
    // 2 to 7 March, then 9 and 10.
    expect(workDaysOf(own, 'a', '2026-03', away)).toEqual({ working: 26, worked: 8, left: true });
    expect(workDaysOf(own, 'a', '2026-02', away)).toMatchObject({ left: false });
    // Back within the month, or gone after its last working day: paid whole by itself.
    expect(
      workDaysOf(own, 'a', '2026-03', [{ from: day('2026-03-10'), to: day('2026-03-16') }]),
    ).toMatchObject({ worked: 22, left: false });
    expect(workDaysOf(own, 'a', '2026-03', [{ from: day('2026-03-31'), to: null }])).toEqual({
      working: 26,
      worked: 26,
      left: false,
    });
  });

  test('days set one by one after someone left do not change what the month pays', () => {
    const away = [{ from: day('2026-03-10'), to: null }];
    const each = (from: number, work: 'off' | 480) =>
      Array.from({ length: 31 - from + 1 }, (_, index) => ({
        userId: 'a',
        from: day('2026-03-20'),
        day: `2026-03-${String(from + index).padStart(2, '0')}`,
        work,
      }));
    for (const work of ['off', 480] as const) {
      const own = rules({ schedules: [sundaysOff, ...each(11, work)] });
      expect(workDaysOf(own, 'a', '2026-03', away)).toEqual({ working: 26, worked: 8, left: true });
    }
    // A day swapped while they were there counts as it was worked.
    const swapped = rules({
      schedules: [
        sundaysOff,
        { userId: 'a', from: day('2026-03-02'), day: '2026-03-04', work: 'off' },
      ],
    });
    expect(workDaysOf(swapped, 'a', '2026-03', away)).toEqual({
      working: 25,
      worked: 7,
      left: true,
    });
  });

  test('the share is whole rupiah and never above the salary', () => {
    expect(dayShare(5_000_000, 20, 26)).toBe(3_846_154);
    expect(dayShare(5_000_000, 0, 26)).toBe(0);
    expect(dayShare(5_000_000, 26, 26)).toBe(5_000_000);
    expect(dayShare(5_000_000, 0, 0)).toBe(5_000_000);
    expect(usualSalary(2_600_000, { working: 26, worked: 8, left: true })).toBe(800_000);
    expect(usualSalary(2_600_000, { working: 26, worked: 8, left: false })).toBe(2_600_000);
  });
});

test('Gaji offers someone who left their days, on the list and the page, and pays it with a note', async () => {
  const h = await openRepairHarness(9801);
  open.push(h);
  h.advance(day('2026-03-02') - h.now());
  await h.money('moveCash', { kind: 'float', amount: 90_000_000, reason: 'Modal' }, h.cashierId);
  const userId = h.technicianId;
  const owner = h.storeOwnerId;
  await h.pay('setTerms', { userId, salary: 2_600_000, commissionPercent: null }, owner);
  await h.pay('setSchedule', { userId, week: [...SUNDAYS_OFF] }, owner);
  const read = async (away?: { from: number; to: null }[]) =>
    (await h.payQuery('payPerson', { userId, at: h.now(), month: '2026-03', away }, owner))
      .rows[0] as unknown as PayStatement;
  h.advance(day('2026-03-12') - h.now());

  expect((await read()).days).toEqual({ working: 26, worked: 26, left: false });
  const away = [{ from: day('2026-03-10'), to: null }];
  const statement = await read(away);
  expect(monthFigures(statement)).toMatchObject({ salary: 800_000, paid: 800_000 });
  const list = (
    await h.payQuery(
      'payPeople',
      { userIds: [userId], at: h.now(), months: { [userId]: '2026-03' }, away: { [userId]: away } },
      owner,
    )
  ).rows[0] as unknown as PayPeople;
  expect(list.people[0]!.salary).toBe(800_000);

  const pay = (note: string | null) =>
    h.pay(
      'payMonth',
      {
        userId,
        month: '2026-03',
        salary: 800_000,
        deduction: 0,
        account: 'cash',
        note,
        at: h.now(),
        leaving: true,
      },
      owner,
    );
  await expect(pay(null)).rejects.toThrow();
  expect(await pay('Dibayar 8 dari 26 hari kerja')).toMatchObject({ paid: 800_000 });
});

test('a leaver’s earlier month paid nothing keeps its BPJS, the month they left in does not', async () => {
  const h = await openRepairHarness(9802);
  open.push(h);
  h.advance(day('2026-02-02') - h.now());
  const userId = h.technicianId;
  const owner = h.ownerId;
  await h.pay('setTerms', { userId, salary: 2_600_000, commissionPercent: null }, owner);
  await h.pay('setBpjs', { on: true, rates: BPJS_DEFAULT_RATES }, owner);
  await h.pay('setBpjsTerms', { userId, programmes: ['jht'], wage: null }, owner);
  h.advance(day('2026-03-12') - h.now());
  h.deactivate(userId);
  const pay = (month: string, leftBefore: boolean) =>
    h.pay(
      'payMonth',
      {
        userId,
        month,
        salary: 0,
        deduction: 0,
        account: 'cash',
        note: 'Tidak masuk',
        at: h.now(),
        leaving: true,
        leftBefore,
      },
      owner,
    );
  expect(await pay('2026-02', false)).toMatchObject({ bpjsStore: 96_200, paid: 0 });
  expect(await pay('2026-03', true)).toMatchObject({ bpjsStore: 0, paid: 0 });
});

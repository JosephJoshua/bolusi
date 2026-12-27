// THR and bonus (owner decision 2026-12-24): the rule's figures and dates, what the server holds a
// THR, a bonus and the payout that settles them to, and their PPh 21. What each step does to the
// drawer is in demo-pay-twin.test.ts; two offline devices in pay-extras-races.test.ts.
import { afterEach, describe, expect, test } from 'vitest';

import { refusalKeyOf, replacePaidElsewhere } from '@bolusi/core';
import { storeDayOf, type SignedOperation } from '@bolusi/schemas';

import { monthOf } from '../src/pay/index.js';
import { handedOverTax } from '../src/pay/pph21.js';
import type { PayStatement } from '../src/pay/queries.js';
import {
  extrasFor,
  holidayEstimated,
  holidayFrom,
  monthsWorked,
  sameHoliday,
  THR_HOLIDAYS,
  thrAmount,
  thrDeadline,
  thrDue,
  thrStillOwed,
} from '../src/pay/thr.js';
import { openRepairHarness, type RepairHarness } from './support/repair-harness.js';

const DAY = 86_400_000;

describe('the THR rule', () => {
  test('a month of pay after a year, a twelfth for each whole month before it', () => {
    expect(monthsWorked('2025-12-25', '2026-12-25')).toBe(12);
    expect(monthsWorked('2025-12-26', '2026-12-25')).toBe(11);
    expect(monthsWorked('2026-11-25', '2026-12-25')).toBe(1);
    expect(monthsWorked('2026-11-26', '2026-12-25')).toBe(0);
    expect(monthsWorked('2027-01-01', '2026-12-25')).toBe(0);
    expect(thrAmount(3_000_000, 30)).toBe(3_000_000);
    expect(thrAmount(3_000_000, 7)).toBe(1_750_000);
    // Never a rupiah under the rule.
    expect(thrAmount(1_000_000, 1)).toBe(83_334);
    expect(thrAmount(3_000_000, 0)).toBe(0);
  });

  test('each holiday has a date every year to 2035, and the official ones are not guesses', () => {
    for (const holiday of THR_HOLIDAYS) {
      for (let year = 2026; year <= 2035; year += 1) {
        const day = holidayFrom(holiday, `${year}-01-01`);
        expect(day?.slice(0, 4)).toBe(String(year));
      }
    }
    // SKB 3 Menteri 2027.
    expect(holidayFrom('idulFitri', '2027-01-01')).toBe('2027-03-10');
    expect(holidayFrom('nyepi', '2027-01-01')).toBe('2027-03-08');
    expect(holidayFrom('waisak', '2027-01-01')).toBe('2027-05-20');
    expect(holidayFrom('imlek', '2027-01-01')).toBe('2027-02-06');
    expect(holidayEstimated('idulFitri', '2027-03-10')).toBe(false);
    expect(holidayEstimated('idulFitri', '2028-02-26')).toBe(true);
    expect(holidayEstimated('natal', '2031-12-25')).toBe(false);
    expect(thrDeadline('2027-03-10')).toBe('2027-03-03');
    // Two Idul Fitri in 2033 are two holidays, never one.
    expect(sameHoliday('2033-01-02', '2033-12-23')).toBe(false);
  });

  const due = (over: Partial<Parameters<typeof thrDue>[0]>) =>
    thrDue({
      terms: { holiday: 'natal', startDay: '2020-01-01' },
      since: '2026-01-10',
      salary: 3_000_000,
      today: '2026-11-26',
      paidFor: [],
      ...over,
    });

  test('someone who left is owed the THR of a holiday within 30 days, on the months they worked', () => {
    const terms = { holiday: 'natal', startDay: '2026-05-20' } as const;
    const left = (lastDay: string, today = '2026-12-10') => due({ terms, today, lastDay });
    expect(left('2026-11-25')).toMatchObject({
      day: '2026-12-25',
      months: 6,
      amount: 1_500_000,
      remind: true,
    });
    // One day earlier it is over 30 days before the holiday.
    expect(left('2026-11-24')).toBeNull();
    // Never one of a year they were gone in, nor longer than a month after the holiday.
    expect(left('2026-11-25', '2027-01-24')).toMatchObject({ day: '2026-12-25', late: true });
    expect(left('2026-11-25', '2027-01-25')).toBeNull();
    expect(
      due({ terms, today: '2026-12-10', lastDay: '2026-11-25', paidFor: ['2026-12-25'] }),
    ).toBeNull();
    // The day after the holiday counts nothing more than the holiday itself.
    expect(left('2027-01-20', '2027-01-21')).toMatchObject({ months: 7 });
    expect(thrStillOwed({ lastDay: '2026-11-25', later: false }, '2027-01-24')).toBe(true);
    expect(thrStillOwed({ lastDay: '2026-11-25', later: false }, '2027-01-25')).toBe(false);
    expect(thrStillOwed({ lastDay: '2026-11-25', later: true }, '2026-12-01')).toBe(false);
  });

  test('is reminded from three weeks before its deadline, and late after it', () => {
    expect(due({})).toMatchObject({ day: '2026-12-25', deadline: '2026-12-18', remind: false });
    expect(due({ today: '2026-11-27' })).toMatchObject({ remind: true, late: false });
    expect(due({ today: '2026-12-18' })).toMatchObject({ remind: true, late: false });
    expect(due({ today: '2026-12-19' })).toMatchObject({ remind: true, late: true });
    // Still payable a month after the holiday, then the next one is next.
    expect(due({ today: '2027-01-24' })).toMatchObject({ day: '2026-12-25', late: true });
    expect(due({ today: '2027-01-25' })).toMatchObject({ day: '2027-12-25', late: false });
  });

  test('is for the next holiday once paid, whichever date the device that paid it had', () => {
    expect(due({ today: '2026-12-01', paidFor: ['2026-12-25'] })?.day).toBe('2027-12-25');
    expect(due({ today: '2026-12-01', paidFor: ['2026-12-24'] })?.day).toBe('2027-12-25');
  });

  test('nothing is said to be late from before the holiday was set', () => {
    expect(due({ since: '2026-12-20', today: '2026-12-20' })).toMatchObject({
      day: '2026-12-25',
      remind: false,
    });
    expect(due({ since: '2026-12-26', today: '2026-12-26' })?.day).toBe('2027-12-25');
  });

  test('skips a holiday someone has not worked a month by', () => {
    const terms = { holiday: 'natal', startDay: '2026-12-01' } as const;
    expect(due({ terms, today: '2026-12-10' })).toMatchObject({ day: '2027-12-25', months: 12 });
    expect(due({ salary: 0 })).toBeNull();
  });

  test('a payout takes every waiting bonus, and what was handed over by the end of its month', () => {
    const at = (day: string) => Date.parse(`${day}T03:00:00Z`);
    const open = [
      { id: 'a', amount: 100, account: null, createdAt: at('2027-01-05') },
      { id: 'b', amount: 200, account: 'cash', createdAt: at('2026-12-31') },
      { id: 'c', amount: 400, account: 'cash', createdAt: at('2027-01-01') },
    ];
    expect(extrasFor('2026-12', open)).toEqual({ ids: ['a', 'b'], bonus: 100, handed: 200 });
    expect(extrasFor('2027-01', open)).toEqual({ ids: ['a', 'b', 'c'], bonus: 100, handed: 600 });
  });
});

describe('what the server holds them to', () => {
  let h: RepairHarness;
  const open: RepairHarness[] = [];
  afterEach(async () => {
    for (const each of open.splice(0)) await each.close();
  });

  async function start(seed: number, salary = 3_000_000): Promise<void> {
    h = await openRepairHarness(seed);
    open.push(h);
    // On 5 December 2025: Natal is near.
    h.advance(Date.UTC(2025, 11, 5) - h.now());
    await h.money('moveCash', { kind: 'float', amount: 90_000_000, reason: 'Modal' }, h.cashierId);
    for (const userId of [h.technicianId, h.technician2Id]) {
      await h.pay('setTerms', { userId, salary, commissionPercent: null }, h.storeOwnerId);
      await h.pay(
        'setThrTerms',
        { userId, holiday: 'natal', startDay: '2020-01-06' },
        h.storeOwnerId,
      );
    }
  }
  const thr = (over: object = {}) =>
    h.pay(
      'payThr',
      {
        userId: h.technicianId,
        amount: 3_000_000,
        account: 'cash',
        holiday: 'natal',
        holidayDay: '2025-12-25',
        note: null,
        ...over,
      },
      h.storeOwnerId,
    );
  const bonus = (over: object = {}) =>
    h.pay(
      'giveBonus',
      { userId: h.technicianId, amount: 250_000, account: null, reason: 'Rajin', ...over },
      h.storeOwnerId,
    ) as Promise<{ extraId: string }>;
  const month = (over: object = {}) =>
    h.pay(
      'payMonth',
      {
        userId: h.technicianId,
        month: monthOf(h.now()),
        salary: 3_000_000,
        deduction: 0,
        account: 'cash',
        note: null,
        at: h.now(),
        ...over,
      },
      h.storeOwnerId,
    );
  const read = async (userId = h.technicianId) =>
    (await h.payQuery('payPerson', { userId, at: h.now() }, h.storeOwnerId))
      .rows[0] as PayStatement;
  const last = async (type: string) => (await h.ownOps()).filter((op) => op.type === type).at(-1)!;
  let fresh = 0;
  /** What the server says to the last op of `type` pushed again with other words, or null. */
  async function again(type: string, payload: object, envelope: object = {}) {
    const op = await last(type);
    const id = `0191e000-0000-7000-8000-0000000d${String((fresh += 1)).padStart(4, '0')}`;
    const other = {
      ...op,
      id,
      entityId: id,
      ...envelope,
      payload: { ...(op.payload as object), ...payload },
    } as unknown as SignedOperation;
    return h.checkRule(other).then(
      () => null,
      (error: unknown) => refusalKeyOf(error) ?? String(error),
    );
  }

  test('a waiting bonus is paid out once, by the payout that names it', async () => {
    await start(9801);
    const { extraId } = await bonus();
    expect((await read()).extras).toEqual({ ids: [extraId], bonus: 250_000, handed: 0 });
    expect(await month()).toMatchObject({ bonus: 250_000, paid: 3_250_000 });
    expect((await read()).given[0]).toMatchObject({ settledIn: '2025-12' });
    // The next month's pay cannot take it again, and one never given is not paid.
    const next = { month: '2025-11' };
    expect(await again('pay.salary_paid', next)).toBe('pay.refusal.bonusNotOpen');
    expect(await again('pay.salary_paid', { ...next, extraIds: [] })).toBe(
      'pay.refusal.paidNotTotal',
    );
    expect(
      await again('pay.salary_paid', { ...next, extraIds: [], bonus: 0, paid: 3_000_000 }),
    ).toBeNull();
  });

  test('a payout never pays out one bonus twice over, someone else’s, or another store’s', async () => {
    await start(9802);
    const mine = await bonus();
    const theirs = await bonus({ userId: h.technician2Id, amount: 250_000 });
    await month();
    const { payouts } = await read();
    const op = await last('pay.salary_paid');
    await h.pay(
      'voidPayout',
      { payoutId: payouts[0]!.id, repaymentId: null, paid: 3_250_000, reason: 'x' },
      h.storeOwnerId,
    );
    expect(await again(op.type, {})).toBeNull();
    const twice = { extraIds: [mine.extraId, mine.extraId], bonus: 500_000, paid: 3_500_000 };
    expect(await again(op.type, twice)).toBe('pay.refusal.extraNotFound');
    expect(await again(op.type, { extraIds: [theirs.extraId] })).toBe('pay.refusal.extraNotFound');
    // A bonus is not in the total it is said to be.
    expect(await again(op.type, { bonus: 900_000, paid: 3_900_000 })).toBe(
      'pay.refusal.paidNotTotal',
    );
    const tenantId = '0191e000-0000-7000-8000-00000000aaaa';
    const voided = await h.pay(
      'voidExtra',
      { extraId: mine.extraId, handed: false, reason: 'Salah orang' },
      h.storeOwnerId,
    );
    expect(voided).toBeNull();
    const cancel = { entityId: theirs.extraId };
    expect(await again('pay.extra_voided', {}, cancel)).toBeNull();
    expect(await again('pay.extra_voided', {}, { ...cancel, tenantId })).toBe(
      'pay.refusal.extraNotFound',
    );
    expect(await again('pay.extra_voided', {}, { ...cancel, storeId: tenantId })).toBe(
      'pay.refusal.extraNotFound',
    );
  });

  test('a THR moves exactly its money, once for each holiday', async () => {
    await start(9803);
    const { extraId } = (await thr()) as { extraId: string };
    expect((await read()).thrDue).toMatchObject({ day: '2026-12-25', remind: false });
    expect(await again('pay.extra_recorded', { holidayDay: '2025-12-24' })).toBe(
      'pay.refusal.thrPaid',
    );
    const other = { userId: h.technician2Id };
    expect(await again('pay.extra_recorded', { ...other, amount: 2_900_000 })).toBe(
      'pay.refusal.thrChangedNote',
    );
    expect(await again('pay.extra_recorded', { ...other, holidayDay: '2026-12-25' })).toBe(
      'pay.refusal.thrDayOutOfRange',
    );
    expect(await again('pay.extra_recorded', { userId: h.storeOwnerId })).toBe('pay.refusal.self');
    // Its money leaves once, and a bonus waiting for the month's pay has none of its own.
    expect(await again('money.salary_paid', {}, { entityId: extraId })).toBe(
      'money.refusal.alreadyRecorded',
    );
    const waiting = await bonus();
    expect(
      await again('money.salary_paid', { amount: 250_000 }, { entityId: waiting.extraId }),
    ).toBe('money.refusal.payoutNotFound');
    const entry = await last('money.salary_paid');
    expect(entry.payload).toMatchObject({ amount: 3_000_000, account: 'cash' });
  });

  test('PPh 21 on a THR paid before the month’s pay is held back from that pay', async () => {
    await start(9804, 10_000_000);
    await h.pay('setTaxTerms', { userId: h.technicianId, ptkp: 'K/0' }, h.storeOwnerId);
    await h.pay('setTax', { on: true }, h.ownerId);
    await thr({ amount: 10_000_000 });
    // November is not the THR's month: TER 2% on ten million alone.
    expect(await month({ month: '2025-11', salary: 10_000_000 })).toMatchObject({
      taxGross: 10_000_000,
      pph21: 200_000,
    });
    h.advance(31 * DAY);
    expect(storeDayOf(h.now())).toBe('2026-01-05');
    // December settles 2025 on both: thirty million in two months, under a year's PTKP.
    expect(await month({ month: '2025-12', salary: 10_000_000 })).toMatchObject({
      taxGross: 20_000_000,
      taxMethod: 'year',
      pph21: -200_000,
    });
    const op = await last('pay.salary_paid');
    const { payouts } = await read();
    await h.pay(
      'voidPayout',
      { payoutId: payouts[0]!.id, repaymentId: null, paid: 10_200_000, reason: 'x' },
      h.storeOwnerId,
    );
    expect(await again(op.type, { taxGross: 10_000_000 })).toBe('pay.refusal.taxNotAsSet');
    expect(await again(op.type, {})).toBeNull();
  });

  test('a THR or bonus after December’s pay settles the year again, and is taxed as it is handed over', async () => {
    const salary = 60_000_000;
    await start(9805, salary);
    await h.money('moveCash', { kind: 'float', amount: 90_000_000, reason: 'Modal' }, h.cashierId);
    await h.pay('setTaxTerms', { userId: h.technicianId, ptkp: 'K/0' }, h.storeOwnerId);
    expect((await read()).taxNow).toBeNull();
    await h.pay('setTax', { on: true }, h.ownerId);
    // December is still to be paid: that pay counts what is given now.
    expect((await read()).taxNow).toBeNull();
    await expect(thr({ amount: salary, pph21: 0 })).rejects.toSatisfy(
      (error) => refusalKeyOf(error) === 'pay.refusal.taxNotAsSet',
    );
    // (60 − 0,5 biaya jabatan − 58,5 PTKP) juta × 5%.
    expect(await month({ salary })).toMatchObject({ taxMethod: 'year', pph21: 50_000 });

    // 120 juta in the one month paid: 60 × 5% + 1 × 15% = 3,15 juta, less what was held back.
    const { taxNow } = await read();
    expect(handedOverTax(taxNow, salary)).toBe(3_100_000);
    // Left to a next pay, or held back short, it is refused.
    for (const pph21 of [null, 3_000_000]) {
      await expect(thr({ amount: salary, pph21 })).rejects.toSatisfy(
        (error) => refusalKeyOf(error) === 'pay.refusal.taxNotAsSet',
      );
    }
    const { extraId } = (await thr({ amount: salary, pph21: 3_100_000 })) as { extraId: string };
    // What leaves the drawer is what they get.
    expect((await last('money.salary_paid')).payload).toMatchObject({ amount: 56_900_000 });
    const after = await read();
    expect(after.given[0]).toMatchObject({ amount: salary, pph21: 3_100_000 });
    expect(after.taxYear).toMatchObject({
      gross: 120_000_000,
      tax: 3_150_000,
      withheld: 3_150_000,
    });
    // One more on top of both.
    expect(handedOverTax(after.taxNow, 1_000_000)).toBe(150_000);
    // An older device says nothing of tax, and its money was handed over whole.
    expect(
      await again(
        'pay.extra_recorded',
        { kind: 'bonus', holiday: null, holidayDay: null, note: 'x', pph21: undefined },
        { schemaVersion: 1 },
      ),
    ).toBeNull();

    await h.pay('voidExtra', { extraId, handed: true, reason: 'Salah' }, h.storeOwnerId);
    expect((await read()).taxYear).toMatchObject({ gross: salary, withheld: 50_000 });
    await bonus({ amount: 1_000_000, account: 'cash', pph21: 50_000 });

    // January's pay has nothing of 2025 left to count.
    h.advance(31 * DAY);
    expect((await read()).extras).toEqual({ ids: [], bonus: 0, handed: 0 });
    expect((await read()).taxNow).toBeNull();
  });

  test('someone who left with no pay to come has theirs taxed as it is handed over', async () => {
    await start(9806);
    await h.pay('setTax', { on: true }, h.ownerId);
    const at = Date.UTC(2026, 1, 20);
    h.advance(at - h.now());
    const of = async (lastDay: string, elsewhere: boolean) =>
      (
        (
          await h.payQuery(
            'payPerson',
            {
              userId: h.technicianId,
              at: h.now(),
              away: [{ from: Date.parse(`${lastDay}T12:00:00Z`), to: null }],
              departed: { lastDay, elsewhere, later: elsewhere },
            },
            h.storeOwnerId,
          )
        ).rows[0] as PayStatement
      ).taxNow;
    // January and February are still to be paid.
    expect(await of('2026-02-10', false)).toBeNull();
    for (const each of ['2025-12', '2026-01']) await month({ month: each });
    expect(await of('2026-01-31', false)).toMatchObject({ on: true, method: 'year' });
    // Their new store pays them on, so their year is not over: the month's rate.
    expect(await of('2026-01-31', true)).toMatchObject({ on: true, method: 'ter' });
    // Once that store paid their December, the year is settled again with it.
    await replacePaidElsewhere(h.db, 'main', {
      [h.technicianId]: {
        salary: 0,
        ptkp: [],
        bpjs: [],
        thr: [],
        openings: [],
        thrDays: [],
        paid: [
          { month: '2026-12', pay: true, wage: 0, gross: 10_000_000, pension: 0, held: -850_000 },
        ],
      },
    });
    expect(await of('2026-01-31', true)).toMatchObject({
      on: true,
      method: 'year',
      sofar: { withheld: -850_000 },
    });
  });
});

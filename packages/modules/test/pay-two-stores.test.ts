// Someone paid at two stores of the business: PPh 21, BPJS and THR count once per person
// (product-scope.md, "Staff pay"). What the other store set and paid reaches the device with its pull;
// the form works with it and the rule holds the pay to it.
import { afterEach, beforeEach, describe, expect, test } from 'vitest';

import { replacePaidElsewhere } from '@bolusi/core';
import type { PaidElsewhere } from '@bolusi/schemas';

import { BPJS_DEFAULT_RATES, bpjsFigures, type BpjsTerms } from '../src/pay/bpjs.js';
import { payoutFigures } from '../src/pay/commands.js';
import { departedBy, monthOf } from '../src/pay/index.js';
import { handedOverTax, monthTax, terRate, type TaxContext } from '../src/pay/pph21.js';
import { NO_BPJS } from '../src/pay/bpjs.js';
import type { PayStatement } from '../src/pay/queries.js';
import { NO_EXTRAS } from '../src/pay/thr.js';
import { openRepairHarness, type RepairHarness } from './support/repair-harness.js';

const NOTHING: PaidElsewhere = {
  salary: 0,
  ptkp: [],
  bpjs: [],
  thr: [],
  paid: [],
  openings: [],
  thrDays: [],
};

describe('BPJS of a month two stores pay', () => {
  const setting = { on: true, rates: BPJS_DEFAULT_RATES } as const;
  const terms = (wage: number | null = null): BpjsTerms => ({
    programmes: ['kesehatan', 'jht', 'jp', 'jkk', 'jkm'],
    wage,
  });
  test('adds up to one month on both salaries, up to each cap, whoever pays first', () => {
    for (const [a, b] of [
      [2_000_000, 3_000_000],
      [9_000_000, 8_000_000],
      [15_000_000, 1_000_000],
    ] as const) {
      const whole = bpjsFigures(setting, terms(), a + b);
      const first = bpjsFigures(setting, terms(), a);
      const second = bpjsFigures(setting, terms(), b, a);
      expect(first.worker + second.worker).toBe(whole.worker);
      expect(first.store + second.store).toBe(whole.store);
    }
  });
  test('on a reported wage is paid once, by the first store to pay', () => {
    expect(bpjsFigures(setting, terms(4_000_000), 2_000_000, 4_000_000)).toEqual(NO_BPJS);
  });
});

describe('PPh 21 of a month two stores pay', () => {
  const context = (gross: number, held: number): TaxContext => ({
    on: true,
    ptkp: 'TK/0',
    method: 'ter',
    sofar: { months: 0, gross: 0, pension: 0, withheld: 0 },
    before: { gross, held },
  });
  test('is one rate on all of it, less what the other store held', () => {
    const due = monthTax(context(5_000_000, 0), 6_000_000, NO_BPJS, 0);
    expect(due).toMatchObject({ gross: 6_000_000, rate: terRate('TK/0', 11_000_000) });
    expect(due.due).toBe((11_000_000 * terRate('TK/0', 11_000_000)) / 10_000);
    // Never paid back in the middle of a year: December settles it.
    expect(monthTax(context(5_000_000, 900_000), 6_000_000, NO_BPJS, 0).due).toBe(0);
  });
  test('counts a bonus handed over after the last pay here at the month’s rate', () => {
    expect(handedOverTax(context(9_000_000, 157_500), 1_000_000)).toBe(
      (10_000_000 * terRate('TK/0', 10_000_000)) / 10_000 - 157_500,
    );
  });
});

test('someone who moved on and has since left there too is owed their THR by that store', () => {
  const left = Date.UTC(2026, 11, 1);
  const away = [{ from: left, to: null }];
  const gone = (to: number | null, from = left) =>
    departedBy({ away, excused: [{ from, to }] }, Date.UTC(2026, 11, 15));
  expect(gone(null)).toMatchObject({ elsewhere: true, later: true });
  expect(gone(Date.UTC(2026, 11, 10))).toMatchObject({ elsewhere: false, later: true });
  // Both stores left on the same day: either may pay it.
  expect(gone(left, 0)).toMatchObject({ elsewhere: false, later: false });
});

describe('Gaji of someone another store pays too', () => {
  let h: RepairHarness;
  beforeEach(async () => {
    h = await openRepairHarness(9901);
    h.advance(Date.UTC(2026, 10, 25) - h.now());
    await h.money('moveCash', { kind: 'float', amount: 90_000_000, reason: 'Modal' }, h.cashierId);
    await h.pay(
      'setTerms',
      { userId: h.technicianId, salary: 6_000_000, commissionPercent: null },
      h.storeOwnerId,
    );
  });
  afterEach(() => h.close());

  const elsewhere = (one: Partial<PaidElsewhere>) =>
    replacePaidElsewhere(h.db, 'main', { [h.technicianId]: { ...NOTHING, ...one } });
  const read = async (month = monthOf(h.now())) =>
    (await h.payQuery('payPerson', { userId: h.technicianId, at: h.now(), month }, h.storeOwnerId))
      .rows[0] as PayStatement;
  const there = { month: '2026-11', pay: true, wage: 0, gross: 0, pension: 0, held: 0 };

  /** Pays `month` from what the form reads, as it does; the rule judges it on this device. */
  async function pay(month: string) {
    const statement = await read(month);
    const pay = statement.pays[0]!;
    await h.pay(
      'payMonth',
      {
        userId: h.technicianId,
        month,
        salary: pay.salary,
        deduction: 0,
        account: 'cash',
        note: null,
        at: h.now(),
      },
      h.storeOwnerId,
    );
    const paid = (await read(month)).payouts.find((row) => row.month === month)!;
    const {
      bpjs,
      bpjsStore,
      pph21,
      paid: total,
    } = payoutFigures({
      salary: pay.salary,
      owed: 0,
      deduction: 0,
      kasbon: 0,
      bpjs: pay.bpjs,
      tax: statement.tax,
      extras: NO_EXTRAS,
    });
    expect(paid).toMatchObject({ bpjs, bpjsStore, pph21, paid: total });
    return paid;
  }

  test('one PTKP, BPJS and holiday, last set at whichever store', async () => {
    const at = h.now();
    await h.pay('setTaxTerms', { userId: h.technicianId, ptkp: 'TK/0' }, h.storeOwnerId);
    await elsewhere({
      ptkp: [{ ptkp: 'K/2', setAt: at - 1 }],
      bpjs: [{ programmes: ['jht'], wage: null, setAt: at }],
      thr: [{ holiday: 'nyepi', startDay: '2021-02-01', setAt: at }],
    });
    expect(await read()).toMatchObject({
      ptkp: 'TK/0',
      bpjsTerms: { programmes: ['jht'], wage: null },
      thrTerms: { holiday: 'nyepi', startDay: '2021-02-01' },
    });
    await elsewhere({ ptkp: [{ ptkp: 'K/2', setAt: h.now() + 1 }] });
    h.advance(10);
    expect((await read()).ptkp).toBe('K/2');
  });

  test('a month’s PPh 21 and BPJS are what is left after the other store’s', async () => {
    await h.pay('setTax', { on: true }, h.ownerId);
    await h.pay('setBpjs', { on: true, rates: BPJS_DEFAULT_RATES }, h.ownerId);
    await h.pay(
      'setBpjsTerms',
      { userId: h.technicianId, programmes: ['kesehatan', 'jht'], wage: null },
      h.storeOwnerId,
    );
    await elsewhere({
      paid: [{ ...there, wage: 8_000_000, gross: 8_320_000, pension: 160_000, held: 124_800 }],
    });
    expect(await read()).toMatchObject({ bpjsElsewhere: true });
    const paid = await pay('2026-11');
    // Kesehatan stops at Rp 12 juta together: 1% of the 4 juta left, and 2% JHT of 6 juta.
    expect(paid.bpjs).toBe(40_000 + 120_000);
    const gross = 8_320_000 + 6_000_000 + 160_000;
    expect(paid.pph21).toBe(Math.floor((gross * terRate('TK/0', gross)) / 10_000) - 124_800);
  });

  test('pay is recorded with the PPh 21 the form showed', async () => {
    await h.pay('setTax', { on: true }, h.ownerId);
    await elsewhere({ paid: [{ ...there, month: '2026-10', gross: 9_000_000, held: 157_500 }] });
    const { payoutId, ...recorded } = (await h.pay(
      'payMonth',
      {
        userId: h.technicianId,
        month: '2026-11',
        salary: 6_000_000,
        deduction: 0,
        account: 'cash',
        note: null,
        at: h.now(),
        // Moved to another store: gone from here, with their year not over.
        leaving: true,
        taxMethod: 'ter',
      },
      h.storeOwnerId,
    )) as { payoutId: string; taxMethod: string; pph21: number };
    expect(payoutId).toBeDefined();
    expect(recorded).toMatchObject({
      taxMethod: 'ter',
      pph21: Math.floor((6_000_000 * terRate('TK/0', 6_000_000)) / 10_000),
    });
  });

  test('December settles the year of every store, a month two stores paid counted once', async () => {
    await h.pay('setTax', { on: true }, h.ownerId);
    await elsewhere({
      paid: ['2026-10', '2026-11', '2026-12'].map((month) => ({
        ...there,
        month,
        gross: 9_000_000,
        held: 157_500,
      })),
    });
    await pay('2026-11');
    h.advance(Date.UTC(2026, 11, 28) - h.now());
    const paid = await pay('2026-12');
    const { taxYear } = await read('2026-12');
    expect(taxYear).toMatchObject({ months: 3, gross: 3 * 9_000_000 + 2 * 6_000_000 });
    expect(taxYear!.withheld).toBe(taxYear!.tax);
    expect(paid.pph21).toBeLessThan(0);
  });

  test('a THR is on both salaries, and none is due once the other store paid it', async () => {
    await h.pay(
      'setThrTerms',
      { userId: h.technicianId, holiday: 'natal', startDay: '2020-01-06' },
      h.storeOwnerId,
    );
    await elsewhere({ salary: 2_000_000 });
    expect((await read()).thrDue).toMatchObject({
      day: '2026-12-25',
      amount: 8_000_000,
      allStores: true,
    });
    await elsewhere({ salary: 2_000_000, thrDays: ['2026-12-25'] });
    expect((await read()).thrDue).toMatchObject({ day: '2027-12-25' });
    const thr = (over: object) =>
      h.pay(
        'payThr',
        {
          userId: h.technicianId,
          amount: 8_000_000,
          account: 'cash',
          holiday: 'natal',
          holidayDay: '2026-12-25',
          note: null,
          ...over,
        },
        h.storeOwnerId,
      );
    await expect(thr({})).rejects.toMatchObject({ refusal: 'pay.refusal.thrPaid' });
  });
});

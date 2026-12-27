// Putting pay right after the fact (docs/product-scope.md "Staff pay"): a commission correction
// cancelled, a kasbon's monthly cut changed for good, and the year's pay from before PPh 21 was on.
import { afterEach, describe, expect, test } from 'vitest';

import { refusalKeyOf } from '@bolusi/core';

import { STAFF_DUES_CATEGORY } from '../src/money/categories.js';
import type { MoneyCategoryLists } from '../src/money/queries.js';
import { BPJS_DEFAULT_RATES } from '../src/pay/bpjs.js';
import { kasbonPlan, withCut } from '../src/pay/advances.js';
import { commissionOn } from '../src/pay/commission.js';
import { openingAsk, openingMonths } from '../src/pay/pph21.js';
import type { KasbonStatement, PayStatement } from '../src/pay/queries.js';
import { openRepairHarness, type RepairHarness } from './support/repair-harness.js';

const open: RepairHarness[] = [];
afterEach(async () => {
  for (const h of open.splice(0)) await h.close();
});

async function harness(seed: number): Promise<RepairHarness> {
  const h = await openRepairHarness(seed);
  open.push(h);
  await h.money('moveCash', { kind: 'float', amount: 50_000_000, reason: 'Modal' }, h.ownerId);
  return h;
}

const refusalOf = (call: Promise<unknown>): Promise<string | null> =>
  call.then(
    () => null,
    (error: unknown) => refusalKeyOf(error) ?? String(error),
  );

const statementOf = async (h: RepairHarness, userId = h.technicianId): Promise<PayStatement> =>
  (await h.payQuery('payPerson', { userId, at: h.now() }, h.ownerId)).rows[0] as PayStatement;

test('turning BPJS or PPh 21 on adds the store cost they are paid over under, once', async () => {
  const h = await harness(9600);
  const costs = async () =>
    (
      (await h.moneyQuery('moneyCategories', {}, h.ownerId)).rows as MoneyCategoryLists[]
    )[0]!.expense.map(({ id }) => id);
  expect(await costs()).not.toContain(STAFF_DUES_CATEGORY);
  await h.pay('setBpjs', { on: false, rates: BPJS_DEFAULT_RATES }, h.ownerId);
  expect(await costs()).not.toContain(STAFF_DUES_CATEGORY);
  await h.pay('setTax', { on: true }, h.ownerId);
  await h.pay('setBpjs', { on: true, rates: BPJS_DEFAULT_RATES }, h.ownerId);
  expect((await costs()).filter((id) => id === STAFF_DUES_CATEGORY)).toHaveLength(1);
});

test('PPh 21 on before its cost was on any list, or beside a list saved without it, still has it', async () => {
  const h = await harness(9598);
  await h.pay('setTax', { on: true }, h.ownerId);
  await h.db.deleteFrom('moneyCategories').execute();
  const costs = async () =>
    (
      (await h.moneyQuery('moneyCategories', {}, h.ownerId)).rows as MoneyCategoryLists[]
    )[0]!.expense.map(({ id }) => id);
  expect(await costs()).toContain(STAFF_DUES_CATEGORY);
  await h.pay('setTax', { on: false }, h.ownerId);
  expect(await costs()).not.toContain(STAFF_DUES_CATEGORY);
});

test('a commission rate with a decimal counts to the rupiah, and with two is refused', async () => {
  const h = await harness(9599);
  await h.pay('setStoreCommission', { commissionPercent: 10 }, h.ownerId);
  await h.pay(
    'setTerms',
    { userId: h.technicianId, salary: 1_000_000, commissionPercent: '7.1' },
    h.ownerId,
  );
  const now = await statementOf(h);
  expect(now).toMatchObject({ percent: 7.1, storePercent: 10 });
  // 7,1 % of 1.000 is 71: read as a fraction it would come to 70,99.
  expect(commissionOn(1_000, 7.1)).toBe(71);
  expect(commissionOn(333_333, 7.5)).toBe(24_999);
  for (const commissionPercent of ['7.25', '7.0', '100.5', '0.0', 7.5]) {
    await expect(
      h.pay('setStoreCommission', { commissionPercent }, h.ownerId),
      String(commissionPercent),
    ).rejects.toThrow();
  }
});

describe('a commission correction cancelled', () => {
  const correct = (h: RepairHarness, amount: number) =>
    h.pay('adjustCommission', { userId: h.technicianId, amount, reason: 'Salah' }, h.ownerId);
  const cancel = (h: RepairHarness, id: string, by = h.ownerId) =>
    h.pay('voidAdjustment', { id, reason: 'Salah orang' }, by);

  test('it stops counting and stays on record', async () => {
    const h = await harness(9601);
    await correct(h, 80_000);
    await correct(h, -30_000);
    const [last] = (await statementOf(h)).adjustments;
    await cancel(h, last!.id);
    const now = await statementOf(h);
    expect(now.commission).toMatchObject({ owed: 80_000, adjusted: 80_000, before: 0 });
    expect(now.adjustments[0]).toMatchObject({ id: last!.id, voidReason: 'Salah orang' });
    expect(await refusalOf(cancel(h, last!.id))).toBe('pay.refusal.alreadyVoided');
  });

  test('not by a Manajer, and not once a payout counted it', async () => {
    const h = await harness(9602);
    await h.pay(
      'setTerms',
      { userId: h.technicianId, salary: 1_000_000, commissionPercent: null },
      h.ownerId,
    );
    await correct(h, 80_000);
    const { adjustments, month } = await statementOf(h);
    const id = adjustments[0]!.id;
    expect(await refusalOf(cancel(h, id, h.managerId))).toContain('lacks pay.manage');
    h.advance(1_000);
    const { payoutId } = (await h.pay(
      'payMonth',
      {
        userId: h.technicianId,
        month,
        salary: 1_000_000,
        deduction: 0,
        account: 'cash',
        note: null,
        at: h.now(),
      },
      h.ownerId,
    )) as { payoutId: string };
    expect(await refusalOf(cancel(h, id))).toBe('pay.refusal.adjustmentPaid');
    // Once that payout is taken back it can be cancelled again.
    await h.pay(
      'voidPayout',
      { payoutId, repaymentId: null, paid: 1_080_000, reason: 'Salah' },
      h.ownerId,
    );
    await cancel(h, id);
    expect((await statementOf(h)).commission.owed).toBe(0);
  });
});

describe('the monthly cut of a kasbon', () => {
  const kasbon = async (h: RepairHarness): Promise<KasbonStatement> =>
    (await h.payQuery('kasbon', { userId: h.technicianId }, h.ownerId)).rows[0] as KasbonStatement;
  const give = (h: RepairHarness, amount: number, installment: number) =>
    h.pay(
      'giveAdvance',
      { userId: h.technicianId, amount, installment, account: 'cash', reason: 'Perlu' },
      h.ownerId,
    );
  const repay = (h: RepairHarness, amount: number) =>
    h.pay(
      'repayAdvance',
      { userId: h.technicianId, amount, account: 'cash', note: null },
      h.ownerId,
    );
  const cut = (h: RepairHarness, installment: number, by = h.ownerId) =>
    h.pay('setKasbonCut', { userId: h.technicianId, installment }, by);

  test('is the new sum every month until it is paid off; a later kasbon adds its own', async () => {
    const h = await harness(9603);
    await give(h, 500_000, 250_000);
    await give(h, 400_000, 100_000);
    await cut(h, 150_000);
    const months: number[] = [];
    for (let now = await kasbon(h); now.balance > 0; now = await kasbon(h)) {
      months.push(now.installment);
      await repay(h, now.installment);
    }
    expect(months).toEqual([150_000, 150_000, 150_000, 150_000, 150_000, 150_000]);
    h.advance(1_000);
    await give(h, 300_000, 50_000);
    expect(await kasbon(h)).toMatchObject({ balance: 300_000, installment: 50_000 });
  });

  test('is an owner’s to change, for someone who owes', async () => {
    const h = await harness(9604);
    expect(await refusalOf(cut(h, 100_000))).toBe('pay.refusal.noKasbon');
    await give(h, 500_000, 250_000);
    expect(await refusalOf(cut(h, 100_000, h.managerId))).toContain('lacks pay.manage');
    await cut(h, 100_000);
    await cut(h, 200_000);
    expect((await kasbon(h)).installment).toBe(200_000);
  });

  test('any change is taken off in as many months as the plan says', () => {
    for (const amounts of [[500_000], [500_000, 400_000], [30_000, 700_000, 50_000]]) {
      const total = amounts.reduce((sum, amount) => sum + amount, 0);
      const advances = amounts.map((amount, createdAt) => ({ amount, installment: 1, createdAt }));
      for (const installment of [10_000, 75_000, 150_000, 333_000, total]) {
        const changed = withCut(advances, { installment, at: 99 });
        let repaid = 0;
        let months = 0;
        while (repaid < total) {
          const step = kasbonPlan(changed, repaid).installment;
          expect(step).toBe(Math.min(installment, total - repaid));
          repaid += step;
          months += 1;
        }
        expect(kasbonPlan(changed, 0).months).toBe(months);
      }
    }
  });
});

describe('pay from before PPh 21 was on', () => {
  test('its shares add up, a month each', () => {
    const rows = openingMonths('2026', { months: 7, gross: 10_000_000, pension: 100, held: 3 });
    expect(rows.map((row) => row.month).at(-1)).toBe('2026-07');
    expect(rows.reduce((sum, row) => sum + row.gross, 0)).toBe(10_000_000);
    expect(rows.reduce((sum, row) => sum + row.pension, 0)).toBe(100);
    expect(rows.reduce((sum, row) => sum + row.held, 0)).toBe(3);
  });

  test('is asked for only while months were worked before the first one taxed', () => {
    const ask = (over: Partial<Parameters<typeof openingAsk>[0]> = {}) =>
      openingAsk({
        month: '2026-07',
        startDay: null,
        unpaid: null,
        paid: [],
        set: null,
        ...over,
      });
    expect(ask()).toMatchObject({ year: '2026', months: 6, gross: 0 });
    expect(ask({ startDay: '2026-03-20' })).toMatchObject({ months: 4 });
    expect(ask({ startDay: '2026-07-01' })).toBeNull();
    expect(ask({ month: '2026-01' })).toBeNull();
    // June is still to be paid, and with PPh 21: it is the first month counted.
    expect(ask({ unpaid: '2026-06' })).toMatchObject({ months: 5 });
    expect(ask({ unpaid: '2025-12' })).toMatchObject({ months: 6 });
    const may = [{ month: '2026-05', taxed: false, gross: 2_000_000 }];
    expect(ask({ unpaid: '2026-06', paid: may })).toMatchObject({ months: 5, gross: 2_000_000 });
    const paid = [
      { month: '2026-05', taxed: false, gross: 2_000_000 },
      { month: '2026-06', taxed: false, gross: 2_100_000 },
      { month: '2025-12', taxed: true, gross: 9 },
    ];
    expect(ask({ paid })).toMatchObject({ months: 6, gross: 4_100_000 });
    // June was already paid without it, so the next month is the first.
    expect(ask({ month: '2026-06', paid })).toMatchObject({ months: 6, gross: 4_100_000 });
    expect(ask({ paid: [...paid, { month: '2026-01', taxed: true, gross: 1 }] })).toBeNull();
    expect(ask({ paid: [...paid, { month: '2026-12', taxed: true, gross: 1 }] })).toBeNull();
  });

  test('December settles the year with it, until then', async () => {
    const h = await harness(9605);
    h.advance(Date.UTC(2025, 11, 5) - h.now());
    const userId = h.technicianId;
    await h.pay('setTerms', { userId, salary: 10_000_000, commissionPercent: null }, h.ownerId);
    await h.pay('setTaxTerms', { userId, ptkp: 'TK/0' }, h.ownerId);
    await h.pay('setTax', { on: true }, h.ownerId);
    const pay = (month: string) =>
      h.pay(
        'payMonth',
        {
          userId,
          month,
          salary: 10_000_000,
          deduction: 0,
          account: 'cash',
          note: null,
          at: h.now(),
        },
        h.ownerId,
      );
    await pay('2025-11');
    expect((await statementOf(h)).taxOpening).toMatchObject({ year: '2025', months: 10 });
    const opening = (over: Record<string, unknown> = {}, by = h.ownerId) =>
      h.pay(
        'setTaxOpening',
        { userId, year: '2025', months: 10, gross: 100_000_000, pension: 0, held: 0, ...over },
        by,
      );
    expect(await refusalOf(opening({}, h.managerId))).toContain('lacks pay.manage');
    expect(await refusalOf(opening({ year: '2023' }))).toBe('pay.refusal.taxOpeningYear');
    await opening({ gross: 1_000_000 });
    await opening();
    // Twelve months at Rp 10.000.000: less jabatan Rp 6 juta and PTKP Rp 54 juta, 5% of Rp 60 juta.
    expect((await statementOf(h)).taxYear).toMatchObject({ months: 11, gross: 110_000_000 });
    await pay('2025-12');
    const { taxYear, taxOpening } = await statementOf(h);
    expect(taxYear).toMatchObject({
      months: 12,
      gross: 120_000_000,
      taxable: 60_000_000,
      tax: 3_000_000,
      withheld: 3_000_000,
    });
    expect(taxOpening).toBeNull();
    expect(await refusalOf(opening({ months: 0, gross: 0 }))).toBe('pay.refusal.taxOpeningYear');
  });
});

// What a month already behind is paid at (product-scope.md "Staff pay"): its own salary though a
// raise was saved since, its year's PTKP, and for someone who left only what still falls to them.
import { afterEach, beforeAll, describe, expect, test } from 'vitest';

import { formatMoney, initI18n } from '@bolusi/i18n';

import { cutAboveSalary } from '../src/pay/approval-copy.js';
import { BPJS_DEFAULT_RATES } from '../src/pay/index.js';
import { registerPayCatalog, tpay } from '../src/pay/i18n.js';
import payEn from '../src/pay/i18n/en.json' with { type: 'json' };
import payId from '../src/pay/i18n/id.json' with { type: 'json' };
import type { PayMonthDue } from '../src/pay/payday.js';
import type { PayPeople, PayStatement } from '../src/pay/queries.js';
import { commissionBeforeText, kasbonLimitText, monthPayable } from '../src/pay/statement-view.js';
import { openRepairHarness, type RepairHarness } from './support/repair-harness.js';

const open: RepairHarness[] = [];
beforeAll(() => {
  initI18n({ locale: 'id' });
  registerPayCatalog({ id: payId, en: payEn });
});
afterEach(async () => {
  for (const h of open.splice(0)) await h.close();
});

type Away = { from: number; to: number | null }[];
/** Ten in the morning at the store. */
const day = (text: string): number => Date.parse(`${text}T10:00:00+09:00`);

async function shop(seed: number, start: string) {
  const h = await openRepairHarness(seed);
  open.push(h);
  const to = (text: string): void => h.advance(day(text) - h.now());
  to(start);
  await h.money('moveCash', { kind: 'float', amount: 90_000_000, reason: 'Modal' }, h.cashierId);
  const userId = h.technicianId;
  const owner = h.storeOwnerId;
  return {
    h,
    to,
    set: (salary: number) => h.pay('setTerms', { userId, salary, commissionPercent: null }, owner),
    adjust: (amount: number) =>
      h.pay('adjustCommission', { userId, amount, reason: 'Lembur' }, owner),
    ptkp: (ptkp: string) => h.pay('setTaxTerms', { userId, ptkp }, owner),
    due: async (away?: Away) =>
      (
        await h.payQuery(
          'payMonthDue',
          {
            userIds: away === undefined ? [userId] : [],
            former: away === undefined ? [] : [userId],
            at: h.now(),
            ...(away === undefined ? {} : { away: { [userId]: away } }),
          },
          owner,
        )
      ).rows[0] as unknown as PayMonthDue,
    read: async (month: string, away?: Away) =>
      (await h.payQuery('payPerson', { userId, at: h.now(), month, away }, owner))
        .rows[0] as unknown as PayStatement,
    row: async (month: string, away?: Away) =>
      (
        (
          await h.payQuery(
            'payPeople',
            {
              userIds: [userId],
              at: h.now(),
              months: { [userId]: month },
              ...(away === undefined ? {} : { away: { [userId]: away } }),
            },
            owner,
          )
        ).rows[0] as unknown as PayPeople
      ).people[0]!,
    pay: async (month: string, salary: number, over: Record<string, unknown> = {}) =>
      (await h.pay(
        'payMonth',
        { userId, month, salary, deduction: 0, account: 'cash', note: null, at: h.now(), ...over },
        owner,
      )) as Record<string, number | string>,
  };
}

describe('a raise saved before last month is paid', () => {
  test('last month keeps its own salary, and the new one can still be chosen', async () => {
    const s = await shop(9701, '2026-03-05');
    await s.set(3_000_000);
    s.to('2026-05-02');
    await s.set(4_000_000);

    expect((await s.read('2026-04')).pays.map((one) => one.salary)).toEqual([3_000_000, 4_000_000]);
    expect((await s.row('2026-04')).salary).toBe(3_000_000);
    // The month the raise was set in is paid at it, with nothing to choose.
    expect((await s.read('2026-05')).pays.map((one) => one.salary)).toEqual([4_000_000]);

    // Neither needs a note; less than both does, and more than both is refused.
    await expect(s.pay('2026-04', 2_900_000)).rejects.toThrow();
    await expect(s.pay('2026-04', 4_100_000)).rejects.toThrow();
    expect(await s.pay('2026-04', 3_000_000)).toMatchObject({ paid: 3_000_000 });
    expect(await s.pay('2026-03', 4_000_000)).toMatchObject({ paid: 4_000_000 });
  });

  test('a cut leaves last month whole too', async () => {
    const s = await shop(9702, '2026-03-05');
    await s.set(3_000_000);
    s.to('2026-05-02');
    await s.set(2_000_000);
    expect(await s.pay('2026-04', 3_000_000)).toMatchObject({ paid: 3_000_000 });
  });

  test('pay first set after the month ended pays it at that', async () => {
    const s = await shop(9703, '2026-05-02');
    await s.set(3_000_000);
    expect((await s.read('2026-04')).pays.map((one) => one.salary)).toEqual([3_000_000]);
  });

  test('BPJS is counted on the salary chosen', async () => {
    const s = await shop(9704, '2026-03-05');
    await s.set(6_000_000);
    await s.h.pay('setBpjs', { on: true, rates: BPJS_DEFAULT_RATES }, s.h.ownerId);
    await s.h.pay(
      'setBpjsTerms',
      { userId: s.h.technicianId, programmes: ['jht'], wage: null },
      s.h.storeOwnerId,
    );
    s.to('2026-05-02');
    await s.set(8_000_000);
    const [then, now] = (await s.read('2026-04')).pays;
    expect(now!.bpjs.worker / then!.bpjs.worker).toBeCloseTo(8 / 6);
    expect(await s.pay('2026-04', 6_000_000)).toMatchObject({ bpjs: then!.bpjs.worker });
    expect(await s.pay('2026-03', 8_000_000)).toMatchObject({ bpjs: now!.bpjs.worker });
  });
});

describe('someone who left, their last month paid', () => {
  test('commission that falls to them later is paid without a salary, then nothing is left', async () => {
    const s = await shop(9705, '2026-03-05');
    await s.set(3_000_000);
    s.to('2026-04-20');
    await s.pay('2026-04', 3_000_000, { leaving: true });
    const away: Away = [{ from: day('2026-04-20'), to: null }];
    s.to('2026-06-03');

    // Nothing waits: the month they left in stays the one shown, paid, and no salary is offered.
    expect(await s.due(away)).toMatchObject({ month: expect.any(String) });
    const settled = Object.values((await s.due(away)) as unknown as Record<string, unknown>);
    expect(JSON.stringify(settled)).toContain('2026-04');
    expect(monthPayable(await s.read('2026-04', away))).toBe(false);
    expect(monthPayable(await s.read('2026-05', away))).toBe(false);

    await s.adjust(150_000);
    expect(JSON.stringify(await s.due(away))).toContain('2026-05');
    const statement = await s.read('2026-05', away);
    expect(statement.pays).toEqual([
      { salary: 0, bpjs: expect.objectContaining({ worker: 0, store: 0 }) },
    ]);
    expect(monthPayable(statement)).toBe(true);
    expect((await s.row('2026-05', away)).salary).toBe(0);
  });

  test('someone whose salary was never set can still be settled', async () => {
    const s = await shop(9706, '2026-05-05');
    await s.adjust(50_000);
    expect((await s.read('2026-05')).pays).toEqual([]);
    const away: Away = [{ from: day('2026-05-04'), to: null }];
    expect((await s.read('2026-05', away)).pays.map((one) => one.salary)).toEqual([0]);
  });
});

test('someone paid commission only still has the store’s BPJS share to record', async () => {
  const s = await shop(9709, '2026-04-05');
  await s.set(0);
  await s.h.pay('setBpjs', { on: true, rates: BPJS_DEFAULT_RATES }, s.h.ownerId);
  expect(monthPayable(await s.read('2026-04'))).toBe(false);
  await s.h.pay(
    'setBpjsTerms',
    { userId: s.h.technicianId, programmes: ['jkk'], wage: 3_000_000 },
    s.h.storeOwnerId,
  );
  expect(monthPayable(await s.read('2026-04'))).toBe(true);
});

test('PTKP changed in January leaves December as the year ended', async () => {
  const s = await shop(9707, '2025-12-05');
  await s.set(12_000_000);
  await s.ptkp('TK/0');
  await s.h.pay('setTax', { on: true }, s.h.ownerId);
  s.to('2026-01-03');
  const before = (await s.read('2025-12')).tax.ptkp;
  await s.ptkp('K/3');
  expect(before).toBe('TK/0');
  expect((await s.read('2025-12')).tax.ptkp).toBe('TK/0');
  expect((await s.read('2026-01')).tax.ptkp).toBe('K/3');
  await expect(s.pay('2025-12', 12_000_000)).resolves.toMatchObject({ taxMethod: 'year' });
});

test('commission an earlier pay could not take back says where it comes from', async () => {
  const s = await shop(9708, '2026-03-05');
  await s.set(100_000);
  await s.adjust(-250_000);
  s.to('2026-03-28');
  const first = await s.read('2026-03');
  expect(first.commission).toMatchObject({ owed: -250_000, before: 0 });
  expect(commissionBeforeText(first)).toBeNull();
  await s.pay('2026-03', 100_000);
  s.to('2026-04-28');
  const next = await s.read('2026-04');
  expect(next.commission).toMatchObject({ owed: -150_000, before: -150_000 });
  expect(commissionBeforeText(next)).toContain(formatMoney(150_000));
});

test('the kasbon limit counts what they owe, and a cut of the whole salary is said', () => {
  expect(kasbonLimitText(null, 0, 100)).toBeNull();
  expect(kasbonLimitText(1_000_000, 0, 1_200_000)).toMatchObject({ over: true });
  const both = kasbonLimitText(1_000_000, 700_000, 400_000)!;
  expect(both.over).toBe(true);
  expect(both.text).toContain(formatMoney(1_100_000));
  expect(kasbonLimitText(1_000_000, 700_000, 300_000)).toMatchObject({ over: false });

  expect(cutAboveSalary(1_000_000, 3_000_000)).toBeNull();
  expect(cutAboveSalary(3_000_000, 3_000_000)).toBe(
    tpay('pay.kasbon.cutAboveSalary', { salary: formatMoney(3_000_000) }),
  );
  expect(cutAboveSalary(3_000_000, null)).toBeNull();
});

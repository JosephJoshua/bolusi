// A store cost paid for several months (product-scope.md, "Biaya rutin"): it leaves the drawer or
// bank once, and is a cost of each month it covers, counted on the month's first day.
import { afterEach, describe, expect, test } from 'vitest';

import { storeDayOf, storeMonth } from '@bolusi/schemas';

import { costShares, startsInTime } from '../src/money/cost-months.js';
import { addMonths } from '../src/money/recurring-machine.js';
import { openRepairHarness, type RepairHarness } from './support/repair-harness.js';

let h: RepairHarness | null = null;
afterEach(async () => {
  await h?.close();
  h = null;
});

/** 2026-12-10 noon, store time (WIT, UTC+9). */
const DEC_10 = Date.UTC(2026, 11, 10, 3);

describe('the shares', () => {
  test('whole rupiah for each month, adding up to what was paid', () => {
    for (const [amount, count] of [
      [36_000_000, 12],
      [10_000_000, 3],
      [100, 60],
      [7, 24],
    ] as const) {
      const { now, later } = costShares(amount, { from: '2027-01', count }, DEC_10);
      expect(now).toBe(0);
      expect(later.reduce((sum, one) => sum + one.amount, 0)).toBe(amount);
      const each = later.map((one) => one.amount);
      expect(Math.max(...each) - Math.min(...each)).toBeLessThanOrEqual(1);
    }
  });

  test('a month begun before the payment counts with it; the rest on their first day', () => {
    const { now, later } = costShares(3_000_000, { from: '2026-11', count: 3 }, DEC_10);
    expect(now).toBe(2_000_000);
    expect(later).toEqual([{ at: Date.parse('2027-01-01T00:00:00+09:00'), amount: 1_000_000 }]);
  });

  test('the first month lies from two before the payment to a year after', () => {
    const from = ['2026-09', '2026-10', '2027-12', '2028-01'];
    expect(from.map((month) => startsInTime(month, DEC_10))).toEqual([false, true, true, false]);
  });
});

test('a cost for a year: paid once, a cost each month, and gone from every month when cancelled', async () => {
  const harness = await openRepairHarness(8611);
  h = harness;
  const owner = (command: string, input: object) =>
    harness.money(command as never, input as never, harness.ownerId) as Promise<never>;
  const saved = (await owner('saveAccount', { kind: 'transfer', name: 'BCA' })) as {
    accountId: string;
  };
  const bca = `account:${saved.accountId}`;
  const month = storeMonth(harness.now());
  const pay = (months: { from: string; count: number } | null, photo: number) =>
    owner('moveCash', {
      kind: 'expense',
      amount: 12_000_000,
      reason: 'Sewa ruko',
      drawer: bca,
      receipt: harness.photo(photo),
      months,
    }) as Promise<{ entryId: string }>;

  const { entryId } = await pay({ from: addMonths(month, 1), count: 12 }, 1);
  const byMonth = async () => {
    const rows = await harness.db.selectFrom('moneyLines').selectAll().execute();
    const sums = new Map<string, number>();
    for (const row of rows) {
      const key = `${row.account} ${storeDayOf(Number(row.at)).slice(0, 7)}`;
      sums.set(key, (sums.get(key) ?? 0) + Number(row.debit) - Number(row.credit));
    }
    return sums;
  };
  const paid = await byMonth();
  expect(paid.get(`${bca} ${month}`)).toBe(-12_000_000);
  expect(paid.get(`prepaid_costs ${month}`)).toBe(12_000_000);
  expect(paid.get(`expense ${month}`)).toBeUndefined();
  for (let index = 1; index <= 12; index += 1) {
    expect(paid.get(`expense ${addMonths(month, index)}`)).toBe(1_000_000);
    expect(paid.get(`prepaid_costs ${addMonths(month, index)}`)).toBe(-1_000_000);
  }
  const { rows } = await harness.moneyQuery(
    'moneyEntries',
    { from: 0, to: harness.now() + 1 },
    harness.ownerId,
  );
  expect(
    (rows as { id: string; months: unknown }[]).find((row) => row.id === entryId)?.months,
  ).toEqual({ from: addMonths(month, 1), count: 12 });

  await owner('voidCashMove', { entryId, reason: 'Salah' });
  expect([...(await byMonth()).values()].every((sum) => sum === 0)).toBe(true);

  await expect(pay({ from: addMonths(month, 13), count: 3 }, 2)).rejects.toMatchObject({
    refusal: 'money.refusal.costMonths',
  });
  // Money the owner takes pays for no months.
  await expect(
    owner('moveCash', {
      kind: 'withdrawal',
      amount: 1,
      reason: 'Pribadi',
      drawer: bca,
      months: { from: month, count: 3 },
    }),
  ).resolves.toBeTruthy();
});

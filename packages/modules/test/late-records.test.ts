// A record entered late (product-scope.md, "A date on late records"): it stands on the day the money
// moved, keeps when it was written down, and may name neither a drawer's day nor a closed month.
import { afterEach, expect, test } from 'vitest';

import { addStoreDays, storeDayOf } from '@bolusi/schemas';

import { LATE_DAYS_BACK } from '../src/money/late.js';
import { openRepairHarness, type RepairHarness } from './support/repair-harness.js';

let h: RepairHarness | null = null;
afterEach(async () => {
  await h?.close();
  h = null;
});

const DAY = 86_400_000;
const refusal = (key: string) => expect.objectContaining({ refusal: `money.refusal.${key}` });

async function world(seed: number) {
  const harness = await openRepairHarness(seed);
  h = harness;
  const bank = async (name: string): Promise<string> => {
    const saved = await harness.money('saveAccount', { kind: 'transfer', name }, harness.ownerId);
    return `account:${(saved as { accountId: string }).accountId}`;
  };
  const today = storeDayOf(harness.now());
  const owner = (command: string, input: object) =>
    harness.money(command as never, input as never, harness.ownerId) as Promise<never>;
  return {
    harness,
    today,
    ago: (days: number) => addStoreDays(today, -days),
    bca: await bank('BCA'),
    bri: await bank('BRI'),
    owner,
    ownerTakes: (over: object) =>
      owner('moveCash', { kind: 'withdrawal', amount: 100_000, reason: 'Pribadi', ...over }),
  };
}

test('through a bank account: the entry and its lines stand on the day named, and so does its cancel', async () => {
  const w = await world(8501);
  const on = w.ago(10);
  const { entryId } = (await w.ownerTakes({ drawer: w.bca, on })) as { entryId: string };
  const { rows } = await w.harness.moneyQuery(
    'moneyEntries',
    { from: w.harness.now() - 11 * DAY, to: w.harness.now() - 9 * DAY },
    w.harness.ownerId,
  );
  const [entry] = rows as { id: string; createdAt: number; recordedAt: number }[];
  expect(entry!.id).toBe(entryId);
  expect(storeDayOf(entry!.createdAt)).toBe(on);
  expect(storeDayOf(entry!.recordedAt)).toBe(w.today);
  await w.owner('voidBankMove', { entryId, reason: 'Salah' });
  const lines = await w.harness.db.selectFrom('moneyOwnerLines').select('at').execute();
  expect(lines).toHaveLength(4);
  expect(new Set(lines.map((line) => storeDayOf(Number(line.at))))).toEqual(new Set([on]));
});

test('between accounts: the move and the bank’s charge share the day; into a drawer it is always now', async () => {
  const w = await world(8502);
  const on = w.ago(3);
  await w.owner('moveBankMoney', { from: w.bca, to: w.bri, amount: 200_000, fee: 2_500, on });
  const book = await w.harness.db.selectFrom('moneyOwnerEntries').selectAll().execute();
  expect(book.map((row) => [row.kind, storeDayOf(Number(row.createdAt))]).sort()).toEqual([
    ['bank_charged', on],
    ['bank_moved', on],
  ]);
  await w.owner('moveBankMoney', { from: w.bca, to: 'cash', amount: 50_000, fee: 0, on });
  const [taken] = await w.harness.db.selectFrom('moneyEntries').selectAll().execute();
  expect(storeDayOf(Number(taken!.createdAt))).toBe(w.today);
  expect(taken!.recordedAt).toBeNull();
});

test('a loan and its payment: no payment before the loan was taken', async () => {
  const w = await world(8503);
  const { id } = (await w.owner('recordBookEntry', {
    entry: { kind: 'loan_received', name: 'KUR', amount: 1_000_000, source: w.bca, on: w.ago(30) },
  })) as { id: string };
  const pay = (on: string) =>
    w.owner('recordBookEntry', {
      entry: { kind: 'loan_paid', loanId: id, amount: 100_000, interest: 0, source: w.bca, on },
    });
  await expect(pay(w.ago(31))).rejects.toEqual(refusal('beforeLoan'));
  await pay(w.ago(30));
  // What was there before Bolusi has no day of its own.
  await expect(
    w.owner('recordBookEntry', {
      entry: { kind: 'opening_balance', amount: 5, source: w.bri, on: w.ago(1) },
    }),
  ).rejects.toThrow();
});

test('not in a drawer, not ahead, not from longer ago than a slip is kept', async () => {
  const w = await world(8504);
  await expect(w.ownerTakes({ kind: 'float', on: w.ago(1) })).rejects.toEqual(
    refusal('lateDrawer'),
  );
  for (const on of [w.today, w.ago(-1), w.ago(LATE_DAYS_BACK + 1)]) {
    await expect(w.ownerTakes({ drawer: w.bca, on })).rejects.toEqual(refusal('lateDay'));
  }
  await w.ownerTakes({ drawer: w.bca, on: w.ago(LATE_DAYS_BACK) });
});

test('a monthly cost paid late through a bank account settles its month', async () => {
  const w = await world(8505);
  const { id } = (await w.owner('saveRecurringCost', {
    name: 'Sewa ruko',
    category: null,
    amount: 1_000_000,
    dueDay: 1,
  })) as { id: string };
  w.harness.advance(32 * DAY);
  const today = storeDayOf(w.harness.now());
  const month = today.slice(0, 7);
  const { entryId } = (await w.owner('moveCash', {
    kind: 'expense',
    amount: 1_000_000,
    reason: 'Sewa ruko',
    category: 'rent',
    drawer: w.bca,
    on: addStoreDays(today, -2),
    receipt: w.harness.photo(5),
    recurring: { id, month },
  })) as { entryId: string };
  const settled = (await w.harness.ownOps()).find(
    (op) => op.type === 'money.recurring_cost_settled',
  )!;
  expect(settled.payload).toMatchObject({ entryId, month });
  await w.harness.checkRule(settled);
});

test('a day of a month the owner closed is refused on the device that heard of it', async () => {
  const w = await world(8506);
  await w.harness.db
    .insertInto('metaKv')
    .values({ key: 'auth.booksOpenFrom', value: w.today.slice(0, 7) })
    .execute();
  await expect(w.ownerTakes({ drawer: w.bca, on: w.ago(40) })).rejects.toEqual(
    refusal('monthClosed'),
  );
  await w.ownerTakes({ drawer: w.bca });
});

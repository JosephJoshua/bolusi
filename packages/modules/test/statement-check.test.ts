// A downloaded statement against the store's own book (statement-check.tsx): it proves what reached
// the account, leaves the rest to the owner, and never lends a line to a payment that did not come.
import { afterEach, beforeAll, describe, expect, test } from 'vitest';

import { initI18n } from '@bolusi/i18n';

import { MONEY_PERMISSION } from '../src/money/constants.js';
import type { PaymentAccountRow } from '../src/money/queries.js';
import type { MoneyRuntime } from '../src/money/runtime.js';
import { checkStatement, type StatementRow } from '../src/money/statement-check.js';
import { bankDayOf, type Statement } from '../src/money/statement.js';
import { openRepairHarness, type RepairHarness } from './support/repair-harness.js';

let h: RepairHarness;
afterEach(() => h.close());
beforeAll(() => {
  initI18n({ locale: 'id' });
});

const as = (userId: string, permissions: readonly string[]): MoneyRuntime =>
  ({
    userId,
    query: (name: 'paymentChecks', input: unknown) => h.moneyQuery(name, input, userId),
    hasPermission: (id: string) => permissions.includes(id),
    customersOf: () => Promise.resolve(new Map()),
  }) as unknown as MoneyRuntime;

const owner = () => as(h.ownerId, Object.values(MONEY_PERMISSION));

/** One bank account, whose statement of the last days lists `amounts` coming in today. */
async function bank(name: string): Promise<PaymentAccountRow> {
  const made = await h.money('saveAccount', { kind: 'transfer', name }, h.ownerId);
  const { accountId } = made as { accountId: string };
  const { rows } = await h.moneyQuery('paymentAccounts', {}, h.ownerId);
  return rows.find((row) => row['id'] === accountId) as unknown as PaymentAccountRow;
}

async function listing(amounts: readonly number[]): Promise<Statement> {
  const { rows } = await h.moneyQuery('paymentChecks', {}, h.ownerId);
  const day = bankDayOf(Number(rows[0]!['createdAt']));
  const lines = amounts.map((amount, at) => ({ at, day, text: `CR ${String(at)}`, amount }));
  return { lines, from: day - 3, to: day };
}

async function deposit(account: PaymentAccountRow, amount: number): Promise<string> {
  const made = await h.money(
    'moveCash',
    { kind: 'deposit', amount, reason: 'Setor', account: `account:${account.id}`, receipt: null },
    h.cashierId,
  );
  return (made as { entryId: string }).entryId;
}

const float = () =>
  h.money(
    'moveCash',
    { kind: 'float', amount: 5_000_000, reason: 'Modal', account: null },
    h.cashierId,
  );

const ids = (rows: readonly StatementRow[]) => rows.map(({ entry }) => entry.id);

describe('a statement against the book', () => {
  test('ticks what came in and leaves what did not', async () => {
    h = await openRepairHarness(9731);
    await float();
    const bri = await bank('BRI toko');
    const came = await deposit(bri, 300_000);
    const lost = await deposit(bri, 450_000);
    const result = await checkStatement(owner(), await listing([300_000]), bri, [], [bri]);
    expect(ids(result.found)).toEqual([came]);
    // Its money may still come in the days after the file ends.
    expect(result.absent).toEqual([]);
    expect(ids(result.rest)).toEqual([lost]);
    expect(result.total).toBe(2);
  });

  test('an earlier find keeps its line: a second payment alike is not proved by it', async () => {
    h = await openRepairHarness(9732);
    await float();
    const bri = await bank('BRI toko');
    const first = await deposit(bri, 300_000);
    await h.money('checkPayment', { entryId: first, outcome: 'matched' }, h.ownerId);
    await deposit(bri, 300_000);
    const once = await checkStatement(owner(), await listing([300_000]), bri, [], [bri]);
    expect([once.total, once.found.length]).toEqual([1, 0]);
    const twice = await checkStatement(owner(), await listing([300_000, 300_000]), bri, [], [bri]);
    expect(twice.found).toHaveLength(1);
  });

  test("an owner's own transfer in proves no payment of the same amount", async () => {
    h = await openRepairHarness(9733);
    await float();
    const bri = await bank('BRI toko');
    const bni = await bank('BNI toko');
    await deposit(bni, 500_000);
    await deposit(bri, 300_000);
    await h.money(
      'moveBankMoney',
      {
        from: `account:${bni.id}`,
        to: `account:${bri.id}`,
        amount: 300_000,
        fee: 0,
      },
      h.ownerId,
    );
    const result = await checkStatement(owner(), await listing([300_000]), bri, [], [bri, bni]);
    expect(result.found).toEqual([]);
  });

  test('someone given Cocokkan mutasi is not asked about their own, nor what an owner flagged', async () => {
    h = await openRepairHarness(9734);
    await float();
    const bri = await bank('BRI toko');
    const flagged = await deposit(bri, 200_000);
    const own = await deposit(bri, 300_000);
    await h.money('checkPayment', { entryId: flagged, outcome: 'missing' }, h.ownerId);
    const file = await listing([200_000, 300_000]);
    // The checks list needs its own permission, which the book reads as the owner here.
    const rt = { ...owner(), userId: h.cashierId, hasPermission: () => false };
    expect((await checkStatement(rt, file, bri, [], [bri])).total).toBe(0);
    expect(ids((await checkStatement(owner(), file, bri, [], [bri])).found)).toEqual([
      flagged,
      own,
    ]);
  });
});

// A downloaded statement against the store's own book (statement-check.tsx): it proves what reached
// the account, leaves the rest to the owner, and never lends a line to a payment that did not come.
import { afterEach, beforeAll, describe, expect, test } from 'vitest';

import { initI18n } from '@bolusi/i18n';

import { MONEY_PERMISSION } from '../src/money/constants.js';
import type { PaymentAccountRow } from '../src/money/queries.js';
import type { MoneyRuntime } from '../src/money/runtime.js';
import { checkStatement, type StatementRow } from '../src/money/statement-check.js';
import { bankDayOf, bankDayStart, type Statement } from '../src/money/statement.js';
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

  test("on a shared account another store's line proves no payment here", async () => {
    h = await openRepairHarness(9735);
    await float();
    const bri = await bank('BRI pusat');
    const made = await deposit(bri, 300_000);
    const file = await listing([300_000]);
    const at = (await h.moneyQuery('paymentChecks', {}, h.ownerId)).rows[0]!['createdAt'] as number;
    const store = (
      bankClaims: { id: string; at: number; amount: number }[],
      reported = at + 86_400_000,
    ) => ({
      id: 'b',
      name: 'Toko Sentani',
      reportedUntil: reported,
      bank: bankClaims,
      qris: [],
    });
    const check = (statement: Statement, others: ReturnType<typeof store>[]) =>
      checkStatement(owner(), statement, bri, [], [bri], { others, here: null });

    const alone = await check(file, [store([])]);
    expect([ids(alone.found), alone.shared, alone.behind]).toEqual([[made], true, null]);
    // One line and two payments alike: whose it is cannot be told.
    const theirs = { id: 'other', at, amount: 300_000 };
    expect((await check(file, [store([theirs])])).found).toEqual([]);
    // Two lines are one for each, and only this store's is listed.
    const both = await check(await listing([300_000, 300_000]), [store([theirs])]);
    expect([ids(both.found), both.total]).toEqual([[made], 1]);
    // Past the day the other store last reported, a line may be a payment it has not sent yet.
    const late = await check(file, [store([], at - 86_400_000)]);
    expect([late.found, late.total, late.behind]).toEqual([[], 0, 'Toko Sentani']);
    // Nor on that day itself: the store may have taken the money after it reported.
    const sameDay = await check(file, [store([], at)]);
    expect([sameDay.found, sameDay.behind]).toEqual([[], 'Toko Sentani']);
  });

  test("this store's other devices count too: what they sent, and how long ago", async () => {
    h = await openRepairHarness(9737);
    await float();
    const bri = await bank('BRI toko');
    const made = await deposit(bri, 300_000);
    const at = (await h.moneyQuery('paymentChecks', {}, h.ownerId)).rows[0]!['createdAt'] as number;
    const check = async (
      bankClaims: { id: string; at: number; amount: number }[],
      reported: number,
    ) =>
      checkStatement(owner(), await listing([300_000]), bri, [], [bri], {
        others: [],
        here: { id: 'a', name: 'Toko Abe', reportedUntil: reported, bank: bankClaims, qris: [] },
      });
    // What the server has of this device's own payment is the same payment, not a second one.
    const own = { id: made, at, amount: 300_000 };
    const known = await check([own], at + 86_400_000);
    expect([ids(known.found), known.shared, known.behind]).toEqual([[made], false, null]);
    // Another phone here took the same amount, and it has not reached this device.
    expect((await check([own, { ...own, id: 'phone2' }], at + 86_400_000)).found).toEqual([]);
    const behind = await check([own], at);
    expect([behind.found, behind.behind]).toEqual([[], 'Toko Abe']);
  });

  test('without the right to see all bank money, an equal amount proves nothing', async () => {
    h = await openRepairHarness(9738);
    await float();
    const bri = await bank('BRI toko');
    await deposit(bri, 300_000);
    const rt = {
      ...owner(),
      userId: h.ownerId,
      hasPermission: (id: string) => id !== MONEY_PERMISSION.recordAccountMoney,
    };
    const result = await checkStatement(rt, await listing([300_000]), bri, [], [bri]);
    expect(result.found).toEqual([]);
  });

  test('QRIS batches of two stores add up only with the payments of both', async () => {
    h = await openRepairHarness(9736);
    const made = await h.money('saveAccount', { kind: 'qris', name: 'QRIS pusat' }, h.ownerId);
    const bri = await bank('BRI pusat');
    const { accountId } = made as { accountId: string };
    const { rows } = await h.moneyQuery('paymentAccounts', {}, h.ownerId);
    const qris = rows.find((row) => row['id'] === accountId) as unknown as PaymentAccountRow;
    const day = bankDayOf(Date.UTC(2026, 11, 10));
    const at = (n: number) => bankDayStart(day + n) + 3_600_000;
    const claim = (n: number, amount: number) => ({ id: `t${String(n)}`, at: at(n), amount });
    const pay = (n: number, amount: number) => ({
      id: `h${String(n)}`,
      createdAt: at(n) + 60_000,
      amount,
      account: `account:${qris.id}`,
      checkedOutcome: null,
      createdBy: h.cashierId,
      documentKind: null,
      documentId: null,
      documentLabel: 'TH0-0001',
      reference: null,
      reason: null,
      subKind: null,
      kind: 'payment_received',
    });
    const mine = [pay(0, 31_000), pay(1, 47_000), pay(2, 53_000)];
    const rt = {
      ...owner(),
      query: (name: string) =>
        Promise.resolve({ rows: name === 'paymentChecks' ? mine : [], nextCursor: null }),
    } as unknown as MoneyRuntime;
    const theirs = [claim(0, 20_000), claim(1, 15_000), claim(2, 9_000)];
    const lines = [51_000, 62_000, 62_000].map((amount, n) => ({
      at: n,
      day: day + n,
      text: 'KR OTOMATIS QRIS',
      amount,
    }));
    const file = { lines, from: day, to: day + 3 };
    const elsewhere = {
      id: 'b',
      name: 'Toko Sentani',
      reportedUntil: null,
      bank: [],
      qris: [{ accountId: qris.id, claims: theirs }],
    };
    const known = await checkStatement(rt, file, bri, [qris], [bri, qris], {
      others: [elsewhere],
      here: null,
    });
    expect(ids(known.found)).toEqual(['h0', 'h1', 'h2']);
    expect((await checkStatement(rt, file, bri, [qris], [bri, qris])).found).toEqual([]);
  });
});

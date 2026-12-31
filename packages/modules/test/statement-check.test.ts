// A downloaded statement against the store's own book (statement-check.tsx): it proves what reached
// the account, leaves the rest to the owner, and never lends a line to a payment that did not come.
import { afterEach, beforeAll, describe, expect, test } from 'vitest';

import { initI18n } from '@bolusi/i18n';
import { addStoreDays, storeDayOf } from '@bolusi/schemas';

import enMoney from '../src/money/i18n/en.json' with { type: 'json' };
import idMoney from '../src/money/i18n/id.json' with { type: 'json' };
import { registerMoneyCatalog } from '../src/money/i18n.js';
import { bankLedger } from '../src/money/bank-ledger.js';
import { MONEY_PERMISSION } from '../src/money/constants.js';
import { paidInto } from '../src/money/paid-into.js';
import type { PaymentAccountRow } from '../src/money/queries.js';
import type { MoneyRuntime } from '../src/money/runtime.js';
import {
  askWindow,
  balanceView,
  behindWords,
  checkStatement,
  claimWindow,
  knownOf,
  type StatementRow,
} from '../src/money/statement-check.js';
import type { StoreRecorded } from '../src/money/statement-elsewhere.js';
import { bankDayOf, bankDayStart, type Statement } from '../src/money/statement.js';
import { openRepairHarness, type RepairHarness } from './support/repair-harness.js';

let h: RepairHarness;
beforeAll(() => {
  initI18n({ locale: 'id' });
  registerMoneyCatalog({ id: idMoney, en: enMoney });
});

const as = (userId: string, permissions: readonly string[]): MoneyRuntime =>
  ({
    userId,
    query: (name: 'paymentChecks', input: unknown) => h.moneyQuery(name, input, userId),
    hasPermission: (id: string) => permissions.includes(id),
    customersOf: () => Promise.resolve(new Map()),
  }) as unknown as MoneyRuntime;

const owner = () => as(h.ownerId, Object.values(MONEY_PERMISSION));

const only = (account: PaymentAccountRow) => ({ account, qris: [], accounts: [account] });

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

describe('before the match', () => {
  test('a file holds the money of the QRIS and card machines paid into its account', () => {
    const row = (id: string, kind: string, into?: string) =>
      ({
        id,
        kind,
        active: true,
        ...(into === undefined ? {} : { paidInto: into }),
      }) as PaymentAccountRow;
    const at = (bankId: string, rows: PaymentAccountRow[]) => {
      const { qris, cards, unsaid } = paidInto({ id: bankId }, rows);
      return [qris, cards, unsaid].map((list) => list.map(({ id }) => id));
    };
    const bca = row('bca', 'transfer');
    const bri = row('bri', 'transfer');
    // The only account there is takes every one of them.
    expect(at('bca', [bca, row('one', 'qris'), row('m', 'edc')])).toEqual([['one'], ['m'], []]);
    // Of several, only what someone said; one paid into another account is not left out here.
    expect(at('bca', [bca, bri, row('one', 'qris'), row('m', 'edc')])).toEqual([
      [],
      [],
      ['one', 'm'],
    ]);
    expect(
      at('bca', [bca, bri, row('one', 'qris', 'bca'), row('two', 'qris', 'bri'), row('m', 'edc')]),
    ).toEqual([['one'], [], ['m']]);
  });

  test('without the server, only the one device of a store knows all of its own account', () => {
    const unread = (kind: 'offline' | 'denied' | 'unavailable', alone: boolean, sharing = false) =>
      knownOf({ kind, alone }, sharing);
    expect(unread('offline', true)).toEqual({ own: null, others: [] });
    expect(unread('offline', false)).toBe('offlineHere');
    expect(unread('unavailable', false)).toBe('unavailableHere');
    expect(unread('offline', true, true)).toBe('offline');
    expect(unread('denied', true)).toBe('denied');
  });
});

describe('a statement against the book', () => {
  afterEach(() => h.close());

  test('ticks what came in and leaves what did not', async () => {
    h = await openRepairHarness(9731);
    await float();
    const bri = await bank('BRI toko');
    const came = await deposit(bri, 300_000);
    const lost = await deposit(bri, 450_000);
    const result = await checkStatement(owner(), await listing([300_000]), only(bri));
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
    const once = await checkStatement(owner(), await listing([300_000]), only(bri));
    expect([once.total, once.found.length]).toEqual([1, 0]);
    const twice = await checkStatement(owner(), await listing([300_000, 300_000]), only(bri));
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
    const result = await checkStatement(owner(), await listing([300_000]), only(bri));
    expect(result.found).toEqual([]);
  });

  test('someone given Cek catatan bank is not asked about their own, nor what an owner flagged', async () => {
    h = await openRepairHarness(9734);
    await float();
    const bri = await bank('BRI toko');
    const flagged = await deposit(bri, 200_000);
    const own = await deposit(bri, 300_000);
    await h.money('checkPayment', { entryId: flagged, outcome: 'missing' }, h.ownerId);
    const file = await listing([200_000, 300_000]);
    // The checks list needs its own permission, which the book reads as the owner here.
    const rt = { ...owner(), userId: h.cashierId, hasPermission: () => false };
    expect((await checkStatement(rt, file, only(bri))).total).toBe(0);
    expect(ids((await checkStatement(owner(), file, only(bri))).found)).toEqual([flagged, own]);
  });

  test('without the right to see all bank money, an equal amount proves nothing', async () => {
    h = await openRepairHarness(9738);
    await float();
    const bri = await bank('BRI toko');
    await deposit(bri, 300_000);
    const rt = {
      ...owner(),
      hasPermission: (id: string) => id !== MONEY_PERMISSION.recordAccountMoney,
    };
    expect((await checkStatement(rt, await listing([300_000]), only(bri))).found).toEqual([]);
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
      reported: number | null = null,
    ) => ({
      id: 'b',
      name: 'Toko Sentani',
      reportedUntil: reported,
      lateDevice: null,
      bank: bankClaims,
      qris: [],
    });
    const check = (statement: Statement, others: ReturnType<typeof store>[]) =>
      checkStatement(owner(), statement, only(bri), { own: null, others });

    const alone = await check(file, [store([])]);
    expect([ids(alone.found), alone.shared, alone.behind]).toEqual([[made], true, null]);
    // One line and two payments alike: whose it is cannot be told.
    const theirs = { id: 'other', at, amount: 300_000 };
    expect((await check(file, [store([theirs])])).found).toEqual([]);
    // Two lines are one for each, and only this store's is listed.
    const both = await check(await listing([300_000, 300_000]), [store([theirs])]);
    expect([ids(both.found), both.total]).toEqual([[made], 1]);
    // From the day before the other store last reported on, a line may be a payment it has not sent.
    for (const [ago, found] of [
      [0, 0],
      [-1, 0],
      [-2, 1],
    ] as const) {
      const late = await check(file, [store([], at - ago * 86_400_000)]);
      expect([late.found.length, late.behind?.store ?? null]).toEqual([
        found,
        found === 0 ? 'Toko Sentani' : null,
      ]);
    }
  });

  test('money another device of this store took proves no payment here', async () => {
    h = await openRepairHarness(9737);
    await float();
    const bri = await bank('BRI toko');
    await deposit(bri, 300_000);
    const file = await listing([300_000]);
    const at = (await h.moneyQuery('paymentChecks', {}, h.ownerId)).rows[0]!['createdAt'] as number;
    const check = (
      reportedUntil: number | null,
      sent: { id: string; at: number; amount: number }[],
    ) =>
      checkStatement(owner(), file, only(bri), {
        own: {
          id: 'a',
          name: 'Toko ini',
          reportedUntil,
          lateDevice: 'HP Rina',
          bank: sent,
          qris: [],
        },
        others: [],
      });
    expect((await check(null, [])).found).toHaveLength(1);
    // Sent by the counter PC and not received here yet: one line, two payments.
    const theirs = await check(null, [{ id: 'pc-1', at, amount: 300_000 }]);
    expect([theirs.found, theirs.shared]).toEqual([[], false]);
    // A phone out of reach since that day may hold another one.
    const behind = await check(at, []);
    expect([behind.found, behind.behind]).toEqual([
      [],
      { store: null, device: 'HP Rina', reportedUntil: at },
    ]);
    // The phone is named, so someone can connect it, or block it when it is gone for good.
    const words = behindWords(behind);
    expect(words).toContain('karena HP Rina terakhir tersambung');
    expect(words).toContain('blokir di Perangkat');
    expect(behindWords({ ...behind, behind: { ...behind.behind!, device: null } })).toContain(
      'karena perangkat tanpa nama',
    );
  });

  test('a payment from just before the file is listed when the file proves it, else not', async () => {
    h = await openRepairHarness(9742);
    await float();
    const bri = await bank('BRI toko');
    const friday = await deposit(bri, 300_000);
    await deposit(bri, 450_000);
    const { lines, to } = await listing([300_000]);
    const file = { lines: [{ ...lines[0]!, day: to + 3 }], from: to + 3, to: to + 20 };
    const result = await checkStatement(owner(), file, only(bri));
    expect(ids(result.found)).toEqual([friday]);
    expect([result.total, result.absent, result.rest]).toEqual([1, [], []]);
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
    const both = { account: bri, qris: [qris], accounts: [bri, qris] };
    const elsewhere = {
      id: 'b',
      name: 'Toko Sentani',
      reportedUntil: null,
      lateDevice: null,
      bank: [],
      qris: [{ accountId: qris.id, claims: theirs }],
    };
    const known = await checkStatement(rt, file, both, { own: null, others: [elsewhere] });
    expect(ids(known.found)).toEqual(['h0', 'h1', 'h2']);
    expect((await checkStatement(rt, file, both)).found).toEqual([]);

    // Not said to be paid in here: counted, so the owner knows they were not looked at.
    const aside = { account: bri, qris: [], unsaid: [qris], accounts: [bri, qris] };
    const left = await checkStatement(rt, file, aside, { own: null, others: [elsewhere] });
    expect([left.leftOut, left.total]).toEqual([3, 0]);
  });
});

describe('the balance beside the bank’s', () => {
  /** The file read with the books the server would send. */
  const checked = async (account: PaymentAccountRow, file: Statement, storeIds = [h.storeId]) => {
    const ask = { bankId: account.id, qrisIds: [], cardIds: [], ...claimWindow(file) };
    const ledger = await bankLedger(h.db, storeIds, ask);
    const result = await checkStatement(owner(), file, only(account), {
      own: null,
      others: [],
      ledger,
    });
    return { result, books: result.books! };
  };
  const withBalances = (file: Statement, start: number): Statement => {
    let balance = start;
    return {
      ...file,
      lines: file.lines.map((line) => ({ ...line, balance: (balance += line.amount) })),
    };
  };
  const start = (account: PaymentAccountRow, amount: number) =>
    h.money(
      'recordBookEntry',
      { entry: { kind: 'opening_balance', amount, source: `account:${account.id}` } },
      h.ownerId,
    );

  test('agrees once what only the bank knows is recorded', async () => {
    h = await openRepairHarness(9741);
    await float();
    const bri = await bank('BRI toko');
    await start(bri, 700_000);
    // A loan of weeks ago is in the books already: only what the file's days hold is looked up.
    await h.money(
      'recordBookEntry',
      {
        entry: {
          kind: 'loan_received',
          name: 'KUR',
          amount: 300_000,
          source: `account:${bri.id}`,
          on: addStoreDays(storeDayOf(h.now()), -40),
        },
      },
      h.ownerId,
    );
    await deposit(bri, 300_000);
    const file = withBalances(await listing([300_000, -15_000]), 1_000_000);
    const { result, books } = await checked(bri, file);
    expect(books).toMatchObject({ bank: 1_285_000, bolusi: 1_300_000, waiting: 0, started: true });
    expect(books.unknown.map(({ amount }) => amount)).toEqual([-15_000]);
    const before = balanceView(books, new Set(), null, result.to);
    expect([before.agrees, before.start, before.unexplained]).toEqual([false, null, null]);

    // "Catat": the charge, on the bank's word instead of a receipt.
    const [fee] = books.unknown;
    await h.money(
      'moveCash',
      {
        kind: 'expense',
        amount: 15_000,
        reason: 'Biaya admin',
        drawer: `account:${bri.id}`,
        category: null,
        bankLine: fee!.text,
      },
      h.ownerId,
    );
    expect(balanceView(books, new Set([fee!.at]), null, result.to)).toMatchObject({
      agrees: true,
      unknown: [],
    });
    // The file read again says the same from the books alone.
    const again = await checked(bri, file);
    expect(again.books).toMatchObject({ bolusi: 1_285_000, unknown: [] });
  });

  test('what the bank lists from before Bolusi belongs to the balance at the start', async () => {
    h = await openRepairHarness(9745);
    await float();
    const bri = await bank('BRI toko');
    await deposit(bri, 300_000);
    const today = await listing([300_000]);
    const lines = [
      { at: 9, day: today.to - 2, text: 'TARIKAN ATM', amount: -200_000 },
      ...today.lines,
    ];
    const file = withBalances({ ...today, lines }, 900_000);
    const { result, books } = await checked(bri, file);
    expect(books.unknown).toEqual([]);
    expect(balanceView(books, new Set(), null, result.to).start).toBe(700_000);
  });

  test('a starting balance is worked out from the file, and makes the two agree', async () => {
    h = await openRepairHarness(9742);
    await float();
    const bri = await bank('BRI toko');
    await deposit(bri, 300_000);
    const file = withBalances(await listing([300_000, -15_000]), 1_000_000);
    const { result, books } = await checked(bri, file);
    const view = balanceView(books, new Set(), null, result.to);
    expect([view.agrees, view.start]).toEqual([null, 1_000_000]);
    await start(bri, view.start!);
    const noted = new Set(books.unknown.map(({ at }) => at));
    expect(balanceView(books, noted, view.start, result.to).agrees).toBe(true);
    expect((await checked(bri, file)).books).toMatchObject({ started: true, bolusi: 1_300_000 });
  });

  test('money recorded after the file ends is left out, and a difference with no unknown line says so', async () => {
    h = await openRepairHarness(9743);
    await float();
    const bri = await bank('BRI toko');
    await start(bri, 500_000);
    await deposit(bri, 300_000);
    // The start counts though it was recorded after that day.
    const file = withBalances(await listing([300_000]), 500_000);
    const yesterday = { lines: [], from: file.from, to: file.to - 1 };
    expect((await checked(bri, yesterday)).books).toMatchObject({ bank: null, bolusi: 500_000 });
    // The bank holds less than the books though it lists nothing they lack.
    const short = { ...file, lines: file.lines.map((line) => ({ ...line, balance: 700_000 })) };
    const { result, books } = await checked(bri, short);
    const view = balanceView(books, new Set(), null, result.to);
    expect([view.agrees, view.unexplained === null]).toEqual([false, false]);
  });

  describe('lines that are not simply new', () => {
    const DAY = 86_400_000;
    const account = (id: string, kind: string) =>
      ({ id, kind, name: id, central: false, storeIds: [] }) as unknown as PaymentAccountRow;
    const [bca, qris, edc] = [
      account('bca', 'transfer'),
      account('qris', 'qris'),
      account('edc', 'edc'),
    ];
    const D = 20_500;
    const noon = (day: number) => bankDayStart(day) + DAY / 2;
    /** An owner whose device holds nothing: the books are the ledger given. */
    const reader = (openFrom: string | null = null) =>
      ({
        userId: 'owner',
        query: (name: string) =>
          Promise.resolve({
            rows:
              name === 'methodFees'
                ? [qris, edc].map(({ id }) => ({
                    accountId: id,
                    rates: [{ from: 0, percent: 0.7, freeUpTo: 0 }],
                  }))
                : [],
            nextCursor: null,
          }),
        hasPermission: () => true,
        customersOf: () => Promise.resolve(new Map()),
        booksOpenFrom: () => Promise.resolve(openFrom),
      }) as unknown as MoneyRuntime;
    const row = (at: number, day: number, text: string, amount: number, balance: number) => ({
      at,
      day,
      text,
      amount,
      balance,
    });
    const books = async (
      lines: Statement['lines'],
      ledger: {
        bank?: { id: string; at: number; amount: number }[];
        qris?: { id: string; at: number; amount: number }[];
        cards?: { id: string; at: number; amount: number }[];
        start?: number;
      },
      {
        openFrom = null as string | null,
        through = [] as PaymentAccountRow[],
        cards = [] as PaymentAccountRow[],
        unsaid = [edc!].filter((row) => !cards.includes(row)) as PaymentAccountRow[],
        others = [] as StoreRecorded[],
      } = {},
    ) => {
      const { bank: moves = [], qris: paid = [], cards: swiped = [], start: held } = ledger;
      const all = [...moves, ...paid, ...swiped].reduce(
        (sum, { amount }) => sum + amount,
        held ?? 0,
      );
      const result = await checkStatement(
        reader(openFrom),
        { lines, from: D - 5, to: D },
        {
          account: bca!,
          qris: through,
          cards,
          unsaid,
          accounts: [bca!, qris!, edc!],
        },
        {
          own: null,
          others,
          ledger: {
            started: held !== undefined,
            since: noon(D - 30),
            balance: all,
            bank: moves,
            qris: paid,
            cards: swiped,
          },
        },
      );
      return balanceView(result.books!, new Set(), null, result.to);
    };

    test('interest in cents is not offered again once recorded in rupiah', async () => {
      const lines = [row(0, D, 'BUNGA', 1_234.56, 501_234.56)];
      const recorded = [{ id: 'a', at: noon(D), amount: 1_235 }];
      const view = await books(lines, { bank: recorded, start: 500_000 });
      expect([view.agrees, view.unknown]).toEqual([true, []]);
      expect((await books(lines, { start: 500_000 })).unknown[0]?.amount).toBe(1_234.56);
    });

    test('the fee of a QRIS that Bolusi records by itself is not offered', async () => {
      const lines = [
        row(0, D, 'KR OTOMATIS QRIS', 1_000_000, 1_500_000),
        row(1, D, 'BIAYA MDR QRIS', -7_000, 1_493_000),
      ];
      const paid = [
        { id: 'p', at: noon(D - 1), amount: 1_000_000 },
        { id: 'f', at: noon(D - 1), amount: -7_000 },
      ];
      const view = await books(lines, { qris: paid, start: 500_000 }, { through: [qris!] });
      expect([view.agrees, view.unknown]).toEqual([true, []]);
    });

    test('a top-up’s admin and the account’s own card fee are no fee Bolusi records by itself', async () => {
      const lines = [
        row(0, D, 'TOPUP GOPAY 0812 ADMIN 1000', -501_000, 499_000),
        row(1, D, 'BIAYA ADM KARTU DEBIT', -5_000, 494_000),
      ];
      const view = await books(lines, { start: 1_000_000 }, { through: [qris!] });
      expect(view.unknown.map(({ amount, is }) => [amount, is])).toEqual([
        [-501_000, null],
        [-5_000, null],
      ]);
    });

    test('a payout moved by hand settles its payment where the file does not name it', async () => {
      const lines = [row(0, D, 'SETORAN PJSP NUSANTARA', 100_000, 1_100_000)];
      const view = await books(
        lines,
        {
          start: 1_000_000,
          qris: [
            { id: 'p', at: noon(D - 2), amount: 100_000 },
            { id: 'm', at: noon(D), amount: -100_000 },
          ],
          bank: [{ id: 'm', at: noon(D), amount: 100_000 }],
        },
        { through: [qris!] },
      );
      expect(view.agrees).toBe(true);
    });

    test('card money is named as such, and never taken for a starting balance', async () => {
      const lines = [row(0, D, 'SETTLEMENT EDC', 148_000, 148_000)];
      const view = await books(lines, {});
      expect(view.unknown.map(({ is }) => is)).toEqual(['payout']);
      expect([view.agrees, view.start]).toEqual([null, null]);
      // Moved out of the machine's account, it is known.
      const moved = await books(lines, { bank: [{ id: 'm', at: noon(D), amount: 148_000 }] });
      expect([moved.agrees, moved.unknown]).toEqual([true, []]);
    });

    test('a card machine paid into the account counts in it: its payout is known, nothing is moved by hand', async () => {
      const swiped = [
        { id: 'c', at: noon(D - 1), amount: 148_000 },
        { id: 'f', at: noon(D - 1), amount: -1_036 },
      ];
      const lines = [row(0, D, 'SETTLEMENT EDC', 146_964, 646_964)];
      const paidOut = await books(lines, { cards: swiped, start: 500_000 }, { cards: [edc!] });
      expect([paidOut.agrees, paidOut.unknown]).toEqual([true, []]);
      // Its fee on a line of its own is in the books already.
      const apart = await books(
        [
          row(0, D, 'SETTLEMENT EDC', 148_000, 648_000),
          row(1, D, 'BIAYA MDR EDC', -1_036, 646_964),
        ],
        { cards: swiped, start: 500_000 },
        { cards: [edc!] },
      );
      expect([apart.agrees, apart.unknown]).toEqual([true, []]);
    });

    test('cards wait for their own payout, not for the last one of QRIS', async () => {
      const today = [{ id: 'c', at: noon(D - 1), amount: 200_000 }];
      const scanned = [{ id: 'p', at: noon(D - 2), amount: 100_000 }];
      const lines = [row(0, D, 'KR OTOMATIS QRIS', 100_000, 1_100_000)];
      const view = await books(
        lines,
        { qris: scanned, cards: today, start: 1_000_000 },
        { through: [qris!], cards: [edc!] },
      );
      expect([view.agrees, view.unknown]).toEqual([true, []]);
      expect(view.rows.find(({ id }) => id === 'waiting')?.value).toContain('200.000');
    });

    test('a payout that names neither ends the waiting of QRIS and cards alike', async () => {
      const view = await books(
        [row(0, D, 'KR OTOMATIS MID 123', 300_000, 1_300_000)],
        {
          start: 1_000_000,
          qris: [{ id: 'p', at: noon(D - 2), amount: 100_000 }],
          cards: [{ id: 'c', at: noon(D - 2), amount: 200_000 }],
        },
        { through: [qris!], cards: [edc!] },
      );
      expect([view.agrees, view.unknown]).toEqual([true, []]);
    });

    test('a QRIS payout is not card money, though only a card machine is said to pay in here', async () => {
      const view = await books(
        [row(0, D, 'KR OTOMATIS QRIS', 100_000, 1_100_000)],
        { start: 1_000_000, cards: [{ id: 'c', at: noon(D - 2), amount: 200_000 }] },
        { cards: [edc!], unsaid: [qris!] },
      );
      expect(view.unknown.map(({ is }) => is)).toEqual(['payout']);
      // The cards are still on their way.
      expect(view.rows.find(({ id }) => id === 'waiting')?.value).toContain('200.000');
    });

    test('no starting balance is offered while a payout may be of a second machine nobody placed', async () => {
      const lines = [row(0, D, 'SETTLEMENT EDC', 148_000, 648_000)];
      const second = { ...edc!, id: 'edc2' };
      const swiped = { cards: [{ id: 'c', at: noon(D - 1), amount: 48_000 }] };
      expect((await books(lines, swiped, { cards: [edc!], unsaid: [second] })).start).toBeNull();
      expect((await books(lines, swiped, { cards: [edc!], unsaid: [] })).start).toBe(600_000);
    });

    test('QRIS of another store paid into this account is known from what that store recorded', async () => {
      const at = noon(D - 1);
      const theirs = { id: 'q', at, amount: 100_000 };
      const view = await books(
        [row(0, D, 'KR OTOMATIS QRIS', 100_000, 1_100_000)],
        { start: 1_000_000, qris: [theirs] },
        {
          unsaid: [],
          others: [
            {
              id: 'b',
              name: 'Sentani',
              reportedUntil: null,
              lateDevice: null,
              bank: [],
              qris: [{ accountId: 'elsewhere', claims: [theirs] }],
            },
          ],
        },
      );
      expect([view.agrees, view.unknown]).toEqual([true, []]);
    });

    test('a QRIS payout recorded by hand leaves nothing waiting', async () => {
      const lines = [row(0, D, 'KR OTOMATIS QRIS', 100_000, 1_100_000)];
      const view = await books(
        lines,
        {
          start: 1_000_000,
          qris: [
            { id: 'p', at: noon(D - 1), amount: 100_000 },
            { id: 'm', at: noon(D), amount: -100_000 },
          ],
          bank: [{ id: 'm', at: noon(D), amount: 100_000 }],
        },
        { through: [qris!] },
      );
      expect([view.agrees, view.unknown]).toEqual([true, []]);
    });

    test('an account that held nothing before Bolusi compares without a starting balance', async () => {
      const lines = [row(0, D, 'SETOR', 300_000, 300_000)];
      const view = await books(lines, { bank: [{ id: 'd', at: noon(D), amount: 300_000 }] });
      expect([view.agrees, view.start]).toEqual([true, null]);
    });

    test('a record typed days later is named beside its line', async () => {
      const lines = [row(0, D - 3, 'TRSF PT SUMBER', -750_000, 250_000)];
      const typed = noon(D + 6);
      const view = await books(lines, {
        start: 1_000_000,
        bank: [{ id: 's', at: typed, amount: -750_000 }],
      });
      expect(view.unknown.map(({ recordedOn, is }) => [recordedOn, is])).toEqual([[typed, null]]);
      const file = { lines, from: D - 5, to: D };
      expect(askWindow(file, noon(D + 6)).before).toBeGreaterThan(typed);
      expect(askWindow(file, noon(D)).before).toBe(claimWindow(file).before);
    });

    test('a line of a closed month cannot be recorded, and says so', async () => {
      const lines = [row(0, D, 'BIAYA ADM', -17_000, 483_000)];
      const month = storeDayOf(bankDayStart(D)).slice(0, 7);
      const after = storeDayOf(bankDayStart(D + 31)).slice(0, 7);
      const at = async (openFrom: string) =>
        (await books(lines, { start: 500_000 }, { openFrom })).unknown.map(({ is }) => is);
      expect(await at(month)).toEqual([null]);
      expect(await at(after)).toEqual(['closed']);
    });
  });

  test('no books, no balance: someone who may not read them, or a device out of reach', async () => {
    h = await openRepairHarness(9744);
    await float();
    const bri = await bank('BRI toko');
    await deposit(bri, 300_000);
    const file = await listing([300_000]);
    expect((await checkStatement(owner(), file, only(bri))).books).toBeNull();
    const ledger = await bankLedger(h.db, [h.storeId], {
      bankId: bri.id,
      qrisIds: [],
      cardIds: [],
      ...claimWindow(file),
    });
    const manager = as(
      h.ownerId,
      Object.values(MONEY_PERMISSION).filter((id) => id !== MONEY_PERMISSION.recordAccountMoney),
    );
    const told = await checkStatement(manager, file, only(bri), { own: null, others: [], ledger });
    expect(told.books).toBeNull();
  });
});

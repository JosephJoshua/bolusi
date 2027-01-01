// The Kas arithmetic the phone and the PC share: money in by method, counts left to settle, today's
// count and what customers owe or are owed.
import { formatDayTime, formatMoney, initI18n, joinFactsWhole } from '@bolusi/i18n';
import { beforeAll, describe, expect, test, vi } from 'vitest';

import enApprovals from '../src/approvals/i18n/en.json' with { type: 'json' };
import idApprovals from '../src/approvals/i18n/id.json' with { type: 'json' };
import { registerApprovalsCatalog } from '../src/approvals/i18n.js';
import enCatalog from '../src/money/i18n/en.json' with { type: 'json' };
import idCatalog from '../src/money/i18n/id.json' with { type: 'json' };
import { registerMoneyCatalog } from '../src/money/i18n.js';
import { methodStores, methodSummary } from '../src/money/methods.js';
import { historyEmptyKey } from '../src/money/day-records.js';
import { shiftDay } from '../src/screen-kit/days.js';
import { MONEY_PERMISSION } from '../src/money/constants.js';
import { turnedDownLines } from '../src/money/void-ask.js';
import { reduceStartDigits, refundLimitText } from '../src/money/refund.js';
import { paymentVoidLock } from '../src/money/rules.js';
import {
  asReaderMaySee,
  drawerSourceLine,
  factsLine,
  nothingInKey,
  overtakenBy,
  pickedOrOnly,
  recordFacts,
  recordsCosts,
  settleSum,
  WHOLE_FACT_MAX,
  allocatePayments,
  debtsHeading,
} from '../src/money/kas.js';
import { drawerState } from '../src/money/drawer-shift.js';
import { openingOfCounts } from '../src/money/count-checks.js';
import { cashMoveHint, cashOutLine } from '../src/money/cash-out.js';
import { checkLine, checksCount } from '../src/money/payment-checks.js';
import { createDrawerChoice, pickDrawer } from '../src/money/drawer-choice.js';
import type { ApprovalRow } from '../src/approvals/queries.js';

import {
  accountLabel,
  cashMoveCheck,
  dayStart,
  moneyIn,
  takenInto,
  differenceToSettle,
  drawerMoves,
  cashCountView,
  countStart,
  differenceLine,
  differenceText,
  countToSave,
  historyLine,
  historyPlaceOptions,
  historyRecords,
  historyPlaces,
  inHistory,
  NEW_CASH_COUNT,
  recountCash,
  resumeCount,
  seesExpected,
  settleState,
  splitOpenBalances,
  voidAbilities,
  voidLockText,
  voidKind,
  recordTitle,
  voidable,
} from '../src/money/kas.js';
import { periodRange, positionLines } from '../src/money/positions.js';
import { bankRoute, BUILT_IN_CATEGORY_LISTS as C } from '../src/money/kas.js';
import type {
  CashCountRow,
  DrawerRow,
  MoneyEntryRow,
  OpenBalanceRow,
  PaymentAccountRow,
} from '../src/money/queries.js';

// Costs read their category's name ("Lainnya" for none), so every test reads in Indonesian.
beforeAll(() => {
  initI18n({ locale: 'id' });
  registerMoneyCatalog({ id: idCatalog, en: enCatalog });
});

function entry(overrides: Partial<MoneyEntryRow>): MoneyEntryRow {
  return {
    id: 'e',
    kind: 'payment_received',
    account: 'cash',
    amount: 0,
    amountHidden: false,
    months: null,
    subKind: null,
    reference: null,
    reason: null,
    tendered: null,
    documentKind: 'repair.ticket',
    documentId: 'd',
    documentLabel: 'B7B-0001',
    createdBy: 'u',
    createdByName: null,
    createdAt: 0,
    voidedBy: null,
    voidedAt: null,
    voidReason: null,
    recordedAt: null,
    provider: null,
    checkedOutcome: null,
    checkedBy: null,
    checkedByName: null,
    voidedByName: null,
    checkedAt: null,
    aiDrafted: false,
    voidLock: null,
    checkedCount: null,
    toAccount: null,
    drawer: null,
    firstCounted: null,
    countShift: null,
    category: null,
    receipt: null,
    takenBy: null,
    takenByName: null,
    ...overrides,
  };
}

function count(overrides: Partial<CashCountRow>): CashCountRow {
  return {
    id: 'c',
    counted: 0,
    expected: 0,
    difference: 0,
    opening: 0,
    note: null,
    countedBy: 'u',
    countedAt: 0,
    settled: 0,
    firstCounted: null,
    checkedCount: null,
    expectedSeen: null,
    shift: null,
    ...overrides,
  };
}

describe('money in by method', () => {
  test('payments that still count by method, the drawer first, and what went back on its own', () => {
    expect(
      moneyIn([
        entry({ account: 'account:qris', amount: 300_000 }),
        entry({ account: 'cash', amount: 100_000 }),
        entry({ account: 'cash', amount: 50_000 }),
        entry({ kind: 'refund_paid', account: 'cash', amount: 20_000 }),
        entry({ account: 'account:edc', amount: 900_000, voidedAt: 5 }),
        entry({ kind: 'charge_recorded', account: null, amount: 750_000 }),
        entry({ kind: 'cash_moved', subKind: 'expense', account: null, amount: 10_000 }),
      ]),
    ).toEqual({
      methods: [
        { account: 'cash', amount: 150_000 },
        { account: 'account:qris', amount: 300_000 },
      ],
      refunded: 20_000,
      total: 430_000,
    });
  });

  // Round 2 QA, F14: a refund today of an earlier day's QRIS payment read "QRIS -Rp\u00A0150.000".
  test('a refund of an earlier payment is not a negative money in for its method', () => {
    expect(
      moneyIn([
        entry({ account: 'cash', amount: 50_000 }),
        entry({ kind: 'refund_paid', account: 'account:qris', amount: 150_000 }),
      ]),
    ).toEqual({
      methods: [{ account: 'cash', amount: 50_000 }],
      refunded: 150_000,
      total: -100_000,
    });
  });
});

describe('counts', () => {
  test('only the latest count is left to settle: it finds an earlier difference again', () => {
    const short = count({ id: 'short', difference: -10_000, countedAt: 1 });
    const again = count({ id: 'again', difference: -10_000, countedAt: 2 });
    expect(differenceToSettle([again, short])?.id).toBe('again');
    expect(differenceToSettle([count({ id: 'exact', countedAt: 3 }), again, short])).toBeNull();
    expect(differenceToSettle([{ ...again, settled: -10_000 }])).toBeNull();
    expect(differenceToSettle([])).toBeNull();
  });

  test('a difference being settled follows the drawer as it syncs, and closes once overtaken', () => {
    const opened = count({ id: 'c', difference: -10_000, countedAt: 1 });
    // A payment from before the count synced while the owner read: the difference moved.
    const moved = { ...opened, expected: opened.expected - 4_000, difference: -6_000 };
    expect(settleState([moved], opened)).toEqual({ live: moved, open: true });
    // Not read yet: the count as it was opened.
    expect(settleState(null, opened)).toEqual({ live: opened, open: true });
    const newer = count({ id: 'n', difference: -1_000, countedAt: 2 });
    expect(settleState([newer, moved], opened).open).toBe(false);
    expect(settleState([{ ...moved, settled: -6_000 }], opened).open).toBe(false);
  });

  test("today's count is one made since the store's midnight (WIT), whatever the device's zone", () => {
    // 28/10 18:00 WIT is 09:00 UTC; the store day began at 27/10 15:00 UTC.
    const now = Date.UTC(2026, 9, 28, 9, 0);
    expect(dayStart(now)).toBe(Date.UTC(2026, 9, 27, 15, 0));
    // 23:30 WIT on the 27th: yesterday in the store, though it is the 27th in UTC too.
    const yesterday = count({ id: 'y', countedAt: Date.UTC(2026, 9, 27, 14, 30) });
    expect(drawerState({ counts: [yesterday], movedAt: null }, now).kind).toBe('unopened');
    // 00:30 WIT on the 28th is still the 27th in UTC, and today in the store.
    const today = count({ id: 't', countedAt: Date.UTC(2026, 9, 27, 15, 30) });
    expect(drawerState({ counts: [today, yesterday], movedAt: null }, now)).toEqual({
      kind: 'closed',
      at: today.countedAt,
    });
  });
});

test('open balances split into what customers owe and what the store owes back', () => {
  const row = (documentId: string, balance: number): OpenBalanceRow => ({
    documentKind: 'repair.ticket',
    documentId,
    documentLabel: documentId,
    balance,
    since: 0,
    awaiting: null,
  });
  const { owed, owedBack } = splitOpenBalances([row('a', 250_000), row('b', -100_000)]);
  expect(owed.map((r) => r.documentId)).toEqual(['a']);
  expect(owedBack.map((r) => r.documentId)).toEqual(['b']);
});

test('nobody takes more cash out of the drawer than the book says is in it', () => {
  const move = (kind: 'withdrawal' | 'float', amount: number, drawer: number | null) =>
    cashMoveCheck({ kind, account: null, amount, reason: 'Setor', accounts: [], drawer });
  expect(move('withdrawal', 700_000, 700_000).missing).toBeNull();
  expect(move('withdrawal', 900_000, 700_000)).toMatchObject({
    missing: 'money.move.aboveDrawer',
    missingValues: { amount: formatMoney(700_000) },
  });
  // A drawer the book already has short reads as empty, never as a minus amount.
  expect(move('withdrawal', 1, -5_000).missingValues).toEqual({ amount: formatMoney(0) });
  // Change money put in is never limited, and nothing is judged before the drawer has loaded.
  expect(move('float', 900_000, 0).missing).toBeNull();
  expect(move('withdrawal', 900_000, null).missing).toBeNull();
});

test("the drawer's moves include an owner's correction, signed as it changed the drawer", () => {
  const moves = drawerMoves(
    [
      entry({ id: 'out', kind: 'cash_moved', subKind: 'expense', account: null, amount: 20_000 }),
      entry({ id: 'in', kind: 'cash_moved', subKind: 'float', account: null, amount: 50_000 }),
      entry({ id: 'fix', kind: 'cash_adjusted', account: null, amount: -5_000 }),
      entry({ id: 'paid', account: 'cash', amount: 100_000 }),
    ],
    'cash',
    C,
  );
  expect(moves.map((m) => [m.entry.id, m.label, m.delta])).toEqual([
    ['out', 'money.moveKind.expense', -20_000],
    ['in', 'money.moveKind.float', 50_000],
    ['fix', 'money.kas.adjusted', -5_000],
  ]);
});

test("a cancelled move leaves today's moves, as it left the drawer's figure, and history keeps it", () => {
  const cancelled = entry({
    id: 'cancelled',
    kind: 'cash_moved',
    subKind: 'expense',
    account: null,
    amount: 20_000,
    voidedAt: 5,
    voidReason: 'Salah catat',
  });
  const kasbon = entry({ id: 'kasbon', kind: 'kasbon_granted', account: 'cash', voidedAt: 5 });
  const kept = entry({ id: 'kept', kind: 'cash_moved', subKind: 'float', account: null });
  expect(drawerMoves([cancelled, kasbon, kept], 'cash', C).map((m) => m.entry.id)).toEqual([
    'kept',
  ]);
  const line = historyLine(cancelled, [], [], C);
  expect(line.label).toBe('money.moveKind.expense');
  expect(line.amount).toBe(formatMoney(-20_000));
  expect(line.voided).toBe(true);
});

describe('several drawers', () => {
  beforeAll(() => {
    initI18n({ locale: 'id' });
    registerMoneyCatalog({ id: idCatalog, en: enCatalog });
  });
  const main = {
    ref: 'cash',
    name: null,
    main: true,
    roleIds: [],
    active: true,
    usable: true,
  };
  const accessories = {
    ref: 'account:a',
    name: 'Laci aksesoris',
    main: false,
    roleIds: ['role-manager'],
    active: true,
    usable: true,
  };

  test('each drawer reads its own moves, and a transfer from both sides', () => {
    const entries = [
      entry({
        id: 'float',
        kind: 'cash_moved',
        subKind: 'float',
        account: null,
        amount: 50_000,
        drawer: 'cash',
      }),
      entry({
        id: 'other',
        kind: 'cash_moved',
        subKind: 'expense',
        account: null,
        amount: 5_000,
        drawer: 'account:a',
      }),
      entry({
        id: 'move',
        kind: 'cash_moved',
        subKind: 'transfer',
        account: 'account:a',
        amount: 20_000,
        drawer: 'cash',
      }),
    ];
    expect(drawerMoves(entries, 'cash', C).map((m) => [m.entry.id, m.label, m.delta])).toEqual([
      ['float', 'money.moveKind.float', 50_000],
      ['move', 'money.moveKind.transferOut', -20_000],
    ]);
    expect(drawerMoves(entries, 'account:a', C).map((m) => [m.entry.id, m.label, m.delta])).toEqual(
      [
        ['other', 'money.moveKind.expense', -5_000],
        ['move', 'money.moveKind.transferIn', 20_000],
      ],
    );
    // On the board each side names the other drawer.
    const drawers = [main, accessories];
    const about = (drawer: string) =>
      drawerMoves(entries, drawer, C, drawers).find((m) => m.entry.id === 'move')?.about;
    expect(about('cash')).toBe('Laci aksesoris');
    expect(about('account:a')).toBe('Laci utama');
  });

  test("a drawer's board counts only the cash taken into it where the store keeps several", () => {
    const today = [
      entry({ account: 'cash', amount: 100_000 }),
      entry({ account: 'account:a', amount: 40_000 }),
      entry({ account: 'account:qris', amount: 300_000 }),
    ];
    expect(moneyIn(today, takenInto('account:a', [main, accessories])).methods).toEqual([
      { account: 'account:a', amount: 40_000 },
    ]);
    expect(moneyIn(today, takenInto('cash', [main, accessories])).total).toBe(100_000);
    // One drawer: its board is the whole store's takings, QRIS too.
    expect(moneyIn(today, takenInto('cash', [main])).total).toBe(440_000);
  });

  test('cash names its drawer only where the store keeps more than one', () => {
    expect(accountLabel('cash', [], [main])).toBe('Tunai');
    expect(accountLabel('cash', [], [main, accessories])).toBe('Tunai · Laci utama');
    expect(accountLabel('account:a', [], [main, accessories])).toBe('Tunai · Laci aksesoris');
    // A drawer since switched off, with only the main one left, is still cash, never its id.
    expect(accountLabel('account:a', [], [main, { ...accessories, active: false }])).toBe(
      'Tunai · Laci aksesoris',
    );
    expect(accountLabel('account:a', [], [accessories])).toBe('Tunai');
  });

  test('the device takes cash into its remembered drawer, while this person may use it', () => {
    expect(pickDrawer([main, accessories], 'account:a')?.ref).toBe('account:a');
    expect(pickDrawer([main, { ...accessories, usable: false }], 'account:a')?.ref).toBe('cash');
    expect(pickDrawer([main, accessories], null)?.ref).toBe('cash');
    expect(pickDrawer([{ ...main, usable: false }], 'cash')).toBeNull();
  });

  test('a remembered drawer is read once, and a choice is kept', async () => {
    const saved: string[] = [];
    const choice = createDrawerChoice({
      read: () => Promise.resolve('account:a'),
      write: (drawer) => {
        saved.push(drawer);
        return Promise.resolve();
      },
    });
    expect(choice.current()).toBeUndefined();
    let told = 0;
    choice.subscribe(() => (told += 1));
    await choice.choose('cash');
    expect(choice.current()).toBe('cash');
    expect(saved).toEqual(['cash']);
    expect(told).toBeGreaterThanOrEqual(2);
  });
});

describe('a cost above the store limit', () => {
  test("says the day's running total against the limit", () => {
    const ask = { asking: true, mayAsk: true, limit: 500_000, today: 250_000 };
    const base = { kind: 'expense' as const, amount: 800_000, missing: null, ask, leaves: null };
    expect(cashMoveHint({ ...base, blocked: false })).toBe(
      'Dengan ini, total Anda hari ini Rp\u00A01.050.000. Batasnya Rp\u00A0500.000.',
    );
    expect(cashMoveHint({ ...base, blocked: true })).toBe(
      'Dengan ini, total Anda hari ini Rp\u00A01.050.000. Batasnya Rp\u00A0500.000. Minta pemilik mencatatnya.',
    );
    expect(
      cashMoveHint({ ...base, ask: { ...ask, asking: false }, blocked: false }),
    ).toBeUndefined();
    const leaves = 'Keluar dari BCA';
    expect(cashMoveHint({ ...base, ask: { ...ask, asking: false }, blocked: false, leaves })).toBe(
      leaves,
    );
  });
});

describe('a count settled', () => {
  test('reads what should be there, the final count, then the difference, coloured by its sign', () => {
    const sum = settleSum({
      expected: 200_000,
      counted: 190_000,
      difference: -10_000,
      firstCounted: 170_000,
      opening: 0,
    });
    expect(sum.lines.map((line) => line.label)).toEqual([
      'Seharusnya di laci',
      'Hitungan akhir',
      'Selisih',
    ]);
    expect(sum.lines[2]).toMatchObject({
      value: 'Kurang Rp\u00A010.000',
      tone: 'danger',
      strong: true,
    });
    // The first figure is apart from the sum, labelled, and never splits.
    expect(sum.firstCount).toBe('Hitungan\u00A0pertama\u00A0Rp\u00A0170.000');
    const over = settleSum({
      expected: 100_000,
      counted: 102_000,
      difference: 2_000,
      firstCounted: null,
      opening: 0,
    });
    expect(over.lines[1]!.label).toBe('Uang di laci');
    expect(over.lines[2]!.tone).toBe('text');
    expect(over.firstCount).toBeNull();
  });
});

describe("a record's facts on one line", () => {
  test('keep a name and a time whole, let a long reason wrap, and never start a line on a dot', () => {
    const reason = 'Uang kecil di laci belakang toko';
    expect(reason.length).toBeGreaterThan(WHOLE_FACT_MAX);
    expect(factsLine(['03.00', reason, null, 'Siti Rahayu'])).toBe(
      `03.00\u00A0· ${reason}\u00A0· Siti\u00A0Rahayu`,
    );
  });
});

describe('history', () => {
  beforeAll(() => {
    initI18n({ locale: 'id' });
    registerMoneyCatalog({ id: idCatalog, en: enCatalog });
  });

  const qris: PaymentAccountRow = {
    id: 'q',
    kind: 'qris',
    name: 'QRIS BCA',
    active: false,
    central: false,
    storeIds: [],
  };

  test('Metode: a record goes through its method or drawer, never a ledger account', () => {
    expect(historyPlaces(entry({ account: 'account:q' }))).toEqual(['account:q']);
    // A move out of the accessories drawer into the main one goes through both.
    expect(
      historyPlaces(entry({ kind: 'cash_moved', account: 'cash', drawer: 'account:acc' })),
    ).toEqual(['cash', 'account:acc']);
    expect(historyPlaces(entry({ kind: 'cash_counted', account: null, drawer: 'cash' }))).toEqual([
      'cash',
    ]);
    // Between two bank accounts: found under either.
    expect(historyPlaces({ account: 'account:q', drawer: null, toAccount: 'account:b' })).toEqual([
      'account:q',
      'account:b',
    ]);
    expect(historyPlaces(entry({ kind: 'charge_reduced', account: 'service_revenue' }))).toEqual(
      [],
    );
  });

  test('Metode offers the drawers first, then each account, by the names Riwayat uses', () => {
    const drawers: DrawerRow[] = [
      {
        ref: 'cash',
        name: null,
        main: true,
        roleIds: [],
        active: true,
        usable: true,
      },
      {
        ref: 'account:acc',
        name: 'Laci aksesoris',
        main: false,
        roleIds: [],
        active: true,
        usable: true,
      },
    ];
    expect(
      historyPlaceOptions(
        [
          entry({ account: 'account:q' }),
          entry({ kind: 'cash_moved', account: null, drawer: 'account:acc' }),
          entry({ account: 'cash' }),
        ],
        [qris],
        drawers,
      ),
    ).toEqual([
      { value: 'account:acc', label: 'Tunai · Laci aksesoris' },
      { value: 'cash', label: 'Tunai · Laci utama' },
      { value: 'account:q', label: 'QRIS BCA' },
    ]);
  });

  test('a payment names its servisan and method, even one switched off since', () => {
    const line = historyLine(entry({ account: 'account:q', amount: 150_000 }), [qris], [], C);
    expect(line).toEqual({
      label: 'money.opType.paymentReceived',
      details: ['B7B-0001', 'QRIS BCA'],
      difference: null,
      firstCount: null,
      amount: formatMoney(150_000),
      signed: 150_000,
      neutral: false,
      voided: false,
    });
  });

  test('kasbon taken off pay or written off reads as such, plain, and is no money in', () => {
    const fromPay = entry({ kind: 'kasbon_settled', account: 'salaries', amount: 500_000 });
    const writtenOff = entry({ kind: 'kasbon_settled', account: 'expense', amount: 200_000 });
    expect(historyLine(fromPay, [qris], [], C)).toMatchObject({
      label: 'money.kas.kasbonSettled',
      details: ['B7B-0001', 'Dipotong dari gaji'],
      amount: formatMoney(500_000),
      neutral: true,
    });
    expect(historyLine(writtenOff, [qris], [], C).details).toContain('Dihapus pemilik');
    expect(historyLine(writtenOff, [qris], [], C).neutral).toBe(true);
    // Paid back in cash is money in the drawer, as before.
    const inCash = entry({ kind: 'kasbon_settled', account: 'cash', amount: 100_000 });
    expect(historyLine(inCash, [qris], [], C).neutral).toBe(false);
    // Never counted as money in, never as a drawer move.
    expect(moneyIn([fromPay, writtenOff]).total).toBe(0);
    expect(drawerMoves([fromPay, writtenOff], 'cash', C)).toEqual([]);
  });

  test('a cancelled record says who cancelled it and why', () => {
    const voided = { voidedAt: 5, voidedBy: 'u9', voidReason: 'Salah metode' };
    const named = entry({ account: 'cash', ...voided, voidedByName: 'Budi' });
    expect(historyLine(named, [], [], C).details).toContain('Dibatalkan oleh Budi: Salah metode');
    // Someone this device does not know: the reason alone, as the title says it is cancelled.
    const unknown = entry({ account: 'cash', ...voided, voidedByName: null });
    expect(historyLine(unknown, [], [], C).details).toContain('Salah metode');
  });

  test('a record that can no longer be cancelled says why, to whoever could have', () => {
    const owner = voidAbilities(
      () => true,
      () => null,
    );
    const nobody = voidAbilities(
      () => false,
      () => null,
    );
    const locked = entry({ kind: 'cash_moved', subKind: 'expense', voidLock: 'laterCountSettled' });
    expect(voidable(locked, owner)).toBe(false);
    expect(voidLockText(locked, owner)).toMatch(/^Hitungan kas berikutnya sudah beres/);
    expect(voidLockText(locked, nobody)).toBeNull();
    expect(voidLockText({ ...locked, voidLock: null }, owner)).toBeNull();
  });

  test('an account this device does not know never reads as its id', () => {
    const line = historyLine(entry({ account: 'account:gone', amount: 1 }), [], [], C);
    expect(line.details).toContain('Akun lain');
    expect(line.details.join(' ')).not.toContain('account:');
  });

  test('money that left the drawer or the bill reads negative', () => {
    const expense = historyLine(
      entry({
        kind: 'cash_moved',
        subKind: 'expense',
        account: null,
        amount: 25_000,
        reason: 'Bensin',
        documentLabel: null,
      }),
      [],
      [],
      C,
    );
    expect(expense.label).toBe('money.moveKind.expense');
    // A cost names its category, "Lainnya" when none was picked.
    expect(expense.details).toEqual(['Lainnya', 'Bensin']);
    // Saved from a form Tanya AI filled: the line says so after who saved it.
    const drafted = historyLine(
      entry({
        kind: 'cash_moved',
        subKind: 'expense',
        amount: 350_000,
        reason: 'Token listrik',
        createdByName: 'Siti',
        aiDrafted: true,
      }),
      [],
      [],
      C,
    );
    expect(drafted.details.slice(-2)).toEqual(['Siti', 'Diisi Tanya AI']);
    // One minus sign everywhere: the one formatMoney writes (round 2 QA, F14).
    expect(expense.amount).toBe('\u2212Rp\u00A025.000');
    expect(expense.amount).toBe(formatMoney(-25_000));
    const refund = historyLine(
      entry({ kind: 'refund_paid', amount: 20_000, reason: 'Batal' }),
      [],
      [],
      C,
    );
    expect(refund.amount).toBe('\u2212Rp\u00A020.000');
    expect(refund.details).toContain('Batal');
    // A handover refund is saved as a code, and older ones in fixed English: both read localized.
    for (const reason of ['handover_refund', 'Returned at handover']) {
      const handover = historyLine(entry({ kind: 'refund_paid', amount: 1, reason }), [], [], C);
      expect(handover.details).toContain('Uang dikembalikan saat HP diambil');
      expect(handover.details).not.toContain(reason);
    }
    const short = historyLine(
      entry({ kind: 'cash_adjusted', account: null, amount: -5_000 }),
      [],
      [],
      C,
    );
    expect(short.label).toBe('money.kas.adjusted');
    expect(short.amount).toBe('\u2212Rp\u00A05.000');
  });

  test('each record says who recorded it, last', () => {
    const line = historyLine(
      entry({ account: 'account:q', createdByName: 'Dewi' }),
      [qris],
      [],
      C,
      'Yakobus',
    );
    expect(line.details).toEqual(['Yakobus', 'B7B-0001', 'QRIS BCA', 'Dewi']);
  });

  test('a count counted again shows the first checked figure for the owner', () => {
    const line = historyLine(
      entry({
        kind: 'cash_counted',
        amount: 98_000,
        firstCounted: 90_000,
        createdByName: 'Dewi',
        documentLabel: null,
      }),
      [],
      [],
      C,
    );
    expect(line.details).toEqual(['Dewi']);
    // On a line of its own, labelled and kept whole, so it never reads as part of the sum.
    expect(line.firstCount).toBe('Hitungan\u00A0pertama\u00A0Rp\u00A090.000');
  });

  test('the bill recorded at handover is not money that moved, so Riwayat leaves it out', () => {
    expect(inHistory(entry({ kind: 'charge_recorded' }))).toBe(false);
    for (const kind of [
      'charge_reduced',
      'payment_received',
      'refund_paid',
      'cash_moved',
      'cash_counted',
      'cash_adjusted',
    ] as const) {
      expect(inHistory(entry({ kind }))).toBe(true);
    }
  });

  test('a return on a cash sale reads as one sum out: the bill made smaller moved no money', () => {
    const reduced = historyLine(entry({ kind: 'charge_reduced', amount: 75_000 }), [], [], C);
    expect(reduced).toMatchObject({ neutral: true, signed: 75_000 });
    expect(reduced.amount).not.toContain('−');
    const refund = historyLine(entry({ kind: 'refund_paid', amount: 75_000 }), [], [], C);
    expect(refund).toMatchObject({ neutral: false, signed: -75_000 });
  });

  test('an empty day says today may still get some, a past day that it had none', () => {
    const today = dayStart(Date.now());
    expect(historyEmptyKey(today, today)).toBe('money.history.none');
    expect(historyEmptyKey(shiftDay(today, -1), today)).toBe('money.history.noneDay');
  });

  test('a cancelled payment keeps its customer, servisan and method, and says why', () => {
    const line = historyLine(
      entry({ account: 'account:q', amount: 150_000, voidedAt: 5, voidReason: 'Salah metode' }),
      [qris],
      [],
      C,
      'Yulianus Wenda',
    );
    expect(line.details).toEqual(['Yulianus Wenda', 'B7B-0001', 'QRIS BCA', 'Salah metode']);
    // Its title says it was cancelled, so the reason stands alone.
    expect(line.label).toBe('money.opType.paymentVoided');
  });

  test('a cancelled cost keeps what it was for beside why it was cancelled', () => {
    const line = historyLine(
      entry({
        kind: 'cash_moved',
        subKind: 'expense',
        account: null,
        documentLabel: null,
        amount: 20_000,
        reason: 'Beli galon',
        category: 'meals',
        voidedAt: 5,
        voidReason: 'Salah catat',
      }),
      [],
      [],
      C,
    );
    expect(line.details).toEqual(['Makan & minum', 'Beli galon', 'Dibatalkan: Salah catat']);
  });

  test('the cancel screen names the kind, both drawers and the note of a move', () => {
    const box = (ref: string, name: string | null): DrawerRow => ({
      ref,
      name,
      main: name === null,
      roleIds: [],
      active: true,
      usable: true,
    });
    const moved = entry({
      kind: 'cash_moved',
      subKind: 'transfer',
      account: 'account:acc',
      drawer: 'cash',
      documentLabel: null,
      amount: 20_000,
      reason: 'Uang kecil',
    });
    const read = {
      accounts: [],
      drawers: [box('cash', null), box('account:acc', 'Laci aksesoris')],
      categories: C,
      customer: null,
    };
    const facts = recordFacts(moved, read, 'money.kas.adjusted').replace(/\u00A0/g, ' ');
    expect(facts).toMatch(/^Pindah ke laci · /);
    expect(facts).toContain('Laci utama ke Laci aksesoris');
    expect(facts).toContain('Uang kecil');
    expect(facts).not.toContain('Akun lain');
  });

  test('a cost through a bank account names that account, and is cancelled as money in the bank', () => {
    const drawer = (ref: string, name: string | null): DrawerRow => ({
      ref,
      name,
      main: name === null,
      roleIds: [],
      active: true,
      usable: true,
    });
    const bri = {
      id: 'bri',
      kind: 'transfer',
      name: 'BRI toko',
      active: true,
    } as unknown as PaymentAccountRow;
    const cost = (from: string) =>
      entry({
        kind: 'cash_moved',
        subKind: 'expense',
        account: null,
        drawer: from,
        documentLabel: null,
        amount: 450_000,
        reason: 'Wifi bulan ini',
      });
    const one = [drawer('cash', null)];
    expect(historyLine(cost('account:bri'), [bri], one, C).details).toContain('BRI toko');
    expect(voidKind(cost('account:bri'), one).explain).toBe('money.void.bankExplain');
    // Out of a drawer, the main one or another, it is the drawer's cash that is counted again.
    expect(voidKind(cost('cash'), one).explain).toBe('money.void.cashExplain');
    const two = [...one, drawer('account:box', 'Laci aksesoris')];
    expect(voidKind(cost('account:box'), two).explain).toBe('money.void.cashExplain');
  });

  test('a cancelled payment is named as one while it is only being read', () => {
    expect(recordTitle(entry({}))).toBe('money.opType.paymentReceived');
    expect(recordTitle(entry({ voidedAt: 5 }))).toBe('money.opType.paymentVoided');
  });

  test("the day before and after start at the store's midnight (WIT)", () => {
    const day = Date.UTC(2026, 9, 27, 15, 0);
    expect(shiftDay(day, -1)).toBe(Date.UTC(2026, 9, 26, 15, 0));
    expect(shiftDay(day, 1)).toBe(Date.UTC(2026, 9, 28, 15, 0));
    // From any moment of the day, not only its start.
    expect(shiftDay(day + 5 * 3_600_000, 1)).toBe(Date.UTC(2026, 9, 28, 15, 0));
  });

  test('a payment or a cash move still standing can be cancelled, each by whoever may', () => {
    const owner = { payments: true, askPayments: false, cashMoves: true, bankMoves: true };
    expect(voidable(entry({}), owner)).toBe(true);
    const voided = entry({ voidedAt: 5, voidReason: 'Salah metode' });
    expect(voidable(voided, owner)).toBe(false);
    expect(historyLine(voided, [], [], C).voided).toBe(true);
    expect(voidable(entry({ kind: 'refund_paid' }), owner)).toBe(false);
    expect(voidable(entry({ kind: 'charge_recorded' }), owner)).toBe(false);
    expect(voidable(entry({ kind: 'cash_counted' }), owner)).toBe(false);
    const move = entry({ kind: 'cash_moved', subKind: 'float' });
    expect(voidable(move, owner)).toBe(true);
    // Not once a later count of its drawer was settled: the rule refuses it (cashMoveLock).
    expect(voidable({ ...move, voidLock: 'laterCountSettled' }, owner)).toBe(false);
    // A manager may cancel a payment within limits, but settling the drawer is the owner's.
    expect(voidable(move, { ...owner, askPayments: true, cashMoves: false })).toBe(false);
    expect(voidKind(move).command).toBe('voidCashMove');
    // A payment whose money went back, or a deposit already spent, stays (paymentVoidLock).
    expect(
      voidable({ ...entry({ kind: 'payment_received' }), voidLock: 'depositSpent' }, owner),
    ).toBe(false);
  });

  test('a payment stays once its money went back or its deposit was spent', () => {
    const none = {
      refunded: 0,
      paidIn: 100,
      refundedThrough: 0,
      paidInThrough: 100,
      byExchange: false,
    };
    expect(paymentVoidLock(60, { ...none, depositLeft: null })).toBeNull();
    expect(paymentVoidLock(60, { ...none, refunded: 50, depositLeft: null })).toBe(
      'paymentRefunded',
    );
    expect(
      paymentVoidLock(60, { ...none, refundedThrough: 30, paidInThrough: 60, depositLeft: null }),
    ).toBe('paymentRefunded');
    expect(paymentVoidLock(60, { ...none, depositLeft: 60 })).toBeNull();
    expect(paymentVoidLock(60, { ...none, depositLeft: 59 })).toBe('depositSpent');
    // Goods brought back stand behind it: only the sale's own cancel or return undoes it.
    expect(paymentVoidLock(60, { ...none, byExchange: true, depositLeft: null })).toBe(
      'paidByExchange',
    );
  });

  test('money out of a bank account names both ends, and is an owner’s to cancel', () => {
    const accounts = [
      { id: 'a', kind: 'transfer', name: 'BCA' },
      { id: 'b', kind: 'transfer', name: 'BRI' },
    ] as unknown as readonly PaymentAccountRow[];
    const taken = entry({
      kind: 'cash_moved',
      subKind: 'from_bank',
      account: 'account:a',
      amount: 9,
    });
    const moved = entry({
      kind: 'bank_moved' as MoneyEntryRow['kind'],
      account: 'account:a',
      toAccount: 'account:b',
    });
    expect(bankRoute(taken, accounts, [])).toBe('BCA ke Laci utama');
    expect(bankRoute(moved, accounts, [])).toBe('BCA ke BRI');
    expect(bankRoute(entry({ kind: 'payment_received' }), accounts, [])).toBeNull();
    expect(drawerMoves([taken], 'cash', C, [], accounts)).toMatchObject([
      { about: 'BCA', delta: 9 },
    ]);
    const settler = { payments: false, askPayments: false, cashMoves: true };
    expect([taken, moved].map((e) => voidable(e, { ...settler, bankMoves: false }))).toEqual([
      false,
      false,
    ]);
    expect([taken, moved].map((e) => voidable(e, { ...settler, bankMoves: true }))).toEqual([
      true,
      true,
    ]);
    expect([taken, moved].map((e) => voidKind(e).command)).toEqual([
      'voidCashMove',
      'voidBankMove',
    ]);
    // Money brought into the drawer leaves its count when cancelled; between two banks nothing does.
    expect([taken, moved].map((e) => voidKind(e).explain)).toEqual([
      'money.void.cashExplain',
      'money.void.bankExplain',
    ]);
  });

  test('a void limit of 0 cancels no payment, the same as not holding it', () => {
    const holds = (id: string) => id === MONEY_PERMISSION.voidPayment;
    expect(voidAbilities(holds, () => 100_000)).toEqual({
      payments: true,
      askPayments: false,
      cashMoves: false,
      bankMoves: false,
    });
    expect(voidAbilities(holds, () => 0).payments).toBe(false);
    expect(voidAbilities(holds, () => null).payments).toBe(true);
    // Still offered to ask an owner instead, as the void step allows.
    const zero = voidAbilities(holds, () => 0, true);
    expect(zero.askPayments).toBe(true);
    expect(voidable(entry({ documentId: 'doc-1' }), zero)).toBe(true);
    expect(voidable(entry({ documentId: null }), zero)).toBe(false);
    expect(voidKind(entry({})).command).toBe('voidPayment');
    // A Titipan is money the store holds: cancelling it lowers that, it does not raise a bill.
    expect(voidKind(entry({ documentKind: 'customer_deposit' })).explain).toBe(
      'money.void.depositExplain',
    );
  });
});

describe('payment methods', () => {
  beforeAll(() => {
    initI18n({ locale: 'id' });
    registerMoneyCatalog({ id: idCatalog, en: enCatalog });
  });

  const stores = [
    { id: 's1', name: 'Bolusi Jayapura' },
    { id: 's2', name: 'Bolusi Sorong' },
  ];
  const method = (overrides: Partial<PaymentAccountRow>): PaymentAccountRow => ({
    id: 'm',
    kind: 'qris',
    name: 'QRIS Pusat',
    active: true,
    central: true,
    storeIds: [],
    ...overrides,
  });

  test('a head-office method names the stores it is for, or says every store', () => {
    expect(methodStores(method({}), stores)).toBe('Semua toko');
    expect(methodStores(method({ storeIds: ['s2', 's1'] }), stores)).toBe(
      'Bolusi Sorong, Bolusi Jayapura',
    );
    // A store this device has not heard of yet: the count, not a list missing one.
    expect(methodStores(method({ storeIds: ['s1', 'gone'] }), stores)).toBe('2 toko');
  });

  test("the list's line: kind, where it is used, and whether it is switched off", () => {
    expect(methodSummary(method({ storeIds: ['s2'], active: false }), stores, null)).toBe(
      'QRIS · Bolusi Sorong · Nonaktif',
    );
    const edc = method({ central: false, kind: 'edc' });
    expect(methodSummary(edc, stores, null)).toBe('EDC');
    const fees = (percent: number) =>
      new Map([[edc.id, { accountId: edc.id, percent, freeUpTo: 0, from: '2026-12-01' }]]);
    expect(methodSummary(edc, stores, fees(70))).toBe('EDC · Biaya bank 0,7%');
    expect(methodSummary(edc, stores, fees(0))).toBe('EDC · Tanpa biaya bank');
    expect(methodSummary(edc, stores, new Map())).toBe('EDC · Biaya bank belum diatur');
  });
});

describe('the blind count', () => {
  test('owners and managers see the drawer up front; the counter and technicians count blind', () => {
    const holding = (ids: string[]) => (id: string) => ids.includes(id);
    expect(seesExpected(holding(['money.adjust_cash']), () => 0)).toBe(true);
    expect(seesExpected(holding(['money.void_payment']), () => null)).toBe(true);
    // A void limit of 0 cancels nothing, so it is not oversight of the drawer.
    expect(seesExpected(holding(['money.void_payment']), () => 0)).toBe(false);
    expect(seesExpected(holding(['money.count_cash', 'money.move_cash']), () => null)).toBe(false);
  });

  test('seen up front, the difference shows as it is typed and it saves', () => {
    const view = cashCountView({ ...NEW_CASH_COUNT, counted: '95000' }, 100_000, false);
    expect(view).toMatchObject({ expected: 100_000, difference: -5_000, next: 'save' });
    expect(view.mayRecount).toBe(false);
  });

  test('blind, the figure never shows: a check says only exact or off, and off may be redone once', () => {
    const typed = { ...NEW_CASH_COUNT, counted: '95000' };
    expect(cashCountView(typed, 100_000, true)).toMatchObject({
      expected: null,
      difference: null,
      outcome: null,
      next: 'check',
      locked: false,
    });
    const checked = cashCountView({ ...typed, checked: true }, 100_000, true);
    expect(checked).toMatchObject({ expected: null, difference: null, outcome: 'off' });
    expect(checked.next).toBe('save');
    expect(checked).toMatchObject({ locked: true, mayRecount: true });
    const again = recountCash({ ...typed, checked: true });
    expect(cashCountView(again, 100_000, true)).toMatchObject({
      expected: null,
      next: 'check',
    });
    expect(
      cashCountView({ ...again, counted: '95000', checked: true }, 100_000, true).mayRecount,
    ).toBe(false);
    // Right the first time: nothing to redo.
    expect(
      cashCountView({ ...typed, counted: '100000', checked: true }, 100_000, true),
    ).toMatchObject({ mayRecount: false, outcome: 'exact', expected: null });
    // Whoever sees the figure up front gets no verdict beside it.
    expect(cashCountView(typed, 100_000, false).outcome).toBeNull();
  });

  test('counted again, the check saved at Cek stays on the form for the count saved next', () => {
    const check = { id: 'k', counted: 95_000, at: 0 };
    const first = { ...NEW_CASH_COUNT, counted: '95000', checked: true, check };
    expect(NEW_CASH_COUNT.check).toBeNull();
    expect(recountCash(first)).toEqual({ counted: '', checked: false, recounted: true, check });
    // The recount names the check and keeps its figure where it differs.
    expect(countToSave(recountCash(first), 100_000, '')).toEqual({
      checkedCount: 'k',
      firstCounted: 95_000,
    });
    // Not counted again: the difference explained, under the check's own figure.
    expect(countToSave(first, 95_000, 'Uang kembalian salah')).toEqual({
      checkedCount: 'k',
      firstCounted: null,
    });
    // A check that came out right with nothing typed beside it is already the count.
    expect(countToSave({ ...first, counted: '100000' }, 95_000, '')).toBeNull();
    // Seen up front, no check: one count, saved as it is.
    expect(countToSave({ ...NEW_CASH_COUNT, counted: '95000' }, 95_000, 'x')).toEqual({
      checkedCount: null,
      firstCounted: null,
    });
  });

  test('a check left open today opens again as checked, so leaving the form hides nothing', () => {
    // 28/10 18:00 WIT.
    const now = Date.UTC(2026, 9, 28, 9, 0);
    const open = count({ id: 'k', counted: 0, difference: -500_000, countedAt: now - 60_000 });
    const seeing = { userId: 'u', blind: false, shift: 'close' } as const;
    expect(resumeCount([open], now, seeing)).toEqual({
      counted: '0',
      checked: true,
      recounted: false,
      check: { id: 'k', counted: 0, at: now - 60_000 },
    });
    // Its figure is locked and it reads as off; it may be counted again once.
    expect(cashCountView(resumeCount([open], now, seeing)!, 500_000, true)).toMatchObject({
      locked: true,
      outcome: 'off',
      difference: null,
      mayRecount: true,
    });
    // Nothing to take up: a right check, one explained, settled, followed, a recount, yesterday's.
    expect(resumeCount([{ ...open, difference: 0 }], now, seeing)).toBeNull();
    expect(resumeCount([{ ...open, note: 'Kurang' }], now, seeing)).toBeNull();
    expect(resumeCount([{ ...open, settled: -500_000 }], now, seeing)).toBeNull();
    expect(
      resumeCount([count({ id: 'f', checkedCount: 'k', difference: -1 }), open], now, seeing),
    ).toBeNull();
    expect(resumeCount([{ ...open, firstCounted: 1 }], now, seeing)).toBeNull();
    expect(
      resumeCount([{ ...open, countedAt: Date.UTC(2026, 9, 27, 14, 0) }], now, seeing),
    ).toBeNull();
    expect(resumeCount([], now, seeing)).toBeNull();
    // Even on its counter's device, it moved only when a change made before it synced later:
    // nobody saw it off, so nothing is taken up. Off there too, it is.
    expect(resumeCount([{ ...open, expectedSeen: 0 }], now, seeing)).toBeNull();
    expect(resumeCount([{ ...open, expectedSeen: 480_000 }], now, seeing)).not.toBeNull();
    // Its own counter counting blind takes it up whatever its note; a colleague does not.
    const noted = { ...open, note: 'Kurang' };
    expect(resumeCount([noted], now, { userId: 'u', blind: true, shift: 'close' })).not.toBeNull();
    expect(resumeCount([noted], now, { userId: 'v', blind: true, shift: 'close' })).toBeNull();
  });

  test('the figure saved at the check says when it was counted, a recount does not yet', () => {
    const check = { id: 'k', counted: 95_000, at: 1_000 };
    const kept = { ...NEW_CASH_COUNT, counted: '95000', checked: true, check };
    expect(cashCountView(kept, 100_000, true).keptAt).toBe(1_000);
    // Before the check, a recount being typed or checked, and a count seen up front: nothing kept.
    expect(cashCountView({ ...kept, checked: false }, 100_000, true).keptAt).toBeNull();
    const again = { ...recountCash(kept), counted: '96000' };
    expect(cashCountView(again, 100_000, true).keptAt).toBeNull();
    expect(cashCountView({ ...again, checked: true }, 100_000, true).keptAt).toBeNull();
    expect(cashCountView({ ...kept, check: null }, 100_000, false).keptAt).toBeNull();
  });

  test('a check followed by its count is one closing in Riwayat, its difference for owners only', () => {
    const check = entry({ id: 'k', kind: 'cash_counted', amount: 0, countDifference: -200_000 });
    const final = entry({
      id: 'f',
      kind: 'cash_counted',
      amount: 2_000,
      firstCounted: 0,
      checkedCount: 'k',
      countDifference: -198_000,
    });
    const sale = entry({ id: 's', kind: 'payment_received', amount: 50_000 });
    expect(historyRecords([final, check, sale], true).map((row) => row.id)).toEqual(['f', 's']);
    // A check not followed yet stays: it is the drawer's count so far.
    expect(historyRecords([check, sale], true).map((row) => row.id)).toEqual(['k', 's']);
    // Whoever counts blind reads the count without how far off it was.
    const blind = historyRecords([final], false)[0]!;
    expect('countDifference' in blind).toBe(false);
    const line = historyLine(final, [], [], C);
    // The owner reads how far off it was on a line of its own, in danger colour, beside the first
    // figure checked; the facts line does not carry it.
    expect(line.difference).toEqual({ text: `Kurang ${formatMoney(198_000)}`, tone: 'danger' });
    expect(line.details).not.toContain(`Kurang ${formatMoney(198_000)}`);
    expect(line.firstCount).toBe(joinFactsWhole([`Hitungan pertama ${formatMoney(0)}`]));
    // Over reads in warning colour; exact stays among the facts.
    expect(historyLine({ ...final, countDifference: 3_000 }, [], [], C).difference).toEqual({
      text: `Lebih ${formatMoney(3_000)}`,
      tone: 'warning',
    });
    const exact = historyLine({ ...final, countDifference: 0 }, [], [], C);
    expect(exact.difference).toBeNull();
    expect(exact.details).toContain('Pas');
    // A count is a figure read off the drawer: drawn plain, never as money in.
    expect(line.neutral).toBe(true);
    expect(historyLine(blind, [], [], C).difference).toBeNull();
    expect(historyLine(blind, [], [], C).firstCount).toBe(line.firstCount);
  });

  test('a count that is off needs a reason once its difference shows, a right one does not', () => {
    const off = { ...NEW_CASH_COUNT, counted: '95000' };
    expect(cashCountView(off, 100_000, false).noteRequired).toBe(true);
    expect(cashCountView({ ...off, counted: '100000' }, 100_000, false).noteRequired).toBe(false);
    // Over is as off as under.
    expect(cashCountView({ ...off, counted: '105000' }, 100_000, false).noteRequired).toBe(true);
    // Blind, nothing is asked before the check, which would give the difference away.
    expect(cashCountView(off, 100_000, true).noteRequired).toBe(false);
    expect(cashCountView({ ...off, checked: true }, 100_000, true).noteRequired).toBe(true);
    // The drawer still loading: no difference known, nothing asked.
    expect(cashCountView(off, null, false).noteRequired).toBe(false);
  });

  test('the first count of a drawer reads what is over as its opening money, with no reason', () => {
    const typed = { ...NEW_CASH_COUNT, counted: '500000' };
    const start = (counts: CashCountRow[], untouched = false) =>
      countStart({ expected: 0, counts, untouched, movedAt: null });
    const first = start([]);
    expect(cashCountView(typed, 100_000, false, first)).toMatchObject({
      difference: 400_000,
      opening: 400_000,
      noteRequired: false,
    });
    // Short, it is an ordinary difference.
    expect(cashCountView(typed, 600_000, false, first)).toMatchObject({
      opening: 0,
      noteRequired: true,
    });
    // Blind, nothing tells that it is over, unless the drawer never held money here.
    expect(cashCountView({ ...typed, checked: true }, 100_000, true, first)).toMatchObject({
      outcome: 'off',
      opening: 0,
      noteRequired: true,
    });
    expect(cashCountView({ ...typed, checked: true }, 0, true, start([], true))).toMatchObject({
      outcome: 'opening',
      noteRequired: false,
      mayRecount: true,
    });
    // Counted before: only what that count already found over, until it was settled.
    const before = count({ difference: 300_000, opening: 300_000 });
    expect(cashCountView(typed, 100_000, false, start([before]))).toMatchObject({
      opening: 300_000,
      noteRequired: true,
    });
    const settled = start([{ ...before, settled: 300_000 }]);
    expect(cashCountView(typed, 100_000, false, settled).opening).toBe(0);
    expect(differenceText(400_000, 400_000)).toBe(`Uang awal ${formatMoney(400_000)}`);
    expect(differenceLine(400_000, 400_000)).toEqual({
      label: 'Uang awal laci',
      value: formatMoney(400_000),
    });
  });

  test('opening money is what every count since the first found over', () => {
    const DAY = 86_400_000;
    const parts = (...counts: [number, number, string | null][]) => [
      ...openingOfCounts(
        counts.map(([createdAt, difference, follows], n) => ({
          id: `c${String(n)}`,
          createdAt,
          difference,
          follows,
        })),
      ).values(),
    ];
    expect(parts([1, 500, null])).toEqual([500]);
    // Left unsettled, the next count finds it again; what is on top is an ordinary difference.
    expect(parts([1, 500, null], [DAY, 600, null])).toEqual([500, 500]);
    // A later surplus is none: the first count was exact, or short.
    expect(parts([1, 0, null], [DAY, 600, null])).toEqual([0, 0]);
    expect(parts([1, -5, null], [DAY, 600, null])).toEqual([0, 0]);
    // A check counted again the same day stands aside; an exact count never does.
    expect(parts([1, -5, null], [2, 600, 'c0'])).toEqual([0, 600]);
    expect(parts([1, 0, null], [2, 600, 'c0'])).toEqual([0, 0]);
    expect(parts([1, -5, null], [DAY, 600, 'c0'])).toEqual([0, 0]);
  });

  test('someone who counts blind is never stopped at the drawer, which would give its figure away', () => {
    const move = {
      kind: 'withdrawal' as const,
      account: null,
      amount: 900_000,
      reason: 'x',
      accounts: [],
      drawer: 700_000,
    };
    expect(cashMoveCheck(move).missingValues).toEqual({ amount: formatMoney(700_000) });
    // The same answer just above and just below the drawer: nothing to learn it from.
    expect(cashMoveCheck({ ...move, blind: true }).missing).toBeNull();
    expect(cashMoveCheck({ ...move, amount: 700_000, blind: true }).missing).toBeNull();
    expect(cashMoveCheck({ ...move, blind: true }).missingValues).toBeUndefined();
  });
});

describe('cancels an owner turned down', () => {
  beforeAll(() => {
    initI18n({ locale: 'id' });
    registerMoneyCatalog({ id: idCatalog, en: enCatalog });
  });

  const rejected = (over: Partial<ApprovalRow>): ApprovalRow =>
    ({
      id: 'r1',
      kind: 'money.voidPayment',
      input: { entryId: 'e1' },
      amount: 80_000,
      status: 'rejected',
      decidedByName: 'Yohana Pemilik',
      decidedAt: 1_000,
      note: null,
      ...over,
    }) as ApprovalRow;

  test('says who said no and why, for those answered since the day began', () => {
    const rows = [
      rejected({}),
      rejected({ id: 'r2', note: 'Uangnya ada', amount: 25_000 }),
      rejected({ id: 'r3', decidedAt: 10 }),
      rejected({ id: 'r4', kind: 'money.refund', amount: 40_000 }),
      rejected({ id: 'r5', kind: 'money.reduceCharge', amount: 50_000, note: 'Harga pas' }),
    ];
    const asks = {
      waiting: new Set<string>(),
      rejected: new Map(rows.slice(0, 3).map((row, i) => [`e${i + 1}`, row])),
      turnedDown: rows,
    };
    expect(turnedDownLines(asks, 500)).toEqual([
      {
        id: 'r1',
        text: `Yohana Pemilik menolak membatalkan pembayaran ${formatMoney(80_000)}.`,
      },
      {
        id: 'r2',
        text: `Yohana Pemilik menolak membatalkan pembayaran ${formatMoney(25_000)}: Uangnya ada`,
      },
      { id: 'r4', text: `Yohana Pemilik menolak mengembalikan ${formatMoney(40_000)}.` },
      {
        id: 'r5',
        text: `Yohana Pemilik menolak memotong tagihan ${formatMoney(50_000)}: Harga pas`,
      },
    ]);
  });
});

describe('a manager’s refund limit, as the step says it', () => {
  beforeAll(() => {
    initI18n({ locale: 'id' });
    registerMoneyCatalog({ id: idCatalog, en: enCatalog });
    registerApprovalsCatalog({ id: idApprovals, en: enApprovals });
  });

  const form = {
    limit: { amount: 30_000, byDay: false, perRecord: 30_000 },
    overLimit: false,
    asking: false,
    credit: 100_000,
  };
  test('is not said while only the overpayment goes back, which no limit holds', () => {
    expect(refundLimitText({ ...form, digits: '100000' })).toBeNull();
    expect(refundLimitText({ ...form, digits: '120000' })).toBe(
      `Batas pengembalian Anda ${formatMoney(30_000)}.`,
    );
    expect(refundLimitText({ ...form, credit: 0, digits: '' })).toBe(
      `Batas pengembalian Anda ${formatMoney(30_000)}.`,
    );
  });

  test('says what is left of the day once that is less than the limit per servisan', () => {
    const limit = { amount: 10_000, byDay: true, perRecord: 50_000 };
    expect(refundLimitText({ ...form, limit, credit: 0, digits: '' })).toBe(
      `Sisa batas Anda hari ini ${formatMoney(10_000)}.`,
    );
  });
});

describe('Cek catatan bank', () => {
  const transfer: PaymentAccountRow = {
    id: 'a3',
    kind: 'transfer',
    name: 'Transfer BRI',
    active: true,
    central: false,
    storeIds: [],
  };
  const taken = entry({
    id: 't1',
    account: 'account:a3',
    amount: 480_000,
    reference: 'Budi S.',
    documentLabel: 'K-12',
    createdByName: 'Siti',
  });

  test('a payment leads with for whom, then what the statement shows, then who took it', () => {
    const line = checkLine(taken, [transfer], 'Oktovianus Wanimbo Tabuni');
    // A long name may wrap between its words, never inside one.
    expect(line.title).toBe('Oktovianus Wanimbo Tabuni');
    expect(line.method).toBe('Transfer BRI');
    expect(line.facts).toEqual([
      joinFactsWhole(['Transfer BRI', formatDayTime(taken.createdAt)]),
      joinFactsWhole(['K-12', 'Ref. Budi S.']),
    ]);
    // Facts wrap whole: no line ends on a "·", and no fact splits across lines.
    expect(line.facts[1]).toMatch(/^K-\u2060?12\u00a0· Ref\.\u00a0Budi\u00a0S\.$/);
    expect(line.takenBy).toBe('Diterima\u00a0oleh\u00a0Siti');
    expect(line.state).toBe('open');
    expect(line.checkedBy).toBeNull();
    expect(line.answers).toEqual(['matched', 'missing']);
  });

  test('with no customer the nota leads, and with neither the method', () => {
    expect(checkLine(taken, [transfer], null).title).toBe('K-12');
    const bare = checkLine({ ...taken, documentLabel: null }, [transfer], null);
    expect(bare.title).toBe('Transfer BRI');
    expect(bare.facts[0]).toBe(joinFactsWhole([formatDayTime(taken.createdAt)]));
  });

  test('one flagged missing says who flagged it and when, and can only be found now', () => {
    const flagged = {
      ...taken,
      checkedOutcome: 'missing' as const,
      checkedByName: 'Andi',
      checkedAt: taken.createdAt,
    };
    const line = checkLine(flagged, [transfer], null);
    expect(line.state).toBe('missing');
    expect(line.checkedBy).toBe(`Ditandai oleh Andi\u00a0· ${formatDayTime(taken.createdAt)}`);
    expect(line.answers).toEqual(['matched']);
    expect(
      checksCount(
        {
          rows: [taken, flagged],
          matched: [],
          cards: [],
          days: [],
          more: false,
          customers: new Map(),
          accounts: [],
        },
        0,
      ),
    ).toEqual({ open: 2, unchecked: 1, missing: 1, more: false });
  });

  test('one found today says who found it, and can still be flagged missing', () => {
    const found = { ...taken, checkedOutcome: 'matched' as const, checkedByName: 'Andi' };
    const line = checkLine(found, [transfer], null);
    expect(line.state).toBe('matched');
    const named = checkLine({ ...found, checkedByName: 'Andi Pratama' }, [transfer], null);
    expect(named.checkedBy).toBe('Dicocokkan oleh Andi\u00a0Pratama');
    expect(line.answers).toEqual(['missing']);
  });
});

describe('Uang saat ini lines', () => {
  beforeAll(() => {
    initI18n({ locale: 'id' });
    registerMoneyCatalog({ id: idCatalog, en: enCatalog });
  });

  test('drawers show their cash now; every place then shows its flow, signed', () => {
    const { drawers, flows } = positionLines([
      {
        ref: 'cash',
        kind: 'drawer',
        name: null,
        main: true,
        active: true,
        started: true,
        balance: 50_000,
        in: 70_000,
        out: 20_000,
      },
      {
        ref: 'account:q',
        kind: 'qris',
        name: 'QRIS BCA',
        main: false,
        active: true,
        started: false,
        balance: null,
        in: 120_000,
        out: 0,
      },
    ]);
    expect(drawers).toEqual([{ ref: 'cash', name: 'Laci utama', balance: 50_000 }]);
    expect(flows).toEqual([
      {
        ref: 'cash',
        name: 'Laci utama',
        in: '+Rp\u00A070.000',
        out: '\u2212Rp\u00A020.000',
        inAmount: 70_000,
        outAmount: 20_000,
        still: false,
      },
      {
        ref: 'account:q',
        name: 'QRIS BCA',
        in: '+Rp\u00A0120.000',
        out: 'Rp\u00A00',
        inAmount: 120_000,
        outAmount: 0,
        still: false,
      },
    ]);
  });

  test("a period ends with today and starts its days back at the store's midnight (WIT)", () => {
    // 28/11 15:30 WIT.
    const now = Date.UTC(2026, 10, 28, 6, 30);
    const wit = (month: number, day: number) => Date.UTC(2026, month, day) - 9 * 3_600_000;
    expect(periodRange('today', now)).toEqual({ from: wit(10, 28), to: wit(10, 29) });
    expect(periodRange('week', now).from).toBe(wit(10, 22));
    expect(periodRange('month', now).from).toBe(wit(9, 30));
  });
});

describe('what Kurangi tagihan fills in', () => {
  test('the debt, as far as this person may take off', () => {
    expect(reduceStartDigits({ owed: 450_000, max: 450_000, chargedMax: 450_000 })).toBe('450000');
    expect(reduceStartDigits({ owed: 450_000, max: 200_000, chargedMax: 450_000 })).toBe('200000');
    expect(reduceStartDigits({ owed: 0, max: 450_000, chargedMax: 450_000 })).toBe('');
  });
  test('a suggested amount instead, which may pass the debt but never the bill', () => {
    const facts = { owed: 450_000, max: 450_000, chargedMax: 450_000 };
    expect(reduceStartDigits({ ...facts, suggested: 100_000 })).toBe('100000');
    // Paid in full: lowering the bill leaves money owed back.
    expect(reduceStartDigits({ ...facts, owed: 0, suggested: 100_000 })).toBe('100000');
    // Past a manager's limit it is still filled in; saving asks an owner.
    expect(reduceStartDigits({ ...facts, max: 50_000, suggested: 100_000 })).toBe('100000');
    expect(reduceStartDigits({ ...facts, suggested: 600_000 })).toBe('450000');
  });
});

describe('who records a store cost', () => {
  const holding = (...ids: string[]) => ({ hasPermission: (id: string) => ids.includes(id) });
  test('opens Kas and moves cash: only they are offered a cost Tanya AI drafted', () => {
    expect(recordsCosts(holding(MONEY_PERMISSION.read, MONEY_PERMISSION.moveCash))).toBe(true);
    expect(recordsCosts(holding(MONEY_PERMISSION.countCash, MONEY_PERMISSION.moveCash))).toBe(true);
    // Reading the store's money, or keeping pay (Gaji), is no cost form.
    expect(recordsCosts(holding(MONEY_PERMISSION.read))).toBe(false);
    expect(recordsCosts(holding('pay.advances'))).toBe(false);
  });
});

describe('Setor ke bank', () => {
  const bank = (id: string, name: string): PaymentAccountRow => ({
    id,
    kind: 'transfer',
    name,
    active: true,
    central: false,
    storeIds: [],
  });
  const move = { kind: 'deposit' as const, amount: 50_000, reason: 'x', drawer: 900_000 };

  test('asks which of several banks, and takes the only one', () => {
    const [bca, bri] = [bank('a', 'BCA'), bank('b', 'BRI')];
    const asked = cashMoveCheck({ ...move, account: null, accounts: [bca, bri] });
    expect(asked.missing).toBe('money.move.hintAccount');
    expect(
      cashMoveCheck({ ...move, account: 'account:b', accounts: [bca, bri] }).depositAccount,
    ).toEqual(bri);
    const only = cashMoveCheck({ ...move, account: null, accounts: [bca] });
    expect(only.missing).toBeNull();
    expect(only.depositAccount).toEqual(bca);
  });

  test('names the bank on the Kas row', () => {
    const row = entry({ kind: 'cash_moved', subKind: 'deposit', account: 'account:b' });
    expect(drawerMoves([row], 'cash', C, [], [bank('b', 'BRI')])[0]?.about).toBe('BRI');
  });

  test('a choice no longer offered is no choice', () => {
    const [a, b] = [{ value: 'a' }, { value: 'b' }];
    expect(pickedOrOnly([a, b], 'b')).toBe('b');
    expect(pickedOrOnly([a, b], 'c')).toBeNull();
    expect(pickedOrOnly([a, b], null)).toBeNull();
    expect(pickedOrOnly([a], null)).toBe('a');
    expect(pickedOrOnly([], null)).toBeNull();
  });
});

describe('what Tutup kas and the board say', () => {
  test('a count made after this form’s check overtakes it; its own check and none do not', () => {
    const form = {
      ...NEW_CASH_COUNT,
      checked: true,
      check: { id: 'mine', counted: 95_000, at: 1 },
    };
    const mine = count({ id: 'mine' });
    const theirs = count({ id: 'theirs', countedBy: 'other' });
    expect(overtakenBy(form, [theirs, mine])).toBe(theirs);
    expect(overtakenBy(form, [mine])).toBeNull();
    // The check has not arrived in the drawer's list yet.
    expect(overtakenBy(form, [])).toBeNull();
    expect(overtakenBy(NEW_CASH_COUNT, [theirs])).toBeNull();
  });

  test('no customer payment is said of the drawer where the store keeps several', () => {
    const one = {} as DrawerRow;
    expect(nothingInKey([one])).toBe('money.kas.nothingIn');
    expect(nothingInKey([one, one])).toBe('money.kas.nothingInDrawer');
  });

  test('a settled difference shows on a blind board without its amount', () => {
    const settled = entry({ kind: 'cash_adjusted', account: null, amount: -10_000 });
    expect(drawerMoves(asReaderMaySee([settled], false), 'cash', C)[0]?.delta).toBeNull();
    expect(drawerMoves(asReaderMaySee([settled], true), 'cash', C)[0]?.delta).toBe(-10_000);
  });
});

describe('a cash-out request as a line', () => {
  const waitingRequest = {
    id: 'r',
    entryId: 'e',
    kind: 'expense',
    status: 'waiting',
    amount: 800_000,
    reason: 'Servis AC toko',
    drawer: 'cash',
    account: null,
    category: null,
    takenBy: null,
    recurring: null,
    outsideJob: null,
    months: null,
    decidedByName: null,
    requestedAt: 0,
    aiDrafted: false,
  } as const;

  beforeAll(() => {
    initI18n({ locale: 'id' });
    registerMoneyCatalog({ id: idCatalog, en: enCatalog });
  });

  test('the built-in drawer reads in the sentence; one the store named keeps its name', () => {
    expect(drawerSourceLine({ name: null, main: true }, false)).toBe('Dari laci kas');
    expect(drawerSourceLine({ name: null, main: true }, true)).toBe('Dari laci utama');
    expect(drawerSourceLine({ name: 'Laci Depan', main: false }, true)).toBe('Dari Laci Depan');
  });

  test('asked today is read by the store’s day (WIT), whatever the PC’s own calendar', () => {
    const asked = { ...waitingRequest, requestedAt: Date.UTC(2026, 6, 21, 14, 30) };
    // 23.30 in the store, then half an hour past its midnight: the same day everywhere west of it.
    vi.useFakeTimers({ now: Date.UTC(2026, 6, 21, 15, 0) });
    try {
      const day = formatDayTime(asked.requestedAt).replace(/\u00A0/g, ' ');
      const said = cashOutLine(asked)
        .detail.replace(/\u2060/g, '')
        .replace(/\u00A0/g, ' ');
      expect(said).toBe(`Servis AC toko · ${day}`);
    } finally {
      vi.useRealTimers();
    }
  });

  test('each fact stays whole and no line starts on the separator', () => {
    const request = {
      id: 'r',
      entryId: 'e',
      kind: 'expense',
      amount: 800_000,
      reason: 'Servis AC toko',
      drawer: 'cash',
      account: null,
      category: null,
      takenBy: null,
      recurring: null,
      outsideJob: null,
      months: null,
      decidedByName: 'Andi Pratama',
      requestedAt: new Date(2026, 6, 21, 3, 0).getTime(),
      aiDrafted: false,
    } as const;
    expect(cashOutLine({ ...request, status: 'approved' }).detail).toBe(
      'Servis AC toko\u00A0· Disetujui\u00A0Andi\u00A0Pratama',
    );
    const waiting = cashOutLine({ ...request, status: 'waiting' }).detail;
    expect(waiting.startsWith('Servis AC toko\u00A0· ')).toBe(true);
    // The date and its time never part.
    expect(waiting).not.toMatch(/\d \d/);
    expect(waiting.replace(/\u2060/g, '').replace(/\u00A0/g, ' ')).toContain(
      formatDayTime(request.requestedAt).replace(/\u00A0/g, ' '),
    );
  });
});

describe('one payment for several bills', () => {
  const doc = (id: string) => ({ kind: 'repair_ticket', id, label: id.toUpperCase() });
  test('pays the oldest first and keeps the cash handed over only on an unsplit line', () => {
    const split = allocatePayments(
      [
        { account: 'cash', amount: 150_000, tendered: 200_000 },
        { account: 'qris-manual', amount: 100_000 },
      ],
      [
        { document: doc('a'), owed: 100_000 },
        { document: doc('b'), owed: 120_000 },
        { document: doc('c'), owed: 30_000 },
      ],
    );
    expect(split.map((one) => [one.document.id, one.payments])).toEqual([
      ['a', [{ account: 'cash', amount: 100_000, tendered: null }]],
      [
        'b',
        [
          { account: 'cash', amount: 50_000, tendered: null },
          { account: 'qris-manual', amount: 70_000, tendered: null },
        ],
      ],
      ['c', [{ account: 'qris-manual', amount: 30_000, tendered: null }]],
    ]);
    const whole = allocatePayments(
      [{ account: 'cash', amount: 50_000, tendered: 100_000 }],
      [
        { document: doc('a'), owed: 50_000 },
        { document: doc('b'), owed: 20_000 },
      ],
    );
    expect(whole).toEqual([
      { document: doc('a'), payments: [{ account: 'cash', amount: 50_000, tendered: 100_000 }] },
    ]);
  });

  test('names the customer and every bill', () => {
    const debt = (id: string) => ({
      documentKind: 'repair_ticket',
      documentId: id,
      documentLabel: id.toUpperCase(),
      balance: 10_000,
      since: 0,
      awaiting: null,
      customer: 'Elias',
    });
    expect(debtsHeading([debt('a')])).toEqual({ title: 'Elias', detail: 'A' });
    expect(debtsHeading([debt('a'), debt('b')])).toEqual({
      title: 'Elias',
      detail: '2 tagihan: A, B',
    });
  });
});

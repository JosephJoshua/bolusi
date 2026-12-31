// Taking a payment at the counter: a line whose method the store switched off while the form was
// open is not quietly booked to the drawer; it asks for a method again. Change that looks like a
// mistyped zero is asked about before it is saved.
import { initI18n } from '@bolusi/i18n';
import { beforeAll, describe, expect, test } from 'vitest';

import enCatalog from '../src/money/i18n/en.json' with { type: 'json' };
import idCatalog from '../src/money/i18n/id.json' with { type: 'json' };
import { registerMoneyCatalog } from '../src/money/i18n.js';
import { CASH_ACCOUNT } from '../src/money/constants.js';
import {
  cashShortcuts,
  changeLooksWrong,
  changeToCheck,
  chosenMethod,
  DEPOSIT_METHOD,
  depositExceeded,
  followDue,
  holdsTyped,
  moneyInHand,
  lastLineNumber,
  LARGEST_NOTE,
  lineKind,
  methodChoices,
  methodMissing,
  newPaymentLine,
  NO_METHOD,
  offeredAccount,
  paymentEntry,
} from '../src/money/payment-entry.js';
import { methodNamed, type PaymentAccountRow } from '../src/money/queries.js';

beforeAll(() => {
  initI18n({ locale: 'id' });
  registerMoneyCatalog({ id: idCatalog, en: enCatalog });
});

const QRIS: PaymentAccountRow = {
  id: '01920000-0000-7000-8000-0000000000a1',
  kind: 'qris',
  name: 'QRIS toko',
  active: true,
  central: false,
  storeIds: [],
};

const OTHER = '01920000-0000-7000-8000-0000000000a2';

test('a line added to kept lines never shares a key with one of them', () => {
  // Three lines were added and the middle two removed before the handover was kept.
  expect(lastLineNumber([newPaymentLine('line0', 0), newPaymentLine('line3', 0)])).toBe(3);
  expect(lastLineNumber([])).toBe(0);
});

test('one press fills in the exact cash, or a note the customer most likely hands over', () => {
  const sums = (amount: number) => cashShortcuts(amount).map((one) => Number(one.tendered));
  expect(sums(37_000)).toEqual([37_000, 50_000, 100_000]);
  expect(sums(5_000)).toEqual([5_000, 10_000, 20_000, 50_000]);
  expect(sums(50_000)).toEqual([50_000, 100_000]);
  // Above the largest note, the next whole 50.000 and 100.000, said once when they are the same.
  expect(sums(125_000)).toEqual([125_000, 150_000, 200_000]);
  expect(sums(160_000)).toEqual([160_000, 200_000]);
  expect(sums(300_000)).toEqual([300_000]);
  expect(sums(0)).toEqual([]);
  expect(cashShortcuts(37_000)[0]?.label).toBe('Uang pas');
});

describe('followDue', () => {
  const cash = { ...newPaymentLine('a', 100_000, CASH_ACCOUNT), tendered: '500000' };

  test('one line is all of what is due, its method and the cash handed over kept', () => {
    expect(followDue([cash], 250_000)).toEqual([{ ...cash, amount: '250000' }]);
  });

  test('nothing due drops a line, never one with money already handed over', () => {
    expect(followDue([{ ...cash, tendered: '' }], 0)).toEqual([]);
    expect(followDue([cash], 0)).toEqual([cash]);
  });

  test('an amount somebody typed stays, as does a split', () => {
    const typed = { ...cash, amountTyped: true };
    expect(followDue([typed], 250_000)).toEqual([typed]);
    const split = [cash, newPaymentLine('b', 50_000)];
    expect(followDue(split, 250_000)).toBe(split);
  });

  test('from the deposit, never more than is left in it', () => {
    const line = newPaymentLine('a', 100_000, DEPOSIT_METHOD);
    expect(followDue([line], 250_000, { customerId: 'c', left: 150_000 })[0]?.amount).toBe(
      '150000',
    );
  });
});

test('cash counted out is all in hand, however little its line stood at', () => {
  // Bon took the rest while a first digit was typed: the line shrank, the cash did not.
  const line = { ...newPaymentLine('a', 1, CASH_ACCOUNT), tendered: '120000' };
  expect(moneyInHand(line, null, 150_000)).toBe(120_000);
  expect(moneyInHand(line, null, 100_000)).toBe(100_000);
  // The bon box took all of it: the line is at 0 and the cash still is not.
  expect(moneyInHand({ ...line, amount: '0' }, null, 150_000)).toBe(120_000);
  expect(holdsTyped([line])).toBe(true);
  expect(holdsTyped([{ ...line, tendered: '' }])).toBe(false);
});

test('a method takes no name the counter already reads on another choice', () => {
  const taken = (name: string) =>
    methodNamed([QRIS], { id: undefined, name, central: false, storeIds: [] })?.name;
  expect(taken('qris  TOKO')).toBe('QRIS toko');
  expect(taken('tunai')).toBe('Tunai');
  expect(taken('Titipan')).toBe('Titipan');
  expect(taken('Transfer BCA')).toBeUndefined();
});

describe('paymentEntry', () => {
  test('pays through the method picked while the store offers it', () => {
    const line = newPaymentLine('a', 100_000, `account:${QRIS.id}`);
    const entry = paymentEntry(100_000, [line], [QRIS], CASH_ACCOUNT);
    expect(entry.complete).toBe(true);
    expect(entry.payments).toMatchObject([{ account: `account:${QRIS.id}`, amount: 100_000 }]);
  });

  test('a method switched off since it was picked needs picking again, never the drawer', () => {
    const line = newPaymentLine('a', 100_000, `account:${QRIS.id}`);
    const entry = paymentEntry(100_000, [line], [], CASH_ACCOUNT);
    expect(entry.complete).toBe(false);
    expect(entry.payments).toEqual([]);
    expect(entry.problems).toEqual({ a: 'method' });
  });
});

describe('the counter picks a way to pay, then which one only where there are several', () => {
  const row = (id: string, kind: PaymentAccountRow['kind'], name: string): PaymentAccountRow => ({
    ...QRIS,
    id,
    kind,
    name,
  });
  const BNI = row(OTHER, 'qris', 'QRIS BNI');
  const EDC = row('01920000-0000-7000-8000-0000000000a3', 'edc', 'EDC BNI');
  const labels = (account: string, accounts: readonly PaymentAccountRow[]) =>
    methodChoices(account, accounts).methods.map(({ label }) => label);

  test('however many codes a store has, it is asked for one of four', () => {
    expect(labels(NO_METHOD, [QRIS, BNI, EDC])).toEqual(['Tunai', 'QRIS', 'Kartu']);
    expect(labels(NO_METHOD, [])).toEqual(['Tunai']);
  });

  test('a store with one code is never asked which: QRIS is that code', () => {
    const [, qris] = methodChoices(NO_METHOD, [QRIS, EDC]).methods;
    expect(qris?.account).toBe(`account:${QRIS.id}`);
    const { chosen, which } = methodChoices(qris!.account, [QRIS, EDC]);
    expect([chosen, which]).toEqual([qris!.account, null]);
  });

  test('several codes: the payment waits for which, then goes through that one', () => {
    const accounts = [QRIS, BNI, EDC];
    const picked = methodChoices(NO_METHOD, accounts).methods[1]!.account;
    const asked = methodChoices(picked, accounts);
    expect(asked.chosen).toBe(picked);
    expect(asked.which?.options.map(({ label }) => label)).toEqual(['QRIS toko', 'QRIS BNI']);
    const waiting = paymentEntry(50_000, [newPaymentLine('a', 50_000, picked)], accounts, 'cash');
    expect([waiting.complete, waiting.payments, waiting.problems]).toEqual([
      false,
      [],
      { a: 'which' },
    ]);
    const line = newPaymentLine('a', 50_000, `account:${BNI.id}`);
    expect(methodChoices(line.account, accounts)).toMatchObject({
      chosen: picked,
      which: { chosen: `account:${BNI.id}` },
    });
    expect(paymentEntry(50_000, [line], accounts, 'cash').payments).toMatchObject([
      { account: `account:${BNI.id}`, amount: 50_000 },
    ]);
  });

  test('one of two codes switched off while it asks: the one left is still asked for, never assumed', () => {
    const waiting = methodChoices(NO_METHOD, [QRIS, BNI]).methods[1]!.account;
    const asked = methodChoices(waiting, [QRIS]);
    expect(asked.which).toMatchObject({
      options: [{ account: `account:${QRIS.id}` }],
      chosen: waiting,
    });
    const line = newPaymentLine('a', 50_000, waiting);
    expect(paymentEntry(50_000, [line], [QRIS], 'cash').problems).toEqual({ a: 'which' });
    expect(paymentEntry(50_000, [line], [EDC], 'cash').problems).toEqual({ a: 'pick' });
  });
});

describe('the method is picked by the counter, never guessed', () => {
  test('where the store takes more than cash, a new line waits for its method', () => {
    const entry = paymentEntry(100_000, [newPaymentLine('a', 100_000)], [QRIS], CASH_ACCOUNT);
    expect(entry.complete).toBe(false);
    expect(entry.payments).toEqual([]);
    expect(entry.problems).toEqual({ a: 'pick' });
    // The amount still counts toward what is left, so the rest adds up while it waits.
    expect(entry.remaining).toBe(0);
  });

  test("cash goes into this device's drawer, other methods through their own account", () => {
    const cash = { ...newPaymentLine('a', 60_000, CASH_ACCOUNT), tendered: '100000' };
    const qr = { ...newPaymentLine('b', 40_000, `account:${QRIS.id}`) };
    const entry = paymentEntry(100_000, [cash, qr], [QRIS], 'account:laci');
    expect(entry.payments.map((p) => p.account)).toEqual(['account:laci', `account:${QRIS.id}`]);
    expect(chosenMethod(CASH_ACCOUNT, '123', [QRIS], 'account:laci')).toEqual({
      account: 'account:laci',
      reference: null,
    });
  });

  test('where cash is all the store takes, a new line is cash', () => {
    const entry = paymentEntry(100_000, [newPaymentLine('a', 100_000)], [], CASH_ACCOUNT);
    expect(entry.complete).toBe(true);
    expect(entry.payments).toMatchObject([{ account: CASH_ACCOUNT, amount: 100_000 }]);
  });

  test('a DP names its method once picked, and a switched-off one is picked again', () => {
    expect(methodMissing(NO_METHOD, [QRIS])).toBe(true);
    expect(methodMissing(NO_METHOD, [])).toBe(false);
    expect(methodMissing(CASH_ACCOUNT, [QRIS])).toBe(false);
    expect(methodMissing(`account:${QRIS.id}`, [{ ...QRIS, id: OTHER }])).toBe(true);
    expect(chosenMethod(NO_METHOD, '', [], CASH_ACCOUNT).account).toBe(CASH_ACCOUNT);
    expect(offeredAccount(`account:${QRIS.id}`, [QRIS])).toBe(`account:${QRIS.id}`);
  });

  test('a DP may come from Titipan only while the customer has something left, and up to it', () => {
    const deposit = { customerId: OTHER, left: 150_000 };
    // Even where cash is all the store takes.
    expect(offeredAccount(DEPOSIT_METHOD, [], deposit)).toBe(DEPOSIT_METHOD);
    expect(chosenMethod(DEPOSIT_METHOD, 'x', [QRIS], CASH_ACCOUNT, deposit)).toEqual({
      account: DEPOSIT_METHOD,
      reference: null,
    });
    expect(depositExceeded(DEPOSIT_METHOD, 150_000, [QRIS], deposit)).toBe(false);
    expect(depositExceeded(DEPOSIT_METHOD, 150_001, [QRIS], deposit)).toBe(true);
    expect(depositExceeded(CASH_ACCOUNT, 150_001, [QRIS], deposit)).toBe(false);
    // No cash changes hands: nothing to type as received, no change to give.
    expect(lineKind(DEPOSIT_METHOD, [QRIS])).toBe('deposit');
    // Spent meanwhile, or another customer picked: the counter picks again.
    expect(methodMissing(DEPOSIT_METHOD, [QRIS], null)).toBe(true);
    expect(methodMissing(DEPOSIT_METHOD, [QRIS], { ...deposit, left: 0 })).toBe(true);
  });
});

describe('change that looks wrong', () => {
  const cash = (amount: number, tendered: number | null) => ({
    account: 'cash',
    amount,
    reference: null,
    tendered,
  });

  test('a mistyped zero asks first; a note handed over for a small bill does not', () => {
    // 1.750.000 typed for 175.000: the counter would hand out 1.575.000.
    expect(changeToCheck([cash(175_000, 1_750_000)])).toEqual({
      change: 1_575_000,
      tendered: 1_750_000,
      amount: 175_000,
    });
    // Rp 100.000 for a Rp 30.000 bill, or 200.000 for 175.000: ordinary change.
    expect(changeToCheck([cash(30_000, 100_000)])).toBeNull();
    expect(changeToCheck([cash(175_000, 200_000)])).toBeNull();
    expect(changeToCheck([cash(175_000, 175_000)])).toBeNull();
    // A whole note more than needed is the line.
    expect(changeLooksWrong(175_000 + LARGEST_NOTE - 1, 175_000)).toBe(false);
    expect(changeLooksWrong(175_000 + LARGEST_NOTE, 175_000)).toBe(true);
  });

  test('only cash with what was handed over counts, line by line', () => {
    expect(changeToCheck([cash(175_000, null)])).toBeNull();
    expect(
      changeToCheck([{ account: 'account:edc', amount: 175_000, reference: 'A1' }]),
    ).toBeNull();
    // A sensible line beside a wrong one: only the wrong one is asked about.
    expect(changeToCheck([cash(50_000, 60_000), cash(125_000, 1_250_000)])).toEqual({
      change: 1_125_000,
      tendered: 1_250_000,
      amount: 125_000,
    });
    expect(changeToCheck([])).toBeNull();
  });
});

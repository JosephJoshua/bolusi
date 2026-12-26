// A loan's monthly instalment (product-scope.md, "Loan instalments"): which due dates are still to
// pay, and who sets them.
import { afterEach, beforeAll, describe, expect, test } from 'vitest';

import { initI18n } from '@bolusi/i18n';
import { storeDayOf } from '@bolusi/schemas';

import type { BookEntryRow } from '../src/money/book-entries.js';
import { bookFacts, bookSections } from '../src/money/book-forms.js';
import { registerMoneyCatalog } from '../src/money/i18n.js';
import enCatalog from '../src/money/i18n/en.json' with { type: 'json' };
import idCatalog from '../src/money/i18n/id.json' with { type: 'json' };
import {
  installmentsUntil,
  loanInstallments,
  nextInstallment,
  type LoanToPay,
} from '../src/money/loan-due.js';
import { openRepairHarness, type RepairHarness } from './support/repair-harness.js';

const paid = (...on: string[]) => on.map((day) => ({ day, amount: 1_000_000 }));
const loan = (over: Partial<LoanToPay> = {}): LoanToPay => ({
  due: { day: 5, installment: 1_000_000 },
  from: '2026-06-20',
  owed: 20_000_000,
  payments: paid('2026-10-05', '2026-11-05', '2026-12-04'),
  ...over,
});
const days = (one: LoanToPay, today: string, until: string) =>
  installmentsUntil(one, today, until).map((row) => row.dueOn);

describe('the instalments still to pay', () => {
  test('a payment answers the due date nearest to it, early or late', () => {
    expect(days(loan(), '2026-12-26', '2027-02-10')).toEqual(['2027-01-05', '2027-02-05']);
    // Paid on 30 December for 5 January.
    expect(
      days(
        loan({ payments: paid('2026-10-05', '2026-11-05', '2026-12-04', '2026-12-30') }),
        '2026-12-31',
        '2027-02-10',
      ),
    ).toEqual(['2027-02-05']);
    // December's paid ten days late: January is still to come.
    expect(
      days(
        loan({ payments: paid('2026-10-05', '2026-11-05', '2026-12-15') }),
        '2026-12-26',
        '2027-01-25',
      ),
    ).toEqual(['2027-01-05']);
  });

  test('one not paid is late until it is, going back no further than two months', () => {
    expect(
      days(loan({ payments: paid('2026-10-05', '2026-11-05') }), '2026-12-26', '2027-01-25'),
    ).toEqual(['2026-12-05', '2027-01-05']);
    expect(days(loan({ payments: [] }), '2026-12-26', '2026-12-26')).toEqual([
      '2026-10-05',
      '2026-11-05',
      '2026-12-05',
    ]);
  });

  test('one payment leaves the older months asked for, two instalments at once pay two', () => {
    const late = (payments: LoanToPay['payments']) =>
      days(loan({ payments }), '2026-12-26', '2026-12-26');
    // December's, though 5 January is a day nearer.
    expect(late(paid('2026-12-21'))).toEqual(['2026-10-05', '2026-11-05']);
    expect(late([{ day: '2026-12-21', amount: 2_000_000 }])).toEqual(['2026-11-05']);
    expect(late([{ day: '2026-12-21', amount: 3_000_000 }])).toEqual([]);
    // One instalment paid in two parts is one.
    expect(
      late([
        { day: '2026-12-04', amount: 500_000 },
        { day: '2026-12-10', amount: 500_000 },
      ]),
    ).toEqual(['2026-10-05', '2026-11-05']);
  });

  test('none before it was set, none once paid off, and the last is what is left', () => {
    const fresh = loan({ from: '2026-12-26', payments: [] });
    expect(days(fresh, '2026-12-26', '2027-01-25')).toEqual(['2027-01-05']);
    expect(days(loan({ owed: 0 }), '2026-12-26', '2027-06-01')).toEqual([]);
    expect(nextInstallment(loan({ owed: 0 }), '2026-12-26')).toBeNull();
    expect(installmentsUntil(loan({ owed: 1_300_000 }), '2026-12-26', '2027-06-01')).toEqual([
      { dueOn: '2027-01-05', amount: 1_000_000 },
      { dueOn: '2027-02-05', amount: 300_000 },
    ]);
  });
});

test('payments older than the months shown still answer theirs', () => {
  const day25 = (payments: LoanToPay['payments']): LoanToPay =>
    loan({ from: '2026-01-01', due: { ...loan().due, day: 25 }, payments });
  const one = loan().due.installment;
  // Six months paid ahead at once.
  const ahead = loan({ from: '2026-01-01', payments: [{ day: '2026-01-05', amount: one * 6 }] });
  expect(days(ahead, '2026-04-10', '2026-04-30')).toEqual([]);
  // Each paid some two weeks late: the last month is still open.
  const late = ['2026-02-10', '2026-03-10', '2026-04-10'].map((day) => ({ day, amount: one }));
  expect(days(day25(late), '2026-04-27', '2026-04-27')).toEqual(['2026-04-25']);
});

describe('set on a loan', () => {
  let h: RepairHarness | null = null;
  afterEach(async () => {
    await h?.close();
    h = null;
  });
  beforeAll(() => {
    initI18n({ locale: 'id' });
    registerMoneyCatalog({ id: idCatalog, en: enCatalog });
  });
  const entries = async (harness: RepairHarness): Promise<BookEntryRow[]> =>
    (await harness.moneyQuery('bookEntries', {}, harness.ownerId))
      .rows as unknown as BookEntryRow[];
  const newLoan = (harness: RepairHarness, due?: object) =>
    harness.money(
      'recordBookEntry',
      {
        entry: { kind: 'loan_received', name: 'KUR BRI', amount: 5_000_000, source: 'opening' },
        ...(due === undefined ? {} : { due }),
      },
      harness.ownerId,
    ) as Promise<{ id: string }>;
  const say = (text: string) => text.replaceAll('\u00a0', ' ');

  test('with the loan, changed later, and taken off again', async () => {
    h = await openRepairHarness(8201);
    const { id } = await newLoan(h, { day: 5, installment: 500_000 });
    let [row] = await entries(h);
    expect(row).toMatchObject({ id, due: { day: 5, installment: 500_000 } });
    const from = row!.dueFrom!;
    const at = row!.createdAt;
    expect(from).toBe(storeDayOf(at));
    const [section] = bookSections([row!], [], at).filter((one) => one.id === 'loans');
    expect(say(section!.rows[0]!.facts)).toMatch(/^Cicilan Rp 500\.000 jatuh tempo /);

    await h.money('setLoanDue', { loanId: id, due: { day: 20, installment: 750_000 } }, h.ownerId);
    [row] = await entries(h);
    expect(row).toMatchObject({ due: { day: 20, installment: 750_000 }, dueFrom: from });
    expect(
      bookFacts(row!, { entries: [row!], banks: [] }, at).map((fact) => say(fact.value)),
    ).toContain('Rp 750.000');
    const until = storeDayOf(at + 31 * 86_400_000);
    expect(await loanInstallments(h.db as never, h.storeId, at, until)).toMatchObject([
      { loanId: id, name: 'KUR BRI', amount: 750_000 },
    ]);

    await h.money('setLoanDue', { loanId: id, due: null }, h.ownerId);
    expect((await entries(h))[0]).toMatchObject({ due: null, dueFrom: null });
    expect(await loanInstallments(h.db as never, h.storeId, at, until)).toEqual([]);
  });

  test('only by an owner, and only on a loan that stands', async () => {
    h = await openRepairHarness(8202);
    const { id } = await newLoan(h);
    const due = { day: 5, installment: 500_000 };
    await expect(h.money('setLoanDue', { loanId: id, due }, h.cashierId)).rejects.toMatchObject({
      code: 'PERMISSION_DENIED',
    });
    await h.money('voidBookEntry', { entryId: id, reason: 'Salah' }, h.ownerId);
    await expect(h.money('setLoanDue', { loanId: id, due }, h.ownerId)).rejects.toMatchObject({
      code: 'ENTITY_NOT_FOUND',
    });
    await expect(
      h.money(
        'recordBookEntry',
        {
          entry: {
            kind: 'equipment_bought',
            name: 'Etalase',
            amount: 900_000,
            source: 'opening',
            lifeMonths: 60,
          },
          due,
        },
        h.ownerId,
      ),
    ).rejects.toBeDefined();
  });
});

// The owners' guided entries (product-scope.md, "Laporan and Pembukuan"): equipment, loans and a
// bank's balance at the start, in the owners' book. Each posts its lines once; a payment pays no more
// than is still owed; a loan with payments, or a second balance at the start, is refused.
import { sql } from 'kysely';
import { afterEach, beforeAll, describe, expect, test } from 'vitest';

import { DomainError, refusalKeyOf } from '@bolusi/core';
import { initI18n } from '@bolusi/i18n';
import { monthAfter, pphDueOn, storeMonth, type TaxPayment } from '@bolusi/schemas';

import type { BookEntryRow } from '../src/money/book-entries.js';
import { bookSections } from '../src/money/book-forms.js';
import { MONTH_MS, wornDown } from '../src/money/books.js';
import { taxPaymentsNow } from '../src/money/tax-payments.js';
import { historyLine } from '../src/money/kas.js';
import type { MoneyEntryRow, PaymentAccountRow } from '../src/money/queries.js';
import { openRepairHarness, type RepairHarness } from './support/repair-harness.js';

let h: RepairHarness | null = null;
afterEach(async () => {
  await h?.close();
  h = null;
});
beforeAll(() => {
  initI18n({ locale: 'id' });
});

async function refused(p: Promise<unknown>, key: string): Promise<void> {
  const err = await p.then(
    () => new Error(`expected ${key}, but the call resolved`),
    (e: unknown) => e,
  );
  expect(err).toBeInstanceOf(DomainError);
  expect(refusalKeyOf(err)).toBe(key);
}

async function balances(harness: RepairHarness): Promise<Record<string, number>> {
  const { rows } = await sql<{ account: string; net: number }>`
    SELECT account, SUM(debit) - SUM(credit) AS net FROM money_owner_lines GROUP BY account
  `.execute(harness.db);
  return Object.fromEntries(
    rows.filter((row) => Number(row.net) !== 0).map((row) => [row.account, Number(row.net)]),
  );
}

async function entries(harness: RepairHarness): Promise<BookEntryRow[]> {
  return (await harness.moneyQuery('bookEntries', {}, harness.ownerId))
    .rows as unknown as BookEntryRow[];
}

async function bank(harness: RepairHarness): Promise<string> {
  const { accountId } = (await harness.money(
    'saveAccount',
    { kind: 'transfer', name: 'BRI toko' },
    harness.ownerId,
  )) as { accountId: string };
  return `account:${accountId}`;
}

describe('guided entries in the owners’ book', () => {
  test('a starting balance is offered only while a bank in use still has none', () => {
    const bankRow = (id: string, active = true) =>
      ({ id, kind: 'transfer', name: id, active }) as unknown as PaymentAccountRow;
    const started = {
      id: 'e-1',
      kind: 'opening_balance',
      account: 'account:bri',
      amount: 5_000_000,
      createdAt: 0,
      voidedAt: null,
    } as unknown as BookEntryRow;
    const banks = (rows: readonly BookEntryRow[], list: readonly PaymentAccountRow[]) =>
      bookSections(rows, list, 1).find((section) => section.id === 'banks')!;
    expect(banks([], [bankRow('bri')]).add).toBe('opening_balance');
    expect(banks([started], [bankRow('bri'), bankRow('bca')]).add).toBe('opening_balance');
    expect(banks([started], [bankRow('bri')]).add).toBeNull();
    // One switched off is not asked for, and a cancelled balance is asked for again.
    expect(banks([started], [bankRow('bri'), bankRow('bca', false)]).add).toBeNull();
    expect(banks([{ ...started, voidedAt: 2 }], [bankRow('bri')]).add).toBe('opening_balance');
    expect(banks([], []).add).toBeNull();
  });

  test('equipment, a loan paid on and a starting balance post balanced lines', async () => {
    h = await openRepairHarness(8101);
    const account = await bank(h);
    const record = (entry: Record<string, unknown>) =>
      h!.money('recordBookEntry', { entry } as never, h!.ownerId) as Promise<{ id: string }>;
    await record({ kind: 'opening_balance', amount: 5_000_000, source: account });
    await record({
      kind: 'equipment_bought',
      name: 'Mesin solder',
      amount: 3_600_000,
      source: account,
      lifeMonths: 36,
    });
    const { id: loanId } = await record({
      kind: 'loan_received',
      name: 'KUR BRI',
      amount: 10_000_000,
      source: account,
    });
    await record({
      kind: 'loan_paid',
      loanId,
      amount: 1_000_000,
      interest: 120_000,
      source: account,
    });
    expect(await balances(h)).toStrictEqual({
      [account]: 5_000_000 - 3_600_000 + 10_000_000 - 1_120_000,
      equipment: 3_600_000,
      loan_payable: -9_000_000,
      interest: 120_000,
      opening_balance: -5_000_000,
    });
    const rows = await entries(h);
    expect(rows.find((row) => row.id === loanId)).toMatchObject({ owed: 9_000_000 });
    expect(rows.find((row) => row.kind === 'loan_paid')).toMatchObject({ name: 'KUR BRI' });

    // Kas lists each with the bank account, the payment with its interest.
    const kas = (await h.moneyQuery(
      'moneyEntries',
      { from: 0, to: Date.now() + 1 },
      h.ownerId,
    )) as unknown as { rows: MoneyEntryRow[] };
    const paid = kas.rows.find((row) => (row.kind as string) === 'loan_paid')!;
    expect(paid.amount).toBe(1_120_000);
    expect(historyLine(paid, [], [], { expense: [], income: [] }).label).toBe(
      'money.book.kind.loanPaid',
    );
  });

  test('a payment above what is owed, a second starting balance and a paid loan’s cancel are refused', async () => {
    h = await openRepairHarness(8102);
    const account = await bank(h);
    const record = (entry: Record<string, unknown>) =>
      h!.money('recordBookEntry', { entry } as never, h!.ownerId) as Promise<{ id: string }>;
    await record({ kind: 'opening_balance', amount: 1_000_000, source: account });
    await refused(
      record({ kind: 'opening_balance', amount: 2_000_000, source: account }),
      'money.refusal.openingRecorded',
    );
    const { id: loanId } = await record({
      kind: 'loan_received',
      name: 'Pinjaman saudara',
      amount: 2_000_000,
      source: 'opening',
    });
    await refused(
      record({ kind: 'loan_paid', loanId, amount: 2_500_000, interest: 0, source: 'owner' }),
      'money.refusal.aboveLoan',
    );
    const { id: paymentId } = await record({
      kind: 'loan_paid',
      loanId,
      amount: 2_000_000,
      interest: 0,
      source: 'owner',
    });
    await refused(
      h.money('voidBookEntry', { entryId: loanId, reason: 'Salah' }, h.ownerId),
      'money.refusal.loanHasPayments',
    );
    // Cancelling the payment first lets the loan go, and nothing is left on the books.
    await h.money('voidBookEntry', { entryId: paymentId, reason: 'Salah' }, h.ownerId);
    await h.money('voidBookEntry', { entryId: loanId, reason: 'Salah' }, h.ownerId);
    expect(await balances(h)).toStrictEqual({
      [account]: 1_000_000,
      opening_balance: -1_000_000,
    });
    // A drawer is never a source: these move a bank's or the owner's money only.
    await expect(
      record({ kind: 'loan_received', name: 'X', amount: 1, source: 'cash' }),
    ).rejects.toBeDefined();
  });

  test('a month’s PPh final is paid once, as a cost, and never for a month still to come', async () => {
    h = await openRepairHarness(8105);
    const account = await bank(h);
    const pay = (fields: Record<string, unknown>) =>
      h!.money(
        'recordBookEntry',
        { entry: { kind: 'tax_paid', source: account, ...fields } } as never,
        h!.ownerId,
      ) as Promise<{ id: string }>;
    const month = storeMonth(h.now());
    const { id } = await pay({ taxMonth: month, amount: 540_000 });
    expect(await balances(h)).toStrictEqual({ [account]: -540_000, income_tax: 540_000 });
    expect((await entries(h))[0]).toMatchObject({ taxMonth: month, amount: 540_000 });
    await refused(pay({ taxMonth: month, amount: 1_000 }), 'money.refusal.taxPaid');
    await refused(
      pay({ taxMonth: monthAfter(month), amount: 1_000 }),
      'money.refusal.taxMonthAhead',
    );
    // Without its month it is no tax payment, and nothing else has one.
    await expect(pay({ amount: 1_000 })).rejects.toBeDefined();
    await expect(
      pay({ kind: 'opening_balance', taxMonth: month, amount: 1_000 }),
    ).rejects.toBeDefined();
    // Cancelled, it leaves nothing, and the month can be paid again.
    await h.money('voidBookEntry', { entryId: id, reason: 'Salah jumlah' }, h.ownerId);
    expect(await balances(h)).toStrictEqual({});
    await pay({ taxMonth: month, amount: 500_000, source: 'owner' });
    expect(await balances(h)).toStrictEqual({ owner_capital: -500_000, income_tax: 500_000 });
  });

  test('Pajak’s list follows this store’s book before the report is counted again', () => {
    const due = (month: string, paid: TaxPayment['paid'] = null): TaxPayment => ({
      month,
      amount: 500_000,
      dueOn: pphDueOn(month),
      paid,
    });
    const recorded = (id: string, taxMonth: string, voidedAt: number | null = null) =>
      ({
        id,
        kind: 'tax_paid',
        taxMonth,
        amount: 450_000,
        createdAt: Date.UTC(2026, 11, 12),
        voidedAt,
      }) as unknown as BookEntryRow;
    const elsewhere = { id: 'other', amount: 500_000, on: '2026-10-14', store: 'Sentani' };
    const now = taxPaymentsNow(
      [
        due('2026-09', elsewhere),
        due('2026-10', { ...elsewhere, id: 'void' }),
        due('2026-11'),
        due('2026-12'),
      ],
      [recorded('void', '2026-10', 1), recorded('new', '2026-11')],
    );
    expect(now.map((one) => [one.payment.paid?.id ?? null, one.entry?.id ?? null])).toEqual([
      ['other', null],
      [null, null],
      ['new', 'new'],
      [null, null],
    ]);
    expect(now[2]!.payment.paid).toEqual({
      id: 'new',
      amount: 450_000,
      on: '2026-12-12',
      store: null,
    });
  });

  test('only owners record them', async () => {
    h = await openRepairHarness(8103);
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
        },
        h.cashierId,
      ),
    ).rejects.toMatchObject({ code: 'PERMISSION_DENIED' });
  });
});

describe('equipment wears down evenly', () => {
  const equipment = { amount: 3_600_000, lifeMonths: 36, at: 1_000 };
  test('nothing before it was bought, all of it after its months, months adding up exactly', () => {
    expect(wornDown(equipment, 0)).toBe(0);
    expect(wornDown(equipment, 1_000 + MONTH_MS)).toBe(100_000);
    expect(wornDown(equipment, 1_000 + 40 * MONTH_MS)).toBe(3_600_000);
    let sum = 0;
    for (let month = 0; month < 40; month += 1) {
      sum +=
        wornDown(equipment, 1_000 + (month + 1) * MONTH_MS - 7) -
        wornDown(equipment, 1_000 + month * MONTH_MS - 7);
    }
    expect(sum).toBe(3_600_000);
  });
});

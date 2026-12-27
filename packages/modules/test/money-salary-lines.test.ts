// A month's pay in Kas: the drawer pays it, so every Kas reader sees "Gaji" leave the drawer and the
// drawer's figure counts it, but what one person was paid is the owners' (Gaji, `pay.read`). The
// read path leaves the amount out for anyone else, so no screen, sheet or export can show it.
import { afterEach, beforeAll, describe, expect, test } from 'vitest';

import { initI18n } from '@bolusi/i18n';

import { BUILT_IN_CATEGORY_LISTS, drawerMoves, historyLine } from '../src/money/kas.js';
import type { MoneyEntryRow } from '../src/money/queries.js';
import { moneySheet } from '../src/money/sheets.js';
import { monthOf } from '../src/pay/index.js';
import { openRepairHarness, type RepairHarness } from './support/repair-harness.js';

beforeAll(() => {
  initI18n({ locale: 'id' });
});

let h: RepairHarness | null = null;
afterEach(async () => {
  await h?.close();
  h = null;
});

const SALARY = 3_000_000;

async function paidSalary(harness: RepairHarness): Promise<void> {
  await harness.money(
    'moveCash',
    { kind: 'float', amount: 5_000_000, reason: 'Modal', account: null },
    harness.cashierId,
  );
  await harness.pay(
    'setTerms',
    { userId: harness.technicianId, salary: SALARY, commissionPercent: null },
    harness.storeOwnerId,
  );
  await harness.pay(
    'payMonth',
    {
      userId: harness.technicianId,
      month: monthOf(harness.now()),
      salary: SALARY,
      deduction: 0,
      account: 'cash',
      note: null,
      at: harness.now(),
    },
    harness.storeOwnerId,
  );
}

async function salaryLine(harness: RepairHarness, userId: string): Promise<MoneyEntryRow> {
  const { rows } = await harness.moneyQuery(
    'moneyEntries',
    { from: harness.now() - 86_400_000, to: harness.now() + 1 },
    userId,
  );
  const row = (rows as MoneyEntryRow[]).find((entry) => entry.kind === 'salary_paid');
  expect(row).toBeDefined();
  return row!;
}

describe('a month’s pay in Kas', () => {
  test('reads as Gaji without its amount to Kas readers who do not read pay', async () => {
    h = await openRepairHarness(9701);
    await paidSalary(h);
    for (const userId of [h.cashierId, h.managerId]) {
      const row = await salaryLine(h, userId);
      expect(row).toMatchObject({ amount: 0, amountHidden: true });
      const line = historyLine(row, [], [], BUILT_IN_CATEGORY_LISTS);
      expect(line).toMatchObject({ label: 'money.kas.salaryPaid', amount: '', signed: null });
      // The board's moves and the Excel sheet name it with no figure either.
      expect(drawerMoves([row], 'cash', BUILT_IN_CATEGORY_LISTS)[0]?.delta).toBeNull();
      const amount = moneySheet('Riwayat', (entry) =>
        historyLine(entry, [], [], BUILT_IN_CATEGORY_LISTS),
      ).columns.find((column) => column.kind === 'rp')!;
      expect(amount.value(row)).toBeNull();
    }
  });

  test('shows its amount to whoever reads pay, and the drawer counts it for everyone', async () => {
    h = await openRepairHarness(9702);
    await paidSalary(h);
    const row = await salaryLine(h, h.storeOwnerId);
    expect(row).toMatchObject({ amount: SALARY, amountHidden: false });
    expect(historyLine(row, [], [], BUILT_IN_CATEGORY_LISTS).signed).toBe(-SALARY);
    const drawer = await h.moneyQuery('cashDrawer', { drawer: 'cash' }, h.cashierId);
    expect((drawer.rows[0] as { expected: number }).expected).toBe(5_000_000 - SALARY);
  });

  test('Uang saat ini leaves it out of what went out for whoever does not read pay', async () => {
    h = await openRepairHarness(9703);
    await paidSalary(h);
    const cashOf = async (userId: string) => {
      const { rows } = await h!.moneyQuery(
        'moneyPositions',
        { from: h!.now() - 86_400_000, to: h!.now() + 1 },
        userId,
      );
      return (rows as { ref: string; in: number; out: number; balance: number | null }[]).find(
        (row) => row.ref === 'cash',
      );
    };
    expect(await cashOf(h.managerId)).toMatchObject({ in: 5_000_000, out: 0 });
    // Who counts blind is not given the drawer at all.
    expect(await cashOf(h.cashierId)).toBeUndefined();
    expect(await cashOf(h.storeOwnerId)).toMatchObject({ in: 5_000_000, out: SALARY });
  });
});

// A deposit the owner found missing from the statement (Cek catatan bank) gets a next step (owner
// decision 2026-12-09): a kasbon for whoever deposited it, or the store's loss. Either takes the
// deposit back off its bank account's book and closes the flag; only an owner does it, once.
import { sql } from 'kysely';
import { afterEach, beforeAll, describe, expect, test } from 'vitest';

import { DomainError, refusalKeyOf } from '@bolusi/core';
import { initI18n } from '@bolusi/i18n';

import { historyLine } from '../src/money/kas.js';
import { PROFIT_ACCOUNTS } from '../src/money/profit.js';
import type { MoneyEntryRow } from '../src/money/queries.js';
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

/** The cashier deposits 300.000 into the store's bank account, and the owner finds it missing. */
async function missingDeposit(harness: RepairHarness) {
  await harness.money(
    'moveCash',
    { kind: 'float', amount: 1_000_000, reason: 'Modal', account: null },
    harness.cashierId,
  );
  const { accountId } = (await harness.money(
    'saveAccount',
    { kind: 'transfer', name: 'BRI toko' },
    harness.ownerId,
  )) as { accountId: string };
  const account = `account:${accountId}`;
  const { entryId } = (await harness.money(
    'moveCash',
    { kind: 'deposit', amount: 300_000, reason: 'Setor', account, receipt: null },
    harness.cashierId,
  )) as { entryId: string };
  await harness.money('checkPayment', { entryId, outcome: 'missing' }, harness.ownerId);
  return { depositId: entryId, account };
}

async function openChecks(harness: RepairHarness): Promise<string[]> {
  return (await harness.moneyQuery('paymentChecks', {}, harness.ownerId)).rows.map(
    (row) => (row as { id: string }).id,
  );
}

/** What the store's books say is in one account: its debits less its credits. */
async function balanceOf(harness: RepairHarness, account: string): Promise<number> {
  const { rows } = await sql<{ net: number }>`
    SELECT COALESCE(SUM(debit) - SUM(credit), 0) AS net FROM money_lines WHERE account = ${account}
  `.execute(harness.db);
  return Number(rows[0]?.net ?? 0);
}

/** Refused before any rule: this person may not even ask (the server test grants it and the rule refuses). */
async function denied(p: Promise<unknown>): Promise<void> {
  const err = await p.then(
    () => new Error('expected a refusal, but the call resolved'),
    (e: unknown) => e,
  );
  expect(err).toBeInstanceOf(DomainError);
  expect((err as DomainError).code).toBe('PERMISSION_DENIED');
}

async function owedBy(harness: RepairHarness, userId: string): Promise<number> {
  const { rows } = await harness.payQuery('kasbonBalances', { userIds: [userId] }, harness.ownerId);
  return (rows[0] as { balance: number }).balance;
}

describe('"Jadikan kasbon"', () => {
  test('the depositor owes it, the bank book drops back, and the flag closes until it is cancelled', async () => {
    h = await openRepairHarness(9711);
    const { depositId, account } = await missingDeposit(h);
    expect(await openChecks(h)).toEqual([depositId]);
    expect(await balanceOf(h, account)).toBe(300_000);
    const settle = (extra: Record<string, unknown> = {}, userId = h!.ownerId) =>
      h!.pay(
        'kasbonFromDeposit',
        {
          depositId,
          userId: h!.cashierId,
          amount: 300_000,
          account,
          reason: 'Setoran tidak sampai',
          ...extra,
        },
        userId,
      );

    // Only for whoever deposited it, for the deposit's whole amount through its account.
    await refused(settle({ userId: h.technicianId }), 'money.refusal.notDepositor');
    await refused(settle({ amount: 250_000 }), 'money.refusal.depositMismatch');
    // Only an owner settles it.
    await denied(settle({}, h.managerId));

    const { advanceId } = (await settle()) as { advanceId: string };
    expect(await owedBy(h, h.cashierId)).toBe(300_000);
    expect(await balanceOf(h, account)).toBe(0);
    expect(await openChecks(h)).toEqual([]);

    // Settled once: not again, not ticked as found, not cancelled as a cash move.
    await refused(settle(), 'money.refusal.depositSettled');
    await refused(
      h.money('writeOffDeposit', { depositId, amount: 300_000, account, reason: 'x' }, h.ownerId),
      'money.refusal.depositSettled',
    );
    await refused(
      h.money('checkPayment', { entryId: depositId, outcome: 'matched' }, h.ownerId),
      'money.refusal.depositSettled',
    );
    await refused(
      h.money('voidCashMove', { entryId: depositId, reason: 'Salah' }, h.ownerId),
      'money.refusal.depositSettled',
    );

    // The kasbon cancelled (it turned up after all): the deposit waits on the owner again.
    await h.pay('voidAdvance', { id: advanceId, reason: 'Setoran ketemu' }, h.ownerId);
    expect(await openChecks(h)).toEqual([depositId]);
    expect(await balanceOf(h, account)).toBe(300_000);
    await h.money('checkPayment', { entryId: depositId, outcome: 'matched' }, h.ownerId);
    expect(await openChecks(h)).toEqual([]);
  });
});

describe('"Catat sebagai kerugian"', () => {
  test('writes the deposit off the bank book as a loss, shown in Kas, and closes the flag', async () => {
    h = await openRepairHarness(9712);
    const { depositId, account } = await missingDeposit(h);
    const writeOff = (extra: Record<string, unknown> = {}, userId = h!.ownerId) =>
      h!.money(
        'writeOffDeposit',
        { depositId, amount: 300_000, account, reason: 'Hilang di jalan', ...extra },
        userId,
      );
    await refused(writeOff({ amount: 300_001 }), 'money.refusal.depositMismatch');
    await denied(writeOff({}, h.managerId));
    const { entryId } = (await writeOff()) as { entryId: string };
    expect(await balanceOf(h, account)).toBe(0);
    expect(await balanceOf(h, 'expense')).toBe(300_000);
    // In Kas's book with the deposit, never the owners': Laba rugi reads it as a store cost.
    const owners = await sql<{ n: number }>`
      SELECT COUNT(*) AS n FROM money_owner_lines WHERE entry_id = ${entryId}
    `.execute(h.db);
    expect(Number(owners.rows[0]?.n)).toBe(0);
    expect(PROFIT_ACCOUNTS.get('expense')).toBe('costs');
    expect(await openChecks(h)).toEqual([]);
    await refused(writeOff(), 'money.refusal.depositSettled');

    const { rows } = await h.moneyQuery(
      'moneyEntries',
      { from: h.now() - 86_400_000, to: h.now() + 1 },
      h.ownerId,
    );
    const entry = rows.find((row) => (row as MoneyEntryRow).id === entryId) as MoneyEntryRow;
    const line = historyLine(entry, [], [], { expense: [], income: [] } as never);
    expect(line).toMatchObject({ label: 'money.kas.depositLoss', signed: -300_000 });
    expect(line.details).toContain('Hilang di jalan');
  });

  test('only a deposit flagged missing: one not checked yet, or found, is refused', async () => {
    h = await openRepairHarness(9713);
    const { depositId, account } = await missingDeposit(h);
    await h.money('checkPayment', { entryId: depositId, outcome: 'matched' }, h.ownerId);
    await refused(
      h.money(
        'writeOffDeposit',
        { depositId, amount: 300_000, account, reason: 'Hilang' },
        h.ownerId,
      ),
      'money.refusal.depositNotMissing',
    );
  });
});

describe('"Setor ke pemilik"', () => {
  /** 300.000 taken out of the drawer for the owner by the cashier. */
  const handOver = async (harness: RepairHarness, userId = harness.cashierId) => {
    await harness.money(
      'moveCash',
      { kind: 'float', amount: 1_000_000, reason: 'Modal', account: null },
      harness.cashierId,
    );
    const { entryId } = (await harness.money(
      'moveCash',
      { kind: 'withdrawal', amount: 300_000, reason: 'Untuk pemilik', account: null },
      userId,
    )) as { entryId: string };
    return entryId;
  };
  const waiting = async (harness: RepairHarness, userId = harness.ownerId) =>
    (await harness.moneyQuery('cashHandovers', {}, userId)).rows.map((row) => {
      const { id, checkedOutcome } = row as MoneyEntryRow;
      return { id, checkedOutcome };
    });

  test('waits for an owner to say they got it, and leaves once they did', async () => {
    h = await openRepairHarness(9714);
    const entryId = await handOver(h);
    expect(await waiting(h)).toEqual([{ id: entryId, checkedOutcome: null }]);
    // Asked of one person, as before they leave, only theirs is counted.
    const from = async (createdBy: string) =>
      (await h!.moneyQuery('cashHandovers', { createdBy }, h!.ownerId)).rows.length;
    expect(await from(h.cashierId)).toBe(1);
    expect(await from(h.technicianId)).toBe(0);
    // Whoever checks payments but is no owner did not receive it.
    await denied(h.money('checkPayment', { entryId, outcome: 'matched' }, h.managerId));
    await h.money('checkPayment', { entryId, outcome: 'matched' }, h.ownerId);
    expect(await waiting(h)).toEqual([]);
    // Taken back, it waits again; Cek catatan bank, the bank's list, never shows it.
    await h.money('checkPayment', { entryId, outcome: null }, h.ownerId);
    expect(await waiting(h)).toEqual([{ id: entryId, checkedOutcome: null }]);
    expect(await openChecks(h)).toEqual([]);
  });

  test('what an owner took out themselves is not asked about, and they cannot answer it', async () => {
    h = await openRepairHarness(9715);
    const entryId = await handOver(h, h.ownerId);
    expect(await waiting(h)).toEqual([]);
    await refused(
      h.money('checkPayment', { entryId, outcome: 'matched' }, h.ownerId),
      'money.refusal.ownEntry',
    );
  });

  test('cash that never came becomes a kasbon off what the owner took, until it is cancelled', async () => {
    h = await openRepairHarness(9716);
    const depositId = await handOver(h);
    expect(await balanceOf(h, 'owner_draw')).toBe(300_000);
    const settle = (extra: Record<string, unknown> = {}) =>
      h!.pay(
        'kasbonFromDeposit',
        {
          depositId,
          userId: h!.cashierId,
          amount: 300_000,
          account: 'owner_draw',
          reason: 'Uang tidak sampai',
          ...extra,
        },
        h!.ownerId,
      );
    // Not before the owner said it did not come, and never out of the drawer a second time.
    await refused(settle(), 'money.refusal.depositNotMissing');
    await h.money('checkPayment', { entryId: depositId, outcome: 'missing' }, h.ownerId);
    expect(await waiting(h)).toEqual([{ id: depositId, checkedOutcome: 'missing' }]);
    await refused(settle({ account: 'cash' }), 'money.refusal.depositMismatch');
    const drawer = await balanceOf(h, 'cash');
    const { advanceId } = (await settle()) as { advanceId: string };
    expect(await owedBy(h, h.cashierId)).toBe(300_000);
    expect(await balanceOf(h, 'owner_draw')).toBe(0);
    expect(await balanceOf(h, 'cash')).toBe(drawer);
    expect(await waiting(h)).toEqual([]);
    await refused(
      h.money('voidCashMove', { entryId: depositId, reason: 'Salah' }, h.ownerId),
      'money.refusal.depositSettled',
    );
    await h.pay('voidAdvance', { id: advanceId, reason: 'Uang sampai' }, h.ownerId);
    expect(await waiting(h)).toEqual([{ id: depositId, checkedOutcome: 'missing' }]);
    await h.money('checkPayment', { entryId: depositId, outcome: 'matched' }, h.ownerId);
    expect(await waiting(h)).toEqual([]);
  });

  test('cash that never came is written off as a store cost, off what the owner took', async () => {
    h = await openRepairHarness(9717);
    const depositId = await handOver(h);
    await h.money('checkPayment', { entryId: depositId, outcome: 'missing' }, h.ownerId);
    await h.money(
      'writeOffDeposit',
      { depositId, amount: 300_000, account: 'owner_draw', reason: 'Hilang di jalan' },
      h.ownerId,
    );
    expect(await balanceOf(h, 'owner_draw')).toBe(0);
    expect(await balanceOf(h, 'expense')).toBe(300_000);
    expect(await waiting(h)).toEqual([]);
  });
});

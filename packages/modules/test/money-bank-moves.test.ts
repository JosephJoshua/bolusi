// "Pindah dari rekening" (product-scope.md): an owner moves money out of a bank account into a
// drawer or another account, with what the bank took for it. The books stay balanced, the drawer's
// next count expects the cash, a cancel takes the charge back too, and only owners do any of it.
import { afterEach, expect, test } from 'vitest';

import { DomainError } from '@bolusi/core';
import { initI18n } from '@bolusi/i18n';

import { bankLedger } from '../src/money/bank-ledger.js';
import {
  DEFAULT_COST_LIMIT,
  MONEY_APPROVAL_KIND,
  MONEY_PERMISSION,
} from '../src/money/constants.js';
import type { MoneyEntryRow } from '../src/money/queries.js';
import { BUILT_IN_CATEGORY_LISTS, historyLine } from '../src/money/kas.js';
import { storeMoneyIn, type StatementReads } from '../src/money/statement-claims.js';
import { openRepairHarness, type RepairHarness } from './support/repair-harness.js';

initI18n({ locale: 'id' });

let h: RepairHarness | null = null;
afterEach(async () => {
  await h?.close();
  h = null;
});

async function world(seed: number, options?: Parameters<typeof openRepairHarness>[2]) {
  const harness = await openRepairHarness(seed, undefined, options);
  h = harness;
  const bank = async (name: string): Promise<string> => {
    const saved = await harness.money('saveAccount', { kind: 'transfer', name }, harness.ownerId);
    return `account:${(saved as { accountId: string }).accountId}`;
  };
  /** What each account holds, over both books. */
  const held = async (...accounts: string[]): Promise<number[]> => {
    const lines = [
      ...(await harness.db.selectFrom('moneyLines').selectAll().execute()),
      ...(await harness.db.selectFrom('moneyOwnerLines').selectAll().execute()),
    ];
    const total = lines.reduce((sum, l) => sum + Number(l.debit) - Number(l.credit), 0);
    expect(total).toBe(0);
    return accounts.map((account) =>
      lines
        .filter((l) => l.account === account)
        .reduce((sum, l) => sum + Number(l.debit) - Number(l.credit), 0),
    );
  };
  const move = async (input: object, who = harness.ownerId) =>
    (await harness.money('moveBankMoney', { fee: 0, ...input }, who)) as { entryId: string };
  return { harness, bca: await bank('BCA'), bri: await bank('BRI'), held, move };
}

test('into a drawer: the drawer holds it, the bank is down by it and by the charge', async () => {
  const w = await world(8401);
  const { entryId } = await w.move({ from: w.bca, to: 'cash', amount: 500_000, fee: 7_500 });
  expect(await w.held('cash', w.bca, 'bank_fees')).toStrictEqual([500_000, -507_500, 7_500]);
  const { rows } = await w.harness.moneyQuery('cashDrawer', {}, w.harness.ownerId);
  expect((rows[0] as { expected: number }).expected).toBe(500_000);
  // Cancelled as a mistake: the charge goes with it.
  await w.harness.money('voidCashMove', { entryId, reason: 'Salah' }, w.harness.ownerId);
  expect(await w.held('cash', w.bca, 'bank_fees')).toStrictEqual([0, 0, 0]);
});

test('between accounts: only the owners’ book has it, and a cancel takes both back', async () => {
  const w = await world(8402);
  const { entryId } = await w.move({ from: w.bca, to: w.bri, amount: 2_000_000, fee: 2_500 });
  expect(await w.held(w.bca, w.bri, 'bank_fees')).toStrictEqual([-2_002_500, 2_000_000, 2_500]);
  expect(await w.harness.db.selectFrom('moneyLines').selectAll().execute()).toStrictEqual([]);
  await w.harness.money('voidBankMove', { entryId, reason: 'Salah' }, w.harness.ownerId);
  expect(await w.held(w.bca, w.bri, 'bank_fees')).toStrictEqual([0, 0, 0]);
  await expect(
    w.harness.money('voidBankMove', { entryId, reason: 'Salah' }, w.harness.ownerId),
  ).rejects.toBeInstanceOf(DomainError);
});

test('money left in an account since switched off can still be moved out, never in', async () => {
  const w = await world(8405);
  await w.move({ from: w.bca, to: w.bri, amount: 300_000 });
  await w.harness.money(
    'saveAccount',
    { accountId: w.bri.slice('account:'.length), kind: 'transfer', name: 'BRI', active: false },
    w.harness.ownerId,
  );
  await w.move({ from: w.bri, to: w.bca, amount: 200_000 });
  await w.move({ from: w.bri, to: 'cash', amount: 100_000 });
  expect(await w.held('cash', w.bca, w.bri)).toStrictEqual([100_000, -100_000, 0]);
  await expect(w.move({ from: w.bca, to: w.bri, amount: 1_000 })).rejects.toBeInstanceOf(
    DomainError,
  );
});

test('a charge alone taken back leaves the move', async () => {
  const w = await world(8403);
  await w.move({ from: w.bca, to: w.bri, amount: 100_000, fee: 6_500 });
  const charge = await w.harness.db
    .selectFrom('moneyOwnerEntries')
    .select('id')
    .where('kind', '=', 'bank_charged')
    .executeTakeFirstOrThrow();
  await w.harness.money('voidBankMove', { entryId: charge.id, reason: 'x' }, w.harness.ownerId);
  expect(await w.held(w.bca, w.bri, 'bank_fees')).toStrictEqual([-100_000, 100_000, 0]);
});

test('only an owner moves it', async () => {
  const w = await world(8404);
  for (const who of [w.harness.managerId, w.harness.cashierId]) {
    await expect(w.move({ from: w.bca, to: 'cash', amount: 100_000 }, who)).rejects.toBeInstanceOf(
      DomainError,
    );
  }
  expect(await w.held('cash', w.bca)).toStrictEqual([0, 0]);
});

test('the owner’s own money through a bank: Riwayat names it, the statement finds it, a cancel empties it', async () => {
  const w = await world(8406);
  const own = (kind: string, amount: number) =>
    w.harness.money(
      'moveCash',
      { kind, amount, reason: 'Keluarga', drawer: w.bca },
      w.harness.ownerId,
    ) as Promise<{ entryId: string }>;
  const into = await own('float', 900_000);
  const out = await own('withdrawal', 400_000);
  expect(await w.held(w.bca, 'owner_capital', 'owner_draw')).toStrictEqual([
    500_000, -900_000, 400_000,
  ]);

  const days = { from: 0, to: w.harness.now() + 1 };
  const { rows } = await w.harness.moneyQuery('moneyEntries', days, w.harness.ownerId);
  const lines = (rows as MoneyEntryRow[]).map((row) => {
    const line = historyLine(row, [], [], BUILT_IN_CATEGORY_LISTS);
    return [row.id, line.label, line.signed, line.neutral, line.details.includes('Keluarga')];
  });
  expect(lines).toHaveLength(2);
  expect(lines).toContainEqual([into.entryId, 'money.moveKind.ownerIn', 900_000, false, true]);
  expect(lines).toContainEqual([out.entryId, 'money.moveKind.ownerOut', -400_000, false, true]);
  // No one below an owner is shown either.
  expect(
    (await w.harness.moneyQuery('moneyEntries', days, w.harness.managerId)).rows,
  ).toStrictEqual([]);

  const reads = {
    query: (name: string, input: object) =>
      w.harness.moneyQuery(name as never, input as never, w.harness.ownerId),
    hasPermission: () => true,
  } as unknown as StatementReads;
  const { others } = await storeMoneyIn(reads, {
    bankId: w.bca.slice('account:'.length),
    qrisIds: [],
    cardIds: [],
    from: 0,
    before: days.to,
  });
  expect(others.map(({ id }) => id)).toStrictEqual([into.entryId]);
  // The store's records begin with it, so a bank file asks about the days since.
  const ledger = await bankLedger(w.harness.db, [w.harness.storeId], {
    bankId: w.bca.slice('account:'.length),
    qrisIds: [],
    cardIds: [],
    from: 0,
    before: days.to,
  });
  expect(ledger.since).not.toBeNull();

  for (const { entryId } of [into, out]) {
    await w.harness.money('voidBankMove', { entryId, reason: 'Salah' }, w.harness.ownerId);
  }
  expect(await w.held(w.bca, 'owner_capital', 'owner_draw')).toStrictEqual([0, 0, 0]);
});

test('from a statement line: the bank’s words stay with the owner’s own', async () => {
  const w = await world(8407);
  const from = (reason: string) =>
    w.harness.money(
      'moveCash',
      {
        kind: 'withdrawal',
        amount: 1_000,
        reason,
        drawer: w.bca,
        bankLine: 'TRSF E-BANKING DB 1234',
      },
      w.harness.ownerId,
    );
  await from('Uang sekolah');
  await from('TRSF E-BANKING DB 1234');
  const rows = await w.harness.db.selectFrom('moneyOwnerEntries').select('name').execute();
  expect(rows.map(({ name }) => name).sort()).toStrictEqual([
    'TRSF E-BANKING DB 1234',
    'Uang sekolah · TRSF E-BANKING DB 1234',
  ]);
});

test('a Manajer who keeps the accounts takes the owner’s money out of a bank only within the day’s limit', async () => {
  const w = await world(8408, { managerAlso: [MONEY_PERMISSION.recordAccountMoney] });
  const take = (amount: number) =>
    w.harness.money(
      'moveCash',
      { kind: 'withdrawal', amount, reason: 'Untuk pemilik', drawer: w.bca },
      w.harness.managerId,
    );
  await take(DEFAULT_COST_LIMIT - 100_000);
  await expect(take(100_001)).rejects.toMatchObject({ code: 'PERMISSION_DENIED' });
  await take(100_000);
  const today = await w.harness.moneyQuery(
    'cashedOutToday',
    { drawer: w.bca, at: w.harness.now() },
    w.harness.managerId,
  );
  expect(today.rows).toStrictEqual([{ limit: DEFAULT_COST_LIMIT, total: DEFAULT_COST_LIMIT }]);
});

test('a cost paid from a bank account counts toward the same day’s limit, and may be approved', async () => {
  const w = await world(8409, { managerAlso: [MONEY_PERMISSION.recordAccountMoney] });
  const h = w.harness;
  const cost = (amount: number, drawer: string, photo: number, entryId?: string) =>
    h.money(
      'moveCash',
      { kind: 'expense', amount, reason: 'Listrik', drawer, receipt: h.photo(photo), entryId },
      h.managerId,
    );
  await h.money(
    'moveCash',
    { kind: 'float', amount: 2_000_000, reason: 'Modal', account: null },
    h.cashierId,
  );
  await cost(300_000, w.bca, 1);
  await expect(cost(200_001, 'cash', 2)).rejects.toMatchObject({ code: 'PERMISSION_DENIED' });
  await cost(200_000, 'cash', 3);
  const input = {
    entryId: '01920000-0000-7000-8000-00000000c057',
    kind: 'expense',
    amount: 900_000,
    reason: 'Sewa',
  };
  const { requestId } = (await h.approvals(
    'requestApproval',
    { kind: MONEY_APPROVAL_KIND.cashOut, input: { ...input, drawer: w.bca }, reason: 'Sewa' },
    h.managerId,
  )) as { requestId: string };
  await h.approvals('approveRequest', { requestId }, h.ownerId);
  // From the account it was approved for, not the drawer.
  await expect(cost(900_000, 'cash', 4, input.entryId)).rejects.toMatchObject({
    code: 'PERMISSION_DENIED',
  });
  await cost(900_000, w.bca, 5, input.entryId);
});

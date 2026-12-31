// The bank account behind a transfer method: saved with it, kept by a save that does not name it,
// and read by the papers that say where to pay.
import { initI18n } from '@bolusi/i18n';
import { afterEach, beforeAll, expect, test } from 'vitest';

import enCatalog from '../src/money/i18n/en.json' with { type: 'json' };
import idCatalog from '../src/money/i18n/id.json' with { type: 'json' };
import { registerMoneyCatalog } from '../src/money/i18n.js';
import { payableTo } from '../src/money/bank-account.js';
import { bankGroups, bankOf, takenAtCounter } from '../src/money/paid-into.js';
import type { MoneyPositionRow, PaymentAccountRow } from '../src/money/queries.js';
import { banksNow } from '../src/money/positions.js';
import { openRepairHarness, type RepairHarness } from './support/repair-harness.js';

let h: RepairHarness | undefined;
beforeAll(() => {
  initI18n({ locale: 'id' });
  registerMoneyCatalog({ id: idCatalog, en: enCatalog });
});
afterEach(async () => {
  await h?.close();
  h = undefined;
});

const BCA = { bank: 'BCA', number: '1234567890', holder: 'Bolusi Cell' };

async function open(seed: number) {
  const harness = await openRepairHarness(seed);
  h = harness;
  return {
    save: async (input: Record<string, unknown>) =>
      (
        (await harness.money('saveAccount', input, harness.ownerId)) as {
          readonly accountId: string;
        }
      ).accountId,
    read: async () =>
      (await harness.moneyQuery('paymentAccounts', { includeInactive: true }, harness.cashierId))
        .rows as readonly PaymentAccountRow[],
  };
}

test('a transfer method keeps its bank account until it is changed or taken off', async () => {
  const { save, read } = await open(9641);
  const method = { kind: 'transfer', name: 'Transfer BCA' };
  const accountId = await save({ ...method, bank: BCA });
  expect(payableTo(await read())).toEqual([BCA]);
  // Renamed alone: the account stays.
  await save({ ...method, accountId, name: 'BCA toko' });
  expect((await read())[0]).toMatchObject({ name: 'BCA toko', bank: BCA });
  // Switched off, customers are no longer sent to it.
  await save({ ...method, accountId, active: false });
  expect(payableTo(await read())).toEqual([]);
  await save({ ...method, accountId, bank: null });
  expect((await read())[0]!.bank).toBeUndefined();
});

test('only a transfer has one, with a number of digits alone', async () => {
  const { save } = await open(9642);
  await expect(save({ kind: 'qris', name: 'QRIS BCA', bank: BCA })).rejects.toThrow();
  await expect(
    save({ kind: 'transfer', name: 'BCA', bank: { ...BCA, number: '123-456' } }),
  ).rejects.toThrow();
});

test('a QRIS code or card machine keeps the bank account it is paid into until it is changed', async () => {
  const { save, read } = await open(9643);
  const bca = await save({ kind: 'transfer', name: 'BCA toko' });
  const accountId = await save({ kind: 'qris', name: 'QRIS BCA' });
  const bankName = async () => {
    const rows = await read();
    return (
      bankOf(
        rows.find((row) => row.id === accountId)!,
        rows,
      )?.name ?? null
    );
  };
  // The only bank account there is, until there are two.
  expect(await bankName()).toBe('BCA toko');
  const bni = await save({ kind: 'transfer', name: 'BNI toko' });
  expect(await bankName()).toBeNull();
  await save({ kind: 'qris', name: 'QRIS BCA', accountId, paidInto: bca });
  expect(await bankName()).toBe('BCA toko');
  // An app that knows nothing of it renames the code: it is still paid into the same account.
  await save({ kind: 'qris', name: 'QRIS kasir', accountId });
  expect(await bankName()).toBe('BCA toko');
  await save({ kind: 'qris', name: 'QRIS kasir', accountId, paidInto: bni });
  expect(await bankName()).toBe('BNI toko');
  await save({ kind: 'qris', name: 'QRIS kasir', accountId, paidInto: null });
  const rows = await read();
  expect(await bankName()).toBeNull();
  // Those of no account lead, to be put right.
  expect(bankGroups(rows).map(({ bank, methods }) => [bank?.name, methods.length])).toEqual([
    [undefined, 1],
    ['BCA toko', 0],
    ['BNI toko', 0],
  ]);
});

test('a method is paid into a bank account alone, one its store uses', async () => {
  const { save } = await open(9644);
  const qris = await save({ kind: 'qris', name: 'QRIS BCA' });
  const bca = await save({ kind: 'transfer', name: 'BCA toko' });
  await expect(save({ kind: 'edc', name: 'EDC', paidInto: qris })).rejects.toThrow();
  await expect(save({ kind: 'transfer', name: 'BRI', paidInto: bca })).rejects.toThrow();
  await expect(
    save({ kind: 'edc', name: 'EDC', paidInto: '01920000-0000-7000-8000-0000000000ff' }),
  ).rejects.toThrow();
  await expect(save({ kind: 'qris', name: 'Q', takesTransfers: false })).rejects.toThrow();
});

test('a bank account switched off takes no new method, and keeps those paid into it', async () => {
  const { save, read } = await open(9646);
  const bca = await save({ kind: 'transfer', name: 'BCA toko' });
  const accountId = await save({ kind: 'qris', name: 'QRIS BCA', paidInto: bca });
  await save({ kind: 'transfer', name: 'BCA toko', accountId: bca, active: false });
  await expect(save({ kind: 'edc', name: 'EDC BCA', paidInto: bca })).rejects.toThrow();
  await save({ kind: 'qris', name: 'QRIS kasir', accountId, paidInto: bca });
  const rows = await read();
  const saved = (name: string) => rows.find((row) => row.name === name)!;
  expect(bankOf(saved('QRIS kasir'), rows)?.id).toBe(bca);
  // Nobody said where this one pays: the new account is not taken for the old one's money.
  await save({ kind: 'transfer', name: 'BNI toko' });
  await save({ kind: 'edc', name: 'EDC toko' });
  const now = await read();
  expect(
    bankOf(
      now.find(({ name }) => name === 'EDC toko')!,
      now,
    ),
  ).toBeNull();
});

test('a head-office method pays into an account every store of it uses', async () => {
  const { read } = await open(9647);
  const other = '01920000-0000-7000-8000-0000000005b2';
  const third = '01920000-0000-7000-8000-0000000005b3';
  const central = async (input: Record<string, unknown>) =>
    ((await h!.money('saveCentralAccount', input, h!.ownerId)) as { readonly accountId: string })
      .accountId;
  const storeIds = [h!.storeId, other];
  const paidInto = await central({ kind: 'transfer', name: 'BCA pusat', storeIds });
  await central({ kind: 'qris', name: 'QRIS dua toko', storeIds, paidInto });
  for (const reach of [[h!.storeId, third], []]) {
    await expect(
      central({ kind: 'qris', name: 'QRIS semua', storeIds: reach, paidInto }),
    ).rejects.toThrow();
  }
  // Said nowhere, one used by more stores than the only account has none.
  await central({ kind: 'edc', name: 'EDC semua', storeIds: [] });
  const rows = await read();
  expect(rows.map((row) => [row.name, bankOf(row, rows)?.name ?? null])).toEqual([
    ['BCA pusat', 'BCA pusat'],
    ['EDC semua', null],
    ['QRIS dua toko', 'BCA pusat'],
  ]);
});

test('a bank account that only takes QRIS or card money is no choice at the counter', async () => {
  const { save, read } = await open(9645);
  await save({ kind: 'transfer', name: 'BNI toko', bank: BCA, takesTransfers: false });
  await save({ kind: 'edc', name: 'EDC BNI' });
  const rows = await read();
  expect(takenAtCounter(rows).map(({ name }) => name)).toEqual(['EDC BNI']);
  expect(payableTo(rows)).toEqual([]);
});

test('a bank account holds what its QRIS and card machine took, for whoever may read all of it', () => {
  const account = (id: string, kind: string, over: object = {}) =>
    ({
      id,
      kind,
      name: id,
      active: true,
      central: false,
      storeIds: [],
      ...over,
    }) as PaymentAccountRow;
  const held = (id: string, kind: string, balance: number | null, started = false) =>
    ({
      ref: `account:${id}`,
      kind,
      name: id,
      main: false,
      balance,
      started,
      active: true,
      in: 0,
      out: 0,
    }) as MoneyPositionRow;
  const accounts = [
    account('bca', 'transfer'),
    account('bni', 'transfer'),
    account('qris', 'qris', { paidInto: 'bca' }),
    // Switched off, what it took is still in the account.
    account('old', 'qris', { paidInto: 'bca', active: false }),
    account('edc', 'edc', { paidInto: 'bca' }),
    account('loose', 'qris'),
  ];
  const rows = [
    held('bca', 'transfer', 1_000_000, true),
    held('bni', 'transfer', 50_000),
    held('qris', 'qris', 200_000),
    held('old', 'qris', 30_000),
    held('edc', 'edc', 4_000),
    held('loose', 'qris', 7_000),
  ];
  const view = (at: readonly MoneyPositionRow[], stores = 1) =>
    banksNow(at, accounts, stores).map(({ name, balance, includes }) => [name, balance, includes]);
  expect(view(rows)).toEqual([
    ['bca', 1_234_000, 'qris, edc'],
    // Its starting balance is not recorded, so no figure is given for it.
    ['bni', null, null],
    ['loose', 7_000, null],
  ]);
  // Switched off, the account stays while a method still pays into it, and so does what no account
  // can be told of.
  const off = accounts.map((row) => (row.kind === 'transfer' ? { ...row, active: false } : row));
  expect(banksNow(rows, off, 1).map(({ name, balance }) => [name, balance])).toEqual([
    ['bca', 1_234_000],
    ['bni', null],
    ['loose', 7_000],
  ]);
  // Someone who may not read the card machine is told no balance short of it.
  expect(view(rows.filter(({ ref }) => ref !== 'account:edc'))).toEqual([
    ['bni', null, null],
    ['loose', 7_000, null],
  ]);
});

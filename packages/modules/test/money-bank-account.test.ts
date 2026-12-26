// The bank account behind a transfer method: saved with it, kept by a save that does not name it,
// and read by the papers that say where to pay.
import { afterEach, expect, test } from 'vitest';

import { payableTo } from '../src/money/bank-account.js';
import type { PaymentAccountRow } from '../src/money/queries.js';
import { openRepairHarness, type RepairHarness } from './support/repair-harness.js';

let h: RepairHarness | undefined;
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

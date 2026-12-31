// Kasbon paid back on a phone that had not heard of a write-off or a payout's installment: the cash
// did come in, so it stands, the kasbon reads below zero (the store owes it back) and the server
// flags it for an owner (`kasbonOverpaid`). Found by the Gaji walks (gaji-walk-model.test.ts).
import { refusalKeyOf } from '@bolusi/core';
import { formatMoney, initI18n } from '@bolusi/i18n';
import { afterEach, beforeAll, describe, expect, test } from 'vitest';

import { kasbonOverpaid } from '../src/pay/advances.js';
import { PAY_OP } from '../src/pay/constants.js';
import { tpay } from '../src/pay/i18n.js';
import { kasbonBoardLine, kasbonFact } from '../src/pay/statement-view.js';
import type { RepairHarness } from './support/repair-harness.js';
import { walkStore } from './support/walk-store.js';

beforeAll(() => {
  initI18n({ locale: 'id' });
});

const open: RepairHarness[] = [];
afterEach(async () => {
  for (const h of open.splice(0)) await h.close();
});

async function balanceOf(h: RepairHarness, userId: string): Promise<number> {
  return (
    (await h.payQuery('kasbonBalances', { userIds: [userId] }, h.ownerId)).rows[0] as {
      balance: number;
    }
  ).balance;
}

async function lastOf(h: RepairHarness, type: string) {
  return (await h.ownOps()).filter((op) => op.type === type).at(-1)!;
}

describe('kasbon paid back after it was settled elsewhere', () => {
  test('after a write-off: the repayment stands, the store owes it back, and it is flagged', async () => {
    const { owner, counter, server, push, pull, syncAll, refused } = await walkStore(9810, open);
    const kasir = counter.cashierId;
    await counter.money(
      'moveCash',
      { kind: 'float', amount: 1_000_000, reason: 'Modal' },
      counter.managerId,
    );
    await counter.pay(
      'giveAdvance',
      { userId: kasir, amount: 500_000, account: 'cash', reason: 'Sewa', installment: 250_000 },
      counter.storeOwnerId,
    );
    await syncAll();
    // The owner writes it off; the counter, offline, takes 300k of it back in cash.
    await owner.pay('writeOffAdvance', { userId: kasir, reason: 'Keluar' }, owner.ownerId);
    await counter.pay(
      'repayAdvance',
      { userId: kasir, amount: 300_000, account: 'cash', note: null },
      counter.managerId,
    );
    const repayment = await lastOf(counter, PAY_OP.advanceSettled);
    await push(owner);
    await push(counter);
    await pull(owner);
    await pull(counter);
    expect(refused).toEqual([]);
    for (const h of [owner, counter, server]) expect(await balanceOf(h, kasir)).toBe(-300_000);
    expect(await kasbonOverpaid(server.db as never, repayment)).toBe(true);
    // The write-off itself, and a repayment that leaves something owed, are not.
    expect(
      await kasbonOverpaid(server.db as never, await lastOf(owner, PAY_OP.advanceSettled)),
    ).toBe(false);
    // What the owner reads in Perlu dicek: whose, how much, and the store owing it now.
    const [row] = (
      await server.payQuery('repaymentsById', { ids: [repayment.entityId] }, server.ownerId)
    ).rows as { userId: string; amount: number; balance: number; via: string }[];
    expect(row).toMatchObject({ userId: kasir, amount: 300_000, balance: -300_000, via: 'cash' });
    // Gaji reads it as owed back, never as kasbon left.
    expect(kasbonFact(-300_000)).toEqual({
      label: tpay('pay.person.kasbonOver'),
      value: formatMoney(300_000),
    });
    expect(kasbonFact(300_000).label).toBe(tpay('pay.person.kasbon'));
    expect(kasbonBoardLine(-300_000)).toBe(
      tpay('pay.board.kasbonOver', { amount: formatMoney(300_000) }),
    );
    expect(kasbonBoardLine(0)).toBeNull();
    // Nothing is left to take off pay or write off.
    const kasbon = (await server.payQuery('kasbon', { userId: kasir }, server.ownerId)).rows[0] as {
      installment: number;
    };
    expect(kasbon.installment).toBe(0);
    await expect(
      server.pay('writeOffAdvance', { userId: kasir, reason: 'Lagi' }, server.ownerId),
    ).rejects.toThrow();
  });

  test('on the device that knows the balance, paying back more is still refused', async () => {
    const { counter } = await walkStore(9820, open);
    const kasir = counter.cashierId;
    await counter.money(
      'moveCash',
      { kind: 'float', amount: 1_000_000, reason: 'Modal' },
      counter.managerId,
    );
    await counter.pay(
      'giveAdvance',
      { userId: kasir, amount: 200_000, account: 'cash', reason: 'Sewa', installment: 100_000 },
      counter.storeOwnerId,
    );
    const refusal = await counter
      .pay(
        'repayAdvance',
        { userId: kasir, amount: 200_001, account: 'cash', note: null },
        counter.managerId,
      )
      .then(
        () => null,
        (error: unknown) => refusalKeyOf(error),
      );
    expect(refusal).toBe('pay.refusal.aboveBalance');
  });
});

// The store's own QRIS in Cek catatan bank (owner decision 2026-12-26): the bank pays it out in
// batches, so an owner ticks off a day's total, and looks at single payments only where it differs.
import { afterEach, beforeAll, describe, expect, test } from 'vitest';

import { DomainError, refusalKeyOf } from '@bolusi/core';
import { initI18n } from '@bolusi/i18n';
import { storeDayBounds, storeDayOf } from '@bolusi/schemas';

import {
  checkGroups,
  checksCount,
  itemAmount,
  itemLine,
  liveSet,
  type PaymentChecks,
} from '../src/money/payment-checks.js';
import enCatalog from '../src/money/i18n/en.json' with { type: 'json' };
import idCatalog from '../src/money/i18n/id.json' with { type: 'json' };
import { registerMoneyCatalog } from '../src/money/i18n.js';
import type { QrisDayRow } from '../src/money/qris-days.js';
import type { MoneyEntryRow } from '../src/money/queries.js';
import { REPAIR_DOCUMENT_KIND } from '../src/repair/money-document.js';
import { intake, openRepairHarness, type RepairHarness } from './support/repair-harness.js';

let h: RepairHarness;
afterEach(() => h.close());
beforeAll(() => {
  initI18n({ locale: 'id' });
  registerMoneyCatalog({ id: idCatalog, en: enCatalog });
});

const DAY = 86_400_000;

async function shop(seed: number) {
  h = await openRepairHarness(seed);
  const { ticketId, ticketNumber } = (await h.run('openTicket', intake(h), h.cashierId)) as {
    ticketId: string;
    ticketNumber: string;
  };
  const document = { kind: REPAIR_DOCUMENT_KIND, id: ticketId, label: ticketNumber };
  const { accountId } = (await h.money(
    'saveAccount',
    { kind: 'qris', name: 'QRIS BCA' },
    h.storeOwnerId,
  )) as { accountId: string };
  const pay = async (amount: number, by = h.cashierId) => {
    h.advance(1_000);
    return (
      (await h.money(
        'receivePayments',
        { document, payments: [{ account: `account:${accountId}`, amount }] },
        by,
      )) as { entryIds: string[] }
    ).entryIds[0]!;
  };
  return { account: `account:${accountId}`, accountId, pay };
}

const days = async (input: object = {}) =>
  (await h.moneyQuery('qrisDays', input, h.storeOwnerId)) as unknown as {
    rows: QrisDayRow[];
    nextCursor: string | null;
  };
const singles = async (input: object = {}) =>
  ((await h.moneyQuery('paymentChecks', input, h.storeOwnerId)).rows as MoneyEntryRow[]).map(
    (row) => row.id,
  );
const answer = (entryIds: readonly string[], outcome: 'matched' | null, by = h.storeOwnerId) =>
  h.money('checkPayments', { entryIds, outcome }, by);
const checksOf = (rows: readonly QrisDayRow[]): PaymentChecks => ({
  rows: [],
  matched: [],
  cards: [],
  days: rows,
  more: false,
  customers: new Map(),
  accounts: [],
});

describe('a day of the store’s own QRIS', () => {
  test('is one line a store day, and one tick answers for all of it', async () => {
    const { account, pay } = await shop(9901);
    const first = [await pay(10_000), await pay(20_000)];
    const firstDay = storeDayBounds(h.now()).start;
    h.advance(DAY);
    const second = [await pay(5_000)];
    const { rows } = await days();
    expect(rows.map((row) => [row.account, row.day, row.total, row.entryIds])).toEqual([
      [account, firstDay, 30_000, first],
      [account, firstDay + DAY, 5_000, second],
    ]);
    expect(await singles()).toEqual([]);
    await answer(first, 'matched');
    expect((await days()).rows.map((row) => row.entryIds)).toEqual([second]);
    expect((await days({ matchedSince: 0 })).rows.map((row) => row.entryIds)).toEqual([first]);
    // Found today, it is still one line, not two payments.
    expect(await singles({ matchedSince: 0 })).toEqual([]);
    await answer(first, null);
    expect((await days()).rows).toHaveLength(2);
  });

  test('a payment that arrives after the tick comes back on its own line', async () => {
    const { pay } = await shop(9902);
    const seen = await pay(10_000);
    await answer([seen], 'matched');
    const late = await pay(7_000);
    expect((await days()).rows.map((row) => [row.total, row.entryIds])).toEqual([[7_000, [late]]]);
  });

  test('the one that never came in leaves the total and is listed alone', async () => {
    const { account, pay } = await shop(9903);
    const real = await pay(10_000);
    const never = await pay(25_000);
    await h.money('checkPayment', { entryId: never, outcome: 'missing' }, h.storeOwnerId);
    const [row] = (await days()).rows;
    expect([row!.total, row!.entryIds]).toEqual([10_000, [real]]);
    expect(await singles()).toEqual([never]);
    // Still among the day's payments, to take the answer back.
    const { rows } = await h.moneyQuery(
      'qrisDayPayments',
      { account, day: row!.day },
      h.storeOwnerId,
    );
    expect((rows as MoneyEntryRow[]).map((one) => [one.id, one.checkedOutcome])).toEqual([
      [real, null],
      [never, 'missing'],
    ]);
  });

  test('a cancelled payment is in no total', async () => {
    const { pay } = await shop(9904);
    await pay(10_000);
    const wrong = await pay(30_000);
    await h.money('voidPayment', { entryId: wrong, reason: 'Salah' }, h.storeOwnerId);
    expect((await days()).rows.map((row) => row.total)).toEqual([10_000]);
  });

  test('says what arrives after the bank’s fee, once an owner set one', async () => {
    const { accountId, pay } = await shop(9905);
    await pay(100_000);
    await pay(200_000);
    expect((await days()).rows[0]!.arrives).toBeNull();
    await h.money(
      'setMethodFee',
      { accountId, percent: 70, freeUpTo: 100_000, from: storeDayOf(h.now()) },
      h.storeOwnerId,
    );
    expect((await days()).rows[0]).toMatchObject({ total: 300_000, arrives: 298_600 });
  });

  test('one refused payment leaves the whole day unanswered', async () => {
    const { pay } = await shop(9906);
    const ids = [await pay(10_000), await pay(20_000)];
    await h.money('checkPayment', { entryId: ids[1]!, outcome: 'matched' }, h.storeOwnerId);
    const err = await answer(ids, 'matched').then(
      () => null,
      (e: unknown) => e,
    );
    expect(err).toBeInstanceOf(DomainError);
    expect(refusalKeyOf(err)).toBe('money.refusal.alreadyChecked');
    expect((await days()).rows.map((row) => row.entryIds)).toEqual([[ids[0]]]);
  });

  test('only whoever checks payments reads or answers it', async () => {
    const { account, pay } = await shop(9907);
    const id = await pay(10_000);
    const denied = { code: 'PERMISSION_DENIED' };
    await expect(h.moneyQuery('qrisDays', {}, h.cashierId)).rejects.toMatchObject(denied);
    await expect(
      h.moneyQuery('qrisDayPayments', { account, day: h.now() }, h.cashierId),
    ).rejects.toMatchObject(denied);
    await expect(answer([id], 'matched', h.cashierId)).rejects.toMatchObject(denied);
  });

  test('a long list is read from its oldest days', async () => {
    const { pay } = await shop(9908);
    const taken: string[] = [];
    for (let n = 0; n < 3; n += 1) {
      taken.push(await pay(1_000 * (n + 1)));
      h.advance(DAY);
    }
    const some = await days({ limit: 2 });
    expect(some.rows.flatMap((row) => row.entryIds)).toEqual(taken.slice(0, 2));
    expect(some.nextCursor).not.toBeNull();
    expect((await days({ limit: 3 })).nextCursor).toBeNull();
  });
});

describe('its line in Cek catatan bank', () => {
  test('waits on the owner from the day after, and says the total to look for', async () => {
    const { pay } = await shop(9911);
    await pay(10_000);
    await pay(20_000);
    const checks = checksOf((await days()).rows);
    const today = storeDayBounds(h.now()).start;
    expect(checksCount(checks, today).open).toBe(0);
    expect(checksCount(checks, today + DAY).open).toBe(1);
    const [item] = checkGroups(checks).open;
    expect(itemAmount(item!)).toBe(30_000);
    const line = itemLine(item!, checks);
    expect(line.title).toBe('QRIS BCA');
    expect(line.facts[0]!.replace(/\u00a0/g, ' ')).toContain('2 pembayaran');
    expect(line.answers).toEqual(['matched']);
    // Once every payment is answered inside it, an opened line holds nothing.
    const left = liveSet(checksOf([]), item as Parameters<typeof liveSet>[1]);
    expect(itemAmount(left)).toBe(0);
  });
});

// "Settlement EDC" (owner decision 2026-12-23): the counter records the total a card machine's slip
// prints at closing, and an owner checks one total a day instead of every card payment. A settlement
// covers what the machine took since the one before it, worked out from the times.
import { beforeAll, afterEach, describe, expect, test } from 'vitest';

import { DomainError, refusalKeyOf } from '@bolusi/core';
import { initI18n } from '@bolusi/i18n';
import type { SignedOperation } from '@bolusi/schemas';

import type { CardMachineRow, CardSettlementRow } from '../src/money/card-settlements.js';
import { cardLine, checkGroups, checksCount } from '../src/money/payment-checks.js';
import enCatalog from '../src/money/i18n/en.json' with { type: 'json' };
import idCatalog from '../src/money/i18n/id.json' with { type: 'json' };
import { registerMoneyCatalog } from '../src/money/i18n.js';
import type { MoneyEntryRow } from '../src/money/queries.js';
import { REPAIR_DOCUMENT_KIND } from '../src/repair/money-document.js';
import { intake, openRepairHarness, type RepairHarness } from './support/repair-harness.js';

let h: RepairHarness;
afterEach(() => h.close());
beforeAll(() => {
  initI18n({ locale: 'id' });
  registerMoneyCatalog({ id: idCatalog, en: enCatalog });
});

const HOUR = 3_600_000;

async function refused(p: Promise<unknown>, reason: string): Promise<void> {
  const err = await p.then(
    () => new Error(`expected ${reason}, but the call resolved`),
    (e: unknown) => e,
  );
  expect(err).toBeInstanceOf(DomainError);
  expect(refusalKeyOf(err)).toBe(`money.refusal.${reason}`);
}

async function shop(seed: number) {
  h = await openRepairHarness(seed);
  const { ticketId, ticketNumber } = (await h.run('openTicket', intake(h), h.cashierId)) as {
    ticketId: string;
    ticketNumber: string;
  };
  const document = { kind: REPAIR_DOCUMENT_KIND, id: ticketId, label: ticketNumber };
  const machine = async (name: string) =>
    `account:${
      ((await h.money('saveAccount', { kind: 'edc', name }, h.ownerId)) as { accountId: string })
        .accountId
    }`;
  const edc = await machine('EDC BCA');
  let code = 0;
  const pay = async (amount: number, account = edc, by = h.cashierId) => {
    h.advance(1_000);
    return (
      (await h.money(
        'receivePayments',
        { document, payments: [{ account, amount, reference: `A-${String((code += 1))}` }] },
        by,
      )) as { entryIds: string[] }
    ).entryIds[0]!;
  };
  let slips = 100;
  const slip = () => {
    const n = (slips += 1);
    return { ...h.photo(n), sha256: n.toString(16).padStart(64, '0') };
  };
  const settle = async (amount: number, other: Record<string, unknown> = {}, by = h.cashierId) => {
    h.advance(1_000);
    return (
      (await h.money('settleCards', { account: edc, amount, receipt: slip(), ...other }, by)) as {
        entryId: string;
      }
    ).entryId;
  };
  return { document, machine, edc, pay, slip, settle };
}

const settlements = async (matchedSince?: number) =>
  (
    await h.moneyQuery(
      'cardSettlements',
      matchedSince === undefined ? {} : { matchedSince },
      h.ownerId,
    )
  ).rows as CardSettlementRow[];
const machines = async (by = h.cashierId) =>
  (await h.moneyQuery('cardMachines', {}, by)).rows as CardMachineRow[];
const singles = async () =>
  ((await h.moneyQuery('paymentChecks', {}, h.ownerId)).rows as MoneyEntryRow[]).map((e) => e.id);
const check = (entryId: string, outcome: 'matched' | 'missing' | null) =>
  h.money('checkPayment', { entryId, outcome }, h.ownerId);
const summary = (rows: readonly CardSettlementRow[]) =>
  rows.map((row) => [
    row.entry?.amount ?? null,
    row.totals.expected,
    row.totals.payments,
    row.difference,
  ]);

describe('what a settlement covers', () => {
  test('the card payments since the one before it, each machine for itself', async () => {
    const { machine, edc, pay, settle } = await shop(9801);
    const other = await machine('EDC BRI');
    await pay(10_000);
    await pay(20_000);
    await pay(7_000, other);
    await pay(500, 'cash');
    await settle(30_000);
    await pay(5_000);
    expect(summary(await settlements())).toEqual([
      [30_000, 30_000, 2, 0],
      [null, 5_000, 1, null],
      [null, 7_000, 1, null],
    ]);
    await settle(4_000);
    expect(summary((await settlements()).filter((row) => row.account === edc))).toEqual([
      [30_000, 30_000, 2, 0],
      [4_000, 5_000, 1, -1_000],
    ]);
  });

  test('money given back comes off, and a cancelled payment never counted', async () => {
    const { document, edc, pay, settle } = await shop(9802);
    await pay(50_000);
    const wrong = await pay(30_000);
    await h.money('voidPayment', { entryId: wrong, reason: 'Salah' }, h.ownerId);
    await h.money(
      'refund',
      { document, account: edc, amount: 15_000, reason: 'Batal', reference: null },
      h.ownerId,
    );
    await settle(35_000);
    expect(summary(await settlements())).toEqual([[35_000, 35_000, 1, 0]]);
  });

  test('a payment that arrives late joins the settlement of its own time', async () => {
    const { pay, settle } = await shop(9803);
    await pay(10_000);
    await settle(25_000);
    expect(summary(await settlements())).toEqual([[25_000, 10_000, 1, 15_000]]);
    const late = await pay(15_000);
    const settledAt = (await settlements())[0]!.entry!.createdAt;
    await h.db
      .updateTable('moneyEntries')
      .set({ createdAt: settledAt - 1 })
      .where('id', '=', late)
      .execute();
    expect(summary(await settlements())).toEqual([[25_000, 25_000, 2, 0]]);
  });

  test('cancelled, its payments wait for the next one', async () => {
    const { pay, settle } = await shop(9804);
    await pay(10_000);
    const first = await settle(99_000);
    await h.money('voidCardSettlement', { entryId: first, reason: 'Salah mesin' }, h.ownerId);
    await pay(5_000);
    await settle(15_000);
    expect(summary(await settlements())).toEqual([[15_000, 15_000, 2, 0]]);
  });
});

describe('Cocokkan mutasi', () => {
  test('lists a settlement instead of its payments, and one tick answers for them', async () => {
    const { pay, settle } = await shop(9811);
    await pay(10_000);
    await pay(20_000);
    const id = await settle(30_000);
    expect(await singles()).toEqual([]);
    await check(id, 'matched');
    expect(await settlements()).toEqual([]);
    expect(await singles()).toEqual([]);
    // Today's finds stay in sight, to put right.
    expect(summary(await settlements(0))).toEqual([[30_000, 30_000, 2, 0]]);
    await check(id, null);
    expect(summary(await settlements())).toEqual([[30_000, 30_000, 2, 0]]);
  });

  test('the payment the machine never took is flagged alone, and closes the gap', async () => {
    const { edc, pay, settle } = await shop(9812);
    await pay(10_000);
    const never = await pay(20_000);
    const id = await settle(10_000);
    expect((await settlements())[0]!.difference).toBe(-20_000);
    await check(never, 'missing');
    expect((await settlements())[0]!.difference).toBe(0);
    expect(await singles()).toEqual([never]);
    const { rows } = await h.moneyQuery(
      'cardPayments',
      { account: edc, settlementId: id },
      h.ownerId,
    );
    expect((rows as MoneyEntryRow[]).map((e) => [e.amount, e.checkedOutcome])).toEqual([
      [10_000, null],
      [20_000, 'missing'],
    ]);
  });

  test('what an earlier day never settled waits on the owner; today’s does not yet', async () => {
    const { pay, settle } = await shop(9813);
    await pay(10_000);
    const cards = await settlements();
    const checks = {
      rows: [],
      matched: [],
      cards,
      days: [],
      more: false,
      customers: new Map<string, string>(),
      accounts: [],
    };
    expect(checksCount(checks, h.now() - HOUR).open).toBe(0);
    expect(checksCount(checks, h.now() + HOUR).open).toBe(1);
    expect(checkGroups(checks).unsettled).toHaveLength(1);
    expect(cardLine(cards[0]!).answers).toEqual([]);
    await settle(4_000);
    const [settled] = await settlements();
    expect(cardLine(settled!).gap?.text.replace(/\u00a0/g, ' ')).toBe(
      'Kurang Rp 6.000 dari catatan',
    );
    expect(checksCount({ ...checks, cards: [settled!] }, h.now() - HOUR).open).toBe(1);
  });
});

describe('the counter', () => {
  test('sees how many payments wait and whether the slip agrees, never by how much', async () => {
    const { edc, pay, settle } = await shop(9821);
    await pay(10_000);
    await pay(20_000);
    expect(await machines()).toEqual([{ account: edc, name: 'EDC BCA', waiting: 2, last: null }]);
    const id = await settle(25_000);
    const [row] = await machines();
    expect(row).toMatchObject({ waiting: 0, last: { entryId: id, amount: 25_000, agrees: false } });
    expect(JSON.stringify(row)).not.toContain('30000');
    await expect(h.moneyQuery('cardSettlements', {}, h.cashierId)).rejects.toMatchObject({
      code: 'PERMISSION_DENIED',
    });
    await expect(
      h.moneyQuery('cardPayments', { account: edc, settlementId: id }, h.cashierId),
    ).rejects.toMatchObject({ code: 'PERMISSION_DENIED' });
  });

  test('puts their own slip right until it is checked; the first total stays beside it', async () => {
    const { pay, slip, settle } = await shop(9822);
    await pay(30_000);
    const id = await settle(3_000);
    const fix = (amount: number, by = h.cashierId) =>
      h.money('correctCardSettlement', { entryId: id, amount, receipt: slip() }, by);
    await refused(fix(30_000, h.managerId), 'settlementOthers');
    expect((await machines(h.managerId))[0]!.last!.fixable).toBe(false);
    await fix(3_000);
    expect((await settlements())[0]!.entry!.firstCounted).toBeNull();
    await fix(29_000);
    await fix(30_000);
    expect((await settlements())[0]).toMatchObject({
      difference: 0,
      entry: { amount: 30_000, firstCounted: 3_000 },
    });
    await check(id, 'matched');
    await refused(fix(1_000), 'settlementChecked');
    expect((await machines())[0]!.last!.fixable).toBe(false);
  });

  test('cannot settle anything but a card machine, use a slip twice, or cancel one', async () => {
    const { pay, slip, settle } = await shop(9823);
    await pay(10_000);
    const { accountId } = (await h.money(
      'saveAccount',
      { kind: 'transfer', name: 'BCA' },
      h.ownerId,
    )) as { accountId: string };
    await refused(settle(10_000, { account: `account:${accountId}` }), 'notCardMachine');
    await refused(settle(10_000, { account: 'cash' }), 'notCardMachine');
    const receipt = slip();
    const id = await settle(10_000, { receipt });
    await refused(settle(10_000, { receipt }), 'slipUsed');
    await refused(settle(10_000, { receipt: { ...slip(), sha256: receipt.sha256 } }), 'slipUsed');
    await expect(
      h.money('voidCardSettlement', { entryId: id, reason: 'x' }, h.cashierId),
    ).rejects.toMatchObject({ code: 'PERMISSION_DENIED' });
  });
});

describe('machines that close', () => {
  test('one switched off is settled a last time, and that slip can still be put right', async () => {
    const { edc, pay, slip, settle } = await shop(9841);
    await pay(10_000);
    await h.money(
      'saveAccount',
      { accountId: edc.slice('account:'.length), kind: 'edc', name: 'EDC BCA', active: false },
      h.ownerId,
    );
    expect((await machines())[0]).toMatchObject({ account: edc, waiting: 1 });
    const id = await settle(9_000);
    expect((await machines())[0]).toMatchObject({ waiting: 0, last: { agrees: false } });
    await h.money(
      'correctCardSettlement',
      { entryId: id, amount: 10_000, receipt: slip() },
      h.cashierId,
    );
    await check(id, 'matched');
    expect(await machines()).toEqual([]);
    expect(await settlements()).toEqual([]);
  });

  test('a central one no longer shared with the store still shows what it took here', async () => {
    const { edc, pay, settle } = await shop(9842);
    await pay(10_000);
    await h.db
      .updateTable('moneyAccounts')
      .set({ storeId: null, storeIdsJson: '["01920000-0000-7000-8000-00000000ffff"]' })
      .where('id', '=', edc.slice('account:'.length))
      .execute();
    expect(summary(await settlements())).toEqual([[null, 10_000, 1, null]]);
    await check(await settle(10_000), 'matched');
    expect(await settlements()).toEqual([]);
  });
});

test('a settlement is not cancelled into the next one once that is matched', async () => {
  const { pay, settle } = await shop(9851);
  await pay(10_000);
  const first = await settle(10_000);
  await pay(5_000);
  const second = await settle(5_000);
  await check(second, 'matched');
  const cancel = () =>
    h.money('voidCardSettlement', { entryId: first, reason: 'Salah' }, h.ownerId);
  await refused(cancel(), 'nextSettlementChecked');
  expect((await settlements())[0]!.entry!.voidLock).toBe('nextSettlementChecked');
  await check(second, null);
  await cancel();
  expect(summary(await settlements())).toEqual([[5_000, 15_000, 2, -10_000]]);
});

test('Posisi kas does not tell the counter what a card machine took', async () => {
  const { pay, edc } = await shop(9861);
  await pay(10_000);
  const refs = async (by: string) =>
    (
      (await h.moneyQuery('moneyPositions', { from: 0, to: h.now() + HOUR }, by)).rows as {
        ref: string;
      }[]
    ).map((row) => row.ref);
  expect(await refs(h.cashierId)).not.toContain(edc);
  expect(await refs(h.ownerId)).toContain(edc);
});

test('a slip may print 0, once everything the machine took went back', async () => {
  const { document, edc, pay, settle } = await shop(9871);
  await pay(10_000);
  await h.money(
    'refund',
    { document, account: edc, amount: 10_000, reason: 'Batal', reference: null },
    h.ownerId,
  );
  await settle(0);
  expect(summary(await settlements())).toEqual([[0, 0, 1, 0]]);
});

test('someone given Cocokkan mutasi does not pass their own card payments through a colleague’s slip', async () => {
  const { pay, settle, edc } = await shop(9831);
  await pay(10_000, edc, h.managerId);
  const settlement = await settle(10_000);
  const tick = (outcome: string) =>
    h.checkRule(
      {
        id: '01920000-0000-7000-8000-00000000c4ec',
        tenantId: h.tenantId,
        storeId: h.storeId,
        deviceId: h.deviceId,
        userId: h.managerId,
        timestamp: h.now(),
        type: 'money.payment_checked',
        entityType: 'money_entry',
        entityId: settlement,
        schemaVersion: 1,
        payload: { outcome },
      } as unknown as SignedOperation,
      undefined,
      {
        holdsPermission: (_userId: string, permissionId: string) =>
          Promise.resolve(permissionId === 'money.check_payments'),
      },
    );
  await refused(tick('matched'), 'ownEntry');
  await expect(tick('missing')).resolves.toBeUndefined();
});

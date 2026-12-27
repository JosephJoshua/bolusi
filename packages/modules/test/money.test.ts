// The money ledger through the real runtime: charges checked against the servisan, payments,
// refunds, voids, the drawer and its counts, and the owner-only limits that keep cash from going
// missing. Every record must leave the books balanced.
import { sql } from 'kysely';
import type { SignedOperation } from '@bolusi/schemas';
import { afterEach, describe, expect, test } from 'vitest';

import { DomainError, refusalKeyOf } from '@bolusi/core';

import { MONEY_OP } from '../src/money/index.js';
import type { MoneyEntryRow } from '../src/money/queries.js';
import { voidAbilities, voidable } from '../src/money/kas.js';
import { REPAIR_DOCUMENT_KIND, REPAIR_PERMISSION } from '../src/repair/index.js';
import {
  accessoriesBack,
  intake,
  openRepairHarness,
  type RepairHarness,
} from './support/repair-harness.js';

let h: RepairHarness | null = null;
afterEach(async () => {
  await h?.close();
  h = null;
});

async function expectRefused(p: Promise<unknown>, code: string, refusal?: string): Promise<void> {
  const err = await p.then(
    () => new Error(`expected ${code}, but the call resolved`),
    (e: unknown) => e,
  );
  expect(err).toBeInstanceOf(DomainError);
  expect((err as DomainError).code).toBe(code);
  if (refusal !== undefined) expect(refusalKeyOf(err)).toBe(`money.refusal.${refusal}`);
}

const TOTAL = 750_000;

async function openTicket(harness: RepairHarness) {
  const { ticketId, ticketNumber } = (await harness.run(
    'openTicket',
    intake(harness),
    harness.cashierId,
  )) as { ticketId: string; ticketNumber: string };
  return { kind: REPAIR_DOCUMENT_KIND, id: ticketId, label: ticketNumber };
}

async function repaired(harness: RepairHarness) {
  const document = await openTicket(harness);
  await harness.run(
    'startWork',
    { ticketId: document.id, beforePhotos: [harness.photo(20)] },
    harness.technicianId,
  );
  await harness.run(
    'markRepaired',
    { ticketId: document.id, afterPhotos: [harness.photo(21)] },
    harness.technicianId,
  );
  return document;
}

async function documentMoney(harness: RepairHarness, document: { kind: string; id: string }) {
  return (
    await harness.moneyQuery(
      'documentMoney',
      { kind: document.kind, id: document.id },
      harness.cashierId,
    )
  ).rows[0];
}

/** The whole ledger balances, and so does every entry. */
async function expectBalancedBooks(harness: RepairHarness): Promise<void> {
  const { rows } = await sql<{ entry: string; net: number }>`
    SELECT entry_id AS entry, SUM(debit) - SUM(credit) AS net FROM money_lines GROUP BY entry_id
  `.execute(harness.db);
  expect(rows.length).toBeGreaterThan(0);
  for (const row of rows) expect(Number(row.net), row.entry).toBe(0);
}

/** Record charges and payments through the op builders, as a module's command does. */
async function charge(harness: RepairHarness, document: object, amount: number, userId: string) {
  // The money module has no charge command of its own: a business module records charges inside
  // its own command. The ledger's rule still judges each one, so drive it through the runtime.
  const { chargeOp } = await import('../src/money/index.js');
  const ctx = harness.runtime.commands.createContext(userId);
  return harness.runtime.commands.execute(
    {
      permission: 'money.receive',
      input: { parse: (x: unknown) => x },
      handler: (_input: unknown, c: typeof ctx) => ({
        ops: [chargeOp(c, document as never, amount, 'service_revenue')],
        result: null,
      }),
    } as never,
    {} as never,
    ctx,
  );
}

describe('charges follow the servisan', () => {
  test('a repaired servisan is charged exactly its agreed price, once', async () => {
    h = await openRepairHarness(501);
    const document = await openTicket(h);
    await expectRefused(
      charge(h, document, TOTAL, h.cashierId),
      'INVALID_TRANSITION',
      'notChargeable',
    );

    await h.run(
      'startWork',
      { ticketId: document.id, beforePhotos: [h.photo(20)] },
      h.technicianId,
    );
    await h.run(
      'markRepaired',
      { ticketId: document.id, afterPhotos: [h.photo(21)] },
      h.technicianId,
    );
    // Less than the price would let the counter hand back the difference as an "overpayment".
    await expectRefused(
      charge(h, document, TOTAL - 50_000, h.cashierId),
      'VALIDATION_FAILED',
      'chargeMismatch',
    );
    await charge(h, document, TOTAL, h.cashierId);
    await expectRefused(charge(h, document, 1, h.cashierId), 'VALIDATION_FAILED', 'chargeMismatch');

    const money = await documentMoney(h, document);
    expect(money).toMatchObject({ balance: TOTAL, charged: TOTAL, paid: 0 });
    await expectBalancedBooks(h);
  });

  test('a debt (gone home unpaid) shows on the unpaid list until it is paid', async () => {
    h = await openRepairHarness(502);
    const document = await repaired(h);
    await charge(h, document, TOTAL, h.cashierId);
    // Nobody owes for a phone still in the store.
    expect((await h.moneyQuery('openBalances', {}, h.cashierId)).rows).toEqual([]);
    await h.run(
      'returnDevice',
      {
        ticketId: document.id,
        handoverPhoto: h.photo(7),
        signature: h.photo(8),
        checklist: accessoriesBack(),
        payments: [],
        unpaidReason: 'Bayar Jumat',
      },
      h.ownerId,
    );
    const before = await h.moneyQuery('openBalances', {}, h.cashierId);
    expect(before.rows).toMatchObject([{ documentId: document.id, balance: TOTAL }]);

    await h.money(
      'receivePayments',
      { document, payments: [{ account: 'cash', amount: TOTAL }] },
      h.cashierId,
    );
    expect((await h.moneyQuery('openBalances', {}, h.cashierId)).rows).toEqual([]);
  });
});

describe('payments', () => {
  test("each record carries the name of who recorded it, from the device's staff list", async () => {
    h = await openRepairHarness(530);
    const document = await openTicket(h);
    await h.db
      .insertInto('usersDirectory')
      .values({ id: h.cashierId, name: 'Dewi', status: 'active', photoMediaId: null })
      .execute();
    await h.money(
      'receivePayments',
      { document, payments: [{ account: 'cash', amount: 50_000 }] },
      h.cashierId,
    );
    const { rows } = await h.moneyQuery(
      'moneyEntries',
      { from: 0, to: Date.now() + 60_000 },
      h.cashierId,
    );
    const paid = (rows as MoneyEntryRow[]).find((row) => row.kind === 'payment_received')!;
    expect(paid.createdByName).toBe('Dewi');
    expect((await documentMoney(h, document)).entries[0]).toMatchObject({ createdByName: 'Dewi' });
  });

  test('a DP is never more than is still owed on the price, even after the price drops', async () => {
    h = await openRepairHarness(531);
    const document = await openTicket(h);
    const dp = (amount: number) =>
      h!.money(
        'receivePayments',
        { document, payments: [{ account: 'cash', amount }] },
        h!.cashierId,
      );
    await expectRefused(dp(TOTAL + 1), 'VALIDATION_FAILED', 'aboveOwed');
    await dp(500_000);
    // A second DP, say on another phone, only up to what is left.
    await expectRefused(dp(TOTAL - 500_000 + 1), 'VALIDATION_FAILED', 'aboveOwed');
    // The owner lowers the price below what was paid: no further DP is taken.
    await h.run(
      'changeQuote',
      {
        ticketId: document.id,
        kind: 'discount',
        description: 'Diskon',
        amount: -400_000,
        reason: 'Langganan',
        customerAgreed: true,
      },
      h.ownerId,
    );
    await expectRefused(dp(1), 'VALIDATION_FAILED', 'aboveOwed');
  });

  test('a DP paid ahead leaves the servisan in credit, and a split pays the rest', async () => {
    h = await openRepairHarness(503);
    const document = await openTicket(h);
    await h.money(
      'receivePayments',
      { document, payments: [{ account: 'cash', amount: 200_000, tendered: 250_000 }] },
      h.cashierId,
    );
    expect(await documentMoney(h, document)).toMatchObject({ balance: -200_000 });
    // Paid ahead is not a debt.
    expect((await h.moneyQuery('openBalances', {}, h.cashierId)).rows).toEqual([]);

    const { accountId } = (await h.money(
      'saveAccount',
      { kind: 'qris', name: 'QRIS BCA toko' },
      h.storeOwnerId,
    )) as { accountId: string };
    await h.run(
      'startWork',
      { ticketId: document.id, beforePhotos: [h.photo(20)] },
      h.technicianId,
    );
    await h.run(
      'markRepaired',
      { ticketId: document.id, afterPhotos: [h.photo(21)] },
      h.technicianId,
    );
    await charge(h, document, TOTAL, h.cashierId);
    await h.money(
      'receivePayments',
      {
        document,
        payments: [
          { account: 'cash', amount: 300_000 },
          { account: `account:${accountId}`, amount: 250_000 },
        ],
      },
      h.cashierId,
    );
    const money = await documentMoney(h, document);
    expect(money).toMatchObject({ balance: 0, charged: TOTAL, paid: TOTAL });
    expect(money.entries.map((e: { kind: string }) => e.kind)).toEqual([
      'payment_received',
      'charge_recorded',
      'payment_received',
      'payment_received',
    ]);
    await expectBalancedBooks(h);
  });

  test('payments go only through accounts this store uses, and EDC needs its approval code', async () => {
    h = await openRepairHarness(504);
    const document = await openTicket(h);
    const pay = (payment: object) =>
      h!.money('receivePayments', { document, payments: [payment] }, h!.cashierId);

    await expectRefused(
      pay({ account: 'account:01920000-0000-7000-8000-0000000000aa', amount: 10_000 }),
      'VALIDATION_FAILED',
      'accountNotUsable',
    );
    const edc = (await h.money(
      'saveAccount',
      { kind: 'edc', name: 'EDC Mandiri' },
      h.storeOwnerId,
    )) as {
      accountId: string;
    };
    await expectRefused(
      pay({ account: `account:${edc.accountId}`, amount: 10_000 }),
      'VALIDATION_FAILED',
      'referenceRequired',
    );
    await pay({ account: `account:${edc.accountId}`, amount: 10_000, reference: '004512' });
    await expectRefused(
      pay({ account: 'cash', amount: 10_000, tendered: 5_000 }),
      'VALIDATION_FAILED',
      'tenderedTooLow',
    );

    // A hidden account takes no new payments.
    await h.money(
      'saveAccount',
      { accountId: edc.accountId, kind: 'edc', name: 'EDC Mandiri', active: false },
      h.storeOwnerId,
    );
    await expectRefused(
      pay({ account: `account:${edc.accountId}`, amount: 10_000, reference: '1' }),
      'VALIDATION_FAILED',
      'accountNotUsable',
    );
    // An account keeps its kind, and only owners set accounts up.
    await expectRefused(
      h.money('saveAccount', { accountId: edc.accountId, kind: 'qris', name: 'x' }, h.storeOwnerId),
      'VALIDATION_FAILED',
      'accountKindChanged',
    );
    await expectRefused(
      h.money('saveAccount', { kind: 'qris', name: 'QRIS' }, h.cashierId),
      'PERMISSION_DENIED',
    );
  });

  test('two methods in use never share a name, whatever the case; one switched off frees it', async () => {
    h = await openRepairHarness(5071);
    const save = (command: 'saveAccount' | 'saveCentralAccount', input: object) =>
      h!.money(command, input, h!.ownerId) as Promise<{ accountId: string }>;
    const { accountId } = await save('saveAccount', { kind: 'qris', name: 'QRIS BCA' });
    const again = { kind: 'transfer', name: ' qris bca' };
    await expectRefused(save('saveAccount', again), 'VALIDATION_FAILED');
    await expectRefused(save('saveCentralAccount', again), 'VALIDATION_FAILED');
    // Saving the method itself again is fine; once it is off, its name is free, until it is on.
    await save('saveAccount', { accountId, kind: 'qris', name: 'QRIS BCA' });
    await save('saveAccount', { accountId, kind: 'qris', name: 'QRIS BCA', active: false });
    await save('saveAccount', again);
    await expectRefused(
      save('saveAccount', { accountId, kind: 'qris', name: 'QRIS BCA' }),
      'VALIDATION_FAILED',
    );
  });

  test('a central account is usable only in the stores it names', async () => {
    h = await openRepairHarness(505);
    const document = await openTicket(h);
    const otherStore = '01920000-0000-7000-8000-0000000000bb';
    const { accountId } = (await h.money(
      'saveCentralAccount',
      { kind: 'transfer', name: 'BCA pusat', storeIds: [otherStore] },
      h.ownerId,
    )) as { accountId: string };
    const pay = () =>
      h!.money(
        'receivePayments',
        { document, payments: [{ account: `account:${accountId}`, amount: 10_000 }] },
        h!.cashierId,
      );
    await expectRefused(pay(), 'VALIDATION_FAILED', 'accountNotUsable');
    expect((await h.moneyQuery('paymentAccounts', {}, h.cashierId)).rows).toEqual([]);
    // The business owner's Settings still lists it, to give it to this store too; nobody else's.
    const everyStore = { includeInactive: true, everyStore: true };
    expect((await h.moneyQuery('paymentAccounts', everyStore, h.ownerId)).rows).toMatchObject([
      { id: accountId, storeIds: [otherStore] },
    ]);
    expect((await h.moneyQuery('paymentAccounts', everyStore, h.storeOwnerId)).rows).toEqual([]);

    await h.money(
      'saveCentralAccount',
      { accountId, kind: 'transfer', name: 'BCA pusat', storeIds: [] },
      h.ownerId,
    );
    await pay();
    expect((await h.moneyQuery('paymentAccounts', {}, h.cashierId)).rows).toMatchObject([
      { id: accountId, central: true, name: 'BCA pusat' },
    ]);
    // A store owner cannot change the franchise's accounts.
    await expectRefused(
      h.money('saveCentralAccount', { accountId, kind: 'transfer', name: 'x' }, h.storeOwnerId),
      'PERMISSION_DENIED',
    );
  });
});

describe('refunds and voids are guarded', () => {
  test('the counter gives back only an overpayment, through the account it came in by', async () => {
    h = await openRepairHarness(506);
    const document = await repaired(h);
    const { accountId } = (await h.money(
      'saveAccount',
      { kind: 'transfer', name: 'BRI toko' },
      h.storeOwnerId,
    )) as { accountId: string };
    const pay = (amount: number) =>
      h!.money(
        'receivePayments',
        { document, payments: [{ account: `account:${accountId}`, amount }] },
        h!.cashierId,
      );
    // Before the charge a payment is a DP, which is never more than the price.
    await expectRefused(pay(TOTAL + 300_000), 'VALIDATION_FAILED', 'aboveOwed');
    // A transfer nobody can see yet: it must not come back out of the drawer as cash.
    await pay(TOTAL);
    const refund = (account: string, amount: number, userId = h!.cashierId) =>
      h!.money('refund', { document, account, amount, reason: 'Lebih bayar' }, userId);
    // Before the charge, everything paid is still a DP: only an owner hands it back.
    await expectRefused(refund(`account:${accountId}`, 300_000), 'PERMISSION_DENIED', 'notCharged');
    await charge(h, document, TOTAL, h.cashierId);
    // Once charged, what the customer really sent is recorded even past the bill.
    await pay(300_000);
    await expectRefused(refund('cash', 300_000), 'PERMISSION_DENIED', 'refundAboveCredit');
    await expectRefused(
      refund(`account:${accountId}`, 300_001),
      'PERMISSION_DENIED',
      'refundAboveCredit',
    );
    await refund(`account:${accountId}`, 300_000);
    expect(await documentMoney(h, document)).toMatchObject({ balance: 0 });
    await expectBalancedBooks(h);
  });

  test('credit made by a transfer goes back through it, never out of the drawer', async () => {
    h = await openRepairHarness(517);
    const document = await openTicket(h);
    const { accountId } = (await h.money(
      'saveAccount',
      { kind: 'transfer', name: 'BRI toko' },
      h.storeOwnerId,
    )) as { accountId: string };
    const transfer = `account:${accountId}`;
    // A real cash DP, then the whole bill by a transfer nobody can see yet.
    await h.money(
      'receivePayments',
      { document, payments: [{ account: 'cash', amount: 200_000 }] },
      h.cashierId,
    );
    await h.run(
      'startWork',
      { ticketId: document.id, beforePhotos: [h.photo(20)] },
      h.technicianId,
    );
    await h.run(
      'markRepaired',
      { ticketId: document.id, afterPhotos: [h.photo(21)] },
      h.technicianId,
    );
    await charge(h, document, TOTAL, h.cashierId);
    await h.money(
      'receivePayments',
      { document, payments: [{ account: transfer, amount: TOTAL }] },
      h.cashierId,
    );
    const refund = (account: string, amount: number) =>
      h!.money('refund', { document, account, amount, reason: 'Lebih bayar' }, h!.cashierId);
    // The DP covered the bill first: the transfer is what overpaid.
    await expectRefused(refund('cash', 1), 'PERMISSION_DENIED', 'refundAboveCredit');
    await refund(transfer, 200_000);
    expect(await documentMoney(h, document)).toMatchObject({ balance: 0 });
    await expectBalancedBooks(h);
  });

  test('an owner gives back a DP, even through an account the store no longer uses', async () => {
    h = await openRepairHarness(511);
    const document = await openTicket(h);
    const { accountId } = (await h.money(
      'saveAccount',
      { kind: 'qris', name: 'QRIS lama' },
      h.storeOwnerId,
    )) as { accountId: string };
    const account = `account:${accountId}`;
    await h.money(
      'receivePayments',
      { document, payments: [{ account, amount: 100_000 }] },
      h.cashierId,
    );
    await h.money(
      'saveAccount',
      { accountId, kind: 'qris', name: 'QRIS lama', active: false },
      h.storeOwnerId,
    );
    const refund = { document, account, amount: 100_000, reason: 'Batal servis' };
    await expectRefused(h.money('refund', refund, h.cashierId), 'PERMISSION_DENIED');
    await h.money('refund', refund, h.storeOwnerId);
    expect(await documentMoney(h, document)).toMatchObject({ balance: 0, paid: 0 });
    await expectBalancedBooks(h);
  });

  test('a voided payment does not open an account the store no longer uses for a refund', async () => {
    h = await openRepairHarness(519);
    const document = await openTicket(h);
    const { accountId } = (await h.money(
      'saveCentralAccount',
      { kind: 'transfer', name: 'BCA pusat', storeIds: [] },
      h.ownerId,
    )) as { accountId: string };
    const account = `account:${accountId}`;
    const { entryIds } = (await h.money(
      'receivePayments',
      { document, payments: [{ account, amount: 100_000 }] },
      h.cashierId,
    )) as { entryIds: string[] };
    await h.money('voidPayment', { entryId: entryIds[0]!, reason: 'Salah metode' }, h.storeOwnerId);
    await h.money(
      'receivePayments',
      { document, payments: [{ account: 'cash', amount: 100_000 }] },
      h.cashierId,
    );
    // The main owner gives the account to another store only.
    await h.money(
      'saveCentralAccount',
      {
        accountId,
        kind: 'transfer',
        name: 'BCA pusat',
        storeIds: ['01920000-0000-7000-8000-0000000000bb'],
      },
      h.ownerId,
    );
    // The customer paid in cash: the voided transfer took no money that still counts.
    await expectRefused(
      h.money(
        'refund',
        { document, account, amount: 100_000, reason: 'Batal servis' },
        h.storeOwnerId,
      ),
      'VALIDATION_FAILED',
      'accountNotUsable',
    );
  });

  test('money goes back through a central account the customer paid with, even once unshared', async () => {
    h = await openRepairHarness(518);
    const document = await openTicket(h);
    const { accountId } = (await h.money(
      'saveCentralAccount',
      { kind: 'transfer', name: 'BCA pusat', storeIds: [] },
      h.ownerId,
    )) as { accountId: string };
    const account = `account:${accountId}`;
    await h.money(
      'receivePayments',
      { document, payments: [{ account, amount: 100_000 }] },
      h.cashierId,
    );
    // The main owner gives the account to another store only.
    await h.money(
      'saveCentralAccount',
      {
        accountId,
        kind: 'transfer',
        name: 'BCA pusat',
        storeIds: ['01920000-0000-7000-8000-0000000000bb'],
      },
      h.ownerId,
    );
    // No new payment goes through it here, but the DP still goes back the way it came.
    await expectRefused(
      h.money('receivePayments', { document, payments: [{ account, amount: 1 }] }, h.cashierId),
      'VALIDATION_FAILED',
      'accountNotUsable',
    );
    await h.money(
      'refund',
      { document, account, amount: 100_000, reason: 'Batal servis' },
      h.storeOwnerId,
    );
    expect(await documentMoney(h, document)).toMatchObject({ balance: 0, paid: 0 });
    await expectBalancedBooks(h);
  });

  test("an owner's refund beyond the credit takes the rest off the bill, so nobody owes it", async () => {
    h = await openRepairHarness(507);
    const document = await repaired(h);
    await charge(h, document, TOTAL, h.cashierId);
    await h.money(
      'receivePayments',
      { document, payments: [{ account: 'cash', amount: TOTAL }] },
      h.cashierId,
    );
    // The customer came back unhappy; the owner gives back 100k.
    await expectRefused(
      h.money(
        'refund',
        { document, account: 'cash', amount: 100_000, reason: 'Komplain' },
        h.cashierId,
      ),
      'PERMISSION_DENIED',
      'refundAboveCredit',
    );
    await h.money(
      'refund',
      { document, account: 'cash', amount: 100_000, reason: 'Komplain' },
      h.storeOwnerId,
    );
    expect(await documentMoney(h, document)).toMatchObject({
      balance: 0,
      charged: TOTAL,
      reduced: 100_000,
      paid: TOTAL - 100_000,
    });
    // The servisan's slip reads the same reduction, so its bill matches the ledger.
    const ticket = (await h.query('getTicket', { ticketId: document.id }, h.cashierId)).rows[0];
    expect(ticket).toMatchObject({ reduced: 100_000 });
    await expectRefused(
      h.money('reduceCharge', { document, amount: TOTAL, reason: 'x' }, h.storeOwnerId),
      'VALIDATION_FAILED',
      'aboveCharged',
    );
    // Not even an owner gives back more than the customer paid.
    await expectRefused(
      h.money(
        'refund',
        { document, account: 'cash', amount: TOTAL - 100_000 + 1, reason: 'x' },
        h.storeOwnerId,
      ),
      'VALIDATION_FAILED',
      'refundAbovePaid',
    );
    await expectBalancedBooks(h);
  });

  test('an owner gives back nothing on a debt the customer never paid', async () => {
    h = await openRepairHarness(515);
    const document = await repaired(h);
    // Bayar nanti: charged, nothing paid. A refund would hand out cash and forgive the debt.
    await charge(h, document, TOTAL, h.cashierId);
    await expectRefused(
      h.money(
        'refund',
        { document, account: 'cash', amount: 100_000, reason: 'Komplain' },
        h.storeOwnerId,
      ),
      'VALIDATION_FAILED',
      'refundAbovePaid',
    );
    // Part paid: what came in, and no more, can go back.
    await h.money(
      'receivePayments',
      { document, payments: [{ account: 'cash', amount: 50_000 }] },
      h.cashierId,
    );
    await expectRefused(
      h.money(
        'refund',
        { document, account: 'cash', amount: 50_001, reason: 'Komplain' },
        h.storeOwnerId,
      ),
      'VALIDATION_FAILED',
      'refundAbovePaid',
    );
    await h.money(
      'refund',
      { document, account: 'cash', amount: 50_000, reason: 'Komplain' },
      h.storeOwnerId,
    );
    expect(await documentMoney(h, document)).toMatchObject({ balance: TOTAL - 50_000, paid: 0 });
    await expectBalancedBooks(h);
  });

  test('the server refuses refunds beyond what was paid, even an owner’s from two phones', async () => {
    h = await openRepairHarness(516);
    const document = await repaired(h);
    await charge(h, document, TOTAL, h.cashierId);
    await h.money(
      'receivePayments',
      { document, payments: [{ account: 'cash', amount: TOTAL }] },
      h.cashierId,
    );
    // Each phone's command saw the whole payment; their refunds arrive one after the other. The
    // rule alone must hold, so drive the refund op past the command.
    const { refundOp } = await import('../src/money/index.js');
    const ownerRefund = () => {
      const ctx = h!.runtime.commands.createContext(h!.storeOwnerId);
      return h!.runtime.commands.execute(
        {
          permission: 'money.refund',
          input: { parse: (x: unknown) => x },
          handler: (_input: unknown, c: typeof ctx) => ({
            ops: [
              refundOp(c, document as never, {
                account: 'cash',
                amount: 400_000,
                reason: 'Komplain',
                reference: null,
              }),
            ],
            result: null,
          }),
        } as never,
        {} as never,
        ctx,
      );
    };
    await ownerRefund();
    await expectRefused(ownerRefund(), 'VALIDATION_FAILED', 'refundAbovePaid');
    expect(await documentMoney(h, document)).toMatchObject({ paid: TOTAL - 400_000 });
    await expectBalancedBooks(h);
  });

  test('a payment whose money went back stays, so the customer is never paid out twice', async () => {
    h = await openRepairHarness(541);
    const document = await openTicket(h);
    const { entryIds } = (await h.money(
      'receivePayments',
      {
        document,
        payments: [
          { account: 'cash', amount: 60_000 },
          { account: 'cash', amount: 40_000 },
        ],
      },
      h.cashierId,
    )) as { entryIds: string[] };
    await h.money(
      'refund',
      { document, account: 'cash', amount: 30_000, reason: 'Batal sebagian' },
      h.storeOwnerId,
    );
    // What came in still covers what went back; Kas offers Batalkan on each payment.
    const lockOf = async (id: string) =>
      (
        (await h!.moneyQuery('moneyEntries', { from: 0, to: Date.now() + 60_000 }, h!.storeOwnerId))
          .rows as MoneyEntryRow[]
      ).find((row) => row.id === id)!.voidLock;
    expect(await lockOf(entryIds[0]!)).toBeNull();
    expect(await lockOf(entryIds[1]!)).toBeNull();
    await h.money('voidPayment', { entryId: entryIds[1]!, reason: 'Salah ketik' }, h.storeOwnerId);
    // Kas reads the rule's own lock, so it no longer offers what the server refuses.
    expect(await lockOf(entryIds[0]!)).toBe('paymentRefunded');
    // This one would leave more given back than paid in.
    await expectRefused(
      h.money('voidPayment', { entryId: entryIds[0]!, reason: 'Salah ketik' }, h.storeOwnerId),
      'INVALID_TRANSITION',
      'paymentRefunded',
    );
    expect(await documentMoney(h, document)).toMatchObject({ paid: 30_000 });
    await expectBalancedBooks(h);
  });

  test('a refund through one method is not masked by a payment through another', async () => {
    h = await openRepairHarness(543);
    const document = await openTicket(h);
    const { accountId } = (await h.money(
      'saveAccount',
      { kind: 'qris', name: 'QRIS toko' },
      h.storeOwnerId,
    )) as { accountId: string };
    const { entryIds } = (await h.money(
      'receivePayments',
      {
        document,
        payments: [
          { account: 'cash', amount: 60_000 },
          { account: `account:${accountId}`, amount: 40_000 },
        ],
      },
      h.cashierId,
    )) as { entryIds: string[] };
    await h.money(
      'refund',
      { document, account: 'cash', amount: 30_000, reason: 'Batal sebagian' },
      h.storeOwnerId,
    );
    // The cash went back, so the cash payment stays even though the QRIS one covers the amount.
    const rows = (
      await h.moneyQuery('moneyEntries', { from: 0, to: Date.now() + 60_000 }, h.storeOwnerId)
    ).rows as MoneyEntryRow[];
    expect(rows.find((row) => row.id === entryIds[0])?.voidLock).toBe('paymentRefunded');
    expect(rows.find((row) => row.id === entryIds[1])?.voidLock).toBeNull();
    await expectRefused(
      h.money('voidPayment', { entryId: entryIds[0]!, reason: 'Salah ketik' }, h.storeOwnerId),
      'INVALID_TRANSITION',
      'paymentRefunded',
    );
    await h.money('voidPayment', { entryId: entryIds[1]!, reason: 'Salah ketik' }, h.storeOwnerId);
    expect(await documentMoney(h, document)).toMatchObject({ paid: 30_000 });
    await expectBalancedBooks(h);
  });

  test('the server refuses a DP correction after the DP went back, past the device check', async () => {
    h = await openRepairHarness(542);
    const document = await openTicket(h);
    const { entryIds } = (await h.money(
      'receivePayments',
      { document, payments: [{ account: 'cash', amount: 100_000 }] },
      h.cashierId,
    )) as { entryIds: string[] };
    await h.money(
      'refund',
      { document, account: 'cash', amount: 100_000, reason: 'Batal servis' },
      h.storeOwnerId,
    );
    // What the DP correction writes when lowering it: the right amount, then the old payment void.
    const { paymentOp, voidOp } = await import('../src/money/commands.js');
    const ctx = h.runtime.commands.createContext(h.storeOwnerId);
    const correction = h.runtime.commands.execute(
      {
        permission: REPAIR_PERMISSION.correctDownPayment,
        input: { parse: (x: unknown) => x },
        handler: (_input: unknown, c: typeof ctx) => ({
          ops: [
            paymentOp(c, document as never, {
              account: 'cash',
              amount: 50_000,
              reference: null,
              tendered: null,
            }),
            voidOp(c, entryIds[0]!, 'Salah ketik'),
          ],
          result: null,
        }),
      } as never,
      {} as never,
      ctx,
    );
    await expectRefused(correction, 'INVALID_TRANSITION', 'paymentRefunded');
    expect(await documentMoney(h, document)).toMatchObject({ paid: 0 });
    await expectBalancedBooks(h);
  });

  test('only an owner voids a payment, once, and the void reverses its lines', async () => {
    h = await openRepairHarness(508);
    const document = await openTicket(h);
    const { entryIds } = (await h.money(
      'receivePayments',
      { document, payments: [{ account: 'cash', amount: 50_000 }] },
      h.cashierId,
    )) as { entryIds: string[] };
    const entryId = entryIds[0]!;
    await expectRefused(
      h.money('voidPayment', { entryId, reason: 'Salah ketik' }, h.cashierId),
      'PERMISSION_DENIED',
    );
    await h.money('voidPayment', { entryId, reason: 'Salah ketik' }, h.storeOwnerId);
    await expectRefused(
      h.money('voidPayment', { entryId, reason: 'Lagi' }, h.storeOwnerId),
      'INVALID_TRANSITION',
      'alreadyVoided',
    );
    const money = await documentMoney(h, document);
    expect(money).toMatchObject({ balance: 0 });
    expect(money.entries[0]).toMatchObject({ voidedBy: h.storeOwnerId, voidReason: 'Salah ketik' });
    await expectBalancedBooks(h);
  });
});

describe('the drawer', () => {
  test('an owner cancels a cash move typed wrong, and a later count reads right again', async () => {
    h = await openRepairHarness(531);
    const drawer = async () => (await h!.moneyQuery('cashDrawer', {}, h!.cashierId)).rows[0];
    await h.money('moveCash', { kind: 'float', amount: 500_000, reason: 'Kembalian' }, h.cashierId);
    const { entryId: wrong } = (await h.money(
      'moveCash',
      { kind: 'float', amount: 5_000_000, reason: 'Kembalian' },
      h.cashierId,
    )) as { entryId: string };
    const { entryId: countId } = (await h.money(
      'countCash',
      { counted: 500_000, note: '' },
      h.cashierId,
    )) as { entryId: string };
    expect((await drawer()).counts[0]).toMatchObject({ id: countId, difference: -5_000_000 });

    const cancel = { entryId: wrong, reason: 'Salah ketik, harusnya tidak ada' };
    await expectRefused(h.money('voidCashMove', cancel, h.cashierId), 'PERMISSION_DENIED');
    await h.money('voidCashMove', cancel, h.storeOwnerId);
    const after = await drawer();
    expect(after.expected).toBe(500_000);
    // As if it was never recorded: no shortage to settle, nothing that reads like theft.
    expect(after.counts[0]).toMatchObject({ id: countId, expected: 500_000, difference: 0 });
    await expectRefused(
      h.money('voidCashMove', cancel, h.storeOwnerId),
      'INVALID_TRANSITION',
      'alreadyVoided',
    );
    await expectBalancedBooks(h);
  });

  test('a cash move is not cancelled once a later count was settled, nor is a payment this way', async () => {
    h = await openRepairHarness(532);
    const document = await openTicket(h);
    const { entryIds } = (await h.money(
      'receivePayments',
      { document, payments: [{ account: 'cash', amount: 100_000 }] },
      h.cashierId,
    )) as { entryIds: string[] };
    await expectRefused(
      h.money('voidCashMove', { entryId: entryIds[0]!, reason: 'x' }, h.storeOwnerId),
      'ENTITY_NOT_FOUND',
      'cashMoveNotFound',
    );
    const { entryId: move } = (await h.money(
      'moveCash',
      { kind: 'expense', amount: 20_000, reason: 'Bensin', receipt: h.photo(1) },
      h.cashierId,
    )) as { entryId: string };
    const { entryId: countId } = (await h.money(
      'countCash',
      { counted: 70_000, note: '' },
      h.cashierId,
    )) as { entryId: string };
    // Before the count is settled, Kas offers Batalkan.
    const moveRow = async () =>
      (
        (await h!.moneyQuery('moneyEntries', { from: 0, to: Date.now() + 60_000 }, h!.storeOwnerId))
          .rows as MoneyEntryRow[]
      ).find((row) => row.id === move)!;
    const owner = voidAbilities(
      () => true,
      () => null,
    );
    expect((await moveRow()).voidLock).toBeNull();
    expect(voidable(await moveRow(), owner)).toBe(true);
    await h.money('adjustCash', { amount: -10_000, countId, reason: 'Kurang' }, h.storeOwnerId);
    await expectRefused(
      h.money('voidCashMove', { entryId: move, reason: 'Salah' }, h.storeOwnerId),
      'INVALID_TRANSITION',
      'laterCountSettled',
    );
    // Kas reads the same lock, so Batalkan is no longer offered for a refusal.
    expect((await moveRow()).voidLock).toBe('laterCountSettled');
    expect(voidable(await moveRow(), owner)).toBe(false);
  });

  test('a count shows the difference against the book, and only an owner settles it', async () => {
    h = await openRepairHarness(509);
    const document = await openTicket(h);
    await h.money(
      'receivePayments',
      { document, payments: [{ account: 'cash', amount: 100_000 }] },
      h.cashierId,
    );
    await h.money(
      'moveCash',
      { kind: 'expense', amount: 20_000, reason: 'Bensin', receipt: h.photo(1) },
      h.cashierId,
    );
    await h.money(
      'moveCash',
      { kind: 'float', amount: 50_000, reason: 'Uang kembalian' },
      h.cashierId,
    );
    const drawer = async () => (await h!.moneyQuery('cashDrawer', {}, h!.cashierId)).rows[0];
    expect((await drawer()).expected).toBe(130_000);

    const { entryId: countId } = (await h.money(
      'countCash',
      { counted: 120_000, note: '' },
      h.cashierId,
    )) as { entryId: string };
    expect((await drawer()).counts).toMatchObject([
      { id: countId, counted: 120_000, expected: 130_000, difference: -10_000, settled: 0 },
    ]);

    const settle = { amount: -10_000, countId, reason: 'Kurang kembalian' };
    await expectRefused(h.money('adjustCash', settle, h.cashierId), 'PERMISSION_DENIED');
    await h.money('adjustCash', settle, h.storeOwnerId);
    const after = await drawer();
    expect(after.expected).toBe(120_000);
    expect(after.counts[0]).toMatchObject({ difference: -10_000, settled: -10_000 });
    // Settling the same count twice would move the book away from the drawer again.
    await expectRefused(
      h.money('adjustCash', { ...settle, reason: 'Lagi' }, h.storeOwnerId),
      'INVALID_TRANSITION',
      'countSettled',
    );
    await expectBalancedBooks(h);
  });

  test('a blind count counted again keeps the first checked figure for the owner', async () => {
    h = await openRepairHarness(9621);
    await h.money('moveCash', { kind: 'float', amount: 100_000, reason: 'Modal' }, h.cashierId);
    // Saved at Cek, before its difference shows.
    const { entryId: checkId } = (await h.money(
      'countCash',
      { counted: 90_000, note: '' },
      h.cashierId,
    )) as { entryId: string };
    const { entryId: countId } = (await h.money(
      'countCash',
      { counted: 98_000, firstCounted: 90_000, checkedCount: checkId, note: 'Dihitung ulang' },
      h.cashierId,
    )) as { entryId: string };
    const counts = (await h.moneyQuery('cashDrawer', {}, h.storeOwnerId)).rows[0].counts;
    expect(counts[0]).toMatchObject({
      id: countId,
      counted: 98_000,
      firstCounted: 90_000,
      checkedCount: checkId,
    });
    // The check stays on record beside it.
    expect(counts[1]).toMatchObject({ id: checkId, counted: 90_000, difference: -10_000 });
    const entries = (
      await h.moneyQuery('moneyEntries', { from: 0, to: Date.now() + 60_000 }, h.storeOwnerId)
    ).rows as { id: string; firstCounted: number | null }[];
    expect(entries.find((row) => row.id === countId)?.firstCounted).toBe(90_000);
    // A count saved at once, or seen up front, has no first figure.
    const { entryId: plain } = (await h.money(
      'countCash',
      { counted: 98_000, note: 'Kurang' },
      h.cashierId,
    )) as { entryId: string };
    const after = (await h.moneyQuery('cashDrawer', {}, h.storeOwnerId)).rows[0].counts;
    expect(after.find((count: { id: string }) => count.id === plain)).toMatchObject({
      firstCounted: null,
      checkedCount: null,
    });
  });

  describe('a checked blind count cannot be hidden by leaving the form', () => {
    const check = async (harness: RepairHarness, counted: number) =>
      (
        (await harness.money('countCash', { counted, note: '' }, harness.cashierId)) as {
          entryId: string;
        }
      ).entryId;

    test('a check made opening the drawer is not the first figure of the count that closes it', async () => {
      h = await openRepairHarness(9630);
      await h.money('moveCash', { kind: 'float', amount: 100_000, reason: 'Modal' }, h.cashierId);
      const { entryId: opened } = (await h.money(
        'countCash',
        { counted: 90_000, note: '', shift: 'open' },
        h.cashierId,
      )) as { entryId: string };
      // The closing may not name it, or Riwayat would fold the opening into it.
      await expectRefused(
        h.money(
          'countCash',
          { counted: 80_000, firstCounted: 90_000, checkedCount: opened, note: 'Kurang' },
          h.cashierId,
        ),
        'VALIDATION_FAILED',
        'checkNotFollowed',
      );
      // It is a count of its own, and handing the drawer over instead does not skip its check.
      await h.money('countCash', { counted: 80_000, note: '' }, h.cashierId);
      await expectRefused(
        h.money('countCash', { counted: 90_000, note: '', shift: 'handover' }, h.cashierId),
        'VALIDATION_FAILED',
        'checkSkipped',
      );
    });

    test('a count that skips the open check is refused; one that follows it keeps its figure', async () => {
      h = await openRepairHarness(9622);
      await h.money('moveCash', { kind: 'float', amount: 100_000, reason: 'Modal' }, h.cashierId);
      // Typed 0 to see the drawer's figure, then backed out.
      const checkId = await check(h, 0);
      // Back in, typed exactly the figure: refused while the check is open, by anyone.
      await expectRefused(
        h.money('countCash', { counted: 100_000, note: '' }, h.cashierId),
        'VALIDATION_FAILED',
        'checkSkipped',
      );
      await expectRefused(
        h.money('countCash', { counted: 100_000, note: 'Pas' }, h.managerId),
        'VALIDATION_FAILED',
        'checkSkipped',
      );
      // A first figure is only ever a check's, named.
      await expectRefused(
        h.money('countCash', { counted: 100_000, firstCounted: 0, note: '' }, h.cashierId),
        'VALIDATION_FAILED',
        'checkNotFollowed',
      );
      // Following it with another first figure than the check's is refused.
      await expectRefused(
        h.money(
          'countCash',
          { counted: 100_000, firstCounted: 50_000, checkedCount: checkId, note: '' },
          h.cashierId,
        ),
        'VALIDATION_FAILED',
        'checkNotFollowed',
      );
      // Counted again: saved, and the owner sees the 0 it followed.
      const { entryId } = (await h.money(
        'countCash',
        { counted: 100_000, firstCounted: 0, checkedCount: checkId, note: '' },
        h.cashierId,
      )) as { entryId: string };
      const counts = (await h.moneyQuery('cashDrawer', {}, h.storeOwnerId)).rows[0].counts;
      expect(counts[0]).toMatchObject({ id: entryId, firstCounted: 0, difference: 0 });
      expect(counts[1]).toMatchObject({ id: checkId, counted: 0, difference: -100_000 });
      // Riwayat's records name the check a count follows; how far off each was is the owner's.
      const records = async (userId: string) =>
        (
          (await h!.moneyQuery('moneyEntries', { from: 0, to: Date.now() + 1 }, userId))
            .rows as MoneyEntryRow[]
        ).filter((row) => row.kind === 'cash_counted');
      expect(await records(h.storeOwnerId)).toMatchObject([
        { id: entryId, checkedCount: checkId, countDifference: 0 },
        { id: checkId, checkedCount: null, countDifference: -100_000 },
      ]);
      for (const row of await records(h.cashierId))
        expect(row).not.toHaveProperty('countDifference');
      // A check is followed once.
      await expectRefused(
        h.money(
          'countCash',
          { counted: 100_000, firstCounted: 0, checkedCount: checkId, note: '' },
          h.cashierId,
        ),
        'VALIDATION_FAILED',
        'checkNotFollowed',
      );
      // Followed, the drawer counts as usual again.
      await h.money('countCash', { counted: 100_000, note: '' }, h.cashierId);
    });

    test('a check that came out even on its device is not open, though a later change moves it', async () => {
      h = await openRepairHarness(9627);
      await h.money('moveCash', { kind: 'float', amount: 100_000, reason: 'Modal' }, h.cashierId);
      // The counter's device had not heard of the Modal yet: Rp 0 counted, Rp 0 shown, even.
      const { entryId } = (await h.money(
        'countCash',
        { counted: 0, note: '', expectedSeen: 0 },
        h.cashierId,
      )) as { entryId: string };
      const counts = (await h.moneyQuery('cashDrawer', {}, h.storeOwnerId)).rows[0].counts;
      expect(counts[0]).toMatchObject({ id: entryId, difference: -100_000, expectedSeen: 0 });
      // Its difference is the owner's to settle; the next count stands on its own.
      await h.money(
        'countCash',
        { counted: 100_000, note: '', expectedSeen: 100_000 },
        h.cashierId,
      );
      // Off where it was made, it stays open as before.
      await h.money('countCash', { counted: 90_000, note: '', expectedSeen: 100_000 }, h.cashierId);
      await expectRefused(
        h.money('countCash', { counted: 100_000, note: '' }, h.cashierId),
        'VALIDATION_FAILED',
        'checkSkipped',
      );
    });

    test('a follow-up still off says why; a check explained keeps its own figure', async () => {
      h = await openRepairHarness(9623);
      await h.money('moveCash', { kind: 'float', amount: 100_000, reason: 'Modal' }, h.cashierId);
      const checkId = await check(h, 95_000);
      await expectRefused(
        h.money('countCash', { counted: 95_000, checkedCount: checkId, note: '' }, h.cashierId),
        'VALIDATION_FAILED',
        'checkNotFollowed',
      );
      await h.money(
        'countCash',
        { counted: 95_000, checkedCount: checkId, note: 'Kembalian salah' },
        h.cashierId,
      );
      const counts = (await h.moneyQuery('cashDrawer', {}, h.storeOwnerId)).rows[0].counts;
      expect(counts[0]).toMatchObject({
        firstCounted: null,
        checkedCount: checkId,
        difference: -5_000,
      });
    });

    test('a blind count with a note is still a check: its counter’s next count follows it', async () => {
      h = await openRepairHarness(9625);
      await h.money('moveCash', { kind: 'float', amount: 100_000, reason: 'Modal' }, h.cashierId);
      // A note typed before saving does not make the count final for whoever counts blind.
      const { entryId: noted } = (await h.money(
        'countCash',
        { counted: 0, note: 'Hitung dulu' },
        h.cashierId,
      )) as { entryId: string };
      await expectRefused(
        h.money('countCash', { counted: 100_000, note: 'Pas' }, h.cashierId),
        'VALIDATION_FAILED',
        'checkSkipped',
      );
      // Followed, it keeps its figure for the owner.
      await h.money(
        'countCash',
        { counted: 100_000, firstCounted: 0, checkedCount: noted, note: '' },
        h.cashierId,
      );
      const counts = (await h.moneyQuery('cashDrawer', {}, h.storeOwnerId)).rows[0].counts;
      expect(counts[0]).toMatchObject({ firstCounted: 0, checkedCount: noted });
      // Someone who sees the drawer's figure says why up front: their next count is free.
      await h.money('countCash', { counted: 90_000, note: 'Kurang' }, h.managerId);
      await h.money('countCash', { counted: 100_000, note: '' }, h.managerId);
      // A Kasir's noted count leaves a colleague who sees the figure free to count, as before.
      await h.money('countCash', { counted: 90_000, note: 'Kurang' }, h.cashierId);
      await h.money('countCash', { counted: 100_000, note: '' }, h.managerId);
    });

    test('a check that came out right, settled, or from an earlier store day leaves the next count free', async () => {
      h = await openRepairHarness(9624);
      await h.money('moveCash', { kind: 'float', amount: 100_000, reason: 'Modal' }, h.cashierId);
      await check(h, 100_000);
      await h.money('countCash', { counted: 100_000, note: '' }, h.cashierId);
      const off = await check(h, 90_000);
      await h.money(
        'adjustCash',
        { amount: -10_000, countId: off, reason: 'Kurang' },
        h.storeOwnerId,
      );
      await check(h, 80_000);
      h.advance(86_400_000);
      await h.money('countCash', { counted: 90_000, note: '' }, h.cashierId);
    });
  });

  test('only the latest count is settled: a later count finds the same difference again', async () => {
    h = await openRepairHarness(511);
    await h.money('moveCash', { kind: 'float', amount: 100_000, reason: 'Modal' }, h.cashierId);
    const count = async (counted: number, userId: string) =>
      (
        (await h!.money('countCash', { counted, note: 'Kurang' }, userId)) as {
          entryId: string;
        }
      ).entryId;
    // The Kasir counts blind; the Manajer, who sees the drawer's figure, counts it again.
    const first = await count(90_000, h.cashierId);
    const second = await count(90_000, h.managerId);
    const drawer = (await h.moneyQuery('cashDrawer', {}, h.cashierId)).rows[0];
    // The same 10.000, found twice.
    expect(drawer.counts.map((c: { difference: number }) => c.difference)).toEqual([
      -10_000, -10_000,
    ]);
    await expectRefused(
      h.money('adjustCash', { amount: -10_000, countId: first, reason: 'Kurang' }, h.storeOwnerId),
      'INVALID_TRANSITION',
      'countSuperseded',
    );
    await h.money(
      'adjustCash',
      { amount: -10_000, countId: second, reason: 'Kurang' },
      h.storeOwnerId,
    );
    expect((await h.moneyQuery('cashDrawer', {}, h.cashierId)).rows[0].expected).toBe(90_000);
    await expectBalancedBooks(h);
  });

  test('an adjustment always settles a count: one naming none is refused', async () => {
    h = await openRepairHarness(514);
    await h.money('moveCash', { kind: 'float', amount: 100_000, reason: 'Modal' }, h.cashierId);
    // A screen never sends one without a count, so drive the op past the command's input, as
    // another device's push would arrive.
    const { MONEY_OP: OP } = await import('../src/money/index.js');
    const ctx = h.runtime.commands.createContext(h.storeOwnerId);
    const unbound = h.runtime.commands.execute(
      {
        permission: 'money.adjust_cash',
        input: { parse: (x: unknown) => x },
        handler: (_input: unknown, c: typeof ctx) => ({
          ops: [
            c.op({
              type: OP.cashAdjusted,
              entityType: 'money_entry',
              entityId: c.newId(),
              payload: { amount: 50_000, countId: null, reason: 'Tambah' },
            }),
          ],
          result: null,
        }),
      } as never,
      {} as never,
      ctx,
    );
    await expectRefused(unbound, 'VALIDATION_FAILED', 'countRequired');
    expect((await h.moneyQuery('cashDrawer', {}, h.cashierId)).rows[0].expected).toBe(100_000);
    // The command itself names the count it settles.
    await expectRefused(
      h.money('adjustCash', { amount: 50_000, reason: 'Tambah' }, h.storeOwnerId),
      'VALIDATION_FAILED',
    );
  });

  test('an owner settles the difference as it stands, not as an older screen showed it', async () => {
    h = await openRepairHarness(512);
    await h.money('moveCash', { kind: 'float', amount: 100_000, reason: 'Modal' }, h.cashierId);
    const { entryId: countId } = (await h.money(
      'countCash',
      { counted: 90_000, note: '' },
      h.cashierId,
    )) as { entryId: string };
    await expectRefused(
      h.money('adjustCash', { amount: -5_000, countId, reason: 'Kurang' }, h.storeOwnerId),
      'INVALID_TRANSITION',
      'differenceChanged',
    );
    await h.money('adjustCash', { amount: -10_000, countId, reason: 'Kurang' }, h.storeOwnerId);
    await expectBalancedBooks(h);
  });

  test('a count made before the owner settled, and synced after, already includes the correction', async () => {
    h = await openRepairHarness(513);
    await h.money('moveCash', { kind: 'float', amount: 100_000, reason: 'Modal' }, h.cashierId);
    const { entryId: first } = (await h.money(
      'countCash',
      { counted: 90_000, note: '' },
      h.cashierId,
    )) as { entryId: string };
    // Time passes before the owner looks: any record that leaves the drawer alone.
    await h.money('saveAccount', { kind: 'transfer', name: 'BRI toko' }, h.storeOwnerId);
    await h.money(
      'adjustCash',
      { amount: -10_000, countId: first, reason: 'Kurang' },
      h.storeOwnerId,
    );
    // Another phone counted the same 90.000 between the first count and the owner's correction,
    // and its count arrives only now.
    const ops = await h.ownOps();
    const counted = ops.find((op) => op.type === MONEY_OP.cashCounted)!;
    const settledAt = ops.find((op) => op.type === MONEY_OP.cashAdjusted)!.timestamp;
    const late = {
      ...counted,
      id: '01920000-0000-7000-8000-00000000c0de',
      entityId: '01920000-0000-7000-8000-00000000c0df',
      deviceId: '01920000-0000-7000-8000-00000000c0e0',
      timestamp: counted.timestamp + 1,
    };
    expect(late.timestamp).toBeLessThan(settledAt);
    await h.deliverPulled(late as never, 1);

    const drawer = (await h.moneyQuery('cashDrawer', {}, h.cashierId)).rows[0];
    expect(drawer.counts[0].id).toBe(late.entityId);
    // Nothing more to settle: the 10.000 the owner wrote off is the one this count found.
    expect(drawer.counts[0].difference).toBe(0);
    expect(drawer.expected).toBe(90_000);
  });

  test('a deposit goes into a store account; other moves touch only the drawer', async () => {
    h = await openRepairHarness(510);
    const { accountId } = (await h.money(
      'saveAccount',
      { kind: 'transfer', name: 'BRI toko' },
      h.storeOwnerId,
    )) as { accountId: string };
    await h.money('moveCash', { kind: 'float', amount: 10_000, reason: 'Modal' }, h.cashierId);
    await expectRefused(
      h.money('moveCash', { kind: 'deposit', amount: 10_000, reason: 'Setor bank' }, h.cashierId),
      'VALIDATION_FAILED',
      'accountNotUsable',
    );
    await h.money(
      'moveCash',
      { kind: 'deposit', amount: 10_000, reason: 'Setor bank', account: `account:${accountId}` },
      h.cashierId,
    );
    await expectRefused(
      h.money('moveCash', { kind: 'withdrawal', amount: 10_000, reason: 'x' }, h.technicianId),
      'PERMISSION_DENIED',
    );
    const { rows } = await sql<{ account: string; net: number }>`
      SELECT account, SUM(debit - credit) AS net FROM money_lines GROUP BY account ORDER BY account
    `.execute(h.db);
    expect(rows.map((r) => [r.account, Number(r.net)])).toEqual([
      [`account:${accountId}`, 10_000],
      ['cash', 0],
      ['owner_capital', -10_000],
    ]);
  });

  test('cash out above what the drawer holds is stopped on the device, for whoever sees the drawer', async () => {
    h = await openRepairHarness(514);
    await h.money('moveCash', { kind: 'float', amount: 700_000, reason: 'Modal' }, h.cashierId);
    const out = (kind: string, amount: number) =>
      h!.money('moveCash', { kind, amount, reason: 'Setor ke pemilik' }, h!.storeOwnerId);
    await expectRefused(out('withdrawal', 900_000), 'VALIDATION_FAILED', 'moveAboveDrawer');
    await expectRefused(out('expense', 700_001), 'VALIDATION_FAILED', 'moveAboveDrawer');
    await out('withdrawal', 700_000);
    expect((await h.moneyQuery('cashDrawer', {}, h.cashierId)).rows[0].expected).toBe(0);
    // Putting change money in is never limited.
    await out('float', 50_000);
    await expectBalancedBooks(h);
  });

  test('someone who counts blind is not stopped, so a refusal cannot give the drawer away', async () => {
    h = await openRepairHarness(515);
    await h.money('moveCash', { kind: 'float', amount: 50_000, reason: 'Modal' }, h.cashierId);
    // Just above what is there is taken like any other amount; a wrong record shows at the count.
    await h.money(
      'moveCash',
      { kind: 'expense', amount: 50_001, reason: 'Bensin', receipt: h.photo(1) },
      h.cashierId,
    );
    const { entryId: countId } = (await h.money(
      'countCash',
      { counted: 0, note: '' },
      h.cashierId,
    )) as { entryId: string };
    const drawer = (await h.moneyQuery('cashDrawer', {}, h.storeOwnerId)).rows[0];
    expect(drawer.counts[0]).toMatchObject({ id: countId, expected: -1, difference: 1 });
    await expectBalancedBooks(h);
  });

  test("the store's records page through a period, newest first", async () => {
    h = await openRepairHarness(512);
    for (const amount of [1_000, 2_000, 3_000]) {
      await h.money('moveCash', { kind: 'float', amount, reason: 'Modal' }, h.cashierId);
    }
    const page = (cursor?: string) =>
      h!.moneyQuery(
        'moneyEntries',
        { from: 0, to: Date.now() + 60_000, limit: 2, ...(cursor === undefined ? {} : { cursor }) },
        h!.cashierId,
      );
    const first = await page();
    expect(first.rows).toHaveLength(2);
    expect(first.nextCursor).not.toBeNull();
    const second = await page(first.nextCursor!);
    expect(second.nextCursor).toBeNull();
    const seen = [...first.rows, ...second.rows] as { amount: number; createdAt: number }[];
    expect(seen.map((row) => row.amount).sort()).toEqual([1_000, 2_000, 3_000]);
    expect(new Set(seen.map((row) => JSON.stringify(row))).size).toBe(3);
  });

  test('records read by id are just those, for Perlu dicek to name what it flagged', async () => {
    h = await openRepairHarness(512);
    const ids: string[] = [];
    for (const amount of [1_000, 2_000, 3_000]) {
      const { entryId } = (await h.money(
        'moveCash',
        { kind: 'float', amount, reason: 'Modal' },
        h.cashierId,
      )) as { entryId: string };
      ids.push(entryId);
    }
    const read = (wanted: string[]) =>
      h!.moneyQuery(
        'moneyEntries',
        { from: 0, to: Date.now() + 60_000, ids: wanted },
        h!.cashierId,
      );
    const { rows } = await read([ids[0]!, ids[2]!]);
    expect((rows as MoneyEntryRow[]).map((row) => row.amount).sort()).toEqual([1_000, 3_000]);
    expect((await read([])).rows).toEqual([]);
  });
});

describe('owners tick non-cash payments off against the statement', () => {
  async function paidByHand(harness: RepairHarness) {
    const document = await openTicket(harness);
    const transfer = (await harness.money(
      'saveAccount',
      { kind: 'transfer', name: 'BCA 123' },
      harness.storeOwnerId,
    )) as { accountId: string };
    const { entryIds } = (await harness.money(
      'receivePayments',
      {
        document,
        payments: [
          { account: `account:${transfer.accountId}`, amount: 40_000 },
          { account: 'cash', amount: 10_000 },
        ],
      },
      harness.cashierId,
    )) as { entryIds: string[] };
    return { document, transferId: entryIds[0]!, cashId: entryIds[1]! };
  }
  const open = async (harness: RepairHarness) =>
    (await harness.moneyQuery('paymentChecks', {}, harness.storeOwnerId)).rows as MoneyEntryRow[];

  test('whoever took a payment does not tick it off themselves, unless they are an owner', async () => {
    const harness = await openRepairHarness(523);
    h = harness;
    const document = await openTicket(harness);
    const transfer = (await harness.money(
      'saveAccount',
      { kind: 'transfer', name: 'BCA 123' },
      harness.storeOwnerId,
    )) as { accountId: string };
    const take = async (userId: string) =>
      (
        (await harness.money(
          'receivePayments',
          { document, payments: [{ account: `account:${transfer.accountId}`, amount: 10_000 }] },
          userId,
        )) as { entryIds: string[] }
      ).entryIds[0]!;
    const managers = await take(harness.managerId);
    // A Manajer an owner gave Cek catatan bank, judged as the server judges their push.
    const check = (userId: string) =>
      ({
        id: '01920000-0000-7000-8000-00000000c4ec',
        tenantId: harness.tenantId,
        storeId: harness.storeId,
        deviceId: harness.deviceId,
        userId,
        timestamp: harness.now(),
        type: 'money.payment_checked',
        entityType: 'money_entry',
        entityId: managers,
        schemaVersion: 1,
        payload: { outcome: 'matched' },
      }) as unknown as SignedOperation;
    const givenChecks = {
      holdsPermission: (_userId: string, permissionId: string) =>
        Promise.resolve(permissionId === 'money.check_payments'),
    };
    await expectRefused(
      harness.checkRule(check(harness.managerId), undefined, givenChecks),
      'PERMISSION_DENIED',
      'ownEntry',
    );
    await expect(
      harness.checkRule(check(harness.cashierId), undefined, givenChecks),
    ).resolves.toBeUndefined();
    // Someone else checks it.
    await harness.money(
      'checkPayment',
      { entryId: managers, outcome: 'matched' },
      harness.storeOwnerId,
    );
    // An owner's own claim is theirs to check.
    const owners = await take(harness.storeOwnerId);
    await harness.money(
      'checkPayment',
      { entryId: owners, outcome: 'matched' },
      harness.storeOwnerId,
    );
  });

  test('a tick an owner made is changed only by an owner', async () => {
    const harness = await openRepairHarness(526);
    h = harness;
    const { transferId } = await paidByHand(harness);
    await harness.money(
      'checkPayment',
      { entryId: transferId, outcome: 'missing' },
      harness.storeOwnerId,
    );
    const check = (userId: string) =>
      ({
        id: '01920000-0000-7000-8000-00000000c4ed',
        tenantId: harness.tenantId,
        storeId: harness.storeId,
        deviceId: harness.deviceId,
        userId,
        timestamp: harness.now(),
        type: 'money.payment_checked',
        entityType: 'money_entry',
        entityId: transferId,
        schemaVersion: 1,
        payload: { outcome: 'matched' },
      }) as unknown as SignedOperation;
    // A Manajer given Cek catatan bank; the owners hold every power.
    const owners = [harness.storeOwnerId, harness.ownerId];
    const given = {
      holdsPermission: (userId: string, permissionId: string) =>
        Promise.resolve(permissionId === 'money.check_payments' || owners.includes(userId)),
    };
    await expectRefused(
      harness.checkRule(check(harness.managerId), undefined, given),
      'PERMISSION_DENIED',
      'checkedByOwner',
    );
    // Another owner may.
    await expect(
      harness.checkRule(check(harness.ownerId), undefined, given),
    ).resolves.toBeUndefined();
    // A tick a Manajer made, another Manajer may still change.
    const managerOnly = {
      holdsPermission: (userId: string, permissionId: string) =>
        Promise.resolve(permissionId === 'money.check_payments' && !owners.includes(userId)),
    };
    await expect(
      harness.checkRule(check(harness.managerId), undefined, managerOnly),
    ).resolves.toBeUndefined();
  });

  test('a transfer waits on the list until an owner finds it; a missing one stays flagged', async () => {
    h = await openRepairHarness(520);
    const { transferId, cashId } = await paidByHand(h);
    // Cash is counted in the drawer, not on a statement.
    expect((await open(h)).map((row) => row.id)).toEqual([transferId]);
    await expectRefused(
      h.money('checkPayment', { entryId: transferId, outcome: 'matched' }, h.cashierId),
      'PERMISSION_DENIED',
    );
    await expectRefused(
      h.money('checkPayment', { entryId: cashId, outcome: 'matched' }, h.storeOwnerId),
      'INVALID_TRANSITION',
      'notCheckable',
    );

    await h.money('checkPayment', { entryId: transferId, outcome: 'missing' }, h.storeOwnerId);
    const [flagged] = await open(h);
    expect(flagged).toMatchObject({
      id: transferId,
      checkedOutcome: 'missing',
      checkedBy: h.storeOwnerId,
      createdBy: h.cashierId,
    });
    await expectRefused(
      h.money('checkPayment', { entryId: transferId, outcome: 'missing' }, h.storeOwnerId),
      'INVALID_TRANSITION',
      'alreadyChecked',
    );
    // Found after all: matched, off the list, still listed when asking for everything.
    await h.money('checkPayment', { entryId: transferId, outcome: 'matched' }, h.storeOwnerId);
    expect(await open(h)).toEqual([]);
    const all = await h.moneyQuery('paymentChecks', { open: false }, h.storeOwnerId);
    expect(all.rows).toMatchObject([{ id: transferId, checkedOutcome: 'matched' }]);
    // Found today: listed again to look over, until the day it was found has passed.
    const [found] = all.rows as MoneyEntryRow[];
    const owner = h;
    const since = async (at: number) =>
      (await owner.moneyQuery('paymentChecks', { matchedSince: at }, owner.storeOwnerId)).rows;
    expect(await since(found!.checkedAt!)).toMatchObject([{ id: transferId }]);
    expect(await since(found!.checkedAt! + 1)).toEqual([]);
    // And it can still be flagged missing, if it was a slip.
    await h.money('checkPayment', { entryId: transferId, outcome: 'missing' }, h.storeOwnerId);
    expect(await since(found!.checkedAt!)).toEqual([]);
    expect(await open(h)).toMatchObject([{ id: transferId, checkedOutcome: 'missing' }]);
    await expectBalancedBooks(h);
  });

  test('an answer given by mistake is taken back, and the payment waits for a check again', async () => {
    h = await openRepairHarness(9564);
    const { transferId } = await paidByHand(h);
    await h.money('checkPayment', { entryId: transferId, outcome: 'matched' }, h.storeOwnerId);
    expect(await open(h)).toEqual([]);
    // Batalkan: back to unchecked, with no one named as having checked it.
    await h.money('checkPayment', { entryId: transferId, outcome: null }, h.storeOwnerId);
    expect(await open(h)).toMatchObject([
      { id: transferId, checkedOutcome: null, checkedBy: null, checkedAt: null },
    ]);
    await expectRefused(
      h.money('checkPayment', { entryId: transferId, outcome: null }, h.storeOwnerId),
      'INVALID_TRANSITION',
      'alreadyChecked',
    );
    await expectRefused(
      h.money('checkPayment', { entryId: transferId, outcome: null }, h.cashierId),
      'PERMISSION_DENIED',
    );
    await expectBalancedBooks(h);
  });

  test('a voided payment leaves the list and can no longer be checked', async () => {
    h = await openRepairHarness(521);
    const { transferId } = await paidByHand(h);
    await h.money('checkPayment', { entryId: transferId, outcome: 'missing' }, h.storeOwnerId);
    await h.money('voidPayment', { entryId: transferId, reason: 'Tidak masuk' }, h.storeOwnerId);
    expect(await open(h)).toEqual([]);
    await expectRefused(
      h.money('checkPayment', { entryId: transferId, outcome: 'matched' }, h.storeOwnerId),
      'INVALID_TRANSITION',
      'alreadyVoided',
    );
  });

  test('a device cannot record a payment as confirmed by a provider', async () => {
    h = await openRepairHarness(522);
    const document = await openTicket(h);
    const { paymentOp } = await import('../src/money/index.js');
    const ctx = h.runtime.commands.createContext(h.cashierId);
    const forged = h.runtime.commands.execute(
      {
        permission: 'money.receive',
        input: { parse: (x: unknown) => x },
        handler: (_input: unknown, c: typeof ctx) => {
          const op = paymentOp(c, document, {
            account: 'cash',
            amount: 10_000,
            reference: null,
            tendered: null,
          });
          return { ops: [{ ...op, payload: { ...op.payload, provider: 'xendit' } }], result: null };
        },
      } as never,
      {} as never,
      ctx,
    );
    await expectRefused(forged, 'VALIDATION_FAILED', 'providerConfirmed');
  });

  test('cash into an extra drawer is counted, never checked against a statement', async () => {
    h = await openRepairHarness(524);
    const { drawer } = (await h.money('saveDrawer', { name: 'Laci aksesoris' }, h.ownerId)) as {
      drawer: string;
    };
    const document = await openTicket(h);
    const { entryIds } = (await h.money(
      'receivePayments',
      { document, payments: [{ account: drawer, amount: 20_000 }] },
      h.storeOwnerId,
    )) as { entryIds: string[] };
    expect(await open(h)).toEqual([]);
    await expectRefused(
      h.money('checkPayment', { entryId: entryIds[0]!, outcome: 'matched' }, h.storeOwnerId),
      'INVALID_TRANSITION',
      'notCheckable',
    );
  });

  test('on a shared device an owner ticks payments off only with a PIN the server checked', async () => {
    let proven = true;
    h = await openRepairHarness(523, undefined, { decisionProven: () => proven });
    const { transferId } = await paidByHand(h);
    proven = false;
    await expectRefused(
      h.money('checkPayment', { entryId: transferId, outcome: 'missing' }, h.storeOwnerId),
      'PERMISSION_DENIED',
    );
    proven = true;
    await h.money('checkPayment', { entryId: transferId, outcome: 'missing' }, h.storeOwnerId);
    expect((await open(h))[0]?.checkedOutcome).toBe('missing');
  });
});

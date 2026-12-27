// Supplier payments ("Bayar supplier", transfers-bills-returns.md): an owner pays a supplier for a
// bill from one of the store's drawers, a store bank account or their own money. What a bill still owes, and the
// supplier's credit, are read from the payments. Drawer cash leaves the drawer's book only as the
// owner's payment says, and comes back only when that payment is cancelled.
import { sql } from 'kysely';
import { paymentCancellable } from '../src/purchasing/payments/queries.js';
import { afterEach, beforeAll, describe, expect, test } from 'vitest';

import { DomainError, refusalKeyOf } from '@bolusi/core';
import { initI18n } from '@bolusi/i18n';
import type { SignedOperation } from '@bolusi/schemas';

import moneyEn from '../src/money/i18n/en.json' with { type: 'json' };
import moneyId from '../src/money/i18n/id.json' with { type: 'json' };
import enCatalog from '../src/purchasing/i18n/en.json' with { type: 'json' };
import idCatalog from '../src/purchasing/i18n/id.json' with { type: 'json' };
import { registerMoneyCatalog } from '../src/money/i18n.js';
import { BUILT_IN_CATEGORY_LISTS, drawerMoves, historyLine } from '../src/money/kas.js';
import type { MoneyEntryRow, PaymentAccountRow } from '../src/money/queries.js';
import { PROFIT_ACCOUNTS } from '../src/money/profit.js';
import { billOverdue, type BillDetailRow, type BillRow } from '../src/purchasing/bills/queries.js';
import { registerPurchasingCatalog } from '../src/purchasing/i18n.js';
import { allocate } from '../src/purchasing/payments/balances.js';
import {
  billChip,
  billChipIn,
  startingSource,
  billRowLines,
  paymentLine,
  severalDrawers,
  sourceLabel,
} from '../src/purchasing/payments/pay-form.js';
import type { PaymentSourceRow } from '../src/purchasing/payments/queries.js';
import { openRepairHarness, type RepairHarness } from './support/repair-harness.js';

beforeAll(() => {
  initI18n({ locale: 'id' });
  registerPurchasingCatalog({ id: idCatalog, en: enCatalog });
  // A drawer reads as Kas names it, in Kas's own words.
  registerMoneyCatalog({ id: moneyId, en: moneyEn });
});

const open: RepairHarness[] = [];
afterEach(async () => {
  for (const h of open.splice(0)) await h.close();
});

async function harness(seed: number): Promise<RepairHarness> {
  const h = await openRepairHarness(seed);
  open.push(h);
  return h;
}

async function expectRefused(p: Promise<unknown>, code: string, refusal?: string): Promise<void> {
  const err = await p.then(
    () => new Error(`expected ${code}, but the call resolved`),
    (e: unknown) => e,
  );
  expect(err).toBeInstanceOf(DomainError);
  expect((err as DomainError).code).toBe(code);
  if (refusal !== undefined) expect(refusalKeyOf(err)).toBe(refusal);
}

const DAY = 86_400_000;
const BILLED_ON = Date.UTC(2026, 10, 20);

async function addSupplier(h: RepairHarness, name = 'Sumber Jaya'): Promise<string> {
  return (
    (await h.purchasing('addSupplier', { name, phone: null, note: null }, h.storeOwnerId)) as {
      supplierId: string;
    }
  ).supplierId;
}

/** A supplier with a part on the list, and a way to bill them any amount. */
async function supplierWithBills(h: RepairHarness) {
  const supplierId = await addSupplier(h);
  const { itemId } = (await h.runInventory(
    'addItem',
    { name: 'LCD Redmi Note 10', code: null, fits: [] },
    h.storeOwnerId,
  )) as { itemId: string };
  let n = 0;
  const record = async (amount: number, dueInDays: number | null = null) =>
    (
      (await h.purchasing(
        'recordBill',
        {
          supplierId,
          supplierRef: `INV-${String((n += 1))}`,
          billedOn: BILLED_ON + n * DAY,
          dueOn: dueInDays === null ? null : BILLED_ON + n * DAY + dueInDays * DAY,
          lines: [{ itemId, qty: 1, unitPrice: amount }],
        },
        h.ownerId,
      )) as { billId: string }
    ).billId;
  return { supplierId, record };
}

async function bill(h: RepairHarness, billId: string): Promise<BillDetailRow> {
  return (await h.purchasingQuery('getBill', { billId }, h.ownerId)).rows[0] as BillDetailRow;
}

async function drawer(h: RepairHarness): Promise<number> {
  return Number((await h.moneyQuery('cashDrawer', { counts: 0 }, h.ownerId)).rows[0].expected);
}

async function pay(
  h: RepairHarness,
  input: { supplierId: string; billId?: string | null; amount: number; source: string },
  userId = h.ownerId,
): Promise<string> {
  return ((await h.purchasing('paySupplier', input, userId)) as { paymentId: string }).paymentId;
}

/**
 * A money entry's lines, as [account, debit, credit]: in Kas's book, or the owners' one for a
 * payment through a bank or their own money.
 */
async function linesOf(
  h: RepairHarness,
  entryId: string,
  book: 'moneyLines' | 'moneyOwnerLines' = 'moneyLines',
): Promise<[string, number, number][]> {
  const lines = await h.db
    .selectFrom(book)
    .select(['account', 'debit', 'credit'])
    .where('entryId', '=', entryId)
    .orderBy('id')
    .execute();
  return lines.map((line) => [line.account, Number(line.debit), Number(line.credit)]);
}

async function expectBalancedBooks(h: RepairHarness): Promise<void> {
  const { rows } = await sql<{ entry: string; net: number }>`
    SELECT entry_id AS entry, SUM(debit) - SUM(credit) AS net
    FROM (SELECT entry_id, debit, credit FROM money_lines
          UNION ALL SELECT entry_id, debit, credit FROM money_owner_lines)
    GROUP BY entry_id
  `.execute(h.db);
  for (const row of rows) expect(Number(row.net), row.entry).toBe(0);
}

describe('paying a bill', () => {
  test('from the drawer: the bill is paid down, the drawer drops and Kas reads "Bayar supplier"', async () => {
    const h = await harness(7401);
    await h.money('moveCash', { kind: 'float', amount: 1_000_000, reason: 'Modal' }, h.cashierId);
    const { supplierId, record } = await supplierWithBills(h);
    const billId = await record(700_000, 14);

    const paymentId = await pay(h, { supplierId, billId, amount: 300_000, source: 'cash' });
    expect(await bill(h, billId)).toMatchObject({
      total: 700_000,
      paid: 300_000,
      balance: 400_000,
    });
    expect(await drawer(h)).toBe(700_000);
    // Payable debited, the drawer credited, under the payment's own id.
    const lines = await h.db
      .selectFrom('moneyLines')
      .select(['account', 'debit', 'credit'])
      .where('entryId', '=', paymentId)
      .orderBy('id')
      .execute();
    expect(lines.map((line) => [line.account, Number(line.debit), Number(line.credit)])).toEqual([
      ['payable', 300_000, 0],
      ['cash', 0, 300_000],
    ]);

    // The counter sees the cash leave, with no supplier, bill or note on it.
    const entries = (
      await h.moneyQuery('moneyEntries', { from: 0, to: h.now() + DAY }, h.cashierId)
    ).rows as MoneyEntryRow[];
    const payout = entries.find((entry) => entry.id === paymentId)!;
    expect(payout).toMatchObject({ kind: 'supplier_paid', documentId: null, reason: null });
    expect(drawerMoves([payout], 'cash', BUILT_IN_CATEGORY_LISTS)).toMatchObject([
      { label: 'money.kas.supplierPaid', delta: -300_000 },
    ]);
    // Whoever reads supplier bills is told whose it is; the counter is refused.
    const whose = (userId: string) =>
      h.purchasingQuery('paymentParties', { ids: [paymentId] }, userId);
    expect((await whose(h.ownerId)).rows).toEqual([
      { id: paymentId, kind: 'supplier', partyId: supplierId, name: 'Sumber Jaya' },
    ]);
    await expect(whose(h.cashierId)).rejects.toMatchObject({ code: 'PERMISSION_DENIED' });
    // The rest, from a bank account: the bank is credited, the drawer untouched.
    const { accountId } = (await h.money(
      'saveAccount',
      { kind: 'transfer', name: 'BCA Toko' },
      h.storeOwnerId,
    )) as { accountId: string };
    const bankPayment = await pay(h, {
      supplierId,
      billId,
      amount: 400_000,
      source: `account:${accountId}`,
    });
    // It is the owners' business: their own book, which the store's devices never hold.
    expect(await linesOf(h, bankPayment)).toEqual([]);
    expect(await linesOf(h, bankPayment, 'moneyOwnerLines')).toEqual([
      ['payable', 400_000, 0],
      [`account:${accountId}`, 0, 400_000],
    ]);
    const seenBy = async (userId: string) =>
      (
        (await h.moneyQuery('moneyEntries', { from: 0, to: h.now() + DAY }, userId))
          .rows as MoneyEntryRow[]
      ).find((entry) => entry.id === bankPayment);
    expect(await seenBy(h.cashierId)).toBeUndefined();
    const bankEntry = (await seenBy(h.ownerId))!;
    expect(bankEntry).toMatchObject({ kind: 'supplier_paid', account: `account:${accountId}` });
    expect(drawerMoves([bankEntry], 'cash', BUILT_IN_CATEGORY_LISTS)).toEqual([]);
    // Kas history reads it as money out, from the bank.
    const accounts = (await h.moneyQuery('paymentAccounts', {}, h.storeOwnerId))
      .rows as PaymentAccountRow[];
    const line = historyLine(bankEntry, accounts, [], BUILT_IN_CATEGORY_LISTS);
    expect(line.label).toBe('money.kas.supplierPaid');
    expect(line.amount).toMatch(/^[-−]/);
    expect(line.details).toContain('BCA Toko');
    const paid = await bill(h, billId);
    expect(paid).toMatchObject({ paid: 700_000, balance: 0 });
    expect(paid.payments.map((p) => [p.sourceKind, p.accountName, p.amount])).toEqual([
      ['cash', null, 300_000],
      ['bank', 'BCA Toko', 400_000],
    ]);
    expect(await drawer(h)).toBe(700_000);
    await expectBalancedBooks(h);
  });

  test('from the owner’s own money, and paying more than owed leaves credit for the next bill', async () => {
    const h = await harness(7402);
    const { supplierId, record } = await supplierWithBills(h);
    const first = await record(200_000);
    const payment = await pay(h, { supplierId, billId: first, amount: 250_000, source: 'owner' });
    expect(await bill(h, first)).toMatchObject({
      paid: 200_000,
      balance: 0,
      supplierCredit: 50_000,
    });
    expect((await h.purchasingQuery('supplierCredit', { supplierId }, h.ownerId)).rows[0]).toEqual({
      credit: 50_000,
      owed: 0,
    });

    // A later bill takes the credit by itself.
    const second = await record(120_000);
    expect(await bill(h, second)).toMatchObject({
      paid: 50_000,
      fromCredit: 50_000,
      balance: 70_000,
      supplierCredit: 0,
    });
    // The owner's own money comes in as their capital: the drawer is untouched.
    expect(await linesOf(h, payment, 'moneyOwnerLines')).toEqual([
      ['payable', 250_000, 0],
      ['owner_capital', 0, 250_000],
    ]);
    expect(await drawer(h)).toBe(0);
    await expectBalancedBooks(h);
  });

  test('paid ahead of any bill, the credit pays bills in the order they fall due', async () => {
    const h = await harness(7403);
    const { supplierId, record } = await supplierWithBills(h);
    await pay(h, { supplierId, amount: 500_000, source: 'owner' });
    const later = await record(300_000, 30);
    const sooner = await record(400_000, 3);
    expect(await bill(h, sooner)).toMatchObject({ paid: 400_000, balance: 0 });
    expect(await bill(h, later)).toMatchObject({ paid: 100_000, balance: 200_000 });
  });

  test('a voided bill’s payments become the supplier’s credit', async () => {
    const h = await harness(7404);
    const { supplierId, record } = await supplierWithBills(h);
    const wrong = await record(200_000);
    await pay(h, { supplierId, billId: wrong, amount: 200_000, source: 'owner' });
    await h.purchasing('voidBill', { billId: wrong, reason: 'Nota dicatat dua kali' }, h.ownerId);
    const right = await record(150_000);
    expect(await bill(h, wrong)).toMatchObject({ status: 'void', paid: 0, balance: 0 });
    expect(await bill(h, right)).toMatchObject({ paid: 150_000, supplierCredit: 50_000 });
  });

  test('Belum lunas and Jatuh tempo list only what is still owed', async () => {
    const h = await harness(7405);
    const { supplierId, record } = await supplierWithBills(h);
    const paidOff = await record(100_000, 5);
    const overdue = await record(200_000, 1);
    const notYet = await record(300_000, 60);
    await pay(h, { supplierId, billId: paidOff, amount: 100_000, source: 'owner' });
    const today = BILLED_ON + 20 * DAY;
    const list = async (filter: string) =>
      ((await h.purchasingQuery('listBills', { filter, today }, h.ownerId)).rows as BillRow[]).map(
        (row) => row.id,
      );
    expect(await list('unpaid')).toEqual([overdue, notYet]);
    expect(await list('overdue')).toEqual([overdue]);
    expect(await list('open')).toEqual([overdue, paidOff, notYet]);
    expect(billOverdue({ dueOn: today - 1, balance: 1 }, today)).toBe(true);
    expect(billOverdue({ dueOn: today - 1, balance: 0 }, today)).toBe(false);
    expect(billOverdue({ dueOn: today, balance: 1 }, today)).toBe(false);
  });
});

describe('a nota owed from before Bolusi', () => {
  const opening = (h: RepairHarness, supplierId: string, userId = h.ownerId) =>
    h.purchasing(
      'recordOpeningBill',
      {
        supplierId,
        supplierRef: 'LAMA-7',
        billedOn: BILLED_ON,
        dueOn: BILLED_ON + 14 * DAY,
        amount: 1_250_000,
        note: null,
      },
      userId,
    ) as Promise<{ billId: string }>;

  test('is owed and paid like any bill, with no parts and no stock', async () => {
    const h = await harness(7420);
    const supplierId = await addSupplier(h);
    const { billId } = await opening(h, supplierId);
    expect(await bill(h, billId)).toMatchObject({
      status: 'open',
      lines: [],
      charges: 1_250_000,
      total: 1_250_000,
      balance: 1_250_000,
      dueOn: BILLED_ON + 14 * DAY,
    });
    const overdue = (
      (
        await h.purchasingQuery(
          'listBills',
          { filter: 'overdue', today: BILLED_ON + 20 * DAY },
          h.ownerId,
        )
      ).rows as BillRow[]
    ).map((row) => row.id);
    expect(overdue).toEqual([billId]);
    await pay(h, { supplierId, billId, amount: 1_000_000, source: 'owner' });
    expect(await bill(h, billId)).toMatchObject({ paid: 1_000_000, balance: 250_000 });
    // The same nota twice would be owed twice.
    await expectRefused(opening(h, supplierId), 'VALIDATION_FAILED');
    await expectBalancedBooks(h);
  });

  test('only an owner records or cancels one, and it is cancelled and entered again, never edited', async () => {
    const h = await harness(7421);
    const supplierId = await addSupplier(h);
    await expectRefused(opening(h, supplierId, h.managerId), 'PERMISSION_DENIED');
    const { billId } = await opening(h, supplierId);
    await expectRefused(
      h.purchasing(
        'editBill',
        {
          billId,
          supplierId,
          supplierRef: 'LAMA-7',
          billedOn: BILLED_ON,
          lines: [],
        },
        h.ownerId,
      ),
      'VALIDATION_FAILED',
    );
    await expectRefused(
      h.purchasing('voidBill', { billId, reason: 'Salah jumlah' }, h.managerId),
      'PERMISSION_DENIED',
    );
    await h.purchasing('voidBill', { billId, reason: 'Salah jumlah' }, h.ownerId);
    expect(await bill(h, billId)).toMatchObject({ status: 'void', balance: 0 });
    // The same supplier added again on another device has the same nota owed once.
    const nota = (await opening(h, supplierId)).billId;
    await h.purchasing(
      'editSupplier',
      { supplierId, name: 'Sumber Jaya', phone: null, note: null, archived: true },
      h.storeOwnerId,
    );
    const again = await addSupplier(h, 'Sumber Jaya');
    await expectRefused(opening(h, again), 'VALIDATION_FAILED');
    await h.purchasing('voidBill', { billId: nota, reason: 'Salah jumlah' }, h.ownerId);
    await opening(h, again);
    // Once something was paid on one, it stands: a payment from another device keeps it owed.
    const { billId: paidOn } = (await h.purchasing(
      'recordOpeningBill',
      {
        supplierId: again,
        supplierRef: 'LAMA-8',
        billedOn: BILLED_ON,
        dueOn: null,
        amount: 300_000,
        note: null,
      },
      h.ownerId,
    )) as { billId: string };
    await pay(h, { supplierId: again, billId: paidOn, amount: 100_000, source: 'owner' });
    await expectRefused(
      h.purchasing('voidBill', { billId: paidOn, reason: 'Salah jumlah' }, h.ownerId),
      'INVALID_TRANSITION',
    );
  });

  test('the server refuses an edit that would give it parts', async () => {
    const h = await harness(7422);
    const supplierId = await addSupplier(h);
    const { billId } = await opening(h, supplierId);
    const { itemId } = (await h.runInventory(
      'addItem',
      { name: 'LCD Redmi Note 10', code: null, fits: [] },
      h.storeOwnerId,
    )) as { itemId: string };
    const recorded = (await h.ownOps()).find((op) => op.entityId === billId)!;
    await expectRefused(
      h.checkRule({
        ...recorded,
        type: 'purchasing.bill_edited',
        schemaVersion: 2,
        payload: {
          supplierId,
          orderId: null,
          supplierRef: 'LAMA-7',
          billedOn: BILLED_ON,
          dueOn: null,
          charges: 0,
          note: null,
          lines: [{ itemId, name: 'LCD', qty: 1, unitPrice: 1 }],
        },
      }),
      'INVALID_TRANSITION',
      'purchasing.refusal.openingBillFixed',
    );
  });
});

describe('who pays and what is checked', () => {
  test('only an owner pays; store staff who buy cannot, nor read payments', async () => {
    const h = await harness(7406);
    const { supplierId, record } = await supplierWithBills(h);
    const billId = await record(100_000);
    await expectRefused(
      pay(h, { supplierId, billId, amount: 100_000, source: 'cash' }, h.cashierId),
      'PERMISSION_DENIED',
    );
    await expectRefused(
      pay(h, { supplierId, billId, amount: 100_000, source: 'cash' }, h.managerId),
      'PERMISSION_DENIED',
    );
  });

  test('nobody who sees the drawer pays out more than is in it', async () => {
    const h = await harness(7407);
    await h.money('moveCash', { kind: 'float', amount: 50_000, reason: 'Modal' }, h.cashierId);
    const { supplierId, record } = await supplierWithBills(h);
    const billId = await record(100_000);
    await expectRefused(
      pay(h, { supplierId, billId, amount: 60_000, source: 'cash' }),
      'VALIDATION_FAILED',
      'money.refusal.moveAboveDrawer',
    );
    // From the owner's pocket the drawer does not matter.
    await pay(h, { supplierId, billId, amount: 60_000, source: 'owner' });
  });

  test('a bill of another supplier, a void bill, or an account that is not a bank is refused', async () => {
    const h = await harness(7408);
    const { supplierId, record } = await supplierWithBills(h);
    const billId = await record(100_000);
    const other = await addSupplier(h, 'Mitra Sel');
    await expectRefused(
      pay(h, { supplierId: other, billId, amount: 10_000, source: 'owner' }),
      'VALIDATION_FAILED',
      'purchasing.refusal.billOtherSupplier',
    );
    const { accountId } = (await h.money(
      'saveAccount',
      { kind: 'qris', name: 'QRIS Toko' },
      h.storeOwnerId,
    )) as { accountId: string };
    await expectRefused(
      pay(h, { supplierId, billId, amount: 10_000, source: `account:${accountId}` }),
      'VALIDATION_FAILED',
      'money.refusal.accountNotUsable',
    );
    await h.purchasing('voidBill', { billId, reason: 'Salah' }, h.ownerId);
    await expectRefused(
      pay(h, { supplierId, billId, amount: 10_000, source: 'owner' }),
      'INVALID_TRANSITION',
      'purchasing.refusal.billVoid',
    );
  });

  test('a payment is recorded only with its money in Kas, and that money once', async () => {
    const h = await harness(7409);
    await h.money('moveCash', { kind: 'float', amount: 500_000, reason: 'Modal' }, h.cashierId);
    const { supplierId, record } = await supplierWithBills(h);
    const billId = await record(100_000);
    const paymentId = await pay(h, { supplierId, billId, amount: 100_000, source: 'cash' });
    const [payout, paid] = ['money.supplier_paid', 'purchasing.supplier_paid'].map(
      (type) => async () => (await h.ownOps()).find((op) => op.type === type)!,
    );
    const moneyOp = await payout!();
    const paymentOp = await paid!();
    // Again under the same id: refused, so one payment takes cash out once.
    await expectRefused(h.checkRule(moneyOp), 'VALIDATION_FAILED', 'money.refusal.alreadyRecorded');
    const forged = (op: SignedOperation, entityId: string, change: Partial<SignedOperation> = {}) =>
      ({ ...op, entityId, ...change }) as SignedOperation;
    // The money side stands on its own, as an owner's payment out of the drawer.
    const fresh = '01900000-0000-7000-8000-0000000003aa';
    await expect(h.checkRule(forged(moneyOp, fresh))).resolves.toBeUndefined();
    // A payment with no money behind it is refused, as a modified app could push it alone.
    await expectRefused(
      h.checkRule(forged(paymentOp, fresh)),
      'VALIDATION_FAILED',
      'purchasing.refusal.moneyNotRecorded',
    );
    // With its money there, but for another amount, from another account, or by someone else.
    await h.db.deleteFrom('purchasingPayments').where('id', '=', paymentId).execute();
    const differs = (change: Partial<SignedOperation>) =>
      expectRefused(
        h.checkRule(forged(paymentOp, paymentId, change)),
        'VALIDATION_FAILED',
        'purchasing.refusal.moneyNotRecorded',
      );
    await differs({ payload: { ...(paymentOp.payload as object), amount: 400_000 } });
    await differs({ payload: { ...(paymentOp.payload as object), source: 'owner' } });
    await differs({ userId: h.storeOwnerId });
    await expect(h.checkRule(paymentOp)).resolves.toBeUndefined();
  });

  test('the money side alone goes out only through an account the store uses', async () => {
    const h = await harness(7415);
    await h.money('moveCash', { kind: 'float', amount: 500_000, reason: 'Modal' }, h.cashierId);
    const { supplierId, record } = await supplierWithBills(h);
    await pay(h, { supplierId, billId: await record(100_000), amount: 100_000, source: 'cash' });
    const moneyOp = (await h.ownOps()).find((op) => op.type === 'money.supplier_paid')!;
    const elsewhere = {
      ...moneyOp,
      entityId: '01900000-0000-7000-8000-0000000003ad',
      payload: { amount: 100_000, account: 'account:01900000-0000-7000-8000-0000000003ab' },
    } as SignedOperation;
    await expectRefused(
      h.checkRule(elsewhere),
      'VALIDATION_FAILED',
      'money.refusal.accountNotUsable',
    );
  });
});

describe('paying from another drawer', () => {
  /** An accessories drawer only the Manajer role uses, with Rp 200.000 in it. */
  async function accessories(h: RepairHarness): Promise<string> {
    const { drawer: ref } = (await h.money(
      'saveDrawer',
      { name: 'Laci aksesoris', roleIds: ['role-manager'] },
      h.ownerId,
    )) as { drawer: string };
    await h.money(
      'moveCash',
      { kind: 'float', amount: 200_000, reason: 'Modal', drawer: ref },
      h.managerId,
    );
    return ref;
  }

  async function drawerOf(h: RepairHarness, ref: string): Promise<number> {
    return Number(
      (await h.moneyQuery('cashDrawer', { counts: 0, drawer: ref }, h.ownerId)).rows[0].expected,
    );
  }

  test('a pure Gudang has no counter, so no drawer is offered', async () => {
    const h = await harness(7431);
    const kinds = async () =>
      ((await h.purchasingQuery('paymentSources', {}, h.ownerId)).rows as PaymentSourceRow[]).map(
        (row) => row.kind,
      );
    expect(await kinds()).toContain('cash');
    await h.db
      .insertInto('metaKv')
      .values({
        key: 'auth.stores',
        value: JSON.stringify([{ id: h.storeId, name: 'Gudang', kind: 'warehouse_only' }]),
      })
      .execute();
    expect(await kinds()).toEqual(['owner']);
  });

  test('the cash leaves the drawer it was paid from, and the payment names that drawer', async () => {
    const h = await harness(7412);
    const ref = await accessories(h);
    await h.money('moveCash', { kind: 'float', amount: 50_000, reason: 'Modal' }, h.cashierId);
    const { supplierId, record } = await supplierWithBills(h);
    const billId = await record(150_000);

    const sources = (await h.purchasingQuery('paymentSources', {}, h.ownerId))
      .rows as PaymentSourceRow[];
    expect(sources.filter((row) => row.kind === 'cash')).toEqual([
      // What each drawer holds now, so the form warns before a payment it cannot cover.
      { source: 'cash', kind: 'cash', name: null, balance: 50_000 },
      { source: ref, kind: 'cash', name: 'Laci aksesoris', balance: 200_000 },
    ]);
    // Among other drawers the main one reads as Kas names it.
    expect(sources.map((row) => sourceLabel(row, severalDrawers(sources)))).toEqual([
      'Laci utama',
      'Laci aksesoris',
      'Uang pribadi pemilik',
    ]);
    expect(sourceLabel(sources[0]!)).toBe('Laci kas');

    // More than the accessories drawer holds is stopped by its own book, not the main drawer's.
    await expectRefused(
      pay(h, { supplierId, billId, amount: 250_000, source: ref }),
      'VALIDATION_FAILED',
      'money.refusal.moveAboveDrawer',
    );
    const paymentId = await pay(h, { supplierId, billId, amount: 150_000, source: ref });
    expect(await drawerOf(h, ref)).toBe(50_000);
    expect(await drawer(h)).toBe(50_000);
    expect(await linesOf(h, paymentId)).toEqual([
      ['payable', 150_000, 0],
      [ref, 0, 150_000],
    ]);
    const entries = (await h.moneyQuery('moneyEntries', { from: 0, to: h.now() + DAY }, h.ownerId))
      .rows as MoneyEntryRow[];
    const payout = entries.find((entry) => entry.id === paymentId)!;
    expect(drawerMoves([payout], ref, BUILT_IN_CATEGORY_LISTS)).toMatchObject([
      { label: 'money.kas.supplierPaid', delta: -150_000 },
    ]);
    expect(drawerMoves([payout], 'cash', BUILT_IN_CATEGORY_LISTS)).toEqual([]);
    expect((await bill(h, billId)).payments[0]).toMatchObject({
      source: ref,
      sourceKind: 'cash',
      accountName: 'Laci aksesoris',
    });

    // Cancelled, the cash goes back to that drawer.
    await h.purchasing('voidSupplierPayment', { paymentId, reason: 'Salah laci' }, h.ownerId);
    expect(await drawerOf(h, ref)).toBe(200_000);
    await expectBalancedBooks(h);

    // Paid from the main drawer, the payment names it as the picker did: "Laci utama".
    await pay(h, { supplierId, billId, amount: 10_000, source: 'cash' });
    const fromMain = (await bill(h, billId)).payments.find((row) => row.source === 'cash')!;
    expect(paymentLine(fromMain)).toContain('Laci utama');
  });

  test('money from a bank or the owner goes only in the owners’ book, a drawer’s only in Kas', async () => {
    const h = await harness(7416);
    await h.money('moveCash', { kind: 'float', amount: 100_000, reason: 'Modal' }, h.cashierId);
    const { supplierId, record } = await supplierWithBills(h);
    const billId = await record(100_000);
    await pay(h, { supplierId, billId, amount: 10_000, source: 'cash' });
    await pay(h, { supplierId, billId, amount: 20_000, source: 'owner' });
    const ops = await h.ownOps();
    const shared = ops.find((op) => op.type === 'money.supplier_paid')!;
    const owners = ops.find((op) => op.type === 'money.owner_supplier_paid')!;
    const fresh = (op: SignedOperation, change: object) =>
      ({
        ...op,
        id: '01900000-0000-7000-8000-0000000003dd',
        entityId: '01900000-0000-7000-8000-0000000003de',
        ...change,
      }) as SignedOperation;
    // A modified app putting the owner's money in Kas, where store devices would hold it: refused.
    await expectRefused(
      h.checkRule(fresh(shared, { payload: { amount: 20_000, account: 'owner_capital' } })),
      'VALIDATION_FAILED',
      'money.refusal.wrongBook',
    );
    // Nor does a drawer's cash leave Kas's count by going in the owners' book.
    await expectRefused(
      h.checkRule(fresh(owners, { payload: { amount: 10_000, account: 'cash' } })),
      'VALIDATION_FAILED',
      'money.refusal.wrongBook',
    );
    await expect(
      h.checkRule(fresh(owners, { payload: { amount: 20_000, account: 'owner_capital' } })),
    ).resolves.toBeUndefined();
  });

  test('a drawer the payer does not use is refused, on both sides of the payment', async () => {
    const h = await harness(7413);
    const ref = await accessories(h);
    const { supplierId, record } = await supplierWithBills(h);
    const billId = await record(100_000);
    await pay(h, { supplierId, billId, amount: 100_000, source: ref });
    // Judged for a payer who neither holds the Manajer role nor manages the drawers.
    const notTheirs = {
      holdsPermission: (_userId: string, permissionId: string) =>
        Promise.resolve(permissionId !== 'money.manage_accounts'),
    };
    const [paid, payout] = ['purchasing.supplier_paid', 'money.supplier_paid'].map(
      (type) => async () => (await h.ownOps()).find((op) => op.type === type)!,
    );
    const purchasingOp = await paid!();
    await expectRefused(
      h.checkRule(
        { ...purchasingOp, entityId: '01900000-0000-7000-8000-0000000003cc' } as SignedOperation,
        undefined,
        notTheirs,
      ),
      'PERMISSION_DENIED',
      'money.refusal.drawerNotYours',
    );
    const moneyOp = await payout!();
    await h.db.deleteFrom('moneyLines').where('entryId', '=', moneyOp.entityId).execute();
    await h.db.deleteFrom('moneyEntries').where('id', '=', moneyOp.entityId).execute();
    await expectRefused(
      h.checkRule(moneyOp, undefined, notTheirs),
      'PERMISSION_DENIED',
      'money.refusal.drawerNotYours',
    );
    await expect(h.checkRule(moneyOp)).resolves.toBeUndefined();
  });

  test('a payment from a drawer is not cancelled after a later count of that drawer was settled', async () => {
    const h = await harness(7414);
    const ref = await accessories(h);
    const { supplierId, record } = await supplierWithBills(h);
    const billId = await record(100_000);
    const paymentId = await pay(h, { supplierId, billId, amount: 100_000, source: ref });
    const { entryId: countId } = (await h.money(
      'countCash',
      { counted: 95_000, drawer: ref, note: '' },
      h.managerId,
    )) as { entryId: string };
    expect((await bill(h, billId)).payments[0]).toMatchObject({ drawerSettled: false });
    await h.money('adjustCash', { amount: -5_000, countId, reason: 'Kurang' }, h.ownerId);
    await expectRefused(
      h.purchasing('voidSupplierPayment', { paymentId, reason: 'Salah' }, h.ownerId),
      'INVALID_TRANSITION',
      'money.refusal.laterCountSettled',
    );
    // The bill reads the same lock, so Batalkan is no longer offered for a refusal.
    const payment = (await bill(h, billId)).payments[0]!;
    expect(payment).toMatchObject({ drawerSettled: true });
    expect(paymentCancellable(payment)).toBe(false);
  });
});

describe('cancelling a payment', () => {
  test('a drawer payment cancelled puts the cash back and the bill owes again', async () => {
    const h = await harness(7410);
    await h.money('moveCash', { kind: 'float', amount: 500_000, reason: 'Modal' }, h.cashierId);
    const { supplierId, record } = await supplierWithBills(h);
    const billId = await record(100_000);
    const paymentId = await pay(h, { supplierId, billId, amount: 100_000, source: 'cash' });
    expect(await drawer(h)).toBe(400_000);

    // Once the store has closed, its drawer is empty for good: the cash cannot come back to it.
    const paid = (await h.ownOps()).find((op) => op.type === 'money.supplier_paid')!;
    await expectRefused(
      h.checkRule(
        {
          ...paid,
          type: 'money.supplier_payment_voided',
          schemaVersion: 1,
          payload: { reason: 'Salah ketik' },
        },
        undefined,
        { storeClosed: () => Promise.resolve(true) },
      ),
      'VALIDATION_FAILED',
      'money.refusal.drawerStoreClosed',
    );
    await h.purchasing('voidSupplierPayment', { paymentId, reason: 'Salah ketik' }, h.ownerId);
    expect(await drawer(h)).toBe(500_000);
    const after = await bill(h, billId);
    expect(after).toMatchObject({ paid: 0, balance: 100_000 });
    expect(after.payments[0]).toMatchObject({ voidReason: 'Salah ketik' });
    await expectRefused(
      h.purchasing('voidSupplierPayment', { paymentId, reason: 'Lagi' }, h.ownerId),
      'INVALID_TRANSITION',
      'money.refusal.alreadyVoided',
    );
    await expectBalancedBooks(h);
  });

  test('a payment is cancelled only after its money, and not after a later count was settled', async () => {
    const h = await harness(7411);
    await h.money('moveCash', { kind: 'float', amount: 500_000, reason: 'Modal' }, h.cashierId);
    const { supplierId, record } = await supplierWithBills(h);
    const billId = await record(100_000);
    const paymentId = await pay(h, { supplierId, billId, amount: 100_000, source: 'cash' });
    const paymentOp = (await h.ownOps()).find((op) => op.type === 'purchasing.supplier_paid')!;
    // The payment cancelled alone would leave its money out of the drawer: refused.
    await expectRefused(
      h.checkRule({
        ...paymentOp,
        id: '01900000-0000-7000-8000-0000000003bb',
        type: 'purchasing.supplier_payment_voided',
        payload: { reason: 'Diam-diam' },
      } as SignedOperation),
      'VALIDATION_FAILED',
      'purchasing.refusal.moneyNotRecorded',
    );

    const { entryId: countId } = (await h.money(
      'countCash',
      { counted: 390_000, note: '' },
      h.cashierId,
    )) as { entryId: string };
    await h.money('adjustCash', { amount: -10_000, countId, reason: 'Kurang' }, h.storeOwnerId);
    await expectRefused(
      h.purchasing('voidSupplierPayment', { paymentId, reason: 'Salah' }, h.ownerId),
      'INVALID_TRANSITION',
      'money.refusal.laterCountSettled',
    );
    // A payment from the owner's own money is no drawer's: it is cancelled after the count, and
    // its lines reversed.
    const owner = await pay(h, { supplierId, billId, amount: 30_000, source: 'owner' });
    await h.purchasing('voidSupplierPayment', { paymentId: owner, reason: 'Salah' }, h.ownerId);
    expect(await bill(h, billId)).toMatchObject({ paid: 100_000, balance: 0 });
    expect(await linesOf(h, owner, 'moneyOwnerLines')).toHaveLength(4);
    await expectBalancedBooks(h);
  });
});

describe('allocate', () => {
  const bills = [
    { id: 'a', supplierId: 's', total: 100, billedOn: 1, dueOn: 10, billNumber: 'TG-1' },
    { id: 'b', supplierId: 's', total: 100, billedOn: 2, dueOn: 5, billNumber: 'TG-2' },
    { id: 'c', supplierId: 't', total: 100, billedOn: 3, dueOn: null, billNumber: 'TG-3' },
  ];

  test('a payment pays its own bill first, and credit pays the soonest due', () => {
    const { paid, fromCredit, credit } = allocate(bills, [
      { supplierId: 's', billId: 'a', amount: 150 },
      { supplierId: 's', billId: null, amount: 30 },
    ]);
    expect(paid).toEqual(
      new Map([
        ['a', 100],
        ['b', 80],
      ]),
    );
    expect(fromCredit).toEqual(new Map([['b', 80]]));
    expect(credit).toEqual(new Map());
  });

  test('credit never crosses to another supplier, and the same records always read the same', () => {
    const payments = [
      { supplierId: 't', billId: null, amount: 30 },
      { supplierId: 's', billId: 'c', amount: 40 },
    ];
    const once = allocate(bills, payments);
    expect(once.paid).toEqual(
      new Map([
        ['c', 30],
        ['b', 40],
      ]),
    );
    expect(allocate([...bills].reverse(), [...payments].reverse())).toEqual(once);
  });

  test('money the supplier gave back beyond their credit is owed again, on the bill due last', () => {
    const { paid, fromCredit, credit } = allocate(bills, [
      { supplierId: 's', billId: 'a', amount: 80 },
      { supplierId: 's', billId: 'b', amount: 100 },
      { supplierId: 's', billId: null, amount: 30 },
      { supplierId: 's', billId: null, amount: -120 },
    ]);
    expect([...paid]).toEqual([
      ['a', 0],
      ['b', 90],
    ]);
    // Each bill's page can then say why it reads less paid than its payments come to.
    expect([...fromCredit]).toEqual([
      ['a', -80],
      ['b', -10],
    ]);
    expect(credit.size).toBe(0);
  });
});

describe('how a bill reads in the list', () => {
  const DAY = 86_400_000;
  const today = Date.UTC(2026, 7, 10) - 9 * 3_600_000;
  const bill = {
    billNumber: 'TG-W4M-0002',
    status: 'open' as const,
    balance: 1_390_000,
    total: 1_500_000,
  };

  test('a partly paid bill shows what is left; its total and due date; then its number and the nota', () => {
    const lines = billRowLines({ ...bill, dueOn: today - 8 * DAY }, 'Nota SJ-0912', today);
    expect(lines.amount).toBe(1_390_000);
    expect(lines.spoken).toBe('Sisa Rp 1.390.000');
    // Each part is kept whole: no space or hyphen inside one can break the line.
    // The dot holds to the part before it, so no line starts with one.
    expect(lines.details?.split('\u00a0· ')).toEqual([
      'Total\u00a0Rp\u00a01.500.000',
      expect.stringMatching(/^Jatuh tempo \d{1,2}\u00a0\p{L}+$/u),
    ]);
    expect(lines.meta.split('\u00a0· ')).toEqual([
      'TG-\u2060W4M-\u20600002',
      'Nota\u00a0SJ-\u20600912',
    ]);
    expect(billChip({ ...bill, dueOn: today - 8 * DAY }, today).key).toBe(
      'purchasing.bill.statusLate',
    );
  });

  test('an unpaid bill shows its total once, on the row, not again as what is left', () => {
    const lines = billRowLines({ ...bill, total: 1_390_000, dueOn: today }, 'Nota SJ-0912', today);
    expect(lines.amount).toBe(1_390_000);
    expect(lines.details).toMatch(/^Jatuh\u00a0tempo/);
  });

  test('a view leaves out the chip it already says', () => {
    const late = { ...bill, dueOn: today - 8 * DAY };
    const due = { ...bill, dueOn: today + 8 * DAY };
    expect(billChipIn(late, today, 'overdue')).toBeNull();
    expect(billChipIn(due, today, 'unpaid')).toBeNull();
    expect(billChipIn(late, today, 'unpaid')?.key).toBe('purchasing.bill.statusLate');
    expect(billChipIn(due, today, 'all')?.key).toBe('purchasing.bill.statusOpen');
  });

  test('a settled bill shows its total, and leaves the due date to its chip', () => {
    const lines = billRowLines({ ...bill, balance: 0, dueOn: today }, 'Nota SJ-0912', today);
    expect(lines.amount).toBe(1_500_000);
    expect(lines.details).toBeNull();
    expect(lines.meta).toBe('TG-\u2060W4M-\u20600002\u00a0· Nota\u00a0SJ-\u20600912');
    expect(billChip({ ...bill, balance: 0, dueOn: today }, today).key).toBe(
      'purchasing.bill.settled',
    );
  });
});

describe('where a payment starts from', () => {
  const drawer = (source: string, balance: number) => ({
    source,
    kind: 'cash' as const,
    name: null,
    balance,
  });
  const bank = { source: 'bank:bca', kind: 'bank' as const, name: 'BCA', balance: null };
  const owner = { source: 'owner', kind: 'owner' as const, name: null, balance: null };

  test('a drawer holding enough, the main one first', () => {
    expect(startingSource([drawer('cash', 900_000), bank, owner], 540_000)).toBe('cash');
  });

  test('an empty drawer is passed over for one that can pay, so the form never opens blocked', () => {
    expect(startingSource([drawer('cash', 0), drawer('cash:2', 600_000), owner], 540_000)).toBe(
      'cash:2',
    );
    expect(startingSource([drawer('cash', 0), bank, owner], 540_000)).toBe('bank:bca');
    expect(startingSource([drawer('cash', 0), owner], 540_000)).toBe('owner');
  });

  test('with nothing to pay yet, the first source', () => {
    expect(startingSource([drawer('cash', 0), owner], null)).toBe('cash');
    expect(startingSource([], 540_000)).toBeNull();
  });
});

describe('money a supplier gives back ("Terima uang dari supplier")', () => {
  async function credited(h: RepairHarness) {
    const { supplierId, record } = await supplierWithBills(h);
    // Paid ahead: 300.000 of credit with the supplier.
    await pay(h, { supplierId, amount: 300_000, source: 'owner' });
    const credit = async () =>
      (
        (await h.purchasingQuery('supplierCredit', { supplierId }, h.ownerId)).rows[0] as {
          credit: number;
        }
      ).credit;
    return { supplierId, record, credit };
  }

  test('into the drawer lowers the credit and the drawer reads it as money in', async () => {
    const h = await harness(7451);
    const { supplierId, credit } = await credited(h);
    const before = await drawer(h);
    const { refundId } = (await h.purchasing(
      'receiveSupplierRefund',
      { supplierId, amount: 200_000, account: 'cash', reference: null, note: 'Retur tunai' },
      h.ownerId,
    )) as { refundId: string };
    expect(await credit()).toBe(100_000);
    expect(await drawer(h)).toBe(before + 200_000);
    expect(await linesOf(h, refundId)).toEqual([
      ['cash', 200_000, 0],
      ['payable', 0, 200_000],
    ]);
    // Not profit: the credit was counted in Laba rugi when the return was credited.
    expect(
      (await linesOf(h, refundId)).filter(([account]) => PROFIT_ACCOUNTS.has(account)),
    ).toEqual([]);
    const { rows } = await h.moneyQuery(
      'moneyEntries',
      { from: h.now() - DAY, to: h.now() + 1 },
      h.ownerId,
    );
    expect(rows.find((row) => (row as { id: string }).id === refundId)).toMatchObject({
      kind: 'supplier_refunded',
      amount: 200_000,
      account: 'cash',
    });
    await expectBalancedBooks(h);
  });

  test('the supplier’s page lists it, latest first, for whoever reads bills', async () => {
    const h = await harness(7455);
    const { supplierId } = await credited(h);
    const back = async (amount: number, reference: string | null) =>
      h.purchasing(
        'receiveSupplierRefund',
        { supplierId, amount, account: 'cash', reference, note: null },
        h.ownerId,
      );
    await back(50_000, null);
    await back(70_000, 'Nota 12');
    const { rows } = await h.purchasingQuery('supplierRefunds', { supplierId }, h.ownerId);
    expect(rows).toMatchObject([
      { amount: 70_000, sourceKind: 'cash', reference: 'Nota 12' },
      { amount: 50_000, sourceKind: 'cash', reference: null },
    ]);
  });

  test('into a bank account goes only in the owners’ book, never Kas or a store device', async () => {
    const h = await harness(7454);
    const { supplierId, credit } = await credited(h);
    const { accountId } = (await h.money(
      'saveAccount',
      { kind: 'transfer', name: 'BCA Toko' },
      h.storeOwnerId,
    )) as { accountId: string };
    const bank = `account:${accountId}`;
    const before = await drawer(h);
    const { refundId } = (await h.purchasing(
      'receiveSupplierRefund',
      { supplierId, amount: 120_000, account: bank, reference: 'TRF 1', note: null },
      h.ownerId,
    )) as { refundId: string };
    expect(await credit()).toBe(180_000);
    expect(await drawer(h)).toBe(before);
    const ops = await h.ownOps();
    expect(ops.some((op) => op.type === 'money.supplier_refunded')).toBe(false);
    expect(
      ops.find((op) => op.entityId === refundId && op.type.startsWith('money.')),
    ).toMatchObject({ type: 'money.owner_supplier_refunded', entityType: 'money_owner_entry' });
    expect(await linesOf(h, refundId)).toEqual([]);
    expect(await linesOf(h, refundId, 'moneyOwnerLines')).toEqual([
      [bank, 120_000, 0],
      ['payable', 0, 120_000],
    ]);
    const seenBy = async (userId: string) =>
      (
        (await h.moneyQuery('moneyEntries', { from: 0, to: h.now() + DAY }, userId))
          .rows as MoneyEntryRow[]
      ).find((entry) => entry.id === refundId);
    expect(await seenBy(h.cashierId)).toBeUndefined();
    expect(await seenBy(h.ownerId)).toMatchObject({ kind: 'supplier_refunded', account: bank });
    await expectBalancedBooks(h);

    // A modified app putting a bank refund in Kas, or a drawer's in the owners' book: refused.
    const shared = {
      ...ops.find((op) => op.type === 'money.owner_supplier_refunded')!,
      id: '01900000-0000-7000-8000-0000000004b1',
      entityId: '01900000-0000-7000-8000-0000000004b2',
    };
    await expectRefused(
      h.checkRule({ ...shared, type: 'money.supplier_refunded', entityType: 'money_entry' }),
      'VALIDATION_FAILED',
      'money.refusal.wrongBook',
    );
    await expectRefused(
      h.checkRule({ ...shared, payload: { amount: 10_000, account: 'cash' } } as SignedOperation),
      'VALIDATION_FAILED',
      'money.refusal.wrongBook',
    );
  });

  test('never more than the credit, and a bill the credit pays keeps it', async () => {
    const h = await harness(7452);
    const { supplierId, record, credit } = await credited(h);
    const billId = await record(250_000);
    // The bill took 250.000 of the 300.000: 50.000 is left to give back.
    expect(await credit()).toBe(50_000);
    await expectRefused(
      h.purchasing(
        'receiveSupplierRefund',
        { supplierId, amount: 50_001, account: 'cash' },
        h.ownerId,
      ),
      'VALIDATION_FAILED',
      'purchasing.refusal.aboveCredit',
    );
    await h.purchasing(
      'receiveSupplierRefund',
      { supplierId, amount: 50_000, account: 'cash' },
      h.ownerId,
    );
    expect(await credit()).toBe(0);
    expect(await bill(h, billId)).toMatchObject({ paid: 250_000, balance: 0 });
  });

  test('a payment whose credit was given back is not cancelled; one that made none still is', async () => {
    const h = await harness(7456);
    const { supplierId, record, credit } = await credited(h);
    const billId = await record(100_000);
    await pay(h, { supplierId, billId, amount: 100_000, source: 'owner' });
    await h.purchasing(
      'receiveSupplierRefund',
      { supplierId, amount: 250_000, account: 'cash' },
      h.ownerId,
    );
    const payments = await h.db.selectFrom('purchasingPayments').select(['id', 'billId']).execute();
    const cancel = (paymentId: string | null) =>
      h.purchasing('voidSupplierPayment', { paymentId, reason: 'Salah catat' }, h.ownerId);
    const ahead = payments.find((row) => row.billId === null)!;
    await expectRefused(
      cancel(ahead.id),
      'VALIDATION_FAILED',
      'purchasing.refusal.paymentRefunded',
    );
    expect(await credit()).toBe(50_000);

    await cancel(payments.find((row) => row.billId === billId)!.id);
    // The credit still held pays what it can of the bill, which owes the rest again.
    expect(await bill(h, billId)).toMatchObject({ paid: 50_000, balance: 50_000 });
    await expectBalancedBooks(h);
  });

  test('only who pays suppliers takes it, and only with its money in Kas', async () => {
    const h = await harness(7453);
    const { supplierId } = await credited(h);
    await expectRefused(
      h.purchasing(
        'receiveSupplierRefund',
        { supplierId, amount: 10_000, account: 'cash' },
        h.managerId,
      ),
      'PERMISSION_DENIED',
    );
    await h.purchasing(
      'receiveSupplierRefund',
      { supplierId, amount: 10_000, account: 'cash' },
      h.ownerId,
    );
    const refundOp = (await h.ownOps()).find((op) => op.type === 'purchasing.supplier_refunded')!;
    const fresh = '01900000-0000-7000-8000-0000000004aa';
    // A refund with no money behind it is refused, as a modified app could push it alone.
    await expectRefused(
      h.checkRule({ ...refundOp, entityId: fresh } as SignedOperation),
      'VALIDATION_FAILED',
      'purchasing.refusal.moneyNotRecorded',
    );
  });

  test('allocate takes a refund off the supplier’s credit before any bill', () => {
    const bills = [
      { id: 'b1', supplierId: 's', total: 100, billedOn: 1, dueOn: null, billNumber: '1' },
    ];
    const balances = allocate(bills, [
      { supplierId: 's', billId: null, amount: 300 },
      { supplierId: 's', billId: null, amount: -150 },
    ]);
    expect(balances.paid.get('b1')).toBe(100);
    expect(balances.credit.get('s')).toBe(50);
  });
});

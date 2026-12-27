// A repaired phone taken home on bon: the owner sets one limit per customer, goods from Jual and
// servisan count toward it together, and above it the counter asks an owner.
import { afterEach, describe, expect, test } from 'vitest';

import { refusalKeyOf } from '@bolusi/core';

import { storeDayBounds } from '@bolusi/schemas';

import type { TicketDetailRow } from '../src/repair/queries.js';
import type { CustomerListRow, CustomerRow } from '../src/sales/customers.js';
import type { CustomerTermsRow } from '../src/sales/queries.js';
import {
  accessoriesBack,
  intake,
  openRepairHarness,
  type RepairHarness,
} from './support/repair-harness.js';

const PRICE = 750_000;
const DAY = 24 * 60 * 60 * 1000;
const PHONE = '081234567890';

let h: RepairHarness;
afterEach(async () => h.close());

async function konter(bonLimit: number, phone: string | null = PHONE): Promise<string> {
  const { customerId } = (await h.run(
    'registerCustomer',
    { name: 'Konter Maju', phone },
    h.cashierId,
  )) as { customerId: string };
  if (phone !== null) await h.sales('setCustomerBonLimit', { customerId, bonLimit }, h.ownerId);
  return customerId;
}

async function repaired(customerId: string): Promise<string> {
  const { ticketId } = (await h.run(
    'openTicket',
    intake(h, { customer: { customerId } }),
    h.cashierId,
  )) as { ticketId: string };
  await h.run('startWork', { ticketId, beforePhotos: [h.photo(20)] }, h.technicianId);
  await h.run('markRepaired', { ticketId, afterPhotos: [h.photo(21)] }, h.technicianId);
  return ticketId;
}

/** The counter hands it over with `cash` paid; the verdict's reason, or null when it stands. */
async function later(ticketId: string, cash = 0, by = h.cashierId): Promise<string | null> {
  return h
    .run(
      'returnDevice',
      {
        ticketId,
        handoverPhoto: h.photo(7),
        signature: h.photo(8),
        checklist: accessoriesBack(),
        payments: cash > 0 ? [{ account: 'cash', amount: cash }] : [],
        unpaidReason: 'Masuk bon',
      },
      by,
    )
    .then(
      () => null,
      (error: unknown) => refusalKeyOf(error) ?? String(error),
    );
}

const terms = async (customerId: string, now?: number) =>
  (await h.salesQuery('customerTerms', { customerIds: [customerId], now }, h.cashierId))
    .rows[0] as CustomerTermsRow;
const besides = async (customerId: string, ticketId: string) =>
  (await h.salesQuery('handoverBon', { customerId, ticketId, now: Date.now() }, h.cashierId))
    .rows[0] as CustomerTermsRow;

describe('a repaired phone on bon', () => {
  test('the counter lets it go within the limit, and it counts toward one total', async () => {
    h = await openRepairHarness(9701);
    const customerId = await konter(1_000_000);
    const first = await repaired(customerId);
    expect(await later(first)).toBeNull();
    expect(await terms(customerId)).toMatchObject({
      bonLimit: 1_000_000,
      bonOwed: PRICE,
      owed: PRICE,
    });
    const rows = (await h.salesQuery('customers', {}, h.cashierId)).rows as CustomerListRow[];
    expect(rows.find((row) => row.id === customerId)).toMatchObject({
      bonOwed: PRICE,
      owed: PRICE,
    });
    // "Lunasi bon" from the cart settles it like goods.
    const bons = (await h.salesQuery('customerBons', { customerId }, h.cashierId)).rows;
    expect(bons).toContainEqual({
      documentKind: 'repair.ticket',
      documentId: first,
      dueOn: (await terms(customerId)).bonDueAt,
    });

    // The next phone's screen reads what is owed besides itself.
    const second = await repaired(customerId);
    expect(await besides(customerId, second)).toMatchObject({ bonOwed: PRICE });
    expect(await besides(customerId, first)).toMatchObject({ bonOwed: 0 });
  });

  test('one phone above the limit needs an owner, or the rest paid now', async () => {
    h = await openRepairHarness(9702);
    const ticketId = await repaired(await konter(PRICE - 1));
    expect(await later(ticketId)).toBe('repair.refusal.unpaidOwnerOnly');
    expect(await later(ticketId, 1)).toBeNull();
  });

  test('exactly the limit fits', async () => {
    h = await openRepairHarness(9703);
    expect(await later(await repaired(await konter(PRICE)))).toBeNull();
  });

  test('a customer with no limit still needs an owner, and that is not bon', async () => {
    h = await openRepairHarness(9704);
    const customerId = await konter(0);
    const ticketId = await repaired(customerId);
    expect(await later(ticketId)).toBe('repair.refusal.unpaidOwnerOnly');
    expect(await later(ticketId, 0, h.ownerId)).toBeNull();
    expect(await terms(customerId, Date.now() + 400 * DAY)).toMatchObject({
      bonOwed: 0,
      owed: PRICE,
      bonOverdue: 0,
      bonDueAt: null,
    });
    expect((await h.salesQuery('bonOverLimit', {}, h.ownerId)).rows).toEqual([]);
  });

  test('two phones past the limit together are listed for the owner, as goods are', async () => {
    h = await openRepairHarness(9705);
    const customerId = await konter(1_000_000);
    const [one, two] = [await repaired(customerId), await repaired(customerId)];
    // Each within it, as two devices offline would judge them.
    expect(await later(one)).toBeNull();
    expect(await later(two)).toBeNull();
    expect((await h.salesQuery('bonOverLimit', {}, h.ownerId)).rows).toEqual([
      { customerId, name: 'Konter Maju', bonOwed: 2 * PRICE, bonLimit: 1_000_000 },
    ]);
  });

  test('it falls due by the category days, and paying it back clears it', async () => {
    h = await openRepairHarness(9706);
    const customerId = await konter(1_000_000);
    const ticketId = await repaired(customerId);
    await later(ticketId);
    const { bonDueAt, bonDays } = await terms(customerId);
    const open = (await h.moneyQuery('openBalances', {}, h.ownerId)).rows as {
      documentId: string;
      since: number;
    }[];
    // The same day as Kas and the customer's page count from.
    const { since } = open.find((row) => row.documentId === ticketId)!;
    // On time all of that day at the store, whatever hour it went home.
    expect(bonDueAt).toBe(storeDayBounds(since).end + bonDays * DAY - 1);
    expect(await terms(customerId, since + bonDays * DAY)).toMatchObject({ bonOverdue: 0 });
    expect(await terms(customerId, bonDueAt!)).toMatchObject({ bonOverdue: PRICE });
    await h.money(
      'receivePayments',
      {
        document: { kind: 'repair.ticket', id: ticketId, label: 'K7Q' },
        payments: [{ account: 'cash', amount: PRICE }],
      },
      h.cashierId,
    );
    expect(await terms(customerId, bonDueAt!)).toMatchObject({ bonOwed: 0, bonOverdue: 0 });
  });

  test('its nota says when the bon is to be paid, until it is', async () => {
    h = await openRepairHarness(9716);
    const customerId = await konter(1_000_000);
    const ticketId = await repaired(customerId);
    const bill = async (by = h.cashierId) =>
      ((await h.query('getTicket', { ticketId }, by)).rows[0] as TicketDetailRow).bill;
    // Still here: nothing is owed yet.
    expect(await bill()).toEqual({ dueAt: null });
    await later(ticketId);
    expect(await bill()).toEqual({ dueAt: (await terms(customerId)).bonDueAt });
    expect((await bill())?.dueAt).not.toBeNull();
    // Whoever may not read money is told nothing about it.
    expect(await bill(h.technicianId)).toBeNull();
    await h.money(
      'receivePayments',
      {
        document: { kind: 'repair.ticket', id: ticketId, label: 'K7Q' },
        payments: [{ account: 'cash', amount: PRICE }],
      },
      h.cashierId,
    );
    expect(await bill()).toEqual({ dueAt: null });
  });

  test('a phone an owner let go unpaid without a bon limit has no due date', async () => {
    h = await openRepairHarness(9717);
    const customerId = await konter(0);
    const ticketId = await repaired(customerId);
    expect(await later(ticketId, 0, h.ownerId)).toBeNull();
    const { rows } = await h.query('getTicket', { ticketId }, h.cashierId);
    expect((rows[0] as TicketDetailRow).bill).toEqual({ dueAt: null });
  });

  test('the limit is the owner’s to set, not the counter’s', async () => {
    h = await openRepairHarness(9707);
    const customerId = await konter(0);
    await expect(
      h.sales('setCustomerBonLimit', { customerId, bonLimit: 5_000_000 }, h.cashierId),
    ).rejects.toMatchObject({ code: 'PERMISSION_DENIED' });
  });

  test('a record joined into a konter goes by the limit of the one kept', async () => {
    h = await openRepairHarness(9708);
    const kept = await konter(1_000_000);
    const { customerId: other } = (await h.run(
      'registerCustomer',
      { name: 'Konter Maju Dua', phone: '081299998888' },
      h.cashierId,
    )) as { customerId: string };
    const ticketId = await repaired(other);
    expect(await later(ticketId)).toBe('repair.refusal.unpaidOwnerOnly');
    await h.run('joinCustomers', { customerId: other, into: kept }, h.ownerId);
    expect(await besides(other, ticketId)).toMatchObject({ customerId: kept, bonLimit: 1_000_000 });
    expect(await later(ticketId)).toBeNull();
    const page = (await h.salesQuery('customer', { customerId: kept }, h.cashierId))
      .rows[0] as CustomerRow;
    expect(page.bonOwed).toBe(PRICE);
  });

  test('the approver reads the bon limit and what is owed already', async () => {
    h = await openRepairHarness(9709);
    const customerId = await konter(1_000_000);
    await later(await repaired(customerId));
    const ticketId = await repaired(customerId);
    const { requestId } = (await h.approvals(
      'requestApproval',
      { kind: 'repair.payLater', input: { ticketId }, reason: 'Bayar Jumat' },
      h.cashierId,
    )) as { requestId: string };
    const request = (await h.approvalsQuery('approvalRequest', { requestId }, h.storeOwnerId))
      .rows[0];
    expect(request).toMatchObject({
      amount: PRICE,
      subject: { bon: { limit: 1_000_000, owed: PRICE } },
    });
  });

  test('a limit taken away leaves bon already owed on bon, with its due date', async () => {
    h = await openRepairHarness(9710);
    const customerId = await konter(1_000_000);
    const ticketId = await repaired(customerId);
    await later(ticketId);
    const before = await terms(customerId);
    await h.sales('setCustomerBonLimit', { customerId, bonLimit: 0 }, h.ownerId);

    const { bonDueAt } = await terms(customerId);
    expect(bonDueAt).toBe(before.bonDueAt);
    const read = async (id: string) =>
      (await h.query('getTicket', { ticketId: id }, h.cashierId)).rows[0] as TicketDetailRow;
    expect((await read(ticketId)).bill).toEqual({ dueAt: before.bonDueAt });
    expect(await terms(customerId, bonDueAt!)).toMatchObject({
      bonLimit: 0,
      bonOwed: PRICE,
      bonOverdue: PRICE,
    });
    const listed = (await h.salesQuery('bonOverdue', { now: bonDueAt! }, h.ownerId)).rows;
    expect(listed).toMatchObject([{ customerId, bonOverdue: PRICE }]);
    const bons = (await h.salesQuery('customerBons', { customerId }, h.cashierId)).rows;
    expect(bons).toContainEqual({
      documentKind: 'repair.ticket',
      documentId: ticketId,
      // The day its own page says.
      dueOn: before.bonDueAt,
    });
    // What they take home next, with an owner's word, is not bon.
    const next = await repaired(customerId);
    expect(await later(next, 0, h.ownerId)).toBeNull();
    expect(await terms(customerId)).toMatchObject({ bonOwed: PRICE, owed: 2 * PRICE });
    // Nor does a limit given later make it one.
    await h.sales('setCustomerBonLimit', { customerId, bonLimit: 1_000_000 }, h.ownerId);
    expect((await read(next)).bill).toEqual({ dueAt: null });
  });

  test('a category without bon leaves the bon owed under the one before', async () => {
    h = await openRepairHarness(9711);
    const { categoryIds } = (await h.sales(
      'setPriceCategories',
      {
        basis: null,
        umum: { name: 'Umum', bonLimit: 0, bonDays: 30 },
        others: [{ name: 'Konter', bonLimit: 1_000_000, bonDays: 7 }],
      },
      h.ownerId,
    )) as { categoryIds: string[] };
    const { customerId } = (await h.run(
      'registerCustomer',
      { name: 'Konter Maju', phone: PHONE },
      h.cashierId,
    )) as { customerId: string };
    await h.sales('setCustomerCategory', { customerId, categoryId: categoryIds[0] }, h.ownerId);
    const ticketId = await repaired(customerId);
    expect(await later(ticketId)).toBeNull();
    const before = await terms(customerId);
    await h.sales('setCustomerCategory', { customerId, categoryId: null }, h.ownerId);
    // It keeps the due date of the category it was taken at.
    expect(before.bonDays).toBe(7);
    expect(await terms(customerId)).toMatchObject({ bonDays: 30, bonDueAt: before.bonDueAt });
    expect((await h.salesQuery('customerBons', { customerId }, h.ownerId)).rows).toContainEqual({
      documentKind: 'repair.ticket',
      documentId: ticketId,
      dueOn: before.bonDueAt,
    });
    const { rows } = await h.query('getTicket', { ticketId }, h.cashierId);
    expect((rows[0] as TicketDetailRow).bill).toEqual({ dueAt: before.bonDueAt });
  });

  test('an owner’s one-off word stays one when a limit is given later', async () => {
    h = await openRepairHarness(9712);
    const customerId = await konter(0);
    expect(await later(await repaired(customerId), 0, h.ownerId)).toBeNull();
    await h.sales('setCustomerBonLimit', { customerId, bonLimit: 1_000_000 }, h.ownerId);
    expect(await terms(customerId, Date.now() + 400 * DAY)).toMatchObject({
      bonLimit: 1_000_000,
      bonOwed: 0,
      owed: PRICE,
      bonOverdue: 0,
      bonDueAt: null,
    });
  });

  test('a handover taken back is no debt; the next one counts from its own day', async () => {
    h = await openRepairHarness(9713);
    const customerId = await konter(1_000_000);
    const ticketId = await repaired(customerId);
    await later(ticketId, 100_000);
    const owedIn = async () =>
      (
        (await h.moneyQuery('openBalances', {}, h.ownerId)).rows as {
          documentId: string;
          balance: number;
          since: number;
        }[]
      ).find((row) => row.documentId === ticketId);
    const first = (await owedIn())!;
    expect(first.balance).toBe(PRICE - 100_000);

    await h.run('undoHandover', { ticketId, reason: 'Salah servisan' }, h.ownerId);
    expect(await owedIn()).toBeUndefined();
    expect(await terms(customerId, Date.now() + 400 * DAY)).toMatchObject({
      bonOwed: 0,
      owed: 0,
      bonOverdue: 0,
      bonDueAt: null,
    });
    // What was paid stays on the servisan.
    const money = async () =>
      (await h.moneyQuery('documentMoney', { kind: 'repair.ticket', id: ticketId }, h.ownerId))
        .rows[0];
    expect(await money()).toMatchObject({ paid: 100_000, balance: PRICE - 100_000 });

    h.advance(40 * DAY);
    expect(await later(ticketId)).toBeNull();
    const again = (await owedIn())!;
    expect(again.balance).toBe(PRICE - 100_000);
    expect(again.since).toBeGreaterThanOrEqual(first.since + 40 * DAY);
    const { bonDueAt, bonDays } = await terms(customerId);
    expect(bonDueAt).toBe(storeDayBounds(again.since).end + bonDays * DAY - 1);
    // The servisan and its nota say the same day as Kas and Pelanggan.
    const { rows } = await h.query('getTicket', { ticketId }, h.cashierId);
    expect(rows[0]).toMatchObject({ handedOverAt: again.since, bill: { dueAt: bonDueAt } });
    expect(await money()).toMatchObject({ paid: 100_000 });
  });
});

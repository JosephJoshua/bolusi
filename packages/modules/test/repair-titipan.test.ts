// A servisan paid from its own customer's deposit ("Titipan"): the DP, the rest at pickup and a
// debt left open, never another person's money or more than is left, and what is owed back returns
// to the deposit. The books stay balanced throughout.
import { sql } from 'kysely';
import { afterEach, beforeAll, describe, expect, test } from 'vitest';

import { DomainError, refusalKeyOf } from '@bolusi/core';
import { formatMoney, initI18n } from '@bolusi/i18n';

import enCatalog from '../src/repair/i18n/en.json' with { type: 'json' };
import idCatalog from '../src/repair/i18n/id.json' with { type: 'json' };
import { depositDocument } from '../src/money/constants.js';
import { customerMessage } from '../src/repair/customer-message.js';
import { paidLabelKey } from '../src/repair/flows.js';
import { registerRepairCatalog } from '../src/repair/i18n.js';
import { handoverSlip } from '../src/repair/print.js';
import type { TicketDetailRow } from '../src/repair/queries.js';
import {
  accessoriesBack,
  intake,
  openRepairHarness,
  type RepairHarness,
} from './support/repair-harness.js';

beforeAll(() => {
  initI18n({ locale: 'id' });
  registerRepairCatalog({ id: idCatalog, en: enCatalog });
});

let h: RepairHarness;
afterEach(async () => {
  const net = await sql<{ net: number }>`
    SELECT SUM(debit) - SUM(credit) AS net FROM money_lines
  `.execute(h.db);
  await h.close();
  expect(Number(net.rows[0]!.net)).toBe(0);
});

const TOTAL = 750_000;
const TITIPAN = 'customer_deposits';

async function expectRefused(p: Promise<unknown>, refusal: string): Promise<void> {
  const err = await p.then(
    () => new Error(`expected ${refusal}, but the call resolved`),
    (e: unknown) => e,
  );
  expect(err).toBeInstanceOf(DomainError);
  expect(refusalKeyOf(err)).toBe(refusal);
}

interface Opened {
  readonly ticketId: string;
  readonly customerId: string;
}

const open = async (overrides: Record<string, unknown> = {}): Promise<Opened> =>
  (await h.run('openTicket', intake(h, overrides), h.cashierId)) as Opened;

const leave = (customerId: string, amount: number) =>
  h.money(
    'receivePayments',
    { document: depositDocument(customerId), payments: [{ account: 'cash', amount }] },
    h.cashierId,
  );

const left = async (customerId: string): Promise<number> =>
  (
    (await h.moneyQuery('customerDeposit', { customerId }, h.cashierId)).rows[0] as
      { left: number } | undefined
  )?.left ?? 0;

const paid = async (ticketId: string): Promise<number> =>
  (
    (await h.moneyQuery('documentMoney', { kind: 'repair.ticket', id: ticketId }, h.storeOwnerId))
      .rows[0] as { paid: number }
  ).paid;

async function repair(ticketId: string): Promise<void> {
  await h.run('startWork', { ticketId, beforePhotos: [h.photo(20)] }, h.technicianId);
  await h.run('markRepaired', { ticketId, afterPhotos: [h.photo(21)] }, h.technicianId);
}

const handBack = (ticketId: string, extra: Record<string, unknown>, by = h.cashierId) =>
  h.run(
    'returnDevice',
    {
      ticketId,
      handoverPhoto: h.photo(7),
      signature: h.photo(8),
      checklist: accessoriesBack(),
      ...extra,
    },
    by,
  );

/** The same customer again, by the phone they gave: a second servisan is the same person's. */
const returning = async (deposit: number) => {
  const first = await open();
  await leave(first.customerId, deposit);
  return first.customerId;
};

describe('Titipan pays a servisan', () => {
  test('the DP at intake and one taken later come out of the customer’s deposit', async () => {
    h = await openRepairHarness(7301);
    const customerId = await returning(500_000);
    const second = await open({
      customer: { customerId },
      downPayment: 200_000,
      downPaymentAccount: TITIPAN,
    });
    expect(second.customerId).toBe(customerId);
    expect(await left(customerId)).toBe(300_000);

    await h.run(
      'recordDownPayment',
      { ticketId: second.ticketId, amount: 100_000, account: TITIPAN },
      h.cashierId,
    );
    expect(await left(customerId)).toBe(200_000);
    expect(await paid(second.ticketId)).toBe(300_000);
  });

  test('a first-time customer has nothing to pay from, and nobody pays more than is left', async () => {
    h = await openRepairHarness(7302);
    await expectRefused(
      open({ downPayment: 50_000, downPaymentAccount: TITIPAN }),
      'money.refusal.aboveDeposit',
    );
    const customerId = await returning(100_000);
    await expectRefused(
      open({ customer: { customerId }, downPayment: 100_001, downPaymentAccount: TITIPAN }),
      'money.refusal.aboveDeposit',
    );
    expect(await left(customerId)).toBe(100_000);
  });

  test('pickup is split between the deposit and cash; another person’s deposit is refused', async () => {
    h = await openRepairHarness(7303);
    const { ticketId, customerId } = await open();
    await leave(customerId, 500_000);
    const other = await open({ customer: { name: 'Yosep Rumbiak', phone: '081299990000' } });
    expect(other.customerId).not.toBe(customerId);
    await leave(other.customerId, 900_000);
    await repair(ticketId);

    await expectRefused(
      handBack(ticketId, {
        payments: [{ account: TITIPAN, amount: TOTAL, depositOf: other.customerId }],
      }),
      'money.refusal.notDepositCustomer',
    );
    await handBack(ticketId, {
      payments: [
        { account: TITIPAN, amount: 500_000, depositOf: customerId },
        { account: 'cash', amount: 250_000, tendered: 300_000 },
      ],
    });
    expect(await paid(ticketId)).toBe(TOTAL);
    expect(await left(customerId)).toBe(0);
    expect(await left(other.customerId)).toBe(900_000);
  });

  test('a phone taken home unpaid is paid off from the deposit afterwards', async () => {
    h = await openRepairHarness(7304);
    const { ticketId, customerId } = await open();
    await repair(ticketId);
    await handBack(ticketId, { unpaidReason: 'Bayar Jumat' }, h.ownerId);
    await leave(customerId, TOTAL);
    const document = { kind: 'repair.ticket', id: ticketId, label: 'x' };
    // The counter finds whose deposit it is from the bill itself.
    expect(
      (
        await h.moneyQuery(
          'customerDeposit',
          { documents: [{ kind: document.kind, id: ticketId }] },
          h.cashierId,
        )
      ).rows,
    ).toEqual([{ customerId, left: TOTAL, payers: [customerId] }]);
    await h.money(
      'receivePayments',
      { document, payments: [{ account: TITIPAN, amount: TOTAL, depositOf: customerId }] },
      h.cashierId,
    );
    expect(await paid(ticketId)).toBe(TOTAL);
    expect(await left(customerId)).toBe(0);
  });

  test('one payment over two bills is recorded whole or not at all', async () => {
    h = await openRepairHarness(7315);
    const first = await open();
    const { customerId } = first;
    const second = await open({ customer: { customerId } });
    const bills = [first.ticketId, second.ticketId];
    for (const ticketId of bills) {
      await repair(ticketId);
      await handBack(ticketId, { unpaidReason: 'Bayar Jumat' }, h.ownerId);
    }
    await leave(customerId, TOTAL);
    const pay = (amounts: readonly number[]) =>
      h.money(
        'receiveDebts',
        {
          receipts: bills.map((id, index) => ({
            document: { kind: 'repair.ticket', id, label: 'x' },
            payments: [{ account: TITIPAN, amount: amounts[index], depositOf: customerId }],
          })),
        },
        h.cashierId,
      );
    // The second bill's part is past what is left once the first is paid: neither is taken.
    await expectRefused(pay([TOTAL, 1_000]), 'money.refusal.aboveDeposit');
    expect([await paid(bills[0]!), await left(customerId)]).toEqual([0, TOTAL]);
    await pay([TOTAL - 1_000, 1_000]);
    expect([await paid(bills[0]!), await paid(bills[1]!)]).toEqual([TOTAL - 1_000, 1_000]);
    expect(await left(customerId)).toBe(0);
  });

  test('bills of two customers together offer nobody’s deposit', async () => {
    h = await openRepairHarness(7305);
    const one = await open();
    await leave(one.customerId, 100_000);
    const two = await open({ customer: { name: 'Yosep Rumbiak', phone: '081299990000' } });
    const documents = [one, two].map(({ ticketId }) => ({ kind: 'repair.ticket', id: ticketId }));
    expect((await h.moneyQuery('customerDeposit', { documents }, h.cashierId)).rows).toEqual([]);
  });
});

describe('Titipan money goes back to the deposit', () => {
  test('a DP typed wrong is corrected up or down, and the deposit follows', async () => {
    h = await openRepairHarness(7306);
    const customerId = await returning(300_000);
    const { ticketId } = await open({
      customer: { customerId },
      downPayment: 300_000,
      downPaymentAccount: TITIPAN,
    });
    const correct = (amount: number) =>
      h.run('correctDownPayment', { ticketId, amount, reason: 'Salah ketik' }, h.storeOwnerId);
    await correct(50_000);
    expect([await paid(ticketId), await left(customerId)]).toEqual([50_000, 250_000]);
    await correct(120_000);
    expect([await paid(ticketId), await left(customerId)]).toEqual([120_000, 180_000]);
    await correct(0);
    expect([await paid(ticketId), await left(customerId)]).toEqual([0, 300_000]);
  });

  test('a cancelled servisan gives its DP back to the deposit, not out of the drawer', async () => {
    h = await openRepairHarness(7307);
    const customerId = await returning(200_000);
    const { ticketId } = await open({
      customer: { customerId },
      downPayment: 200_000,
      downPaymentAccount: TITIPAN,
    });
    await h.run('cancelTicket', { ticketId, reason: 'Batal', fee: 50_000 }, h.storeOwnerId);
    await handBack(ticketId, {});
    expect(await left(customerId)).toBe(150_000);
  });
});

describe('what the customer and the owner can check', () => {
  const ticketOf = async (ticketId: string, by = h.cashierId) =>
    (await h.query('getTicket', { ticketId }, by)).rows[0] as TicketDetailRow;

  /** The slip's money rows, "label amount" each. */
  const slipTotals = (ticket: TicketDetailRow): string[] =>
    JSON.stringify(
      handoverSlip(ticket, {
        header: { name: 'Bolusi', address: '', phone: '', logo: null },
        terms: null,
        signature: null,
        reprint: false,
      } as unknown as Parameters<typeof handoverSlip>[1]),
    )
      .split('"totals":')[1]!
      .match(/"label":"[^"]*","amount":"[^"]*"/g)!
      .map((row) => row.replace(/"label":"([^"]*)","amount":"([^"]*)"/, '$1 $2'));

  test('the slip and the message say what Titipan paid and what is left of it', async () => {
    h = await openRepairHarness(7308);
    const { ticketId, customerId } = await open({ downPayment: 100_000 });
    await leave(customerId, 500_000);
    expect((await ticketOf(ticketId)).deposit).toBeNull();
    expect(paidLabelKey(await ticketOf(ticketId))).toBe('repair.price.downPayment');
    await h.run('recordDownPayment', { ticketId, amount: 200_000, account: TITIPAN }, h.cashierId);
    await repair(ticketId);
    const ticket = await ticketOf(ticketId);
    expect(ticket.deposit).toEqual({ paid: 200_000, left: 300_000 });
    expect(slipTotals(ticket)).toEqual([
      `Total ${formatMoney(TOTAL)}`,
      `Sudah dibayar ${formatMoney(-100_000)}`,
      `Dari titipan ${formatMoney(-200_000)}`,
      `Sisa bayar ${formatMoney(450_000)}`,
      `Sisa titipan ${formatMoney(300_000)}`,
    ]);
    expect(customerMessage('ready', ticket, null)).toContain(
      `Dibayar dari titipan: ${formatMoney(200_000)}. Sisa titipan: ${formatMoney(300_000)}.`,
    );
  });

  test('the owner reads every use: which servisan, how much and who recorded it', async () => {
    h = await openRepairHarness(7309);
    await h.db
      .insertInto('usersDirectory')
      .values({ id: h.cashierId, name: 'Dewi', status: 'active', photoMediaId: null })
      .execute();
    const customerId = await returning(300_000);
    const { ticketId } = await open({
      customer: { customerId },
      downPayment: 200_000,
      downPaymentAccount: TITIPAN,
    });
    const uses = async () =>
      (await h.moneyQuery('depositUses', { from: 0, to: Number.MAX_SAFE_INTEGER }, h.storeOwnerId))
        .rows as { documentId: string; amount: number; createdByName: string | null }[];
    expect(paidLabelKey(await ticketOf(ticketId))).toBe('repair.price.downPaymentDeposit');
    expect(await uses()).toMatchObject([
      { documentId: ticketId, amount: 200_000, createdByName: 'Dewi' },
    ]);
    // One taken back is no longer a use.
    await h.run(
      'correctDownPayment',
      { ticketId, amount: 0, reason: 'Salah pelanggan' },
      h.storeOwnerId,
    );
    expect(await uses()).toEqual([]);
  });
});

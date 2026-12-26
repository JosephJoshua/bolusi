// "Gabungkan pelanggan": a customer recorded twice is read as one, nothing of theirs is rewritten,
// and the join can be taken back while their Titipan can still be told apart.
import { sql } from 'kysely';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';

import { DomainError, refusalKeyOf } from '@bolusi/core';

import { DEPOSIT_DOCUMENT_KIND, depositDocument } from '../src/money/constants.js';
import { allocatePayments, moneyInByMethod } from '../src/money/kas.js';
import type { CustomerDepositRow, DocumentMoney } from '../src/money/queries.js';
import type { CustomerRow as FoundCustomer, TicketDetailRow } from '../src/repair/queries.js';
import { dayClock } from '../src/repair/reminders.js';
import type { CustomerListRow, CustomerRow } from '../src/sales/customers.js';
import { intake, openRepairHarness, type RepairHarness } from './support/repair-harness.js';

const PRICE = 120_000;
const DAY = 86_400_000;

let h: RepairHarness;
let itemId: string;
/** The record kept, and the same person written down again. */
let kept: string;
let twice: string;

const register = async (name: string, phone: string | null): Promise<string> =>
  ((await h.run('registerCustomer', { name, phone }, h.cashierId)) as { customerId: string })
    .customerId;

beforeEach(async () => {
  h = await openRepairHarness(61);
  ({ itemId } = (await h.runInventory(
    'addItem',
    { name: 'Charger Samsung 25W', code: null, fits: [] },
    h.storeOwnerId,
  )) as { itemId: string });
  await h.sales(
    'setPrices',
    { itemId, prices: [{ categoryId: h.tenantId, price: PRICE }] },
    h.ownerId,
  );
  kept = await register('Yohanis Kogoya', '081234567890');
  twice = await register('Pak Yohanis', '085298765432');
});

afterEach(async () => {
  const net = await sql<{ net: number }>`
    SELECT COALESCE(SUM(debit) - SUM(credit), 0) AS net FROM money_lines
  `.execute(h.db);
  await h.close();
  expect(Number(net.rows[0]!.net)).toBe(0);
});

async function expectRefused(p: Promise<unknown>, refusal: string): Promise<void> {
  const err = await p.then(
    () => new Error(`expected ${refusal}, but the call resolved`),
    (e: unknown) => e,
  );
  expect(err).toBeInstanceOf(DomainError);
  expect(refusalKeyOf(err)).toBe(refusal);
}

const join = (customerId = twice, into = kept, by = h.managerId) =>
  h.run('joinCustomers', { customerId, into }, by);
const separate = (customerId = twice) => h.run('separateCustomer', { customerId }, h.managerId);

const leave = (customerId: string, amount: number) =>
  h.money(
    'receivePayments',
    { document: depositDocument(customerId), payments: [{ account: 'cash', amount }] },
    h.cashierId,
  );

const sell = (customerId: string, payment: Record<string, unknown>) =>
  h.sales(
    'recordSale',
    { customerId, lines: [{ itemId, qty: 1 }], payments: [payment] },
    h.cashierId,
  );
const fromTitipan = (depositOf: string) => ({
  account: 'customer_deposits',
  amount: PRICE,
  depositOf,
});

/** The Reseller category, Rp 20.000 under Umum. */
const resellers = async (): Promise<string> => {
  const { categoryIds } = (await h.sales(
    'setPriceCategories',
    {
      basis: null,
      umum: { name: 'Umum', bonLimit: 0 },
      others: [{ name: 'Reseller', bonLimit: 0 }],
    },
    h.ownerId,
  )) as { categoryIds: string[] };
  const reseller = categoryIds.find((id) => id !== h.tenantId)!;
  await h.sales(
    'setPrices',
    {
      itemId,
      prices: [
        { categoryId: h.tenantId, price: PRICE },
        { categoryId: reseller, price: PRICE - 20_000 },
      ],
    },
    h.ownerId,
  );
  return reseller;
};

const list = async (): Promise<readonly CustomerListRow[]> =>
  (await h.salesQuery('customers', {}, h.managerId)).rows as CustomerListRow[];
const page = async (customerId: string): Promise<CustomerRow> =>
  (await h.salesQuery('customer', { customerId }, h.managerId)).rows[0] as CustomerRow;

describe('a servisan taken in under the record not kept', () => {
  const read = async (ticketId: string): Promise<TicketDetailRow> =>
    (await h.query('getTicket', { ticketId }, h.cashierId)).rows[0] as unknown as TicketDetailRow;
  const taken = async (customerId: string): Promise<string> =>
    (
      (await h.run('openTicket', { ...intake(h), customer: { customerId } }, h.cashierId)) as {
        ticketId: string;
      }
    ).ticketId;
  const repairedOf = async (ticketId: string): Promise<void> => {
    await h.run('startWork', { ticketId, beforePhotos: [h.photo(1)] }, h.technicianId);
    await h.run('markRepaired', { ticketId, afterPhotos: [h.photo(2)] }, h.technicianId);
  };
  const found = async (text: string): Promise<readonly unknown[]> =>
    (await h.query('searchTickets', { text }, h.cashierId)).rows.map((row) => row['id']);
  const toTell = async (): Promise<readonly TicketDetailRow[]> => {
    h.advance(4 * DAY);
    return (
      await h.query(
        'listTickets',
        {
          filter: {
            pickupDue: { days: [3], readyFrom: 0, readyBefore: h.now(), ...dayClock(h.now()) },
          },
        },
        h.cashierId,
      )
    ).rows as unknown as TicketDetailRow[];
  };

  test('names the customer and their number as the record kept, and is found by either', async () => {
    const ticketId = await taken(twice);
    expect(await found('Kogoya')).toEqual([]);
    await join();
    const contact = { customerName: 'Yohanis Kogoya', customerPhone: '081234567890' };
    expect(await read(ticketId)).toMatchObject({
      ...contact,
      customerId: twice,
      keptCustomerId: kept,
    });
    expect(await found('Kogoya')).toEqual([ticketId]);
    expect(await found('085298765432')).toEqual([ticketId]);
    await repairedOf(ticketId);
    expect(await toTell()).toMatchObject([{ id: ticketId, ...contact }]);

    await separate();
    expect(await read(ticketId)).toMatchObject({
      customerName: 'Pak Yohanis',
      customerPhone: '085298765432',
    });
    expect(await found('Kogoya')).toEqual([]);
  });

  test('reaches them on the other record’s number when the one kept has none', async () => {
    const numberless = await register('Yohanis K', null);
    const ticketId = await taken(numberless);
    await repairedOf(ticketId);
    expect(await toTell()).toEqual([]);
    await join(twice, numberless);
    expect(await toTell()).toMatchObject([
      { id: ticketId, customerName: 'Yohanis K', customerPhone: '085298765432' },
    ]);
  });

  test('a corrected name moves it to a new customer and renames neither record', async () => {
    const ticketId = await taken(twice);
    await join();
    const customer = { name: 'Markus Wenda', phone: '081300001111' };
    await h.run('correctTicketDetails', { ticketId, customer, reason: 'Salah orang' }, h.cashierId);
    const now = await read(ticketId);
    expect(now).toMatchObject({ customerName: 'Markus Wenda', customerPhone: '081300001111' });
    expect([kept, twice]).not.toContain(now.customerId);
    expect((await page(kept)).name).toBe('Yohanis Kogoya');
    await separate();
    expect((await page(twice)).name).toBe('Pak Yohanis');
  });
});

describe('a customer recorded twice', () => {
  test('reads as one: servisan, purchases and Titipan together, and stands apart again', async () => {
    await h.run('openTicket', { ...intake(h), customer: { customerId: twice } }, h.cashierId);
    await sell(kept, { account: 'cash', amount: PRICE });
    await sell(twice, { account: 'cash', amount: PRICE });
    await leave(kept, 100_000);
    await leave(twice, 50_000);
    await join();

    const rows = await list();
    expect(rows.map((row) => row.id)).toEqual([kept]);
    expect(rows[0]).toMatchObject({ repairs: 1, purchases: 2, deposit: 150_000 });
    // Either record opens the one page, which names the other.
    for (const id of [kept, twice]) {
      expect(await page(id)).toMatchObject({
        id: kept,
        name: 'Yohanis Kogoya',
        deposit: 150_000,
        joined: [{ id: twice, name: 'Pak Yohanis', phone: '085298765432' }],
      });
      expect(
        (await h.salesQuery('customerSales', { customerId: id }, h.managerId)).rows,
      ).toHaveLength(2);
      expect(
        (await h.query('listTickets', { filter: { customerId: id }, limit: 10 }, h.managerId)).rows,
      ).toHaveLength(1);
    }
    expect((await h.moneyQuery('depositsHeld', {}, h.managerId)).rows).toEqual([
      { total: 150_000, customers: 1 },
    ]);

    await separate();
    expect((await list()).map((row) => [row.id, row.purchases, row.deposit]).sort()).toEqual(
      [
        [kept, 1, 100_000],
        [twice, 1, 50_000],
      ].sort(),
    );
  });

  test('is found by the other name or number, and not recorded a third time', async () => {
    await join();
    const found = (
      await h.query('searchCustomers', { text: '085298765432', limit: 5 }, h.cashierId)
    ).rows as FoundCustomer[];
    expect(found.map((row) => row.id)).toEqual([kept]);
    const sold = (
      await h.salesQuery('saleCustomers', { text: 'Pak Yohanis', limit: 5 }, h.cashierId)
    ).rows as { id: string }[];
    expect(sold.map((row) => row.id)).toEqual([kept]);
    const again = (await h.sales(
      'addSaleCustomer',
      { name: 'Pak Yohanis', phone: '085298765432' },
      h.cashierId,
    )) as { customerId: string };
    expect(again.customerId).toBe(kept);
  });

  test('pays from one Titipan, which then keeps the records together', async () => {
    await leave(twice, PRICE + 30_000);
    await expectRefused(sell(kept, fromTitipan(kept)), 'money.refusal.aboveDeposit');
    await join();
    await sell(kept, fromTitipan(kept));
    expect((await page(kept)).deposit).toBe(30_000);
    // Nothing is owed: the money was theirs, whichever record held it.
    const open = (await h.moneyQuery('openBalances', {}, h.managerId)).rows as {
      documentKind: string;
    }[];
    expect(open.filter((row) => row.documentKind === DEPOSIT_DOCUMENT_KIND)).toEqual([]);
    await expectRefused(sell(kept, fromTitipan(kept)), 'money.refusal.aboveDeposit');
    await expectRefused(separate(), 'repair.refusal.depositSpentTogether');
    // Put back in, each record covers its own again.
    await leave(kept, PRICE);
    await separate();
    expect((await page(twice)).deposit).toBe(PRICE + 30_000);
  });

  test('gets Titipan back when only the joined record has a number', async () => {
    const nameless = await register('Yohanis K.', null);
    await leave(twice, 80_000);
    await join(twice, nameless);
    // The way it came in is offered, as the step to give it back reads it.
    const { rows } = await h.moneyQuery(
      'documentMoney',
      { kind: DEPOSIT_DOCUMENT_KIND, id: nameless },
      h.ownerId,
    );
    const money = rows[0] as DocumentMoney;
    expect(money).toMatchObject({ balance: -80_000, paid: 80_000 });
    expect(moneyInByMethod(money.entries)).toMatchObject([{ account: 'cash', amount: 80_000 }]);
    await h.money(
      'refund',
      {
        document: depositDocument(nameless),
        account: 'cash',
        amount: 80_000,
        reason: 'Diminta kembali',
      },
      h.ownerId,
    );
    expect((await page(nameless)).deposit).toBe(0);
  });

  test('pays bills under both records together from the one Titipan', async () => {
    const documents = [];
    for (const customerId of [kept, twice]) {
      const { ticketId } = (await h.run(
        'openTicket',
        { ...intake(h), customer: { customerId } },
        h.cashierId,
      )) as { ticketId: string };
      documents.push({ kind: 'repair.ticket', id: ticketId, label: 'x' });
    }
    await leave(kept, 100_000);
    const asked = { documents: documents.map(({ kind, id }) => ({ kind, id })) };
    const offered = async () =>
      (await h.moneyQuery('customerDeposit', asked, h.cashierId)).rows as CustomerDepositRow[];
    expect(await offered()).toEqual([]);
    await join();
    const [deposit] = await offered();
    expect(deposit).toEqual({ customerId: kept, left: 100_000, payers: [kept, twice] });
    const paid = allocatePayments(
      [{ account: 'customer_deposits', amount: 100_000, depositOf: deposit!.customerId }],
      documents.map((document, index) => ({
        document,
        owed: 50_000,
        payer: deposit!.payers[index],
      })),
    );
    expect(paid).toHaveLength(2);
    for (const one of paid) await h.money('receivePayments', one, h.cashierId);
    expect((await page(kept)).deposit).toBe(0);
  });

  test('a sale saved offline under the joined record still counts for the customer', async () => {
    await join();
    await sell(twice, { account: 'cash', amount: PRICE });
    expect((await list())[0]).toMatchObject({ id: kept, purchases: 1 });
  });

  test('buys at the category and bon limit of the record kept, under either', async () => {
    const reseller = await resellers();
    await h.sales('setCustomerCategory', { customerId: kept, categoryId: reseller }, h.ownerId);
    await h.sales('setCustomerBonLimit', { customerId: kept, bonLimit: 150_000 }, h.ownerId);
    await join();

    const terms = await h.salesQuery('customerTerms', { customerIds: [twice] }, h.cashierId);
    expect(terms.rows[0]).toMatchObject({ categoryId: reseller, bonLimit: 150_000 });
    // A sale taken from a penawaran or a swap still names the joined record.
    const onBon = (qty: number) =>
      h.sales(
        'recordSale',
        {
          customerId: twice,
          lines: [{ itemId, qty }],
          payments: [],
          bon: qty * (PRICE - 20_000),
        },
        h.cashierId,
      );
    await expectRefused(onBon(2), 'sales.refusal.bonOverLimit');
    await onBon(1);
    expect((await page(kept)).bonOwed).toBe(PRICE - 20_000);
  });

  describe('a sale rung up before', () => {
    /** The last sale, judged as the server would, its device having missed a change of `missed`. */
    const judged = async (missed: string | null): Promise<string> => {
      const sale = (await h.ownOps()).filter((op) => op.type === 'sales.sale_recorded').at(-1)!;
      const at = (await h.ownOps()).find((op) => op.type === missed)?.timestamp ?? null;
      // Not recorded here yet, as on the server it reaches.
      await h.db.deleteFrom('salesSales').where('id', '=', sale.entityId).execute();
      return h
        .checkRule(sale, undefined, {
          unheardFrom: (types, ids) =>
            Promise.resolve(
              missed !== null && types.includes(missed) && ids.includes(twice) ? at : null,
            ),
        })
        .then(
          () => 'accepted',
          (error: unknown) => refusalKeyOf(error) ?? String(error),
        );
    };

    test('keeps the terms of the record joined only where the phone had not heard', async () => {
      const reseller = await resellers();
      await h.sales('setCustomerCategory', { customerId: twice, categoryId: reseller }, h.ownerId);
      await sell(twice, { account: 'cash', amount: PRICE - 20_000 });
      await join();
      expect(await judged('repair.customer_joined')).toBe('accepted');
      expect(await judged(null)).toBe('sales.refusal.wrongCategory');
    });

    test('keeps the terms of the record it was joined into, separated without the phone hearing', async () => {
      const reseller = await resellers();
      await h.sales('setCustomerCategory', { customerId: kept, categoryId: reseller }, h.ownerId);
      await join();
      await sell(twice, { account: 'cash', amount: PRICE - 20_000 });
      await separate();
      expect(await judged('repair.customer_separated')).toBe('accepted');
      expect(await judged(null)).toBe('sales.refusal.wrongCategory');
    });
  });

  test('may owe on bon when only the other record has a number', async () => {
    const nameless = await register('Bu Marta', null);
    await expectRefused(
      h.sales('setCustomerBonLimit', { customerId: nameless, bonLimit: 150_000 }, h.ownerId),
      'sales.refusal.needsPhone',
    );
    await join(twice, nameless);
    expect(await page(nameless)).toMatchObject({ phone: '085298765432' });
    await h.sales('setCustomerBonLimit', { customerId: nameless, bonLimit: 150_000 }, h.ownerId);
    await h.sales(
      'recordSale',
      { customerId: nameless, lines: [{ itemId, qty: 1 }], payments: [], bon: PRICE },
      h.cashierId,
    );
    const terms = await h.salesQuery(
      'handoverBon',
      { customerId: nameless, ticketId: itemId, now: h.now() },
      h.cashierId,
    );
    expect(terms.rows[0]).toMatchObject({ bonLimit: 150_000, bonOwed: PRICE });
  });

  test('is joined by an owner or Manajer, into a record that stands on its own', async () => {
    const third = await register('Yohanis K.', null);
    await expect(join(twice, kept, h.cashierId)).rejects.toMatchObject({
      code: 'PERMISSION_DENIED',
    });
    await expectRefused(join(kept, kept), 'repair.refusal.joinSelf');
    await expectRefused(separate(), 'repair.refusal.notJoined');
    await join();
    await expectRefused(join(twice, third), 'repair.refusal.joinedAlready');
    await expectRefused(join(third, twice), 'repair.refusal.joinedAlready');
    await expectRefused(join(kept, third), 'repair.refusal.joinHasOthers');
    await join(third, kept);
    expect((await page(kept)).joined.map((row) => row.id).sort()).toEqual([twice, third].sort());
  });
});

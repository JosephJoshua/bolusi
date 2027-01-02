// Pelanggan: the store's customers with their servisan and purchases, one customer's terms, and
// what they bought here.
import { afterEach, describe, expect, test } from 'vitest';

import type { DomainError } from '@bolusi/core';
import { refusalKeyOf } from '@bolusi/core';
import { initI18n } from '@bolusi/i18n';

import { depositDocument } from '../src/money/constants.js';
import {
  customerSaleLine,
  customersShown,
  customersShownOptions,
} from '../src/sales/customer-page.js';
import type { CustomerListRow, CustomerRow, CustomerSaleRow } from '../src/sales/customers.js';
import type { DayReturnRow } from '../src/sales/queries.js';
import enCatalog from '../src/sales/i18n/en.json' with { type: 'json' };
import idCatalog from '../src/sales/i18n/id.json' with { type: 'json' };
import { registerSalesCatalog } from '../src/sales/i18n.js';
import { intake, openRepairHarness, type RepairHarness } from './support/repair-harness.js';

const open: RepairHarness[] = [];
afterEach(async () => {
  for (const h of open.splice(0)) await h.close();
});

async function harness(seed: number): Promise<RepairHarness> {
  const h = await openRepairHarness(seed);
  open.push(h);
  return h;
}

async function charger(h: RepairHarness): Promise<string> {
  const { itemId } = (await h.runInventory(
    'addItem',
    { name: 'Charger Samsung 25W', code: null, fits: [] },
    h.storeOwnerId,
  )) as { itemId: string };
  await h.sales(
    'setPrices',
    { itemId, prices: [{ categoryId: h.tenantId, price: 120_000 }] },
    h.ownerId,
  );
  return itemId;
}

describe('Pelanggan', () => {
  test('lists servisan and purchases per customer, last seen first, and what each bought', async () => {
    const h = await harness(41);
    const itemId = await charger(h);
    // Yohanis brings a phone in; Konter Maju buys twice; Debora is only on the list.
    await h.run('openTicket', intake(h), h.cashierId);
    const { customerId: konter } = (await h.run(
      'registerCustomer',
      { name: 'Konter Maju', phone: '081234567890' },
      h.cashierId,
    )) as { customerId: string };
    await h.run('registerCustomer', { name: 'Debora Yoku', phone: null }, h.cashierId);
    const saleIds: string[] = [];
    for (const qty of [1, 2, 3]) {
      const { saleId } = (await h.sales(
        'recordSale',
        {
          customerId: konter,
          lines: [{ itemId, qty }],
          payments: [{ account: 'cash', amount: qty * 120_000 }],
        },
        h.cashierId,
      )) as { saleId: string };
      saleIds.push(saleId);
    }
    // The third is taken back (Batalkan penjualan): no longer a purchase.
    await h.sales('cancelSale', { saleId: saleIds[2], reason: 'Salah barang' }, h.storeOwnerId);

    const rows = (await h.salesQuery('customers', {}, h.cashierId)).rows as CustomerListRow[];
    const byName = new Map(rows.map((row) => [row.name, row]));
    expect(byName.get('Konter Maju')).toMatchObject({ repairs: 0, purchases: 2 });
    expect(byName.get('Yohanis Wenda')).toMatchObject({ repairs: 1, purchases: 0 });
    expect(byName.get('Debora Yoku')).toMatchObject({ repairs: 0, purchases: 0, phone: null });
    expect(rows.map((row) => row.lastAt)).toEqual(
      [...rows.map((row) => row.lastAt)].sort((a, b) => b - a),
    );

    const bought = (await h.salesQuery('customerSales', { customerId: konter }, h.cashierId))
      .rows as CustomerSaleRow[];
    expect(bought.map((sale) => [sale.total, sale.pieces, sale.items])).toEqual([
      [240_000, 2, ['Charger Samsung 25W']],
      [120_000, 1, ['Charger Samsung 25W']],
    ]);
  });

  test('a sale is found by any part of its receipt number, the whole one first', async () => {
    const h = await harness(42);
    const itemId = await charger(h);
    const numbers: string[] = [];
    for (let n = 0; n < 3; n += 1) {
      const { saleNumber } = (await h.sales(
        'recordSale',
        {
          customerId: null,
          lines: [{ itemId, qty: 1 }],
          payments: [{ account: 'cash', amount: 120_000 }],
        },
        h.cashierId,
      )) as { saleNumber: string };
      numbers.push(saleNumber);
    }
    const found = async (text: string, limit = 5) =>
      (
        (await h.salesQuery('salesByNumber', { text, limit }, h.cashierId)).rows as {
          saleNumber: string;
        }[]
      ).map((row) => row.saleNumber);
    // Read out from the receipt: its last digits, or all of it without the dashes.
    expect(await found('0002')).toEqual([numbers[1]]);
    expect(await found(numbers[0]!.replaceAll('-', '').toLowerCase())).toEqual([numbers[0]]);
    // What they share finds them all, newest first.
    expect(await found('000')).toEqual([...numbers].reverse());
    expect(await found('000', 2)).toEqual([numbers[2], numbers[1]]);
    expect(await found('--')).toEqual([]);
  });

  test('goods brought back leave a purchase at what was kept, on the day they came back', async () => {
    initI18n({ locale: 'id' });
    registerSalesCatalog({ id: idCatalog, en: enCatalog });
    const h = await harness(44);
    const itemId = await charger(h);
    const { customerId } = (await h.run(
      'registerCustomer',
      { name: 'Konter Maju', phone: '081234567890' },
      h.cashierId,
    )) as { customerId: string };
    const sell = async (qty: number) => {
      const { saleId } = (await h.sales(
        'recordSale',
        {
          customerId,
          lines: [{ itemId, qty }],
          payments: [{ account: 'cash', amount: qty * 120_000 }],
        },
        h.cashierId,
      )) as { saleId: string };
      return saleId;
    };
    const back = (saleId: string, qty: number) =>
      h.sales(
        'returnSale',
        { saleId, reason: 'Salah tipe', lines: [{ itemId, qty, damaged: false }] },
        h.storeOwnerId,
      );
    const start = h.now();
    const kept = await sell(1);
    const partly = await sell(3);
    const whole = await sell(2);
    const nextDay = start + 24 * 60 * 60 * 1000;
    h.advance(nextDay - h.now());
    await back(partly, 1);
    await back(whole, 2);
    // Cancelled after a return: neither the sale nor its return counts.
    const cancelled = await sell(2);
    await back(cancelled, 1);
    await h.sales('cancelSale', { saleId: cancelled, reason: 'Batal' }, h.storeOwnerId);

    const returnedIn = async (from: number, to: number) =>
      ((await h.salesQuery('dayReturns', { from, to }, h.cashierId)).rows as DayReturnRow[])
        .map((row) => [row.id, row.back.amount, row.pieces, row.itemNames.length])
        .sort((a, b) => Number(a[1]) - Number(b[1]));
    expect(await returnedIn(start, nextDay)).toEqual([]);
    // Each names its sale, and the pieces that came back rather than all that was sold.
    expect(await returnedIn(nextDay, nextDay + 60 * 60 * 1000)).toEqual([
      [partly, 120_000, 1, 1],
      [whole, 240_000, 2, 1],
    ]);

    const rows = (await h.salesQuery('customerSales', { customerId }, h.cashierId))
      .rows as CustomerSaleRow[];
    const line = (saleId: string) => {
      const { amount, flag, now } = customerSaleLine(rows.find((row) => row.id === saleId)!);
      return [amount, ...[flag?.text, now].map((said) => said?.replace(/\s/g, ' ') ?? null)];
    };
    expect(rows).toHaveLength(3);
    expect(line(kept)).toEqual([120_000, null, null]);
    expect(line(partly)).toEqual([360_000, 'Retur Rp 120.000', 'Total sekarang Rp 240.000']);
    expect(line(whole)).toEqual([240_000, 'Retur Rp 240.000', 'Total sekarang Rp 0']);
  });

  test('the list carries what each customer left as a deposit, and narrows to them', async () => {
    const h = await harness(43);
    const { customerId: konter } = (await h.run(
      'registerCustomer',
      { name: 'Konter Maju', phone: '081234567890' },
      h.cashierId,
    )) as { customerId: string };
    await h.run('registerCustomer', { name: 'Debora Yoku', phone: '081298765432' }, h.cashierId);
    const list = async () =>
      (await h.salesQuery('customers', {}, h.cashierId)).rows as CustomerListRow[];
    // Nobody owes or left money yet: "Semua" is the only choice, so none is drawn.
    expect(customersShownOptions(await list(), 'all')).toEqual(['all']);

    await h.money(
      'receivePayments',
      { document: depositDocument(konter), payments: [{ account: 'cash', amount: 300_000 }] },
      h.cashierId,
    );
    const rows = await list();
    expect(rows.find((row) => row.id === konter)).toMatchObject({ deposit: 300_000, owed: 0 });
    expect(rows.find((row) => row.name === 'Debora Yoku')).toMatchObject({ deposit: 0 });
    expect(customersShownOptions(rows, 'all')).toEqual(['all', 'deposit']);
    expect(customersShownOptions(rows, 'owing', { toBill: 1, followUp: 1 })).toEqual([
      'all',
      'owing',
      'toBill',
      'followUp',
      'deposit',
    ]);
    expect(customersShown(rows, 'deposit').map((row) => row.id)).toEqual([konter]);
  });

  test("a customer's own bon limit wins over the category's, and clearing it gives it back", async () => {
    const h = await harness(42);
    const { customerId } = (await h.run(
      'registerCustomer',
      { name: 'Konter Maju', phone: '081234567890' },
      h.cashierId,
    )) as { customerId: string };
    const read = async () =>
      (await h.salesQuery('customer', { customerId }, h.cashierId)).rows[0] as CustomerRow;
    expect(await read()).toMatchObject({ name: 'Konter Maju', ownBonLimit: null, bonLimit: 0 });
    await h.sales('setCustomerBonLimit', { customerId, bonLimit: 750_000 }, h.ownerId);
    expect(await read()).toMatchObject({ ownBonLimit: 750_000, bonLimit: 750_000 });
    await h.sales('setCustomerBonLimit', { customerId, bonLimit: null }, h.ownerId);
    expect(await read()).toMatchObject({ ownBonLimit: null, bonLimit: 0 });
  });

  test('an owner or Manajer fixes the name or number of a customer with servisan', async () => {
    const h = await harness(44);
    const { ticketId } = (await h.run('openTicket', intake(h), h.cashierId)) as {
      ticketId: string;
    };
    const rows = (await h.salesQuery('customers', {}, h.cashierId)).rows as CustomerListRow[];
    const customerId = rows.find((row) => row.name === 'Yohanis Wenda')!.id;
    // A second servisan: the counter's own correction no longer may rename them.
    await h.run('openTicket', intake(h, { customer: { customerId } }), h.cashierId);
    const refused = await h
      .run(
        'correctCustomerDetails',
        { customerId, name: 'Yohanis Kogoya', phone: '0812-4455-6677' },
        h.cashierId,
      )
      .then(
        () => null,
        (e: unknown) => refusalKeyOf(e),
      );
    expect(refused).toBe('repair.refusal.customerShared');

    // A Kasir may not; the Manajer may.
    const kasir = await h
      .run('editCustomer', { customerId, name: 'Yohanis Kogoya', phone: null }, h.cashierId)
      .then(
        () => null,
        (e: unknown) => (e as DomainError).code,
      );
    expect(kasir).toBe('PERMISSION_DENIED');
    await h.run(
      'editCustomer',
      { customerId, name: 'Yohanis Kogoya', phone: '0813-1111-2222' },
      h.managerId,
    );
    const row = (await h.salesQuery('customer', { customerId }, h.cashierId))
      .rows[0] as CustomerRow;
    expect(row).toMatchObject({ name: 'Yohanis Kogoya', phone: '081311112222' });
    expect(ticketId).toBeTruthy();

    // A number is changed, never taken away.
    const cleared = await h
      .run('editCustomer', { customerId, name: 'Yohanis Kogoya', phone: null }, h.managerId)
      .then(
        () => null,
        (e: unknown) => refusalKeyOf(e),
      );
    expect(cleared).toBe('repair.refusal.phoneKept');
  });
});

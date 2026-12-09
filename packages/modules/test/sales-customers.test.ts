// Pelanggan: the store's customers with their servisan and purchases, one customer's terms, and
// what they bought here.
import { afterEach, describe, expect, test } from 'vitest';

import type { CustomerListRow, CustomerRow, CustomerSaleRow } from '../src/sales/customers.js';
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
    for (const qty of [1, 2]) {
      await h.sales(
        'recordSale',
        {
          customerId: konter,
          lines: [{ itemId, qty }],
          payments: [{ account: 'cash', amount: qty * 120_000 }],
        },
        h.cashierId,
      );
    }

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
});

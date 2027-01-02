// "Link pesanan": a reseller's standing order link. Owner or Manajer make, replace and turn it off;
// its code is bound to the store and the customer; the orders it takes and a customer agreeing to a
// quote are written by the server alone. The counter's view of link orders and the reseller page's
// cart are plain functions, tested here as well.
import { afterEach, beforeAll, describe, expect, test } from 'vitest';

import { DomainError, refusalKeyOf } from '@bolusi/core';
import { initI18n } from '@bolusi/i18n';
import type { SignedOperation } from '@bolusi/schemas';

import enCatalog from '../src/sales/i18n/en.json' with { type: 'json' };
import idCatalog from '../src/sales/i18n/id.json' with { type: 'json' };

import { DAY_MS } from '../src/sales/constants.js';
import { registerSalesCatalog } from '../src/sales/i18n.js';
import {
  ordersWaiting,
  quoteBuyerLines,
  quoteMarks,
  quoteRowFlag,
  quoteShipping,
} from '../src/sales/quote-list.js';
import { normalizeOrderCode, orderLink } from '../src/sales/order-link.js';
import {
  cartOnPage,
  changeCart,
  orderCartView,
  orderRequest,
  setInCart,
} from '../src/sales/order-page-view.js';
import type { QuoteRow } from '../src/sales/quotes.js';
import { openRepairHarness, type RepairHarness } from './support/repair-harness.js';

beforeAll(() => {
  initI18n({ locale: 'id' });
  registerSalesCatalog({ id: idCatalog, en: enCatalog });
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

async function refusalOf(
  h: RepairHarness,
  op: SignedOperation,
  extra?: Parameters<RepairHarness['checkRule']>[2],
): Promise<string | null> {
  return h.checkRule(op, undefined, extra).then(
    () => null,
    (e: unknown) => refusalKeyOf(e) ?? String(e),
  );
}

async function ops(h: RepairHarness, type: string): Promise<SignedOperation[]> {
  return (await h.ownOps()).filter((op) => op.type === type);
}

async function customer(h: RepairHarness, phone: string | null): Promise<string> {
  const { customerId } = (await h.run(
    'registerCustomer',
    { name: phone === null ? 'Debora Yoku' : 'Konter Maju', phone },
    h.cashierId,
  )) as { customerId: string };
  return customerId;
}

async function orderCode(h: RepairHarness, customerId: string): Promise<string | null> {
  const { rows } = await h.salesQuery('customer', { customerId }, h.cashierId);
  return (rows[0] as { orderCode: string | null }).orderCode;
}

describe('a customer’s order link', () => {
  test('a Manajer makes it, replaces it with a new code, and turns it off', async () => {
    const h = await harness(71);
    const customerId = await customer(h, '081234567890');
    expect(await orderCode(h, customerId)).toBeNull();

    const made = (await h.sales('setOrderLink', { customerId, on: true }, h.managerId)) as {
      code: string;
    };
    expect(made.code).toMatch(/^[0-9A-HJKMNP-TV-Z]{12}$/);
    expect(await orderCode(h, customerId)).toBe(made.code);
    expect(normalizeOrderCode(orderLink('https://bolusi.id', made.code))).toBe(made.code);

    const replaced = (await h.sales('setOrderLink', { customerId, on: true }, h.managerId)) as {
      code: string;
    };
    expect(replaced.code).not.toBe(made.code);
    expect(await orderCode(h, customerId)).toBe(replaced.code);

    await h.sales('setOrderLink', { customerId, on: false }, h.managerId);
    expect(await orderCode(h, customerId)).toBeNull();
  });

  test('a Kasir may not make one', async () => {
    const h = await harness(72);
    const customerId = await customer(h, '081234567890');
    const err = await h.sales('setOrderLink', { customerId, on: true }, h.cashierId).then(
      () => null,
      (e: unknown) => e,
    );
    expect(err).toBeInstanceOf(DomainError);
    expect((err as DomainError).code).toBe('PERMISSION_DENIED');
  });

  test('a customer with no number gets none: the store could not send it', async () => {
    const h = await harness(73);
    const customerId = await customer(h, null);
    const err = await h.sales('setOrderLink', { customerId, on: true }, h.managerId).then(
      () => null,
      (e: unknown) => e,
    );
    expect(refusalKeyOf(err)).toBe('sales.refusal.needsPhone');
  });

  test('a code not made from its nonce for this customer is refused', async () => {
    const h = await harness(74);
    const maju = await customer(h, '081234567890');
    const other = await customer(h, '081298765432');
    await h.sales('setOrderLink', { customerId: maju, on: true }, h.managerId);
    const [set] = await ops(h, 'sales.order_link_set');
    // Another customer's link carrying Konter Maju's code: it would open Konter Maju's prices.
    expect(await refusalOf(h, { ...set!, entityId: other })).toBe('sales.refusal.wrongLinkCode');
    expect(
      await refusalOf(h, {
        ...set!,
        payload: { ...(set!.payload as object), code: 'AAAAAAAAAAAA' },
      } as SignedOperation),
    ).toBe('sales.refusal.wrongLinkCode');
    expect(await refusalOf(h, set!)).toBeNull();
  });
});

describe('what only the server writes', () => {
  test('an order from a link or a customer agreeing comes from no device', async () => {
    const h = await harness(75);
    const customerId = await customer(h, '081234567890');
    const { itemId } = (await h.runInventory(
      'addItem',
      { name: 'Tempered glass 9D', code: null, fits: [] },
      h.storeOwnerId,
    )) as { itemId: string };
    await h.runInventory('countStock', { counts: [{ itemId, counted: 20 }] }, h.storeOwnerId);
    await h.sales(
      'setPrices',
      { itemId, prices: [{ categoryId: h.tenantId, price: 25_000 }] },
      h.ownerId,
    );
    await h.sales('setOrderLink', { customerId, on: true }, h.managerId);
    const { quoteId } = (await h.sales(
      'writeQuote',
      {
        quoteId: '0191e000-0000-7000-8000-0000000000d1',
        customerId,
        lines: [{ itemId, qty: 4 }],
        discount: null,
        validUntil: h.now() + 7 * DAY_MS,
        note: null,
      },
      h.cashierId,
    )) as { quoteId: string };
    const [issued] = await ops(h, 'sales.quote_issued');

    const agreed = {
      ...issued!,
      type: 'sales.quote_agreed',
      entityId: quoteId,
      payload: {},
    } as SignedOperation;
    expect(await refusalOf(h, agreed)).toBe('sales.refusal.onlyByServer');
    expect(await refusalOf(h, agreed, { bySystem: true })).toBeNull();

    const ordered = {
      ...issued!,
      type: 'sales.quote_ordered',
      entityId: '0191e000-0000-7000-8000-0000000000d2',
      payload: {
        ...(issued!.payload as object),
        delivery: 'pickup',
      },
    } as SignedOperation;
    expect(await refusalOf(h, ordered)).toBe('sales.refusal.onlyByServer');

    // Withdrawn, it can no longer be agreed to.
    await h.sales('cancelQuote', { quoteId, reason: 'Harga berubah' }, h.cashierId);
    expect(await refusalOf(h, agreed, { bySystem: true })).toBe('sales.refusal.quoteNotAgreeable');
  });
});

describe('link orders in Pesanan', () => {
  const row = (patch: Partial<QuoteRow>): QuoteRow => ({
    id: 'q',
    quoteNumber: 'P-AB12-0001',
    customerId: 'c',
    customerName: 'Konter Maju',
    customerPhone: null,
    origin: 'store',
    total: 100_000,
    downPaid: 0,
    pieces: 4,
    validUntil: 0,
    writtenAt: 0,
    writtenByName: null,
    agreedAt: null,
    cancelledAt: null,
    saleId: null,
    saleNumber: null,
    status: 'open',
    ...patch,
  });

  test('the count on Jual is new link orders and quotes the customer agreed to', () => {
    expect(
      ordersWaiting([
        row({ origin: 'link' }),
        row({ status: 'agreed', agreedAt: 1 }),
        row({}),
        row({ origin: 'link', status: 'sold' }),
        row({ origin: 'link', status: 'cancelled' }),
        row({ origin: 'link', status: 'expired' }),
      ]),
    ).toBe(2);
  });

  test('a row says where it came from and whether the customer agreed', () => {
    expect(quoteMarks(row({ origin: 'link' })).map((mark) => mark.kind)).toEqual(['link']);
    expect(quoteMarks(row({ status: 'agreed', agreedAt: 1 })).map((mark) => mark.kind)).toEqual([
      'agreed',
    ]);
    // Sold, the agreeing is history: the row says what it was sold as instead.
    expect(quoteMarks(row({ status: 'sold', agreedAt: 1 }))).toEqual([]);
    // Taken up or closed, an order is no longer new.
    expect(quoteMarks(row({ origin: 'link', status: 'sold' }))).toEqual([]);
    expect(quoteRowFlag(row({ origin: 'link' }))?.text).toBe('Pesanan baru');
    expect(quoteRowFlag(row({ status: 'agreed', agreedAt: 1 }))?.text).toBe('Pelanggan setuju');
    expect(quoteRowFlag(row({}))).toBeNull();
  });

  test('ongkir is asked for while a delivery order waits, never after it is sold', () => {
    const order = { delivery: 'delivery', agreedAt: null } as const;
    expect(quoteShipping({ ...order, status: 'open' })).toBe(
      'Pelanggan minta dikirim. Jadikan penjualan dulu, lalu tambahkan ongkir.',
    );
    expect(quoteBuyerLines({ ...order, status: 'open' })).toEqual([]);
    expect(quoteShipping({ ...order, status: 'sold' })).toBeNull();
    expect(quoteBuyerLines({ ...order, status: 'sold' })).toEqual(['Pelanggan minta dikirim']);
  });
});

describe('the reseller page’s cart', () => {
  const page = {
    store: { name: 'Toko Utama', address: null, phone: '081200000000' },
    customerName: 'Konter Maju',
    items: [
      { id: 'a', name: 'Tempered glass 9D', group: 'Tempered', price: 15_000, available: true },
      { id: 'b', name: 'Charger Xiaomi', group: 'Charger', price: 45_000, available: true },
      { id: 'c', name: 'LCD Samsung A10', group: 'LCD', price: 350_000, available: false },
    ],
    quotes: [],
  } as unknown as Parameters<typeof orderCartView>[1];

  test('adds, sets and removes pieces; a count at 0 leaves the cart', () => {
    let cart = changeCart({}, 'a', 1);
    cart = changeCart(cart, 'a', 1);
    cart = setInCart(cart, 'b', 3);
    const view = orderCartView(cart, page);
    expect(view.lines.map((line) => [line.item.id, line.qty])).toEqual([
      ['a', 2],
      ['b', 3],
    ]);
    expect(view.total).toBe(2 * 15_000 + 3 * 45_000);
    expect(orderCartView(changeCart(cart, 'b', -3), page).lines).toHaveLength(1);
  });

  test('goods sold out or no longer offered drop out of a kept cart', () => {
    expect(cartOnPage({ a: 2, c: 1, gone: 4 }, page)).toEqual({ cart: { a: 2 }, dropped: true });
    expect(cartOnPage({ a: 2 }, page)).toEqual({ cart: { a: 2 }, dropped: false });
  });

  test('the order sent names the total the reseller saw', () => {
    const view = orderCartView(setInCart(setInCart({}, 'a', 2), 'b', 1), page);
    expect(orderRequest(view, 'delivery', '  sore ini  ')).toEqual({
      lines: [
        { itemId: 'a', qty: 2 },
        { itemId: 'b', qty: 1 },
      ],
      delivery: 'delivery',
      note: 'sore ini',
      total: 75_000,
    });
  });
});

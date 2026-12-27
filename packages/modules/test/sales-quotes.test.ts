// "Penawaran": goods priced for a named customer before they buy. A quote keeps its prices and its
// discount until its last day; a sale made from it by then charges them, and the server checks the
// quote as the phone knew it.
import { afterEach, describe, expect, test } from 'vitest';

import { DomainError, createUuidV7Generator, refusalKeyOf } from '@bolusi/core';
import { initI18n } from '@bolusi/i18n';
import type { SignedOperation } from '@bolusi/schemas';

import { depositDocument } from '../src/money/constants.js';
import { DAY_MS } from '../src/sales/constants.js';
import { registerSalesCatalog } from '../src/sales/i18n.js';
import enCatalog from '../src/sales/i18n/en.json' with { type: 'json' };
import idCatalog from '../src/sales/i18n/id.json' with { type: 'json' };
import { quoteShort, quoteShortItems } from '../src/sales/quote-list.js';
import { quoteSellers, quoteSoldTwice } from '../src/sales/quote-sold-twice.js';
import { quoteMessage } from '../src/sales/quote-document.js';
import {
  quoteLeft,
  quoteStatus,
  type QuoteDetail,
  type QuoteRow,
  type QuoteStatus,
} from '../src/sales/quotes.js';
import type { SaleCheckoutRow, SaleRow } from '../src/sales/queries.js';
import { openRepairHarness, refuseOwnOp, type RepairHarness } from './support/repair-harness.js';

const open: RepairHarness[] = [];
afterEach(async () => {
  for (const h of open.splice(0)) await h.close();
});

async function harness(seed: number): Promise<RepairHarness> {
  const h = await openRepairHarness(seed);
  open.push(h);
  return h;
}

const ids = createUuidV7Generator({
  now: () => 1_726_000_000_000,
  randomBytes: (n) => new Uint8Array(n).map((_, i) => (i * 37 + 11) % 256),
});

async function expectRefused(p: Promise<unknown>, code: string, key?: string): Promise<void> {
  const err = await p.then(
    () => new Error(`expected ${code}, but the call resolved`),
    (e: unknown) => e,
  );
  expect(err).toBeInstanceOf(DomainError);
  expect((err as DomainError).code).toBe(code);
  if (key !== undefined) expect(refusalKeyOf(err)).toBe(key);
}

interface Shop {
  readonly reseller: string;
  readonly customerId: string;
  readonly lcd: string;
  readonly glass: string;
}

/** LCD Rp 400.000 (Reseller 350.000), glass Rp 25.000 (Reseller 15.000); Toko Maju is a Reseller. */
async function shop(h: RepairHarness): Promise<Shop> {
  const { categoryIds } = (await h.sales(
    'setPriceCategories',
    {
      basis: null,
      umum: { name: 'Umum', bonLimit: 0 },
      others: [{ name: 'Reseller', bonLimit: 5_000_000 }],
    },
    h.ownerId,
  )) as { categoryIds: string[] };
  const reseller = categoryIds[0]!;
  const add = async (name: string, umum: number, resellerPrice: number) => {
    const { itemId } = (await h.runInventory(
      'addItem',
      { name, code: null, fits: [] },
      h.storeOwnerId,
    )) as { itemId: string };
    await h.runInventory('countStock', { counts: [{ itemId, counted: 20 }] }, h.storeOwnerId);
    await setPrices(h, itemId, reseller, umum, resellerPrice);
    return itemId;
  };
  const { customerId } = (await h.sales(
    'addSaleCustomer',
    { name: 'Toko Maju', phone: '081234567890' },
    h.cashierId,
  )) as { customerId: string };
  await h.sales('setCustomerCategory', { customerId, categoryId: reseller }, h.ownerId);
  return {
    reseller,
    customerId,
    lcd: await add('LCD Samsung A10', 400_000, 350_000),
    glass: await add('Tempered glass 9D', 25_000, 15_000),
  };
}

async function setPrices(
  h: RepairHarness,
  itemId: string,
  reseller: string,
  umum: number,
  resellerPrice: number,
): Promise<void> {
  await h.sales(
    'setPrices',
    {
      itemId,
      prices: [
        { categoryId: h.tenantId, price: umum },
        { categoryId: reseller, price: resellerPrice },
      ],
    },
    h.ownerId,
  );
}

async function writeQuote(
  h: RepairHarness,
  s: Shop,
  userId: string,
  options: { discount?: { amount: number; reason: string } | null; days?: number } = {},
) {
  return (await h.sales(
    'writeQuote',
    {
      quoteId: ids(),
      customerId: s.customerId,
      lines: [
        { itemId: s.lcd, qty: 2 },
        { itemId: s.glass, qty: 10 },
      ],
      discount: options.discount ?? null,
      validUntil: h.now() + (options.days ?? 7) * DAY_MS,
      note: 'Harga untuk pesanan minggu ini',
    },
    userId,
  )) as { quoteId: string; quoteNumber: string; total: number };
}

function sell(
  h: RepairHarness,
  s: Shop,
  quoteId: string | null,
  amount: number,
  options: {
    discount?: { amount: number; reason: string } | null;
    lines?: { itemId: string; qty: number }[];
    pakets?: { paketId: string; count: number }[];
    quoteLapsed?: boolean;
  } = {},
) {
  return h.sales(
    'recordSale',
    {
      customerId: s.customerId,
      lines: options.lines ?? [
        { itemId: s.lcd, qty: 2 },
        { itemId: s.glass, qty: 10 },
      ],
      discount: options.discount ?? null,
      pakets: options.pakets ?? [],
      payments: [{ account: 'cash', amount }],
      quoteId,
      quoteLapsed: options.quoteLapsed ?? false,
    },
    h.cashierId,
  ) as Promise<{ saleId: string; saleNumber: string; total: number }>;
}

async function quote(h: RepairHarness, quoteId: string): Promise<QuoteDetail> {
  return (await h.salesQuery('quote', { quoteId, now: h.now() }, h.cashierId))
    .rows[0] as QuoteDetail;
}

test('the number of a quote the server refused is not given to the next one', async () => {
  const h = await harness(6192);
  const s = await shop(h);
  const { quoteNumber } = await writeQuote(h, s, h.cashierId);
  await refuseOwnOp(h, (await h.ownOps()).at(-1)!);
  expect((await writeQuote(h, s, h.cashierId)).quoteNumber).not.toBe(quoteNumber);
});

describe('quoteStatus', () => {
  const base = { validUntil: 1_000, agreedAt: null, cancelledAt: null, saleNumber: null };
  test('a sale counts first, then a withdrawal, then the last day', () => {
    expect(quoteStatus(base, 500)).toBe('open');
    expect(quoteStatus({ ...base, agreedAt: 400 }, 500)).toBe('agreed');
    expect(quoteStatus(base, 1_001)).toBe('expired');
    expect(quoteStatus({ ...base, cancelledAt: 600 }, 1_001)).toBe('cancelled');
    expect(quoteStatus({ ...base, cancelledAt: 600, saleNumber: 'J-AAA-0001' }, 1_001)).toBe(
      'sold',
    );
  });
});

describe('quoteShort', () => {
  const line = (itemId: string, qty: number, onHand: number | null) => ({
    itemId,
    name: itemId,
    qty,
    unitPrice: 1,
    onHand,
  });

  test('a waiting quote says which goods this store is short of', () => {
    initI18n({ locale: 'id' });
    registerSalesCatalog({ id: idCatalog, en: enCatalog });
    const lines = [
      line('lcd', 2, 2),
      line('glass', 6, 10),
      line('glass', 5, 10),
      line('case', 1, 0),
      line('pasang', 4, null),
    ];
    const says = (status: QuoteStatus) => lines.map((one) => quoteShort({ status, lines }, one));
    // Six and five of the same glass are more than the ten there are.
    expect(says('open')).toEqual([
      null,
      'Stok tinggal 10, kurang 1',
      'Stok tinggal 10, kurang 1',
      'Stok habis',
      null,
    ]);
    expect(quoteShortItems({ status: 'open', lines })).toBe('2 barang kurang stok');
    expect(quoteShortItems({ status: 'sold', lines })).toBeNull();
    // Sold, its goods have already left the stock.
    expect(says('sold')).toEqual([null, null, null, null, null]);
  });
});

describe('Penawaran', () => {
  test('the counter writes a quote at the buyer’s prices under its own numbers', async () => {
    const h = await harness(301);
    const s = await shop(h);
    const first = await writeQuote(h, s, h.cashierId);
    // Two LCDs and ten glasses at Reseller: 700.000 + 150.000.
    expect(first.total).toBe(850_000);
    expect(first.quoteNumber).toMatch(/^P-[A-Z0-9]{3}-0001$/);
    const second = await writeQuote(h, s, h.cashierId);
    expect(second.quoteNumber).toMatch(/-0002$/);

    const listed = (await h.salesQuery('quotes', { now: h.now() }, h.cashierId)).rows as QuoteRow[];
    expect(listed.map((row) => row.quoteNumber)).toEqual([second.quoteNumber, first.quoteNumber]);
    expect(listed[1]).toMatchObject({
      customerName: 'Toko Maju',
      customerPhone: '081234567890',
      origin: 'store',
      total: 850_000,
      pieces: 12,
      status: 'open',
      saleNumber: null,
    });
    const detail = await quote(h, first.quoteId);
    expect(detail.lines).toEqual([
      { itemId: s.lcd, name: 'LCD Samsung A10', qty: 2, unitPrice: 350_000, onHand: 20 },
      { itemId: s.glass, name: 'Tempered glass 9D', qty: 10, unitPrice: 15_000, onHand: 20 },
    ]);
    expect(detail).toMatchObject({
      categoryId: s.reseller,
      note: 'Harga untuk pesanan minggu ini',
    });
    // Found by its number too, as typed.
    const byNumber = (
      await h.salesQuery(
        'quote',
        { quoteNumber: first.quoteNumber.toLowerCase(), now: h.now() },
        h.cashierId,
      )
    ).rows[0] as QuoteDetail;
    expect(byNumber.id).toBe(first.quoteId);
  });

  test('a quote is for a named customer and holds 1 to 90 days', async () => {
    const h = await harness(302);
    const s = await shop(h);
    await expectRefused(
      h.sales(
        'writeQuote',
        {
          quoteId: ids(),
          customerId: ids(),
          lines: [{ itemId: s.lcd, qty: 1 }],
          validUntil: h.now() + DAY_MS,
        },
        h.cashierId,
      ),
      'ENTITY_NOT_FOUND',
    );
    await expectRefused(writeQuote(h, s, h.cashierId, { days: 91 }), 'VALIDATION_FAILED');
    await expectRefused(writeQuote(h, s, h.cashierId, { days: 0 }), 'VALIDATION_FAILED');
  });

  test('a sale from the quote keeps its prices after the list goes up, until its last day', async () => {
    const h = await harness(303);
    const s = await shop(h);
    const written = await writeQuote(h, s, h.cashierId, { days: 3 });
    const unsold = await writeQuote(h, s, h.cashierId, { days: 3 });
    h.advance(DAY_MS);
    await setPrices(h, s.lcd, s.reseller, 450_000, 380_000);
    // At the list now: 760.000 + 150.000.
    await expectRefused(sell(h, s, null, 850_000), 'VALIDATION_FAILED');
    const sold = await sell(h, s, written.quoteId, 850_000);
    expect(sold.total).toBe(850_000);
    const sale = (await h.salesQuery('sale', { saleId: sold.saleId }, h.cashierId))
      .rows[0] as SaleRow;
    expect(sale.lines.map((line) => line.unitPrice)).toEqual([350_000, 15_000]);
    const after = await quote(h, written.quoteId);
    expect(after).toMatchObject({ status: 'sold', saleNumber: sold.saleNumber });

    // Past its last day the quote lends nothing: the server judges the sale at the list.
    h.advance(3 * DAY_MS);
    await expectRefused(
      sell(h, s, unsold.quoteId, 850_000),
      'VALIDATION_FAILED',
      'sales.refusal.wrongPrice',
    );
    // The cart names it still, at the list: it is sold, and never offered again.
    const late = await sell(h, s, unsold.quoteId, 910_000, { quoteLapsed: true });
    expect(late.total).toBe(910_000);
    expect(await quote(h, unsold.quoteId)).toMatchObject({
      status: 'sold',
      saleNumber: late.saleNumber,
    });
  });

  test('a sale at the usual prices closes the quote, though it still holds', async () => {
    const h = await harness(3231);
    const s = await shop(h);
    const written = await writeQuote(h, s, h.cashierId, { days: 3 });
    await setPrices(h, s.lcd, s.reseller, 450_000, 380_000);
    const sold = await sell(h, s, written.quoteId, 910_000, { quoteLapsed: true });
    expect(sold.total).toBe(910_000);
    expect(await quote(h, written.quoteId)).toMatchObject({
      status: 'sold',
      saleNumber: sold.saleNumber,
    });
  });

  test('a cart paid by QR at the usual prices keeps them, and closes the quote', async () => {
    const h = await harness(3232);
    const s = await shop(h);
    const written = await writeQuote(h, s, h.cashierId, { days: 3 });
    await setPrices(h, s.lcd, s.reseller, 450_000, 380_000);
    const cart = {
      customerId: s.customerId,
      lines: [
        { itemId: s.lcd, qty: 2 },
        { itemId: s.glass, qty: 10 },
      ],
      quoteId: written.quoteId,
      quoteLapsed: true,
      checkoutId: ids(),
    };
    const opened = (await h.sales('openCheckout', cart, h.cashierId)) as { saleNumber: string };
    await h.money(
      'receivePayments',
      {
        document: { kind: 'sales.sale', id: cart.checkoutId, label: opened.saleNumber },
        payments: [{ account: 'cash', amount: 910_000 }],
      },
      h.cashierId,
    );
    await h.db
      .updateTable('moneyEntries')
      .set({ provider: 'xendit' })
      .where('documentId', '=', cart.checkoutId)
      .execute();
    // Dearer since: the cart is rung up as it was opened, whichever device does it.
    await setPrices(h, s.lcd, s.reseller, 500_000, 480_000);
    const { terms } = (
      await h.salesQuery('saleCheckout', { checkoutId: cart.checkoutId }, h.cashierId)
    ).rows[0] as SaleCheckoutRow;
    expect(terms).toMatchObject({ quoteId: null });
    expect(terms!.prices.find((one) => one.itemId === s.lcd)?.unitPrice).toBe(380_000);
    const sold = await h.sales(
      'recordSale',
      { ...cart, quoteLapsed: false, payments: [] },
      h.cashierId,
    );
    expect(sold).toMatchObject({ total: 910_000 });
    expect((await quote(h, written.quoteId)).status).toBe('sold');
  });

  test('a cart paid by QR once its quote is past its last day sells the quote too', async () => {
    const h = await harness(323);
    const s = await shop(h);
    const written = await writeQuote(h, s, h.cashierId, { days: 1 });
    await setPrices(h, s.lcd, s.reseller, 450_000, 380_000);
    h.advance(2 * DAY_MS);
    const cart = {
      customerId: s.customerId,
      lines: [
        { itemId: s.lcd, qty: 2 },
        { itemId: s.glass, qty: 10 },
      ],
      quoteId: written.quoteId,
      quoteLapsed: true,
      checkoutId: ids(),
    };
    const opened = (await h.sales('openCheckout', cart, h.cashierId)) as {
      saleNumber: string;
      total: number;
    };
    expect(opened.total).toBe(910_000);
    await h.money(
      'receivePayments',
      {
        document: { kind: 'sales.sale', id: cart.checkoutId, label: opened.saleNumber },
        payments: [{ account: 'cash', amount: 910_000 }],
      },
      h.cashierId,
    );
    await h.db
      .updateTable('moneyEntries')
      .set({ provider: 'xendit' })
      .where('documentId', '=', cart.checkoutId)
      .execute();
    await h.sales('recordSale', { ...cart, payments: [] }, h.cashierId);
    expect((await quote(h, written.quoteId)).status).toBe('sold');
  });

  test('a quote keeps its paket after the owner raises it or takes it off the list', async () => {
    const h = await harness(309);
    const s = await shop(h);
    const items = [
      { itemId: s.lcd, qty: 1 },
      { itemId: s.glass, qty: 1 },
    ];
    const save = async (paketId: string | null, price: number, archived: boolean) =>
      (
        (await h.sales(
          'setPaket',
          { paketId, name: 'Paket LCD', items, price, archived },
          h.ownerId,
        )) as { paketId: string }
      ).paketId;
    const paketId = await save(null, 355_000, false);
    // Rp 350.000 + 15.000 apart: the paket saves Rp 10.000.
    const quoted = async () =>
      (await h.sales(
        'writeQuote',
        {
          quoteId: ids(),
          customerId: s.customerId,
          lines: items,
          pakets: [{ paketId, count: 1 }],
          validUntil: h.now() + 7 * DAY_MS,
        },
        h.cashierId,
      )) as { quoteId: string; total: number };
    const fromQuote = (quoteId: string | null) =>
      h.sales(
        'recordSale',
        {
          customerId: s.customerId,
          lines: items,
          pakets: [{ paketId, count: 1 }],
          payments: [{ account: 'cash', amount: 355_000 }],
          quoteId,
        },
        h.cashierId,
      ) as Promise<{ total: number }>;
    const [first, second] = [await quoted(), await quoted()];
    expect(first.total).toBe(355_000);
    h.advance(DAY_MS);
    await save(paketId, 362_000, false);
    h.advance(60 * 60 * 1000);
    await expectRefused(fromQuote(null), 'VALIDATION_FAILED');
    expect((await fromQuote(first.quoteId)).total).toBe(355_000);
    await save(paketId, 362_000, true);
    h.advance(60 * 60 * 1000);
    expect((await fromQuote(second.quoteId)).total).toBe(355_000);
    // Sold already, or none: the server lends no paket that is off the list.
    const sold = (await h.ownOps()).filter((op) => op.type === 'sales.sale_recorded').at(-1)!;
    await expectRefused(
      h.checkRule({
        ...sold,
        entityId: ids(),
        payload: { ...(sold.payload as object), saleNumber: 'J-K7Q-9999', quoteId: null },
      } as SignedOperation),
      'VALIDATION_FAILED',
    );
  });

  test('a quote is sold once: a second sale from it is at the list', async () => {
    const h = await harness(308);
    const s = await shop(h);
    const written = await writeQuote(h, s, h.cashierId);
    await setPrices(h, s.lcd, s.reseller, 450_000, 380_000);
    expect((await sell(h, s, written.quoteId, 850_000)).total).toBe(850_000);
    // The quote's prices went with its sale: the same goods again cost the list, 760.000 + 150.000.
    await expectRefused(sell(h, s, written.quoteId, 850_000), 'VALIDATION_FAILED');
    expect((await sell(h, s, written.quoteId, 910_000)).total).toBe(910_000);
    // Sold, it is no longer withdrawn: the screens never offer it, and the server refuses it.
    await expectRefused(
      h.sales('cancelQuote', { quoteId: written.quoteId, reason: 'Salah' }, h.cashierId),
      'INVALID_TRANSITION',
      'sales.refusal.quoteClosed',
    );
  });

  test('a cart its customer already paid by QR keeps the quote another sale used up', async () => {
    const h = await harness(320);
    const s = await shop(h);
    const written = await writeQuote(h, s, h.cashierId);
    const checkoutId = ids();
    const cart = {
      customerId: s.customerId,
      lines: [
        { itemId: s.lcd, qty: 2 },
        { itemId: s.glass, qty: 10 },
      ],
      quoteId: written.quoteId,
      checkoutId,
    };
    const opened = (await h.sales('openCheckout', cart, h.cashierId)) as { saleNumber: string };
    await setPrices(h, s.lcd, s.reseller, 450_000, 380_000);
    expect((await sell(h, s, written.quoteId, 850_000)).total).toBe(850_000);
    // Unpaid, it is judged at the list like any second sale.
    const ring = () => h.sales('recordSale', { ...cart, payments: [] }, h.cashierId);
    await expect(ring()).rejects.toBeInstanceOf(DomainError);
    await h.money(
      'receivePayments',
      {
        document: { kind: 'sales.sale', id: checkoutId, label: opened.saleNumber },
        payments: [{ account: 'cash', amount: 850_000 }],
      },
      h.cashierId,
    );
    await h.db
      .updateTable('moneyEntries')
      .set({ provider: 'xendit' })
      .where('documentId', '=', checkoutId)
      .execute();
    expect(await ring()).toMatchObject({ total: 850_000 });
  });

  test('a cart opened once the quote is sold takes the list, paid by QR or not', async () => {
    const h = await harness(322);
    const s = await shop(h);
    const written = await writeQuote(h, s, h.cashierId);
    await setPrices(h, s.lcd, s.reseller, 450_000, 380_000);
    await sell(h, s, written.quoteId, 850_000);
    h.advance(60_000);
    const cart = {
      customerId: s.customerId,
      lines: [
        { itemId: s.lcd, qty: 2 },
        { itemId: s.glass, qty: 10 },
      ],
      quoteId: written.quoteId,
      checkoutId: ids(),
    };
    expect(await h.sales('openCheckout', cart, h.cashierId)).toMatchObject({ total: 910_000 });
  });

  test('a second sale of a quote stands from a phone that had not heard of the first', async () => {
    const h = await harness(321);
    const s = await shop(h);
    const written = await writeQuote(h, s, h.cashierId);
    await setPrices(h, s.lcd, s.reseller, 450_000, 380_000);
    const [offline] = await h.attempt(async () => {
      await sell(h, s, written.quoteId, 850_000);
      return (await h.ownOps()).filter((op) => op.type === 'sales.sale_recorded');
    });
    const first = await sell(h, s, written.quoteId, 850_000);
    // Another device's sale, so under a number of its own.
    const second = {
      ...offline!,
      entityId: ids(),
      payload: {
        ...(offline!.payload as object),
        saleNumber: first.saleNumber.replace(/\d+$/, '9999'),
      },
    } as SignedOperation;
    const judged = (unheard: readonly string[]) =>
      h
        .checkRule(second, undefined, {
          unheard: (asked) => Promise.resolve(new Set(asked.filter((id) => unheard.includes(id)))),
        })
        .then(
          () => null,
          (error: unknown) => refusalKeyOf(error),
        );
    expect(await judged([])).toBe('sales.refusal.wrongPrice');
    expect(await judged([first.saleId])).toBeNull();
    // Its own second one it did know of.
    const own = await sell(h, s, written.quoteId, 910_000);
    expect(await judged([first.saleId])).toBe('sales.refusal.wrongPrice');
    expect(await judged([first.saleId, own.saleId])).toBeNull();
  });

  test('the second sale of a quote is read with the first until that one is cancelled', async () => {
    const h = await harness(323);
    const s = await shop(h);
    const written = await writeQuote(h, s, h.cashierId);
    const [offline] = await h.attempt(async () => {
      await sell(h, s, written.quoteId, 850_000);
      return (await h.ownOps()).filter((op) => op.type === 'sales.sale_recorded');
    });
    const first = await sell(h, s, written.quoteId, 850_000);
    const second = {
      ...offline!,
      id: ids(),
      deviceId: ids(),
      entityId: ids(),
      payload: {
        ...(offline!.payload as object),
        saleNumber: first.saleNumber.replace(/\d+$/, '9999'),
      },
    } as SignedOperation;
    await h.deliverPulled(second, 1);
    const read = async () =>
      (await h.salesQuery('quotesSoldTwice', { saleIds: [second.entityId] }, h.ownerId)).rows[0];
    expect(await read()).toMatchObject({
      saleId: second.entityId,
      customerName: 'Toko Maju',
      total: 850_000,
      cancelled: false,
      others: [{ saleNumber: first.saleNumber, total: 850_000 }],
    });
    expect(await quoteSoldTwice(h.db as never, second)).toBe(true);
    // A flag names two people at most.
    const third = { ...second, userId: ids() };
    expect(await quoteSellers(h.db as never, third)).toEqual([third.userId, h.cashierId]);
    await h.sales('cancelSale', { saleId: first.saleId, reason: 'Tercatat dua kali' }, h.ownerId);
    expect(await read()).toMatchObject({ cancelled: false, others: [] });
    expect(await quoteSoldTwice(h.db as never, second)).toBe(false);
  });

  test('one id is a sale or a quote, never both, so an approved discount is given once', async () => {
    const h = await harness(324);
    const s = await shop(h);
    const both = {
      customerId: s.customerId,
      lines: [
        { itemId: s.lcd, qty: 2 },
        { itemId: s.glass, qty: 10 },
      ],
    };
    const sold = await sell(h, s, null, 850_000);
    const quote = { ...both, validUntil: h.now() + DAY_MS };
    await expectRefused(
      h.sales('writeQuote', { ...quote, quoteId: sold.saleId }, h.cashierId),
      'VALIDATION_FAILED',
      'sales.refusal.quoteWrittenTwice',
    );
    const written = await writeQuote(h, s, h.cashierId);
    await expectRefused(
      h.sales('openCheckout', { ...both, checkoutId: written.quoteId }, h.cashierId),
      'VALIDATION_FAILED',
      'sales.refusal.saleRecordedTwice',
    );
  });

  test('a withdrawn quote lends nothing, and is withdrawn once', async () => {
    const h = await harness(304);
    const s = await shop(h);
    const written = await writeQuote(h, s, h.cashierId);
    await setPrices(h, s.glass, s.reseller, 25_000, 18_000);
    await h.sales('cancelQuote', { quoteId: written.quoteId, reason: 'Diganti' }, h.cashierId);
    expect((await quote(h, written.quoteId)).status).toBe('cancelled');
    await expectRefused(
      h.sales('cancelQuote', { quoteId: written.quoteId, reason: 'Lagi' }, h.cashierId),
      'VALIDATION_FAILED',
      'sales.refusal.quoteCancelled',
    );
    // At the list: 700.000 + 180.000.
    expect((await sell(h, s, written.quoteId, 880_000)).total).toBe(880_000);
  });

  test('a quote is never another customer’s, and its number is never minted twice', async () => {
    const h = await harness(305);
    const s = await shop(h);
    const written = await writeQuote(h, s, h.cashierId);
    await expectRefused(
      h.sales(
        'recordSale',
        {
          customerId: null,
          lines: [{ itemId: s.glass, qty: 1 }],
          payments: [{ account: 'cash', amount: 25_000 }],
          quoteId: written.quoteId,
        },
        h.cashierId,
      ),
      'VALIDATION_FAILED',
    );
    const op = (await h.ownOps()).find((one) => one.type === 'sales.quote_issued')!;
    const again = await h.checkRule({ ...op, entityId: ids() } as SignedOperation).then(
      () => null,
      (e: unknown) => refusalKeyOf(e) ?? String(e),
    );
    expect(again).toBe('sales.refusal.quoteNumberUsed');
    const twice = await h.checkRule(op).then(
      () => null,
      (e: unknown) => refusalKeyOf(e) ?? String(e),
    );
    expect(twice).toBe('sales.refusal.quoteWrittenTwice');
  });

  test('a quote’s discount carries to its sale, never more and never on fewer goods', async () => {
    const h = await harness(306);
    const s = await shop(h);
    // The counter may not discount; a Manajer within the limit may.
    await expectRefused(
      writeQuote(h, s, h.cashierId, { discount: { amount: 20_000, reason: 'Langganan' } }),
      'PERMISSION_DENIED',
      'sales.refusal.discountOverLimit',
    );
    const written = await writeQuote(h, s, h.managerId, {
      discount: { amount: 20_000, reason: 'Langganan' },
    });
    expect(written.total).toBe(830_000);
    // The counter rings it up with the quote's discount.
    await expectRefused(
      sell(h, s, written.quoteId, 820_000, { discount: { amount: 30_000, reason: 'Langganan' } }),
      'PERMISSION_DENIED',
      'sales.refusal.discountOverLimit',
    );
    await expectRefused(
      sell(h, s, written.quoteId, 330_000, {
        discount: { amount: 20_000, reason: 'Langganan' },
        lines: [{ itemId: s.lcd, qty: 1 }],
      }),
      'PERMISSION_DENIED',
      'sales.refusal.discountOverLimit',
    );
    const sold = await sell(h, s, written.quoteId, 830_000, {
      discount: { amount: 20_000, reason: 'Langganan' },
    });
    expect(sold.total).toBe(830_000);
  });

  test('more goods than quoted: the quoted ones at its prices, the rest at the list', async () => {
    const h = await harness(307);
    const s = await shop(h);
    const { quoteId } = (await h.sales(
      'writeQuote',
      {
        quoteId: ids(),
        customerId: s.customerId,
        lines: [{ itemId: s.lcd, qty: 1 }],
        validUntil: h.now() + DAY_MS,
      },
      h.cashierId,
    )) as { quoteId: string };
    await setPrices(h, s.lcd, s.reseller, 450_000, 380_000);
    await setPrices(h, s.glass, s.reseller, 25_000, 18_000);
    // LCD 350.000 from the quote, five glasses at 18.000.
    const sold = await sell(h, s, quoteId, 440_000, {
      lines: [
        { itemId: s.lcd, qty: 1 },
        { itemId: s.glass, qty: 5 },
      ],
    });
    expect(sold.total).toBe(440_000);
  });

  test('buying more than quoted keeps the quoted price for the quoted pieces', async () => {
    const h = await harness(312);
    const s = await shop(h);
    const { quoteId } = (await h.sales(
      'writeQuote',
      {
        quoteId: ids(),
        customerId: s.customerId,
        lines: [{ itemId: s.glass, qty: 2 }],
        validUntil: h.now() + DAY_MS,
      },
      h.cashierId,
    )) as { quoteId: string };
    const quoted = (await quote(h, quoteId)).lines[0]!.unitPrice;
    const dearer = quoted + 5_000;
    await setPrices(h, s.lcd, s.reseller, 450_000, 380_000);
    await setPrices(h, s.glass, s.reseller, dearer + 10_000, dearer);
    h.advance(60 * 60 * 1000);
    const buy = (count: number, amount: number) =>
      sell(h, s, quoteId, amount, {
        lines: [{ itemId: s.glass, qty: 5 }],
        pakets: [{ paketId: s.glass, count }],
      });
    // Never for more pieces than were quoted.
    await expectRefused(buy(3, 5 * dearer - 15_000), 'VALIDATION_FAILED');
    const sold = await buy(2, 2 * quoted + 3 * dearer);
    expect(sold.total).toBe(2 * quoted + 3 * dearer);
    // The dear ones come back first, then the quoted ones.
    const back = async (qty: number) =>
      (
        (await h.sales(
          'returnSale',
          {
            saleId: sold.saleId,
            reason: 'Kelebihan',
            lines: [{ itemId: s.glass, qty, damaged: false }],
          },
          h.ownerId,
        )) as { amount: number }
      ).amount;
    expect(await back(4)).toBe(3 * dearer + quoted);
    expect(await back(1)).toBe(quoted);
  });

  test('a paket is lent only as often as it was quoted', async () => {
    const h = await harness(311);
    const s = await shop(h);
    const items = [
      { itemId: s.lcd, qty: 1 },
      { itemId: s.glass, qty: 1 },
    ];
    const setPaket = async (paketId: string | null, price: number) =>
      (
        (await h.sales(
          'setPaket',
          { paketId, name: 'Paket LCD', items, price, archived: false },
          h.ownerId,
        )) as { paketId: string }
      ).paketId;
    const paketId = await setPaket(null, 355_000);
    const ask = async () =>
      (await h.sales(
        'writeQuote',
        {
          quoteId: ids(),
          customerId: s.customerId,
          lines: items,
          pakets: [{ paketId, count: 1 }],
          validUntil: h.now() + DAY_MS,
        },
        h.cashierId,
      )) as { quoteId: string };
    const [{ quoteId }, unsold] = [await ask(), await ask()];
    await setPrices(h, s.lcd, s.reseller, 450_000, 380_000);
    await setPaket(paketId, 390_000);
    h.advance(60 * 60 * 1000);
    const two = (amount: number) =>
      h.sales(
        'recordSale',
        {
          customerId: s.customerId,
          lines: items.map((line) => ({ ...line, qty: 2 })),
          pakets: [{ paketId, count: 2 }],
          payments: [{ account: 'cash', amount }],
          quoteId,
        },
        h.cashierId,
      ) as Promise<{ total: number }>;
    // Two at the quote's Rp 355.000 are refused; at the list they are Rp 390.000 each.
    await expectRefused(two(710_000), 'VALIDATION_FAILED');
    expect((await two(780_000)).total).toBe(780_000);
    // The server refuses the same cart from a phone that would charge the quote's price for both.
    const sold = (await h.ownOps()).filter((op) => op.type === 'sales.sale_recorded').at(-1)!;
    const payload = sold.payload as {
      saleNumber: string;
      lines: { itemId: string; unitPrice: number }[];
    };
    await expectRefused(
      h.checkRule({
        ...sold,
        entityId: ids(),
        payload: {
          ...payload,
          saleNumber: payload.saleNumber.replace(/\d+$/, '9998'),
          quoteId: unsold.quoteId,
          lines: payload.lines.map((line) =>
            line.itemId === s.lcd ? { ...line, unitPrice: 350_000 } : line,
          ),
        },
      } as SignedOperation),
      'VALIDATION_FAILED',
      'sales.refusal.wrongPrice',
    );
  });
});

describe('a DP on a quote', () => {
  const cash = (amount: number) => [{ account: 'cash', amount }];
  const downPay = (h: RepairHarness, quoteId: string, amount: number) =>
    h.sales('takeQuoteDownPayment', { quoteId, payments: cash(amount) }, h.cashierId) as Promise<{
      entryIds: string[];
    }>;
  const titipan = async (h: RepairHarness, customerId: string): Promise<number> =>
    (
      (await h.moneyQuery('customerDeposit', { customerId }, h.cashierId)).rows[0] as
        { left: number } | undefined
    )?.left ?? 0;
  const fromTitipan = (s: Shop, amount: number) => ({
    account: 'customer_deposits',
    amount,
    depositOf: s.customerId,
  });

  test('it waits on the quote as Titipan, and the sale made from it is paid from there', async () => {
    const h = await harness(320);
    const s = await shop(h);
    const { quoteId } = await writeQuote(h, s, h.cashierId);
    expect((await quote(h, quoteId)).downPaid).toBe(0);
    await downPay(h, quoteId, 200_000);
    await downPay(h, quoteId, 50_000);
    expect((await quote(h, quoteId)).downPaid).toBe(250_000);
    expect(await titipan(h, s.customerId)).toBe(250_000);

    await h.sales(
      'recordSale',
      {
        customerId: s.customerId,
        lines: [
          { itemId: s.lcd, qty: 2 },
          { itemId: s.glass, qty: 10 },
        ],
        discount: null,
        payments: [fromTitipan(s, 250_000), { account: 'cash', amount: 600_000 }],
        quoteId,
      },
      h.cashierId,
    );
    const sold = await quote(h, quoteId);
    expect([sold.status, sold.downPaid]).toEqual(['sold', 0]);
    expect(await titipan(h, s.customerId)).toBe(0);
  });

  test('withdrawn, also after its last day, the DP stays the customer’s Titipan', async () => {
    const h = await harness(321);
    const s = await shop(h);
    const { quoteId } = await writeQuote(h, s, h.cashierId, { days: 1 });
    await downPay(h, quoteId, 200_000);
    h.advance(3 * DAY_MS);
    const late = await quote(h, quoteId);
    expect([late.status, late.downPaid]).toEqual(['expired', 200_000]);
    await h.sales('cancelQuote', { quoteId, reason: 'Batal beli' }, h.cashierId);
    const gone = await quote(h, quoteId);
    expect([gone.status, gone.downPaid]).toEqual(['cancelled', 0]);
    expect(await titipan(h, s.customerId)).toBe(200_000);
  });

  test('a payment cancelled in Kas, or Titipan spent elsewhere, is no longer a DP on it', async () => {
    const h = await harness(322);
    const s = await shop(h);
    const { quoteId } = await writeQuote(h, s, h.cashierId);
    const wrong = await downPay(h, quoteId, 500_000);
    await downPay(h, quoteId, 100_000);
    await h.money(
      'voidPayment',
      { entryId: wrong.entryIds[0], reason: 'Salah ketik' },
      h.storeOwnerId,
    );
    expect((await quote(h, quoteId)).downPaid).toBe(100_000);
    // Two glasses at the Reseller price, taken from the same money.
    await h.sales(
      'recordSale',
      {
        customerId: s.customerId,
        lines: [{ itemId: s.glass, qty: 2 }],
        discount: null,
        payments: [fromTitipan(s, 30_000)],
        quoteId: null,
      },
      h.cashierId,
    );
    expect((await quote(h, quoteId)).downPaid).toBe(70_000);
  });

  test('Titipan left stands on one quote only, the oldest first', async () => {
    const h = await harness(324);
    const s = await shop(h);
    const first = await writeQuote(h, s, h.cashierId);
    h.advance(1_000);
    const second = await writeQuote(h, s, h.cashierId);
    await downPay(h, first.quoteId, 100_000);
    await downPay(h, second.quoteId, 200_000);
    await h.sales(
      'recordSale',
      {
        customerId: s.customerId,
        lines: [{ itemId: s.glass, qty: 10 }],
        payments: [fromTitipan(s, 150_000)],
      },
      h.cashierId,
    );
    const both = async () => [
      (await quote(h, first.quoteId)).downPaid,
      (await quote(h, second.quoteId)).downPaid,
    ];
    expect(await both()).toEqual([100_000, 50_000]);
    const listed = (await h.salesQuery('quotes', { now: h.now() }, h.cashierId)).rows as QuoteRow[];
    expect(listed.map((row) => row.downPaid)).toEqual([50_000, 100_000]);
    // Withdrawn, the first leaves its share to the other.
    await h.sales('cancelQuote', { quoteId: first.quoteId, reason: 'Batal beli' }, h.cashierId);
    expect(await both()).toEqual([0, 150_000]);
  });

  test('a DP above the quote leaves nothing to pay on its paper and message', () => {
    initI18n({ locale: 'id' });
    registerSalesCatalog({ id: idCatalog, en: enCatalog });
    const paper = {
      quoteNumber: 'P-K7Q-0001',
      writtenAt: 0,
      validUntil: DAY_MS,
      writtenByName: null,
      customerName: 'Toko Maju',
      customerPhone: null,
      lines: [{ name: 'Kaca', qty: 1, unitPrice: 50_000 }],
      total: 50_000,
      downPaid: 80_000,
      discount: 0,
      pakets: [],
      note: null,
      payTo: [],
    };
    expect(quoteLeft(paper)).toBe(0);
    expect(quoteMessage(paper, 'Bolusi')).toMatch(/Sisa pembayaran: Rp\s0\n/);
  });

  test('only payments on the buyer’s own Titipan count, each for one quote', async () => {
    const h = await harness(323);
    const s = await shop(h);
    const { quoteId } = await writeQuote(h, s, h.cashierId);
    const { entryIds } = await downPay(h, quoteId, 200_000);
    const linked = (await h.ownOps()).filter((op) => op.type === 'sales.quote_down_paid').at(-1)!;
    const naming = (ids: readonly string[], entityId = quoteId) =>
      h.checkRule({
        ...linked,
        entityId,
        payload: { entryIds: ids },
      } as unknown as SignedOperation);
    const other = await writeQuote(h, s, h.cashierId);
    await expectRefused(
      naming(entryIds, other.quoteId),
      'VALIDATION_FAILED',
      'sales.refusal.downPaymentNotTheirs',
    );

    const { customerId } = (await h.sales(
      'addSaleCustomer',
      { name: 'Orang Lain', phone: '081299998888' },
      h.cashierId,
    )) as { customerId: string };
    await h.money(
      'receivePayments',
      { document: depositDocument(customerId), payments: cash(90_000) },
      h.cashierId,
    );
    const theirs = (await h.ownOps())
      .filter((op) => op.type === 'money.payment_received')
      .at(-1)!.entityId;
    for (const ids of [[theirs], [theirs, entryIds[0]!]]) {
      await expectRefused(naming(ids), 'VALIDATION_FAILED', 'sales.refusal.downPaymentNotTheirs');
    }
    await h.money(
      'receivePayments',
      { document: depositDocument(s.customerId), payments: cash(40_000) },
      h.cashierId,
    );
    const own = (await h.ownOps())
      .filter((op) => op.type === 'money.payment_received')
      .at(-1)!.entityId;
    await expectRefused(
      naming([own, own]),
      'VALIDATION_FAILED',
      'sales.refusal.downPaymentNotTheirs',
    );
    await naming([own]);
    await expectRefused(naming([own], ids()), 'ENTITY_NOT_FOUND', 'sales.refusal.quoteNotFound');
  });
});

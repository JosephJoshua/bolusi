// "Paket": a few items sold together at one price (product-scope.md, "POS: selling goods"). The
// owner sets it for the business; a cart holding its items gets its saving off the total, and the
// server checks the paket as it stood, its items and its saving again.
import { afterEach, describe, expect, test } from 'vitest';

import { DomainError, refusalKeyOf } from '@bolusi/core';
import type { SignedOperation } from '@bolusi/schemas';

import { itemDetails, type ItemDetailRow } from '../src/inventory/queries.js';
import {
  applyPakets,
  lentByQuote,
  linesHoldPakets,
  paketApplied,
  paketSaving,
  withQuoted,
} from '../src/sales/paket.js';
import type { PaketRow, SaleRow } from '../src/sales/queries.js';
import { openRepairHarness, type RepairHarness } from './support/repair-harness.js';

const open: RepairHarness[] = [];
afterEach(async () => {
  for (const h of open.splice(0)) await h.close();
});

async function harness(seed: number): Promise<RepairHarness> {
  const h = await openRepairHarness(seed);
  open.push(h);
  return h;
}

async function expectRefused(p: Promise<unknown>, code: string): Promise<void> {
  const err = await p.then(
    () => new Error(`expected ${code}, but the call resolved`),
    (e: unknown) => e,
  );
  expect(err).toBeInstanceOf(DomainError);
  expect((err as DomainError).code).toBe(code);
}

interface Shop {
  readonly reseller: string;
  readonly glass: string;
  readonly softcase: string;
  readonly charger: string;
}

/** Glass Rp 25.000 (Reseller 15.000), softcase Rp 35.000 (Reseller 20.000), charger Rp 120.000. */
async function shop(h: RepairHarness): Promise<Shop> {
  const { categoryIds } = (await h.sales(
    'setPriceCategories',
    {
      basis: null,
      umum: { name: 'Umum', bonLimit: 0 },
      others: [{ name: 'Reseller', bonLimit: 500_000 }],
    },
    h.ownerId,
  )) as { categoryIds: string[] };
  const reseller = categoryIds[0]!;
  const add = async (name: string, umum: number, resellerPrice: number | null) => {
    const { itemId } = (await h.runInventory(
      'addItem',
      { name, code: null, fits: [] },
      h.storeOwnerId,
    )) as { itemId: string };
    await h.runInventory('countStock', { counts: [{ itemId, counted: 10 }] }, h.storeOwnerId);
    await h.sales(
      'setPrices',
      {
        itemId,
        prices: [
          { categoryId: h.tenantId, price: umum },
          ...(resellerPrice === null ? [] : [{ categoryId: reseller, price: resellerPrice }]),
        ],
      },
      h.ownerId,
    );
    return itemId;
  };
  return {
    reseller,
    glass: await add('Tempered glass 9D iPhone 13', 25_000, 15_000),
    softcase: await add('Softcase iPhone 13', 35_000, 20_000),
    charger: await add('Charger Samsung 25W', 120_000, null),
  };
}

/** "Paket iPhone 13": a glass and a softcase for Rp 50.000 (Rp 10.000 off at Umum). */
async function paket(h: RepairHarness, s: Shop): Promise<string> {
  const { paketId } = (await h.sales(
    'setPaket',
    {
      paketId: null,
      name: 'Paket iPhone 13',
      items: [
        { itemId: s.glass, qty: 1 },
        { itemId: s.softcase, qty: 1 },
      ],
      price: 50_000,
    },
    h.ownerId,
  )) as { paketId: string };
  return paketId;
}

async function ops(h: RepairHarness, type: string): Promise<SignedOperation[]> {
  return (await h.ownOps()).filter((op) => op.type === type);
}

function withPayload(op: SignedOperation, patch: Record<string, unknown>): SignedOperation {
  return { ...op, payload: { ...(op.payload as object), ...patch } } as SignedOperation;
}

describe('pakets on a cart', () => {
  const items = [
    { itemId: 'glass', qty: 1 },
    { itemId: 'case', qty: 1 },
  ];
  const twoGlass = {
    id: 'p2',
    name: 'Dua glass',
    items: [{ itemId: 'glass', qty: 2 }],
    price: 40_000,
  };
  const set = { id: 'p1', name: 'Paket', items, price: 50_000 };

  test('a paket saves what its items cost alone less its price, and is not offered above it', () => {
    const prices = new Map([
      ['glass', 25_000],
      ['case', 35_000],
    ]);
    expect(paketSaving(set, (id) => prices.get(id) ?? null)).toBe(10_000);
    expect(paketSaving({ ...set, price: 70_000 }, (id) => prices.get(id) ?? null)).toBeNull();
    expect(paketSaving(set, () => null)).toBeNull();
  });

  test('the cart makes up each paket as often as its items allow, the larger saving first', () => {
    const lines = [
      { itemId: 'glass', qty: 3, unitPrice: 25_000 },
      { itemId: 'case', qty: 2, unitPrice: 35_000 },
    ];
    // Two glass for 40.000 saves 10.000 a time, like the set: the id breaks the tie.
    expect(applyPakets(lines, [set, twoGlass])).toEqual([
      { paketId: 'p1', name: 'Paket', count: 2, saving: 10_000 },
    ]);
    expect(applyPakets(lines, [{ ...twoGlass, price: 30_000 }, set])).toEqual([
      { paketId: 'p2', name: 'Dua glass', count: 1, saving: 20_000 },
      { paketId: 'p1', name: 'Paket', count: 1, saving: 10_000 },
    ]);
    expect(applyPakets([{ itemId: 'glass', qty: 1, unitPrice: 25_000 }], [set])).toEqual([]);
    expect(linesHoldPakets(lines, [{ items, count: 2 }])).toBe(true);
    expect(linesHoldPakets(lines, [{ items, count: 3 }])).toBe(false);
  });
});

describe('Paket at the counter', () => {
  test('only the owner sets a paket; the counter reads it with each item and its stock', async () => {
    const h = await harness(91);
    const s = await shop(h);
    await expectRefused(
      h.sales(
        'setPaket',
        {
          paketId: null,
          name: 'Paket',
          items: [{ itemId: s.glass, qty: 2 }],
          price: 40_000,
        },
        h.cashierId,
      ),
      'PERMISSION_DENIED',
    );
    const paketId = await paket(h, s);
    const rows = (await h.salesQuery('pakets', {}, h.cashierId)).rows as PaketRow[];
    expect(rows).toEqual([
      {
        id: paketId,
        name: 'Paket iPhone 13',
        price: 50_000,
        archived: false,
        items: [
          { itemId: s.glass, qty: 1, name: 'Tempered glass 9D iPhone 13', onHand: 10 },
          { itemId: s.softcase, qty: 1, name: 'Softcase iPhone 13', onHand: 10 },
        ],
      },
    ]);
  });

  test('a sale with a paket takes its saving off the total and keeps it on the sale', async () => {
    const h = await harness(92);
    const s = await shop(h);
    const paketId = await paket(h, s);
    const sold = (await h.sales(
      'recordSale',
      {
        customerId: null,
        lines: [
          { itemId: s.glass, qty: 2 },
          { itemId: s.softcase, qty: 1 },
          { itemId: s.charger, qty: 1 },
        ],
        payments: [{ account: 'cash', amount: 195_000 }],
        pakets: [{ paketId, count: 1 }],
      },
      h.cashierId,
    )) as { saleId: string; total: number };
    // Two glass, a softcase and a charger: 205.000, less 10.000 for one paket.
    expect(sold.total).toBe(195_000);
    const row = (await h.salesQuery('sale', { saleId: sold.saleId }, h.cashierId))
      .rows[0] as SaleRow;
    expect(row.pakets).toEqual([
      {
        paketId,
        name: 'Paket iPhone 13',
        count: 1,
        saving: 10_000,
        items: [
          { itemId: s.glass, qty: 1 },
          { itemId: s.softcase, qty: 1 },
        ],
      },
    ]);
    expect(row.total).toBe(195_000);
  });

  test('a return that breaks a paket takes its saving back, on the phone and the server', async () => {
    const h = await harness(96);
    const s = await shop(h);
    const paketId = await paket(h, s);
    const sold = (await h.sales(
      'recordSale',
      {
        customerId: null,
        lines: [
          { itemId: s.glass, qty: 2 },
          { itemId: s.softcase, qty: 1 },
        ],
        payments: [{ account: 'cash', amount: 75_000 }],
        pakets: [{ paketId, count: 1 }],
      },
      h.cashierId,
    )) as { saleId: string; total: number };
    // Two glass and a softcase, 85.000, less 10.000 for the paket.
    expect(sold.total).toBe(75_000);
    const giveBack = (lines: { itemId: string; qty: number }[]) =>
      h.sales(
        'returnSale',
        {
          saleId: sold.saleId,
          reason: 'Tidak jadi',
          lines: lines.map((line) => ({ ...line, damaged: false })),
        },
        h.storeOwnerId,
      ) as Promise<{ amount: number }>;
    // The softcase back: the two glasses kept cost 50.000 at their price, not a share of 75.000.
    expect((await giveBack([{ itemId: s.softcase, qty: 1 }])).amount).toBe(25_000);
    const [returned] = await ops(h, 'sales.sale_returned');
    // A share of the total (30.882) is refused: the server works the paket out too.
    const refusal = await h
      .checkRule(
        withPayload(
          { ...returned!, entityId: '0191e000-0000-7000-8000-0000000000ae' } as SignedOperation,
          { lines: [{ itemId: s.glass, qty: 1, damaged: false }], amount: 30_000 },
        ),
      )
      .then(
        () => null,
        (e: unknown) => refusalKeyOf(e) ?? String(e),
      );
    expect(refusal).toBe('sales.refusal.wrongReturnAmount');
    // The glasses back after it: what is left of the 75.000, exactly.
    expect((await giveBack([{ itemId: s.glass, qty: 2 }])).amount).toBe(50_000);
  });

  test('the counter cannot claim a paket the cart does not hold, or one above its prices', async () => {
    const h = await harness(93);
    const s = await shop(h);
    const paketId = await paket(h, s);
    await expectRefused(
      h.sales(
        'recordSale',
        {
          customerId: null,
          lines: [{ itemId: s.glass, qty: 1 }],
          payments: [{ account: 'cash', amount: 15_000 }],
          pakets: [{ paketId, count: 1 }],
        },
        h.cashierId,
      ),
      'VALIDATION_FAILED',
    );
    // Reseller pays 15.000 + 20.000 = 35.000 for the two alone: the paket is not offered.
    const { customerId } = (await h.sales(
      'addSaleCustomer',
      { name: 'Toko Maju', phone: '081234567890' },
      h.cashierId,
    )) as { customerId: string };
    await h.sales('setCustomerCategory', { customerId, categoryId: s.reseller }, h.ownerId);
    await expectRefused(
      h.sales(
        'recordSale',
        {
          customerId,
          lines: [
            { itemId: s.glass, qty: 1 },
            { itemId: s.softcase, qty: 1 },
          ],
          payments: [{ account: 'cash', amount: 50_000 }],
          pakets: [{ paketId, count: 1 }],
        },
        h.cashierId,
      ),
      'VALIDATION_FAILED',
    );
  });

  test('the server refuses a wrong saving, a missing item and a paket taken off the list', async () => {
    const h = await harness(94);
    const s = await shop(h);
    const paketId = await paket(h, s);
    await h.sales(
      'recordSale',
      {
        customerId: null,
        lines: [
          { itemId: s.glass, qty: 1 },
          { itemId: s.softcase, qty: 1 },
        ],
        payments: [{ account: 'cash', amount: 50_000 }],
        pakets: [{ paketId, count: 1 }],
      },
      h.cashierId,
    );
    const [recorded] = await ops(h, 'sales.sale_recorded');
    const fresh = (patch: Record<string, unknown>) =>
      withPayload(
        { ...recorded!, entityId: '0191e000-0000-7000-8000-0000000000ad' } as SignedOperation,
        {
          saleNumber: (recorded!.payload as { saleNumber: string }).saleNumber.replace(
            /0001$/,
            '0009',
          ),
          ...patch,
        },
      );
    const refusal = (op: SignedOperation) =>
      h.checkRule(op).then(
        () => null,
        (e: unknown) => refusalKeyOf(e) ?? String(e),
      );
    expect(await refusal(fresh({}))).toBeNull();
    expect(
      await refusal(
        fresh({
          pakets: [{ paketId, name: 'Paket iPhone 13', count: 1, saving: 30_000 }],
          total: 30_000,
        }),
      ),
    ).toBe('sales.refusal.wrongPaket');
    expect(
      await refusal(
        fresh({
          pakets: [{ paketId, name: 'Paket iPhone 13', count: 2, saving: 10_000 }],
          total: 40_000,
        }),
      ),
    ).toBe('sales.refusal.wrongPaket');
    // Without the paket the sale must charge the items' full prices.
    expect(await refusal(fresh({ pakets: [] }))).toBe('sales.refusal.wrongTotal');
    expect(await refusal(fresh({ pakets: [], total: 60_000 }))).toBeNull();

    await h.sales(
      'setPaket',
      {
        paketId,
        name: 'Paket iPhone 13',
        items: [
          { itemId: s.glass, qty: 1 },
          { itemId: s.softcase, qty: 1 },
        ],
        price: 50_000,
        archived: true,
      },
      h.ownerId,
    );
    expect((await h.salesQuery('pakets', {}, h.cashierId)).rows).toEqual([]);
    const later = { ...fresh({}), timestamp: fresh({}).timestamp + 3_600_000 } as SignedOperation;
    expect(await refusal(later)).toBe('sales.refusal.wrongPaket');
    // A phone offline since before it was taken off the list still sold it as it knew it.
    expect(
      await h.checkRule(later, undefined, { deviceSyncedAt: recorded!.timestamp }).then(
        () => null,
        (e: unknown) => refusalKeyOf(e),
      ),
    ).toBeNull();
    // Under another name, never: the receipt prints the name the owner gave it.
    expect(
      await refusal(
        fresh({ pakets: [{ paketId, name: 'Paket gratis', count: 1, saving: 10_000 }] }),
      ),
    ).toBe('sales.refusal.wrongPaket');
  });

  test('a paket is taken off the list even once one of its items is', async () => {
    const h = await harness(96);
    const s = await shop(h);
    const paketId = await paket(h, s);
    const glass = (await h.queryInventory('getItem', { itemId: s.glass }, h.ownerId))
      .rows[0] as unknown as ItemDetailRow;
    await h.runInventory(
      'editItem',
      { itemId: s.glass, archived: true, ...itemDetails(glass) },
      h.storeOwnerId,
    );
    await h.sales(
      'setPaket',
      {
        paketId,
        name: 'Paket iPhone 13',
        items: [
          { itemId: s.glass, qty: 1 },
          { itemId: s.softcase, qty: 1 },
        ],
        price: 50_000,
        archived: true,
      },
      h.ownerId,
    );
    expect((await h.salesQuery('pakets', {}, h.cashierId)).rows).toEqual([]);
  });

  test('a paket names only items on the business list', async () => {
    const h = await harness(95);
    const s = await shop(h);
    await paket(h, s);
    const [set] = await ops(h, 'sales.paket_set');
    const unknown = withPayload(set!, {
      items: [
        { itemId: s.glass, qty: 1 },
        { itemId: '0191e000-0000-7000-8000-0000000000ae', qty: 1 },
      ],
    });
    expect(
      await h.checkRule(unknown).then(
        () => null,
        (e: unknown) => refusalKeyOf(e),
      ),
    ).toBe('sales.refusal.wrongPaket');
  });
});

describe('a cart with more of an item than its quote', () => {
  // Quoted ten cases at 40.000 and one "Set" of a case and a glass (25.000) for 60.000 in it.
  const items = [
    { itemId: 'case', qty: 1 },
    { itemId: 'glass', qty: 1 },
  ];
  const quote = {
    lines: [
      { itemId: 'case', name: 'Softcase', qty: 10, unitPrice: 40_000 },
      { itemId: 'glass', name: 'Glass', qty: 1, unitPrice: 25_000 },
    ],
    pakets: [{ paketId: 'set', name: 'Set', count: 1, saving: 5_000, items }],
  };
  // The case is 50.000 by now.
  const cart = (cases: number, glasses: number) => [
    { itemId: 'case', qty: cases, unitPrice: 50_000 },
    { itemId: 'glass', qty: glasses, unitPrice: 25_000 },
  ];

  test('the quoted pieces keep their price, the rest are at the list', () => {
    const lent = lentByQuote(quote, cart(12, 1));
    expect([...lent.prices]).toEqual([['glass', 25_000]]);
    expect(applyPakets(cart(12, 1), lent.pakets)).toEqual([
      { paketId: 'set', name: 'Set', count: 1, saving: 15_000 },
      { paketId: 'case', name: 'Softcase', count: 9, saving: 10_000 },
    ]);
    // Within the quote its price is simply the price.
    expect(lentByQuote(quote, cart(10, 1)).prices.get('case')).toBe(40_000);
    // Cheaper on the list than it was quoted: the list it is.
    expect(applyPakets([{ itemId: 'case', qty: 12, unitPrice: 35_000 }], lent.pakets)).toEqual([]);
  });

  test('its paket holds as often as quoted, unless the list has a better one for all', () => {
    const lines = cart(12, 4);
    const { pakets } = lentByQuote(quote, lines);
    const priceOf = (itemId: string) => lines.find((one) => one.itemId === itemId)!.unitPrice;
    const listed = (price: number) =>
      withQuoted([{ id: 'set', name: 'Set', items, price }], pakets);
    const dear = listed(74_000);
    expect(applyPakets(lines, dear)[0]).toMatchObject({ count: 1, saving: 15_000 });
    expect(paketApplied(dear, { paketId: 'set', count: 1 }, priceOf)?.price).toBe(60_000);
    const good = listed(64_000);
    expect(applyPakets(lines, good)[0]).toMatchObject({ count: 4, saving: 11_000 });
    expect(paketApplied(good, { paketId: 'set', count: 4 }, priceOf)?.price).toBe(64_000);
  });
});

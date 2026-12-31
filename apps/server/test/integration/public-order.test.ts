// /v1/public/order/:code: a reseller's order page reads the store's goods at their price category
// by the code of their order link, with no token, on real PostgreSQL; their order and their "Setuju"
// are recorded as the store's own records, signed by the business's system device and judged by
// the same rules. Only what the reseller is offered comes back.
import { type DB, type ForTenant, type TenantDb } from '@bolusi/db-server';
import { createTestDatabase } from '@bolusi/db-server/testing';
import { formatTicketNumber } from '@bolusi/modules/repair';
import { displayOrderCode, orderCodeFor } from '@bolusi/modules/sales';
import { zPublicOrderPage } from '@bolusi/schemas';
import { ChainBuilder, makeWorld, type ChainWorld, type OpSpec } from '@bolusi/test-support';
import { sql, type Kysely } from 'kysely';
import { afterEach, beforeEach, expect, inject, test } from 'vitest';

import { createApp } from '../../src/app.js';
import type { AuthDirectory } from '../../src/auth/directory.js';
import { resolveDeps, SERVER_MODULES } from '../../src/deps.js';
import { serverCryptoPort } from '../../src/oplog/crypto.js';
import { processPushBatch } from '../../src/oplog/pipeline.js';
import type { SystemSigner } from '../../src/oplog/system-op.js';
import { InMemoryRateLimitStore } from '../../src/middleware/rate-limit.js';
import { PUBLIC_ORDERS_PER_LINK_PER_MINUTE } from '../../src/routes/public-order.js';
import { readError } from '../helpers/http.js';
import { grantRole, provenIdentity, seedDevice, seedUser, seedWorld } from './oplog/helpers.js';

const NOW = 1_726_100_000_000;
const NONCE = 'fedcba9876543210'.repeat(2);
const BASE = 'http://srv.test/v1/public/order';

let db: Kysely<DB>;
let appForTenant: ForTenant;
let closeDb: (() => Promise<void>) | undefined;

function forTenantOn(handle: Kysely<DB>): ForTenant {
  return <T>(tenantId: string, fn: (tdb: TenantDb) => Promise<T>) =>
    handle.transaction().execute(async (trx) => {
      await sql`SET LOCAL ROLE bolusi_app`.execute(trx);
      await sql`SELECT set_config('app.tenant_id', ${tenantId}, true)`.execute(trx);
      return fn(trx);
    });
}

beforeEach(async () => {
  const handle = await createTestDatabase(
    {
      maintenanceUri: inject('pgMaintenanceUri'),
      baseUri: inject('pgBaseUri'),
      owner: inject('pgOwner'),
    },
    expect.getState().testPath,
  );
  db = handle.db;
  closeDb = handle.close;
  appForTenant = forTenantOn(db);
}, 120_000);

afterEach(async () => {
  await closeDb?.();
  closeDb = undefined;
});

const idsOf =
  (seed: number) =>
  (n: number): string =>
    `01920000-0000-7000-8${(seed % 4096).toString(16).padStart(3, '0')}-0000000e${n.toString(16).padStart(4, '0')}`;

/** Only the order link lookup is reachable without a token; the rest would be a wiring bug here. */
const directory: AuthDirectory = {
  findDeviceByTokenHash: () => Promise.reject(new Error('no tokens in this suite')),
  findControlSessionByTokenHash: () => Promise.reject(new Error('no tokens in this suite')),
  findLoginCredential: () => Promise.reject(new Error('no tokens in this suite')),
  findUnpaidQrisCharges: () => Promise.resolve([]),
  findEveningTenants: () => Promise.resolve([]),
  findReportLink: () => Promise.resolve(undefined),
  findStatusLink: () => Promise.resolve(undefined),
  findBookingLink: () => Promise.resolve(undefined),
  async findOrderLink(code) {
    const { rows } = await sql<{
      tenantId: string;
      storeId: string;
      customerId: string;
    }>`SELECT * FROM public_find_order_link(${code})`.execute(db);
    return rows.length === 1 ? rows[0] : undefined;
  },
};

interface Shop {
  readonly world: ChainWorld;
  readonly builder: ChainBuilder;
  readonly code: string;
  readonly id: (n: number) => string;
  readonly customer: string;
  readonly category: string;
  readonly lcd: string;
  readonly batre: string;
  readonly kabel: string;
  readonly quote: string;
}

/** Push specs from the store's own phone; every one must be accepted unless `expectAll` is false. */
async function push(shop: Pick<Shop, 'world' | 'builder'>, specs: OpSpec[], genesis = false) {
  const ops = [
    ...(genesis ? [shop.builder.genesis()] : []),
    ...specs.map((spec) => shop.builder.append(spec)),
  ];
  const deps = resolveDeps({ forTenant: appForTenant, now: () => NOW });
  return processPushBatch(
    {
      forTenant: deps.forTenant,
      crypto: deps.serverCrypto,
      now: deps.now,
      newId: deps.newOpLogId,
      registry: deps.opRegistry,
      projections: deps.projections,
    },
    await provenIdentity(db, shop.world),
    ops,
  );
}

/**
 * A Gudang with a Reseller customer whose order link is on: an LCD in stock, a battery sold out, a
 * cable never held here, and a penawaran waiting for the customer.
 */
async function openShop(seed: number): Promise<Shop> {
  const id = idsOf(seed);
  const world = makeWorld(seed, serverCryptoPort);
  const builder = new ChainBuilder(world, serverCryptoPort);
  await seedWorld(db, world);
  await grantRole(db, {
    tenantId: world.tenantId,
    userId: world.userId,
    roleId: id(seed),
    roleName: 'store_owner',
    permissionIds: SERVER_MODULES.flatMap((module) => Object.keys(module.permissions ?? {})),
  });
  const customer = id(1);
  const [lcd, batre, kabel, category, quote] = [id(0x10), id(0x11), id(0x12), id(0x20), id(0x30)];
  const reseller = id(0x900);
  const code = orderCodeFor(
    { tenantId: world.tenantId, storeId: world.storeId, customerId: customer },
    NONCE,
    (data) => serverCryptoPort.sha256(data),
  );
  const item = (itemId: string, name: string): OpSpec => ({
    type: 'inventory.item_added',
    entityType: 'inventory_item',
    entityId: itemId,
    storeId: null,
    payload: {
      name,
      nameAuto: false,
      code: null,
      barcode: null,
      categoryId: category,
      values: {},
      tags: [],
      fits: [],
    },
  });
  const prices = (itemId: string, umum: number, forReseller: number): OpSpec => ({
    type: 'sales.prices_set',
    entityType: 'sales_prices',
    entityId: itemId,
    storeId: null,
    payload: {
      prices: [
        { categoryId: world.tenantId, price: umum },
        { categoryId: reseller, price: forReseller },
      ],
    },
  });
  const count = (n: number, itemId: string, counted: number, expected: number): OpSpec => ({
    type: 'inventory.stock_counted',
    entityType: 'inventory_movement',
    entityId: id(0x40 + n),
    payload: { itemId, counted, expected, note: counted < expected ? 'Terjual habis' : null },
  });
  const shop = { world, builder, code, id, customer, category, lcd, batre, kabel, quote };
  const result = await push(
    shop,
    [
      {
        type: 'repair.store_print_settings_changed',
        entityType: 'repair_store_print_settings',
        entityId: world.storeId,
        payload: {
          name: 'Gudang Jakarta',
          address: 'Jl. Mangga Dua No. 8',
          phone: '0812-4800-1234',
          logo: null,
          logoOnDotMatrix: false,
          intakeTerms: null,
          handoverTerms: null,
        },
      },
      {
        type: 'repair.customer_registered',
        entityType: 'repair_customer',
        entityId: customer,
        payload: { name: 'Konter Maju Jaya', phone: '081234567890' },
      },
      {
        type: 'sales.price_categories_set',
        entityType: 'sales_price_categories',
        entityId: world.tenantId,
        storeId: null,
        schemaVersion: 2,
        payload: {
          basis: null,
          umum: { name: 'Umum', bonLimit: 0 },
          others: [{ id: reseller, name: 'Reseller', bonLimit: 500_000 }],
        },
      },
      {
        type: 'sales.customer_category_set',
        entityType: 'sales_customer',
        entityId: customer,
        payload: { categoryId: reseller },
      },
      {
        type: 'inventory.category_added',
        entityType: 'inventory_category',
        entityId: category,
        storeId: null,
        payload: { name: 'LCD', isPart: true, fields: [], nameFormat: 'LCD' },
      },
      item(lcd, 'LCD Samsung A14'),
      item(batre, 'Baterai Oppo A5s'),
      item(kabel, 'Kabel data Type-C'),
      prices(lcd, 450_000, 400_000),
      prices(batre, 150_000, 120_000),
      prices(kabel, 25_000, 20_000),
      count(1, lcd, 5, 0),
      count(2, batre, 2, 0),
      count(3, batre, 0, 2),
      {
        type: 'sales.order_link_set',
        entityType: 'sales_order_link',
        entityId: customer,
        payload: { nonce: NONCE, code },
      },
      {
        type: 'sales.quote_issued',
        entityType: 'sales_quote',
        entityId: quote,
        payload: {
          quoteNumber: `P-${formatTicketNumber(world.deviceId, 1)}`,
          customerId: customer,
          categoryId: reseller,
          lines: [{ itemId: lcd, name: 'LCD Samsung A14', qty: 10, unitPrice: 400_000 }],
          discount: null,
          pakets: [],
          total: 4_000_000,
          validUntil: NOW + 7 * 86_400_000,
          note: 'Harga minggu ini',
        },
      },
    ],
    true,
  );
  expect(result.results.filter((r) => r.status !== 'accepted')).toEqual([]);
  return shop;
}

/** The business's system actor and device, as provisioning makes them; returns their signer. */
async function seedSystem(world: ChainWorld, seed: number): Promise<SystemSigner> {
  const system: ChainWorld = {
    ...makeWorld(seed + 500, serverCryptoPort),
    tenantId: world.tenantId,
    storeId: world.storeId,
  };
  await seedUser(db, world.tenantId, system.userId);
  await db.updateTable('users').set({ isSystem: true }).where('id', '=', system.userId).execute();
  await seedDevice(db, system, { deviceKind: 'system' });
  return (hash) => serverCryptoPort.sign(hash, system.secretKey);
}

function app(sign?: SystemSigner, perIpStore = new InMemoryRateLimitStore()) {
  const dispatched: (() => Promise<void>)[] = [];
  const server = createApp({
    forTenant: appForTenant,
    authDirectory: directory,
    now: () => NOW,
    perIpStore,
    clientIp: () => '203.0.113.7',
    ...(sign === undefined ? {} : { systemKeyStore: { getSystemSigner: () => sign } }),
    deliveryDispatcher: {
      dispatch: (run: () => Promise<void>) => void dispatched.push(run),
      flush: () => Promise.resolve(),
    },
  });
  return { server, dispatched };
}

const post = (server: ReturnType<typeof app>['server'], path: string, body?: unknown) =>
  server.request(`${BASE}/${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: body === undefined ? null : JSON.stringify(body),
  });

test('the link shows the reseller the store’s goods at their price and their penawaran, no token', async () => {
  const shop = await openShop(5101);

  const res = await app().server.request(`${BASE}/${shop.code}`);

  expect(res.status).toBe(200);
  expect(res.headers.get('cache-control')).toBe('no-store');
  expect(res.headers.get('x-robots-tag')).toBe('noindex');
  const body: unknown = await res.json();
  const page = zPublicOrderPage.parse(body);
  expect(page.store).toEqual({
    name: 'Gudang Jakarta',
    address: 'Jl. Mangga Dua No. 8',
    phone: '0812-4800-1234',
  });
  expect(page.customerName).toBe('Konter Maju Jaya');
  // Only goods this store holds or held, at the Reseller price; the cable never came here.
  expect(page.items).toEqual([
    { id: shop.batre, name: 'Baterai Oppo A5s', group: 'LCD', price: 120_000, available: false },
    { id: shop.lcd, name: 'LCD Samsung A14', group: 'LCD', price: 400_000, available: true },
  ]);
  expect(page.quotes).toEqual([
    expect.objectContaining({
      id: shop.quote,
      fromLink: false,
      step: 'needsYou',
      total: 4_000_000,
      note: 'Harga minggu ini',
      lines: [{ name: 'LCD Samsung A14', qty: 10, unitPrice: 400_000 }],
    }),
  ]);
  // Never how many are on the shelf, nor the Umum price.
  const text = JSON.stringify(body);
  expect(text).not.toContain('450000');
  expect(text).not.toContain('"onHand"');
});

test('goods with no price of the reseller’s own come at the rule for their category', async () => {
  const shop = await openShop(5110);
  const reseller = shop.id(0x900);
  const pushed = await push(shop, [
    {
      type: 'sales.price_rules_set',
      entityType: 'sales_price_rule',
      entityId: shop.world.tenantId,
      storeId: null,
      payload: { rules: [{ categoryId: reseller, percent: 50 }] },
    },
    {
      type: 'sales.price_rules_set',
      entityType: 'sales_price_rule',
      entityId: shop.category,
      storeId: null,
      payload: { rules: [{ categoryId: reseller, percent: 10 }] },
    },
    {
      type: 'sales.prices_set',
      entityType: 'sales_prices',
      entityId: shop.batre,
      storeId: null,
      payload: { prices: [{ categoryId: reseller, price: null }] },
    },
  ]);
  expect(pushed.results.map((r) => r.status)).toEqual(['accepted', 'accepted', 'accepted']);
  const page = zPublicOrderPage.parse(
    await (await app().server.request(`${BASE}/${shop.code}`)).json(),
  );
  // Rp 150.000 less 10%; the LCD keeps the Reseller price of its own.
  expect(page.items.map((one) => one.price)).toEqual([135_000, 400_000]);
});

test('a code typed from paper reads, an unknown one is not found', async () => {
  const shop = await openShop(5102);
  const { server } = app();

  const typed = await server.request(`${BASE}/${displayOrderCode(shop.code).toLowerCase()}`);
  expect(typed.status).toBe(200);
  expect((await server.request(`${BASE}/K7M2Q9XA4BRT`)).status).toBe(404);
  expect((await server.request(`${BASE}/not-a-code`)).status).toBe(404);
});

test('an order is recorded for the reseller, signed by the system device, and the sellers told', async () => {
  const shop = await openShop(5103);
  const { server, dispatched } = app(await seedSystem(shop.world, 5103));

  const res = await post(server, `${shop.code}/orders`, {
    lines: [{ itemId: shop.lcd, qty: 3 }],
    delivery: 'delivery',
    note: 'Kirim sore',
    total: 1_200_000,
  });

  expect(res.status).toBe(200);
  expect(res.headers.get('cache-control')).toBe('no-store');
  const answer = (await res.json()) as { page: unknown; number: string };
  expect(answer.number).toMatch(/^P-[0-9A-Z]{3}-0001$/);
  const page = zPublicOrderPage.parse(answer.page);
  expect(page.quotes[0]).toMatchObject({
    number: answer.number,
    fromLink: true,
    step: 'sent',
    total: 1_200_000,
    delivery: 'delivery',
    note: 'Kirim sore',
    lines: [{ name: 'LCD Samsung A14', qty: 3, unitPrice: 400_000 }],
  });
  const quote = await db
    .selectFrom('salesQuotes')
    .innerJoin('operations', 'operations.entityId', 'salesQuotes.id')
    .innerJoin('devices', 'devices.id', 'operations.deviceId')
    .select(['salesQuotes.origin', 'salesQuotes.validUntil', 'operations.type', 'devices.kind'])
    .where('salesQuotes.quoteNumber', '=', answer.number)
    .executeTakeFirstOrThrow();
  expect(quote).toMatchObject({ origin: 'link', type: 'sales.quote_ordered', kind: 'system' });
  expect(Number(quote.validUntil)).toBe(NOW + 3 * 86_400_000);
  expect(dispatched.length).toBeGreaterThan(0);

  // The next order takes the next number.
  const next = await post(server, `${shop.code}/orders`, {
    lines: [{ itemId: shop.lcd, qty: 1 }],
    delivery: 'pickup',
    note: null,
    total: 400_000,
  });
  expect(((await next.json()) as { number: string }).number).toMatch(/-0002$/);
});

test('an order sent again after its answer was lost is still one order', async () => {
  const shop = await openShop(5113);
  const { server, dispatched } = app(await seedSystem(shop.world, 5113));
  const order = {
    lines: [{ itemId: shop.lcd, qty: 2 }],
    delivery: 'pickup',
    note: null,
    total: 800_000,
    key: 'a1'.repeat(16),
  };

  const first = (await (await post(server, `${shop.code}/orders`, order)).json()) as {
    number: string;
  };
  const told = dispatched.length;
  const res = await post(server, `${shop.code}/orders`, order);

  expect(res.status).toBe(200);
  const again = (await res.json()) as { page: unknown; number: string };
  expect(again.number).toBe(first.number);
  expect(zPublicOrderPage.parse(again.page).quotes.filter((one) => one.fromLink)).toHaveLength(1);
  expect(dispatched).toHaveLength(told);
  // Another order takes another key, and another number.
  const other = await post(server, `${shop.code}/orders`, {
    ...order,
    key: 'b2'.repeat(16),
  });
  expect(((await other.json()) as { number: string }).number).toMatch(/-0002$/);
});

test('an order is refused when goods ran out, were never offered or the price moved', async () => {
  const shop = await openShop(5104);
  const { server } = app(await seedSystem(shop.world, 5104));
  const order = (itemId: string, total: number) =>
    post(server, `${shop.code}/orders`, {
      lines: [{ itemId, qty: 1 }],
      delivery: 'pickup',
      note: null,
      total,
    });

  for (const [res, reason] of [
    [await order(shop.batre, 120_000), 'soldOut'],
    [await order(shop.kabel, 20_000), 'soldOut'],
    [await order(shop.id(0x99), 1), 'notOffered'],
    [await order(shop.lcd, 450_000), 'pricesChanged'],
  ] as const) {
    expect(res.status).toBe(409);
    const error = (await readError(res)).error as unknown as {
      code: string;
      details: { reason: string; page: unknown };
    };
    expect(error).toMatchObject({ code: 'CHANGE_REFUSED', details: { reason } });
    // The page as it stands comes back, so the reseller sees why at once.
    expect(zPublicOrderPage.parse(error.details.page).items.length).toBe(2);
  }
  const written = await db.selectFrom('salesQuotes').select('id').execute();
  expect(written).toHaveLength(1);
});

test('"Setuju" marks the store’s penawaran agreed, once', async () => {
  const shop = await openShop(5105);
  const { server, dispatched } = app(await seedSystem(shop.world, 5105));

  const res = await post(server, `${shop.code}/quotes/${shop.quote}/agree`);

  expect(res.status).toBe(200);
  expect(zPublicOrderPage.parse(await res.json()).quotes[0]).toMatchObject({ step: 'agreed' });
  const quote = await db
    .selectFrom('salesQuotes')
    .select('agreedAt')
    .where('id', '=', shop.quote)
    .executeTakeFirstOrThrow();
  expect(Number(quote.agreedAt)).toBe(NOW);
  expect(dispatched.length).toBeGreaterThan(0);

  const again = await post(server, `${shop.code}/quotes/${shop.quote}/agree`);
  expect(again.status).toBe(409);
  expect((await readError(again)).error).toMatchObject({
    code: 'CHANGE_REFUSED',
    details: { reason: 'decided' },
  });
  // Another customer's quote, or no quote at all, is not found through this link.
  expect((await post(server, `${shop.code}/quotes/${shop.id(0x77)}/agree`)).status).toBe(404);
  expect((await post(server, `${shop.code}/quotes/nope/agree`)).status).toBe(404);
});

test('a link turned off or replaced stops working at once', async () => {
  const shop = await openShop(5106);
  const { server } = app(await seedSystem(shop.world, 5106));
  const nonce = '0123456789abcdef'.repeat(2);
  const replaced = orderCodeFor(
    { tenantId: shop.world.tenantId, storeId: shop.world.storeId, customerId: shop.customer },
    nonce,
    (data) => serverCryptoPort.sha256(data),
  );

  await push(shop, [
    {
      type: 'sales.order_link_set',
      entityType: 'sales_order_link',
      entityId: shop.customer,
      payload: { nonce, code: replaced },
    },
  ]);
  expect((await server.request(`${BASE}/${shop.code}`)).status).toBe(404);
  expect((await server.request(`${BASE}/${replaced}`)).status).toBe(200);

  await push(shop, [
    {
      type: 'sales.order_link_set',
      entityType: 'sales_order_link',
      entityId: shop.customer,
      payload: { nonce: null, code: null },
    },
  ]);
  expect((await server.request(`${BASE}/${replaced}`)).status).toBe(404);
  const order = await post(server, `${replaced}/orders`, {
    lines: [{ itemId: shop.lcd, qty: 1 }],
    delivery: 'pickup',
    note: null,
    total: 400_000,
  });
  expect(order.status).toBe(404);
});

test('the link of a record joined into another stops until the two are separated', async () => {
  const shop = await openShop(5114);
  const { server } = app(await seedSystem(shop.world, 5114));
  const kept = shop.id(2);
  const about = { entityType: 'repair_customer', entityId: shop.customer };
  await push(shop, [
    {
      type: 'repair.customer_registered',
      entityType: 'repair_customer',
      entityId: kept,
      payload: { name: 'Maju Jaya', phone: '081298765432' },
    },
    { ...about, type: 'repair.customer_joined', payload: { into: kept } },
  ]);
  expect((await server.request(`${BASE}/${shop.code}`)).status).toBe(404);
  const order = await post(server, `${shop.code}/orders`, {
    lines: [{ itemId: shop.lcd, qty: 1 }],
    delivery: 'pickup',
    note: null,
    total: 400_000,
  });
  expect(order.status).toBe(404);

  // The kept record's own link shows the penawaran written under the joined one, and answers it.
  const nonce = '0123456789abcdef'.repeat(2);
  const theirs = orderCodeFor(
    { tenantId: shop.world.tenantId, storeId: shop.world.storeId, customerId: kept },
    nonce,
    (data) => serverCryptoPort.sha256(data),
  );
  await push(shop, [
    {
      type: 'sales.order_link_set',
      entityType: 'sales_order_link',
      entityId: kept,
      payload: { nonce, code: theirs },
    },
  ]);
  const page = zPublicOrderPage.parse(await (await server.request(`${BASE}/${theirs}`)).json());
  expect(page.quotes.map((quote) => quote.id)).toEqual([shop.quote]);
  expect((await post(server, `${theirs}/quotes/${shop.quote}/agree`)).status).toBe(200);

  await push(shop, [{ ...about, type: 'repair.customer_separated', payload: {} }]);
  expect((await server.request(`${BASE}/${shop.code}`)).status).toBe(200);
});

test('a code copied from another customer’s link is refused, and only the server writes orders', async () => {
  const shop = await openShop(5107);
  const other = shop.id(2);

  const result = await push(shop, [
    {
      type: 'repair.customer_registered',
      entityType: 'repair_customer',
      entityId: other,
      payload: { name: 'Konter Lain', phone: '081298765432' },
    },
    // The first customer's code, recorded for another.
    {
      type: 'sales.order_link_set',
      entityType: 'sales_order_link',
      entityId: other,
      payload: { nonce: NONCE, code: shop.code },
    },
    // A phone that writes an order as if from the link.
    {
      type: 'sales.quote_ordered',
      entityType: 'sales_quote',
      entityId: shop.id(0x31),
      payload: {
        quoteNumber: `P-${formatTicketNumber(shop.world.deviceId, 2)}`,
        customerId: shop.customer,
        categoryId: shop.id(0x900),
        lines: [{ itemId: shop.lcd, name: 'LCD Samsung A14', qty: 1, unitPrice: 1 }],
        total: 1,
        validUntil: NOW + 86_400_000,
        delivery: 'pickup',
        note: null,
      },
    },
  ]);

  expect(result.results.map((r) => r.status)).toEqual(['accepted', 'rejected', 'rejected']);
});

test('orders through one link are limited per minute', async () => {
  const shop = await openShop(5108);
  const { server } = app(await seedSystem(shop.world, 5108));
  const order = () =>
    post(server, `${shop.code}/orders`, {
      lines: [{ itemId: shop.lcd, qty: 1 }],
      delivery: 'pickup',
      note: null,
      total: 400_000,
    });

  for (let i = 0; i < PUBLIC_ORDERS_PER_LINK_PER_MINUTE; i += 1) {
    expect((await order()).status).toBe(200);
  }
  expect((await order()).status).toBe(429);
});

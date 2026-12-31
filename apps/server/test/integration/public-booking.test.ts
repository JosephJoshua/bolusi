// /v1/public/booking/:code: a store's booking page shows the store and takes a customer's request,
// with no token, on real PostgreSQL. The request is the store's own record, signed by the business's
// system device; the store's phone answers it as any booking. Nothing already booked comes back.
import { type DB, type ForTenant, type TenantDb } from '@bolusi/db-server';
import { createTestDatabase } from '@bolusi/db-server/testing';
import { bookingCodeFor, MAX_WAITING_PER_PHONE } from '@bolusi/modules/repair';
import {
  DEFAULT_STORE_WEEK,
  storeDayBounds,
  storeDayOf,
  zPublicBookingPage,
} from '@bolusi/schemas';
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
import {
  PUBLIC_BOOKINGS_PER_IP_PER_HOUR,
  PUBLIC_BOOKINGS_PER_LINK_PER_MINUTE,
} from '../../src/routes/public-booking.js';
import { readError } from '../helpers/http.js';
import { grantRole, provenIdentity, seedDevice, seedUser, seedWorld } from './oplog/helpers.js';

const NOW = 1_726_100_000_000;
const NONCE = '89abcdef01234567'.repeat(2);
const BASE = 'http://srv.test/v1/public/booking';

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

/** Only the booking link lookup is reachable without a token; the rest would be a wiring bug here. */
const directory: AuthDirectory = {
  findDeviceByTokenHash: () => Promise.reject(new Error('no tokens in this suite')),
  findControlSessionByTokenHash: () => Promise.reject(new Error('no tokens in this suite')),
  findLoginCredential: () => Promise.reject(new Error('no tokens in this suite')),
  findUnpaidQrisCharges: () => Promise.resolve([]),
  findEveningTenants: () => Promise.resolve([]),
  findReportLink: () => Promise.resolve(undefined),
  findStatusLink: () => Promise.resolve(undefined),
  findOrderLink: () => Promise.resolve(undefined),
  async findBookingLink(code) {
    const { rows } = await sql<{
      tenantId: string;
      storeId: string;
    }>`SELECT * FROM public_find_booking_link(${code})`.execute(db);
    return rows.length === 1 ? rows[0] : undefined;
  },
};

interface Shop {
  readonly world: ChainWorld;
  readonly builder: ChainBuilder;
  readonly code: string;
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

const HOUR = 3_600_000;
/** 10.00 at the store, tomorrow. */
const TOMORROW = storeDayBounds(NOW).end + 10 * HOUR;

const linkOf = (world: ChainWorld, nonce = NONCE) => ({
  nonce,
  code: bookingCodeFor(world, nonce, (data) => serverCryptoPort.sha256(data)),
});
const setLink = (
  world: ChainWorld,
  payload: { nonce: string | null; code: string | null },
): OpSpec => ({
  type: 'repair.booking_link_set',
  entityType: 'repair_booking_link',
  entityId: world.storeId,
  payload,
});

/** A store with its name and address set and its booking page on. */
async function openShop(seed: number): Promise<Shop> {
  const world = makeWorld(seed, serverCryptoPort);
  const builder = new ChainBuilder(world, serverCryptoPort);
  await seedWorld(db, world);
  await grantRole(db, {
    tenantId: world.tenantId,
    userId: world.userId,
    roleId: idsOf(seed)(seed),
    roleName: 'store_owner',
    permissionIds: SERVER_MODULES.flatMap((module) => Object.keys(module.permissions ?? {})),
  });
  const link = linkOf(world);
  const shop = { world, builder, code: link.code };
  const result = await push(
    shop,
    [
      {
        type: 'repair.store_print_settings_changed',
        entityType: 'repair_store_print_settings',
        entityId: world.storeId,
        payload: {
          name: 'Bolusi Sorong',
          address: 'Jl. Basuki Rahmat No. 12',
          phone: '0812-4800-1234',
          logo: null,
          logoOnDotMatrix: false,
          intakeTerms: null,
          handoverTerms: null,
        },
      },
      setLink(world, link),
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

function app(
  sign?: SystemSigner,
  perIpStore = new InMemoryRateLimitStore(),
  clientIp = '203.0.113.7',
  now = NOW,
) {
  const dispatched: (() => Promise<void>)[] = [];
  const server = createApp({
    forTenant: appForTenant,
    authDirectory: directory,
    now: () => now,
    perIpStore,
    clientIp: () => clientIp,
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

let keys = 0;
const request = (more: Record<string, unknown> = {}) => ({
  name: 'Yohana Wenda',
  phone: '0813-4455-6601',
  brand: 'Samsung',
  model: 'Galaxy A14',
  problem: 'Layar rusak',
  at: TOMORROW,
  key: (keys += 1).toString(16).padStart(32, '0'),
  ...more,
});

const bookings = () => db.selectFrom('repairBookings').selectAll().orderBy('madeAt').execute();

async function reasonOf(res: Response): Promise<string | undefined> {
  expect(res.status).toBe(409);
  const { error } = await readError(res);
  return (error as unknown as { details: { reason?: string } }).details.reason;
}

test('the page shows the store and the time, and nothing of its bookings', async () => {
  const shop = await openShop(5201);
  const { server } = app(await seedSystem(shop.world, 5201));
  await post(server, `${shop.code}/requests`, request());

  const res = await server.request(`${BASE}/${shop.code}`);

  expect(res.status).toBe(200);
  expect(res.headers.get('cache-control')).toBe('no-store');
  expect(res.headers.get('x-robots-tag')).toBe('noindex');
  const body: unknown = await res.json();
  expect(zPublicBookingPage.parse(body)).toEqual({
    store: {
      name: 'Bolusi Sorong',
      address: 'Jl. Basuki Rahmat No. 12',
      phone: '0812-4800-1234',
    },
    now: NOW,
    hours: { week: DEFAULT_STORE_WEEK, closures: [] },
  });
  expect((await server.request(`${BASE}/K7M2Q9XA4BRT`)).status).toBe(404);
  expect((await server.request(`${BASE}/not-a-code`)).status).toBe(404);
});

test('a request is recorded in that store, signed by the system device, and answered by its staff', async () => {
  const shop = await openShop(5202);
  const { server, dispatched } = app(await seedSystem(shop.world, 5202));

  const res = await post(server, `${shop.code}/requests`, request());

  expect(res.status).toBe(200);
  expect(await res.json()).toEqual({ sent: true });
  const [booking] = await bookings();
  expect(booking).toMatchObject({
    tenantId: shop.world.tenantId,
    storeId: shop.world.storeId,
    customerName: 'Yohana Wenda',
    customerPhone: '081344556601',
    deviceModel: 'Galaxy A14',
    confirmedAt: null,
  });
  expect(Number(booking!.slotAt)).toBe(TOMORROW);
  expect(Number(booking!.requestedAt)).toBe(NOW);
  const written = await db
    .selectFrom('operations')
    .innerJoin('devices', 'devices.id', 'operations.deviceId')
    .select(['operations.type', 'devices.kind'])
    .where('operations.entityId', '=', booking!.id)
    .execute();
  expect(written).toEqual([{ type: 'repair.booking_requested', kind: 'system' }]);
  expect(dispatched.length).toBeGreaterThan(0);

  // The store proposes another time, the customer agrees, and it is a booking.
  const step = (type: string, payload: Record<string, unknown>): OpSpec => ({
    type,
    entityType: 'repair_booking',
    entityId: booking!.id,
    payload,
  });
  const answered = await push(shop, [
    step('repair.booking_proposed', { at: TOMORROW + HOUR }),
    step('repair.booking_confirmed', { at: TOMORROW + HOUR }),
    step('repair.booking_confirmed', { at: TOMORROW + 2 * HOUR }),
  ]);
  expect(answered.results.map((r) => r.status)).toEqual(['accepted', 'accepted', 'rejected']);
  const [after] = await bookings();
  expect(Number(after!.slotAt)).toBe(TOMORROW + HOUR);
  expect(after).toMatchObject({
    proposedBy: shop.world.userId,
    confirmedBy: shop.world.userId,
    customerName: 'Yohana Wenda',
  });
});

test('a request sent again after its answer was lost is still one, and tells the store once', async () => {
  const shop = await openShop(5203);
  const { server, dispatched } = app(await seedSystem(shop.world, 5203));
  const body = request();

  await post(server, `${shop.code}/requests`, body);
  const told = dispatched.length;
  const again = await post(server, `${shop.code}/requests`, body);

  expect(await again.json()).toEqual({ sent: true });
  expect(await bookings()).toHaveLength(1);
  expect(dispatched).toHaveLength(told);
});

test('hours the page does not offer and numbers nobody can answer are refused', async () => {
  const shop = await openShop(5204);
  const { server } = app(await seedSystem(shop.world, 5204));
  const send = (more: Record<string, unknown>) =>
    post(server, `${shop.code}/requests`, request(more));

  expect(await reasonOf(await send({ at: TOMORROW - 24 * HOUR - 48 * HOUR }))).toBe('timePassed');
  expect(await reasonOf(await send({ at: TOMORROW + 14 * 24 * HOUR }))).toBe('timePassed');
  expect(await reasonOf(await send({ at: TOMORROW - 5 * HOUR }))).toBe('timePassed');
  expect(await reasonOf(await send({ at: TOMORROW + 1 }))).toBe('timePassed');
  expect(await reasonOf(await send({ phone: '12' }))).toBe('phoneInvalid');
  expect(await reasonOf(await send({ phone: 'tidak ada' }))).toBe('phoneInvalid');
  expect((await send({ name: '   ' })).status).toBe(422);
  expect((await send({ problem: 'x'.repeat(501) })).status).toBe(422);
  expect((await send({ storeId: shop.world.storeId })).status).toBe(422);
  // The database keeps no NUL, so it is refused before it gets there.
  expect((await send({ name: 'a\u0000b' })).status).toBe(422);
  expect((await send({ problem: 'Layar\u0000' })).status).toBe(422);
  expect(await bookings()).toEqual([]);
});

test('a request is only taken for when the store is open now, whatever the page showed', async () => {
  const shop = await openShop(5211);
  const { server } = app(await seedSystem(shop.world, 5211));
  const day = storeDayOf(TOMORROW);
  const closed = (n: number, days: { fromDay: string; toDay: string }): OpSpec => ({
    type: 'repair.store_closure_added',
    entityType: 'repair_store_closure',
    entityId: idsOf(5211)(n),
    payload: { ...days, note: 'Acara keluarga' },
  });
  await push(shop, [
    {
      type: 'repair.store_hours_changed',
      entityType: 'repair_store_hours',
      entityId: shop.world.storeId,
      payload: { week: DEFAULT_STORE_WEEK.map(() => ({ open: 540, close: 1020 })) },
    },
    closed(1, { fromDay: day, toDay: day }),
    closed(2, { fromDay: '2030-01-01', toDay: '2030-01-02' }),
  ]);

  const page = zPublicBookingPage.parse(
    await (await server.request(`${BASE}/${shop.code}`)).json(),
  );
  // Why it is closed, and what is planned past the days it offers, is not for customers.
  expect(page.hours.closures).toEqual([{ fromDay: day, toDay: day }]);
  expect(await reasonOf(await post(server, `${shop.code}/requests`, request()))).toBe('timePassed');
  const next = TOMORROW + 24 * HOUR;
  const late = request({ at: next + 7 * HOUR });
  expect(await reasonOf(await post(server, `${shop.code}/requests`, late))).toBe('timePassed');
  expect((await post(server, `${shop.code}/requests`, request({ at: next }))).status).toBe(200);
});

test('one number has a few requests waiting at most, however it is written', async () => {
  const shop = await openShop(5205);
  const { server } = app(await seedSystem(shop.world, 5205));
  const send = (more: Record<string, unknown>) =>
    post(server, `${shop.code}/requests`, request(more));

  expect((await send({})).status).toBe(200);
  // The same hour again, from the same number written another way.
  expect(await reasonOf(await send({ phone: '+62 813 4455 6601' }))).toBe('alreadySent');
  // Another phone brought at that same hour is a request of its own.
  expect((await send({ brand: 'Oppo', model: 'A54' })).status).toBe(200);
  for (let n = 2; n < MAX_WAITING_PER_PHONE; n += 1) {
    expect((await send({ at: TOMORROW + n * HOUR })).status).toBe(200);
  }
  expect(await reasonOf(await send({ at: TOMORROW + 8 * HOUR }))).toBe('alreadySent');
  expect((await send({ phone: '081298765432' })).status).toBe(200);

  // Declined, it no longer counts.
  const [first] = await bookings();
  await push(shop, [
    {
      type: 'repair.booking_cancelled',
      entityType: 'repair_booking',
      entityId: first!.id,
      payload: {},
    },
  ]);
  expect((await send({ at: TOMORROW + 8 * HOUR })).status).toBe(200);
});

test('a page takes only so many requests a minute', async () => {
  const shop = await openShop(5206);
  const sign = await seedSystem(shop.world, 5206);
  let taken = 0;
  let last = 200;
  // From other addresses each time, so only the page's own limit counts.
  const store = new InMemoryRateLimitStore();
  for (let n = 0; n <= PUBLIC_BOOKINGS_PER_LINK_PER_MINUTE; n += 1) {
    const { server } = app(sign, store, `203.0.113.${String(n)}`);
    const res = await post(
      server,
      `${shop.code}/requests`,
      request({ phone: `0812${String(10_000_000 + n)}` }),
    );
    last = res.status;
    if (last === 200) taken += 1;
  }
  expect(taken).toBe(PUBLIC_BOOKINGS_PER_LINK_PER_MINUTE);
  expect(last).toBe(429);
});

test('one address fills no store’s list: past its hourly share it is sent to the chat', async () => {
  const shop = await openShop(5210);
  const sign = await seedSystem(shop.world, 5210);
  const store = new InMemoryRateLimitStore();
  // One every 20 seconds, so the limits by the minute never hold it back; a home connection's
  // addresses all count as one.
  const send = (n: number) =>
    post(
      app(sign, store, `2001:db8:0:1::${n.toString(16)}`, NOW + n * 20_000).server,
      `${shop.code}/requests`,
      request({ phone: `0812${String(10_000_000 + n)}` }),
    );
  let taken = 0;
  let res = await send(0);
  while (res.status === 200 && taken < 20) {
    taken += 1;
    res = await send(taken);
  }
  // A little refills while they are sent.
  expect(taken).toBeLessThanOrEqual(PUBLIC_BOOKINGS_PER_IP_PER_HOUR + 1);
  expect(await reasonOf(res)).toBe('busy');
});

test('a page turned off or given a new address stops at once', async () => {
  const shop = await openShop(5207);
  const { server } = app(await seedSystem(shop.world, 5207));
  const fresh = linkOf(shop.world, '0123456789abcdef'.repeat(2));

  await push(shop, [setLink(shop.world, fresh)]);
  expect((await server.request(`${BASE}/${shop.code}`)).status).toBe(404);
  expect((await server.request(`${BASE}/${fresh.code}`)).status).toBe(200);

  await push(shop, [setLink(shop.world, { nonce: null, code: null })]);
  expect((await server.request(`${BASE}/${fresh.code}`)).status).toBe(404);
  expect((await post(server, `${fresh.code}/requests`, request())).status).toBe(404);
  expect(await bookings()).toEqual([]);
});

test('no device writes a request, nor a code of another store', async () => {
  const shop = await openShop(5208);
  const other = makeWorld(5209, serverCryptoPort);

  const { results } = await push(shop, [
    {
      type: 'repair.booking_requested',
      entityType: 'repair_booking',
      entityId: idsOf(5208)(1),
      payload: {
        customerName: 'Yohana',
        customerPhone: null,
        device: { brand: 'Samsung', model: 'A14' },
        repairTypes: [],
        problem: 'Layar',
        at: TOMORROW,
      },
    },
    setLink(shop.world, linkOf(other)),
  ]);

  expect(results.map((r) => r.status)).toEqual(['rejected', 'rejected']);
  expect(await bookings()).toEqual([]);
});

// GET /v1/public/status/:code: a customer's status page reads a servisan the store pushed, by the
// link code made at intake, with no token, on real PostgreSQL. Only the customer's view comes back,
// a page closes a while after the warranty ends, and the lookup is limited per IP.
import { type DB, type ForTenant, type TenantDb } from '@bolusi/db-server';
import { createTestDatabase } from '@bolusi/db-server/testing';
import {
  INTAKE_PHOTO_SLOTS,
  displayStatusCode,
  formatTicketNumber,
  statusCodeFor,
} from '@bolusi/modules/repair';
import {
  STATUS_PAGE_GRACE_MS,
  storeDayBounds,
  zPublicRepairStatus,
  type MediaRef,
} from '@bolusi/schemas';
import { ChainBuilder, makeWorld, type ChainWorld, type OpSpec } from '@bolusi/test-support';
import { sql, type Kysely } from 'kysely';
import { afterEach, beforeEach, expect, inject, test } from 'vitest';

import type { AiGateway, AiRequest } from '../../src/ai/gateway.js';
import { createApp } from '../../src/app.js';
import type { AuthDirectory } from '../../src/auth/directory.js';
import { resolveDeps, SERVER_MODULES } from '../../src/deps.js';
import { serverCryptoPort } from '../../src/oplog/crypto.js';
import { processPushBatch } from '../../src/oplog/pipeline.js';
import { InMemoryRateLimitStore } from '../../src/middleware/rate-limit.js';
import {
  PUBLIC_PRICE_ANSWER_IP_PER_MINUTE,
  PUBLIC_STATUS_IP_PER_MINUTE,
} from '../../src/routes/public-status.js';
import type { SystemSigner } from '../../src/oplog/system-op.js';
import { grantRole, provenIdentity, seedDevice, seedUser, seedWorld } from './oplog/helpers.js';
import { readError } from '../helpers/http.js';

const NOW = 1_726_100_000_000;
/** The nonce a phone drew for a servisan's link; the code comes from it and where the servisan lives. */
const NONCE = '0123456789abcdef'.repeat(2);
const BASE = 'http://srv.test/v1/public/status';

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

/** Ids of one tenant's records, apart from every other tenant's in the same database. */
const idsOf =
  (seed: number) =>
  (n: number): string =>
    `01920000-0000-7000-8${(seed % 4096).toString(16).padStart(3, '0')}-0000000d${n.toString(16).padStart(4, '0')}`;

/** Only the status link lookup is reachable without a token; the rest would be a wiring bug here. */
const directory: AuthDirectory = {
  findDeviceByTokenHash: () => Promise.reject(new Error('no tokens in this suite')),
  findControlSessionByTokenHash: () => Promise.reject(new Error('no tokens in this suite')),
  findLoginCredential: () => Promise.reject(new Error('no tokens in this suite')),
  findUnpaidQrisCharges: () => Promise.resolve([]),
  findEveningTenants: () => Promise.resolve([]),
  findOrderLink: () => Promise.resolve(undefined),
  findBookingLink: () => Promise.resolve(undefined),
  findReportLink: () => Promise.resolve(undefined),
  async findStatusLink(code) {
    const { rows } = await sql<{
      tenantId: string;
      storeId: string;
      ticketId: string;
    }>`SELECT * FROM public_find_status_link(${code})`.execute(db);
    return rows.length === 1 ? rows[0] : undefined;
  },
};

function app(now = NOW, perIpStore = new InMemoryRateLimitStore(), ai?: AiGateway) {
  return createApp({
    ...(ai === undefined ? {} : { ai }),
    forTenant: appForTenant,
    authDirectory: directory,
    now: () => now,
    perIpStore,
    clientIp: () => '203.0.113.7',
  });
}

/** An op on the servisan `ticket`. */
const onTicketOf =
  (ticket: string) =>
  (type: string, payload: Record<string, unknown>): OpSpec => ({
    type,
    entityType: 'repair_ticket',
    entityId: ticket,
    payload,
  });

/**
 * A servisan taken in with a DP and a status link, started, with a price change waiting: the world,
 * its link code, and what the server said to the link op. `claim` pushes that code for the link
 * instead of the one its nonce gives, as a copier would.
 */
async function pushServisan(
  seed: number,
  claim?: string,
  more: (at: {
    onTicket: ReturnType<typeof onTicketOf>;
    document: object;
    id: (n: number) => string;
  }) => OpSpec[] = () => [],
): Promise<{ world: ChainWorld; code: string; linkStatus: string }> {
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
  const photo = (n: number): MediaRef => ({
    mediaId: id(0x100 + n),
    sha256: 'd'.repeat(64),
    mime: 'image/jpeg',
    type: 'image',
    sizeBytes: 50_000,
    capturedAt: 1_726_000_000_000,
    location: null,
    userId: world.userId,
    deviceId: world.deviceId,
  });
  const ticket = id(2);
  const owner = { tenantId: world.tenantId, storeId: world.storeId, ticketId: ticket };
  const code = statusCodeFor(owner, NONCE, (data) => serverCryptoPort.sha256(data));
  const ticketNumber = formatTicketNumber(world.deviceId, 1);
  const onTicket = onTicketOf(ticket);
  const specs: OpSpec[] = [
    {
      type: 'repair.store_print_settings_changed',
      entityType: 'repair_store_print_settings',
      entityId: world.storeId,
      payload: {
        name: 'Bolusi Cell Sorong',
        address: 'Jl. Basuki Rahmat No. 12',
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
      entityId: id(1),
      payload: { name: 'Yohanis Wenda', phone: '081234567890' },
    },
    {
      ...onTicket('repair.ticket_opened', {
        ticketNumber,
        customerId: id(1),
        device: {
          brand: 'Samsung',
          model: 'Galaxy A14',
          color: 'Hitam',
          imei: null,
          passcode: '987654',
        },
        complaint: 'Layar retak',
        intakeNotes: 'Pelanggan minta cepat',
        checklist: [{ item: 'screen', label: null, state: 'issue', note: '' }],
        peripherals: [],
        estimatedReadyAt: 1_726_200_000_000,
        quoteLines: [{ lineId: id(0x200), kind: 'part', description: 'LCD', amount: 650_000 }],
        photos: INTAKE_PHOTO_SLOTS.map((slot, i) => ({ slot, label: null, ref: photo(0x10 + i) })),
        repairTypes: [
          {
            item: 'screen',
            label: null,
            warrantyDays: 30,
            needsVideo: false,
            grade: { item: 'original', label: null },
          },
        ],
        claimOf: null,
        ownershipVideo: null,
      }),
      schemaVersion: 5,
    },
    onTicket('repair.status_link_made', { code: claim ?? code, nonce: NONCE }),
    {
      type: 'money.payment_received',
      entityType: 'money_entry',
      entityId: id(0x400),
      payload: {
        document: { kind: 'repair.ticket', id: ticket, label: ticketNumber },
        account: 'cash',
        amount: 100_000,
        reference: null,
        tendered: null,
      },
    },
    { ...onTicket('repair.ticket_claimed', { from: null }), schemaVersion: 2 },
    onTicket('repair.work_photos_added', { stage: 'before', photos: [photo(2)] }),
    { ...onTicket('repair.work_started', {}), schemaVersion: 2 },
    onTicket('repair.quote_change_proposed', {
      lineId: id(0x201),
      kind: 'part',
      description: 'Baterai',
      amount: 250_000,
      reason: 'Baterai kembung',
    }),
    ...more({
      onTicket,
      document: { kind: 'repair.ticket', id: ticket, label: ticketNumber },
      id,
    }),
  ];
  const ops = [builder.genesis(), ...specs.map((spec) => builder.append(spec))];
  const deps = resolveDeps({ forTenant: appForTenant, now: () => NOW });
  const result = await processPushBatch(
    {
      forTenant: deps.forTenant,
      crypto: deps.serverCrypto,
      now: deps.now,
      newId: deps.newOpLogId,
      registry: deps.opRegistry,
      projections: deps.projections,
    },
    // Proven on a shared device, so a decision among `more` (a cancel) is taken as the owner's.
    await provenIdentity(db, world),
    ops,
  );
  const linkAt = specs.findIndex((spec) => spec.type === 'repair.status_link_made') + 1;
  expect(result.results.filter((r, i) => i !== linkAt && r.status !== 'accepted')).toEqual([]);
  return { world, code, linkStatus: result.results[linkAt]!.status };
}

test('a link code shows the customer their servisan, without a token', async () => {
  const { world, code } = await pushServisan(4101);

  const res = await app().request(`${BASE}/${code}`);

  expect(res.status).toBe(200);
  expect(res.headers.get('cache-control')).toBe('no-store');
  expect(res.headers.get('x-robots-tag')).toBe('noindex');
  const body: unknown = await res.json();
  const status = zPublicRepairStatus.parse(body);
  expect(status).toEqual({
    store: {
      name: 'Bolusi Cell Sorong',
      address: 'Jl. Basuki Rahmat No. 12',
      phone: '0812-4800-1234',
    },
    ticketNumber: formatTicketNumber(world.deviceId, 1),
    device: 'Samsung Galaxy A14',
    status: 'in_repair',
    steps: [
      { step: 'received', at: expect.any(Number) },
      { step: 'in_repair', at: expect.any(Number) },
    ],
    unrepairableReason: null,
    warrantyClaim: false,
    contactFirst: false,
    claimCode: null,
    estimatedReadyAt: 1_726_200_000_000,
    money: { total: 650_000, paid: 100_000 },
    pendingPrices: [
      {
        lineId: expect.any(String),
        description: 'Baterai',
        choice: null,
        amount: 250_000,
        customerAnswers: true,
      },
    ],
    repairTypes: [
      { item: 'screen', label: null, warrantyDays: 30, grade: { item: 'original', label: null } },
    ],
    returnedAt: null,
    updatedAt: expect.any(Number),
  });
  // Nothing the customer was not given: no name, phone, unlock code, notes or staff.
  const text = JSON.stringify(body);
  for (const secret of ['Yohanis', '081234567890', '987654', 'Pelanggan minta', 'kembung']) {
    expect(text).not.toContain(secret);
  }
});

test('what an owner took off the bill is off what the page says is left to pay', async () => {
  const { code } = await pushServisan(4111, undefined, ({ onTicket, document, id }) => [
    {
      ...onTicket('repair.ticket_cancelled', { reason: 'Batal', fee: 200_000, standardFee: 0 }),
      schemaVersion: 2,
    },
    {
      type: 'money.charge_recorded',
      entityType: 'money_entry',
      entityId: id(0x401),
      payload: { document, amount: 200_000, account: 'cancel_fee_revenue' },
    },
    {
      type: 'money.charge_reduced',
      entityType: 'money_entry',
      entityId: id(0x402),
      payload: { document, amount: 50_000, reason: 'Pelanggan tetap' },
    },
  ]);

  const res = await app().request(`${BASE}/${code}`);

  expect(res.status).toBe(200);
  const status = zPublicRepairStatus.parse(await res.json());
  expect(status).toMatchObject({ status: 'cancelled', money: { total: 150_000, paid: 100_000 } });
});

test('a code typed from paper is read the way Crockford base32 allows', async () => {
  const { code } = await pushServisan(4102);

  const res = await app().request(`${BASE}/${displayStatusCode(code).toLowerCase()}`);

  expect(res.status).toBe(200);
});

test('an unknown or malformed code finds nothing', async () => {
  const { code: real } = await pushServisan(4103);

  for (const code of [
    real === 'K7M2Q9XA4BRS' ? 'K7M2Q9XA4BRT' : 'K7M2Q9XA4BRS',
    'nope',
    `${real}0`,
  ]) {
    const res = await app().request(`${BASE}/${code}`);
    expect(res.status, code).toBe(404);
    expect((await readError(res)).error.code).toBe('NOT_FOUND');
  }
});

test('each tenant’s code shows its own servisan, even from the same nonce', async () => {
  const a = await pushServisan(4104);
  const b = await pushServisan(4105);
  expect(a.code).not.toBe(b.code);

  const fromA = zPublicRepairStatus.parse(await (await app().request(`${BASE}/${a.code}`)).json());
  const fromB = zPublicRepairStatus.parse(await (await app().request(`${BASE}/${b.code}`)).json());

  expect(fromA.ticketNumber).toBe(formatTicketNumber(a.world.deviceId, 1));
  expect(fromB.ticketNumber).toBe(formatTicketNumber(b.world.deviceId, 1));
});

test('a code copied off a slip cannot be recorded by another tenant', async () => {
  const victim = await pushServisan(4108);

  // The code must be the one the op's nonce gives the copier's own servisan, so it is refused.
  const copier = await pushServisan(4109, victim.code);

  expect(copier.linkStatus).not.toBe('accepted');
  const page = zPublicRepairStatus.parse(
    await (await app().request(`${BASE}/${victim.code}`)).json(),
  );
  expect(page.ticketNumber).toBe(formatTicketNumber(victim.world.deviceId, 1));
});

test('the page closes 30 days after the warranty from pickup ends', async () => {
  const { code } = await pushServisan(4106);
  const pickedUp = NOW;
  // The server folds what the store pushed; a pickup is set here directly to keep the journey short.
  await db
    .updateTable('repairTickets')
    .set({ outcome: 'repaired', location: 'returned', returnedAt: BigInt(pickedUp) })
    .where('statusCode', '=', code)
    .execute();
  // To the end of its last day, whatever hour the phone went home.
  const warrantyEnds = storeDayBounds(pickedUp + 30 * 24 * 60 * 60 * 1000).end - 1;

  const open = await app(warrantyEnds + STATUS_PAGE_GRACE_MS).request(`${BASE}/${code}`);
  const closed = await app(warrantyEnds + STATUS_PAGE_GRACE_MS + 1).request(`${BASE}/${code}`);

  expect(open.status).toBe(200);
  expect(zPublicRepairStatus.parse(await open.json()).status).toBe('returned');
  expect(closed.status).toBe(404);
  expect((await readError(closed)).error.details).toEqual({ reason: 'ended' });
});

test('lookups are limited per IP', async () => {
  const { code } = await pushServisan(4107);
  const store = new InMemoryRateLimitStore();
  const server = app(NOW, store);

  for (let i = 0; i < PUBLIC_STATUS_IP_PER_MINUTE; i += 1) {
    expect((await server.request(`${BASE}/K7M2Q9XA4BRT`)).status).toBe(404);
  }
  const limited = await server.request(`${BASE}/${code}`);

  expect(limited.status).toBe(429);
  expect(limited.headers.get('retry-after')).not.toBeNull();
});

// ── The customer answers a price change ─────────────────────────────────────────────────────────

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

/** The status app with the business's system key, recording what it hands off after answering. */
function answerApp(sign: SystemSigner, perIpStore = new InMemoryRateLimitStore()) {
  const dispatched: (() => Promise<void>)[] = [];
  const server = createApp({
    forTenant: appForTenant,
    authDirectory: directory,
    now: () => NOW,
    perIpStore,
    clientIp: () => '203.0.113.7',
    systemKeyStore: { getSystemSigner: () => sign },
    deliveryDispatcher: {
      dispatch: (run: () => Promise<void>) => void dispatched.push(run),
      flush: () => Promise.resolve(),
    },
  });
  return { server, dispatched };
}

const answer = (
  server: ReturnType<typeof answerApp>['server'],
  code: string,
  line: string,
  body: unknown,
) =>
  server.request(`${BASE}/${code}/prices/${line}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });

async function lineOf(id: string) {
  return db
    .selectFrom('repairQuoteLines')
    .select(['status', 'customerAgreed', 'decidedBy'])
    .where('id', '=', id)
    .executeTakeFirstOrThrow();
}

test('the customer agrees to a price rise: the store’s bill takes it, as theirs', async () => {
  const { world, code } = await pushServisan(4201);
  const sign = await seedSystem(world, 4201);
  const { server, dispatched } = answerApp(sign);
  const line = idsOf(4201)(0x201);

  const res = await answer(server, code, line, { answer: 'agree' });

  expect(res.status).toBe(200);
  expect(res.headers.get('cache-control')).toBe('no-store');
  const status = zPublicRepairStatus.parse(await res.json());
  expect(status.money).toEqual({ total: 900_000, paid: 100_000 });
  expect(status.pendingPrices).toEqual([]);
  expect(await lineOf(line)).toMatchObject({ status: 'applied', customerAgreed: 1 });
  // Signed by the business's system device, and the history names the customer for it.
  const op = await db
    .selectFrom('operations')
    .innerJoin('devices', 'devices.id', 'operations.deviceId')
    .select(['operations.type', 'devices.kind'])
    .where('operations.entityId', '=', idsOf(4201)(2))
    .where('operations.type', '=', 'repair.quote_changed')
    .executeTakeFirstOrThrow();
  expect(op.kind).toBe('system');
  const event = await db
    .selectFrom('repairTicketEvents')
    .select('detailJson')
    .where('kind', '=', 'repair.quote_changed')
    .executeTakeFirstOrThrow();
  expect(JSON.parse(event.detailJson)).toMatchObject({ byCustomer: true, customerAgreed: true });
  // The store is woken to sync, and whoever asked for it is told.
  expect(dispatched.length).toBeGreaterThan(0);
  const quoteTotal = await db
    .selectFrom('repairTickets')
    .select('quoteTotal')
    .where('id', '=', idsOf(4201)(2))
    .executeTakeFirstOrThrow();
  expect(Number(quoteTotal.quoteTotal)).toBe(900_000);
});

test('the customer declines: the bill stays, and the change cannot be answered again', async () => {
  const { world, code } = await pushServisan(4202);
  const { server } = answerApp(await seedSystem(world, 4202));
  const line = idsOf(4202)(0x201);

  const declined = await answer(server, code, line, { answer: 'decline' });
  expect(declined.status).toBe(200);
  expect(zPublicRepairStatus.parse(await declined.json()).money.total).toBe(650_000);
  expect(await lineOf(line)).toMatchObject({ status: 'declined' });

  const again = await answer(server, code, line, { answer: 'agree' });
  expect(again.status).toBe(409);
  expect((await readError(again)).error).toMatchObject({
    code: 'CHANGE_REFUSED',
    details: { reason: 'decided' },
  });
  expect(await lineOf(line)).toMatchObject({ status: 'declined' });
});

test('a lower price is the store’s call: the page offers no answer and the server takes none', async () => {
  const { world, code } = await pushServisan(4203, undefined, ({ onTicket, id }) => [
    onTicket('repair.quote_change_proposed', {
      lineId: id(0x202),
      kind: 'discount',
      description: 'Potongan',
      amount: -50_000,
      reason: 'Pelanggan tetap',
    }),
  ]);
  const { server } = answerApp(await seedSystem(world, 4203));

  const page = zPublicRepairStatus.parse(await (await server.request(`${BASE}/${code}`)).json());
  expect(page.pendingPrices.map((p) => [p.description, p.customerAnswers])).toEqual([
    ['Baterai', true],
    ['Potongan', false],
  ]);
  const res = await answer(server, code, idsOf(4203)(0x202), { answer: 'agree' });
  expect(res.status).toBe(409);
  expect((await readError(res)).error.details).toEqual({ reason: 'storeDecides' });
  expect(await lineOf(idsOf(4203)(0x202))).toMatchObject({ status: 'proposed' });
});

test('a cancelled servisan takes no answer', async () => {
  const { world, code } = await pushServisan(4204, undefined, ({ onTicket }) => [
    {
      ...onTicket('repair.ticket_cancelled', { reason: 'Batal', fee: 0, standardFee: 0 }),
      schemaVersion: 2,
    },
  ]);
  const { server } = answerApp(await seedSystem(world, 4204));

  const res = await answer(server, code, idsOf(4204)(0x201), { answer: 'agree' });

  expect(res.status).toBe(409);
  expect((await readError(res)).error.details).toEqual({ reason: 'decided' });
});

test('a line of another servisan, an unknown code or a bad answer is refused', async () => {
  const a = await pushServisan(4205);
  const b = await pushServisan(4206);
  const { server } = answerApp(await seedSystem(a.world, 4205));

  // B's line through A's code: not A's servisan.
  expect((await answer(server, a.code, idsOf(4206)(0x201), { answer: 'agree' })).status).toBe(404);
  expect(
    (await answer(server, 'K7M2Q9XA4BRT', idsOf(4205)(0x201), { answer: 'agree' })).status,
  ).toBe(404);
  expect((await answer(server, a.code, idsOf(4205)(0x201), { answer: 'maybe' })).status).toBe(422);
  expect(await lineOf(idsOf(4206)(0x201))).toMatchObject({ status: 'proposed' });
  expect(b.code).not.toBe(a.code);
});

test('answers are limited per IP', async () => {
  const { world, code } = await pushServisan(4207);
  const { server } = answerApp(await seedSystem(world, 4207));

  for (let i = 0; i < PUBLIC_PRICE_ANSWER_IP_PER_MINUTE; i += 1) {
    expect((await answer(server, code, idsOf(4207)(0x2ff), { answer: 'agree' })).status).toBe(404);
  }
  expect((await answer(server, code, idsOf(4207)(0x201), { answer: 'agree' })).status).toBe(429);
});

/** A model that answers every note with `reply`, counting what it was asked. */
function writer(reply: string) {
  const asked: string[] = [];
  const ai: AiGateway = {
    run(caller, feature, request) {
      const part = (request as AiRequest<unknown>).messages[0]!.parts[0]!;
      asked.push(part.kind === 'text' ? part.text : '');
      expect(feature).toBe('writing');
      // Charged to the servisan's store, never to a person.
      expect(caller.userId).toBeNull();
      return Promise.resolve({
        value: request.parse(reply, []),
        model: 'gemini-3.5-flash-lite',
        costMilliRp: 1_000,
      });
    },
  };
  return { ai, asked };
}

const paused = (note: string) => (at: { onTicket: ReturnType<typeof onTicketOf> }) => [
  { ...at.onTicket('repair.work_paused', { note }), schemaVersion: 2 },
];

test('a paused servisan’s note reaches the customer in plain words, written once', async () => {
  const { code } = await pushServisan(
    4130,
    undefined,
    paused('lcd kosong di sinar jaya, pesan jkt'),
  );
  const { ai, asked } = writer('Layar HP Anda perlu diganti dan sparepartnya sedang dipesan.');
  const server = app(NOW, new InMemoryRateLimitStore(), ai);

  const first = zPublicRepairStatus.parse(await (await server.request(`${BASE}/${code}`)).json());
  expect(first.status).toBe('waiting_for_parts');
  expect(first.explanation).toBe('Layar HP Anda perlu diganti dan sparepartnya sedang dipesan.');
  // The model saw the note and the phone, never the customer.
  expect(asked).toHaveLength(1);
  expect(asked[0]).toContain('lcd kosong di sinar jaya');
  expect(asked[0]).toContain('Samsung Galaxy A14');
  expect(asked[0]).not.toContain('Yohanis');
  expect(asked[0]).not.toContain('0812');

  const second = zPublicRepairStatus.parse(await (await server.request(`${BASE}/${code}`)).json());
  expect(second.explanation).toBe(first.explanation);
  expect(asked).toHaveLength(1);
  // The staff's own words never reach the page.
  expect(JSON.stringify(second)).not.toContain('sinar jaya');
});

test('an explanation that names a price or a time is never shown, and not written again', async () => {
  const { code } = await pushServisan(4131, undefined, paused('lcd 450rb datang besok'));
  const { ai, asked } = writer('Layar seharga Rp 450.000 datang besok.');
  const server = app(NOW, new InMemoryRateLimitStore(), ai);

  for (let visit = 0; visit < 2; visit += 1) {
    const body = zPublicRepairStatus.parse(await (await server.request(`${BASE}/${code}`)).json());
    expect(body.status).toBe('waiting_for_parts');
    expect(body.explanation).toBeUndefined();
  }
  expect(asked).toHaveLength(1);
});

test('no note, or no AI, shows the page without an explanation', async () => {
  const started = await pushServisan(4132);
  const { ai, asked } = writer('Tidak dipakai.');
  const withAi = app(NOW, new InMemoryRateLimitStore(), ai);
  const body = zPublicRepairStatus.parse(
    await (await withAi.request(`${BASE}/${started.code}`)).json(),
  );
  expect(body.explanation).toBeUndefined();
  expect(asked).toHaveLength(0);

  const noted = await pushServisan(4133, undefined, paused('ic power rusak'));
  const res = await app().request(`${BASE}/${noted.code}`);
  expect(res.status).toBe(200);
  expect(zPublicRepairStatus.parse(await res.json()).explanation).toBeUndefined();
});

// WhatsApp that sends itself (whatsapp/automatic.ts) over PostgreSQL, with WhatsApp faked at its
// port: who is messaged and when, once per moment, within the store's hours and monthly limit, and
// what the servisan says afterwards.
import { randomBytes } from 'node:crypto';

import { createTestDatabase } from '@bolusi/db-server/testing';
import type { DB, ForTenant, TenantDb } from '@bolusi/db-server';
import {
  INTAKE_PHOTO_SLOTS,
  REPAIR_OP,
  formatTicketNumber,
  readCustomerStatus,
  statusCodeFor,
  ticketsMessagedAt,
} from '@bolusi/modules/repair';
import { storeTime, type MediaRef } from '@bolusi/schemas';
import { ChainBuilder, makeWorld, type ChainWorld, type OpSpec } from '@bolusi/test-support';
import { sql, type Kysely } from 'kysely';
import { afterEach, beforeEach, describe, expect, inject, test } from 'vitest';

import type { AuthDirectory } from '../../src/auth/directory.js';
import { resolveDeps, SERVER_MODULES } from '../../src/deps.js';
import { createSecretSealer } from '../../src/whatsapp/seal.js';
import { serverCryptoPort } from '../../src/oplog/crypto.js';
import { processPushBatch } from '../../src/oplog/pipeline.js';
import {
  automaticStatus,
  sendAutomaticMessages,
  stopIfAsked,
  type AutomaticDeps,
} from '../../src/whatsapp/automatic.js';
import { automaticMessage } from '../../src/whatsapp/templates.js';
import { WhatsAppRefusal } from '../../src/whatsapp/port.js';
import { checkLinks, unlink } from '../../src/whatsapp/linking.js';
import { takeIncoming, webhookSecretContext } from '../../src/whatsapp/incoming.js';
import { recordDelivery, type DeliveryEvent } from '../../src/whatsapp/sends.js';
import { FakeWhatsApp } from '../helpers/fake-whatsapp.js';
import { grantRole, provenIdentity, seedDevice, seedUser, seedWorld } from './oplog/helpers.js';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
/** 10.00 at the store; the counter's work is stamped from here. */
const MORNING = storeTime(2026, 12, 10, 10);
const NONCE = '0123456789abcdef'.repeat(2);
const SITE = 'https://toko.test';

let db: Kysely<DB>;
let forTenant: ForTenant;
let closeDb: (() => Promise<void>) | undefined;
let clock: number;
let whatsapp: FakeWhatsApp;
let seed = 7000;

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
  forTenant = <T>(tenantId: string, fn: (tdb: TenantDb) => Promise<T>) =>
    db.transaction().execute(async (trx) => {
      await sql`SET LOCAL ROLE bolusi_app`.execute(trx);
      await sql`SELECT set_config('app.tenant_id', ${tenantId}, true)`.execute(trx);
      return fn(trx);
    });
  whatsapp = new FakeWhatsApp();
  clock = MORNING;
}, 120_000);

afterEach(async () => {
  await closeDb?.();
  closeDb = undefined;
});

interface Shop {
  readonly world: ChainWorld;
  readonly deps: AutomaticDeps;
  readonly ticketId: string;
  readonly code: string;
  readonly connectionId: string;
  /** The counter does something, at the test's clock. */
  readonly counter: (...specs: OpSpec[]) => Promise<void>;
  readonly onTicket: (type: string, payload?: Record<string, unknown>) => OpSpec;
  readonly look: () => Promise<void>;
  readonly report: (state: DeliveryEvent['state'], category?: string) => Promise<void>;
  /** What the servisan's history says about messages, oldest first. */
  readonly told: () => Promise<string[]>;
}

/** A store that sends, with one Samsung taken in whose customer said Ya (or as `over` says). */
async function shop(
  over: { agreed?: boolean; connected?: boolean; limit?: number; phone?: string } = {},
): Promise<Shop> {
  seed += 1;
  const id = (n: number) =>
    `01920000-0000-7000-8${(seed % 4096).toString(16).padStart(3, '0')}-0000000d${n.toString(16).padStart(4, '0')}`;
  const world = makeWorld(seed, serverCryptoPort);
  const builder = new ChainBuilder(world, serverCryptoPort);
  await seedWorld(db, world);
  await grantRole(db, {
    tenantId: world.tenantId,
    userId: world.userId,
    roleId: id(1),
    roleName: 'store_owner',
    permissionIds: SERVER_MODULES.flatMap((module) => Object.keys(module.permissions ?? {})),
  });
  const system: ChainWorld = {
    ...makeWorld(seed + 2000, serverCryptoPort),
    tenantId: world.tenantId,
    storeId: world.storeId,
  };
  await seedUser(db, world.tenantId, system.userId);
  await db.updateTable('users').set({ isSystem: true }).where('id', '=', system.userId).execute();
  await seedDevice(db, system, { deviceKind: 'system' });
  const connectionId = id(0x10);
  if (over.connected !== false) {
    await db
      .insertInto('whatsappConnections')
      .values({
        id: connectionId,
        tenantId: world.tenantId,
        storeId: world.storeId,
        phoneNumber: '628111222333',
        healthy: true,
        connectedBy: world.userId,
        connectedAt: MORNING,
      })
      .execute();
  }
  const deps = resolveDeps({
    forTenant,
    now: () => clock,
    whatsapp,
    publicUrl: SITE,
    authDirectory: {
      findEveningTenants: () => Promise.resolve([world.tenantId]),
    } as unknown as AuthDirectory,
    systemKeyStore: {
      getSystemSigner: () => (hash) => serverCryptoPort.sign(hash, system.secretKey),
    },
    deliveryDispatcher: {
      dispatch: () => undefined,
      flush: () => Promise.resolve(),
    },
  });
  const identity = await provenIdentity(db, world);
  const push = async (ops: ReturnType<ChainBuilder['append']>[]) => {
    const { results } = await processPushBatch(
      {
        forTenant,
        crypto: deps.serverCrypto,
        now: deps.now,
        newId: deps.newOpLogId,
        registry: deps.opRegistry,
        projections: deps.projections,
      },
      identity,
      ops,
    );
    expect(results.filter((result) => result.status !== 'accepted')).toEqual([]);
  };
  const ticketId = id(2);
  const onTicket: Shop['onTicket'] = (type, payload = {}) => ({
    type,
    entityType: 'repair_ticket',
    entityId: ticketId,
    payload,
  });
  let ticks = 0;
  const counter: Shop['counter'] = (...specs) =>
    push(specs.map((spec) => builder.append({ timestamp: clock + (ticks += 1), ...spec })));
  const photo = (n: number): MediaRef => ({
    mediaId: id(0x100 + n),
    sha256: 'd'.repeat(64),
    mime: 'image/jpeg',
    type: 'image',
    sizeBytes: 50_000,
    capturedAt: MORNING,
    location: null,
    userId: world.userId,
    deviceId: world.deviceId,
  });
  const code = statusCodeFor(
    { tenantId: world.tenantId, storeId: world.storeId, ticketId },
    NONCE,
    (data) => serverCryptoPort.sha256(data),
  );
  await push([builder.genesis()]);
  await counter(
    {
      type: REPAIR_OP.storeMessagesChanged,
      entityType: 'repair_store_messages',
      entityId: world.storeId,
      payload: { sends: true, monthlyLimit: over.limit ?? 500_000 },
    },
    {
      type: 'repair.customer_registered',
      entityType: 'repair_customer',
      entityId: id(3),
      payload: { name: 'Yohanis Wenda', phone: over.phone ?? '0812-3456-7890' },
    },
    {
      ...onTicket('repair.ticket_opened', {
        ticketNumber: formatTicketNumber(world.deviceId, 1),
        customerId: id(3),
        device: {
          brand: 'Samsung',
          model: 'Galaxy A14',
          color: 'Hitam',
          imei: null,
          passcode: null,
        },
        complaint: 'Layar retak',
        intakeNotes: '',
        checklist: [{ item: 'screen', label: null, state: 'issue', note: '' }],
        peripherals: [],
        estimatedReadyAt: MORNING + DAY,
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
    onTicket('repair.status_link_made', { code, nonce: NONCE }),
    ...(over.agreed === undefined || over.agreed
      ? [onTicket(REPAIR_OP.messagesAgreedSet, { agreed: true })]
      : []),
    { ...onTicket('repair.ticket_claimed', { from: null }), schemaVersion: 2 },
    onTicket('repair.work_photos_added', { stage: 'before', photos: [photo(1)] }),
    { ...onTicket('repair.work_started'), schemaVersion: 2 },
    onTicket('repair.work_photos_added', { stage: 'after', photos: [photo(2)] }),
  );
  return {
    world,
    deps,
    ticketId,
    code,
    connectionId,
    counter,
    onTicket,
    look: () => sendAutomaticMessages(deps),
    report: async (state, category) => {
      const { reference } = whatsapp.sent.at(-1)!;
      await recordDelivery(deps, world.tenantId, connectionId, {
        reference,
        providerMessageId: `wamid.${reference}`,
        state,
        ...(category === undefined ? {} : { charge: { category, charged: true } }),
      });
    },
    told: async () => {
      const rows = await db
        .selectFrom('repairTicketEvents')
        .select(['kind', 'detailJson'])
        .where('ticketId', '=', ticketId)
        .where('kind', 'in', [
          REPAIR_OP.priceChangeAsked,
          REPAIR_OP.pickupReminded,
          REPAIR_OP.messageFailed,
        ])
        .orderBy('at')
        .orderBy('id')
        .execute();
      return rows.map((row) => {
        const { failure } = JSON.parse(row.detailJson) as { failure?: string };
        return `${row.kind.slice('repair.'.length)}${failure === undefined ? '' : `:${failure}`}`;
      });
    },
  };
}

const priceAsked = (s: Shop) =>
  s.counter(
    s.onTicket('repair.quote_change_proposed', {
      lineId: `01920000-0000-7000-8000-${String(clock).padStart(12, '0').slice(-12)}`,
      kind: 'part',
      description: 'Baterai',
      amount: 250_000,
      reason: 'Baterai kembung',
    }),
  );
const waitingLines = async (s: Shop) =>
  (
    await db
      .selectFrom('repairQuoteLines')
      .select('id')
      .where('ticketId', '=', s.ticketId)
      .where('status', '=', 'proposed')
      .orderBy('createdAt')
      .execute()
  ).map((line) => line.id);
const askedByStaff = async (s: Shop) =>
  s.counter(s.onTicket(REPAIR_OP.priceChangeAsked, { lineIds: await waitingLines(s) }));
const declined = (s: Shop, lineId: string) =>
  s.counter(s.onTicket('repair.quote_proposal_declined', { lineId, note: '' }));
const repaired = (s: Shop) =>
  s.counter({ ...s.onTicket('repair.marked_repaired', { note: '' }), schemaVersion: 2 });
const remindedByStaff = (s: Shop) => s.counter(s.onTicket(REPAIR_OP.pickupReminded));
const templates = () => whatsapp.sent.map((message) => message.template);
/** Moves the clock to `hours`.00 at the store, `days` after the test's morning. */
const at = (days: number, hours = 10) => {
  clock = storeTime(2026, 12, 10 + days, hours);
};

describe('a price change', () => {
  test('is sent once, with the new total and the status link, two minutes after it was asked', async () => {
    const s = await shop();
    await priceAsked(s);
    clock += MINUTE;
    await s.look();
    expect(whatsapp.sent).toEqual([]);

    clock += 2 * MINUTE;
    await s.look();
    await s.look();
    expect(whatsapp.sent).toMatchObject([
      {
        connectionId: s.connectionId,
        to: '6281234567890',
        template: 'servisan_harga_berubah',
        language: 'id',
        values: [
          'Yohanis',
          'Samsung Galaxy A14',
          expect.any(String),
          'Rp 900.000',
          `${SITE}/c/${s.code}`,
        ],
      },
    ]);
    expect(await s.told()).toEqual([]);

    await s.report({ status: 'delivered' });
    await s.look();
    await s.look();
    expect(await s.told()).toEqual(['price_change_asked']);
  });

  test('waits for the morning, and is not sent when staff asked meanwhile', async () => {
    const s = await shop();
    at(0, 20);
    await priceAsked(s);
    clock += HOUR;
    await s.look();
    expect(whatsapp.sent).toEqual([]);
    await askedByStaff(s);
    at(1, 8);
    await s.look();
    expect(whatsapp.sent).toEqual([]);
  });

  test('a second change is sent, even one made while the first message was still on its way', async () => {
    const s = await shop();
    await priceAsked(s);
    clock += 3 * MINUTE;
    await s.look();
    clock += MINUTE;
    await priceAsked(s);
    clock += MINUTE;
    // The word about the first message is recorded after the second change was made.
    await s.report({ status: 'delivered' });
    await s.look();
    expect(await s.told()).toEqual(['price_change_asked']);
    expect(whatsapp.sent).toHaveLength(1);
    clock += 2 * MINUTE;
    await s.look();
    expect(whatsapp.sent).toHaveLength(2);
    expect(whatsapp.sent[1]!.values).toContain('Rp 1.150.000');
  });

  test('taking one change back never asks again about another already asked', async () => {
    const s = await shop();
    await priceAsked(s);
    clock += MINUTE;
    await priceAsked(s);
    clock += 3 * MINUTE;
    await s.look();
    expect(whatsapp.sent).toHaveLength(1);
    await declined(s, (await waitingLines(s))[1]!);
    clock += MINUTE;
    await s.look();
    await s.report({ status: 'delivered' });
    await s.look();
    clock += HOUR;
    await s.look();
    expect(whatsapp.sent).toHaveLength(1);
  });

  test('holds back every other message until it is answered', async () => {
    const s = await shop();
    await priceAsked(s);
    clock += 3 * MINUTE;
    await s.look();
    clock += 3 * HOUR;
    await s.look();
    expect(templates()).toEqual(['servisan_harga_berubah']);
  });
});

describe('a phone that is ready', () => {
  test('two hours later, then on the reminder days, until staff told them or it was collected', async () => {
    const s = await shop();
    await repaired(s);
    clock += HOUR;
    await s.look();
    expect(templates()).toEqual([]);
    clock += HOUR + MINUTE;
    await s.look();
    await s.report({ status: 'sent' });
    await s.look();
    at(2);
    await s.look();
    expect(templates()).toEqual(['servisan_siap_diambil']);

    at(3);
    await s.look();
    await s.report({ status: 'read' });
    await s.look();
    expect(templates()).toEqual(['servisan_siap_diambil', 'servisan_belum_diambil']);
    expect(await s.told()).toEqual(['pickup_reminded', 'pickup_reminded']);

    // Day 14 is staff's own word, so nothing is sent.
    at(14, 7);
    await remindedByStaff(s);
    at(14);
    await s.look();
    expect(whatsapp.sent).toHaveLength(2);
  });

  test('the last reminder day is sent though the phone is flagged as not collected that day', async () => {
    const s = await shop();
    await repaired(s);
    at(14, 7);
    await remindedByStaff(s);
    at(30);
    await s.look();
    expect(templates()).toEqual(['servisan_belum_diambil']);
  });

  test('is not sent when staff told the customer within the two hours', async () => {
    const s = await shop();
    await repaired(s);
    clock += HOUR;
    await remindedByStaff(s);
    clock += 2 * HOUR;
    await s.look();
    expect(whatsapp.sent).toEqual([]);
  });

  test('waits while the latest Cek HP did not find the phone, and goes out once it is found', async () => {
    const s = await shop();
    const checked = (found: string[], missing: string[], n: number) =>
      s.counter({
        type: REPAIR_OP.phonesChecked,
        entityType: 'repair_phone_check',
        entityId: `01920000-0000-7000-8000-00000000c00${String(n)}`,
        payload: { found, missing, shelf: missing.length > 0 },
      });
    await repaired(s);
    clock += HOUR;
    await checked([], [s.ticketId], 1);
    clock += 2 * HOUR;
    await s.look();
    expect(whatsapp.sent).toEqual([]);

    await checked([s.ticketId], [], 2);
    clock += MINUTE;
    await s.look();
    expect(templates()).toEqual(['servisan_siap_diambil']);
  });

  test('waits for the next open day when the store is closed, by its week or a closed date', async () => {
    const s = await shop();
    await repaired(s);
    // 10 December 2026 is a Thursday.
    await s.counter({
      type: REPAIR_OP.storeClosureAdded,
      entityType: 'repair_store_closure',
      entityId: '01920000-0000-7000-8000-00000000c0a1',
      payload: { fromDay: '2026-12-10', toDay: '2026-12-11', note: null },
    });
    clock += 3 * HOUR;
    await s.look();
    clock += DAY;
    await s.look();
    expect(whatsapp.sent).toEqual([]);
    clock += DAY;
    await s.look();
    expect(templates()).toEqual(['servisan_siap_diambil']);
  });

  test('goes to the customer under the record they are kept under, and a stop on either holds', async () => {
    const s = await shop();
    const kept = '01920000-0000-7000-8000-00000000c0b1';
    await s.counter(
      {
        type: 'repair.customer_registered',
        entityType: 'repair_customer',
        entityId: kept,
        payload: { name: 'Ibu Ana Wanma', phone: '081355556666' },
      },
      {
        ...s.onTicket('repair.customer_joined', { into: kept }),
        entityType: 'repair_customer',
        entityId: (
          await db.selectFrom('repairTickets').select('customerId').executeTakeFirstOrThrow()
        ).customerId,
      },
    );
    await repaired(s);
    clock += 3 * HOUR;
    await s.look();
    expect(whatsapp.sent.map(({ to, values }) => [to, values[0]])).toEqual([
      ['6281355556666', 'Ibu Ana'],
    ]);

    const from = { tenantId: s.world.tenantId, storeId: s.world.storeId, writtenAt: clock };
    const at = (number: string) =>
      s.deps.forTenant(from.tenantId, (tdb) =>
        ticketsMessagedAt(tdb as never, from, number, clock),
      );
    expect(await at('6281355556666')).toEqual([s.ticketId]);
    expect(await stopIfAsked(s.deps, { ...from, from: '6281234567890', text: 'BERHENTI' })).toBe(1);
    expect(await at('6281355556666')).toEqual([]);
  });

  test('says what the customer gets back when the deposit is above the bill', async () => {
    const s = await shop();
    await s.counter({
      ...s.onTicket('repair.ticket_cancelled', { reason: 'Batal', fee: 0, standardFee: 0 }),
      schemaVersion: 2,
    });
    const due = {
      ticketId: s.ticketId,
      about: 'pickup',
      occasion: 'ready:1',
      to: '6281234567890',
      customerName: 'Yohanis Wenda',
      statusCode: s.code,
      reminder: false,
      cancelled: true,
      lineIds: [],
    } as const;
    const read = await s.deps.forTenant(s.world.tenantId, (tdb) =>
      readCustomerStatus(
        tdb as unknown as Parameters<typeof readCustomerStatus>[0],
        { tenantId: s.world.tenantId, storeId: s.world.storeId, ticketId: s.ticketId },
        'Toko',
        clock,
      ),
    );
    if (read.kind !== 'found') throw new Error('no status');
    const left = (paid: number) =>
      automaticMessage(due, { ...read.status, money: { total: 50_000, paid } }, SITE).values[3];
    expect(left(0)).toBe('Rp 50.000');
    expect(left(50_000)).toBe('Rp 0');
    expect(left(200_000)).toBe('Rp 0 (dikembalikan ke Anda Rp 150.000)');
  });

  test('goes to the number as it stands when it is sent', async () => {
    const s = await shop();
    await repaired(s);
    clock += 3 * HOUR;
    let corrected = false;
    const forTenant: ForTenant = async (tenantId, fn) => {
      const answer = await s.deps.forTenant(tenantId, fn);
      // The messages due were read; the counter puts the number right before this one goes out.
      const due = (answer as { due?: readonly unknown[] } | null | undefined)?.due;
      if (!corrected && due !== undefined && due.length > 0) {
        corrected = true;
        await db.updateTable('repairCustomers').set({ phone: '0813-1111-2222' }).execute();
      }
      return answer;
    };
    await sendAutomaticMessages({ ...s.deps, forTenant });
    expect(corrected).toBe(true);
    expect(whatsapp.sent.map((message) => message.to)).toEqual(['6281311112222']);
  });

  test('a cancelled servisan is taken back, in its own words', async () => {
    const s = await shop();
    await s.counter({
      ...s.onTicket('repair.ticket_cancelled', { reason: 'Batal', fee: 0, standardFee: 0 }),
      schemaVersion: 2,
    });
    clock += 3 * HOUR;
    await s.look();
    expect(templates()).toEqual(['servisan_batal_siap_diambil']);
  });
});

describe('who is never messaged', () => {
  test.each([
    ['a customer who was not asked or said Tidak', { agreed: false }],
    ['a number WhatsApp cannot take', { phone: '0967-5312' }],
  ])('%s', async (_who, over) => {
    const s = await shop(over);
    await repaired(s);
    clock += 3 * HOUR;
    await s.look();
    expect(whatsapp.sent).toEqual([]);
    expect(await s.told()).toEqual([]);
  });

  test('one who wrote BERHENTI, whatever else they write', async () => {
    const s = await shop();
    clock += MINUTE;
    const from = {
      tenantId: s.world.tenantId,
      storeId: s.world.storeId,
      from: '6281234567890',
      writtenAt: clock,
    };
    expect(await stopIfAsked(s.deps, { ...from, text: 'setuju, jangan berhenti' })).toBe(0);
    expect(await stopIfAsked(s.deps, { ...from, from: '6289999999999', text: 'BERHENTI' })).toBe(0);
    expect(await stopIfAsked(s.deps, { ...from, text: ' Berhenti. ' })).toBe(1);
    expect(await stopIfAsked(s.deps, { ...from, text: 'berhenti' })).toBe(0);
    await repaired(s);
    clock += 3 * HOUR;
    await s.look();
    expect(whatsapp.sent).toEqual([]);
  });

  test('one whose BERHENTI arrives at the linked number, once, and not from an old chat', async () => {
    const s = await shop();
    const { tenantId } = s.world;
    const sealer = createSecretSealer(randomBytes(32).toString('base64'));
    await db
      .updateTable('whatsappConnections')
      .set({
        webhookSecretSealed: sealer.seal('kunci', webhookSecretContext(tenantId, s.connectionId)),
      })
      .execute();
    const arrives = (field: string, value: object) => {
      const raw = JSON.stringify({
        object: 'whatsapp_business_account',
        entry: [
          {
            changes: [
              { field, value: { metadata: { display_phone_number: '628111222333' }, ...value } },
            ],
          },
        ],
      });
      return takeIncoming(
        { ...s.deps, whatsappSealer: sealer },
        { tenantId, connectionId: s.connectionId, secret: 'kunci' },
        () => Promise.resolve(raw),
      );
    };
    const stop = (id: string) => ({
      from: '6281234567890',
      id,
      timestamp: String(Math.floor(clock / 1000)),
      type: 'text',
      text: { body: 'BERHENTI' },
    });
    const agreed = async () =>
      (
        await db
          .selectFrom('repairTicketMessages')
          .select('agreed')
          .where('ticketId', '=', s.ticketId)
          .executeTakeFirstOrThrow()
      ).agreed;
    const old = [{ threads: [{ id: '6281234567890', messages: [stop('old')] }] }];
    clock += MINUTE;
    expect(await arrives('history', { history: old })).toBe('taken');
    expect(await agreed()).toBe(1);
    const first = stop('new');
    // A person's own number stops nothing, until the store sends from it.
    await db
      .updateTable('whatsappConnections')
      .set({ storeId: null, userId: s.world.userId })
      .execute();
    expect(await arrives('messages', { messages: [stop('own')] })).toBe('taken');
    expect(await agreed()).toBe(1);
    await db
      .insertInto('whatsappPersonalStores')
      .values({ storeId: s.world.storeId, tenantId, connectionId: s.connectionId })
      .execute();
    expect(await arrives('messages', { messages: [first] })).toBe('taken');
    expect(await agreed()).toBe(0);
    // They said Ya again at the counter: neither the same post again nor one written before it, but
    // late, undoes that.
    clock += MINUTE;
    const before = stop('late');
    clock += MINUTE;
    await s.counter(s.onTicket(REPAIR_OP.messagesAgreedSet, { agreed: true }));
    expect(await arrives('messages', { messages: [first] })).toBe('taken');
    expect(await arrives('messages', { messages: [before] })).toBe('taken');
    expect(await agreed()).toBe(1);
    // Mistyped, then put right.
    clock += MINUTE;
    const edit = {
      ...stop('e1'),
      type: 'edit',
      edit: { original_message_id: 'typo', message: { type: 'text', text: { body: 'berhenti' } } },
    };
    expect(await arrives('messages', { messages: [edit] })).toBe('taken');
    expect(await agreed()).toBe(0);
  });

  test('anyone, once the store turned it off', async () => {
    const s = await shop();
    await repaired(s);
    clock += 3 * HOUR;
    await s.counter({
      type: REPAIR_OP.storeMessagesChanged,
      entityType: 'repair_store_messages',
      entityId: s.world.storeId,
      payload: { sends: false, monthlyLimit: 500_000 },
    });
    await s.look();
    expect(whatsapp.sent).toEqual([]);
  });
});

describe('a message that did not go out', () => {
  test('says why at once, and is not sent again until the next reminder day', async () => {
    const s = await shop();
    await repaired(s);
    clock += 3 * HOUR;
    whatsapp.error = new WhatsAppRefusal('unreachable');
    await s.look();
    await s.look();
    expect(whatsapp.sent).toHaveLength(1);
    expect(await s.told()).toEqual(['message_failed:unreachable']);
    whatsapp.error = null;
    at(3);
    await s.look();
    expect(templates()).toEqual(['servisan_siap_diambil', 'servisan_siap_diambil']);
  });

  test('a store with no number says so', async () => {
    const s = await shop({ connected: false });
    await repaired(s);
    clock += 3 * HOUR;
    await s.look();
    await s.look();
    expect(whatsapp.sent).toEqual([]);
    expect(await s.told()).toEqual(['message_failed:notConnected']);
  });

  test('is tried three times when WhatsApp asks for later', async () => {
    const s = await shop();
    await repaired(s);
    clock += 3 * HOUR;
    whatsapp.error = new WhatsAppRefusal('tryLater');
    for (let minute = 0; minute < 60; minute += 5) {
      await s.look();
      clock += 5 * MINUTE;
    }
    expect(whatsapp.sent).toHaveLength(3);
    expect(new Set(whatsapp.sent.map((message) => message.reference)).size).toBe(3);
    expect(await s.told()).toEqual(['message_failed:refused']);
  });

  test('is given up the next day when the store stopped trying in between', async () => {
    const s = await shop();
    await repaired(s);
    clock += 3 * HOUR;
    whatsapp.error = new WhatsAppRefusal('tryLater');
    await s.look();
    await remindedByStaff(s);
    clock += 15 * HOUR;
    await s.look();
    expect(whatsapp.sent).toHaveLength(1);
    expect(
      (await db.selectFrom('whatsappAutomatic').select('outcome').execute()).map((r) => r.outcome),
    ).toEqual(['failed']);
    expect(await s.told()).toEqual(['pickup_reminded']);
  });

  test('no word for an hour counts as not told, and late word of delivery corrects it', async () => {
    const s = await shop();
    await repaired(s);
    clock += 3 * HOUR;
    whatsapp.error = new Error('timeout');
    await s.look();
    expect(await s.told()).toEqual([]);
    clock += 61 * MINUTE;
    await s.look();
    expect(await s.told()).toEqual(['message_failed:noAnswer']);
    await s.report({ status: 'delivered' });
    clock += MINUTE;
    await s.look();
    expect(whatsapp.sent).toHaveLength(1);
    expect(await s.told()).toEqual(['message_failed:noAnswer', 'pickup_reminded']);
  });

  test('a failure after "sent" puts the customer back on the list, unless staff told them', async () => {
    const s = await shop();
    await repaired(s);
    clock += 3 * HOUR;
    await s.look();
    await s.report({ status: 'sent' });
    clock += MINUTE;
    await s.look();
    await s.report({ status: 'failed', failure: 'unreachable' });
    clock += MINUTE;
    await s.look();
    // The servisan no longer says they were told.
    expect(await s.told()).toEqual(['message_failed:unreachable']);

    const other = await shop();
    await repaired(other);
    clock += 3 * HOUR;
    await other.look();
    await remindedByStaff(other);
    await other.report({ status: 'failed', failure: 'unreachable' });
    await other.look();
    expect(await other.told()).toEqual(['pickup_reminded']);
  });
});

describe('the monthly limit', () => {
  test('warns the owners once at 80%, stops at the limit, and starts again next month', async () => {
    // Room for one message: 357 of 400 is past 80%, and a second would pass the limit.
    const s = await shop({ limit: 10_000 });
    await db
      .updateTable('repairStoreMessages')
      .set({ monthlyLimit: 400 })
      .where('storeId', '=', s.world.storeId)
      .execute();
    const alerts = async () =>
      (
        await db.selectFrom('whatsappLimitAlerts').select('percent').orderBy('percent').execute()
      ).map((row) => row.percent);
    await priceAsked(s);
    clock += 3 * MINUTE;
    await s.look();
    await s.look();
    expect(whatsapp.sent).toHaveLength(1);
    expect(await alerts()).toEqual([80]);
    const status = await forTenant(s.world.tenantId, (tdb) =>
      automaticStatus(tdb, s.world.storeId, clock),
    );
    expect(status).toEqual({
      phoneNumber: '628111222333',
      connected: true,
      messages: 1,
      spent: 357,
      nextCost: 357,
    });

    await priceAsked(s);
    clock += 3 * MINUTE;
    await s.look();
    await s.look();
    expect(whatsapp.sent).toHaveLength(1);
    expect(await s.told()).toEqual(['message_failed:limit']);
    expect(await alerts()).toEqual([80, 100]);

    // A higher limit is a new one to warn about: 714 of 800 is past 80% again.
    await db
      .updateTable('repairStoreMessages')
      .set({ monthlyLimit: 800 })
      .where('storeId', '=', s.world.storeId)
      .execute();
    await priceAsked(s);
    clock += 3 * MINUTE;
    await s.look();
    expect(whatsapp.sent).toHaveLength(2);
    expect(await alerts()).toEqual([80, 80, 100]);

    clock = storeTime(2027, 1, 1, 9);
    await priceAsked(s);
    clock += 3 * MINUTE;
    await s.look();
    expect(whatsapp.sent).toHaveLength(3);
  });

  test('counts a message WhatsApp charged as marketing at its own price, and a failed one not', async () => {
    const s = await shop();
    await repaired(s);
    clock += 3 * HOUR;
    await s.look();
    await s.report({ status: 'delivered' }, 'marketing');
    const spent = () =>
      forTenant(s.world.tenantId, (tdb) => automaticStatus(tdb, s.world.storeId, clock));
    expect(await spent()).toMatchObject({ messages: 1, spent: 587 });
    const other = await shop();
    await repaired(other);
    clock += 3 * HOUR;
    whatsapp.error = new WhatsAppRefusal('payment');
    await other.look();
    expect(
      await forTenant(other.world.tenantId, (tdb) =>
        automaticStatus(tdb, other.world.storeId, clock),
      ),
    ).toMatchObject({ messages: 0, spent: 0 });
  });
});

test('two servers looking at once send one message', async () => {
  const s = await shop();
  await repaired(s);
  clock += 3 * HOUR;
  await Promise.all([s.look(), s.look(), s.look()]);
  expect(whatsapp.sent).toHaveLength(1);
});

describe("a store that sends from an owner's own WhatsApp", () => {
  const personal = async () => {
    const s = await shop();
    const { tenantId, storeId, userId } = s.world;
    await db
      .updateTable('whatsappConnections')
      .set({ storeId: null, userId })
      .where('id', '=', s.connectionId)
      .execute();
    await db
      .insertInto('whatsappPersonalStores')
      .values({ storeId, tenantId, connectionId: s.connectionId })
      .execute();
    return s;
  };

  const settings = async (storeId: string) => {
    const row = await db
      .selectFrom('repairStoreMessages')
      .select(['sends', 'monthlyLimit'])
      .where('storeId', '=', storeId)
      .executeTakeFirstOrThrow();
    return { ...row, monthlyLimit: Number(row.monthlyLimit) };
  };

  test('sends its messages from there', async () => {
    const s = await personal();
    await repaired(s);
    clock += 3 * HOUR;
    await s.look();
    expect(whatsapp.sent).toHaveLength(1);
  });

  test('switches them off when it leaves the number, so intake stops asking', async () => {
    const s = await personal();
    const { tenantId, storeId, userId } = s.world;
    const acting = { tenantId, userId, deviceStoreId: storeId, provesDecisions: true };
    clock += MINUTE;
    await unlink(s.deps, acting, s.connectionId, storeId);
    expect(await settings(storeId)).toEqual({ sends: 0, monthlyLimit: 500_000 });
    // Nothing is tried, so nothing fails: the counter tells the customer as it always could.
    await repaired(s);
    clock += 3 * HOUR;
    await s.look();
    expect(whatsapp.sent).toEqual([]);
    expect(await db.selectFrom('whatsappAutomatic').selectAll().execute()).toEqual([]);
    // Ended again, by a second tap: nothing more to say.
    await unlink(s.deps, acting, s.connectionId, storeId);
  });

  test('switches them off once its person is no longer a main owner', async () => {
    const s = await personal();
    const { storeId, userId } = s.world;
    await db.deleteFrom('userRoles').where('userId', '=', userId).execute();
    clock += MINUTE;
    await checkLinks({
      ...s.deps,
      whatsappSealer: createSecretSealer(Buffer.alloc(32).toString('base64')),
      whatsappHealth: () => Promise.resolve('works'),
    });
    expect(await settings(storeId)).toEqual({ sends: 0, monthlyLimit: 500_000 });
  });
});

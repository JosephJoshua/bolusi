// A repair done by another of the business's stores ("Servis di luar", store-jobs.ts): the first
// store sends the phone and keeps its customer, the other takes it in as a servisan of its own, and
// what that servisan comes to is what the first owes. Each step is judged and folded as the server
// would, then reaches the other store.
import { afterEach, beforeAll, describe, expect, test } from 'vitest';

import { refusalKeyOf } from '@bolusi/core';
import { initI18n } from '@bolusi/i18n';
import type { SignedOperation } from '@bolusi/schemas';
import { sql } from 'kysely';

import { monthOf } from '../src/pay/index.js';
import { readTakenBackStoreJobs } from '../src/repair/below-list-flags.js';
import { claimPutIntoRusak } from '../src/repair/claim-reason.js';
import { REPAIR_OP } from '../src/repair/constants.js';
import { repairAbilities, ticketActions } from '../src/repair/flows.js';
import enCatalog from '../src/repair/i18n/en.json' with { type: 'json' };
import idCatalog from '../src/repair/i18n/id.json' with { type: 'json' };
import { registerRepairCatalog } from '../src/repair/i18n.js';
import { forStoreFact, lostOutsideNote, storeJobBill } from '../src/repair/labels.js';
import type { OutsideJobMoney } from '../src/repair/outside-jobs.js';
import type { TicketDetailRow } from '../src/repair/queries.js';
import { repairOperations } from '../src/repair/operations.js';
import type { StoreJobRow } from '../src/repair/store-jobs.js';
import { storeJobIntakeDraft } from '../src/repair/store-jobs-view.js';
import { warrantyUntil } from '../src/repair/intake-options.js';
import { storeJobFollowUp } from '../src/system-writes.js';
import {
  intake,
  openRepairHarness,
  paidHandover,
  type RepairHarness,
} from './support/repair-harness.js';

const DAY = 86_400_000;
const PRICE = 350_000;
const THIRD_STORE = '01920000-0000-7000-8000-00000000c0c0';

beforeAll(() => {
  initI18n({ locale: 'id' });
  registerRepairCatalog({ id: idCatalog, en: enCatalog });
});

const open: RepairHarness[] = [];
afterEach(async () => {
  for (const h of open.splice(0)) await h.close();
});

/** Two stores of one business, a device each, and the server between them. */
async function stores(seed: number) {
  const first = await openRepairHarness(seed);
  const shared = {
    tenantId: first.tenantId,
    users: [
      first.cashierId,
      first.technicianId,
      first.technician2Id,
      first.zeroUserId,
      first.ownerId,
      first.storeOwnerId,
    ],
  };
  const second = await openRepairHarness(seed + 1, {
    ...shared,
    storeId: '01920000-0000-7000-8000-00000000b0b0',
  });
  const server = await openRepairHarness(seed + 2, { ...shared, storeId: first.storeId });
  open.push(first, second, server);
  const heard = new Map<RepairHarness, number>([
    [first, 0],
    [second, 0],
  ]);
  let arrived = 0;
  /** What a device wrote since it last synced. */
  const unsent = async (from: RepairHarness): Promise<SignedOperation[]> => {
    const ops = (await from.ownOps()).slice(heard.get(from));
    heard.set(from, heard.get(from)! + ops.length);
    return ops;
  };
  /**
   * Syncs one store: the server judges each op, and the other store gets those that name it.
   * `offline`: it had not heard of what the other did meanwhile, by the times it says; `pulled`: it
   * had all the same. What stands for an owner to look at is in `flags`.
   */
  const flags: string[] = [];
  const sync = async (
    from: RepairHarness,
    offline = false,
    pulled = false,
  ): Promise<SignedOperation[]> => {
    const to = from === first ? second : first;
    const ops = await unsent(from);
    for (const op of ops) {
      await server.checkRule(op, undefined, {
        storeKind: () => Promise.resolve('store'),
        unheard: (ids) => Promise.resolve(new Set(offline ? ids : [])),
        pulled: () => Promise.resolve(pulled),
        stands: (refusal) => flags.push(refusal),
      });
      arrived += 1;
      await server.deliverPulled(op, arrived);
      const other = repairOperations[op.type]?.otherStore?.(op.payload);
      if (other === to.storeId) await to.deliverPulled(op, arrived);
    }
    return ops;
  };
  /** What the server writes of the second store's servisan by itself, sent to both stores. */
  const followUp = async (ticketId: string): Promise<string | null> => {
    const write = await storeJobFollowUp.write(
      server.db as never,
      { tenantId: first.tenantId, storeId: second.storeId },
      ticketId,
    );
    if (write === null) return null;
    const last = (await second.ownOps()).at(-1)!;
    arrived += 1;
    const op = {
      ...last,
      ...write,
      id: `01920000-0000-7000-8000-0000000d${arrived.toString(16).padStart(4, '0')}`,
      timestamp: last.timestamp + 1,
      // The system device's own chain.
      deviceId: '01920000-0000-7000-8000-00000000d0d0',
      seq: arrived,
      source: 'system',
    } as unknown as SignedOperation;
    await server.checkRule(op, undefined, { bySystem: true });
    for (const h of [server, first, second]) await h.deliverPulled(op, arrived);
    return op.type;
  };
  return { first, second, server, unsent, sync, flags, followUp };
}

const ticketOf = async (h: RepairHarness, ticketId: string): Promise<TicketDetailRow> =>
  (await h.query('getTicket', { ticketId }, h.ownerId)).rows[0] as TicketDetailRow;
const incoming = async (h: RepairHarness): Promise<readonly StoreJobRow[]> =>
  (await h.query('storeJobs', {}, h.cashierId)).rows as unknown as StoreJobRow[];
const owed = async (h: RepairHarness, ticketId: string) =>
  (await h.query('outsideJobs', { ticketId }, h.cashierId)).rows as unknown as OutsideJobMoney[];

async function sent(
  first: RepairHarness,
  toStoreId: string,
  over: Record<string, unknown> = {},
): Promise<string> {
  const { ticketId } = (await first.run('openTicket', intake(first, over), first.cashierId)) as {
    ticketId: string;
  };
  await first.run(
    'sendDeviceOut',
    { ticketId, to: 'Toko B', phone: null, note: 'Mati total', photo: first.photo(20), toStoreId },
    first.cashierId,
  );
  return ticketId;
}

async function taken(second: RepairHarness, over: Record<string, unknown> = {}): Promise<string> {
  const [job] = await incoming(second);
  const { ticketId } = (await second.run(
    'openTicket',
    intake(second, {
      customer: { name: 'Toko A', phone: '' },
      quoteLines: [{ kind: 'labour', description: 'Ganti IC', amount: PRICE }],
      storeJob: { id: job!.id, fromStoreId: job!.fromStoreId },
      ...over,
    }),
    second.cashierId,
  )) as { ticketId: string };
  return ticketId;
}

async function repaired(
  second: RepairHarness,
  ticketId: string,
  over: Record<string, unknown> = {},
): Promise<void> {
  await second.run(
    'startWork',
    { ticketId, beforePhotos: [second.photo(21)] },
    second.technicianId,
  );
  await second.run(
    'markRepaired',
    { ticketId, afterPhotos: [second.photo(22)], ...over },
    second.technicianId,
  );
}

/** Handed to the first store, which pays later. */
const handedLater = async (second: RepairHarness, ticketId: string, by = second.cashierId) =>
  second.run(
    'returnDevice',
    (await paidHandover(second, ticketId, {
      payments: [],
      unpaidReason: 'Dibayar Toko A nanti',
    })) as never,
    by,
  );

const refusal = async (step: Promise<unknown>): Promise<string> => {
  try {
    await step;
  } catch (error) {
    return refusalKeyOf(error) ?? String(error);
  }
  return 'accepted';
};

describe('a phone repaired by another store', () => {
  test('goes there, is repaired as its own servisan, and is owed at what that came to', async () => {
    const { first, second, server, sync } = await stores(7001);
    const ticketId = await sent(first, second.storeId);
    expect((await ticketOf(first, ticketId)).storeJob).toMatchObject({
      toStoreId: second.storeId,
      takenAt: null,
      price: null,
    });
    await sync(first);
    const [job] = await incoming(second);
    expect(job).toMatchObject({
      fromStoreId: first.storeId,
      ticketNumber: (await ticketOf(first, ticketId)).ticketNumber,
      deviceModel: 'Galaxy A14',
      note: 'Mati total',
      customerId: null,
    });

    const theirs = await taken(second);
    expect(await incoming(second)).toEqual([]);
    expect((await ticketOf(second, theirs)).forStore).toMatchObject({
      fromStoreId: first.storeId,
      ticketNumber: job!.ticketNumber,
    });
    await repaired(second, theirs);
    // Unpaid without an owner: the other store pays what it owes later.
    await handedLater(second, theirs);
    await sync(second);
    expect((await ticketOf(first, ticketId)).storeJob).toMatchObject({
      price: PRICE,
      repaired: true,
    });

    // A price typed at the first store does not replace the bill.
    await first.run('takeDeviceBack', { ticketId, note: '', price: 1_000 }, first.cashierId);
    await sync(first);
    for (const h of [first, server]) {
      const ticket = await ticketOf(h, ticketId);
      expect(ticket.storeJob).toBeNull();
      expect(ticket.outsideJobs).toMatchObject([
        { technician: 'Toko B', price: PRICE, theirBill: true },
      ]);
    }
    expect(await owed(first, ticketId)).toMatchObject([{ price: PRICE, stage: 'owed' }]);
    const [trip] = (await ticketOf(first, ticketId)).outsideJobs;
    expect(
      await refusal(
        first.run('priceOutsideJob', { ticketId, jobId: trip!.id, price: 5 }, first.ownerId),
      ),
    ).toBe('repair.refusal.outsidePriceTheirs');

    // The next phone from that store finds it as a customer already.
    await sent(first, second.storeId);
    await sync(first);
    expect((await incoming(second))[0]!.customerId).toBe(
      (await ticketOf(second, theirs)).customerId,
    );
  });

  test('a bill that comes after the phone is back replaces what was filled in meanwhile', async () => {
    const { first, second, sync } = await stores(7011);
    const ticketId = await sent(first, second.storeId);
    await sync(first);
    const theirs = await taken(second);
    await sync(second);
    await repaired(second, theirs);
    await handedLater(second, theirs);
    // The other store is still offline: its bill is not known yet, so the price is filled in here.
    await first.run('takeDeviceBack', { ticketId, note: '' }, first.cashierId);
    const [trip] = (await ticketOf(first, ticketId)).outsideJobs;
    expect(trip).toMatchObject({ price: null, theirBill: false });
    await first.run(
      'priceOutsideJob',
      { ticketId, jobId: trip!.id, price: 300_000 },
      first.cashierId,
    );
    expect(await owed(first, ticketId)).toMatchObject([{ price: 300_000 }]);
    await sync(first);
    await sync(second);
    expect(await owed(first, ticketId)).toMatchObject([{ price: PRICE }]);
  });

  test('work done offline there stands after the phone is back, and its bill replaces the price', async () => {
    const { first, second, server, sync, flags } = await stores(7201);
    const ticketId = await sent(first, second.storeId);
    await sync(first);
    const theirs = await taken(second);
    await repaired(second, theirs);
    await handedLater(second, theirs);
    second.advance(-DAY);
    first.advance(DAY);
    // Nothing of theirs is known here: taken back at nothing, then a price filled in.
    await first.run('takeDeviceBack', { ticketId, note: '' }, first.cashierId);
    const [trip] = (await ticketOf(first, ticketId)).outsideJobs;
    expect(trip).toMatchObject({ price: 0, theirBill: false });
    expect(await owed(first, ticketId)).toMatchObject([{ stage: 'settled' }]);
    await first.run('priceOutsideJob', { ticketId, jobId: trip!.id, price: 5_000 }, first.ownerId);
    await sync(first);
    // Their store hears of it only once its own work is on the server.
    await sync(second, true);
    expect(flags).toEqual(['repair.refusal.storeJobTakenBack']);
    // Their owner reads it in Perlu dicek as the servisan opened there, by the job it is flagged on.
    const [{ id: jobId }] = (await second.db
      .selectFrom('repairStoreJobs')
      .select('id')
      .execute()) as [{ id: string }];
    const port = (query: unknown) => ({ userId: second.ownerId, hasPermission: () => true, query });
    const conflicts = port(() =>
      Promise.resolve({
        rows: [{ id: 'c-1', entityId: jobId, authors: [second.cashierId], detectedAt: 1 }],
      }),
    );
    const rt = port((name: 'listTickets', input: unknown) =>
      second.query(name, input as never, second.ownerId),
    );
    expect(await readTakenBackStoreJobs(rt as never, conflicts as never)).toMatchObject([
      { conflictId: 'c-1', ticket: { id: theirs }, closedAt: expect.any(Number) },
    ]);
    for (const h of [first, server]) {
      expect((await ticketOf(h, ticketId)).outsideJobs).toMatchObject([
        { price: PRICE, theirBill: true },
      ]);
    }
    expect((await ticketOf(second, theirs)).forStore?.closedAt).not.toBeNull();
  });

  test('a phone back before it was taken in there cannot have been there', async () => {
    const { first, second, unsent, server, sync } = await stores(7211);
    const ticketId = await sent(first, second.storeId);
    await sync(first);
    await first.run('takeDeviceBack', { ticketId, note: '' }, first.cashierId);
    const [back, closed] = await unsent(first);
    second.advance(10 * DAY);
    await taken(second);
    await server.deliverPulled(back!, 800);
    await server.deliverPulled(closed!, 801);
    expect(await refusal(sync(second, true))).toBe('repair.refusal.storeJobTakenBack');
  });

  test.each([
    ['taken back', 'takeDeviceBack', { note: '' }],
    ['recorded lost', 'markDeviceLost', { reason: 'Hilang' }],
  ] as const)(
    'a device that had pulled the close of a phone %s cannot date its intake before it',
    async (_what, command, said) => {
      const { first, second, unsent, server, sync, flags } = await stores(7251);
      const ticketId = await sent(first, second.storeId);
      await sync(first);
      const theirs = await taken(second);
      first.advance(10 * DAY);
      await first.run(command, { ticketId, ...said } as never, first.ownerId);
      for (const [n, op] of (await unsent(first)).entries())
        await server.deliverPulled(op, 800 + n);
      expect(await refusal(sync(second, true, true))).toBe('repair.refusal.storeJobTakenBack');
      expect(flags).toEqual([]);
      expect(await ticketOf(second, theirs)).toBeDefined();
    },
  );

  test('a lost phone that was there all along is taken in, and that store sees it was closed', async () => {
    const { first, second, unsent, server, sync } = await stores(7221);
    const ticketId = await sent(first, second.storeId);
    await sync(first);
    const [job] = await incoming(second);
    await first.run('markDeviceLost', { ticketId, reason: 'Hilang di jalan' }, first.ownerId);
    const lost = await unsent(first);
    second.advance(10 * DAY);
    const theirs = await taken(second);
    for (const [n, op] of lost.entries()) await server.deliverPulled(op, 800 + n);
    await sync(second, true);
    const closing = lost.find((op) => op.entityId === job!.id)!;
    expect(forStoreFact(await ticketOf(second, theirs))?.closed).toBeNull();
    await second.deliverPulled(closing, 900);
    expect(forStoreFact(await ticketOf(second, theirs))?.closed).toContain(
      'mencatat HP ini sudah kembali atau hilang',
    );
  });

  test('HP hilang says who has the phone and how far it is', async () => {
    const { first, second, sync } = await stores(7231);
    const ticketId = await sent(first, second.storeId);
    const untaken = await sent(first, second.storeId);
    const note = async () => lostOutsideNote(await ticketOf(first, ticketId));
    expect(await note()).toBe(
      'HP dikirim ke Toko B, belum diterima di sana. Hubungi toko itu dulu.',
    );
    await sync(first);
    await taken(second);
    await sync(second);
    expect(await note()).toBe('HP ada di Toko B. Hubungi toko itu dulu.');
    // Never taken in there, and not called free: a bill may still come.
    const { storeJob } = await ticketOf(first, untaken);
    expect(storeJobBill(storeJob!, 'Toko B')).toEqual({
      amount: 'Belum ada biaya',
      note: 'Jika Toko B menagih, biaya diisi otomatis.',
    });
  });

  test('is found there by the first store’s number', async () => {
    const { first, second, sync } = await stores(7241);
    const ticketId = await sent(first, second.storeId);
    await sync(first);
    const { ticketNumber } = await ticketOf(first, ticketId);
    const found = async () =>
      (await second.query('searchTickets', { text: ticketNumber }, second.cashierId)).rows.map(
        (row) => row.id,
      );
    expect(await found()).toEqual([]);
    const theirs = await taken(second);
    expect(await found()).toEqual([theirs]);
  });

  test('pay worked out before that bill was heard stands, and one that had heard it does not', async () => {
    const { first, second, server, unsent, sync } = await stores(7031);
    await sql`ALTER TABLE operations ADD COLUMN received_at INTEGER AS (arrival_seq)`.execute(
      server.db,
    );
    await first.money(
      'moveCash',
      { kind: 'float', amount: 5_000_000, reason: 'Modal' },
      first.ownerId,
    );
    await first.pay('setStoreCommission', { commissionPercent: 40 }, first.ownerId);
    const ticketId = await sent(first, second.storeId);
    await sync(first);
    const theirs = await taken(second);
    await sync(second);
    await repaired(second, theirs);
    await handedLater(second, theirs);
    // Back at the first store with a price filled in, finished and paid for, before the bill.
    await first.run('takeDeviceBack', { ticketId, note: '' }, first.cashierId);
    const [trip] = (await ticketOf(first, ticketId)).outsideJobs;
    await first.run(
      'priceOutsideJob',
      { ticketId, jobId: trip!.id, price: 100_000 },
      first.cashierId,
    );
    await first.run('claimTicket', { ticketId }, first.technicianId);
    await first.run(
      'markRepaired',
      { ticketId, afterPhotos: [first.photo(23)] },
      first.technicianId,
    );
    await first.run(
      'returnDevice',
      (await paidHandover(first, ticketId)) as never,
      first.cashierId,
    );
    await sync(first);
    const heard = (
      await server.db
        .selectFrom('operations')
        .select((eb) => eb.fn.max<number>('arrivalSeq' as never).as('at'))
        .executeTakeFirstOrThrow()
    ).at;
    first.advance(3_600_000);
    const at = first.now();
    await first.pay(
      'payMonth',
      {
        userId: first.technicianId,
        month: monthOf(at),
        salary: 0,
        deduction: 0,
        account: 'cash',
        note: null,
        at,
      },
      first.ownerId,
    );
    const paying = await unsent(first);
    // The bill reaches the server first, and with it a smaller commission.
    await sync(second);
    const judge = async (deviceSyncedAt: number) => {
      for (const op of paying.filter((one) => one.type === 'pay.salary_paid')) {
        await server.checkRule(op, undefined, { deviceSyncedAt });
      }
    };
    expect(await refusal(judge(Number(heard)))).toBe('accepted');
    expect(await refusal(judge(Number(heard) + 1_000))).toBe('pay.refusal.commissionAboveOwed');
  });

  test('ends the same in whatever order the two stores are heard', async () => {
    const { first, second, unsent } = await stores(7021);
    const ticketId = await sent(first, second.storeId);
    const sending = await unsent(first);
    for (const [n, op] of sending.entries()) {
      if (repairOperations[op.type]?.otherStore !== undefined)
        await second.deliverPulled(op, n + 1);
    }
    const theirs = await taken(second);
    await repaired(second, theirs);
    await handedLater(second, theirs);
    const repairing = await unsent(second);
    await first.run('takeDeviceBack', { ticketId, note: '' }, first.cashierId);
    const back = await unsent(first);
    const seen: unknown[] = [];
    for (const [n, order] of [
      [...sending, ...repairing, ...back],
      [...sending, ...back, ...repairing],
      [...repairing, ...sending, ...back],
      [...repairing, ...back, ...sending],
    ].entries()) {
      const h = await openRepairHarness(7030 + n, {
        tenantId: first.tenantId,
        storeId: first.storeId,
        users: [
          first.cashierId,
          first.technicianId,
          first.technician2Id,
          first.zeroUserId,
          first.ownerId,
          first.storeOwnerId,
        ],
      });
      open.push(h);
      for (const [at, op] of order.entries()) await h.deliverPulled(op, at + 1);
      seen.push([
        (await ticketOf(h, ticketId)).outsideJobs,
        await h.db.selectFrom('repairStoreJobs').selectAll().execute(),
      ]);
    }
    expect(seen[0]).toMatchObject([[{ price: PRICE }], [{ price: PRICE, takenTicketId: theirs }]]);
    for (const one of seen) expect(one).toEqual(seen[0]);
  });

  /** Another device of the first store sends the phone to an outside technician, unheard. */
  async function sentElsewhere(seed: number) {
    const world = await stores(seed);
    const { first, second, server, unsent } = world;
    const { ticketId } = (await first.run('openTicket', intake(first), first.cashierId)) as {
      ticketId: string;
    };
    const opened = await unsent(first);
    const other = await openRepairHarness(seed + 5, {
      tenantId: first.tenantId,
      storeId: first.storeId,
      users: [
        first.cashierId,
        first.technicianId,
        first.technician2Id,
        first.zeroUserId,
        first.ownerId,
        first.storeOwnerId,
      ],
    });
    open.push(other);
    for (const [n, op] of opened.entries()) {
      for (const h of [server, other]) await h.deliverPulled(op, n + 1);
    }
    const send = (h: RepairHarness, to: string, toStoreId: string | null) =>
      h.run(
        'sendDeviceOut',
        { ticketId, to, phone: null, note: '', photo: h.photo(20), toStoreId },
        h.cashierId,
      );
    first.advance(60_000);
    await send(first, 'Toko B', second.storeId);
    await send(other, 'Pak Budi', null);
    const [trip] = (await other.ownOps()).slice(-1);
    return { ...world, ticketId, sending: await unsent(first), trip: trip! };
  }

  test('is not promised to another store when another device sent it to someone else', async () => {
    const { server, sending, trip } = await sentElsewhere(7301);
    await server.deliverPulled(trip, 50);
    expect(sending.map((op) => op.type)).toEqual([REPAIR_OP.deviceSentOut, REPAIR_OP.storeJobSent]);
    for (const op of sending) {
      expect(
        await refusal(
          server.checkRule(op, undefined, { storeKind: () => Promise.resolve('store') }),
        ),
      ).not.toBe('accepted');
    }
  });

  test('costs what the technician who had it asks, though another store was told of it', async () => {
    const { first, server, sending, trip, ticketId } = await sentElsewhere(7311);
    // As the server once took it: their trip refused, its job for the other store kept.
    await server.deliverPulled(trip, 50);
    await server.deliverPulled(sending[1]!, 51);
    const ticket = await ticketOf(server, ticketId);
    expect(ticket).toMatchObject({ outTo: 'Pak Budi', storeJob: null });
    expect(ticket.strayStoreJob).toMatchObject({ id: sending[1]!.entityId });
    await server.run('takeDeviceBack', { ticketId, note: '', price: 150_000 }, first.cashierId);
    expect((await ticketOf(server, ticketId)).outsideJobs).toMatchObject([
      { technician: 'Pak Budi', price: 150_000, theirBill: false },
    ]);
    // The other store no longer waits for it.
    const [job] = await server.db.selectFrom('repairStoreJobs').select('closedAt').execute();
    expect(job!.closedAt).not.toBeNull();
  });

  test('is taken in once, and not after the first store has it back', async () => {
    const { first, second, sync } = await stores(7041);
    const ticketId = await sent(first, second.storeId);
    await sync(first);
    const [job] = await incoming(second);
    const storeJob = { id: job!.id, fromStoreId: job!.fromStoreId };
    await taken(second);
    expect(
      await refusal(second.run('openTicket', intake(second, { storeJob }), second.cashierId)),
    ).not.toBe('accepted');

    const again = await sent(first, second.storeId);
    await sync(first);
    const [next] = await incoming(second);
    await first.run('takeDeviceBack', { ticketId: again, note: '' }, first.cashierId);
    await sync(first);
    expect(await incoming(second)).toEqual([]);
    expect(
      await refusal(
        second.run(
          'openTicket',
          intake(second, { storeJob: { id: next!.id, fromStoreId: next!.fromStoreId } }),
          second.cashierId,
        ),
      ),
    ).toBe('repair.refusal.storeJobTakenBack');
    // The first servisan is still out: taking it back closes its own job only.
    expect((await ticketOf(first, ticketId)).storeJob).not.toBeNull();
  });

  test('a lost phone is no longer waited for there', async () => {
    const { first, second, sync } = await stores(7051);
    const ticketId = await sent(first, second.storeId);
    await sync(first);
    await first.run('markDeviceLost', { ticketId, reason: 'Hilang di jalan' }, first.ownerId);
    await sync(first);
    expect(await incoming(second)).toEqual([]);
  });

  test('an unpaid handover without an owner is only for another store of the business', async () => {
    const { first, second, sync } = await stores(7061);
    const { ticketId: customers } = (await second.run(
      'openTicket',
      intake(second),
      second.cashierId,
    )) as { ticketId: string };
    await repaired(second, customers);
    expect(await refusal(handedLater(second, customers))).toBe('repair.refusal.unpaidOwnerOnly');
    await sent(first, second.storeId);
    await sync(first);
    const theirs = await taken(second);
    await repaired(second, theirs);
    await handedLater(second, theirs);
    // Handed over again after an owner took it back, at the price it has then.
    await second.run('undoHandover', { ticketId: theirs, reason: 'Salah' }, second.ownerId);
    await second.run(
      'changeQuote',
      {
        ticketId: theirs,
        kind: 'labour',
        description: 'Tambahan',
        amount: 50_000,
        customerAgreed: true,
        reason: 'Tambahan',
      },
      second.cashierId,
    );
    await handedLater(second, theirs);
    await sync(second);
    const jobs = await first.db.selectFrom('repairStoreJobs').select('price').execute();
    expect(jobs).toEqual([{ price: PRICE + 50_000 }]);
  });
});

describe('who may record it', () => {
  test('the bill a handover sends back asks the same right as the handover itself', () => {
    // Recorded together in one command: a role that hands phones over but takes none in must not
    // have half of it refused.
    expect(repairOperations[REPAIR_OP.storeJobReturned]?.permission).toBe(
      repairOperations[REPAIR_OP.deviceReturned]?.permission,
    );
  });
});

describe('what the other store hears after the phone is handed back', () => {
  /** Sent, repaired and handed over unpaid, both stores and the server up to date. */
  async function handedBack(seed: number) {
    const world = await stores(seed);
    const { first, second, sync } = world;
    const ticketId = await sent(first, second.storeId);
    await sync(first);
    const theirs = await taken(second);
    await repaired(second, theirs);
    await handedLater(second, theirs);
    await sync(second);
    return { ...world, ticketId, theirs };
  }

  test('a bill cut after the handover is what the first store owes', async () => {
    const { first, second, server, sync, followUp, ticketId, theirs } = await handedBack(7201);
    await first.run('takeDeviceBack', { ticketId, note: '' }, first.cashierId);
    await sync(first);
    expect(await followUp(theirs)).toBeNull();
    const { ticketNumber } = await ticketOf(second, theirs);
    await second.money(
      'reduceCharge',
      {
        document: { kind: 'repair.ticket', id: theirs, label: ticketNumber },
        amount: 100_000,
        reason: 'Kesepakatan',
      },
      second.ownerId,
    );
    await sync(second);
    expect(await followUp(theirs)).toBe(REPAIR_OP.storeJobReturned);
    for (const h of [first, server]) {
      expect(await owed(h, ticketId)).toMatchObject([{ price: PRICE - 100_000, stage: 'owed' }]);
    }
    expect(await followUp(theirs)).toBeNull();
  });

  test('a handover taken back is no longer owed for, until the next one', async () => {
    const { first, second, sync, followUp, ticketId, theirs } = await handedBack(7211);
    await second.run('undoHandover', { ticketId: theirs, reason: 'Salah' }, second.ownerId);
    await sync(second);
    expect(await followUp(theirs)).toBe(REPAIR_OP.storeJobWithdrawn);
    expect((await ticketOf(first, ticketId)).storeJob).toMatchObject({
      returnedAt: null,
      price: null,
      repaired: null,
      lostAt: null,
    });
    expect(await followUp(theirs)).toBeNull();
    await handedLater(second, theirs);
    await sync(second);
    expect((await ticketOf(first, ticketId)).storeJob).toMatchObject({ price: PRICE });
  });

  test('a failed part its own servisan put into Rusak counts for the first store’s claim', async () => {
    const { first, second, server, sync, ticketId, theirs } = await handedBack(7221);
    const { itemId } = (await second.runInventory(
      'addItem',
      { name: 'IC', code: null, fits: [] },
      second.storeOwnerId,
    )) as { itemId: string };
    await second.runInventory(
      'countStock',
      { counts: [{ itemId, counted: 2 }] },
      second.storeOwnerId,
    );
    const keep = () => claimPutIntoRusak(server.db, { tenantId: first.tenantId, ticketId });
    expect(await keep()).toBe(false);
    const { ticketNumber } = await ticketOf(second, theirs);
    const use = { kind: 'repair_ticket', id: theirs, label: ticketNumber };
    await second.run('undoHandover', { ticketId: theirs, reason: 'Salah' }, second.ownerId);
    await second.run(
      'startWork',
      { ticketId: theirs, beforePhotos: [second.photo(31)] },
      second.technicianId,
    );
    await second.runInventory('takePart', { itemId, qty: 1, use }, second.technicianId);
    await second.runInventory(
      'putBackPart',
      { itemId, qty: 1, use, rusak: true, note: 'Mati', cause: 'supplier' },
      second.technicianId,
    );
    await sync(second);
    expect(await keep()).toBe(true);
  });

  test('a price typed while its bill was withdrawn stands again when a later bill is', async () => {
    const { first, second, sync, followUp, ticketId, theirs } = await handedBack(7241);
    await first.run('takeDeviceBack', { ticketId, note: '' }, first.cashierId);
    await sync(first);
    const undo = async () => {
      await second.run('undoHandover', { ticketId: theirs, reason: 'Salah' }, second.ownerId);
      await sync(second);
      expect(await followUp(theirs)).toBe(REPAIR_OP.storeJobWithdrawn);
    };
    await undo();
    const [trip] = await owed(first, ticketId);
    expect(trip).toMatchObject({ price: null });
    const { outsideJobs } = await ticketOf(first, ticketId);
    await first.run(
      'priceOutsideJob',
      { ticketId, jobId: outsideJobs[0]!.id, price: 90_000 },
      first.cashierId,
    );
    await handedLater(second, theirs);
    await sync(second);
    expect(await owed(first, ticketId)).toMatchObject([{ price: PRICE }]);
    await undo();
    expect(await owed(first, ticketId)).toMatchObject([{ price: 90_000 }]);
  });

  test('a phone lost there is said to the first store', async () => {
    const { first, second, sync, followUp } = await stores(7221);
    const ticketId = await sent(first, second.storeId);
    await sync(first);
    const theirs = await taken(second);
    await second.run('markDeviceLost', { ticketId: theirs, reason: 'Dicuri' }, second.ownerId);
    await sync(second);
    expect(await followUp(theirs)).toBe(REPAIR_OP.storeJobWithdrawn);
    const { storeJob } = await ticketOf(first, ticketId);
    expect(storeJob).toMatchObject({ price: null });
    expect(storeJob!.lostAt).not.toBeNull();
    expect(await followUp(theirs)).toBeNull();
  });

  test('work on a phone recorded lost here is still owed for once that store bills it', async () => {
    const { first, second, server, sync, followUp } = await stores(7401);
    const ticketId = await sent(first, second.storeId);
    await sync(first);
    const theirs = await taken(second);
    await sync(second);
    await first.run('markDeviceLost', { ticketId, reason: 'Hilang' }, first.ownerId);
    await sync(first);
    expect(await owed(first, ticketId)).toEqual([]);
    await repaired(second, theirs);
    await handedLater(second, theirs);
    await sync(second);
    for (const h of [first, server]) {
      expect(await owed(h, ticketId)).toMatchObject([
        { technician: 'Toko B', price: PRICE, stage: 'owed', theirBill: true, lost: true },
      ]);
    }
    const [debt] = await owed(first, ticketId);
    expect(
      await refusal(
        first.run('priceOutsideJob', { ticketId, jobId: debt!.id, price: 5 }, first.ownerId),
      ),
    ).toBe('repair.refusal.outsidePriceTheirs');
    // Paid as any outside repair.
    await first.money(
      'moveCash',
      { kind: 'float', amount: 5_000_000, reason: 'Modal' },
      first.ownerId,
    );
    await first.money(
      'moveCash',
      {
        kind: 'expense',
        amount: PRICE,
        reason: 'Servis luar',
        outsideJob: debt!.id,
        receipt: first.photo(40),
      },
      first.ownerId,
    );
    await sync(first);
    expect(await owed(first, ticketId)).toMatchObject([{ stage: 'settled' }]);
    // Folded again from the log, on its own, it reads the same.
    await first.engine.rebuild('repair');
    expect(await owed(first, ticketId)).toMatchObject([{ price: PRICE, stage: 'settled' }]);
    await second.run('undoHandover', { ticketId: theirs, reason: 'Salah' }, second.ownerId);
    await sync(second);
    expect(await followUp(theirs)).toBe(REPAIR_OP.storeJobWithdrawn);
    expect(await owed(first, ticketId)).toEqual([]);
  });

  test('a phone an older app took back and later lost owes that store its bill once', async () => {
    const { first, second, server, unsent, sync } = await stores(7403);
    const ticketId = await sent(first, second.storeId);
    await sync(first);
    const theirs = await taken(second);
    await sync(second);
    await repaired(second, theirs);
    await handedLater(second, theirs);
    await sync(second);
    await first.run('takeDeviceBack', { ticketId, note: '' }, first.cashierId);
    await first.run('markDeviceLost', { ticketId, reason: 'Hilang' }, first.ownerId);
    // That app's return names no trip.
    for (const [n, op] of (await unsent(first)).entries()) {
      const { trip, ...older } = op.payload as { trip?: string };
      await server.deliverPulled(
        trip === undefined ? op : ({ ...op, schemaVersion: 3, payload: older } as typeof op),
        900 + n,
      );
    }
    expect(await owed(server, ticketId)).toHaveLength(1);
    expect(await owed(server, ticketId)).toMatchObject([{ price: PRICE }]);
  });

  test('a bill for a lost phone ends the same in whatever order the two stores are heard', async () => {
    const { first, second, unsent } = await stores(7411);
    const ticketId = await sent(first, second.storeId);
    const sending = await unsent(first);
    for (const [n, op] of sending.entries()) {
      if (repairOperations[op.type]?.otherStore !== undefined)
        await second.deliverPulled(op, n + 1);
    }
    const theirs = await taken(second);
    await repaired(second, theirs);
    await handedLater(second, theirs);
    const repairing = await unsent(second);
    await first.run('markDeviceLost', { ticketId, reason: 'Hilang' }, first.ownerId);
    const lost = await unsent(first);
    const seen: unknown[] = [];
    for (const [n, order] of [
      [...sending, ...repairing, ...lost],
      [...sending, ...lost, ...repairing],
      [...repairing, ...[...lost].reverse(), ...sending],
      [...lost, ...[...sending].reverse(), ...repairing],
    ].entries()) {
      const h = await openRepairHarness(7420 + n, {
        tenantId: first.tenantId,
        storeId: first.storeId,
        users: [
          first.cashierId,
          first.technicianId,
          first.technician2Id,
          first.zeroUserId,
          first.ownerId,
          first.storeOwnerId,
        ],
      });
      open.push(h);
      for (const [at, op] of order.entries()) await h.deliverPulled(op, at + 1);
      seen.push([
        (await ticketOf(h, ticketId)).outsideJobs,
        await h.db.selectFrom('repairOutsideJobs').selectAll().execute(),
      ]);
    }
    expect(seen[0]).toMatchObject([[{ price: PRICE, lost: true }], [{ technician: 'Toko B' }]]);
    for (const one of seen) expect(one).toEqual(seen[0]);
  });

  test('a phone of theirs that nobody fetches is not let go of there', async () => {
    const { first, second, sync } = await stores(7431);
    await sent(first, second.storeId);
    await sync(first);
    const theirs = await taken(second);
    await repaired(second, theirs);
    second.advance(61 * DAY);
    const step = { ticketId: theirs, reason: 'Tidak diambil', photo: second.photo(30) };
    expect(await refusal(second.run('releaseDevice', step, second.ownerId))).toBe(
      'repair.refusal.otherStorePhone',
    );
    const can = repairAbilities((permission) => second.hasPermission(second.ownerId, permission));
    const offered = ticketActions(
      await ticketOf(second, theirs),
      can,
      second.ownerId,
      second.now(),
      60,
    );
    expect(offered).not.toContain('release');
    expect(offered).toContain('markLost');
  });

  test('a phone fetched before its handover was recorded is said to the store that repairs it', async () => {
    const { first, second, sync } = await stores(7231);
    const ticketId = await sent(first, second.storeId);
    await sync(first);
    const theirs = await taken(second);
    await sync(second);
    expect((await ticketOf(second, theirs)).forStore).toMatchObject({ closedAt: null });
    await first.run('takeDeviceBack', { ticketId, note: '' }, first.cashierId);
    await sync(first);
    expect((await ticketOf(second, theirs)).forStore!.closedAt).not.toBeNull();
  });
});

describe('a repair of theirs that comes back', () => {
  test('is offered to the other store as a claim on its own servisan, free, and billed at nothing', async () => {
    const { first, second, server, sync } = await stores(7301);
    const ticketId = await sent(first, second.storeId, { repairTypes: ['screen'] });
    await sync(first);
    const theirs = await taken(second, { repairTypes: ['screen'] });
    await repaired(second, theirs);
    await handedLater(second, theirs);
    await sync(second);
    await first.run('takeDeviceBack', { ticketId, note: '' }, first.cashierId);
    // Sending it out started the work.
    await first.run(
      'markRepaired',
      { ticketId, afterPhotos: [first.photo(23)] },
      first.technicianId,
    );
    await first.run(
      'returnDevice',
      (await paidHandover(first, ticketId)) as never,
      first.cashierId,
    );
    const original = await ticketOf(first, ticketId);

    // Days later the customer brings it back, and it goes to the other store again.
    first.advance(3 * 86_400_000);
    second.advance(3 * 86_400_000);
    const { ticketId: claim } = (await first.run(
      'openTicket',
      intake(first, {
        customer: { customerId: original.customerId },
        repairTypes: [],
        quoteLines: [{ kind: 'labour', description: 'Garansi', amount: 0 }],
        claimOf: ticketId,
      }),
      first.cashierId,
    )) as { ticketId: string };
    await first.run(
      'sendDeviceOut',
      {
        ticketId: claim,
        to: 'Toko B',
        phone: null,
        note: '',
        photo: first.photo(30),
        toStoreId: second.storeId,
      },
      first.cashierId,
    );
    await sync(first);
    const [job] = await incoming(second);
    const before = await ticketOf(second, theirs);
    expect(job!.claimOf).toEqual({
      ticketId: theirs,
      customerId: before.customerId,
      ticketNumber: before.ticketNumber,
      warrantyUntil: warrantyUntil(before.repairTypes, before.returnedAt),
    });
    const draft = storeJobIntakeDraft(job!, 'Toko A', second.now());
    expect(draft).toMatchObject({
      storeJob: { id: job!.id },
      claimOf: { ticketId: theirs },
      lines: [{ amount: 0 }],
    });
    // Under the record that repair was done for, also when the store was written down twice.
    expect(
      storeJobIntakeDraft({ ...job!, customerId: first.ownerId }, 'Toko A', second.now()).customer,
    ).toMatchObject({ kind: 'existing', customerId: before.customerId });
    // After the warranty it comes in as an ordinary repair, priced as any.
    expect(storeJobIntakeDraft(job!, 'Toko A', job!.claimOf!.warrantyUntil + 1).claimOf).toBeNull();

    const again = await taken(second, {
      customer: { customerId: job!.customerId! },
      repairTypes: [],
      quoteLines: [{ kind: 'labour', description: 'Garansi', amount: 0 }],
      claimOf: theirs,
    });
    await repaired(second, again, { claimReason: { reason: 'work', part: null } });
    await second.run(
      'returnDevice',
      (await paidHandover(second, again)) as never,
      second.cashierId,
    );
    await sync(second);
    expect((await ticketOf(server, claim)).storeJob).toMatchObject({ price: 0, repaired: true });
  });
});

describe('what the server refuses', () => {
  /** The phone sent and synced; `forge` changes the next op of a type before the server sees it. */
  async function forged(
    seed: number,
    type: string,
    change: (op: SignedOperation) => Partial<SignedOperation>,
  ): Promise<string> {
    const { first, second, server, sync, unsent } = await stores(seed);
    await sent(first, second.storeId);
    if (type !== REPAIR_OP.storeJobSent) {
      await sync(first);
      const theirs = await taken(second);
      if (type === REPAIR_OP.storeJobReturned) {
        await repaired(second, theirs);
        await handedLater(second, theirs);
      }
    }
    const ops = await unsent(type === REPAIR_OP.storeJobSent ? first : second);
    let n = 100;
    for (const op of ops) {
      if (op.type === type) {
        return refusal(
          server.checkRule({ ...op, ...change(op) } as SignedOperation, undefined, {
            storeKind: (id) => Promise.resolve(id === THIRD_STORE ? 'warehouse' : 'store'),
          }),
        );
      }
      await server.deliverPulled(op, (n += 1));
    }
    throw new Error(`no ${type}`);
  }
  const payload =
    (over: Record<string, unknown>) =>
    (op: SignedOperation): Partial<SignedOperation> => ({ payload: { ...op.payload, ...over } });

  test('a phone sent to a Gudang or to itself, or under another number', async () => {
    const type = REPAIR_OP.storeJobSent;
    expect(await forged(7101, type, () => ({}))).toBe('accepted');
    expect(await forged(7111, type, payload({ toStoreId: THIRD_STORE }))).toBe(
      'repair.refusal.storeNotAShop',
    );
    expect(await forged(7116, type, (op) => payload({ toStoreId: op.storeId })(op))).toBe(
      'repair.refusal.storeNotAShop',
    );
    expect(await forged(7121, type, payload({ ticketNumber: 'X-1' }))).not.toBe('accepted');
  });

  test('a phone taken in by a store it was not sent to, or of a store that sent none', async () => {
    const type = REPAIR_OP.storeJobTaken;
    expect(await forged(7131, type, () => ({}))).toBe('accepted');
    expect(await forged(7141, type, () => ({ storeId: THIRD_STORE }))).toBe(
      'repair.refusal.storeJobNotFound',
    );
    expect(await forged(7151, type, payload({ fromStoreId: THIRD_STORE }))).toBe(
      'repair.refusal.storeJobNotFound',
    );
  });

  test("a customer's own servisan put on the first store's bill", async () => {
    const { first, second, server, sync, unsent } = await stores(7191);
    await sent(first, second.storeId);
    await sync(first);
    const { ticketId: customers } = (await second.run(
      'openTicket',
      intake(second),
      second.cashierId,
    )) as { ticketId: string };
    await sync(second);
    await taken(second);
    const ops = await unsent(second);
    for (const [n, op] of ops.entries()) {
      if (op.type !== REPAIR_OP.storeJobTaken) {
        await server.deliverPulled(op, 200 + n);
        continue;
      }
      const theirs = { ...op, payload: { ...op.payload, ticketId: customers } };
      expect(await refusal(server.checkRule(theirs))).not.toBe('accepted');
      expect(await refusal(server.checkRule(op))).toBe('accepted');
    }
  });

  test('a handover a device says was taken back', async () => {
    const type = REPAIR_OP.storeJobReturned;
    const withdrawn = await forged(7181, type, (op) => ({
      type: REPAIR_OP.storeJobWithdrawn,
      payload: { fromStoreId: op.payload['fromStoreId'], lost: false },
    }));
    expect(withdrawn).toBe('repair.refusal.storeJobNotFound');
  });

  test('a bill other than what the servisan came to', async () => {
    const type = REPAIR_OP.storeJobReturned;
    expect(await forged(7161, type, () => ({}))).toBe('accepted');
    for (const over of [{ price: PRICE + 1 }, { repaired: false }]) {
      expect(await forged(7171, type, payload(over))).toBe('repair.refusal.storeJobPrice');
    }
  });
});

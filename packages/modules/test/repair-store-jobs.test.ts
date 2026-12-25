// A repair done by another of the business's stores ("Servis di luar", store-jobs.ts): the first
// store sends the phone and keeps its customer, the other takes it in as a servisan of its own, and
// what that servisan comes to is what the first owes. Each step is judged and folded as the server
// would, then reaches the other store.
import { afterEach, beforeAll, describe, expect, test } from 'vitest';

import { refusalKeyOf } from '@bolusi/core';
import { initI18n } from '@bolusi/i18n';
import type { SignedOperation } from '@bolusi/schemas';

import { REPAIR_OP } from '../src/repair/constants.js';
import enCatalog from '../src/repair/i18n/en.json' with { type: 'json' };
import idCatalog from '../src/repair/i18n/id.json' with { type: 'json' };
import { registerRepairCatalog } from '../src/repair/i18n.js';
import { forStoreFact, lostOutsideNote, storeJobBill } from '../src/repair/labels.js';
import type { OutsideJobMoney } from '../src/repair/outside-jobs.js';
import type { TicketDetailRow } from '../src/repair/queries.js';
import { repairOperations } from '../src/repair/operations.js';
import type { StoreJobRow } from '../src/repair/store-jobs.js';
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
  return { first, second, server, unsent, sync, flags };
}

const ticketOf = async (h: RepairHarness, ticketId: string): Promise<TicketDetailRow> =>
  (await h.query('getTicket', { ticketId }, h.ownerId)).rows[0] as TicketDetailRow;
const incoming = async (h: RepairHarness): Promise<readonly StoreJobRow[]> =>
  (await h.query('storeJobs', {}, h.cashierId)).rows as unknown as StoreJobRow[];
const owed = async (h: RepairHarness, ticketId: string) =>
  (await h.query('outsideJobs', { ticketId }, h.cashierId)).rows as unknown as OutsideJobMoney[];

async function sent(first: RepairHarness, toStoreId: string): Promise<string> {
  const { ticketId } = (await first.run('openTicket', intake(first), first.cashierId)) as {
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

async function repaired(second: RepairHarness, ticketId: string): Promise<void> {
  await second.run(
    'startWork',
    { ticketId, beforePhotos: [second.photo(21)] },
    second.technicianId,
  );
  await second.run(
    'markRepaired',
    { ticketId, afterPhotos: [second.photo(22)] },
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
      note: 'Jika ada tagihan, biaya diisi otomatis.',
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

  test('a bill other than what the servisan came to', async () => {
    const type = REPAIR_OP.storeJobReturned;
    expect(await forged(7161, type, () => ({}))).toBe('accepted');
    for (const over of [{ price: PRICE + 1 }, { repaired: false }]) {
      expect(await forged(7171, type, payload(over))).toBe('repair.refusal.storeJobPrice');
    }
  });
});

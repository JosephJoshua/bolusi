// A ticket folds to the state the server judged, whatever the phones' clocks said.
//
// The server judges pushed ops in the order they arrive, but every side folds them in canonical
// order (device timestamp first). A phone whose clock is behind can sign a change that folds before
// changes the server accepted earlier, even before the ticket was opened. These tests push ops to a
// "server" (a harness that runs each op's rule before folding it, in arrival order), then fold the
// same ops on another device in a different order, and check both land on what the server judged.
import { sql, type Kysely } from 'kysely';
import { afterEach, describe, expect, test } from 'vitest';

import { storeDayBounds, type SignedOperation } from '@bolusi/schemas';

import { REPAIR_OP } from '../src/repair/constants.js';
import {
  intake,
  openRepairHarness,
  paidHandover,
  type RepairHarness,
} from './support/repair-harness.js';

const open: RepairHarness[] = [];
afterEach(async () => {
  for (const h of open.splice(0)) await h.close();
});

const TABLES = [
  'repair_customers',
  'repair_tickets',
  'repair_quote_lines',
  'repair_ticket_photos',
  'repair_ticket_events',
  'repair_bookings',
  'repair_booking_links',
] as const;

async function dump(h: RepairHarness): Promise<Record<string, unknown[]>> {
  const db = h.db as unknown as Kysely<never>;
  const out: Record<string, unknown[]> = {};
  for (const table of TABLES) {
    const rows = await sql<Record<string, unknown>>`SELECT * FROM ${sql.table(table)}`.execute(db);
    out[table] = rows.rows.map((row) => JSON.stringify(row, Object.keys(row).sort())).sort();
  }
  return out;
}

/**
 * Two devices of one store, the first `behindMs` behind the second, plus a server and a third
 * device that only receive ops.
 */
async function devices(seed: number) {
  const a = await openRepairHarness(seed);
  const shared = {
    tenantId: a.tenantId,
    storeId: a.storeId,
    users: [a.cashierId, a.technicianId, a.technician2Id, a.zeroUserId, a.ownerId, a.storeOwnerId],
  };
  // Seeds one apart: the second device's clock is 1 000 000 ms (about 17 minutes) ahead.
  const b = await openRepairHarness(seed + 1, shared);
  const server = await openRepairHarness(seed + 2, shared);
  const other = await openRepairHarness(seed + 3, shared);
  open.push(a, b, server, other);
  const delivered = new Map<RepairHarness, Set<string>>();
  const arrival = new Map<RepairHarness, number>();
  /** What the server took, and from whom. */
  const taken: { from: RepairHarness; op: SignedOperation }[] = [];
  /** Hands `to` every op of `from` it has not had yet, in `from`'s order. */
  const sync = async (from: RepairHarness, to: RepairHarness): Promise<SignedOperation[]> => {
    const seen = delivered.get(to) ?? new Set<string>();
    delivered.set(to, seen);
    const fresh = (await from.ownOps()).filter((op) => !seen.has(op.id));
    for (const op of fresh) {
      seen.add(op.id);
      const n = (arrival.get(to) ?? 0) + 1;
      arrival.set(to, n);
      // The server runs each op's rule against its records before accepting it.
      if (to === server) {
        await server.checkRule(op, undefined, {
          unheard: (ids) => {
            const heard = delivered.get(from);
            const news = taken.filter((one) => one.from !== from && heard?.has(one.op.id) !== true);
            const changed = new Set(news.map((one) => one.op.entityId));
            return Promise.resolve(new Set(ids.filter((id) => changed.has(id))));
          },
        });
        taken.push({ from, op });
      }
      await to.deliverPulled(op, n);
    }
    return fresh;
  };
  return { a, b, server, other, sync };
}

async function ticketOf(h: RepairHarness, ticketId: string) {
  return (await h.query('getTicket', { ticketId }, h.ownerId)).rows[0];
}

/** The other device gets every op in the opposite order and must fold to the server's rows. */
async function expectSameAsServer(
  ctx: Awaited<ReturnType<typeof devices>>,
  order: readonly RepairHarness[],
): Promise<void> {
  for (const from of order) await ctx.sync(from, ctx.other);
  expect(await dump(ctx.other)).toStrictEqual(await dump(ctx.server));
}

test('an owner’s offline cancel signed before work started still ends the servisan cancelled', async () => {
  const ctx = await devices(401);
  const { a: owner, b: bench, server, sync } = ctx;
  const { ticketId } = (await owner.run('openTicket', intake(owner), owner.cashierId)) as {
    ticketId: string;
  };
  await sync(owner, bench);
  await sync(owner, server);

  // The owner cancels on a phone whose clock is behind; the technician, unaware, starts work later
  // but syncs first. The server accepts the start, then the cancel (an in-repair ticket is open).
  await owner.run('cancelTicket', { ticketId, reason: 'Pelanggan batal' }, owner.storeOwnerId);
  await bench.run('startWork', { ticketId, beforePhotos: [bench.photo(30)] }, bench.technicianId);
  await sync(bench, server);
  await sync(owner, server);

  const ticket = await ticketOf(server, ticketId);
  expect(ticket.outcome).toBe('cancelled');
  expect(ticket.cancelledBy).toBe(owner.storeOwnerId);
  await expectSameAsServer(ctx, [bench, owner]);
});

test('a repair marked done after an earlier-signed cancel does not undo the cancel', async () => {
  const ctx = await devices(411);
  const { a: owner, b: bench, server, sync } = ctx;
  const { ticketId } = (await owner.run('openTicket', intake(owner), owner.cashierId)) as {
    ticketId: string;
  };
  await sync(owner, bench);
  await bench.run('startWork', { ticketId, beforePhotos: [bench.photo(30)] }, bench.technicianId);
  await sync(owner, server);
  await sync(bench, server);
  await sync(bench, owner);

  await owner.run('cancelTicket', { ticketId, reason: 'Pelanggan batal' }, owner.storeOwnerId);
  await bench.run(
    'markRepaired',
    { ticketId, note: 'Selesai', afterPhotos: [bench.photo(31)] },
    bench.technicianId,
  );
  await sync(bench, server);
  await sync(owner, server);

  expect((await ticketOf(server, ticketId)).outcome).toBe('cancelled');
  await expectSameAsServer(ctx, [owner, bench]);
});

test('a price change signed on a phone running behind still counts in the total', async () => {
  const ctx = await devices(421);
  // The counter that opens the ticket runs ahead; the one that adds the agreed part runs behind.
  const { b: front, a: back, server, sync } = ctx;
  const { ticketId } = (await front.run('openTicket', intake(front), front.cashierId)) as {
    ticketId: string;
  };
  await sync(front, back);
  await sync(front, server);
  await back.run(
    'changeQuote',
    {
      ticketId,
      kind: 'part',
      description: 'Flex',
      amount: 50_000,
      reason: 'Putus',
      customerAgreed: true,
    },
    back.cashierId,
  );
  await sync(back, server);

  expect((await ticketOf(server, ticketId)).quoteTotal).toBe(800_000);
  await expectSameAsServer(ctx, [back, front]);
});

test('a decision signed before its proposal still decides it', async () => {
  const ctx = await devices(431);
  // The technician's phone runs ahead of the counter's.
  const { b: bench, a: counter, server, sync } = ctx;
  const { ticketId } = (await counter.run('openTicket', intake(counter), counter.cashierId)) as {
    ticketId: string;
  };
  await sync(counter, bench);
  await sync(counter, server);
  const proposal = (await bench.run(
    'proposeQuoteChange',
    { ticketId, kind: 'part', description: 'Baterai', amount: 200_000, reason: 'Kembung' },
    bench.technicianId,
  )) as { lineId: string };
  const decline = (await bench.run(
    'proposeQuoteChange',
    { ticketId, kind: 'labour', description: 'Bersihkan', amount: 30_000, reason: 'Kotor' },
    bench.technicianId,
  )) as { lineId: string };
  await sync(bench, counter);
  await sync(bench, server);
  await counter.run(
    'applyProposal',
    { ticketId, lineId: proposal.lineId, customerAgreed: true },
    counter.cashierId,
  );
  await counter.run(
    'declineProposal',
    { ticketId, lineId: decline.lineId, note: 'Mahal' },
    counter.cashierId,
  );
  await sync(counter, server);

  const ticket = await ticketOf(server, ticketId);
  const status = (lineId: string) =>
    ticket.quoteLines.find((line: { id: string }) => line.id === lineId).status;
  expect(status(proposal.lineId)).toBe('applied');
  expect(status(decline.lineId)).toBe('declined');
  expect(ticket.quoteTotal).toBe(950_000);
  await expectSameAsServer(ctx, [counter, bench]);
});

test('work started on a phone running behind is not lost when it folds before the intake', async () => {
  const ctx = await devices(441);
  const { b: front, a: bench, server, sync } = ctx;
  const { ticketId } = (await front.run('openTicket', intake(front), front.cashierId)) as {
    ticketId: string;
  };
  await sync(front, bench);
  await sync(front, server);
  await bench.run('startWork', { ticketId, beforePhotos: [bench.photo(30)] }, bench.technicianId);
  await bench.run('markWaitingForParts', { ticketId, note: 'Tunggu LCD' }, bench.technicianId);
  await sync(bench, server);

  const ticket = await ticketOf(server, ticketId);
  expect(ticket.outcome).toBe('waiting_for_parts');
  expect(ticket.outcomeNote).toBe('Tunggu LCD');
  expect(ticket.technicianId).toBe(bench.technicianId);
  await expectSameAsServer(ctx, [bench, front]);
});

test('a cancel signed before the intake it cancels keeps its fee and stays cancelled', async () => {
  const ctx = await devices(451);
  const { b: front, a: owner, server, sync } = ctx;
  const { ticketId } = (await front.run('openTicket', intake(front), front.cashierId)) as {
    ticketId: string;
  };
  await sync(front, owner);
  await sync(front, server);
  await owner.run(
    'cancelTicket',
    { ticketId, reason: 'Pelanggan batal', fee: 0 },
    owner.storeOwnerId,
  );
  await sync(owner, server);

  const ticket = await ticketOf(server, ticketId);
  expect(ticket.outcome).toBe('cancelled');
  expect(ticket.cancelledBy).toBe(owner.storeOwnerId);
  expect(ticket.cancelFee).toBe(0);
  await expectSameAsServer(ctx, [owner, front]);
});

/** A ticket opened and repaired on `front`, known to every device given. */
async function repairedOn(
  ctx: Awaited<ReturnType<typeof devices>>,
  front: RepairHarness,
  others: readonly RepairHarness[],
): Promise<string> {
  const { ticketId } = (await front.run('openTicket', intake(front), front.cashierId)) as {
    ticketId: string;
  };
  await front.run('startWork', { ticketId, beforePhotos: [front.photo(30)] }, front.technicianId);
  await front.run('markRepaired', { ticketId, afterPhotos: [front.photo(31)] }, front.technicianId);
  for (const to of others) await ctx.sync(front, to);
  return ticketId;
}

async function handoverSlots(h: RepairHarness, ticketId: string): Promise<string[]> {
  const db = h.db as unknown as Kysely<never>;
  const { rows } = await sql<{ slot: string; mediaId: string }>`
    SELECT slot, media_id AS "mediaId" FROM repair_ticket_photos
    WHERE ticket_id = ${ticketId} AND slot IN ('handover', 'signature') ORDER BY slot
  `.execute(db);
  return rows.map((row) => `${row.slot}:${row.mediaId}`);
}

test('a handover taken back on a phone running behind still leaves the phone in the store', async () => {
  const ctx = await devices(461);
  const { b: front, a: owner, server, sync } = ctx;
  const ticketId = await repairedOn(ctx, front, [owner, server]);
  await front.run('returnDevice', (await paidHandover(front, ticketId)) as never, front.cashierId);
  await sync(front, owner);
  await sync(front, server);
  // The owner's clock is behind the counter's: the undo is signed "before" the handover.
  await owner.run('undoHandover', { ticketId, reason: 'Salah servisan' }, owner.ownerId);
  await sync(owner, server);

  const ticket = await ticketOf(server, ticketId);
  expect(ticket.location).toBe('in_store');
  expect(ticket.returnedBy).toBeNull();
  expect(await handoverSlots(server, ticketId)).toEqual([]);
  await expectSameAsServer(ctx, [owner, front]);
});

test('a reopen signed while a mistaken handover stood, judged after its undo, still reopens it', async () => {
  const ctx = await devices(481);
  const { b: front, a: bench, server, sync } = ctx;
  const ticketId = await repairedOn(ctx, front, [bench, server]);
  const repairedAt = (await ticketOf(front, ticketId)).readyAt as number;
  // The counter hands the wrong phone over a minute later, and an owner takes it back.
  front.advance(60_000);
  await front.run('returnDevice', (await paidHandover(front, ticketId)) as never, front.cashierId);
  front.advance(1_000);
  await front.run('undoHandover', { ticketId, reason: 'Salah servisan' }, front.ownerId);
  await sync(front, server);
  // The technician, offline and never told of the handover, reopens it: signed between the
  // repair and the handover, judged by the server with the phone back in the store.
  bench.advance(repairedAt + 30_000 - bench.now());
  await bench.run('startWork', { ticketId, beforePhotos: [bench.photo(50)] }, bench.technicianId);
  await sync(bench, server);

  const ticket = await ticketOf(server, ticketId);
  expect(ticket.location).toBe('in_store');
  expect(ticket.outcome).toBe('in_repair');
  await expectSameAsServer(ctx, [bench, front]);
});

test('handed over again after an undo signed behind it, the phone is out with the new evidence', async () => {
  const ctx = await devices(471);
  const { b: front, a: owner, server, sync } = ctx;
  const ticketId = await repairedOn(ctx, front, [owner, server]);
  await front.run('returnDevice', (await paidHandover(front, ticketId)) as never, front.cashierId);
  const firstAt = (await ticketOf(front, ticketId)).returnedAt as number;
  await sync(front, owner);
  await sync(front, server);
  await owner.run('undoHandover', { ticketId, reason: 'Salah servisan' }, owner.ownerId);
  await sync(owner, front);
  await sync(owner, server);
  const again = (await paidHandover(front, ticketId, {}, [40, 41])) as {
    handoverPhoto: { mediaId: string };
    signature: { mediaId: string };
  };
  await front.run('returnDevice', again as never, front.cashierId);
  await sync(front, server);

  const ticket = await ticketOf(server, ticketId);
  expect(ticket.location).toBe('returned');
  expect(ticket.returnedBy).toBe(front.cashierId);
  // The warranty counts from the first handover.
  expect(ticket.returnedAt).toBe(firstAt);
  expect(await handoverSlots(server, ticketId)).toEqual([
    `handover:${again.handoverPhoto.mediaId}`,
    `signature:${again.signature.mediaId}`,
  ]);
  await expectSameAsServer(ctx, [owner, front]);
});

test('a correction signed before the intake it corrects is applied once the intake arrives', async () => {
  const ctx = await devices(481);
  const { b: front, a: owner, server, sync } = ctx;
  const { ticketId } = (await front.run('openTicket', intake(front), front.cashierId)) as {
    ticketId: string;
  };
  await sync(front, owner);
  await sync(front, server);
  await owner.run(
    'correctTicketDetails',
    { ticketId, complaint: 'Layar bergaris', passcode: 'pin:1234', reason: 'Salah ketik' },
    owner.ownerId,
  );
  await sync(owner, server);

  const ticket = await ticketOf(server, ticketId);
  expect(ticket.complaint).toBe('Layar bergaris');
  await expectSameAsServer(ctx, [owner, front]);
  // The history says what changed, and never keeps the screen lock it set.
  const db = ctx.other.db as unknown as Kysely<never>;
  const { rows } = await sql<{ detailJson: string }>`
    SELECT detail_json AS "detailJson" FROM repair_ticket_events
    WHERE ticket_id = ${ticketId} AND kind = 'repair.ticket_details_corrected'
  `.execute(db);
  const detail = JSON.parse(rows[0]!.detailJson) as Record<string, unknown>;
  expect(detail['pending']).toBeUndefined();
  expect(detail['changes']).toEqual(
    expect.arrayContaining([expect.objectContaining({ field: 'complaint', to: 'Layar bergaris' })]),
  );
  expect(rows[0]!.detailJson).not.toContain('1234');
});

test('a phone let go of (Lepas HP) stays released when an earlier handover and its undo fold later', async () => {
  const ctx = await devices(491);
  const { b: front, a: owner, server, sync } = ctx;
  await front.run('setUncollectedDays', { days: 1 }, front.storeOwnerId);
  const ticketId = await repairedOn(ctx, front, [owner, server]);
  // Two days on, the counter hands the wrong phone over and an owner takes it back at once.
  front.advance(2 * 86_400_000 + 60_000);
  await front.run('returnDevice', (await paidHandover(front, ticketId)) as never, front.cashierId);
  await front.run('undoHandover', { ticketId, reason: 'Salah servisan' }, front.ownerId);
  await sync(front, server);
  // An owner's phone, its clock behind, lets the phone go: signed before the handover, judged after
  // its undo, with the phone back in the store.
  owner.advance(2 * 86_400_000);
  await owner.run(
    'releaseDevice',
    { ticketId, reason: 'Tidak diambil', photo: owner.photo(60) },
    owner.storeOwnerId,
  );
  await sync(owner, server);

  const ticket = await ticketOf(server, ticketId);
  expect(ticket.location).toBe('released');
  expect(ticket.returnedBy).toBeNull();
  expect(await handoverSlots(server, ticketId)).toEqual([]);
  await expectSameAsServer(ctx, [owner, front]);
});

test('a phone closed as lost (HP hilang) stays lost when an earlier handover and its undo fold later', async () => {
  const ctx = await devices(492);
  const { b: front, a: owner, server, sync } = ctx;
  const ticketId = await repairedOn(ctx, front, [owner, server]);
  front.advance(60_000);
  await front.run('returnDevice', (await paidHandover(front, ticketId)) as never, front.cashierId);
  await front.run('undoHandover', { ticketId, reason: 'Salah servisan' }, front.ownerId);
  await sync(front, server);
  // An owner's phone, its clock behind, closes it as lost: signed before the handover, judged after
  // its undo, with the phone back in the store.
  await owner.run(
    'markDeviceLost',
    { ticketId, reason: 'Diserahkan ke orang yang salah' },
    owner.storeOwnerId,
  );
  await sync(owner, server);

  const ticket = await ticketOf(server, ticketId);
  expect(ticket.location).toBe('lost');
  expect(ticket.outcome).toBe('repaired');
  expect(ticket.returnedBy).toBeNull();
  await expectSameAsServer(ctx, [owner, front]);
});

test('a booking moved and cancelled on phones running behind keeps its new time and the cancel', async () => {
  const ctx = await devices(481);
  // The second device's clock is 17 minutes ahead: what the first does folds before the booking.
  const { a: behind, b: ahead, server, sync } = ctx;
  const at = storeDayBounds(ahead.now()).end + 10 * 3_600_000;
  const details = {
    customerName: 'Yohana Wenda',
    customerPhone: '081234567890',
    device: { brand: 'Samsung', model: 'Galaxy A14' },
    repairTypes: [],
    problem: 'LCD retak',
  };
  const { bookingId } = (await ahead.run('makeBooking', { ...details, at }, ahead.cashierId)) as {
    bookingId: string;
  };
  await sync(ahead, behind);
  await sync(ahead, server);
  await behind.run(
    'changeBooking',
    { bookingId, ...details, at: at + 3_600_000 },
    behind.cashierId,
  );
  await behind.run('cancelBooking', { bookingId }, behind.cashierId);
  await sync(behind, server);

  const booking = (await server.query('getBooking', { bookingId }, server.cashierId)).rows[0];
  expect(booking).toMatchObject({ customerName: 'Yohana Wenda', at: at + 3_600_000 });
  expect(booking.cancelledAt).not.toBeNull();
  await expectSameAsServer(ctx, [behind, ahead]);
});

test('a request agreed to on one phone keeps that hour when another phone proposes a later one', async () => {
  const ctx = await devices(491);
  // Its clock is 17 minutes ahead, so its question is signed after the agreement.
  const { a: agrees, b: proposes, server, other, sync } = ctx;
  const ten = storeDayBounds(proposes.now()).end + 10 * 3_600_000;
  const details = {
    customerName: 'Yohana Wenda',
    customerPhone: '081234567890',
    device: { brand: 'Samsung', model: 'Galaxy A14' },
    repairTypes: [],
    problem: 'LCD retak',
    at: ten,
  };
  // What a customer sent on the store's page: written by the server, so a device's op stands in.
  const { bookingId: made } = (await agrees.run('makeBooking', details, agrees.cashierId)) as {
    bookingId: string;
  };
  const own = (await agrees.ownOps()).find((op) => op.entityId === made)!;
  const bookingId = '0191e000-0000-7000-8000-0000000000f2';
  const requested = {
    ...own,
    id: '0191e000-0000-7000-8000-0000000000f1',
    deviceId: '0191e000-0000-7000-8000-0000000000f3',
    type: 'repair.booking_requested',
    entityId: bookingId,
  } as SignedOperation;
  for (const h of [agrees, proposes, server, other]) await h.deliverPulled(requested, 900);

  await agrees.run('confirmBooking', { bookingId, at: ten }, agrees.cashierId);
  await proposes.run(
    'proposeBookingTime',
    { bookingId, at: ten + 4 * 3_600_000 },
    proposes.cashierId,
  );
  // The question reaches the server first, while it still waits for an answer there.
  await sync(proposes, server);
  await sync(agrees, server);

  const booking = (await server.query('getBooking', { bookingId }, server.cashierId)).rows[0];
  expect(booking).toMatchObject({ at: ten, requestedSlotAt: ten });
  expect(booking.confirmedAt).not.toBeNull();
  await expectSameAsServer(ctx, [agrees, proposes]);
});

test('work started again before the phone was closed as lost counts, though signed after it', async () => {
  const ctx = await devices(493);
  const { a: owner, b: bench, server, sync } = ctx;
  const ticketId = await repairedOn(ctx, bench, [owner, server]);
  // The technician's phone, its clock ahead, reaches the server first.
  await bench.run('startWork', { ticketId, beforePhotos: [bench.photo(50)] }, bench.technicianId);
  await owner.run('markDeviceLost', { ticketId, reason: 'Hilang' }, owner.storeOwnerId);
  await sync(bench, server);
  await sync(owner, server);

  const ticket = await ticketOf(server, ticketId);
  expect(ticket.location).toBe('lost');
  expect(ticket.outcome).toBe('in_repair');
  expect(ticket.readyAt).toBeNull();
  await expectSameAsServer(ctx, [owner, bench]);
});

test('a cancel taken back before the phone was closed as lost stays taken back', async () => {
  const ctx = await devices(494);
  const { a: owner, b: second, server, sync } = ctx;
  const ticketId = await repairedOn(ctx, second, [owner, server]);
  await second.run('cancelTicket', { ticketId, reason: 'Batal', fee: 20_000 }, second.ownerId);
  await sync(second, owner);
  second.advance(60_000);
  await second.run('reopenCancelled', { ticketId, reason: 'Jadi diservis' }, second.ownerId);
  await owner.run('markDeviceLost', { ticketId, reason: 'Hilang' }, owner.storeOwnerId);
  await sync(second, server);
  await sync(owner, server);

  const ticket = await ticketOf(server, ticketId);
  expect(ticket).toMatchObject({ location: 'lost', outcome: 'repaired', cancelFee: null });
  await expectSameAsServer(ctx, [owner, second]);
});

test('a technician assigned after an undo keeps the servisan, though signed before the undo', async () => {
  const ctx = await devices(495);
  const { a: counter, b: bench, server, sync } = ctx;
  const ticketId = await repairedOn(ctx, bench, [counter, server]);
  const change = { ticketId, beforePhotos: [bench.photo(50)] };
  await bench.run('startWork', change, bench.technicianId);
  const startedAt = bench.now();
  bench.advance(60_000);
  await bench.run(
    'undoChange',
    { ticketId, change: 'repair.work_started' } as never,
    bench.technicianId,
  );
  counter.advance(startedAt + 30_000 - counter.now());
  await counter.run(
    'assignTechnician',
    { ticketId, technicianId: counter.technician2Id },
    counter.cashierId,
  );
  await sync(bench, server);
  await sync(counter, server);

  const ticket = await ticketOf(server, ticketId);
  expect(ticket.technicianId).toBe(counter.technician2Id);
  expect(ticket.outcome).toBe('repaired');
  await expectSameAsServer(ctx, [counter, bench]);
});

describe('a customer’s name corrected on one device and their number on another', () => {
  const corrected = async (h: RepairHarness, ticketId: string) => {
    const ticket = await ticketOf(h, ticketId);
    return {
      name: ticket.customerName,
      phone: ticket.customerPhone,
      history: ticket.events
        .filter((event: { kind: string }) => event.kind === REPAIR_OP.ticketDetailsCorrected)
        .map((event: { detail: { changes: unknown } }) => event.detail.changes),
    };
  };
  const renamed = { field: 'customerName', from: 'Yohanis Wenda', to: 'Yohana Wenda' };
  const renumbered = { field: 'customerPhone', from: '081244556677', to: '081311112222' };

  test('both corrections stand everywhere, and each says only what it changed', async () => {
    const ctx = await devices(501);
    const { a: owner, b: front, server, sync } = ctx;
    const { ticketId, customerId } = (await owner.run(
      'openTicket',
      intake(owner),
      owner.cashierId,
    )) as { ticketId: string; customerId: string };
    await sync(owner, front);
    await sync(owner, server);
    const customer = { name: 'Yohanis Wenda', phone: '081244556677' };
    await owner.run(
      'correctTicketDetails',
      { ticketId, customer: { ...customer, name: 'Yohana Wenda' } },
      owner.ownerId,
    );
    await front.run(
      'correctTicketDetails',
      { ticketId, customer: { ...customer, phone: '0813 1111 2222' } },
      front.cashierId,
    );
    await sync(owner, server);
    await sync(front, server);
    await sync(owner, front);
    await sync(front, owner);
    for (const h of [owner, front, server]) {
      expect(await corrected(h, ticketId)).toEqual({
        name: 'Yohana Wenda',
        phone: '081311112222',
        history: [[renamed], [renumbered]],
      });
    }
    await expectSameAsServer(ctx, [front, owner]);

    // A name put right once more on Pelanggan stands when an older change folds the servisan again.
    await owner.run('setCustomerWaiting', { ticketId, waiting: true }, owner.cashierId);
    front.advance(3_600_000);
    await front.run(
      'editCustomer',
      { customerId, name: 'Yohana W.', phone: '081311112222' },
      front.ownerId,
    );
    expect((await front.ownOps()).at(-1)!.payload).toEqual({ name: 'Yohana W.' });
    await sync(front, server);
    await sync(owner, server);
    await sync(owner, front);
    for (const h of [front, server]) {
      expect((await ticketOf(h, ticketId)).customerName).toBe('Yohana W.');
    }
  });

  test('a correction signed before each named its own part folds as it did', async () => {
    const { a: owner, server, sync } = await devices(511);
    const { ticketId } = (await owner.run('openTicket', intake(owner), owner.cashierId)) as {
      ticketId: string;
    };
    await sync(owner, server);
    const customer = { name: 'Yohana Wenda', phone: '081244556677' };
    await owner.run('correctTicketDetails', { ticketId, customer }, owner.ownerId);
    const old = (await owner.ownOps())
      .slice(-2)
      .map((op) =>
        op.type === REPAIR_OP.ticketDetailsCorrected
          ? { ...op, schemaVersion: 1, payload: { customer, reason: '' } }
          : { ...op, schemaVersion: 1, payload: customer },
      );
    for (const [n, op] of old.entries()) {
      await server.checkRule(op as SignedOperation);
      await server.deliverPulled(op as SignedOperation, 900 + n);
    }
    expect(await corrected(server, ticketId)).toEqual({ ...customer, history: [[renamed]] });
  });

  /** One servisan of Yohanis and one of Maria, known on both devices and the server. */
  async function twoCustomers(seed: number) {
    const ctx = await devices(seed);
    const { a, b, server, other, sync } = ctx;
    const opened = async (name: string, phone: string) =>
      (await a.run('openTicket', intake(a, { customer: { name, phone } }), a.cashierId)) as {
        ticketId: string;
        customerId: string;
      };
    const mine = await opened('Yohanis Wenda', '081244556677');
    const maria = await opened('Maria Kogoya', '081255667788');
    for (const h of [b, server, other]) await sync(a, h);
    return { ...ctx, ...mine, maria: maria.customerId };
  }
  type World = Awaited<ReturnType<typeof twoCustomers>>;
  const details = (h: RepairHarness, w: World, customer: unknown) =>
    h.run('correctTicketDetails', { ticketId: w.ticketId, customer } as never, h.cashierId);
  const CHANGES = {
    'a new name': (h: RepairHarness, w: World) =>
      details(h, w, { name: 'Yohana Wenda', phone: '081244556677' }),
    'another name': (h: RepairHarness, w: World) =>
      details(h, w, { name: 'Yohan Wenda', phone: '081244556677' }),
    'a new number': (h: RepairHarness, w: World) =>
      details(h, w, { name: 'Yohanis Wenda', phone: '081311112222' }),
    'a move to Maria': (h: RepairHarness, w: World) => details(h, w, { customerId: w.maria }),
    'an edit on Pelanggan': (h: RepairHarness, w: World) =>
      h.run(
        'editCustomer',
        { customerId: w.customerId, name: 'Yohanis W.', phone: '081244556677' },
        h.ownerId,
      ),
  };
  const kinds = Object.keys(CHANGES) as (keyof typeof CHANGES)[];
  const pairs = kinds.flatMap((x, n) => kinds.slice(n).map((y) => [x, y] as const));

  test.each(pairs)('%s and %s end the same in every order', async (x, y) => {
    // Whichever clock is ahead, and whichever reaches a device first.
    for (const [n, ahead] of [0, 3_600_000].entries()) {
      const w = await twoCustomers(520 + n * 10);
      w.a.advance(ahead);
      await CHANGES[x](w.a, w);
      await CHANGES[y](w.b, w);
      await w.sync(w.a, w.server);
      await w.sync(w.b, w.server);
      await w.sync(w.b, w.other);
      await w.sync(w.a, w.other);
      const heard = await dump(w.server);
      expect(await dump(w.other)).toStrictEqual(heard);
      await w.sync(w.b, w.a);
      expect(await dump(w.a)).toStrictEqual(heard);
      await w.other.engine.rebuild('repair');
      expect(await dump(w.other)).toStrictEqual(heard);
      // Nobody else's record is ever renamed.
      const maria = await w.server.db
        .selectFrom('repairCustomers')
        .select(['name', 'phone'])
        .where('id', '=', w.maria)
        .executeTakeFirstOrThrow();
      expect(maria).toEqual({ name: 'Maria Kogoya', phone: '081255667788' });
    }
  });

  test('a rename signed by an older app leaves the customer the servisan moved to alone', async () => {
    const w = await twoCustomers(541);
    await CHANGES['a move to Maria'](w.b, w);
    await w.sync(w.b, w.server);
    w.a.advance(3_600_000);
    await CHANGES['a new name'](w.a, w);
    const old = (await w.a.ownOps()).slice(-2).map((op) => {
      if (op.type !== REPAIR_OP.ticketDetailsCorrected) return op;
      const payload = { ...(op.payload as Record<string, unknown>) };
      delete payload['customerOf'];
      return { ...op, schemaVersion: 2, payload } as SignedOperation;
    });
    for (const [n, op] of old.entries()) await w.server.deliverPulled(op, 900 + n);
    expect(await corrected(w.server, w.ticketId)).toMatchObject({
      name: 'Maria Kogoya',
      phone: '081255667788',
    });
    const { name } = await w.server.db
      .selectFrom('repairCustomers')
      .select('name')
      .where('id', '=', w.customerId)
      .executeTakeFirstOrThrow();
    expect(name).toBe('Yohana Wenda');
  });
});
